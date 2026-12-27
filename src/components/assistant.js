export const ASSISTANT_ACTIONS = Object.freeze({
  board: { label: '知识看板', description: '查看知识速览与章节考点' },
  pairs: { label: '易混辨析', description: '成对比较易混概念' },
  training: { label: '能力训练', description: '进入考纲题库训练' },
  recite: { label: '知识背诵', description: '开始遗忘曲线背诵' },
  exam: { label: '模拟考试', description: '生成或继续自编模拟练习卷' },
  guide: { label: '全部考点', description: '分页查看考点学习情况' },
  saved: { label: '我的收藏', description: '查看已收藏的考点' },
  profile: { label: '章节学习进度', description: '展开九章学习进度' },
  keys: { label: '模型配置', description: '配置 AI 模型 API Key' }
})

export const ASSISTANT_WELCOME = '你好，我是小会，你的学习教练和平台使用助手。可以问我知识点、复习安排，或者平台功能怎么用；也可以直接点下面的快捷入口。'

export function parseAssistantReply(raw) {
  const actions = []
  let text = String(raw ?? '').replace(/\[\[action:([a-z-]+)\]\]/g, (_, id) => {
    if (ASSISTANT_ACTIONS[id] && !actions.includes(id)) actions.push(id)
    return ''
  })
  // 流式输出时隐藏尚未闭合的动作标记，避免把内部标记显示给用户。
  text = text.replace(/\[\[action(?::[a-z-]*)?$/i, '')
  text = text.replace(/\n{3,}/g, '\n\n').trim()
  return { text, actions }
}

export function formatAssistantContext({ page = '知识看板', mode = '知识看板' } = {}) {
  return [
    '<assistant_context>',
    '当前页面：' + page,
    '当前看板模式：' + mode,
    '可用动作标记：' + Object.keys(ASSISTANT_ACTIONS).join(', '),
    '</assistant_context>'
  ].join('\n')
}
