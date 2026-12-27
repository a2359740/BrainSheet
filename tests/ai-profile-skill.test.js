import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createSkillEngine, normalizeSkillManifest } from '#app/ai/skills'
import { buildPage } from '../scripts/build.mjs'

const baseline = JSON.parse(readFileSync(new URL('../data/skills.json', import.meta.url), 'utf8'))

test('基线清单包含能力画像组卷 Skill 与四级掌握度规则', () => {
  const manifest = normalizeSkillManifest(baseline)
  const skill = manifest.skills.find(item => item.id === 'ability-profile-exam-composer')
  assert.ok(skill, '缺少 ability-profile-exam-composer Skill')
  assert.equal(skill.name, '能力画像组卷')
  for (const phrase of [
    '同等学力申硕',
    '独立通过 > 待巩固 > 重点突破 > 尚未测试',
    '尚未测试',
    '重点突破',
    '待巩固',
    '独立通过',
    '题量',
    '考点分布',
    '难度',
    '不能编造',
    '模拟练习',
    '组卷方案',
    '试卷题目清单',
    '分布与缺口说明',
    '题型改写',
    '选择题/判断题 → 简答题或填空题',
    '原题型→输出题型'
  ]) {
    assert.ok(skill.instructions.includes(phrase), '技能说明缺少：' + phrase)
  }
  assert.match(skill.instructions, /掌握度越低，选题权重越高/)
  assert.match(skill.instructions, /不得包装成真题/)
})

test('能力画像组卷 Skill 随离线构建嵌入并在离线回退时注入系统提示词', async () => {
  const html = buildPage()
  const match = html.match(/<script type="application\/json" id="skills-baseline">([^<]+)<\/script>/)
  assert.ok(match, '离线页缺少 skills-baseline 嵌入数据')
  const embedded = JSON.parse(match[1])
  const embeddedSkill = embedded.skills.find(item => item.id === 'ability-profile-exam-composer')
  assert.ok(embeddedSkill, '离线页未嵌入能力画像组卷 Skill')
  assert.match(embeddedSkill.instructions, /独立通过 > 待巩固 > 重点突破 > 尚未测试/)

  const engine = createSkillEngine({
    cdnUrl: 'https://cdn.test/skills.json',
    fallback: baseline,
    fetchImpl: async () => { throw new Error('offline') }
  })
  const state = await engine.load()
  assert.equal(state.source, 'fallback')
  const prompt = engine.getSystemPrompt()
  assert.match(prompt, /ability-profile-exam-composer/)
  assert.match(prompt, /能力画像组卷/)
  assert.match(prompt, /独立通过 > 待巩固 > 重点突破 > 尚未测试/)
})
