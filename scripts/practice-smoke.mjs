// 专用自测页面，只对内存数据库和临时离线文件写入。
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { execFile } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { once } from 'node:events'
import { createAppServer } from './server.mjs'
import { buildPage } from './build.mjs'
import assert from 'node:assert/strict'

async function checkPractice() {
  const one = s => document.querySelector(s)
  const click = s => {
    const button=one(s)
    if (!button) throw Error('找不到按钮 '+s)
    button.click()
  }
  const check = (v,label) => { if (!v) throw Error(label) }
  function recite() {
    click('nav [data-mode="recite"]')
    check(one('#recite-dialog').open && one('.recite-card'),'打开知识背诵')
    const reveal = one('[data-recite-reveal]')
    if (reveal) reveal.click()
    check(one('.recite-card.is-open'),'展开知识点')
    click('[data-recite-close]')
    check(!one('#recite-dialog').open,'退出背诵')
  }
  const find = n => {
    const search=one('#pb-search')
    search.value=n
    search.dispatchEvent(new Event('input'))
  }
  const ready = async () => {
    for (let i=0;i<150;i++) {
      if (one('#pb-search') && !one('#practice').inert) return
      await new Promise(r=>setTimeout(r,20))
    }
    throw Error('题库加载超时 '+one('#practice')?.textContent.slice(0,60))
  }
  const act = async name => {
    click('[data-pb="'+name+'"]')
    await ready()
    check(!one('#pb-notice').textContent,'保存失败 '+one('#pb-notice').textContent)
  }
  async function judge(text,writeFirst=false,verdict='是') {
    check(!one('.pb-choice') && one('#pb-reason'),'先写自己的理由')
    const choose=()=>click('[data-pb="verdict"][data-id="'+verdict+'"]')
    if (!writeFirst) choose()
    one('#pb-reason').value=text
    one('#pb-reason').dispatchEvent(new Event('input'))
    if (writeFirst) choose()
    await act('reason')
    const choices=[...document.querySelectorAll('.pb-choice')]
    check(choices.length===3 && !choices.some(el=>/[是否]。/.test(el.textContent)),'独立展示理由')
  }
  function pickReason(needle) {
    const el=[...document.querySelectorAll('.pb-choice')].find(b=>b.textContent.includes(needle))
    check(el,'缺少理由 '+needle)
    el.click()
    return el.dataset.id
  }
  try {
    if (!location.hash) {
      recite()
      check(!one('#dashboard').hidden,'背诵返回看板')
      await ready()
      if (one('#profile [data-stage="initial"]')) {
        click('#profile [data-stage="initial"]')
        await ready()
        check(one('#pb-stage').value==='initial' && one('#pb-found').textContent==='33 道题','开始初测只展示初测题')
        click('[data-pb="reset"]')
      } else click('nav [data-coach="open"]')
    }
    await ready()
    check(!one('#coach').hidden && !one('#coach-body'),'题库入口')
    check(one('#pb-found').textContent===(location.pathname.endsWith('/trial.html')?'243':'666')+' 道题','默认题库')
    const codes=[...one('#pb-code').options].slice(1)
    const cards=[...one('#pb-syllabus select').options]
    check(codes.length===72 && cards.length===72 && codes.every((o,i)=>
      o.text===cards[i].text && 'syllabus-'+o.value===cards[i].value),'考纲与筛选 72 项一致')
    if (location.pathname.endsWith('/trial.html')) {
      click('[data-pb="reset"]')
      check(one('#pb-found').textContent==='243 道题','独立版题数')
      find('QB00026')
      check(one('#pb-answer') && !one('.pb-path'),'试练版解除变式前序')
      one('#pb-answer').value='9'
      one('#pb-answer').dispatchEvent(new Event('input'))
      await act('submit')
      check(one('.pb-result').textContent.includes('回答正确'),'试练判题')
      check(localStorage.getItem('brainsheet-trial-v3')&&!localStorage.getItem('brainsheet-practice-v1'),'独立存储')
      document.body.textContent='PRACTICE_PASS'
      return
    }
    const choose=(selector,value)=>{
      one(selector).value=value
      one(selector).dispatchEvent(new Event('input'))
    }
    if (location.pathname.endsWith('/reminders.html')) {
      choose('#pb-state','due')
      check(one('#pb-found').textContent==='0 道题' && one('#pb-due').textContent.includes('下次复习时间'),
        '到期前不提前提醒 '+one('#pb-found').textContent+' / '+one('#pb-due').textContent)
      const deadline=Date.now()+1000
      Date.now=()=>deadline
      await new Promise(resolve=>setTimeout(resolve,1500))
      const reminded=one('#pb-due').textContent==='1 题已到期' &&
        !one('[data-pb="filter"][data-id="due"]').hidden && one('#pb-found').textContent==='1 道题'
      check(reminded,'页面保持打开时提醒到期并自动加入列表')
      await act('retry')
      choose('#pb-answer','657')
      await act('submit')
      const synced=one('#pb-plan').textContent==='0 题' && one('#pb-found').textContent==='0 道题' &&
        !one('#pb-list button') && one('.pb-result')?.textContent.includes('回答正确') &&
        !one('.pb-nav').textContent.includes('0 / 0')
      check(synced && one('[data-pb="next"]').disabled && one('[data-pb="random"]').disabled,
        '完成最后一题后清空到期列表，保留答题反馈')
      click('[data-pb="reset"]')
      for (const id of ['QB00332','QB00294']) {
        find(id)
        click('[data-pb="rate"][data-id="不熟悉"]')
        await ready()
      }
      find('QB00328')
      const draft=one('#pb-written')
      choose('#pb-written','尚未提交的答案')
      draft.focus()
      const real=Date.now
      Date.now=()=>real()+25*3600000
      window.dispatchEvent(new Event('focus'))
      check(one('#pb-due').textContent==='2 题已到期' && one('#pb-written')===draft &&
        draft.value==='尚未提交的答案' && document.activeElement===draft,'回到页面补查到期并保留输入和焦点')
      click('[data-pb="filter"][data-id="due"]')
      check(one('#pb-found').textContent==='2 道题','多题到期')
      const remaining=document.querySelectorAll('#pb-list button')[1].dataset.id
      click('[data-pb="rate"][data-id="已掌握"]')
      await ready()
      check(one('#pb-found').textContent==='1 道题' && one('#pb-plan').textContent==='1 题' &&
        one('#pb-list button').dataset.id===remaining,'自评后同步剩余题数和题号')
      click('[data-pb="next"]')
      check(one('#pb-card').textContent.includes(remaining.slice(0,7)),'移出当前题后能继续复习')
      Date.now=real
      document.body.textContent='PRACTICE_PASS'
      return
    }
    choose('#pb-module','10')
    check(one('#pb-code').options.length===5,'第十章四张卡')
    choose('#pb-code','10-02')
    check(one('#pb-syllabus').open && one('#pb-syllabus select').value==='syllabus-10-02'
      && one('#pb-card').textContent.includes('自查'),'无题卡可自查')
    choose('#pb-syllabus select','syllabus-04-01')
    check(!one('#pb-resources').hidden && one('#pb-card [data-pb="begin"]'),'浏览考纲卡不被初测打断')
    choose('#pb-syllabus select','syllabus-07-02')
    check(one('#pb-code').value==='07-02' && one('#pb-state').value==='' && one('#pb-list button'),'从自查联动训练')
    click('#pb-syllabus [data-step="1"]')
    check(one('#pb-code').value==='07-03','下一张联动考点')
    click('#pb-syllabus [data-step="-1"]')
    check(one('#pb-syllabus select').value==='syllabus-07-02','上一张联动下拉框')
    click('#pb-syllabus [data-pb="topic"]')
    check(one('#pb-resources').hidden && one('#pb-code').value==='07-02','本考点训练收起考纲卡并保留筛选')
    click('[data-pb="reset"]')
    check(one('#pb-found').textContent==='666 道题','题数')
    find('QB00092')
    check(!one('#pb-card [data-open]') && !one('[data-pb="study"]') &&
      one('[aria-controls="pb-resources"]').disabled,'初测提交前不展示关联资料')
    find('QB00131')
    const tag=one('#pb-card a[data-open="syllabus-01-01"]')
    check(tag?.textContent==='#真值表与重言式' && !one('#pb-card button[data-open]'),'知识点使用文字标签')
    tag.click()
    check(one('#detail').open && one('#detail').textContent.includes('真值表与重言式'),'标签打开知识卡')
    one('#detail').close()
    check(location.hash==='#training' && one('#pb-search').value==='QB00131','关闭知识卡保留当前题')
    click('[data-pb="reset"]')
    const state = one('#pb-state')
    state.value='trial'
    state.dispatchEvent(new Event('input'))
    check(one('#pb-found').textContent==='243 道题','优先试练')
    click('[data-pb="reset"]')
    find('QB00682')
    recite()
    check(location.hash === '#training' && !one('#coach').hidden && one('#pb-search').value === 'QB00682','背诵返回训练')
    if (location.search==='?restore') {
      check(one('#pb-card').textContent.includes('首答 0 分'),'首分恢复')
      check(one('.pb-result').textContent.includes('回答正确'),'重做恢复')
      check(one('#pb-score').textContent.includes('50 分'),'均分恢复')
      check(one('#pb-card').textContent.includes('安排复习'),'恢复复习预约')
      find('QB00009')
      check(one('#pb-card').textContent.includes('仅查看解析'),'重启后恢复查看状态')
      await act('retry')
      check(one('#pb-card').textContent.includes('已看过解析'),'恢复接触历史')
    } else {
      check(one('#pb-count').textContent.includes('0 / 666'),'起始进度')
      await judge('没有自环')
      await act('hint')
      check(document.querySelectorAll('.pb-tip').length===1,'逐级提示')
      const wrong=pickReason('仅由没有自环')
      recite()
      check(one('.pb-choice[data-id="'+wrong+'"]').getAttribute('aria-pressed') === 'true' && one('.pb-tip'),'保留选择和提示')
      await act('submit')
      check(one('.pb-result').textContent.includes('结论正确'),'错因')
      await act('retry')
      await judge('两步沿逆边走回原点会得到自环',true)
      pickReason('异点互连')
      await act('submit')
      check(one('#pb-card').textContent.includes('首答 0 分'),'首答锁定')
      check(one('#pb-stages').textContent.includes('提示后作答 0/1') && one('#pb-stages').textContent.includes('即时订正 1/1'),'分阶段记录')
      find('QB00299')
      const box=one('#pb-answer')
      box.value='3628800，28800'
      box.dispatchEvent(new Event('input'))
      recite()
      check(one('#pb-answer').value === '3628800，28800','保留填空草稿')
      await act('submit')
      check(one('#pb-score').textContent.includes('50 分'),'均分')
      find('QB00009')
      const score=one('#pb-score').textContent
      await act('view')
      check(one('#pb-card').textContent.includes('仅查看解析') && one('#pb-score').textContent===score,'仅查看不计分')
      if (location.protocol !== 'file:') {
        click('#coach-return')
        for (let i=0;i<100 && one('#dashboard').hidden;i++) await new Promise(r=>setTimeout(r,20))
        check(!one('#dashboard').hidden && one('#recommend-toggle').textContent==='查看全部 72 项','回看板 72 项')
        check(one('#profile .profile-summary').textContent.includes('/ 508'),'章节初测不包含主观题自评')
        click('#recommend-toggle')
        const buttons=[...document.querySelectorAll('#recommend .recommend-item')]
        const count=b=>Number(b.querySelector('small').textContent.match(/^待训练题 (\d+)，优先级 /)?.[1])
        check(buttons.length===72 && buttons.reduce((sum,b)=>sum+count(b),0)===665,'只减少独立答对的题')
        check(buttons.some(b=>b.title.includes('五年模拟')) && buttons.some(b=>b.title.includes('暂无模拟考频')),
          '区分模拟考频与无数据')
        const first=buttons.find(b=>b.dataset.value.startsWith('QB'))
        first.click()
        await ready()
        check(one('#pb-found').textContent===count(first)+' 道题' && one('#pb-state').value==='pending'
          && 'syllabus-'+one('#pb-code').value===first.dataset.card,'看板待训练题数与筛选结果一致')
        click('#coach-return')
        for (let i=0;i<100 && one('#dashboard').hidden;i++) await new Promise(r=>setTimeout(r,20))
        click('[data-ch="10"]')
        click('#grid [data-open-coach][data-value="syllabus-10-02"]')
        await ready()
        check(one('#pb-syllabus').open && one('#pb-code').value==='10-02','速览进入对应考纲卡')
        click('#coach-return')
        for (let i=0;i<100 && one('#dashboard').hidden;i++) await new Promise(r=>setTimeout(r,20))
        click('#recommend [data-card="syllabus-10-02"]')
        await ready()
        check(one('#pb-syllabus').open && one('#pb-code').value==='10-02','首页进入无题自查')
      }
      else {
        const real=Date.now
        Date.now=()=>real()+25*3600000
        const p0=one('#pb-p0').textContent
        await act('retry')
        one('#pb-answer').value='8'
        one('#pb-answer').dispatchEvent(new Event('input'))
        await act('submit')
        check(one('#pb-stages').textContent.includes('看过解析或同题后作答 1/1') && one('#pb-p0').textContent===p0,'离线25小时解析记录')
        Date.now=real
      }
    }
    if (location.search==='?restore' || location.protocol==='file:') {
      click('[data-pb="reset"]')
      choose('#pb-type','written')
      check(!one('#pb-reference') && one('#pb-found').textContent==='68 道题','主观题统一筛选')
      find('QB00332')
      const oldScore=one('#pb-score').textContent
      click('[data-pb="symbol"][data-id="∀"]')
      check(one('#pb-written').value==='∀','插入量词')
      choose('#pb-written','∀x∀y(x≠y → ¬L(x,y))')
      await act('solution')
      check(!one('#pb-solution').hidden && one('#pb-solution').textContent.includes('∃'),'主观题参考解')
      click('[data-pb="rate"][data-id="不熟悉"]')
      await ready()
      find('QB00328')
      find('QB00332')
      check(one('#pb-written').value.startsWith('∀') && one('#pb-card').textContent.includes('安排复习')
        && one('#pb-ratings').textContent.includes('不熟悉 1 题') && one('#pb-score').textContent===oldScore,'主观题自评保存与隔离')
      click('[data-pb="redo-written"]')
      check(!one('#pb-written').value && one('#pb-solution').hidden,'主观题重新作答')
      click('[data-pb="rate"][data-id="已掌握"]')
      await ready()
      check(!one('#pb-card').textContent.includes('安排复习'),'已掌握移出复习')
      for (const key of ['QB00328','QB00383','QB00928']) {
        find(key)
        await act('solution')
        const img=one('#pb-solution img')
        await img.decode()
        check(img.naturalWidth>0 && img.naturalHeight>0,'参考图 '+key)
      }
      click('[data-pb="study"]')
      const card=one('#pb-syllabus select')
      check(card.options.length===72 && one('#pb-syllabus').open,'考纲卡入口')
      card.value='syllabus-10-02'
      card.dispatchEvent(new Event('input'))
      check(one('#pb-syllabus').textContent.includes('正方形'),'缺口自查')
      one('#pb-syllabus input').value='怎么判断'
      one('#pb-syllabus form').requestSubmit()
      check(one('#pb-syllabus [role=status]').textContent.includes('判断思路'),'考纲解析')
      click('[data-pb="reset"]')
      for (const [written,objective] of [['QB00421','QB00402'],['QB00418','QB00401']]) {
        const before=one('#pb-p0').textContent
        find(written)
        await act('solution')
        check(!one('#pb-solution').hidden,'查看同任务解析')
        find(objective)
        click('[data-pb="pick"][data-id="C"]')
        await act('submit')
        check(one('.pb-result').textContent.includes('回答正确') && one('#pb-p0').textContent===before,'看过同任务不计独立首答')
      }
      find('QB00025')
      check(!one('[data-pb="hint"]'),'初测禁止提示')
      one('#pb-answer').value='8'
      one('#pb-answer').dispatchEvent(new Event('input'))
      await act('submit')
      check(one('#pb-errors').textContent.includes('条件遗漏'),'错因记录')
      const errors=one('#pb-error')
      errors.value='ERR02'
      errors.dispatchEvent(new Event('input'))
      check(one('#pb-found').textContent==='1 道题','按历史错因筛选')
      await act('jump')
      check(one('#pb-card').textContent.includes('QB00317'),'变式跳转')
      await judge('只有一个自环')
      await act('hint')
      pickReason('唯一自环')
      await act('submit')
      check(one('#pb-card').textContent.includes('复测开放时间'),'复测预约')
      click('[data-pb="reset"]')
      find('QB00632')
      check(!one('.pb-choice') && !one('[data-pb="submit"]'),'未到期隐藏题面')
      if (location.protocol==='file:') {
        const real=Date.now
        Date.now=()=>real()+86400001
        window.dispatchEvent(new Event('focus'))
        for (let i=0;i<20 && !one('#pb-reason');i++) await new Promise(r=>setTimeout(r,20))
        check(one('#pb-reason'),'切回页面自动解锁独立复测')
        check(!one('[data-pb="hint"]'),'复测禁止提示')
        await judge('由对称和传递性得到自环')
        pickReason('原边接逆边')
        await act('submit')
        check(one('#pb-stages').textContent.includes('延迟复测 1/1'),'新题复测')
        Date.now=()=>real()+2*86400001
        await act('retry')
        await judge('按旧思路重做')
        const wrongReason=[...document.querySelectorAll('.pb-choice')].find(b=>!b.textContent.includes('原边接逆边'))
        wrongReason.click()
        await act('submit')
        check(one('#pb-profile [data-id="03-05"]').textContent.includes('掌握度 0 分') &&
          one('#pb-card').textContent.includes('首答 100 分'),'后续复测答错即时撤销掌握，保留首分')
        Date.now=real
        find('QB00130')
        for (const [i,value] of ['800','657','657'].entries()) {
          if(i===2) Date.now=()=>real()+25*3600000
          if(i) await act('retry')
          one('#pb-answer').value=value
          one('#pb-answer').dispatchEvent(new Event('input'))
          await act('submit')
          check(one('#pb-card').textContent.includes('安排复习')===(i<2),'订正与复习 '+i)
        }
        Date.now=real
        find('QB00570')
        choose('#pb-answer','14')
        await act('submit')
        await act('jump')
        await act('hint')
        choose('#pb-answer','6,0')
        await act('submit')
        Date.now=()=>real()+25*3600000
        click('[data-pb="reset"]')
        find('QB00084')
        window.dispatchEvent(new Event('focus'))
        for (let i=0;i<20 && !one('#pb-reason');i++) await new Promise(r=>setTimeout(r,20))
        await judge('两个奇度点不能构成回路',false,'否')
        pickReason('不同的起点和终点')
        await act('submit')
        const codes=['04-01','04-04']
        for (const code of codes) check(one('#pb-profile [data-id="'+code+'"]').textContent.includes('掌握度 100 分'),'跨卡掌握度 '+code)
        click('#coach-return')
        for (let i=0;i<100 && one('#dashboard').hidden;i++) await new Promise(r=>setTimeout(r,20))
        click('#guide-all')
        const status=code=>one('#guide-list [data-code="'+code+'"]')?.closest('.status-guide-row')?.textContent
        for (const code of codes) check(status(code)?.includes('独立通过'),'跨卡首页状态 '+code)
        check(status('03-05')?.includes('重点突破'),'复测失败同步首页')
        Date.now=real
      }
    }
    document.body.textContent='PRACTICE_PASS'
  } catch(e) { document.body.textContent='PRACTICE_FAIL '+e.message }
}

const dir=mkdtempSync(join(tmpdir(),'practice-ui-'))
const server=createAppServer({filename:':memory:'})
const inject=html=>html.replace('</body>',()=>'<script type="module">('+checkPractice.toString()+')()</script></body>')
server.prependListener('request',(req,res)=>{
  if (!req.url.startsWith('/api/')) {
    const end=res.end.bind(res)
    res.end=html=>end(inject(html))
  }
})
try {
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  const url='http://127.0.0.1:'+server.address().port+'/'
  const file=join(dir,'practice.html')
  writeFileSync(file,inject(buildPage()))
  const trial=join(dir,'trial.html')
  writeFileSync(trial,inject(buildPage({trialOnly:true})))
  const reminders=join(dir,'reminders.html')
  // 用真实判题逻辑预置一条即将到期的记录，让页面在不点击、不刷新的情况下跨过到期点。
  writeFileSync(reminders,inject(buildPage().replace('<script type="module">',`<script type="module">
    import { advance } from '#app/core/practice'
    import { RETEST_DELAY } from '#app/core/attempts'
    // 固定载入期间的时钟，避免启动耗时吞掉测试窗口。定时器仍使用浏览器实现。
    const start=Date.now()
    Date.now=()=>start
    const q=JSON.parse(document.querySelector('#practice-data').textContent).find(q=>q.id.startsWith('QB00130'))
    const wrong=advance(q,null,{revision:0,action:'submit',input:'800'},Date.now()-RETEST_DELAY+1000)
    localStorage.setItem('brainsheet-practice-v1',JSON.stringify({[q.id]:wrong}))
  `)))
  const pages=[url,url+'?restore#training',pathToFileURL(file).href,pathToFileURL(trial).href,pathToFileURL(reminders).href+'#training']
  for (const [index,page] of pages.entries()) {
    const {stdout}=await promisify(execFile)(process.env.CHROME_BIN || 'google-chrome',[
      '--headless','--disable-gpu','--no-first-run','--user-data-dir='+join(dir,'chrome'+index),
      '--virtual-time-budget=6000','--dump-dom',page
    ],{encoding:'utf8',timeout:30000,maxBuffer:8*1024*1024,windowsHide:true})
    const text=stdout.match(/<body[^>]*>([^<]*)/)?.[1] || ''
    assert.equal(text.trim(),'PRACTICE_PASS','场景 '+index+' '+text.slice(0,200))
    console.log(['正式服务交互','新浏览器恢复','单文件离线练习','243题独立试练','自动到期和提交同步'][index]+'通过')
  }
} finally {
  server.close()
  rmSync(dir,{recursive:true,force:true,maxRetries:3})
}
