import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createSkillEngine, normalizeSkillManifest } from '#app/ai/skills'
import { buildPage } from '../scripts/build.mjs'

const baseline = JSON.parse(readFileSync(new URL('../data/skills.json', import.meta.url), 'utf8'))

test('基线清单包含同等学力离散数学与组合数学命题 Skill', () => {
  const manifest = normalizeSkillManifest(baseline)
  const skill = manifest.skills.find(item => item.id === 'tdxl-discrete-math-question-writer')
  assert.ok(skill, '缺少 tdxl-discrete-math-question-writer Skill')
  assert.equal(skill.name, '同等学力离散数学与组合数学命题')
  assert.match(skill.description, /考试大纲（第三版）/)
  assert.doesNotMatch(skill.description, /押题/)
  for (const phrase of [
    '计算机科学与技术学科综合水平全国统一考试大纲（第三版）',
    '满分 40 分',
    '4/6/16/14',
    '命题逻辑的等值演算与推理演算',
    '谓词逻辑的等值演算和推理演算',
    '集合与关系',
    '图论的基本概念、路与回路',
    '树、平面图与图的着色',
    '代数结构',
    '排列与组合',
    '母函数与递推关系',
    '容斥原理和鸽巢原理',
    'Polya 定理',
    '参考答案与评分标准',
    '双向细目表',
    '自编模拟练习',
    '不得包装成真题',
    '考频只能来自运行时单独提供的考频文件',
    '不编造真题题号、教材页码、考试年份',
    '分步评分标准',
    '题库原题改写与题型转换',
    '选择题、填空题可以改为简答题',
    'sourceQuestionId',
    '干扰项'
  ]) {
    assert.ok(skill.instructions.includes(phrase), '技能说明缺少：' + phrase)
  }
  assert.ok(skill.instructions.length <= 24000, '技能说明超出单技能长度限制')
  const total = manifest.skills.reduce((sum, item) => sum + item.instructions.length, 0)
  assert.ok(total <= 120000, '全部技能说明超出总长度限制')
})

test('命题 Skill 随离线构建嵌入并在离线回退时注入系统提示词', async () => {
  const html = buildPage()
  const match = html.match(/<script type="application\/json" id="skills-baseline">([^<]+)<\/script>/)
  assert.ok(match, '离线页缺少 skills-baseline 嵌入数据')
  const embedded = JSON.parse(match[1])
  const embeddedSkill = embedded.skills.find(item => item.id === 'tdxl-discrete-math-question-writer')
  assert.ok(embeddedSkill, '离线页未嵌入命题 Skill')
  assert.match(embeddedSkill.instructions, /自编模拟练习/)

  const engine = createSkillEngine({
    cdnUrl: 'https://cdn.test/skills.json',
    fallback: baseline,
    fetchImpl: async () => { throw new Error('offline') }
  })
  const state = await engine.load()
  assert.equal(state.source, 'fallback')
  const prompt = engine.getSystemPrompt()
  assert.match(prompt, /tdxl-discrete-math-question-writer/)
  assert.match(prompt, /同等学力离散数学与组合数学命题/)
  assert.match(prompt, /4\/6\/16\/14/)
  assert.match(prompt, /题库原题改写与题型转换/)
})
