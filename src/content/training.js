import { ProgressError, RETEST_DELAY } from '#app/core/attempts'

// 旧进度中已接触过任一题的组保留为自由练习，避免把看过的题算成新复测。
export function stageInfo(q, path, records, now) {
  const siblings=(q.sameTaskIds || []).filter(id=>id!==q.id).map(id=>records[id]).filter(Boolean)
  const contacted=r=>!!(r?.ratedAt!=null || r?.first || r?.level || r?.firstAttempt || r?.solutionSeenAt!=null || r?.lastHelpAt!=null || r?.reason)
  const previousSeen=[q.previousId,q.reviewedId].some(id=>id && contacted(records[id]))
  const referenceSeen=(q.referenceIds || []).some(id=>contacted(records[id]))
  const shared={sameTaskId:q.sameTaskId,prior:previousSeen || siblings.some(contacted) || referenceSeen,previousSeen}
  if (!q.pathId) {
    const first=q.repeatOf ? records[q.repeatOf] : undefined
    const start=first?.firstAttempt?.submittedAt ?? (first?.first?.skipped ? null : first?.first?.submittedAt)
    const releaseAt=start==null ? null : Math.max(start,...siblings.map(r=>r.lastHelpAt??start))+RETEST_DELAY
    const locked=!!q.repeatOf && !records[q.id] && (releaseAt==null || now<releaseAt)
    return {stage:'practice',...shared,repeatOf:q.repeatOf,locked,releaseAt}
  }
  if (!path || path[q.stage] !== q.id) throw new Error('训练路径不一致 '+q.id)
  const { initial, variant, retest } = path
  if ([initial,variant,retest].some(id => {
    const r = records[id]
    return r && !r.pathStarted && (r.first || r.level)
  })) return { stage:'practice', legacy:true, ...shared }
  const diagnosed = records[initial]?.stageAt != null
  const training = records[variant]?.stageAt
  const releaseAt = training == null ? null : training + RETEST_DELAY
  const done = records[retest]?.stageAt != null
  const locked = q.stage === 'variant' ? !diagnosed :
    q.stage === 'retest' && (releaseAt == null || now < releaseAt)
  const nextId = !diagnosed ? initial : training == null ? variant : !done ? retest : null
  return { ...shared, stage:q.stage, pathId:path.id, locked, releaseAt, nextId, retestId:retest }
}

export function checkStage(info, body) {
  if (info.pathId && body?.action==='view') throw new ProgressError(409,'阶段题请按顺序作答')
  if (info.locked) throw new ProgressError(409,'尚未解锁，请完成前序训练并等待复测到期')
  if (info.pathId && body?.action === 'skip') throw new ProgressError(409,'分阶段训练请独立提交答案')
  if (['initial','retest'].includes(info.stage) && body?.action === 'hint')
    throw new ProgressError(409,'诊断与复测不提供提示')
}

// 按完整路径合并证据，再投到涉及的每张卡。跨卡路径在章节总量中仍只计一项。
export function trainingTasks(items,records) {
  const aliases = new Map(items.filter(q=>q.pathId && q.sameTaskId).map(q=>[q.sameTaskId,q.pathId]))
  const groups = new Map()
  for (const q of items) {
    if (q.written) continue
    const id = q.pathId ?? aliases.get(q.sameTaskId) ?? q.sameTaskId ?? q.id
    if (!groups.has(id)) groups.set(id,[])
    groups.get(id).push(q)
  }
  const byQuestion = new Map()
  for (const questions of groups.values()) {
    const initial = questions.find(q=>q.stage==='initial')
    const test = questions.find(q=>q.stage==='retest')
    const diagnosed = records[initial?.id]
    const tested = records[test?.id ?? initial?.retestId]
    const submitted = r=>r?.firstAttempt != null || (r?.first?.submittedAt != null && !r.first.skipped)
    const task = { module:(initial ?? questions[0]).module, questions,
      done:questions.some(q=>submitted(records[q.id])), score:null, status:'untested' }
    // 独立成绩仅在独立作答时更新，重做、即时订正和累计答对次数都不能改写它。
    if (tested?.stageAt != null || tested?.phases?.retest) {
      task.score = tested.independentScore ?? tested.stageScore ??
        ((tested.lastRight ?? tested.result?.right ?? tested.first?.right) ? 100 : 0)
      task.status = task.score===100 ? 'passed' : 'weak'
    } else {
      if (submitted(diagnosed) && diagnosed.firstAttempt?.phase!=='exposed') {
        task.score = diagnosed.stageScore ?? diagnosed.first.score
      }
      if (task.score==null) {
        let latest = -Infinity
        for (const q of questions) {
          const r = records[q.id]
          if (q.pathId || q.repeatOf || !submitted(r)) continue
          if (r.firstAttempt?.phase==='exposed' && r.independentScore==null) continue
          const at = r.phases?.retest?.submittedAt ?? r.first.submittedAt
          if (at <= latest) continue
          latest = at
          task.score = r.independentScore ?? r.first.score
        }
      }
      if (task.score!=null) task.status = task.score>0 ? 'consolidate' : 'weak'
    }
    for (const q of questions) byQuestion.set(q.id,task)
  }
  return byQuestion
}

export function profileScore(group,records,tasks=trainingTasks(group,records)) {
  const votes = new Set(group.map(q=>tasks.get(q.id)).filter(task=>task?.score!=null))
  return votes.size ? Math.round([...votes].reduce((sum,t)=>sum+t.score,0)*10/votes.size)/10 : null
}
