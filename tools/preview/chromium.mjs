// 用模拟器的同一份文件清单跑真实页面。浏览器只访问临时的本机端口，使用独立配置。
import { spawn } from 'node:child_process'
import { mkdir, mkdtemp, readFile, access, realpath, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as pause } from 'node:timers/promises'
import publish from './publish.js'

const browser = process.env.ATOLL_TEST_BROWSER || process.env.EDGE_BINARY || 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const output = fileURLToPath(new URL('../../.work/preview/', import.meta.url))

export async function browserAvailable() {
  try { await access(browser) } catch { return false }
  return true
}

export async function eventually(read, timeout = 15000) {
  const end = Date.now() + timeout
  let error
  do {
    try {
      const value = await read()
      if (value) return value
    } catch (e) { error = e }
    await pause(50)
  } while (Date.now() < end)
  throw error || Error('等待预览页超时')
}

async function connect(url) {
  const socket = new WebSocket(url)
  const pending = new Map()
  let seq = 0
  await new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve, { once: true })
    socket.addEventListener('error', reject, { once: true })
  })
  socket.addEventListener('message', e => {
    const row = JSON.parse(e.data)
    const p = pending.get(row.id)
    if (!p) return
    pending.delete(row.id)
    if (row.error) p.reject(Error(row.error.message))
    else p.resolve(row.result)
  })
  socket.addEventListener('close', () => {
    for (const p of pending.values()) p.reject(Error('浏览器已关闭'))
    pending.clear()
  })
  const call = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++seq
    pending.set(id, { resolve, reject })
    socket.send(JSON.stringify({ id, method, params }))
  })
  return { socket, call }
}

export async function withPreview(run) {
  await access(browser)
  await mkdir(output, { recursive: true })
  const root = await realpath(output)
  const profile = await mkdtemp(join(root, 'chrome-'))
  try {
    return await previewSession(run, profile)
  } finally {
    // 只回收本次创建的临时配置。拒绝目录被替换成指向其他位置的链接。
    const path = await realpath(profile)
    if (path !== profile || dirname(path) !== root || !/^chrome-[a-zA-Z0-9]{6}$/.test(basename(path))) {
      throw Error('浏览器临时目录位置异常，已保留该目录')
    }
    await rm(path, { recursive: true, maxRetries: 5, retryDelay: 200 })
  }
}

async function previewSession(run, profile) {
  const files = publish.plan()
  const server = createServer((req, res) => {
    const name = new URL(req.url, 'http://localhost').pathname.slice(1)
    const entry = files.get(name)
    if (!entry) return res.writeHead(404).end()
    if (entry.file) return publish.sendFile(res, entry.file)
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(entry.text)
  })
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve))
  const child = spawn(browser, ['--headless=new', '--no-first-run', '--no-default-browser-check',
    '--remote-debugging-port=0', '--user-data-dir=' + profile, 'about:blank'], { stdio: 'ignore', windowsHide: true })
  const exited = new Promise(resolve => child.once('close', resolve))
  const failed = new Promise((_, reject) => child.once('error', reject))
  let control, page
  try {
    const port = await Promise.race([
      failed,
      eventually(async () => Number((await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).split('\n')[0])),
    ])
    const query = async name => (await fetch('http://127.0.0.1:' + port + '/json/' + name)).json()
    control = await connect((await query('version')).webSocketDebuggerUrl)
    page = await connect((await query('list')).find(p => p.type === 'page').webSocketDebuggerUrl)
    const { call } = page
    const evaluate = async expression => {
      const result = await call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
      if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text)
      return result.result.value
    }
    const resize = (deviceScaleFactor = 1, width = 1600, height = 900) =>
      call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor, mobile: false })
    await resize()
    const url = 'http://127.0.0.1:' + server.address().port + '/preview/page.html?role=island&still=1'
    await call('Page.navigate', { url })
    await eventually(() => evaluate("window.Fake?.called('island_stow').length > 0"))
    const result = await run({ evaluate, call, resize })
    const errors = await evaluate('Fake.errors')
    if (errors.length) throw Error(errors.join('\n'))
    return result
  } finally {
    page?.socket.close()
    const timeout = setTimeout(() => child.kill(), 3000)
    if (control?.socket.readyState === WebSocket.OPEN) {
      await control.call('Browser.close').catch(() => child.kill())
      control.socket.close()
    } else child.kill()
    server.closeAllConnections()
    await new Promise(resolve => server.close(resolve))
    await exited
    clearTimeout(timeout)
  }
}
