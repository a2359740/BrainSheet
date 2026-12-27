import test from 'node:test'
import assert from 'node:assert/strict'
import { read,loadData } from '../scripts/data.mjs'
import { openProgress } from '../scripts/progress.mjs'
import { RETEST_DELAY as day } from '#app/core/attempts'
import { independentStats,practiceOverview,practiceState,syllabusPlan } from '#app/core/practice'
import { chapterProgress,guideTopics } from '#app/components/profile'
import { createCatalog } from '#app/content/catalog'

const load=name=>JSON.parse(read('data/'+name+'.json'))
const db=createCatalog(loadData())
const bank=[...load('practice'),...load('practice-reference')]
const paths=new Map(load('training-paths').map(p=>[p.id,p]))
const get=n=>bank.find(q=>Number(q.id.slice(2,7))===n)

function session(t) {
  const store=openProgress(':memory:')
  t.after(()=>store.close())
  let time=100
  const records=()=>store.practiceAll()
  function act(q,action,body={}) {
    const revision=records()[q.id]?.revision ?? 0
    return store.practiceSave(q,{action,revision,...body},()=>time++,paths.get(q.pathId))
  }
  function submit(q,right=true,hints=0) {
    const old=records()[q.id]
    if (old?.result) act(q,'retry')
    let input=right?q.answer.value:Object.keys(q.feedback.wrong)[0]
    if (q.type==='判断推理') {
      const verdict=q.options.find(o=>o.id===q.answer.value).text[0]
      act(q,'reason',{input:{verdict,text:'检查每一个条件'}})
      input='ABC'[records()[q.id].order.indexOf(input)]
    }
    for (let i=0;i<hints;i++) act(q,'hint')
    const r=act(q,'submit',{input})
    assert.equal(r.result.right,right,q.id)
    return r
  }
  function snapshot(frequency=db.frequency) {
    const state=practiceState(bank,paths,records(),time)
    const {items,records:saved}=state
    const overview=practiceOverview(items,saved,frequency,time)
    const plan=syllabusPlan(db.syllabusCards,items,saved,time,overview.rows)
    const progress={questions:items,records:saved}
    const guide=guideTopics(db,progress)
    return {
      plan, entry:q=>plan.find(t=>t.card.id===q.knowledgeId),
      status:q=>guide.find(t=>t.id===q.knowledgeId).status,
      html:chapterProgress(progress), stats:independentStats(items,saved)
    }
  }
  return {act,submit,snapshot,wait:()=>{time+=day+1}}
}

test('先通过再失败，重做和即时订正不覆盖最新独立复测，历史首分保留',t=>{
  const {act,submit,snapshot,wait}=session(t)
  const [a,b,c]=[25,317,632].map(get)
  submit(a,false)
  submit(b,true,2)
  wait()
  submit(c)
  assert.equal(snapshot().status(a),'passed')
  wait()
  const failed=submit(c,false)
  assert.equal(failed.stageScore,100)
  assert.equal(failed.phases.retest.correct,1)
  assert.equal(failed.independentScore,0)
  assert.equal(snapshot().entry(a).priority,'高')
  act(c,'retry')
  assert.equal(snapshot().status(a),'weak')
  submit(c)
  const current=snapshot()
  assert.equal(current.entry(a).score,0)
  assert.equal(current.status(a),'weak')
  wait()
  assert.equal(snapshot().entry(a).questionId,c.id)
  submit(c)
  assert.equal(snapshot().status(a),'passed')
})

test('四条跨考点路径的训练分与所有关联卡状态同步，章节只计一个任务',t=>{
  const cross=[...paths.values()].filter(p=>new Set(bank.filter(q=>q.pathId===p.id).map(q=>q.knowledgeId)).size>1)
  assert.equal(cross.length,4)
  for (const p of cross) {
    const {submit,snapshot,wait}=session(t)
    const group=bank.filter(q=>q.pathId===p.id)
    const stage=name=>group.find(q=>q.stage===name)
    submit(stage('initial'),false)
    submit(stage('variant'),true,1)
    wait()
    submit(stage('retest'))
    const view=snapshot()
    for (const q of group) {
      assert.equal(view.status(q),'passed',q.id)
      assert.equal(view.entry(q).score,100,q.id)
    }
    assert.match(view.html,/客观任务 1 \/ 508/)
  }
})

test('同任务参考解只查看不自评也持久化，后续自评保留接触时间，独立首答不增加',t=>{
  const {act,submit,snapshot,wait}=session(t)
  const families=load('practice-families').filter(f=>f.kind==='相同任务')
  for (const [ref,q] of [[421,402],[418,401]].map(pair=>pair.map(get))) {
    assert.ok(families.some(f=>f.ids.includes(q.id)&&f.ids.includes(ref.id)))
    const seen=act(ref,'view')
    assert.equal(seen.rating,undefined)
    wait()
    if (ref.id==='QB00418') {
      const rated=act(ref,'rate',{rating:'已掌握',input:''})
      assert.equal(rated.solutionSeenAt,seen.solutionSeenAt)
    }
    const r=submit(q)
    assert.equal(r.firstAttempt.sameTaskSeen,true)
    assert.equal(r.firstAttempt.phase,'exposed')
    assert.equal(snapshot().stats.count,0)
  }
})

test('自评、跳过、重做与路径同题均不虚增初测或客观任务',t=>{
  const {act,submit,snapshot}=session(t)
  const q=get(9)
  submit(q)
  act(q,'retry')
  act(get(130),'skip')
  for (const item of bank.filter(q=>q.answer.mode==='reference')) act(item,'rate',{input:'',rating:'已掌握'})
  const view=snapshot()
  assert.equal(view.status(q),'consolidate')
  assert.equal(view.status(get(932)),'rated')
  assert.equal(view.entry(get(932)).score,null)
  assert.match(view.html,/客观任务 1 \/ 508.*初测 0 \/ 33.*已自评 68 题/)
  submit(get(467))
  submit(get(315))
  assert.match(snapshot().html,/客观任务 2 \/ 508.*初测 1 \/ 33/)
})

test('固定作答，仅反转五年模拟题数会改变排序，缺考频不伪造权重',t=>{
  const {submit,snapshot}=session(t)
  submit(get(25))
  submit(get(21),false)
  submit(get(276),false)
  const f=structuredClone(db.frequency)
  for (const [id,ns] of Object.entries(f.counts)) f.counts[id]=ns.map(n=>3-n)
  const a=snapshot(),b=snapshot(f)
  assert.equal(a.plan.length,72)
  assert.equal(a.entry(get(25)).score,33.3)
  assert.notEqual(a.entry(get(25)).weight,b.entry(get(25)).weight)
  assert.notDeepEqual(a.plan.map(x=>x.card.id),b.plan.map(x=>x.card.id))
  assert.ok(snapshot({counts:{}}).plan.every(x=>x.weight==null && x.mockTotal==null))
})
