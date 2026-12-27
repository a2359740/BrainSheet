import {
  EXAM_COMPOSE_SECTIONS,
  EXAM_SKILL_ID,
  buildExamPrompt,
  buildExamSectionPrompt,
  buildExamTaskContext,
  createExamRecord,
  declineExamRecord,
  exitExamRecord,
  extractExamJson,
  findExam,
  isExamAnswerGiven,
  loadExams,
  parseExamPaper,
  persistExams,
  retakeExamRecord,
  selectExamSources,
  selfScoreExamRecord,
  startExamRecord,
  submitExamRecord
} from '#app/core/mock-exam'
import {
  renderExamComposing,
  renderExamHome,
  renderExamPrompt,
  renderExamResult,
  renderExamTaking
} from '#app/components/exam'

const EXAM_MAX_TOKENS = 8192
const COMPOSE_SAVE_INTERVAL = 600

function currentQuestionOf(record) {
  const questions = record?.paper?.questions ?? []
  if (!questions.length) return null
  return questions.find(question => question.id === record.lastQuestionId) ||
    questions.find(question => !isExamAnswerGiven(record.answers?.[question.id]?.input)) ||
    questions[0]
}

export function createExamController({
  agent,
  keyStore,
  openKeys = () => {},
  notify = () => {},
  getStorage = () => globalThis.localStorage,
  document: doc = globalThis.document,
  now = () => Date.now(),
  maxTokens = EXAM_MAX_TOKENS,
  questionBank = [],
  loadSources = null,
  confirmDelete = message => globalThis.confirm ? globalThis.confirm(message) : true
} = {}) {
  const dialog = doc?.getElementById?.('exam-dialog')
  const body = doc?.getElementById?.('exam-body')
  const titleNode = doc?.getElementById?.('exam-title')
  if (!dialog || !body) return { open: () => {}, refresh: () => {} }

  let records = []
  let view = 'list'
  let currentId = null
  let activeCompose = null
  let starting = false
  let warnedStorage = false
  let lastPaintedView = ''

  function pushEvent(record, text, kind = 'info') {
    if (!record.process || typeof record.process !== 'object') {
      record.process = {
        startedAt: now(), finishedAt: null, cancelled: false, stage: '',
        error: '', events: [], partial: '', raw: ''
      }
    }
    if (!Array.isArray(record.process.events)) record.process.events = []
    record.process.stage = String(text || '')
    record.process.events.push({ at: now(), text: String(text || ''), ...(kind === 'error' ? { kind } : {}) })
    if (record.process.events.length > 80) record.process.events = record.process.events.slice(-80)
  }

  function save(record, { touch = true } = {}) {
    if (record && touch) record.updatedAt = now()
    const ok = persistExams(records, getStorage)
    if (!ok && !warnedStorage) {
      warnedStorage = true
      notify('本机存储不可用，模拟考试进度仅保留至本次关闭')
    }
    return ok
  }

  function load() {
    records = loadExams(getStorage)
    let changed = false
    for (const record of records) {
      if (record.status === 'composing') {
        record.status = 'failed'
        record.process.cancelled = false
        record.process.error = '上次组卷未完成，可重新编题'
        record.process.finishedAt ??= record.updatedAt || now()
        pushEvent(record, '上次组卷中断', 'error')
        record.updatedAt = now()
        changed = true
      }
    }
    if (changed) persistExams(records, getStorage)
    return records
  }
  load()

  function currentRecord() {
    return currentId ? findExam(records, currentId) : null
  }

  function currentQuestion() {
    return currentQuestionOf(currentRecord())
  }

  function paint({ reset = false } = {}) {
    const record = currentRecord()
    let html = ''
    let title = '模拟考试'
    if (view === 'composing' && record) {
      html = renderExamComposing(record)
      title = '模拟考试 · 编题'
    } else if (view === 'prompt' && record?.paper) {
      html = renderExamPrompt(record)
      title = '模拟考试 · 确认开始'
    } else if (view === 'exam' && record?.paper && record.status === 'in_progress') {
      const question = currentQuestionOf(record)
      html = renderExamTaking(record, question?.id)
      title = '模拟考试 · 作答'
    } else if (view === 'result' && record?.paper && record.result) {
      html = renderExamResult(record)
      title = '模拟考试 · 成绩与解析'
    } else {
      view = 'list'
      html = renderExamHome(records)
      title = '模拟考试'
    }
    body.innerHTML = html
    if (titleNode) titleNode.textContent = title
    const closeButton = dialog.querySelector?.('[data-exam-action="close"]')
    if (typeof closeButton?.setAttribute === 'function') {
      const backToList = view !== 'list'
      closeButton.setAttribute('aria-label', backToList ? '返回模拟考试列表' : '关闭模拟考试')
      closeButton.setAttribute('title', backToList ? '返回试卷列表' : '关闭')
    }
    const deleteButton = dialog.querySelector?.('[data-exam-action="delete"]')
    if (deleteButton) {
      const canDelete = view !== 'list' && !!record
      deleteButton.hidden = !canDelete
      if (canDelete && typeof deleteButton.setAttribute === 'function') {
        deleteButton.setAttribute('aria-label', '删除模拟试卷 ' + record.name)
        deleteButton.setAttribute('title', '删除当前试卷')
      }
    }
    if (view === 'exam' && record) bindExamField(record)
    if (reset || view !== lastPaintedView) {
      const scroller = dialog.querySelector('.exam-modal')
      if (scroller) scroller.scrollTop = 0
    }
    lastPaintedView = view
  }

  function updateComposeStage(record) {
    if (!dialog.open || view !== 'composing' || currentId !== record.id) return
    const node = body.querySelector('#exam-stage')
    if (!node || !record.process?.stage) return
    node.textContent = record.process.stage
  }

  function bindExamField(record) {
    const field = body.querySelector('#exam-answer')
    if (!field) return
    const question = currentQuestionOf(record)
    if (!question) return
    field.addEventListener('input', () => {
      if (!dialog.open || view !== 'exam') return
      const existing = record.answers?.[question.id] || {}
      record.answers = {
        ...(record.answers && typeof record.answers === 'object' ? record.answers : {}),
        [question.id]: { ...existing, input: field.value, updatedAt: now() }
      }
      save(record)
      updateProgressDom(record)
    })
  }

  function updateProgressDom(record) {
    const questions = record.paper?.questions ?? []
    const answered = questions.filter(question =>
      isExamAnswerGiven(record.answers?.[question.id]?.input)).length
    const count = body.querySelector('#exam-answered')
    if (count) count.textContent = answered + ' / ' + questions.length + ' 已答'
    for (const button of body.querySelectorAll('.exam-grid-btn')) {
      const qid = button.dataset.qid
      if (!qid) continue
      button.classList.toggle('is-answered', isExamAnswerGiven(record.answers?.[qid]?.input))
    }
  }

  function syncExamField() {
    if (view !== 'exam') return
    const record = currentRecord()
    if (!record || record.status !== 'in_progress' || !record.paper) return
    const field = body.querySelector('#exam-answer')
    if (!field || typeof field.value !== 'string') return
    const question = currentQuestionOf(record)
    if (!question) return
    const previous = record.answers?.[question.id]?.input ?? ''
    if (field.value === previous) return
    record.answers = {
      ...(record.answers && typeof record.answers === 'object' ? record.answers : {}),
      [question.id]: {
        ...(record.answers?.[question.id] || {}),
        input: field.value,
        updatedAt: now()
      }
    }
    record.lastQuestionId = question.id
    save(record)
    updateProgressDom(record)
  }

  async function resolveModel() {
    if (!keyStore || typeof keyStore.list !== 'function') {
      notify('模型配置暂不可用，请先打开模型配置')
      return null
    }
    let saved
    try {
      saved = await keyStore.list()
    } catch (error) {
      notify('模型配置读取失败：' + String(error?.message || '未知错误'))
      return null
    }
    if (!Array.isArray(saved) || !saved.length) {
      notify('请先在右上角模型配置中保存模型密钥')
      openKeys?.()
      return null
    }
    const record = [...saved].sort((a, b) =>
      (Number(b.updatedAt) || 0) - (Number(a.updatedAt) || 0))[0]
    if (!record.model) {
      notify('请先在模型配置中填写模型名称')
      openKeys?.()
      return null
    }
    return record
  }

  async function resolveExamSources(record) {
    if (typeof loadSources === 'function') {
      try {
        const loaded = await loadSources(record)
        return Array.isArray(loaded) ? loaded : []
      } catch (error) {
        notify('题库原题读取失败，将按大纲原创：' + String(error?.message || '未知错误'))
        return []
      }
    }
    return selectExamSources(questionBank, { seed: record.name })
  }

  async function runCompose(record, modelRecord) {
    record.status = 'composing'
    record.process = {
      startedAt: now(),
      finishedAt: null,
      cancelled: false,
      stage: '',
      error: '',
      events: [],
      partial: '',
      raw: ''
    }
    record.updatedAt = now()
    pushEvent(record, '正在准备组卷…')
    save(record)

    const sources = await resolveExamSources(record)
    record.process.sourceCount = sources.length
    record.process.sourceQuestions = sources.map(source => ({
      id: source.id,
      type: source.type,
      ...(source.module ? { module: source.module } : {})
    }))
    save(record, { touch: false })

    const controller = new AbortController()
    const job = { id: record.id, abort: controller, discarded: false }
    activeCompose = job
    if (dialog.open && view === 'composing' && currentId === record.id) paint({ reset: true })
    let streamed = ''
    const sectionStreams = EXAM_COMPOSE_SECTIONS.map(() => '')
    let planningStageSet = false
    let writingStageSet = false
    let reviewStageSet = false
    let lastSaveAt = now()
    const persistPartial = () => {
      const current = now()
      if (current - lastSaveAt >= COMPOSE_SAVE_INTERVAL) {
        lastSaveAt = current
        save(record, { touch: false })
      }
    }
    const onComposeEvent = (event, sectionIndex = -1) => {
      if (!event) return
      if (event.type === 'skills') {
        if (planningStageSet) return
        planningStageSet = true
        pushEvent(record, '正在规划题型与分值…')
        save(record)
        updateComposeStage(record)
      } else if (event.type === 'delta') {
        const text = event.text || ''
        if (sectionIndex >= 0) sectionStreams[sectionIndex] += text
        else streamed += text
        record.process.partial = sectionIndex >= 0 ? sectionStreams.join('\n') : streamed
        if (!writingStageSet) {
          writingStageSet = true
          pushEvent(record, '正在编写题目与参考答案…')
          save(record)
          updateComposeStage(record)
        }
        persistPartial()
      } else if (event.type === 'tool') {
        if (reviewStageSet) return
        reviewStageSet = true
        pushEvent(record, '正在复核题目与评分标准…')
        save(record)
        updateComposeStage(record)
      }
    }
    const taskIntro = '以下上下文由前端在本次请求前注入，用于说明本次自编模拟练习卷的编号、模板与口径；它是任务资料，不是用户自由输入。必须遵守命题 SKILL、自编/模拟练习口径和只返回 JSON 的约束。'
    try {
      let raw = ''
      if (sources.length >= 11) {
        const sectionTokens = Math.max(1, Math.min(maxTokens, 4096))
        const results = await Promise.all(EXAM_COMPOSE_SECTIONS.map((section, index) => agent.run({
          providerId: modelRecord.provider,
          model: modelRecord.model,
          messages: [{ role: 'user', content: buildExamSectionPrompt(record, sources, section, index) }],
          context: buildExamTaskContext(record, sources),
          task: {
            heading: '当前任务：模拟考试编题 · ' + section.title,
            intro: taskIntro
          },
          skillIds: [EXAM_SKILL_ID],
          maxTokens: sectionTokens,
          signal: controller.signal,
          onEvent: event => onComposeEvent(event, index)
        })))
        const questions = []
        results.forEach((result, index) => {
          const section = EXAM_COMPOSE_SECTIONS[index]
          const text = String(result?.text || sectionStreams[index] || '').trim()
          if (!text) throw new Error('“' + section.title + '”没有返回内容，请重新编题')
          const value = extractExamJson(text)
          const list = Array.isArray(value.questions) ? value.questions
            : Array.isArray(value.sections)
              ? value.sections.flatMap(item => Array.isArray(item.questions) ? item.questions : [])
              : []
          if (list.length < section.count) {
            throw new Error('“' + section.title + '”返回题目不足，请重新编题')
          }
          list.slice(0, section.count).forEach((question, questionIndex) => {
            questions.push({
              ...question,
              sectionId: section.id,
              sectionTitle: section.title,
              score: section.scores[questionIndex]
            })
          })
        })
        raw = JSON.stringify({
          title: record.name + ' 自编模拟练习卷',
          note: '本卷为自编/模拟练习，不是真题、官方样题、真题预测或押题。',
          totalScore: 40,
          questions
        })
      } else {
        const result = await agent.run({
          providerId: modelRecord.provider,
          model: modelRecord.model,
          messages: [{ role: 'user', content: buildExamPrompt(record, sources) }],
          context: buildExamTaskContext(record, sources),
          task: {
            heading: '当前任务：模拟考试编题',
            intro: taskIntro
          },
          skillIds: [EXAM_SKILL_ID],
          maxTokens,
          signal: controller.signal,
          onEvent: event => onComposeEvent(event)
        })
        raw = String(result?.text || streamed || record.process.partial || '').trim()
      }
      if (!raw) throw new Error('本次编题没有返回内容，请重新编题')
      if (!findExam(records, record.id)) return
      pushEvent(record, '正在核对参考答案与评分标准…')
      save(record)
      updateComposeStage(record)
      const parsed = parseExamPaper(raw, {
        name: record.name,
        now: now(),
        sourceIds: sources.map(source => source.id)
      })
      record.paper = parsed.paper
      record.answerIndex = parsed.answerIndex
      record.status = 'ready'
      record.process.raw = raw
      record.process.partial = ''
      record.process.finishedAt = now()
      record.process.error = ''
      record.process.cancelled = false
      pushEvent(record, '组卷完成 · 共 ' + parsed.paper.questions.length + ' 题 / ' +
        parsed.paper.totalScore + ' 分')
      save(record)
      if (dialog.open) {
        if (view === 'composing' && currentId === record.id) {
          view = 'prompt'
          currentId = record.id
          paint({ reset: true })
        } else if (view === 'list') {
          paint()
        }
      }
      notify('模拟试卷已生成，共 ' + parsed.paper.questions.length + ' 题，是否开始考试？')
    } catch (error) {
      if (!findExam(records, record.id)) return
      const cancelled = controller.signal.aborted
      if (!cancelled) controller.abort()
      record.status = 'failed'
      record.process.cancelled = cancelled
      record.process.error = cancelled ? '已取消编题' : String(error?.message || '编题未完成，请重新编题')
      record.process.finishedAt = now()
      pushEvent(record, cancelled ? '已取消编题' : '编题未完成', 'error')
      save(record)
      if (dialog.open && ((view === 'composing' && currentId === record.id) || view === 'list')) paint()
      if (cancelled) notify('已取消编题')
      else notify('编题未完成：' + record.process.error)
    } finally {
      if (activeCompose === job) activeCompose = null
    }
  }

  async function startNewExam() {
    if (starting || activeCompose) {
      notify('正在编题，请稍候')
      return
    }
    starting = true
    try {
      const modelRecord = await resolveModel()
      if (!modelRecord) return
      const record = createExamRecord(records, now())
      records.push(record)
      save(record)
      currentId = record.id
      view = 'composing'
      await runCompose(record, modelRecord)
    } finally {
      starting = false
    }
  }

  async function retryExam(id) {
    if (starting || activeCompose) {
      notify('正在编题，请稍候')
      return
    }
    const record = findExam(records, id)
    if (!record) return
    starting = true
    try {
      const modelRecord = await resolveModel()
      if (!modelRecord) return
      currentId = record.id
      view = 'composing'
      await runCompose(record, modelRecord)
    } finally {
      starting = false
    }
  }

  function cancelCompose(id) {
    const record = findExam(records, id) || currentRecord()
    if (!record) return
    if (activeCompose && activeCompose.id === record.id) {
      activeCompose.abort.abort()
      return
    }
    if (record.status === 'composing') {
      record.status = 'failed'
      record.process.cancelled = true
      record.process.error = '已取消编题'
      record.process.finishedAt = now()
      pushEvent(record, '已取消编题', 'error')
      save(record)
      currentId = record.id
      view = 'composing'
      paint()
    }
  }

  function openPrompt(id) {
    const record = findExam(records, id)
    if (!record) return
    if (record.status === 'in_progress') {
      resumeExam(id)
      return
    }
    currentId = record.id
    view = record.status === 'ready' ? 'prompt' : 'composing'
    paint({ reset: true })
  }

  function startExam(id) {
    const record = findExam(records, id) || currentRecord()
    if (!record || !record.paper) return
    if (record.status === 'submitted') {
      currentId = record.id
      view = 'result'
      paint({ reset: true })
      return
    }
    if (record.status === 'ready') startExamRecord(record, now())
    if (record.status !== 'in_progress') return
    if (!record.lastQuestionId) record.lastQuestionId = currentQuestionOf(record)?.id || null
    save(record)
    currentId = record.id
    view = 'exam'
    paint({ reset: true })
  }

  function resumeExam(id) {
    const record = findExam(records, id)
    if (!record) return
    if (record.status === 'submitted') {
      currentId = record.id
      view = 'result'
      paint({ reset: true })
      return
    }
    if (record.status === 'ready') {
      openPrompt(id)
      return
    }
    if (record.status !== 'in_progress') {
      currentId = record.id
      view = 'composing'
      paint({ reset: true })
      return
    }
    if (!currentQuestionOf(record)) return
    if (!record.lastQuestionId) record.lastQuestionId = currentQuestionOf(record).id
    save(record)
    currentId = record.id
    view = 'exam'
    paint({ reset: true })
  }

  function declineExam(id) {
    const record = findExam(records, id) || currentRecord()
    if (!record) return
    declineExamRecord(record, now())
    save(record)
    view = 'list'
    currentId = null
    paint({ reset: true })
    notify('已记录暂不开始，试卷已保存在本机')
  }

  function deleteExam(id) {
    const record = findExam(records, id) || currentRecord()
    if (!record) return
    const confirmed = confirmDelete(
      '确定删除模拟试卷 ' + record.name + '？试卷、参考答案与解析、作答记录和成绩都会从本机删除。题库与能力训练记录不会受影响。'
    )
    if (confirmed === false) return
    if (activeCompose?.id === record.id) {
      activeCompose.discarded = true
      activeCompose.abort.abort()
      activeCompose = null
    }
    const before = records.length
    records = records.filter(item => item.id !== record.id)
    if (records.length === before) return
    save(null, { touch: false })
    currentId = null
    view = 'list'
    paint({ reset: true })
    notify('模拟试卷已删除，题库和训练记录未受影响')
  }

  function retakeExam(id) {
    const record = findExam(records, id) || currentRecord()
    if (!record || record.status !== 'submitted') return
    retakeExamRecord(record, now())
    save(record)
    view = 'list'
    currentId = null
    paint({ reset: true })
    notify('试卷已重置为待开始，可重新作答')
  }

  function exitExam(id, { fromClose = false } = {}) {
    const record = findExam(records, id) || currentRecord()
    if (!record) return
    if (!fromClose) syncExamField()
    if (record.status === 'in_progress') {
      exitExamRecord(record, now())
      save(record)
    }
    if (!fromClose) {
      view = 'list'
      currentId = null
      paint({ reset: true })
      notify('作答进度已保存，可稍后继续考试')
    }
  }

  function pickOption(optionId) {
    syncExamField()
    const record = currentRecord()
    if (!record || record.status !== 'in_progress') return
    const question = currentQuestionOf(record)
    if (!question || !(question.options || []).some(option => option.id === optionId)) return
    const current = record.answers?.[question.id]?.input ?? ''
    let next = optionId
    if (question.type === 'multiple') {
      const ids = new Set(String(current).toUpperCase().match(/[A-Z]/g) || [])
      if (ids.has(optionId)) ids.delete(optionId)
      else ids.add(optionId)
      next = [...ids].sort().join('')
    }
    record.answers = {
      ...(record.answers && typeof record.answers === 'object' ? record.answers : {}),
      [question.id]: {
        ...(record.answers?.[question.id] || {}),
        input: next,
        updatedAt: now()
      }
    }
    record.lastQuestionId = question.id
    save(record)
    paint()
  }

  function moveQuestion(step) {
    syncExamField()
    const record = currentRecord()
    if (!record || record.status !== 'in_progress') return
    const questions = record.paper?.questions ?? []
    if (!questions.length) return
    const current = currentQuestionOf(record)
    const index = Math.max(0, questions.findIndex(question => question.id === current?.id))
    const next = questions[index + step]
    if (!next) return
    record.lastQuestionId = next.id
    save(record)
    paint({ reset: true })
  }

  function jumpQuestion(questionId) {
    syncExamField()
    const record = currentRecord()
    if (!record || record.status !== 'in_progress') return
    if (!(record.paper?.questions || []).some(question => question.id === questionId)) return
    record.lastQuestionId = questionId
    save(record)
    paint({ reset: true })
  }

  function submitExam(id) {
    const record = findExam(records, id) || currentRecord()
    if (!record || !record.paper) return
    syncExamField()
    if (record.status === 'submitted') {
      currentId = record.id
      view = 'result'
      paint({ reset: true })
      return
    }
    if (!['ready', 'in_progress'].includes(record.status)) return
    submitExamRecord(record, now())
    save(record)
    currentId = record.id
    view = 'result'
    paint({ reset: true })
    notify('已交卷：客观题已自动判分，计算/证明题请对照参考答案自评')
  }

  function selfScore(id, fractionValue) {
    const record = currentRecord()
    if (!record || record.status !== 'submitted') return
    const fraction = Number(fractionValue)
    if (![0, 0.5, 1].includes(fraction)) return
    selfScoreExamRecord(record, id, fraction, now())
    save(record)
    paint()
  }

  async function handleAction(action, id, data = {}) {
    if (action === 'new') {
      await startNewExam()
    } else if (action === 'retry') {
      await retryExam(id)
    } else if (action === 'cancel-compose') {
      cancelCompose(id)
    } else if (action === 'view-compose') {
      const record = findExam(records, id)
      if (!record) return
      currentId = record.id
      view = 'composing'
      paint({ reset: true })
    } else if (action === 'open-prompt') {
      openPrompt(id)
    } else if (action === 'start') {
      startExam(id)
    } else if (action === 'resume') {
      resumeExam(id)
    } else if (action === 'decline') {
      declineExam(id)
    } else if (action === 'exit') {
      exitExam(id)
    } else if (action === 'retake') {
      retakeExam(id)
    } else if (action === 'delete') {
      deleteExam(id)
    } else if (action === 'pick') {
      pickOption(String(data.id || ''))
    } else if (action === 'prev') {
      moveQuestion(-1)
    } else if (action === 'next') {
      moveQuestion(1)
    } else if (action === 'jump') {
      jumpQuestion(String(data.qid || ''))
    } else if (action === 'submit') {
      submitExam(id)
    } else if (action === 'self-score') {
      selfScore(String(data.id || ''), data.score)
    } else if (action === 'back' || action === 'close') {
      if (action === 'close' && view === 'list') {
        dialog.close()
        return
      }
      if (view === 'exam' && currentRecord()) {
        exitExam(currentRecord().id)
        return
      }
      const record = view === 'prompt' ? currentRecord() : null
      if (record?.status === 'ready' && !record.startedAt) {
        declineExamRecord(record, now())
        save(record)
        notify('已记录暂不开始，试卷已保存在本机')
      }
      view = 'list'
      currentId = null
      paint({ reset: true })
    } else if (action === 'result') {
      const record = findExam(records, id)
      if (!record || !record.result) return
      currentId = record.id
      view = 'result'
      paint({ reset: true })
    }
  }

  function open() {
    if (!dialog.open) {
      view = 'list'
      currentId = null
      dialog.showModal()
      paint({ reset: true })
    } else {
      view = 'list'
      currentId = null
      paint({ reset: true })
    }
  }

  dialog.addEventListener('close', () => {
    const record = currentRecord()
    if (view === 'prompt' && record?.status === 'ready' && !record.startedAt) {
      declineExamRecord(record, now())
      save(record)
    } else if (view === 'exam' && record) {
      syncExamField()
      if (record.status === 'in_progress') {
        exitExamRecord(record, now())
        save(record)
        notify('作答进度已保存，可稍后继续考试')
      }
    }
    view = 'list'
    currentId = null
    lastPaintedView = ''
  })

  doc.addEventListener('click', event => {
    const target = event.target
    // 点击弹窗外空白处不自动关闭模拟考试弹窗；列表页由关闭按钮关闭，子页面由关闭按钮返回列表。
    if (dialog.open && target === dialog) return
    const action = target?.closest?.('[data-exam-action]')
    if (action && dialog.contains(action)) {
      event.preventDefault()
      if (action.disabled) return
      handleAction(action.dataset.examAction, action.dataset.id, action.dataset)
        .catch(error => notify(String(error?.message || '模拟考试操作失败')))
      return
    }
    const entry = target?.closest?.('[data-exam="open"]')
    if (entry) {
      event.preventDefault()
      open()
    }
  })

  return {
    open,
    refresh: () => {
      records = loadExams(getStorage)
      if (dialog.open) paint()
    }
  }
}
