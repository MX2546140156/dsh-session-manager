// dsh-session-manager — host 侧入口（cordis 插件）。
//
//   POST /api/session-delete  body: { sessionId }
//     ① 删除会话目录（含全部格式代次）+ session_projcache 中对应投影
//     ② 走宿主服务清登记（归档集合 + 工作区成员），触发快照推送
//     ③ 补发应用自身的 api-session/removed 事件
//
//   POST /api/session-attach  body: { sessionId, workspaceId? }
//     把「磁盘上有、却没登记进任何工作区」的会话补登记（v50，防「未分组」stray）
//
//   POST /api/session-turn-info / /api/session-files-restore
//     编辑重发与撤销回滚用的轮次查询 / 文件回滚
//
// ③ 是"删完侧栏还留着一行、要重启才消失"的修复：客户端的会话列表
// （sessions.list store）只在连接建立时全量拉取一次，此后仅靠
// api-session/added/removed 事件增删。应用内部处置会话对象时走的正是这条
// 事件（session/disposed → ctx.emit("api-session/removed") → 客户端
// handleSessionRemoved → 行从所有视图消失）；我们直接删文件不会触发它，
// 所以必须自己补发，否则客户端基线里那行会一直留着，直到重启重拉。
//
// 之所以仍不碰 workspace.json 的状态机：登记变更全部通过 workspaceRegistry
// 服务做，那里才有真实的变更与推送。
//
// 定位只用 sessionId（来自插槽 props，可靠），不再按标题匹配——标题会变、
// 会重复、占位行还没有对应文件，那正是历史上删错对象的根源。

import fs from 'node:fs'
import path from 'node:path'
import { homedir } from 'node:os'
import { createHash } from 'node:crypto'
import zlib from 'node:zlib'

const LOCAL_HOSTNAMES = new Set(['localhost', '127.0.0.1', '[::1]', '::1', '0.0.0.0'])

export const name = 'dsh-session-manager'
// workspaceRegistry：收尾要靠宿主服务触发快照推送（见 settleViaRegistry 注释）
export const inject = ['webServer', 'workspaceRegistry']

// ── HTTP 小工具 ────────────────────────────────────────────────────────────

function sendJson(res, code, obj) {
  res.statusCode = code
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.end(JSON.stringify(obj))
}

function isLocalOrigin(req) {
  const origin = String(req.headers.origin ?? '')
  if (!origin) return true
  try {
    return LOCAL_HOSTNAMES.has(new URL(origin).hostname.toLowerCase())
  } catch {
    return false
  }
}

async function readJsonBody(req) {
  const ct = String(req.headers['content-type'] ?? '')
  if (!ct.includes('application/json')) throw new Error('Content-Type 必须是 application/json')
  let body = ''
  for await (const chunk of req) {
    body += chunk
    if (body.length > 65536) throw new Error('请求体过大')
  }
  if (body === '') return {}
  const parsed = JSON.parse(body)
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('请求体必须是 JSON 对象')
  }
  return parsed
}

// ── 会话文件层 ─────────────────────────────────────────────────────────────
//
//   sessions 树：~/.dsh/sessions/<encoded-workspace>/<encoded-id>/session[.vN].jsonl.zstd
//   v0 无版本段；每次会话格式升级产生一个新代次文件，同目录可能并存 v3/v4，
//   删除要整目录一起清掉。

function dshHome() {
  return process.env.DSH_HOME || path.join(homedir(), '.dsh')
}

function sessionsRoot() {
  return path.join(dshHome(), 'sessions')
}

function encodeSegment(raw) {
  if (raw.length === 0) return raw
  if (raw === '.') return '~002E'
  if (raw === '..') return '~002E~002E'
  let out = ''
  for (let i = 0; i < raw.length; i++) {
    const ch = String.fromCharCode(raw.charCodeAt(i))
    if (ch !== '~' && /^[A-Za-z0-9._-]$/.test(ch)) out += ch
    else out += '~' + raw.charCodeAt(i).toString(16).toUpperCase().padStart(4, '0')
  }
  return out
}

/** 该目录是否是某个代次的会话日志 */
function hasSessionLog(dir) {
  let entries
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true })
  } catch {
    return false
  }
  return entries.some((e) => e.isFile() && /^session(?:\.v\d+)?\.jsonl\.zstd$/.test(e.name))
}

/** 按 id 定位会话目录（会话目录名是编码后的 id） */
function findSessionDir(sessionId) {
  const root = sessionsRoot()
  if (!fs.existsSync(root)) return null
  const encodedId = encodeSegment(sessionId)
  for (const wsDir of fs.readdirSync(root, { withFileTypes: true })) {
    if (!wsDir.isDirectory()) continue
    const dir = path.join(root, wsDir.name, encodedId)
    if (hasSessionLog(dir)) return dir
  }
  return null
}

function readJson(file, fallback) {
  try {
    if (!fs.existsSync(file)) return fallback
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    return fallback
  }
}

function writeJsonAtomic(file, data) {
  const tmp = `${file}.tmp`
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8')
  fs.renameSync(tmp, file)
}

/**
 * 通过宿主自身的工作区注册表收尾，让改动走"服务 → 快照推送"这条正规通道。
 *
 * 为什么必须这样：客户端侧栏是**响应式**的——宿主工作区状态一变，新快照就会
 * 推给客户端，侧栏与归档列表随之更新。而直接改 workspace.json 属于文件层写入，
 * 宿主不经过自己的状态机，也就不会推送，那一行会一直留着直到重启扫盘。
 *
 * 两步，顺序都是刻意的：
 *  ① unarchiveSession：把 id 从归档集合里摘掉。契约明确写了它**不做会话存在性
 *     检查**（"removing an id cannot introduce an unknown one"），所以会话文件
 *     已经删掉也能安全清理。这一步产生真实的归档集合变更 → 触发快照推送 →
 *     归档列表里那一行自己消失。
 *  ② detachSession：把 id 从工作区成员里摘掉。它内部按
 *     `sessionPath(id) === record.path` 过滤，文件删掉后该 id 不再映射到任何
 *     路径，会被自动剔除——同样是一次真实变更，同样会推送。
 *
 * @returns {{ unarchived: boolean, detached: number }}
 */
async function settleViaRegistry(ctx, sessionId) {
  const registry = typeof ctx.get === 'function' ? ctx.get('workspaceRegistry') : ctx.workspaceRegistry
  if (!registry) return { unarchived: false, detached: 0 }
  let unarchived = false
  let detached = 0
  // ① 清归档集合
  if (typeof registry.unarchiveSession === 'function') {
    try {
      await registry.unarchiveSession(sessionId)
      unarchived = true
    } catch (e) {
      console.warn('[dsh-session-manager] unarchiveSession 失败：', e.message)
    }
  }
  // ② 清工作区成员
  if (typeof registry.list === 'function') {
    for (const entity of registry.list()) {
      try {
        const ids = entity.sessionIds
        if (!Array.isArray(ids) || !ids.includes(sessionId)) continue
        if (typeof entity.detachSession === 'function') {
          await entity.detachSession(sessionId)
          detached++
        }
      } catch (e) {
        console.warn('[dsh-session-manager] detachSession 失败：', e.message)
      }
    }
  }
  return { unarchived, detached }
}

/**
 * 清掉该会话的投影缓存条目。
 *
 * 实际布局是 storages/session_projcache/sessions/<sessionId>.json（每会话一个
 * JSON 文件）。早期版本按 session_projcache.json 单文件 + 键名匹配来清，而那个
 * 文件根本不存在，等于一直空转。残留的投影文件本身无害（缓存键位设计上容忍
 * "已删除的 id"），但删干净符合本插件"文件层清理"的职责。
 */
function dropProjection(sessionId) {
  const dir = path.join(dshHome(), 'storages', 'session_projcache', 'sessions')
  const file = path.join(dir, `${sessionId}.json`)
  if (!fs.existsSync(file)) return
  try {
    fs.rmSync(file, { force: true })
  } catch (e) {
    console.warn('[dsh-session-manager] 投影缓存删除失败：', e.message)
  }
}

/**
 * 从工作区登记里摘掉该会话：归档集合与各工作区的会话清单都要清。
 *
 * 归档只往 global.archivedSessionIds 里加一条，并不把会话从工作区的
 * sessionIds 里移除。只删文件不清登记的话，归档列表仍会显示这个已不存在的
 * 会话，直到应用重启重新扫盘才消失——那正是"删了还留在归档里"的原因。
 *
 * @returns 清理掉的登记条数
 */
function dropFromWorkspaceRegistry(sessionId) {
  const file = path.join(dshHome(), 'storages', 'workspace.json')
  if (!fs.existsSync(file)) return 0
  const data = readJson(file, null)
  if (!data) return 0
  let removed = 0
  for (const w of Object.values(data.tables?.workspaces ?? {})) {
    if (Array.isArray(w.sessionIds) && w.sessionIds.includes(sessionId)) {
      w.sessionIds = w.sessionIds.filter((x) => x !== sessionId)
      removed++
    }
  }
  const archived = data.global?.archivedSessionIds
  if (Array.isArray(archived) && archived.includes(sessionId)) {
    data.global.archivedSessionIds = archived.filter((x) => x !== sessionId)
    removed++
  }
  if (removed > 0) writeJsonAtomic(file, data)
  return removed
}

// ── 文件历史（git-like 快照）───────────────────────────────────────────────
//
// 目标：编辑重发 / 回滚对话时，能把"被撤销的那段对话"改过的文件恢复原状。
//
// 原理：宿主监听 session/event 的 tool/call——它在工具**执行前**发布，载荷
// {turn, step, callId, name, arguments}（arguments 是 JSON 字符串）。对已知会
// 改文件的工具，先快照目标文件的"改前内容"再放行：
//
//   <会话目录>/history-file/manifest.jsonl   每行 {seq,turn,time,tool,path,blob}
//   <会话目录>/history-file/blobs/<sha256>   改前内容，按内容哈希去重
//
// 快照直接放会话目录（v23）：随会话删除自动消失，无需单独清理。
// blob 为 null 表示快照时文件不存在（如 create 命令）→ 回滚时删除该文件。
// 回滚到 keepSeq = 对每个 path 取 seq > keepSeq 中最小的那条记录恢复——
// 即"回滚点之后第一次修改前"的状态；恢复完成后消费掉 seq > keepSeq 的账目
// 与只被它们引用的 blob，只保留未回滚的版本。
//
// 已知边界（v1）：终端命令（bash/pwsh）的文件修改无法静态定位，不记录；
// 用户在对话期间手动改过的文件会被回滚覆盖（git-like 语义）。
//
// v60：源文件快照**不再设大小上限**（原来 8MB 就直接跳过，导致大文件改了没法回滚）。
// 读不到（权限/超大/被占用）时仍会告警并跳过，不阻断工具调用。

// v51/v60：单次读回附件字节的上限。官方 `maxImageBytes` 默认 20MB、单条消息图片
// 总量 200MB（dsh-attachment-local 的 Config 默认值，本机 profile 未覆盖），
// 这里取 200MB 覆盖图片与普通文件的回填场景。
const ATTACHMENT_READ_LIMIT = 200 * 1024 * 1024

/** 各文件工具的"目标路径"提取器；返回要快照的路径数组（可能为空） */
const FILE_TOOL_PATHS = {
  str_replace_editor: (args) =>
    args.command !== 'view' && typeof args.path === 'string' && args.path !== '' ? [args.path] : [],
  write: (args) => (typeof args.file_path === 'string' && args.file_path !== '' ? [args.file_path] : []),
  edit: (args) => (typeof args.file_path === 'string' && args.file_path !== '' ? [args.file_path] : []),
}

function fileHistoryDir(sessionId) {
  const dir = findSessionDir(sessionId)
  return dir ? path.join(dir, 'history-file') : null
}

/**
 * v55：把源会话的快照账本结转给 fork 子会话。
 *
 * 为什么必须有这一步：fork 的 seed 事件经 `Session.fromRestore` 直接回放，
 * **不触发 `session/event` 监听器**，所以子会话继承来的那段历史从来没有快照。
 * 而本插件的回滚/编辑重发/删除消息都是「fork 出子会话 → 删掉原会话」——原会话
 * 的 `history-file/` 随目录一起消失，于是**每操作一次，之前攒下的文件备份就全丢**，
 * 子会话只剩操作之后新产生的零星几条。实测用户那条 188 轮的长会话（继承自
 * 10-07 起的历史、1392 次写文件调用）在 fork 后只剩 12 条快照。
 *
 * 结转内容：源账本里 `seq <= maxSeq` 的条目（= 子会话真正继承的那段历史），
 * 以及它们引用的 blob（按内容哈希命名，天然去重，同名不重复复制）。
 *
 * @returns {{carried:number, blobs:number, reason?:string}}
 */
function carryHistoryFile(fromSessionId, toSessionId, maxSeq, warn) {
  const fromDir = findSessionDir(fromSessionId)
  if (!fromDir) return { carried: 0, blobs: 0, reason: '源会话目录不存在' }
  const fromHistory = path.join(fromDir, 'history-file')
  const fromManifest = path.join(fromHistory, 'manifest.jsonl')
  if (!fs.existsSync(fromManifest)) return { carried: 0, blobs: 0, reason: '源会话没有快照账本' }
  // 子会话与源会话同 cwd（fork 继承 header.cwd），所以同属一个项目目录，
  // 目录名是编码后的会话 id；这样即使子会话日志还没落盘也能定位。
  const toDir = findSessionDir(toSessionId) ?? path.join(path.dirname(fromDir), encodeSegment(toSessionId))
  const toHistory = path.join(toDir, 'history-file')
  try {
    fs.mkdirSync(path.join(toHistory, 'blobs'), { recursive: true })
  } catch (e) {
    return { carried: 0, blobs: 0, reason: `子会话快照目录创建失败：${e.message}` }
  }
  const toManifest = path.join(toHistory, 'manifest.jsonl')
  const limit = typeof maxSeq === 'number' ? maxSeq : Infinity
  const seen = new Set()
  const merged = []
  const readInto = (file) => {
    if (!fs.existsSync(file)) return
    for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
      if (!line.trim()) continue
      try {
        const entry = JSON.parse(line)
        if (typeof entry?.seq !== 'number' || typeof entry?.path !== 'string') continue
        const key = `${entry.seq}\u0000${entry.path}\u0000${entry.blob ?? ''}`
        if (seen.has(key)) continue
        seen.add(key)
        merged.push(entry)
      } catch { /* 跳过坏行 */ }
    }
  }
  // 先收子会话已有的（它自己新记的），再补源会话的
  readInto(toManifest)
  const before = merged.length
  let carried = 0
  let blobs = 0
  for (const line of fs.readFileSync(fromManifest, 'utf8').split('\n')) {
    if (!line.trim()) continue
    let entry
    try {
      entry = JSON.parse(line)
    } catch {
      continue
    }
    if (typeof entry?.seq !== 'number' || typeof entry?.path !== 'string') continue
    if (entry.seq > limit) continue
    const key = `${entry.seq}\u0000${entry.path}\u0000${entry.blob ?? ''}`
    if (seen.has(key)) continue
    seen.add(key)
    merged.push(entry)
    carried += 1
    if (typeof entry.blob === 'string' && entry.blob !== '') {
      const src = path.join(fromHistory, 'blobs', entry.blob)
      const dst = path.join(toHistory, 'blobs', entry.blob)
      try {
        if (fs.existsSync(src) && !fs.existsSync(dst)) {
          fs.copyFileSync(src, dst)
          blobs += 1
        }
      } catch (e) {
        warn?.(`快照 blob 复制失败（${entry.blob}）：${e.message}`)
      }
    }
  }
  merged.sort((a, b) => a.seq - b.seq)
  try {
    fs.writeFileSync(toManifest, merged.map((e) => JSON.stringify(e)).join('\n') + (merged.length > 0 ? '\n' : ''))
  } catch (e) {
    return { carried: 0, blobs, reason: `子会话账本写入失败：${e.message}` }
  }
  return { carried, blobs, total: merged.length, preexisting: before }
}

/** 分块同步计算文件 sha256——大文件不整个读进内存（v60 取消快照大小上限后必需）。 */
function hashFileSync(file) {
  const fd = fs.openSync(file, 'r')
  try {
    const hash = createHash('sha256')
    const buf = Buffer.allocUnsafe(1 << 20) // 1MB 分块
    for (;;) {
      const read = fs.readSync(fd, buf, 0, buf.length, null)
      if (read <= 0) break
      hash.update(buf.subarray(0, read))
    }
    return hash.digest('hex')
  } finally {
    fs.closeSync(fd)
  }
}

/**
 * 把一个文件的内容存进 blob 库，返回 sha256；文件不存在/读不到返回 null。
 *
 * 先复制到临时文件、再算摘要并改名，保证 blob 的内容与它的名字一致——
 * 避免"算完摘要、复制前文件又被改了"导致版本库内容错位。异常路径清理临时文件。
 */
function blobForFile(blobsDir, target) {
  try {
    if (!fs.existsSync(target) || !fs.statSync(target).isFile()) return null
    const tmp = path.join(blobsDir, `.tmp-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}`)
    try {
      fs.copyFileSync(target, tmp)
      const digest = hashFileSync(tmp)
      const blobPath = path.join(blobsDir, digest)
      if (fs.existsSync(blobPath)) fs.rmSync(tmp, { force: true })
      else fs.renameSync(tmp, blobPath)
      return digest
    } finally {
      try { if (fs.existsSync(tmp)) fs.rmSync(tmp, { force: true }) } catch { /* 忽略 */ }
    }
  } catch {
    return null
  }
}

function recordToolCall(sessionId, event) {
  if (!sessionId || !event || event.type !== 'tool/call') return
  const data = event.data ?? {}
  const extractor = FILE_TOOL_PATHS[data.name]
  if (!extractor) return
  let args = data.arguments
  if (typeof args === 'string') {
    try {
      args = JSON.parse(args)
    } catch {
      return
    }
  }
  if (args === null || typeof args !== 'object') return
  const paths = extractor(args)
  if (paths.length === 0) return
  // 相对路径会解析到宿主进程的 cwd，快照/恢复都会伤及无辜文件——只认绝对路径
  const absolute = paths.filter((p) => path.isAbsolute(p))
  if (absolute.length === 0) return
  const dir = fileHistoryDir(sessionId)
  if (!dir) {
    console.warn('[dsh-session-manager] 未找到会话目录，跳过快照：', sessionId)
    return
  }
  try {
    fs.mkdirSync(path.join(dir, 'blobs'), { recursive: true })
  } catch (e) {
    console.warn('[dsh-session-manager] 文件历史目录创建失败：', e.message)
    return
  }
  for (const target of absolute) {
    let blob = null
    try {
      // v60：不再按大小跳过；v61：抽成 blobForFile 供回滚记录复用
      blob = blobForFile(path.join(dir, 'blobs'), target)
      const entry = { seq: event.seq, turn: data.turn, time: event.time, tool: data.name, path: target, blob }
      fs.appendFileSync(path.join(dir, 'manifest.jsonl'), JSON.stringify(entry) + '\n')
    } catch (e) {
      console.warn(`[dsh-session-manager] 文件快照失败（${target}）：`, e.message)
    }
  }
}

/**
 * 从日志反向重建：撤销 seq > keepSeq 的文件修改。
 *
 * 快照缺失时（fork 子会话继承的历史从不触发监听器，故无快照）用日志里的
 * 工具参数反向推算：
 *   edit(str_replace_editor 的 str_replace)  → 把 new_string/new_str 换回 old
 *   str_replace_editor create               → 当时新建的 → 删除该文件
 *   str_replace_editor insert               → 移除插入的 new_str
 *   write                                   → 全量覆盖，无法反推（仅告警）
 * 从**当前磁盘内容**起按 seq 倒序回退，得到"回滚点时刻"的内容。
 *
 * @returns {{restored:Array,warnings:Array}}
 */
function reverseApplyFromLog(sessionId, keepSeq, index = null) {
  const changes = collectLogChanges(sessionId, index).filter((c) => c.seq > keepSeq)
  if (changes.length === 0) return { restored: [], warnings: [] }
  // 按文件分组，组内按 seq 倒序（从最近一次改动往回退）
  const byPath = new Map()
  for (const change of changes) {
    if (!byPath.has(change.path)) byPath.set(change.path, [])
    byPath.get(change.path).push(change)
  }
  const restored = []
  const warnings = []
  for (const [target, list] of byPath) {
    list.sort((a, b) => b.seq - a.seq)
    try {
      let existedBefore = true
      let content = fs.existsSync(target) && fs.statSync(target).isFile() ? fs.readFileSync(target, 'utf8') : null
      for (const change of list) {
        const args = change.args
        if (change.tool === 'write') {
          // 全量覆盖：没有更早的内容可依据，无法反推
          warnings.push(`无法还原（write 覆盖，缺快照）：${target}`)
          content = null
          break
        }
        if (change.tool === 'edit') {
          if (content === null) break
          const oldStr = args.old_string ?? ''
          const newStr = args.new_string ?? ''
          if (args.replace_all === true) content = content.split(newStr).join(oldStr)
          else content = content.replace(newStr, oldStr)
          continue
        }
        // str_replace_editor
        const command = args.command
        if (command === 'create') {
          existedBefore = false
          break
        }
        if (content === null) break
        if (command === 'str_replace') {
          const oldStr = args.old_str ?? ''
          const newStr = args.new_str ?? ''
          content = content.replace(newStr, oldStr)
        } else if (command === 'insert') {
          const inserted = args.new_str ?? ''
          if (inserted !== '') content = content.replace(inserted, '')
        }
      }
      if (content === null && existedBefore) continue // 已告警
      if (!existedBefore) {
        if (fs.existsSync(target)) fs.rmSync(target, { force: true })
        restored.push({ path: target, action: 'deleted' })
        continue
      }
      fs.mkdirSync(path.dirname(target), { recursive: true })
      fs.writeFileSync(target, content, 'utf8')
      restored.push({ path: target, action: 'restored' })
    } catch (e) {
      warnings.push(`日志反向重建失败（${target}）：${e.message}`)
    }
  }
  return { restored, warnings }
}

/** 撤销 seq > keepSeq 的全部文件修改：每个 path 恢复到其后第一次修改前的状态 */
function restoreFilesBefore(sessionId, keepSeq) {
  // v52：一次索引供本条链路复用（日志反向重建也要它），避免重复解压+解析
  const index = indexSessionEvents(sessionId)
  const dir = fileHistoryDir(sessionId)
  const manifestPath = dir ? path.join(dir, 'manifest.jsonl') : null
  const hasManifest = manifestPath !== null && fs.existsSync(manifestPath)
  if (!hasManifest) {
    // 无快照（fork 子会话的常见情形）：走日志反向重建。
    // v61：同样记录"回滚前现场"，让这条路径也能撤销回滚（有会话目录时）。
    const undoPath = dir ? path.join(dir, 'last-rollback.json') : null
    const before = []
    if (dir) {
      try {
        const blobsDir = path.join(dir, 'blobs')
        fs.mkdirSync(blobsDir, { recursive: true })
        if (undoPath && fs.existsSync(undoPath)) fs.rmSync(undoPath, { force: true })
        const targets = new Set(
          collectLogChanges(sessionId, index).filter((c) => c.seq > keepSeq).map((c) => c.path),
        )
        for (const target of targets) before.push({ path: target, blob: blobForFile(blobsDir, target) })
      } catch { /* 记录失败不影响回滚本身 */ }
    }
    const rebuilt = reverseApplyFromLog(sessionId, keepSeq, index)
    if (dir && undoPath) {
      try {
        fs.writeFileSync(
          undoPath,
          JSON.stringify({ version: 1, at: Date.now(), keepSeq, before, consumed: [], source: 'log' }) + '\n',
        )
      } catch { /* 忽略 */ }
    }
    return { ...rebuilt, source: 'log', undoable: Boolean(dir) }
  }
  const entries = []
  for (const line of fs.readFileSync(manifestPath, 'utf8').split('\n')) {
    if (!line.trim()) continue
    try {
      entries.push(JSON.parse(line))
    } catch {
      continue
    }
  }
  // 每个路径取 seq > keepSeq 的最早一条（= 回滚点后第一次修改前的状态）
  const earliest = new Map()
  for (const entry of entries) {
    if (typeof entry.seq !== 'number' || typeof entry.path !== 'string') continue
    if (entry.seq <= keepSeq) continue
    const known = earliest.get(entry.path)
    if (known === undefined || entry.seq < known.seq) earliest.set(entry.path, entry)
  }
  const restored = []
  const warnings = []
  const blobsDir = path.join(dir, 'blobs')
  try {
    fs.mkdirSync(blobsDir, { recursive: true })
  } catch (e) {
    warnings.push(`快照目录创建失败：${e.message}`)
  }
  // v61（B 方案）：回滚前先记下"现场"，供"撤销上次回滚"用。
  // 只保留最近一次——每次回滚开始时丢弃上一次的撤销数据。
  const undoPath = path.join(dir, 'last-rollback.json')
  if (fs.existsSync(undoPath)) {
    try {
      fs.rmSync(undoPath, { force: true })
    } catch { /* 忽略 */ }
  }
  const before = []
  for (const target of earliest.keys()) {
    before.push({ path: target, blob: blobForFile(blobsDir, target) })
  }
  // 快照缺失的文件（例如 fork 继承的历史）交给日志反向重建补上
  const missing = new Set()
  for (const [target, entry] of earliest) {
    try {
      if (entry.blob === null) {
        if (fs.existsSync(target)) fs.rmSync(target, { force: true })
        restored.push({ path: target, action: 'deleted' })
        continue
      }
      const blobPath = path.join(dir, 'blobs', entry.blob)
      if (!fs.existsSync(blobPath)) {
        missing.add(target)
        continue
      }
      fs.mkdirSync(path.dirname(target), { recursive: true })
      fs.copyFileSync(blobPath, target)
      restored.push({ path: target, action: 'restored' })
    } catch (e) {
      warnings.push(`恢复失败（${target}）：${e.message}`)
    }
  }
  if (missing.size > 0) {
    const rebuilt = reverseApplyFromLog(sessionId, keepSeq, index)
    for (const item of rebuilt.restored) {
      if (!missing.has(item.path)) continue
      restored.push(item)
      missing.delete(item.path)
    }
    warnings.push(...rebuilt.warnings.filter((w) => [...missing].some((p) => w.includes(p))))
  }
  // 已消费的版本（seq > keepSeq）从账本移除；只被它们引用的 blob 一并删除，
  // history-file/ 里只保留未回滚的版本
  const keepEntries = entries.filter((e) => typeof e.seq === 'number' && e.seq <= keepSeq)
  const consumedEntries = entries.filter((e) => typeof e.seq === 'number' && e.seq > keepSeq)
  try {
    fs.writeFileSync(
      manifestPath,
      keepEntries.map((e) => JSON.stringify(e)).join('\n') + (keepEntries.length > 0 ? '\n' : ''),
    )
    // v61（B 方案）：把这次回滚记下来，供"撤销上次回滚"还原文件。
    // 同时保留被消费条目的 blob，直到下一次回滚（或会话删除）才回收。
    try {
      fs.writeFileSync(
        undoPath,
        JSON.stringify({ version: 1, at: Date.now(), keepSeq, before, consumed: consumedEntries }) + '\n',
      )
    } catch (e) {
      warnings.push(`记录回滚现场失败（无法撤销本次回滚）：${e.message}`)
    }
    const referenced = new Set(keepEntries.map((e) => e.blob).filter(Boolean))
    for (const item of before) if (item.blob) referenced.add(item.blob)
    for (const e of consumedEntries) if (e.blob) referenced.add(e.blob)
    if (fs.existsSync(blobsDir)) {
      for (const name of fs.readdirSync(blobsDir)) {
        if (name.startsWith('.tmp-')) {
          try { fs.rmSync(path.join(blobsDir, name), { force: true }) } catch { /* 忽略 */ }
          continue
        }
        if (!referenced.has(name)) fs.rmSync(path.join(blobsDir, name), { force: true })
      }
    }
  } catch (e) {
    warnings.push(`清理已消费快照失败：${e.message}`)
  }
  return { restored, warnings, undoable: true }
}

/**
 * 按 `history-file/last-rollback.json` 把文件还原到"回滚之前"的样子。
 * 只还原文件内容；调用方决定是否同时删除记录。
 *
 * @returns {{restored:Array, warnings:Array, keepSeq:number|null}}
 */
function applyLastRollback(dir) {
  const restored = []
  const warnings = []
  const undoPath = dir ? path.join(dir, 'last-rollback.json') : null
  if (!undoPath || !fs.existsSync(undoPath)) {
    return { restored, warnings, keepSeq: null, missing: true }
  }
  let record
  try {
    record = JSON.parse(fs.readFileSync(undoPath, 'utf8'))
  } catch (e) {
    return { restored, warnings: [`回滚记录损坏：${e.message}`], keepSeq: null, missing: false }
  }
  for (const item of Array.isArray(record?.before) ? record.before : []) {
    const target = typeof item?.path === 'string' ? item.path : ''
    if (!target || !path.isAbsolute(target)) {
      warnings.push(`跳过非法路径：${target || '(空)'}`)
      continue
    }
    try {
      if (item.blob === null) {
        // 回滚时该文件不存在 → 撤销 = 再删掉
        if (fs.existsSync(target)) fs.rmSync(target, { force: true })
        restored.push({ path: target, action: 'deleted' })
        continue
      }
      const blobPath = path.join(dir, 'blobs', String(item.blob))
      if (!fs.existsSync(blobPath)) {
        warnings.push(`快照已回收，无法还原：${target}`)
        continue
      }
      fs.mkdirSync(path.dirname(target), { recursive: true })
      fs.copyFileSync(blobPath, target)
      restored.push({ path: target, action: 'restored' })
    } catch (e) {
      warnings.push(`还原失败（${target}）：${e.message}`)
    }
  }
  try {
    fs.rmSync(undoPath, { force: true }) // 只能撤销一次
  } catch { /* 忽略 */ }
  return { restored, warnings, keepSeq: record?.keepSeq ?? null, missing: false }
}

// ── 待确认的撤销（v62，A 方案）────────────────────────────────────────────
//
// 「撤销此轮」不再立刻删除原会话：fork 出子会话后，原会话先留着，聊天区上方
// 出现一条折叠条，用户可以点「撤销」把文件和对话一起还原。
// 用户一旦在子会话里发出新消息，原会话（含它的文件备份）就**永久删除**。
//
// 状态存 `~/.dsh/storages/session-manager-rollback.json`：{ [childId]: {...} }

function rollbackPendingFile() {
  return path.join(dshHome(), 'storages', 'session-manager-rollback.json')
}

function readRollbackPending() {
  try {
    const raw = fs.readFileSync(rollbackPendingFile(), 'utf8')
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
  } catch {
    return {}
  }
}

function writeRollbackPending(map) {
  const file = rollbackPendingFile()
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, JSON.stringify(map, null, 2) + '\n')
    return true
  } catch (e) {
    console.warn('[dsh-session-manager] 待确认撤销状态写入失败：', e.message)
    return false
  }
}

// ── 会话日志解析（轮次信息）────────────────────────────────────────────────
//
// 会话日志是多帧 zstd：头一帧、事件一帧（可多帧）。按魔数 28 B5 2F FD 切帧
// 逐帧解压。事件顺序即 seq 顺序；轮次由 turn/start {turn} 界定，user/message
// 本身不带轮次字段。
//
// v52 性能：长会话的日志解压后可达 50MB+/2.5 万行，全量 JSON.parse 要 200ms+
// 且每次操作都会重来一遍（原来 turn-info 里还重复解析了两趟）。改为「先按行
// 切分 + 只正则挑出 type/seq」，再按需解析少量目标行——实测解析从 229ms
// 降到 9ms。文本解压后缓存一次，同一会话的连续操作不再重复解压。

/** 解压某会话最新一代日志文本（带进程内缓存，按文件 mtime+size 失效）。 */
const logTextCache = new Map() // sessionId -> {key, text}

function readSessionLogText(sessionId) {
  const dir = findSessionDir(sessionId)
  if (!dir) return null
  let newest = null
  let newestVersion = -1
  for (const name of fs.readdirSync(dir)) {
    const match = /^session(?:\.v(\d+))?\.jsonl\.zstd$/.exec(name)
    if (!match) continue
    const version = Number(match[1] ?? 0)
    if (version >= newestVersion) {
      newestVersion = version
      newest = name
    }
  }
  if (!newest) return null
  const file = path.join(dir, newest)
  let stat
  try {
    stat = fs.statSync(file)
  } catch {
    return null
  }
  const key = `${file}:${stat.size}:${stat.mtimeMs}`
  const cached = logTextCache.get(sessionId)
  if (cached && cached.key === key) return cached.text
  const buf = fs.readFileSync(file)
  const magic = Buffer.from([0x28, 0xb5, 0x2f, 0xfd])
  const chunks = []
  let start = buf.indexOf(magic)
  while (start !== -1) {
    const next = buf.indexOf(magic, start + 4)
    const frame = buf.subarray(start, next === -1 ? undefined : next)
    chunks.push(zlib.zstdDecompressSync(frame).toString('utf8'))
    start = next
  }
  const text = chunks.join('')
  // 只留最近几个会话的文本，避免长开进程吃内存（50MB × N 不可接受）
  if (logTextCache.size >= 3) logTextCache.delete(logTextCache.keys().next().value)
  logTextCache.set(sessionId, { key, text })
  return text
}

/**
 * 轻量日志索引：只切行并挑出每行的 type / seq，**不做 JSON.parse**。
 *
 * JSON 行格式固定（`{"type":"…","seq":N,…`），用定长字符串扫描即可；真正
 * 需要字段的行再用 JSON.parse 精解析。这是 v52 提速的核心。
 *
 * 结果按会话缓存（文本缓存命中时索引也必然没变），同一会话的连续操作——
 * turn-info 后紧跟 restore/fork——不再重复切分 50MB 文本。
 *
 * @returns {Array<{type:string, seq:number, line:number}>|null}
 */
const logIndexCache = new Map() // sessionId -> {key, index}

function indexSessionEvents(sessionId) {
  const text = readSessionLogText(sessionId)
  if (text === null) return null
  const cacheKey = logTextCache.get(sessionId)?.key ?? ''
  const cached = logIndexCache.get(sessionId)
  if (cached && cached.key === cacheKey) return cached.index
  const lines = text.split('\n')
  const out = []
  // 第 0 行是会话头（不是事件），跳过
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i]
    if (line === '') continue
    const typeAt = line.indexOf('"type":"')
    if (typeAt === -1) continue
    const typeEnd = line.indexOf('"', typeAt + 8)
    if (typeEnd === -1) continue
    const seqAt = line.indexOf('"seq":')
    let seq = 0
    if (seqAt !== -1) {
      let j = seqAt + 6
      while (j < line.length && line.charCodeAt(j) >= 48 && line.charCodeAt(j) <= 57) {
        seq = seq * 10 + (line.charCodeAt(j) - 48)
        j++
      }
    }
    out.push({ type: line.slice(typeAt + 8, typeEnd), seq, line: i })
  }
  out.lines = lines
  if (logIndexCache.size >= 3) logIndexCache.delete(logIndexCache.keys().next().value)
  logIndexCache.set(sessionId, { key: cacheKey, index: out })
  return out
}

/** 精解析索引里的某一行（失败返回 null）。 */
function parseIndexedEvent(index, entry) {
  try {
    return JSON.parse(index.lines[entry.line])
  } catch {
    return null
  }
}

/** 全量事件（仅在确需要所有事件体时使用；优先用 indexSessionEvents）。 */
function readSessionEvents(sessionId) {
  const text = readSessionLogText(sessionId)
  if (text === null) return null
  return text
    .split('\n')
    .filter((l) => l.trim())
    .slice(1)
    .map((l) => {
      try {
        return JSON.parse(l)
      } catch {
        return null
      }
    })
    .filter(Boolean)
}

/** 只读会话头（第一帧第一条 JSON），用于取 cwd / origin，不解析事件。 */
function readSessionHeader(sessionId) {
  const dir = findSessionDir(sessionId)
  if (!dir) return null
  let newest = null
  let newestVersion = -1
  for (const name of fs.readdirSync(dir)) {
    const match = /^session(?:\.v(\d+))?\.jsonl\.zstd$/.exec(name)
    if (!match) continue
    const version = Number(match[1] ?? 0)
    if (version >= newestVersion) {
      newestVersion = version
      newest = name
    }
  }
  if (!newest) return null
  const buf = fs.readFileSync(path.join(dir, newest))
  const magic = Buffer.from([0x28, 0xb5, 0x2f, 0xfd])
  const start = buf.indexOf(magic)
  if (start === -1) return null
  const next = buf.indexOf(magic, start + 4)
  try {
    const line = zlib
      .zstdDecompressSync(buf.subarray(start, next === -1 ? undefined : next))
      .toString('utf8')
      .split('\n')[0]
    return JSON.parse(line)
  } catch {
    return null
  }
}

/** 枚举磁盘上的全部会话目录（项目目录 → 会话目录）。 */
function listSessionDirs() {
  const root = sessionsRoot()
  const out = []
  if (!fs.existsSync(root)) return out
  for (const project of fs.readdirSync(root, { withFileTypes: true })) {
    if (!project.isDirectory()) continue
    const projectDir = path.join(root, project.name)
    for (const entry of fs.readdirSync(projectDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue
      const dir = path.join(projectDir, entry.name)
      if (hasSessionLog(dir)) out.push(dir)
    }
  }
  return out
}

/**
 * v50：只读巡检——列出「磁盘上有、却不在任何 workspace.sessionIds 里」的会话。
 *
 * 只读，不删、不写 workspace.json。stray 的来源是官方创建路径漏登记（create()
 * 只传 cwd 时不 attachSession），插件删除逻辑已保证「目录删不掉就不摘登记」，
 * 因此不会制造新的 stray。巡检结果只写宿主日志，供排查「未分组」来源。
 *
 * @returns {Array<{id:string,cwd:string|null,origin:string|null,hasEvents:boolean}>}
 */
function collectStrays(ctx) {
  let accounted
  try {
    accounted = new Set()
    for (const ws of ctx.workspaceRegistry.list()) for (const id of ws.sessionIds) accounted.add(id)
  } catch {
    return []
  }
  const strays = []
  for (const dir of listSessionDirs()) {
    const id = path.basename(dir)
    if (accounted.has(id)) continue
    const header = readSessionHeader(id)
    if (header?.origin === 'subagent') continue // 子代理会话本就不进侧栏
    let hasEvents = false
    try {
      const name = fs.readdirSync(dir).find((f) => /^session(?:\.v\d+)?\.jsonl\.zstd$/.test(f))
      if (name) hasEvents = fs.statSync(path.join(dir, name)).size > 0
    } catch { /* 读不到就当无内容 */ }
    strays.push({ id, cwd: header?.cwd ?? null, origin: header?.origin ?? null, hasEvents })
  }
  return strays
}

/**
 * 扫描会话日志里的文件修改动作（**含 fork 继承的 seed 事件**）。
 *
 * 为什么以日志为准而不是快照账本：fork 的 seed 事件经 Session.fromRestore
 * 直接回放，**不触发 session/event 监听器**，所以子会话继承来的修改从未被
 * 快照。而日志本身完整保留了全部 tool/call（含继承部分），因此"哪些文件被
 * 改过"必须从日志读。
 *
 * @returns {Array<{seq:number,path:string,tool:string,args:object}>} 按 seq 升序
 */
function collectLogChanges(sessionId, index = null) {
  const idx = index ?? indexSessionEvents(sessionId)
  if (idx === null) return []
  const out = []
  // 只精解析 tool/call 行（长会话里通常只占少数），其余事件直接跳过
  for (const entry of idx) {
    if (entry.type !== 'tool/call') continue
    const event = parseIndexedEvent(idx, entry)
    if (!event) continue
    const data = event.data ?? {}
    const extractor = FILE_TOOL_PATHS[data.name]
    if (!extractor) continue
    let args = data.arguments
    if (typeof args === 'string') {
      try {
        args = JSON.parse(args)
      } catch {
        continue
      }
    }
    if (args === null || typeof args !== 'object') continue
    for (const target of extractor(args)) {
      if (!path.isAbsolute(target)) continue
      out.push({ seq: event.seq, path: target, tool: data.name, args })
    }
  }
  return out
}

/**
 * 列出回滚到 keepSeq 时会被还原/删除的文件（供确认弹窗展示）。
 * 来源：会话日志（含 fork 继承的 seed 事件）∪ 快照账本。
 * @returns 文件路径数组
 */
function affectedFiles(sessionId, keepSeq, index = null) {
  const paths = new Set()
  for (const change of collectLogChanges(sessionId, index)) {
    if (typeof change.seq === 'number' && change.seq > keepSeq) paths.add(change.path)
  }
  // 账本兜底：日志里可能因格式差异漏掉个别条目
  const dir = fileHistoryDir(sessionId)
  if (dir) {
    const manifestPath = path.join(dir, 'manifest.jsonl')
    if (fs.existsSync(manifestPath)) {
      for (const line of fs.readFileSync(manifestPath, 'utf8').split('\n')) {
        if (!line.trim()) continue
        try {
          const entry = JSON.parse(line)
          if (typeof entry.seq === 'number' && typeof entry.path === 'string' && entry.seq > keepSeq) paths.add(entry.path)
        } catch { /* 跳过坏行 */ }
      }
    }
  }
  return [...paths]
}

/**
 * v51：把用户消息里的一个内容块转成"编辑框可回填的附件描述"。
 *
 * 日志里的图片是持久引用 `{type:'image', attachment:{attachmentId:'sha256:..', mediaType, name, width, height}}`，
 * 文件是 `{type:'file', attachment:{attachmentId, name, bytes}}`——两者都是按内容寻址的
 * 不可变对象（`DSH_HOME/attachments/v1/{objects,file-objects}/<ab>/<sha256>`），
 * 素材本身还在，所以编辑框可以原样带回去，不必让用户重新添加。
 *
 * @returns {{kind:'image'|'file', attachmentId:string, mediaType:string|null, name:string, width?:number, height?:number, bytes?:number}|null}
 */
function blockAttachment(block) {
  if (!block || typeof block !== 'object') return null
  const ref = block.attachment
  if (!ref || typeof ref.attachmentId !== 'string') return null
  if (block.type === 'image') {
    return {
      kind: 'image',
      attachmentId: ref.attachmentId,
      mediaType: typeof ref.mediaType === 'string' ? ref.mediaType : 'image/png',
      name: typeof ref.name === 'string' && ref.name ? ref.name : 'image.png',
      width: Number(ref.width) || null,
      height: Number(ref.height) || null,
      bytes: Number(ref.bytes) || null,
    }
  }
  if (block.type === 'file') {
    return {
      kind: 'file',
      attachmentId: ref.attachmentId,
      mediaType: null,
      name: typeof ref.name === 'string' && ref.name ? ref.name : 'file',
      bytes: Number(ref.bytes) || null,
    }
  }
  return null
}

/** 附件根的绝对路径（与 dsh-attachment-local 的布局一致）。 */
function attachmentRoots() {
  const base = path.join(dshHome(), 'attachments', 'v1')
  return { image: path.join(base, 'objects'), file: path.join(base, 'file-objects') }
}

/**
 * v51：按 attachmentId 读回附件字节（只读磁盘，不经宿主服务）。
 *
 * id 形如 `sha256:<64位小写十六进制>`；前两位是分片目录。读取时重新计算摘要，
 * 与 id 不符就拒绝——防止把损坏/被替换的对象当成原文回填。
 *
 * @returns {{data:Buffer, mediaType:string|null}|null}
 */
function readAttachmentBytes(attachmentId, kind) {
  const match = /^sha256:([a-f0-9]{64})$/.exec(String(attachmentId ?? ''))
  if (!match) return null
  const digest = match[1]
  const root = kind === 'file' ? attachmentRoots().file : attachmentRoots().image
  const target = path.join(root, digest.slice(0, 2), digest)
  let data
  try {
    if (!fs.existsSync(target)) return null
    const stat = fs.statSync(target)
    if (!stat.isFile() || stat.size > ATTACHMENT_READ_LIMIT) return null
    data = fs.readFileSync(target)
  } catch {
    return null
  }
  if (createHash('sha256').update(data).digest('hex') !== digest) return null
  return { data, mediaType: null }
}
function turnInfo(sessionId, turn) {
  const idx = indexSessionEvents(sessionId)
  if (idx === null) return null
  // 只精解析 turn/start 行来定位轮次（其余类型一律不解析）
  for (let index = 0; index < idx.length; index++) {
    const entry = idx[index]
    if (entry.type !== 'turn/start') continue
    const startEvent = parseIndexedEvent(idx, entry)
    if (!startEvent || startEvent.data?.turn !== turn) continue
    // 回滚边界取 turn/start **之前**的事件：turn/start 与用户消息之间可能还有
    // 其他事件，若边界落在其中，fork 前缀会带着一个未闭合的 turn/start，
    // fork 的"闭合尾"机制就会补出合成的"已完成"收尾行（v25 残留的根因）。
    const prev = index > 0 ? idx[index - 1] : undefined
    const beforeSeq = prev && typeof prev.seq === 'number' ? prev.seq : null
    // 该轮第一条真实用户消息（提供编辑预填文本）
    let userSeq = null
    let userText = ''
    let userAttachments = []
    for (let j = index + 1; j < idx.length; j++) {
      const inner = idx[j]
      if (inner.type === 'turn/start') break
      if (inner.type !== 'user/message') continue
      const message = parseIndexedEvent(idx, inner)
      if (!message || message.data?.source?.kind !== 'user') continue
      userSeq = message.seq
      const blocks = Array.isArray(message.data.content) ? message.data.content : []
      userText = blocks
        .filter((block) => block?.type === 'text' && typeof block.text === 'string')
        .map((block) => block.text)
        .join('\n')
      // v51：图片/文件附件也要带回编辑框（此前只预填文本，附件被丢掉）
      userAttachments = blocks
        .map((block) => blockAttachment(block))
        .filter((att) => att !== null)
      break
    }
    // 该轮之后（含本轮）会被回滚的文件，供确认弹窗列出。
    // 复用同一份索引，避免第二次整篇解析（v52：原来这里重复解析了一趟）。
    const files = affectedFiles(sessionId, typeof beforeSeq === 'number' ? beforeSeq : -1, idx)
    return { turn, userSeq, userText, userAttachments, beforeSeq, files }
  }
  return null
}

// ── 插件入口 ───────────────────────────────────────────────────────────────

export function apply(ctx) {
  // v23 前快照存放在 ~/.dsh/file-history/<sessionId>；现移入会话目录
  // （history-file/ 随会话生灭），旧位置一次性清理。
  try {
    const legacy = path.join(dshHome(), 'file-history')
    if (fs.existsSync(legacy)) fs.rmSync(legacy, { recursive: true, force: true })
  } catch { /* 清理失败不影响功能 */ }

  // v50：启动后做一次**只读**巡检，把「未分组」的来源写进宿主日志。
  // 不删除任何会话、不改 workspace.json——只告诉你磁盘上有哪些会话没登记，
  // 方便判断那些 stray 是官方创建路径的残留还是别的工具造成的。
  ctx.effect(() => {
    const timer = setTimeout(() => {
      try {
        const strays = collectStrays(ctx)
        if (strays.length > 0) {
          console.warn(
            `[dsh-session-manager] 发现 ${strays.length} 个未登记进工作区的会话（侧栏「未分组」已隐藏，未删除任何数据）`,
            strays.slice(0, 20).map((s) => `${s.id} cwd=${s.cwd ?? '?'}`),
          )
        }
      } catch { /* 巡检失败不影响功能 */ }
    }, 5000)
    return () => clearTimeout(timer)
  }, 'dsh-session-manager: stray-audit')

  // 文件历史记录器：监听宿主会话事件流。tool/call 在执行前发布，此刻快照
  // 目标文件的改前内容到会话目录 history-file/。监听器随插件 effect 生命周期
  // 自动清理。
  //
  // 注意：fork 的 seed 事件不经过 append 路径，**不触发本监听器**——子会话
  // 继承来的文件修改不会被记录。因此 fork 后必须把父会话的 history-file 结转
  // 过来（v55 已实现：POST /api/session-history-carry），无快照时再从会话日志
  // 反向重建（见 reverseApplyFromLog）。
  ctx.effect(() => ctx.on('session/event', (session, event) => {
    try {
      recordToolCall(session?.id, event)
    } catch (e) {
      console.warn('[dsh-session-manager] 事件处理异常：', e.message)
    }
  }), 'dsh-session-manager: file-history')

  // v55：fork / 分支产生的子会话，自动把父会话的快照账本继承过来。
  //
  // 覆盖两条路径：① 插件自己的回滚/编辑重发/删除消息（客户端 fork 后还会显式
  // 调一次 /api/session-history-carry，两边幂等、不重复记账）；② 官方「分支」
  // 按钮等任何带 parentSession 的种子会话。
  //
  // 跳过子代理会话（origin=subagent）：它们不进侧栏、也不参与回滚，且数量很大
  // （本机 400+），不值得给每个都复制一份账本。
  ctx.effect(() => ctx.on('session/created', (session) => {
    try {
      const header = session?.header
      const parentId = header?.parentSession
      if (!parentId) return
      if (header?.origin === 'subagent') return
      const inherited = Number(session?.inheritedEventCount)
      // 子会话继承到 inheritedEventCount 个事件；条目 seq 是 0 基，所以上限减一
      const maxSeq = Number.isFinite(inherited) && inherited > 0 ? inherited - 1 : undefined
      const result = carryHistoryFile(parentId, session.id, maxSeq, (m) =>
        console.warn('[dsh-session-manager]', m))
      if ((result.carried ?? 0) > 0) {
        console.log(
          `[dsh-session-manager] 子会话 ${session.id} 继承快照账本：${result.carried} 条 / ${result.blobs} 个 blob`,
        )
      }
    } catch (e) {
      console.warn('[dsh-session-manager] 快照账本继承失败：', e.message)
    }
  }), 'dsh-session-manager: history-carry')

  // POST /api/session-files-restore：把文件恢复到 keepSeq 时刻的状态。
  //   body: { sessionId, keepSeq }
  // 供客户端在 fork 截断对话前调用——撤销被截掉部分对文件的修改。
  ctx.webServer.register({
    kind: 'exact',
    path: '/api/session-files-restore',
    handler: async (req, res) => {
      if (!isLocalOrigin(req)) {
        sendJson(res, 403, { ok: false, error: '拒绝非本地来源的请求' })
        return
      }
      let body
      try {
        body = await readJsonBody(req)
      } catch (e) {
        sendJson(res, 400, { ok: false, error: `参数错误：${e.message}` })
        return
      }
      const sessionId = String(body.sessionId ?? '').trim()
      const keepSeq = Number(body.keepSeq)
      if (!/^session-[A-Za-z0-9-]+$/.test(sessionId)) {
        sendJson(res, 400, { ok: false, error: `sessionId 形态非法：${sessionId}` })
        return
      }
      if (!Number.isSafeInteger(keepSeq) || keepSeq < -1) {
        sendJson(res, 400, { ok: false, error: `keepSeq 非法：${body.keepSeq}` })
        return
      }
      try {
        const result = restoreFilesBefore(sessionId, keepSeq)
        console.log(`[dsh-session-manager] 文件回滚 ${sessionId} keepSeq=${keepSeq}: 恢复=${result.restored.length} 告警=${(result.warnings ?? []).length}`)
        sendJson(res, 200, { ok: true, sessionId, keepSeq, ...result })
      } catch (e) {
        sendJson(res, 500, { ok: false, error: e.message })
      }
    },
  })

  // POST /api/session-files-undo-rollback：撤销上一次文件回滚（v61，B 方案）。
  //   body: { sessionId }
  //
  // 只还原**文件内容**——对话不会回退（回滚已经 fork 截断并删掉了原会话，
  // 宿主没有"取消 fork"的 API）。数据来源是回滚时写下的
  // `history-file/last-rollback.json`，只保留最近一次，撤销一次后即作废。
  ctx.webServer.register({
    kind: 'exact',
    path: '/api/session-files-undo-rollback',
    handler: async (req, res) => {
      if (!isLocalOrigin(req)) {
        sendJson(res, 403, { ok: false, error: '拒绝非本地来源的请求' })
        return
      }
      let body
      try {
        body = await readJsonBody(req)
      } catch (e) {
        sendJson(res, 400, { ok: false, error: `参数错误：${e.message}` })
        return
      }
      const sessionId = String(body.sessionId ?? '').trim()
      if (!/^session-[A-Za-z0-9-]+$/.test(sessionId)) {
        sendJson(res, 400, { ok: false, error: `sessionId 形态非法：${sessionId}` })
        return
      }
      const dir = fileHistoryDir(sessionId)
      const result = applyLastRollback(dir)
      if (result.missing) {
        sendJson(res, 404, { ok: false, error: '没有可撤销的回滚（可能已被下一次回滚覆盖）' })
        return
      }
      console.log(`[dsh-session-manager] 撤销回滚 ${sessionId} keepSeq=${result.keepSeq}: 还原=${result.restored.length} 告警=${result.warnings.length}`)
      sendJson(res, 200, { ok: true, sessionId, ...result })
    },
  })

  // POST /api/session-rollback-begin：登记"撤销此轮后待确认"的状态（v62）。
  //   body: { childId, originalId, keepSeq, turn }
  // 客户端 fork 出子会话后调用。原会话先保留，聊天区上方出现折叠条。
  ctx.webServer.register({
    kind: 'exact',
    path: '/api/session-rollback-begin',
    handler: async (req, res) => {
      if (!isLocalOrigin(req)) {
        sendJson(res, 403, { ok: false, error: '拒绝非本地来源的请求' })
        return
      }
      let body
      try {
        body = await readJsonBody(req)
      } catch (e) {
        sendJson(res, 400, { ok: false, error: `参数错误：${e.message}` })
        return
      }
      const childId = String(body.childId ?? '').trim()
      const originalId = String(body.originalId ?? '').trim()
      for (const id of [childId, originalId]) {
        if (!/^session-[A-Za-z0-9-]+$/.test(id)) {
          sendJson(res, 400, { ok: false, error: `sessionId 形态非法：${id}` })
          return
        }
      }
      const keepSeq = Number.isFinite(Number(body.keepSeq)) ? Number(body.keepSeq) : null
      const turn = Number.isFinite(Number(body.turn)) ? Number(body.turn) : null
      const map = readRollbackPending()
      map[childId] = { originalId, keepSeq, turn, at: Date.now() }
      writeRollbackPending(map)
      sendJson(res, 200, { ok: true, childId, originalId })
    },
  })

  // POST /api/session-rollback-list：列出所有待确认的撤销（客户端据此显示折叠条、
  // 隐藏原会话行，并在用户发出新消息后收尾）。
  ctx.webServer.register({
    kind: 'exact',
    path: '/api/session-rollback-list',
    handler: async (req, res) => {
      if (!isLocalOrigin(req)) {
        sendJson(res, 403, { ok: false, error: '拒绝非本地来源的请求' })
        return
      }
      const map = readRollbackPending()
      const items = []
      let pruned = false
      for (const [childId, v] of Object.entries(map)) {
        const originalId = v?.originalId ?? null
        // v71：**是否还活着只在宿主判定**（看磁盘上有没有会话目录）。
        // 以前客户端拿不到会话列表时会把子会话误判成"已被手动删除"，于是把这条
        // 待确认记录清掉——原会话不再被隐藏，重启后就出现两份一样的会话。
        const childAlive = findSessionDir(childId) !== null
        const originalAlive = originalId !== null && findSessionDir(originalId) !== null
        if (!childAlive || !originalAlive) {
          delete map[childId]
          pruned = true
          continue
        }
        items.push({
          childId,
          originalId,
          keepSeq: v?.keepSeq ?? null,
          turn: v?.turn ?? null,
          at: v?.at ?? null,
        })
      }
      if (pruned) writeRollbackPending(map)
      sendJson(res, 200, { ok: true, items })
    },
  })

  // POST /api/session-rollback-clear：清掉某条待确认状态（收尾后调用）。
  //   body: { childId }
  ctx.webServer.register({
    kind: 'exact',
    path: '/api/session-rollback-clear',
    handler: async (req, res) => {
      if (!isLocalOrigin(req)) {
        sendJson(res, 403, { ok: false, error: '拒绝非本地来源的请求' })
        return
      }
      let body
      try {
        body = await readJsonBody(req)
      } catch (e) {
        sendJson(res, 400, { ok: false, error: `参数错误：${e.message}` })
        return
      }
      const childId = String(body.childId ?? '').trim()
      if (!/^session-[A-Za-z0-9-]+$/.test(childId)) {
        sendJson(res, 400, { ok: false, error: `sessionId 形态非法：${childId}` })
        return
      }
      const map = readRollbackPending()
      const existed = Object.prototype.hasOwnProperty.call(map, childId)
      if (existed) {
        delete map[childId]
        writeRollbackPending(map)
      }
      sendJson(res, 200, { ok: true, childId, existed })
    },
  })

  // POST /api/session-rollback-undo：撤销这次回滚（v62）。
  //   body: { childId }
  // 做两件事：① 按**原会话**的 last-rollback.json 把文件还原到回滚前；
  // ② 清掉待确认状态。删除子会话由客户端完成（它要先把原会话打开）。
  ctx.webServer.register({
    kind: 'exact',
    path: '/api/session-rollback-undo',
    handler: async (req, res) => {
      if (!isLocalOrigin(req)) {
        sendJson(res, 403, { ok: false, error: '拒绝非本地来源的请求' })
        return
      }
      let body
      try {
        body = await readJsonBody(req)
      } catch (e) {
        sendJson(res, 400, { ok: false, error: `参数错误：${e.message}` })
        return
      }
      const childId = String(body.childId ?? '').trim()
      if (!/^session-[A-Za-z0-9-]+$/.test(childId)) {
        sendJson(res, 400, { ok: false, error: `sessionId 形态非法：${childId}` })
        return
      }
      const map = readRollbackPending()
      const pending = map[childId]
      if (!pending?.originalId) {
        sendJson(res, 404, { ok: false, error: '没有待撤销的回滚' })
        return
      }
      const dir = fileHistoryDir(pending.originalId)
      const result = applyLastRollback(dir)
      if (result.missing) {
        // 记录不在了（可能已被下一次回滚覆盖）：仍然允许回到原会话
        console.warn(`[dsh-session-manager] 撤销回滚 ${childId}: 原会话 ${pending.originalId} 缺少回滚记录，只恢复对话`)
      }
      delete map[childId]
      writeRollbackPending(map)
      console.log(`[dsh-session-manager] 撤销回滚 ${childId} → ${pending.originalId}: 还原=${result.restored.length} 告警=${result.warnings.length}`)
      sendJson(res, 200, {
        ok: true,
        childId,
        originalId: pending.originalId,
        restored: result.restored,
        warnings: result.warnings,
      })
    },
  })

  // POST /api/session-turn-info：读取某一轮的用户消息与轮前事件边界。
  //   body: { sessionId, turn }
  // 供"编辑重发"预填文本并确定 fork 截断点（beforeSeq；首轮为 null）。
  ctx.webServer.register({
    kind: 'exact',
    path: '/api/session-turn-info',
    handler: async (req, res) => {
      if (!isLocalOrigin(req)) {
        sendJson(res, 403, { ok: false, error: '拒绝非本地来源的请求' })
        return
      }
      let body
      try {
        body = await readJsonBody(req)
      } catch (e) {
        sendJson(res, 400, { ok: false, error: `参数错误：${e.message}` })
        return
      }
      const sessionId = String(body.sessionId ?? '').trim()
      const turn = Number(body.turn)
      if (!/^session-[A-Za-z0-9-]+$/.test(sessionId)) {
        sendJson(res, 400, { ok: false, error: `sessionId 形态非法：${sessionId}` })
        return
      }
      if (!Number.isSafeInteger(turn) || turn < 1) {
        sendJson(res, 400, { ok: false, error: `turn 非法：${body.turn}` })
        return
      }
      try {
        const info = turnInfo(sessionId, turn)
        if (info === null) {
          sendJson(res, 404, { ok: false, error: `未找到会话日志或第 ${turn} 轮的用户消息` })
          return
        }
        sendJson(res, 200, { ok: true, ...info })
      } catch (e) {
        sendJson(res, 500, { ok: false, error: e.message })
      }
    },
  })

  // POST /api/session-history-carry：fork 后把父会话的快照账本结转给子会话（v55）。
  //   body: { fromSessionId, toSessionId, maxSeq? }
  // 客户端在 fork 成功后、删除父会话之前调用。没有这一步，每次回滚/编辑重发都会
  // 丢掉此前攒下的全部文件备份（父会话目录被删，子会话又没继承账本）。
  ctx.webServer.register({
    kind: 'exact',
    path: '/api/session-history-carry',
    handler: async (req, res) => {
      if (!isLocalOrigin(req)) {
        sendJson(res, 403, { ok: false, error: '拒绝非本地来源的请求' })
        return
      }
      let body
      try {
        body = await readJsonBody(req)
      } catch (e) {
        sendJson(res, 400, { ok: false, error: `参数错误：${e.message}` })
        return
      }
      const fromSessionId = String(body.fromSessionId ?? '').trim()
      const toSessionId = String(body.toSessionId ?? '').trim()
      const maxSeq = Number.isFinite(Number(body.maxSeq)) ? Number(body.maxSeq) : undefined
      for (const id of [fromSessionId, toSessionId]) {
        if (!/^session-[A-Za-z0-9-]+$/.test(id)) {
          sendJson(res, 400, { ok: false, error: `sessionId 形态非法：${id}` })
          return
        }
      }
      try {
        const result = carryHistoryFile(fromSessionId, toSessionId, maxSeq, (m) =>
          console.warn('[dsh-session-manager]', m))
        console.log(
          `[dsh-session-manager] 快照账本结转 ${fromSessionId} → ${toSessionId}: 新增 ${result.carried} 条 / ${result.blobs} 个 blob${result.reason ? ' | 原因=' + result.reason : ''}`,
        )
        sendJson(res, 200, { ok: true, fromSessionId, toSessionId, ...result })
      } catch (e) {
        sendJson(res, 500, { ok: false, error: e.message })
      }
    },
  })

  // POST /api/session-attachment：按 attachmentId 读回附件字节（v51）。
  //   body: { attachmentId, kind?: 'image'|'file' }
  // 编辑重发/撤销回填编辑框用：日志里只有 `sha256:…` 引用，浏览器拿不到
  // DSH_HOME 下的对象目录，只能经宿主读出来再转成 base64 预览/重发。
  // 只读、只服务本地来源，且读后重新校验摘要（防损坏对象被当成原文）。
  ctx.webServer.register({
    kind: 'exact',
    path: '/api/session-attachment',
    handler: async (req, res) => {
      if (!isLocalOrigin(req)) {
        sendJson(res, 403, { ok: false, error: '拒绝非本地来源的请求' })
        return
      }
      let body
      try {
        body = await readJsonBody(req)
      } catch (e) {
        sendJson(res, 400, { ok: false, error: `参数错误：${e.message}` })
        return
      }
      const attachmentId = String(body.attachmentId ?? '').trim()
      const kind = body.kind === 'file' ? 'file' : 'image'
      if (!/^sha256:[a-f0-9]{64}$/.test(attachmentId)) {
        sendJson(res, 400, { ok: false, error: `attachmentId 形态非法：${attachmentId}` })
        return
      }
      try {
        const read = readAttachmentBytes(attachmentId, kind)
        if (!read) {
          sendJson(res, 404, { ok: false, error: '附件不存在或校验失败（可能已被清理）' })
          return
        }
        sendJson(res, 200, {
          ok: true,
          attachmentId,
          kind,
          base64: read.data.toString('base64'),
          bytes: read.data.length,
        })
      } catch (e) {
        sendJson(res, 500, { ok: false, error: e.message })
      }
    },
  })

  // POST /api/session-attach：把一个「磁盘上有、但没登记」的会话补登记进工作区。
  //   body: { sessionId, workspaceId?: string|null }
  // 客户端在新建/分叉会话后调用（ensureRegistered），只在确认会话不在任何
  // workspace.sessionIds 里时才发请求。没给 workspaceId 时按会话头的 cwd 反查
  // 已有工作区（resolveByPath 只查不建，不会凭空造文件夹）。
  //
  // 为什么需要它：官方 session.create() 只在调用方给了 workspaceId 时才
  // attachSession；只带 cwd 的创建会落盘但不登记，重启后成为侧栏「未分组」里的
  // stray。这里走 workspaceRegistry 实体方法补登记——和官方创建路径同一条通道，
  // 绝不直接写 workspace.json。
  ctx.webServer.register({
    kind: 'exact',
    path: '/api/session-attach',
    handler: async (req, res) => {
      if (!isLocalOrigin(req)) {
        sendJson(res, 403, { ok: false, error: '拒绝非本地来源的请求' })
        return
      }
      let body
      try {
        body = await readJsonBody(req)
      } catch (e) {
        sendJson(res, 400, { ok: false, error: `参数错误：${e.message}` })
        return
      }
      const sessionId = String(body.sessionId ?? '').trim()
      if (!/^session-[A-Za-z0-9-]+$/.test(sessionId)) {
        sendJson(res, 400, { ok: false, error: `sessionId 形态非法：${sessionId}` })
        return
      }
      try {
        const registry = ctx.workspaceRegistry
        // 已登记则不重复写（attachSession 幂等，但先查能避免无谓的注册表推送）
        for (const ws of registry.list()) {
          if ((ws.sessionIds ?? []).includes(sessionId)) {
            sendJson(res, 200, { ok: true, attached: true, workspaceId: ws.id, alreadyListed: true })
            return
          }
        }
        let workspace = null
        const requested = String(body.workspaceId ?? '').trim()
        if (requested) workspace = registry.get(requested) ?? null
        if (!workspace) {
          const header = readSessionHeader(sessionId)
          const cwd = typeof header?.cwd === 'string' ? header.cwd : ''
          if (cwd) {
            try {
              workspace = (await registry.resolveByPath(cwd)) ?? null
            } catch {
              workspace = null // cwd 已不存在等：不登记，交由上层只告警
            }
          }
        }
        if (!workspace) {
          sendJson(res, 200, { ok: true, attached: false, reason: 'cwd 没有对应的工作区记录' })
          return
        }
        await workspace.attachSession(sessionId)
        const listed = (registry.get(workspace.id)?.sessionIds ?? []).includes(sessionId)
        sendJson(res, 200, { ok: true, attached: listed, workspaceId: workspace.id, alreadyListed: false })
      } catch (e) {
        sendJson(res, 500, { ok: false, error: `登记失败：${e.message}` })
      }
    },
  })

  // POST /api/session-delete：永久删除一个会话
  // 做两件事：摘掉工作区/归档登记 + 删会话目录（含全部格式代次）+ 清投影。
  // 客户端只在会话已归档时提供入口，所以这里不会碰到用户正在看的会话。
  ctx.webServer.register({
    kind: 'exact',
    path: '/api/session-delete',
    handler: async (req, res) => {
      if (!isLocalOrigin(req)) {
        sendJson(res, 403, { ok: false, error: '拒绝非本地来源的请求' })
        return
      }
      let body
      try {
        body = await readJsonBody(req)
      } catch (e) {
        sendJson(res, 400, { ok: false, error: `参数错误：${e.message}` })
        return
      }
      const sessionId = String(body.sessionId ?? '').trim()
      if (!sessionId) {
        sendJson(res, 400, { ok: false, error: 'sessionId 必填' })
        return
      }
      if (!/^session-[A-Za-z0-9-]+$/.test(sessionId)) {
        sendJson(res, 400, { ok: false, error: `sessionId 形态非法：${sessionId}` })
        return
      }
      const warnings = []
      try {
        // ① 删文件（含全部格式代次）。必须在收尾之前：
        //    detachSession 的成员过滤依赖 sessionPath(id) 失效，文件还在就摘不掉。
        const dir = findSessionDir(sessionId)
        let removed = false
        if (dir) {
          try {
            fs.rmSync(dir, { recursive: true, force: true })
            removed = !fs.existsSync(dir)
            if (!removed) warnings.push('会话目录删除后仍然存在：' + dir)
          } catch (e) {
            warnings.push('会话目录删除失败：' + e.message)
          }
        }
        // v50：目录没删掉就**不摘登记**，直接失败返回。
        // 旧行为是先告警、再继续 ②③④ 把登记摘干净——会话目录还在（内容也还在）
        // 却不在任何 workspace.sessionIds 里，重启后正好被 groupByWorkspace()
        // 判成 stray，出现在「未分组」里，看上去像"删掉的对话又回来了"。
        // 保持原有登记时最多删不掉（行还在原位置），不会凭空多出一条 stray。
        if (dir && !removed) {
          console.warn(`[dsh-session-manager] ${sessionId}: 会话目录删除失败，已中止删除（保留登记，不制造 stray）`, warnings)
          sendJson(res, 500, {
            ok: false,
            error: '会话目录未能删除（可能仍被宿主占用），已取消本次删除，请重启 DSH 后重试',
            sessionId,
            removed: false,
            warnings,
          })
          return
        }
        // ② 走宿主服务收尾：清归档集合 + 清工作区成员。
        //    这两步都会产生真实的注册表变更，宿主因此把新快照推给客户端，
        //    侧栏与归档列表**自己刷新**——不需要刷新页面。
        let unarchived = false
        let detached = 0
        try {
          const settled = await settleViaRegistry(ctx, sessionId)
          unarchived = settled.unarchived
          detached = settled.detached
        } catch (e) {
          warnings.push('注册表收尾失败：' + e.message)
        }
        // ③ 补发应用自身的移除事件（关键，见文件头注释）。
        //    客户端 handleSessionRemoved 会把该行从会话列表里即时摘除，
        //    且该移除在下次基线拉取时依然生效；对未打开的会话是永久生效。
        //    事件参数必须是可无损 JSON 化的（这里是字符串 id，满足）。
        //    对未知 id 发此事件是安全的：客户端按"摘除一个不存在的行"处理。
        try {
          if (typeof ctx.emit === 'function') {
            ctx.emit('api-session/removed', sessionId)
          } else {
            warnings.push('宿主上下文不支持 ctx.emit，无法通知客户端移除会话行')
          }
        } catch (e) {
          warnings.push('移除事件发送失败：' + e.message)
        }
        // ④ 兜底：直接改 workspace.json 清登记。
        //    正常路径下第②步已经处理干净，这里覆盖"注册表里本就没有该会话"等边界。
        let unregistered = 0
        try {
          unregistered = dropFromWorkspaceRegistry(sessionId)
        } catch (e) {
          warnings.push('登记清理失败：' + e.message)
        }
        // ⑤ 投影缓存
        try {
          dropProjection(sessionId)
        } catch (e) {
          warnings.push('投影缓存清理失败：' + e.message)
        }
        // ⑥ 文件历史（history-file/ 在会话目录内）随 ① 的目录删除一起消失，
        //    无需单独清理。
        console.log(`[dsh-session-manager] ${sessionId}: 文件删除=${removed} 取消归档=${unarchived} 工作区摘除=${detached} 登记清理=${unregistered} 移除事件=已发 告警=${warnings.length}`)
        sendJson(res, 200, { ok: true, sessionId, removed, unarchived, detached, unregistered, warnings })
      } catch (e) {
        sendJson(res, 500, { ok: false, error: e.message })
      }
    },
  })
}
