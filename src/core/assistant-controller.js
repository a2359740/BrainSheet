import {
  ASSISTANT_ACTIONS,
  ASSISTANT_WELCOME,
  formatAssistantContext,
  parseAssistantReply
} from '#app/components/assistant'

const ASSISTANT_SKILL_ID = 'platform-learning-assistant'
const ASSISTANT_MAX_TOKENS = 1600

export function createAssistantController({
  agent,
  keyStore,
  openKeys = async () => {},
  notify = () => {},
  actions = {},
  getContext = () => ({}),
  document: doc = globalThis.document
} = {}) {
  const $ = id => doc?.getElementById?.(id)
  const widget = $('assistant-widget')
  const panel = $('assistant-panel')
  const toggle = $('assistant-toggle')
  const closeButton = $('assistant-close')
  const messages = $('assistant-messages')
  const keyNote = $('assistant-key-note')
  const statusNode = $('assistant-status')
  const form = $('assistant-form')
  const input = $('assistant-input')
  const sendButton = $('assistant-send')
  if (!widget || !panel || !toggle || !messages || !form || !input || !sendButton) {
    return {
      open: async () => {},
      close: () => {},
      send: async () => {},
      runAction: async () => {},
      refresh: async () => {}
    }
  }

  let isOpen = false
  let saved = []
  let busy = false
  let abort = null
  let welcomeShown = false
  const conversation = []

  async function loadSaved() {
    try {
      saved = keyStore?.list ? await keyStore.list() : []
    } catch {
      saved = []
    }
    if (!Array.isArray(saved)) saved = []
    return saved
  }

  function activeRecord() {
    if (!saved.length) return null
    return [...saved].sort((a, b) => (Number(b.updatedAt) || 0) - (Number(a.updatedAt) || 0))[0]
  }

  function scrollMessages() {
    if (messages) messages.scrollTop = messages.scrollHeight
  }

  function updateControls() {
    const hasKey = saved.length > 0
    if (input) input.disabled = !hasKey
    if (sendButton) {
      sendButton.disabled = !hasKey
      sendButton.textContent = busy ? '停止' : '发送'
    }
    if (keyNote) keyNote.hidden = hasKey
    if (statusNode) {
      statusNode.textContent = busy
        ? '正在思考…'
        : hasKey ? '学习教练 · 使用助手' : '尚未配置模型 · 可点快捷入口'
    }
  }

  function appendBubble(role, text) {
    const bubble = doc.createElement('div')
    bubble.className = 'assistant-msg ' + role
    bubble.textContent = text
    messages.append(bubble)
    scrollMessages()
    return bubble
  }

  function appendNotice(text, kind = 'info') {
    const notice = doc.createElement('div')
    notice.className = 'assistant-notice ' + kind
    notice.textContent = text
    if (kind === 'error') notice.setAttribute('role', 'alert')
    messages.append(notice)
    scrollMessages()
    return notice
  }

  function appendActionButtons(bubble, actionIds) {
    const list = (Array.isArray(actionIds) ? actionIds : [])
      .filter(id => ASSISTANT_ACTIONS[id])
    if (!list.length) return
    const box = doc.createElement('div')
    box.className = 'assistant-msg-actions'
    for (const id of list) {
      const button = doc.createElement('button')
      button.type = 'button'
      button.className = 'assistant-action'
      button.dataset.assistantJump = id
      button.textContent = ASSISTANT_ACTIONS[id].label
      box.append(button)
    }
    bubble.append(box)
    scrollMessages()
  }

  function paintWelcome() {
    if (welcomeShown) return
    welcomeShown = true
    messages.replaceChildren()
    appendBubble('assistant', ASSISTANT_WELCOME)
  }

  async function openPanel() {
    if (!isOpen) {
      isOpen = true
      panel.hidden = false
      toggle.setAttribute('aria-expanded', 'true')
      widget.classList?.add('open')
    }
    await loadSaved()
    if (!welcomeShown) paintWelcome()
    updateControls()
    if (saved.length && typeof input.focus === 'function') input.focus()
  }

  function closePanel() {
    if (!isOpen) return
    isOpen = false
    panel.hidden = true
    toggle.setAttribute('aria-expanded', 'false')
    widget.classList?.remove('open')
  }

  async function runAction(id) {
    if (!ASSISTANT_ACTIONS[id]) return
    if (id === 'keys') {
      closePanel()
      try {
        await openKeys()
      } catch (error) {
        notify('模型配置打开失败：' + String(error?.message || '未知错误'))
      }
      return
    }
    const handler = actions[id]
    if (typeof handler !== 'function') {
      notify('该功能入口暂不可用')
      return
    }
    closePanel()
    try {
      await handler()
    } catch (error) {
      notify('打开功能失败：' + String(error?.message || '未知错误'))
    }
  }

  async function sendMessage(overrideText = null) {
    if (busy) return
    const text = String(overrideText ?? input?.value ?? '').trim()
    if (!text) return
    const record = activeRecord()
    if (!record) {
      notify('请先配置模型')
      await openKeys()
      return
    }
    if (!record.model) {
      notify('请先在模型配置中填写模型名称')
      await openKeys()
      return
    }
    const userBubble = appendBubble('user', text)
    const assistantBubble = appendBubble('assistant', '')
    assistantBubble.classList?.add('streaming')
    conversation.push({ role: 'user', content: text })
    if (input) input.value = ''
    busy = true
    abort = new AbortController()
    updateControls()
    let answer = ''
    try {
      const result = await agent.run({
        providerId: record.provider,
        model: record.model,
        messages: conversation.slice(-12),
        context: formatAssistantContext(getContext?.() || {}),
        task: {
          heading: '当前任务：平台 AI 助手',
          intro: '你是《会了么》全局 AI 助手“小会”。必须遵守 platform-learning-assistant SKILL：既能以学习教练身份讲解知识点，也能说明平台功能并用 [[action:...]] 标记提示用户打开对应功能。'
        },
        skillIds: [ASSISTANT_SKILL_ID],
        maxTokens: ASSISTANT_MAX_TOKENS,
        signal: abort.signal,
        onEvent: event => {
          if (!event || event.type !== 'delta') return
          answer += event.text || ''
          const parsed = parseAssistantReply(answer)
          assistantBubble.textContent = parsed.text || '…'
          scrollMessages()
        }
      })
      const finalRaw = String(result?.text ?? answer)
      const parsed = parseAssistantReply(finalRaw)
      assistantBubble.textContent = parsed.text || '（模型没有返回文本内容）'
      assistantBubble.classList?.remove('streaming')
      appendActionButtons(assistantBubble, parsed.actions)
      conversation.push({ role: 'assistant', content: finalRaw })
    } catch (error) {
      assistantBubble.classList?.remove('streaming')
      const stopped = error?.name === 'AbortError' || abort?.signal?.aborted
      if (stopped) {
        if (answer) {
          const parsed = parseAssistantReply(answer)
          assistantBubble.textContent = parsed.text || '已停止回答'
          appendActionButtons(assistantBubble, parsed.actions)
          conversation.push({ role: 'assistant', content: answer })
        } else {
          assistantBubble.remove?.()
          userBubble.remove?.()
          conversation.pop()
        }
        appendNotice('已停止回答', 'info')
      } else {
        assistantBubble.remove?.()
        userBubble.remove?.()
        conversation.pop()
        if (input && !input.value) input.value = text
        appendNotice('回答失败：' + String(error?.message || '未知错误'), 'error')
      }
    } finally {
      busy = false
      abort = null
      updateControls()
      scrollMessages()
    }
  }

  toggle.addEventListener('click', () => {
    if (isOpen) closePanel()
    else openPanel().catch(error => notify('AI 助手打开失败：' + String(error?.message || '未知错误')))
  })
  closeButton?.addEventListener('click', closePanel)
  form.addEventListener('submit', event => {
    event.preventDefault()
    if (busy) {
      abort?.abort()
      return
    }
    sendMessage().catch(error => notify('AI 助手发送失败：' + String(error?.message || '未知错误')))
  })
  input.addEventListener('keydown', event => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      event.preventDefault()
      if (!busy) sendMessage().catch(error => notify('AI 助手发送失败：' + String(error?.message || '未知错误')))
    }
  })
  widget.addEventListener('click', event => {
    const target = event.target?.closest?.('[data-assistant-jump]')
    if (!target) return
    event.preventDefault()
    runAction(target.dataset.assistantJump)
  })

  updateControls()
  return {
    open: openPanel,
    close: closePanel,
    send: sendMessage,
    runAction,
    refresh: loadSaved
  }
}
