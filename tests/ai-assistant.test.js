import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createSkillEngine, normalizeSkillManifest } from '#app/ai/skills'
import { buildPage } from '../scripts/build.mjs'
import {
  ASSISTANT_ACTIONS,
  formatAssistantContext,
  parseAssistantReply
} from '#app/components/assistant'
import { createAssistantController } from '#app/core/assistant-controller'

const baseline = JSON.parse(readFileSync(new URL('../data/skills.json', import.meta.url), 'utf8'))

function fakeElement(id = '') {
  const listeners = new Map()
  const attrs = new Map()
  const classes = new Set()
  const element = {
    id,
    hidden: false,
    disabled: false,
    value: '',
    textContent: '',
    className: '',
    type: '',
    dataset: {},
    children: [],
    parent: null,
    scrollTop: 0,
    scrollHeight: 0,
    focused: false,
    removed: false,
    classList: {
      add: (...names) => names.forEach(name => classes.add(name)),
      remove: (...names) => names.forEach(name => classes.delete(name)),
      contains: name => classes.has(name),
      toggle: (name, force) => {
        if (force === undefined ? !classes.has(name) : force) classes.add(name)
        else classes.delete(name)
      }
    },
    setAttribute(name, value) { attrs.set(name, String(value)) },
    getAttribute(name) { return attrs.has(name) ? attrs.get(name) : null },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, [])
      listeners.get(type).push(fn)
    },
    emit(type, event = {}) {
      for (const fn of listeners.get(type) || []) fn(event)
    },
    append(...nodes) {
      for (const node of nodes) {
        if (!node) continue
        node.parent = this
        this.children.push(node)
      }
    },
    replaceChildren(...nodes) {
      this.children = []
      this.append(...nodes)
    },
    remove() {
      if (this.parent) this.parent.children = this.parent.children.filter(node => node !== this)
      this.removed = true
    },
    focus() { this.focused = true }
  }
  return element
}

function fakeControllerEnv({ keyRecords = [], agent, actions = {}, openKeys } = {}) {
  const ids = [
    'assistant-widget', 'assistant-panel', 'assistant-toggle', 'assistant-close',
    'assistant-messages', 'assistant-key-note', 'assistant-status',
    'assistant-form', 'assistant-input', 'assistant-send'
  ]
  const nodes = Object.fromEntries(ids.map(id => [id, fakeElement(id)]))
  const doc = {
    getElementById: id => nodes[id] || null,
    createElement: () => fakeElement()
  }
  const notes = []
  let keyOpenCalls = 0
  const controller = createAssistantController({
    agent,
    keyStore: { list: async () => keyRecords },
    openKeys: openKeys || (async () => { keyOpenCalls++ }),
    notify: text => notes.push(text),
    actions,
    getContext: () => ({ page: '知识看板', mode: '知识看板' }),
    document: doc
  })
  return { controller, nodes, notes, getKeyOpenCalls: () => keyOpenCalls }
}

const flush = async () => {
  for (let i = 0; i < 8; i++) await new Promise(resolve => setTimeout(resolve, 0))
}

test('基线清单包含平台学习与使用助手 Skill 并注入离线回退提示词', async () => {
  const manifest = normalizeSkillManifest(baseline)
  const skill = manifest.skills.find(item => item.id === 'platform-learning-assistant')
  assert.ok(skill, '缺少 platform-learning-assistant Skill')
  assert.equal(skill.name, '平台学习与使用助手')
  for (const phrase of [
    '小会',
    '学习教练',
    '平台使用助手',
    '知识看板',
    '易混辨析',
    '能力训练',
    '知识背诵',
    '模拟考试',
    '[[action:exam]]',
    '不要声称你已经替用户点击'
  ]) {
    assert.ok(skill.instructions.includes(phrase), '助手 Skill 缺少：' + phrase)
  }
  assert.ok(skill.instructions.length <= 24000)
  const engine = createSkillEngine({
    cdnUrl: 'https://cdn.test/skills.json',
    fallback: baseline,
    fetchImpl: async () => { throw new Error('offline') }
  })
  await engine.load()
  const prompt = engine.getSystemPrompt({ skillIds: ['platform-learning-assistant'] })
  assert.match(prompt, /平台学习与使用助手/)
  assert.match(prompt, /\[\[action:exam\]\]/)
})

test('助手动作标记解析只保留白名单动作，并清理流式未闭合片段', () => {
  const parsed = parseAssistantReply('先去模拟考试练一套。\n[[action:exam]][[action:keys]][[action:bad]][[action:exam]]')
  assert.equal(parsed.text, '先去模拟考试练一套。')
  assert.deepEqual(parsed.actions, ['exam', 'keys'])
  assert.deepEqual(Object.keys(ASSISTANT_ACTIONS).sort(),
    ['board', 'exam', 'guide', 'keys', 'pairs', 'profile', 'recite', 'saved', 'training'])
  assert.deepEqual(parseAssistantReply('正在思考 [[action:ex'), { text: '正在思考', actions: [] })
  assert.match(formatAssistantContext({ page: '能力训练', mode: '知识看板' }), /当前页面：能力训练/)
})

test('助手浮窗在未配置模型时展示快捷入口，点击配置入口可打开模型配置', async () => {
  const env = fakeControllerEnv({ keyRecords: [] })
  await env.controller.open()
  assert.equal(env.nodes['assistant-panel'].hidden, false)
  assert.equal(env.nodes['assistant-toggle'].getAttribute('aria-expanded'), 'true')
  assert.equal(env.nodes['assistant-input'].disabled, true)
  assert.equal(env.nodes['assistant-key-note'].hidden, false)
  assert.match(env.nodes['assistant-messages'].children[0].textContent, /小会/)
  await env.controller.runAction('keys')
  assert.equal(env.getKeyOpenCalls(), 1)
  assert.equal(env.nodes['assistant-panel'].hidden, true)
})

test('助手可与模型对话、渲染动作按钮并跳转平台功能', async () => {
  const calls = []
  const opened = []
  const agent = {
    async run(options) {
      calls.push(options)
      options.onEvent({ type: 'delta', text: '模拟考试可以练整套卷。' })
      options.onEvent({ type: 'delta', text: '\n[[action:exam]]' })
      return { text: '模拟考试可以练整套卷。\n[[action:exam]]' }
    }
  }
  const env = fakeControllerEnv({
    keyRecords: [{ provider: 'openai', model: 'gpt-test', updatedAt: 10 }],
    agent,
    actions: { exam: () => opened.push('exam') }
  })
  await env.controller.open()
  assert.equal(env.nodes['assistant-input'].disabled, false)
  assert.equal(env.nodes['assistant-key-note'].hidden, true)
  env.nodes['assistant-input'].value = '怎么练模拟考试？'
  await env.controller.send()
  await flush()

  assert.equal(calls.length, 1)
  assert.deepEqual(calls[0].skillIds, ['platform-learning-assistant'])
  assert.equal(calls[0].maxTokens, 1600)
  assert.match(calls[0].context, /<assistant_context>/)
  assert.match(calls[0].task.heading, /平台 AI 助手/)
  assert.deepEqual(calls[0].messages, [{ role: 'user', content: '怎么练模拟考试？' }])

  const bubbles = env.nodes['assistant-messages'].children
  const assistant = bubbles[bubbles.length - 1]
  assert.equal(assistant.textContent, '模拟考试可以练整套卷。')
  assert.equal(assistant.children[0].children[0].dataset.assistantJump, 'exam')
  assert.equal(assistant.children[0].children[0].textContent, '模拟考试')

  await env.controller.runAction('exam')
  assert.deepEqual(opened, ['exam'])
  assert.equal(env.nodes['assistant-panel'].hidden, true)
})

test('离线页包含全局助手浮窗、快捷入口与助手 Skill', () => {
  const html = buildPage()
  assert.match(html, /id="assistant-widget"/)
  assert.match(html, /id="assistant-toggle"/)
  assert.match(html, /id="assistant-panel"/)
  assert.match(html, /data-assistant-jump="exam"/)
  assert.match(html, /data-assistant-jump="keys"/)
  assert.match(html, /data-assistant-jump="training"/)
  assert.match(html, /\.assistant-launcher/)
  assert.match(html, /platform-learning-assistant/)
  assert.match(html, /#app\/core\/assistant-controller/)
})
