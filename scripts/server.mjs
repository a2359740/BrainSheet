import { createServer } from 'node:http'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { ProgressError } from '#app/core/attempts'
import { AI_PROXY_ROUTES, AI_PROXY_TARGETS } from '#app/ai/proxy'
import { buildPage } from './build.mjs'
import { read, root } from './data.mjs'
import { openProgress } from './progress.mjs'
import { practiceState } from '#app/core/practice'
import { selectExamSources } from '#app/core/mock-exam'

const defaultFile = fileURLToPath(new URL('local/brainsheet.db',root))
const AI_PROXY_BODY_LIMIT = 1024 * 1024

function defaultFetch(...args) {
  return globalThis.fetch(...args)
}

async function readBody(req, limit=4096) {
  if (req.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    throw new ProgressError(415,'请使用 application/json')
  }
  let size = 0
  const chunks = []
  for await (const chunk of req) {
    size += chunk.length
    if (size > limit) throw new ProgressError(413,'请求过大')
    chunks.push(chunk)
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString())
  } catch {
    throw new ProgressError(400,'JSON 格式错误')
  }
}

function json(res, status, data) {
  res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'})
  res.end(JSON.stringify(data))
}

function matchAiProxy(path) {
  for (const target of Object.values(AI_PROXY_TARGETS)) {
    if (path !== target.proxyPath && !path.startsWith(target.proxyPath + '/')) continue
    const suffix = path.slice(target.proxyPath.length)
    return { target, suffix, method: AI_PROXY_ROUTES[suffix] || null }
  }
  return null
}

function isSameOrigin(req) {
  const host = String(req.headers.host || '').toLowerCase()
  if (!/^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/.test(host)) return false
  const origin = req.headers.origin
  if (!origin) return true
  try {
    return new URL(origin).host.toLowerCase() === host
  } catch {
    return false
  }
}

async function readProxyJsonBody(req) {
  const type = req.headers['content-type']?.split(';')[0].trim().toLowerCase()
  if (type !== 'application/json') throw new ProgressError(415, '请使用 application/json')
  if (Number(req.headers['content-length']) > AI_PROXY_BODY_LIMIT) {
    throw new ProgressError(413, '请求过大')
  }
  let size = 0
  const chunks = []
  for await (const chunk of req) {
    size += chunk.length
    if (size > AI_PROXY_BODY_LIMIT) throw new ProgressError(413, '请求过大')
    chunks.push(chunk)
  }
  const text = Buffer.concat(chunks).toString('utf8')
  try {
    JSON.parse(text)
  } catch {
    throw new ProgressError(400, 'JSON 格式错误')
  }
  return text
}

async function handleAiProxy(req, res, route, { aiProxyFetch, proxyTimeoutMs }) {
  if (!isSameOrigin(req)) throw new ProgressError(403, '仅允许同源请求')
  if (!route.method) throw new ProgressError(404, '接口不存在')
  if (req.method !== route.method) throw new ProgressError(405, '请求方法无效')
  if (req.url.includes('?')) throw new ProgressError(400, '不支持查询参数')
  const authorization = String(req.headers.authorization || '').trim()
  if (!/^Bearer\s+\S+/.test(authorization)) throw new ProgressError(401, '缺少有效的 API Key')
  const body = route.method === 'POST' ? await readProxyJsonBody(req) : undefined
  const headers = { Authorization: authorization }
  if (body !== undefined) headers['Content-Type'] = 'application/json'

  const controller = new AbortController()
  const abortOnClose = () => {
    if (!res.writableEnded) controller.abort()
  }
  req.on('aborted', abortOnClose)
  res.on('close', abortOnClose)
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, proxyTimeoutMs)
  try {
    let upstream
    try {
      upstream = await aiProxyFetch(route.target.baseUrl + route.suffix, {
        method: route.method,
        headers,
        body,
        signal: controller.signal
      })
    } catch {
      if (res.destroyed || res.writableEnded) return
      if (timedOut) throw new ProgressError(504, '模型服务请求超时，请稍后重试')
      throw new ProgressError(502, '无法通过本机代理连接到 ' + route.target.label + '，请检查网络后重试')
    } finally {
      clearTimeout(timer)
    }
    const contentType = upstream.headers.get('content-type')
    if (contentType) res.setHeader('Content-Type', contentType)
    res.writeHead(upstream.status)
    if (!upstream.body) {
      res.end()
      return
    }
    await pipeline(Readable.fromWeb(upstream.body), res)
  } catch (error) {
    controller.abort()
    if (res.headersSent) {
      if (!res.destroyed && !res.writableEnded) res.destroy()
      return
    }
    if (error instanceof ProgressError) throw error
    throw new ProgressError(502, '本机模型代理暂不可用，请稍后重试')
  } finally {
    req.off('aborted', abortOnClose)
    res.off('close', abortOnClose)
  }
}

export function createAppServer({
  filename = defaultFile,
  now = Date.now,
  exercises = null,
  aiProxyFetch = defaultFetch,
  proxyTimeoutMs = 60000
} = {}) {
  const practice = JSON.parse(read('data/practice.json'))
  const allQuestions = practice.concat(JSON.parse(read('data/practice-reference.json')))
  const bank = new Map(allQuestions.map(q => [q.id,q]))
  const paths = new Map(JSON.parse(read('data/training-paths.json')).map(p => [p.id,p]))
  const store = openProgress(filename)
  const server = createServer(async (req,res) => {
    const path = req.url.split('?')[0]
    res.setHeader('Cache-Control','no-store')
    if (path === '/api/ai' || path.startsWith('/api/ai/')) {
      try {
        const route = matchAiProxy(path)
        if (!route) throw new ProgressError(404, '接口不存在')
        await handleAiProxy(req, res, route, { aiProxyFetch, proxyTimeoutMs })
      } catch (error) {
        if (res.headersSent) {
          if (!res.destroyed) res.destroy()
        } else if (!res.destroyed) {
          if (error instanceof ProgressError) json(res, error.status, { error: error.message })
          else json(res, 502, { error: '本机模型代理暂不可用，请稍后重试' })
        }
      }
      return
    }
    if (path.startsWith('/api/')) {
      try {
        if (path === '/api/practice' || path.startsWith('/api/practice/')) {
          if (!isSameOrigin(req)) throw new ProgressError(403,'仅允许同源请求')
          if (path === '/api/practice') {
            if (req.method !== 'GET') throw new ProgressError(405,'请求方法无效')
            const includeWritten = new URL(req.url,'http://localhost').searchParams.get('written') === '1'
            return json(res,200,practiceState(includeWritten ? allQuestions : practice,paths,store.practiceAll(),now()))
          }
          const q = bank.get(path.slice('/api/practice/'.length))
          if (!q) throw new ProgressError(404,'题目不存在')
          if (req.method !== 'PUT') throw new ProgressError(405,'请求方法无效')
          const body = await readBody(req,q.answer.mode==='reference' ? 16384 : 4096)
          return json(res,200,store.practiceSave(q,body,now,paths.get(q.pathId)))
        }
        if (path === '/api/exam-sources') {
          if (!isSameOrigin(req)) throw new ProgressError(403,'仅允许同源请求')
          if (req.method !== 'GET') throw new ProgressError(405,'请求方法无效')
          const params = new URL(req.url,'http://localhost').searchParams
          const seed = params.get('seed') || ''
          const requested = Number(params.get('count') || 11)
          const count = Number.isFinite(requested) ? Math.max(1, Math.min(20, Math.floor(requested))) : 11
          return json(res,200,{ sources: selectExamSources(allQuestions, { seed, count }) })
        }
        const id = path.match(/^\/api\/progress\/([a-z][a-z0-9-]*)$/)?.[1]
        if (!id && path !== '/api/progress') throw new ProgressError(404,'接口不存在')
        if (req.method !== (id ? 'PUT' : 'GET')) throw new ProgressError(405,'请求方法无效')
        if (exercises === null) throw new ProgressError(410,'旧训练已停用，请刷新页面')
        const data = id ? store.save(exercises,id,await readBody(req),now) : store.all()
        json(res,200,data)
      } catch (error) {
        if (error instanceof ProgressError) json(res,error.status,{error:error.message})
        else {
          console.error(error)
          json(res,500,{error:'学习进度暂不可用，请重试'})
        }
      }
      return
    }
    if (path === '/skills/manifest.json') {
      try {
        res.writeHead(200, { 'Content-Type':'application/json; charset=utf-8' })
        res.end(read('data/skills.json'))
      } catch {
        res.writeHead(500, { 'Content-Type':'application/json; charset=utf-8' })
        res.end(JSON.stringify({ error:'SKILL 清单暂不可用' }))
      }
      return
    }
    if (!['/','/index.html','/smoke'].includes(path)) {
      res.writeHead(404).end()
      return
    }
    try {
      const page = buildPage({ smoke:path === '/smoke', exercises, skillCdn:'/skills/manifest.json', localProxy:true })
      res.writeHead(200, { 'Content-Type':'text/html; charset=utf-8' })
      res.end(page)
    } catch (e) {
      res.writeHead(500, { 'Content-Type':'text/plain; charset=utf-8' })
      res.end(e.message)
    }
  })
  server.on('close',store.close)
  return server
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const port = Number(process.env.PORT || 8010)
  const server = createAppServer({filename:process.env.BRAINSHEET_DB || defaultFile})
  server.listen(port,'127.0.0.1', () => console.log('http://127.0.0.1:' + server.address().port + '/'))
}
