import { ProgressError, RETEST_DELAY } from '#app/core/attempts'
import { stageInfo, checkStage, profileScore, trainingTasks } from '#app/content/training'

import { startReason, gradeReason, reasonView } from '#app/core/reasoning'

export const ratings = ['已掌握','不熟悉','完全不会']
const drawings = new Set(['QB00328','QB00383','QB00928'])
const proofs = new Set(['QB00375','QB00422','QB00931','QB00932','QB00948','QB00949'])

// 服务端和离线页使用相同规则。题面与已解锁的提示、解析分开返回。
export function questionView(q, info = {}) {
  const { id, module, syllabusId, syllabusTitle, type, stem, options, topicIds, origin } = q
  if (q.answer.mode === 'reference') return {
    id, module, syllabusId, syllabusTitle, stem, topicIds, origin, knowledgeId:q.knowledgeId,
    written:true, stage:'practice', type:drawings.has(id) ? '作图题' : proofs.has(id) ? '证明题' : '简答题'
  }
  const blanks = q.answer.mode === 'integers' ? q.answer.value.split(',').length : 0
  return { id, module, syllabusId, syllabusTitle, type, topicIds, origin, blanks, trial:q.trial === true,
    pendingReview:q.pendingReview,trialHold:q.trialHold,knowledgeId:q.knowledgeId, points:q.points, difficulty:q.difficulty, ...info,
    stem:info.locked ? '完成前序训练后解锁' : stem.replace('（选出结论和理由都正确的一项。）',''),
    options:info.locked || type==='判断推理' ? [] : options }
}

export function practiceState(bank, paths, records, now) {
  const items = bank.map(q => questionView(q,stageInfo(q,paths.get(q.pathId),records,now)))
  const visible=Object.fromEntries(bank.filter(q=>records[q.id]).map(q=>[q.id,progressView(q,records[q.id])]))
  return { items,records:visible }
}

export function gradePractice(q, raw, level = 0) {
  const invalid = message => { throw new ProgressError(400,message) }
  if (typeof raw !== 'string' || raw.length > 200 || !raw.trim()) invalid('请先作答，限 200 字符')
  const { value, mode } = q.answer
  let input = raw.normalize('NFKC').trim()
  const feedback = []
  const { wrong, missing, fallback } = q.feedback
  if (mode === 'integers') {
    const parts = input.split(/\s*[,、;]\s*|\s+/)
    const expected = value.split(',')
    if (parts.length !== expected.length || !parts.every(p => /^\d+$/.test(p))) {
      invalid('请依次填写 '+expected.length+' 个非负整数，多空用逗号隔开')
    }
    const values = parts.map(p => p.replace(/^0+(?=\d)/,''))
    input = values.join(',')
    if (input !== value) {
      if (parts.length > 1) feedback.push(values.flatMap((v,i) => v !== expected[i] ? ['第 '+(i+1)+' 空'] : []).join('、')+'需要检查。')
      feedback.push(wrong[input] || '检查这一步：'+fallback)
    }
  } else {
    const ids = [...input.toUpperCase()].sort()
    if (ids.length !== new Set(ids).size || (q.type !== '多选' && ids.length !== 1) ||
        ids.some(id => !q.options.some(o => o.id === id))) invalid('选项无效')
    input = ids.join('')
    for (const id of ids) if (!value.includes(id)) feedback.push('选了 '+id+'。'+wrong[id])
    if (q.type === '多选') for (const id of value) if (!ids.includes(id)) feedback.push('漏选了 '+id+'。'+missing[id])
  }
  const right = input === value
  const wrongKeys = mode === 'integers' ? [input] : [...input].filter(id => !value.includes(id))
  const omissions = mode === 'integers' ? [] : [...value].filter(id => !input.includes(id))
  const errorIds = [...new Set([...wrongKeys.map(k => q.errorTypes?.wrong[k]),
    ...omissions.map(k => q.errorTypes?.missing[k])].filter(Boolean))]
  return { input, right, errorIds, score:right ? 100 - 20*level : 0, message:feedback.join('\n') }
}

// 旧版只恢复有明确订正证据的记录，不改写首分。首次再操作时随正常事务保存。
function recoverDue(q,record) {
  if (!record || record.due!=null || record.lastSubmittedAt==null || record.reviewVersion ||
      (record.pathStarted && ['initial','variant'].includes(q.stage))) return record
  const repair=record.result?.phase==='repair' || record.phases?.repair?.submittedAt===record.lastSubmittedAt
  if (!repair || !(record.result?.right || record.lastRight)) return record
  return {...record,due:record.lastSubmittedAt+RETEST_DELAY}
}

export function advance(q, previous, body, now, info = {}) {
  checkStage(info,body)
  if (q.answer.mode === 'reference') {
    if (body?.action==='view' && Object.keys(body).every(k=>['revision','action'].includes(k))) {
      if (body.revision !== (previous?.revision ?? 0)) throw new ProgressError(409,'进度已更新，请刷新页面')
      return { ...previous, revision:body.revision+1, solutionSeenAt:previous?.solutionSeenAt ?? now, lastHelpAt:now }
    }
    if (body?.action !== 'rate' || !ratings.includes(body.rating) ||
        typeof body.input !== 'string' || body.input.length > 2000 ||
        Object.keys(body).some(k=>!['action','revision','input','rating'].includes(k)))
      throw new ProgressError(400,'请选择自评等级，答案限 2000 字')
    if (body.revision !== (previous?.revision ?? 0)) throw new ProgressError(409,'进度已更新，请刷新页面')
    return { ...previous, revision:body.revision+1, rating:body.rating, input:body.input.trim(), ratedAt:now,
      due:body.rating==='已掌握' ? null : now+RETEST_DELAY }
  }
  const old = recoverDue(q,previous) || { revision:0, level:0 }
  if (!body || !['hint','submit','skip','retry','view','reason'].includes(body.action) ||
      Object.keys(body).some(k => !['revision','action','input'].includes(k))) {
    throw new ProgressError(400,'无效的练习操作')
  }
  if (body.revision !== old.revision) throw new ProgressError(409,'进度已更新，请刷新页面')
  const next = { ...old, revision:old.revision+1, reviewVersion:4 }
  next.firstContactAt ??= old.first?.submittedAt ?? now
  if (info.pathId) next.pathStarted = true
  if (body.action === 'retry') {
    if (!old.result && !old.viewing) throw new ProgressError(409,'请先提交作答')
    delete next.reason
    delete next.order
    return { ...next, level:0, result:null, viewing:false }
  }
  if (old.result || old.viewing) throw new ProgressError(409,'本轮已提交，请先重做')
  if (body.action==='reason') {
    if (old.reason) throw new ProgressError(409,'本轮判断已记录')
    return {...next,...startReason(q,body.input,now)}
  }
  if (body.action === 'view') {
    return { ...next, viewing:true, solutionSeenAt:old.solutionSeenAt ?? now,
      lastHelpAt:now, displayedLevel:4, due:now+RETEST_DELAY }
  }
  if (body.action === 'hint') {
    if (q.type==='判断推理' && !old.reason) throw new ProgressError(409,'请先提交判断和理由')
    if (old.level >= 4) throw new ProgressError(409,'已展开全部提示')
    next.lastHelpAt = now
    next.maxHint = Math.max(old.maxHint??0,old.level+1)
    if (old.level===3) next.solutionSeenAt ??= now
    if (!info.pathId && (old.due!=null || old.level===3)) next.due=now+RETEST_DELAY
    return { ...next, level:old.level+1 }
  }
  const result = body.action === 'skip'
    ? { input:'', skipped:true, right:false, score:0, message:'请对照解析复习。' }
    : q.type==='判断推理' ? gradeReason(q,old,body.input,gradePractice)
    : gradePractice(q,body.input,old.level)
  next.result = result
  // 只使用已保存的作答时间和提示等级划分阶段，旧记录不倒推缺失的历史。
  const last = old.lastSubmittedAt ?? old.first?.submittedAt
  const helped = old.solutionSeenAt!=null || old.lastHelpAt!=null || old.level>0
  const started=old.reason?.at??now
  const recent = last!=null && started-last<RETEST_DELAY
  const phase = result.skipped ? 'skip'
    : info.stage === 'retest' && old.stageAt == null ? 'retest'
    : old.first?.skipped && !old.firstAttempt ? 'exposed'
    : recent ? (old.lastRight ? 'repeat' : 'repair')
    : old.level ? 'assisted'
    : last==null && (helped || info.prior || q.repeatOf) ? 'exposed'
    : old.lastHelpAt!=null && started-old.lastHelpAt<RETEST_DELAY ? 'assisted'
    : last==null ? 'independent' : 'retest'
  // 本次反馈和完整解析在判定首次独立性之后才展示。
  next.lastRight = result.right
  next.solutionSeenAt ??= now
  next.lastHelpAt = now
  next.displayedLevel = 4
  next.lastSubmittedAt = now
  next.result.phase = phase
  if (!result.skipped) {
    if (!old.first || old.first?.skipped) {
      next.firstAttempt ??= { submittedAt:now, input:result.input, phase, right:result.right,
        ...(old.reason ? {reason:old.reason,optionId:old.order['ABC'.indexOf(result.input)],
          verdictRight:result.verdictRight,reasonRight:result.reasonRight} : {}),
        level:old.level, sawSolution:old.solutionSeenAt!=null, sameTaskSeen:!!info.prior }
    }
    if (info.pathId && old.stageAt == null) {
      next.stageAt = now
      next.stageScore = result.score
    }
    next.errorCounts = {...old.errorCounts}
    for (const id of result.errorIds) next.errorCounts[id] = (next.errorCounts[id] || 0)+1
    next.hintedAttempts = (old.hintedAttempts || 0)+Number(old.level>0)
    if (phase === 'independent' || phase === 'retest') next.independentScore = result.score
    const prior = old.phases?.[phase]
    next.phases = { ...old.phases, [phase]:{
      attempts:(prior?.attempts ?? 0)+1, correct:(prior?.correct ?? 0)+Number(result.right),
      submittedAt:now, level:old.level
    } }
  }
  next.first ??= { skipped:!!result.skipped, score:result.score, level:old.level, right:result.right, submittedAt:now }
  const passed=result.right && !old.level && (phase==='independent' || phase==='retest')
  const repeatClear=result.right && !old.level && phase==='repeat' && old.due==null
  next.due=passed || repeatClear ? null : now+RETEST_DELAY
  if (info.stage === 'initial' || info.stage === 'variant') next.due = null
  return next
}

export function progressView(q, record) {
  if (q.answer.mode === 'reference') return record
  const { order, ...visible }=recoverDue(q,record)
  const {choices,solution}=q.type==='判断推理' ? reasonView(q,record) : {solution:q.solution}
  return { ...visible, ...(choices ? {choices} : {}),
    hints:q.hints.slice(0,record.level).map(h=>h.level===4 ? solution : h.text),
    solution:record.result || record.viewing ? solution : undefined }
}

export function mastery(items, records) {
  const scores = items.map(q => records[q.id]?.first?.score).filter(Number.isFinite)
  return { count:scores.length, mean:scores.length ? Math.round(10*scores.reduce((a,b) => a+b,0)/scores.length)/10 : null }
}

// 只统计有明确作答前接触记录的新版本。旧首分、跳过和同题复测不倒推独立性。
export function independentStats(items, records) {
  const seen=new Set()
  let correct=0
  // 已有用户可能曾对同一任务提交多个题号，按时间保留最早的独立首答。
  items=[...items].sort((a,b)=>(records[a.id]?.firstAttempt?.submittedAt??Infinity)-
    (records[b.id]?.firstAttempt?.submittedAt??Infinity) || a.id.localeCompare(b.id))
  for (const q of items) {
    const first=records[q.id]?.firstAttempt
    const id=q.sameTaskId || q.id
    if (first?.phase!=='independent' || q.repeatOf || seen.has(id)) continue
    seen.add(id)
    correct+=Number(first.right)
  }
  return { count:seen.size,correct,rate:seen.size?Math.round(100*correct/seen.size):null }
}

// 题目可关联多张知识卡。每张卡按关联题汇总，训练总分仍按题去重。
export function practiceOverview(items, records, frequency, now, tasks=trainingTasks(items,records)) {
  const groups = new Map()
  for (const q of items) for (const id of q.topicIds) {
    if (!groups.has(id)) groups.set(id,[])
    groups.get(id).push(q)
  }
  const counts = Object.entries(frequency.counts).map(([id,a]) => [id,a.reduce((s,n)=>s+n,0)])
  const max = Math.max(0,...counts.map(([,n])=>n))
  const rows = [], candidates = []
  const totals = new Map(counts)
  for (const [topicId,group] of groups) {
    const total = totals.get(topicId) ?? null
    const score = profileScore(group,records,tasks)
    const priority = total == null || !max || score==null ? null : 100*total/max*(1-score/100)
    const errorCounts = {}
    let hintedAttempts = 0
    for (const q of group) {
      const r = records[q.id]
      hintedAttempts += r?.hintedAttempts || 0
      for (const [id,n] of Object.entries(r?.errorCounts || {})) errorCounts[id]=(errorCounts[id]||0)+n
    }
    rows.push({ topicId,total,score,priority,errorCounts,hintedAttempts,p0:independentStats(group,records) })
    if (topicId === 'irreflexivity') continue
    const live = group.filter(q => !q.locked)
    const review = live.find(q => q.stage === 'retest' && !records[q.id]?.first)
      || live.find(q => records[q.id]?.due != null && records[q.id].due <= now)
    const variant = live.find(q => q.stage === 'variant' && !records[q.id]?.first)
    const q = review || variant || live.find(q => q.trial && !records[q.id]?.first && !records[q.id]?.viewing)
      || live.find(q => q.stage === 'initial' && !records[q.id]?.first)
      || live.find(q=>!q.trialHold && !records[q.id]?.first && !records[q.id]?.viewing)
    if (q) candidates.push({topicId,questionId:q.id,priority,stage:review?'review':variant?'variant':'practice',
      trial:q.trial,weak:score != null && score<60})
  }
  const rank = {review:0,variant:1,practice:2}
  candidates.sort((a,b) => rank[a.stage]-rank[b.stage] || Number(b.trial)-Number(a.trial) || Number(b.weak)-Number(a.weak) || b.priority-a.priority)
  const seen = new Set()
  return { rows,items:candidates.filter(x => !seen.has(x.questionId) && seen.add(x.questionId)) }
}

// 每题只属于一个主考纲卡。待训练包含未提交及已预约的题，均不因多卡关联重复计数。
export function pendingQuestion(q,record) {
  if (q.written) return record?.rating !== '已掌握'
  return !record?.first || record.due!=null
}

export function syllabusPlan(cards,items,records,now,topicRows=[],tasks=trainingTasks(items,records)) {
  // 按题库的基础知识标签映射到考纲卡。同一题取最高权重，不累加重复标签。
  const topics = new Map(topicRows.filter(t=>t.total!=null).map(t=>[t.topicId,t]))
  const compare = (a,b)=>(b.priority ?? -1)-(a.priority ?? -1) ||
    b.total-a.total || a.topicId.localeCompare(b.topicId)
  const weight = q=>q.topicIds?.map(id=>topics.get(id)).filter(Boolean).sort(compare)[0]
  const groups=Object.groupBy(items,q=>q.knowledgeId)
  return cards.map(card=>{
    const group=groups[card.id] || []
    const pending=group.filter(q=>pendingQuestion(q,records[q.id]))
    const live=pending.filter(q=>!q.locked)
    const review=live.find(q=>(records[q.id]?.due!=null && records[q.id].due<=now) || (q.stage==='retest' && !records[q.id]?.first))
    const fresh=live.filter(q=>!records[q.id]?.first && records[q.id]?.due==null)
    const weights=new Map(fresh.map(q=>[q,weight(q)]))
    fresh.sort((a,b)=>(weights.get(b)?.priority ?? -1)-(weights.get(a)?.priority ?? -1))
    const variant=fresh.find(q=>q.stage==='variant')
    const focus=fresh.find(q=>weights.get(q)?.priority>0 && !q.trialHold && !q.pendingReview)
    const next=review || variant || focus || fresh.find(q=>q.trial) || fresh.find(q=>q.stage==='initial') ||
      fresh.find(q=>!q.trialHold && !q.pendingReview) || fresh[0]
    const score=profileScore(group,records,tasks)
    const source=next && weight(next)
    const weak=score!=null && score<60
    const priority=!next ? (pending.length?'待开放':'—') : review || weak ? '高' : variant || score==null ? '中' : '低'
    const rank=review?0:!next?(pending.length?5:group.length?6:7):weak?1:variant?2:score==null?3:4
    return {card,pending:pending.length,total:group.length,priority,rank,questionId:next?.id,score,
      sourceId:source?.topicId, mockTotal:source?.total ?? null, weight:source?.priority ?? null,
      action:review?'到期复习':variant?'做变式':next?'去训练':pending.length?'看计划':group.length?'看考点':'去自查'}
  }).sort((a,b)=>a.rank-b.rank || (b.weight ?? -1)-(a.weight ?? -1) ||
    (b.mockTotal ?? -1)-(a.mockTotal ?? -1) || b.pending-a.pending || a.card.code.localeCompare(b.card.code))
}

export function practiceClient(offline, paths = [], trialOnly = false, references = []) {
  const bank = offline && [...offline,...references]
  const byPath = new Map(paths.map(p => [p.id,p]))
  const key = trialOnly ? 'brainsheet-trial-v3' : 'brainsheet-practice-v1'
  const read = () => JSON.parse(localStorage.getItem(key) || '{}')
  async function api(path, options) {
    const response = await fetch('/api/practice'+path,options)
    const value = await response.json()
    if (!response.ok) throw new ProgressError(response.status,value.error)
    return value
  }
  return {
    async load() {
      if (!offline) return api(references.length ? '?written=1' : '')
      const records = read()
      return practiceState(bank,byPath,records,Date.now())
    },
    async save(id,body) {
      if (!offline) return api('/'+encodeURIComponent(id),{
        method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)
      })
      const records = read()
      const q = bank.find(x => x.id === id)
      const now = Date.now()
      records[id] = advance(q,records[id],body,now,stageInfo(q,byPath.get(q.pathId),records,now))
      localStorage.setItem(key,JSON.stringify(records))
      return progressView(q,records[id])
    }
  }
}
