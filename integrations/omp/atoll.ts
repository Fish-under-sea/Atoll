// Atoll for oh-my-pi (omp): an extension omp loads from its agent folder
// (<agent dir>/extensions/, ~/.omp/agent by default, each profile's too),
// written there by her settings' Connect page (connection.rs), her port, her
// exe and her data folder filled in below. It tells her what the session
// does, as Claude Code's hooks would (server.rs ?agent=omp, events_omp.rs):
//
//   session_start / _switch / _branch   SessionStart (the one before ends)
//   before_agent_start                  UserPromptSubmit, the person's words
//   tool_execution_start / _end         PreToolUse, PostToolUse(Failure)
//   agent_end, not to go on             Stop with the reply, StopFailure on
//                                       an error, Interrupt when stopped
//   tool_approval_requested / _resolved ApprovalRequested / ApprovalResolved:
//                                       waiting on the person in omp's own
//                                       window, and back (she cannot answer
//                                       omp's tool approvals)
//   plan_review_requested               PermissionRequest for ExitPlanMode,
//                                       held: her answer resolves the review
//                                       (ctx.resolvePlanReview), whoever
//                                       answers first
//   plan_review_resolved                PostToolUse for it: answered in the
//                                       terminal, her panel goes
//   session_shutdown                    SessionEnd
//
// Only the main agent's: a subagent runs in the same process with a session
// of its own (ctx.agent.kind "sub"). omp makes this module once per session
// (the main one, each subagent's), so what is kept is kept on globalThis.
//
// omp waits on each handler (up to 30 s; session_shutdown 2 s), and a
// rejection nobody catches can end the whole omp process: nothing here is
// waited on but the last word as omp exits, every promise is caught, and
// every handler's body is in a try. Her not up: the post fails at once, and
// for a while nothing more is tried; a session starting then starts her (her
// exe with --atoll-ensure-running, unless the person quit her). Sent with
// node:http, not fetch: omp's Bun sends a fetch to 127.0.0.1 through
// HTTP_PROXY too (tried with omp 18.11.1, Bun 1.4.3), where it fails or comes
// to her from the proxy's process (no window to go to).
import { spawn } from 'node:child_process'
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { lstat, readFile } from 'node:fs/promises'
import http from 'node:http'

// Filled in as she writes the file (connection.rs omp_extension).
const filled = value => (value && !value.startsWith('__') ? value : '')
const PORT = Number(filled("__ATOLL_PORT__")) || 47213
const EXE = filled("__ATOLL_EXE__")
const DATA = filled("__ATOLL_DATA__")

const PI = filled("__ATOLL_AGENT__") === 'pi'
const TOKEN_PATH = filled("__ATOLL_TOKEN_PATH__")
const PI_CONFIG_PATH = filled("__ATOLL_PI_CONFIG_PATH__")
const PATH = PI ? '/hook?from=atoll&agent=pi' : '/hook?from=atoll&agent=omp'
const ENSURE_FLAG = '--atoll-ensure-running'
// How long a word to her may take, and the last one as omp exits.
const POST_MS = 1500
const LAST_MS = 1000
// A plan review waits on her answer this long at most (her own wait,
// promptWaitSec, is shorter: she answers nothing then).
const ASK_MS = 295 * 1000
// Not up: nothing tried for this long.
const DOWN_MS = 15 * 1000
// So much of a text, a tool's arguments, a plan, is sent.
const MAX_TEXT = 2000
const MAX_PLAN = 60 * 1000
const MAX_TOOLS = 200

// What every copy of this module shares in the process.
const S = (globalThis[PI ? '__atollPi1' : '__atollOmp1'] ??= {
  queue: Promise.resolve(),
  // Answered once (her up), and nothing tried until then (her not up).
  up: false,
  downUntil: 0,
  started: false,
  // The main session now: the one before ends as another begins.
  session: '',
  approvals: null,
  // Each tool running: its name and arguments, for its end.
  tools: new Map(),
  // Each plan review she was asked: what she was shown.
  reviews: new Map(),
})

function call(object, name) {
  try {
    return typeof object?.[name] === 'function' ? object[name]() : undefined
  } catch {
    return undefined
  }
}

const isMain = ctx => (ctx?.agent?.kind ?? 'main') === 'main'

function clip(text, max = MAX_TEXT) {
  return typeof text === 'string' && text.length > max ? `${text.slice(0, max - 1)}…` : text
}

// A tool's arguments as sent: long texts (a file written whole) cut short.
function trimmed(value, depth = 0) {
  if (typeof value === 'string') return clip(value)
  if (value === null || typeof value !== 'object') return value
  if (depth > 3) return undefined
  if (Array.isArray(value)) return value.slice(0, 20).map(v => trimmed(v, depth + 1))
  const out = {}
  for (const [key, v] of Object.entries(value).slice(0, 40)) out[key] = trimmed(v, depth + 1)
  return out
}

// The text of a message's content.
function textOf(content) {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .filter(part => part && part.type === 'text' && typeof part.text === 'string')
    .map(part => part.text)
    .join('')
}

// The session an event belongs to, where it works, and its name.
function where(ctx) {
  const sm = ctx?.sessionManager
  const out = { session_id: call(sm, 'getSessionId') || '', cwd: call(sm, 'getCwd') || ctx?.cwd || '' }
  const title = call(sm, 'getSessionName')
  const file = PI && call(sm, 'getSessionFile')
  if (typeof file === 'string' && file) out.session_key = createHash('sha256').update(file.replace(/\\/g, '/')).digest('hex')
  if (typeof title === 'string' && title.trim()) out.session_title = eventText(title, 200)
  return out
}

function down() {
  S.up = false
  S.downUntil = Date.now() + DOWN_MS
}

// 每次只允许一条连接。已验证的宿主退出时，不能自动把事件重试到另一个进程。
class PiConnection extends http.Agent {
  createConnection(options, done) {
    if (this.used) {
      queueMicrotask(() => done(new Error('本机连接已更换')))
      return
    }
    this.used = true
    return super.createConnection(options, done)
  }
}

async function localText(path, limit) {
  if (!path) throw new Error('缺少本机接入配置')
  const stat = await lstat(path)
  if (!stat.isFile() || stat.size > limit) throw new Error('本机接入配置无效')
  return (await readFile(path, 'utf8')).trim()
}

async function piToken() {
  const token = await localText(TOKEN_PATH, 256)
  if (!/^[a-f0-9]{32,128}$/i.test(token)) throw new Error('本机令牌无效')
  return token
}

async function request(body, ms, signal) {
  if (!PI) return exchange(body, ms, signal)
  const agent = new PiConnection({ keepAlive: true, maxSockets: 1, maxFreeSockets: 1 })
  const deadline = AbortSignal.timeout(ms)
  const limit = signal ? AbortSignal.any([signal, deadline]) : deadline
  try {
    const nonce = randomBytes(24).toString('hex')
    const probe = AbortSignal.any([limit, AbortSignal.timeout(POST_MS)])
    const info = JSON.parse(await exchange(undefined, POST_MS, probe, agent, '/v1/info?nonce=' + nonce))
    if (info?.app !== 'atoll' || info.nonce !== nonce || typeof info.proof !== 'string' || !/^[0-9a-f]{64}$/.test(info.proof)) {
      throw new Error('本机宿主没有提供身份证明')
    }
    const expected = createHmac('sha256', await piToken()).update(nonce).digest()
    if (!timingSafeEqual(expected, Buffer.from(info.proof, 'hex'))) throw new Error('本机宿主验证失败')
    limit.throwIfAborted()
    return await exchange(body, ms, limit, agent)
  } finally {
    agent.destroy()
  }
}

// 首次启动时宿主可能还未就绪。只取用户已保存的开关，无法确认偏好时交给 Pi。
async function piNeedsApproval() {
  if (S.up && typeof S.approvals === 'boolean') return S.approvals
  try {
    const enabled = JSON.parse(await localText(PI_CONFIG_PATH, 4 * 1024 * 1024)).piToolApprovals
    if (typeof enabled === 'boolean') return enabled
  } catch {}
  return S.approvals ?? true
}

// One event to her port: the text of her answer, or a rejection (not up,
// not answering within ms, the connection dropped).
function exchange(body, ms, signal, agent = false, path = PATH) {
  return new Promise((resolve, reject) => {
    const headers = body === undefined ? {} : { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body), connection: 'close' }
    const req = http.request({ host: '127.0.0.1', port: PORT, path, method: body === undefined ? 'GET' : 'POST', headers, timeout: ms, agent, signal }, res => {
      let text = ''
      res.setEncoding('utf8')
      res.on('data', chunk => {
        text += chunk
        if (text.length > 64 * 1024) res.destroy(new Error('响应过长'))
      })
      res.on('end', () => res.statusCode === 200 ? resolve(text) : reject(new Error('接入失败')))
      res.on('error', reject)
    })
    req.on('error', reject)
    req.on('timeout', () => req.destroy(new Error('no answer')))
    req.end(body)
  })
}

// An event to her, after the ones before it (they arrive in order); what
// comes back is let go. The promise is of it sent or given up on, never a
// rejection.
function post(event) {
  if (Date.now() < S.downUntil) return S.queue
  let body
  try {
    body = JSON.stringify(event)
  } catch {
    return S.queue
  }
  const send = () => {
    if (Date.now() < S.downUntil) return undefined
    return request(body, POST_MS).then(text => {
      S.up = true
      if (PI && S.session === event.session_id && ['SessionStart', 'UserPromptSubmit'].includes(event.hook_event_name)) {
        S.approvals = null
        const enabled = JSON.parse(text || '{}').piToolApprovals
        S.approvals = typeof enabled === 'boolean' ? enabled : null
      }
    }, down)
  }
  S.queue = S.queue.then(send, send).catch(() => {})
  return S.queue
}

function tell(ctx, name, fields = {}) {
  return post({ ...where(ctx), hook_event_name: name, ...fields })
}

// Her not up as a session starts: her exe starts her, unless the person
// quit her (main.rs ensure_running), on her port and with her data folder;
// told it is omp's, and how the session started, for her log (starts.rs).
function startHer(source) {
  const exe = filled(EXE)
  if (S.started || !exe) return
  S.started = true
  try {
    const env = { ...process.env, ATOLL_PORT: String(PORT) }
    if (filled(DATA)) env.ATOLL_DATA = filled(DATA)
    const child = spawn(exe, [ENSURE_FLAG, PI ? 'pi' : 'omp', source], { detached: true, stdio: 'ignore', windowsHide: true, env })
    child.on('error', () => {})
    child.unref()
    // Up in a second or two: tried again soon.
    S.downUntil = Math.min(S.downUntil, Date.now() + 2000)
  } catch {}
}

function begin(ctx, source) {
  const here = where(ctx)
  if (S.session && S.session !== here.session_id) post({ hook_event_name: 'SessionEnd', session_id: S.session, cwd: here.cwd, reason: 'other' })
  if (PI && S.session !== here.session_id) {
    S.tools.clear()
    S.approvals = null
  }
  S.session = here.session_id
  post({ ...here, hook_event_name: 'SessionStart', source }).then(() => {
    if (!S.up) startHer(source)
  })
}

function remember(id, tool) {
  if (!id) return
  S.tools.set(id, tool)
  while (S.tools.size > MAX_TOOLS) S.tools.delete(S.tools.keys().next().value)
}

// How a turn ended, from its last answer: an error, stopped, or done.
function ended(ctx, messages) {
  const last = [...(Array.isArray(messages) ? messages : [])].reverse().find(m => m && m.role === 'assistant')
  const reply = eventText(textOf(last?.content), 4000) || ''
  if (last?.stopReason === 'error') {
    return tell(ctx, 'StopFailure', { error: '', error_details: PI ? 'Pi 运行失败' : clip(last.errorMessage || reply || 'error', 400), last_assistant_message: reply })
  }
  if (last?.stopReason === 'aborted') return tell(ctx, 'Interrupt')
  return tell(ctx, 'Stop', { last_assistant_message: reply })
}

// A plan review on her too: the plan, held until she answers (an approval
// executes it, a no refines it with her words), the terminal answers it
// (plan_review_resolved), or her time is up.
function askPlan(e, ctx) {
  if (!e.reviewId || Date.now() < S.downUntil) return
  const input = { plan: clip(typeof e.planContent === 'string' ? e.planContent : '', MAX_PLAN) }
  S.reviews.set(e.reviewId, input)
  const event = { ...where(ctx), hook_event_name: 'PermissionRequest', tool_name: 'ExitPlanMode', tool_input: input, tool_use_id: e.reviewId, plan_title: clip(e.title || '', 200) }
  let body
  try {
    body = JSON.stringify(event)
  } catch {
    return
  }
  // After the events before it, but nothing after it waits on it.
  S.queue
    .then(() => request(body, ASK_MS))
    .then(text => JSON.parse(text || '{}'))
    .then(out => {
      const decision = out?.hookSpecificOutput?.decision
      if (!decision || !S.reviews.has(e.reviewId)) return
      // Still the review open, not one answered in the terminal meanwhile.
      if (call(ctx, 'getPendingPlanReview')?.reviewId !== e.reviewId) return
      if (decision.behavior === 'allow') ctx.resolvePlanReview(e.reviewId, 'execute')
      else if (decision.behavior === 'deny') ctx.resolvePlanReview(e.reviewId, 'refine', { feedback: clip(decision.message || 'Refine the plan.', 400) })
    })
    .catch(() => {})
}

// Pi 的 tool_call 能直接阻止执行。文件正文、替换文本和敏感命令不离开进程。
const privateCommand = /(?:password|passwd|authorization|bearer|api[-_]?key|(?:access|refresh|auth|session|id)[-_]?token|(?:\b|[-_])(?:token|cookie)\b|secret|private[-_]?key|sk-[a-z0-9_-]{12}|gh[pousr]_|github_pat_|:\/\/[^\s/]+:[^\s/]+@|(?:^|[\s\\/])(?:\.env\b|\.ssh\b|id_rsa\b))/i
function eventText(value, max) {
  return PI && privateCommand.test(value) ? '（已隐藏敏感内容）' : clip(value, max)
}
const piTool = { bash: 'Bash', edit: 'Edit', write: 'Write' }
function piFields(name, input) {
  const fields = {}
  if (typeof input?.path === 'string') fields.path = eventText(input.path, 400)
  if (typeof input?.command === 'string' && !privateCommand.test(input.command)) fields.command = clip(input.command, 400)
  if (name === 'grep' && typeof input?.pattern === 'string') fields.pattern = eventText(input.pattern, 200)
  return fields
}

async function piApproval(e, ctx) {
  if (!Object.hasOwn(piTool, e.toolName)) return
  // Prismux 自己注入的 tool_call 负责计划模式、免审和确认，不能在它之前弹第二次。
  const extension = process.env.PRISMUX_PI_MCP_EXTENSION_PATH
  if (process.env.PRISMUX_THREAD_ID && extension && process.argv.includes(extension)) return
  const here = where(ctx)
  const blocked = { block: true, reason: 'Pi 工具操作未获批准。' }
  const current = () => !ctx.signal?.aborted && S.session === here.session_id
  await S.queue
  if (!(await piNeedsApproval())) return
  if (!current()) return blocked
  const command = e.toolName === 'bash'
  const target = command ? e.input?.command : e.input?.path
  if (typeof target !== 'string' || !target.trim()) return blocked
  const tool = piTool[e.toolName]
  const id = e.toolCallId || ''
  if (S.up && target.length <= 400 && !privateCommand.test(target) && !/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/.test(target)) {
    const nonce = randomBytes(16).toString('hex')
    const event = { ...here, hook_event_name: 'PermissionRequest', tool_name: tool, tool_use_id: id, pi_nonce: nonce,
      tool_input: command ? { command: target } : { file_path: target } }
    try {
      const result = JSON.parse(await request(JSON.stringify(event), ASK_MS, ctx.signal))
      const behavior = result?.hookSpecificOutput?.decision?.behavior
      if (behavior === 'deny' || !current()) return blocked
      if (behavior === 'allow' && TOKEN_PATH && /^[0-9a-f]{64}$/.test(result.proof)) {
        const token = await piToken()
        const fields = [nonce, here.session_id, id, tool, target]
        const expected = createHmac('sha256', token).update('pi-approval:' + JSON.stringify(fields)).digest()
        return timingSafeEqual(expected, Buffer.from(result.proof, 'hex')) && current() ? undefined : blocked
      }
    } catch {}
  }
  // 断联、交回、复杂命令由当前宿主的原生界面确认。无界面时不放行。
  try {
    if (current() && ctx.hasUI && await ctx.ui.confirm('Pi · ' + tool, target, { signal: ctx.signal }) && current()) return
  } catch {}
  return blocked
}

export default function atoll(pi) {
  // 两个命令行工具可以共用 PI_CODING_AGENT_DIR。只让匹配当前进程的那份扩展生效。
  const entry = process.argv.slice(0, 2).join('/').replace(/\\/g, '/')
  if (PI ? /(?:^|\/)(?:omp(?:\.exe)?|@oh-my-pi)(?:\/|$)/i.test(entry)
    : /(?:^|\/)(?:pi(?:\.exe)?|@earendil-works|@mariozechner)(?:\/|$)/i.test(entry)) return
  // Each handler: the main agent's alone, nothing thrown, nothing waited on.
  const on = (name, handle) =>
    pi.on(name, (e, ctx) => {
      try {
        if (isMain(ctx)) return handle(e || {}, ctx)
      } catch {}
      return undefined
    })

  on('session_start', (e, ctx) => void begin(ctx, PI && ['resume','fork','reload'].includes(e.reason) ? 'resume' : 'startup'))
  if (!PI) {
    on('session_switch', (e, ctx) => void begin(ctx, 'resume'))
    on('session_branch', (e, ctx) => void begin(ctx, 'resume'))
  }
  on('before_agent_start', (e, ctx) => void tell(ctx, 'UserPromptSubmit', { prompt: eventText(typeof e.prompt === 'string' ? e.prompt : '', 4000) }))
  on('tool_execution_start', (e, ctx) => {
    const tool = { name: e.toolName || '', input: PI ? piFields(e.toolName, e.args) : trimmed(e.args) ?? {}, intent: eventText(e.intent || '', 200) }
    remember(e.toolCallId, tool)
    void tell(ctx, 'PreToolUse', { tool_name: tool.name, tool_input: tool.input, tool_use_id: e.toolCallId || '', intent: tool.intent })
  })
  on('tool_execution_end', (e, ctx) => {
    const tool = S.tools.get(e.toolCallId) || { name: e.toolName || '', input: {}, intent: '' }
    S.tools.delete(e.toolCallId)
    const details = e.result?.details || {}
    const file = [details.path, details.resolvedPath].find(p => typeof p === 'string' && p)
    const fields = { tool_name: e.toolName || tool.name, tool_input: tool.input, tool_use_id: e.toolCallId || '', intent: tool.intent }
    if (file) fields.file = PI ? eventText(file, 400) : file
    if (e.isError) fields.error = PI ? 'Pi 工具执行失败' : clip(textOf(e.result?.content), 400)
    void tell(ctx, e.isError ? 'PostToolUseFailure' : 'PostToolUse', fields)
  })
  on('agent_end', (e, ctx) => {
    if (!e.willContinue && !e.willRetry) void ended(ctx, e.messages)
  })
  on('session_shutdown', (e, ctx) => {
    const here = where(ctx)
    const sent = post({ ...here, session_id: here.session_id || S.session, hook_event_name: 'SessionEnd', reason: 'exit' })
    S.session = ''
    S.tools.clear()
    S.reviews.clear()
    if (!S.up && !PI) return undefined
    return Promise.race([sent, new Promise(done => setTimeout(done, LAST_MS))])
  })
  if (PI) {
    on('tool_call', (e, ctx) => piApproval(e, ctx).catch(() => ({ block: true, reason: '审批无法完成。' })))
    return
  }
  on('tool_approval_requested', (e, ctx) => {
    const tool = S.tools.get(e.toolCallId)
    void tell(ctx, 'ApprovalRequested', { tool_name: e.toolName || tool?.name || '', tool_input: tool?.input ?? {}, tool_use_id: e.toolCallId || '', intent: tool?.intent || '' })
  })
  on('tool_approval_resolved', (e, ctx) => void tell(ctx, 'ApprovalResolved', { tool_name: e.toolName || '', tool_use_id: e.toolCallId || '', approved: e.approved === true }))
  on('plan_review_requested', (e, ctx) => void askPlan(e, ctx))
  on('plan_review_resolved', (e, ctx) => {
    const input = S.reviews.get(e.reviewId)
    if (!input) return
    S.reviews.delete(e.reviewId)
    void tell(ctx, 'PostToolUse', { tool_name: 'ExitPlanMode', tool_input: input, tool_use_id: e.reviewId, choice: e.choice || '', by: e.by || '' })
  })
  // The last word, waited on a moment (omp exits after it) while she is up.
}
