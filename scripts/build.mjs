import { readdirSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { read, root, loadData } from './data.mjs'
import { DEFAULT_SKILL_CDN, DEFAULT_SKILL_TTL_MS } from '#app/ai/config'

const styles = ['base','layout','toolbar','cards','panels','dialog','responsive','properties','coach','recite','ai','account','subject','practice','exam','assistant']

// 源文件为原生 ESM。离线页通过 import map 内嵌同一份模块，无需下载运行库。
export function buildPage({ smoke = false, exercises = null, skillCdn, localProxy = false, trialOnly = false } = {}) {
  if (trialOnly && localProxy) throw Error('独立试练包仅供离线使用')
  const imports = {}
  const files = readdirSync(new URL('src/',root), { recursive:true })
    .filter(f => f.endsWith('.js')).map(f => f.replaceAll('\\','/')).sort()
  for (const file of files) {
    const key = '#app/' + file.slice(0,-3)
    imports[key] = 'data:text/javascript;base64,' + Buffer.from(read('src/'+file)).toString('base64')
  }
  const reciteTaunt = 'data:image/png;base64,' +
    readFileSync(new URL('src/assets/recite-taunt.png',root)).toString('base64')
  const css = styles.map(name => read('src/styles/'+name+'.css')).join('\n')
    .replaceAll('{{reciteTauntIcon}}', reciteTaunt)
  const brandIcon = 'data:image/svg+xml;base64,' + Buffer.from(read('src/components/brand.svg')).toString('base64')
  const catalog=loadData(exercises)
  let practice=''
  if (!localProxy) practice=read('data/practice.json')
  if (trialOnly) {
    const selected=JSON.parse(practice).filter(q=>q.trial).map(q=>{
      const { pathId, sameTaskId, sameTaskIds, ...rest }=q
      return {...rest,stage:'practice'}
    })
    practice=JSON.stringify(selected)
    Object.assign(catalog,{trialOnly:true,paths:[],references:[]})
  }
  const json = JSON.stringify(catalog).replaceAll('<','\\u003c')
  const skills = JSON.parse(read('data/skills.json'))
  const skillsJson = JSON.stringify(skills).replaceAll('<','\\u003c')
  const subjectsJson = JSON.stringify(JSON.parse(read('data/subjects.json'))).replaceAll('<','\\u003c')
  const aiConfig = JSON.stringify({
    skillCdn: skillCdn ?? (process.env.BRAINSHEET_SKILL_CDN || DEFAULT_SKILL_CDN),
    skillTtlMs: DEFAULT_SKILL_TTL_MS,
    localProxy: localProxy === true
  }).replaceAll('<','\\u003c')
  const scripts = [
    '<script type="importmap">' + JSON.stringify({imports}) + '</script>',
    '<script type="application/json" id="catalog">' + json + '</script>',
    localProxy ? '' : '<script type="application/json" id="practice-data">'+practice.replaceAll('<','\\u003c')+'</script>',
    '<script type="application/json" id="subjects">' + subjectsJson + '</script>',
    '<script type="application/json" id="skills-baseline">' + skillsJson + '</script>',
    '<script type="application/json" id="ai-config">' + aiConfig + '</script>',
    '<script type="module">',
    "import { mount } from '#app/core/app'",
    "mount(JSON.parse(document.getElementById('catalog').textContent))",
    smoke ? read('tests/browser-smoke.js') : '',
    '</script>'
  ]
  return read('src/components/shell.html')
    .replaceAll('{{brandIcon}}', brandIcon)
    .replace('<!-- STYLES -->', () => '<style>\n'+css+'</style>')
    .replace('<!-- MODULES -->', () => scripts.join('\n'))
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const out = new URL('dist/',root)
  const page = buildPage()
  mkdirSync(out,{recursive:true})
  writeFileSync(new URL('index.html',out),page)
  writeFileSync(new URL('trial.html',out),buildPage({trialOnly:true}))
  console.log('已生成 dist/index.html，可直接双击打开。')
}
