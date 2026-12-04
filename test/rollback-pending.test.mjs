// v62（A 方案）验证：待确认撤销的登记 / 列表 / 撤销 / 清理
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const tmp = path.join(os.tmpdir(), 'rb-' + Date.now())
const proj = '--C-Users-MX-Desktop-Test--'
const A = 'session-original-0001'
const B = 'session-child-0001'
for (const id of [A, B]) {
  const d = path.join(tmp, 'sessions', proj, id)
  fs.mkdirSync(d, { recursive: true })
  fs.writeFileSync(path.join(d, 'session.v4.jsonl.zstd'), 'stub')
}
process.env.DSH_HOME = tmp

// 从仓库根加载 index.js，不依赖本机绝对路径
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const { apply } = await import(pathToFileURL(path.join(repoRoot, 'index.js')).href)
const listeners = new Map()
const routes = new Map()
const ctx = {
  effect(fn) { const d = fn(); return () => { try { d?.() } catch {} } },
  on(name, fn) { listeners.set(name, fn); return () => {} },
  emit() {},
  webServer: { register(x) { routes.set(x.path, x.handler) } },
  workspaceRegistry: { list: () => [], get: () => undefined, resolveByPath: async () => undefined },
}
const ow = console.warn, ol = console.log
console.warn = () => {}
console.log = () => {}
apply(ctx)
console.warn = ow; console.log = ol

const out = (s) => process.stdout.write(s + '\n')
const results = []
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want)
  results.push(ok)
  out(`${ok ? 'PASS' : 'FAIL'}  ${name} → ${JSON.stringify(got)}（期望 ${JSON.stringify(want)}）`)
}
const call = async (p, b) => {
  const res = { statusCode: 0, setHeader() {}, end(s) { this.body = JSON.parse(s) } }
  await routes.get(p)({
    headers: { origin: 'http://127.0.0.1:1', 'content-type': 'application/json' },
    async *[Symbol.asyncIterator]() { yield Buffer.from(JSON.stringify(b)) },
  }, res)
  return { code: res.statusCode, json: res.body }
}
const emit = (sid, ev) => listeners.get('session/event')?.({ id: sid }, ev)

// 在原会话上制造一次回滚（产生 last-rollback.json）
const target = path.join(tmp, 'f.txt')
fs.writeFileSync(target, 'before')
emit(A, { type: 'tool/call', seq: 10, time: Date.now(), data: { name: 'write', turn: 1, arguments: { file_path: target } } })
fs.writeFileSync(target, 'after')
let r = await call('/api/session-files-restore', { sessionId: A, keepSeq: 5 })
check('原会话回滚成功', r.code, 200)
check('文件已回滚', fs.readFileSync(target, 'utf8'), 'before')

// 登记待确认撤销
r = await call('/api/session-rollback-begin', { childId: B, originalId: A, keepSeq: 5, turn: 3 })
check('登记成功', r.code, 200)

r = await call('/api/session-rollback-list', {})
check('列表有 1 条', r.json.items.length, 1)
check('  指向原会话', r.json.items[0].originalId, A)
check('  记录轮次', r.json.items[0].turn, 3)

// 撤销：文件应回到"回滚之前"（after），并返回原会话 id
r = await call('/api/session-rollback-undo', { childId: B })
check('撤销成功', r.code, 200)
check('  返回原会话 id', r.json.originalId, A)
check('  文件回到 after', fs.readFileSync(target, 'utf8'), 'after')
check('  列表已清空', (await call('/api/session-rollback-list', {})).json.items.length, 0)

// 再撤销一次 → 404
r = await call('/api/session-rollback-undo', { childId: B })
check('重复撤销', r.code, 404)

// 登记后手动清理
await call('/api/session-rollback-begin', { childId: B, originalId: A, keepSeq: 5, turn: 3 })
r = await call('/api/session-rollback-clear', { childId: B })
check('清理成功', r.json.existed, true)
check('  列表已清空', (await call('/api/session-rollback-list', {})).json.items.length, 0)

// 非法参数
check('非法 id', (await call('/api/session-rollback-begin', { childId: '../x', originalId: A })).code, 400)

// v71：宿主按磁盘判活。子会话目录不在了 → 列表里自动剔除并清理记录
// （以前是客户端判活，重启早期会话列表还没加载，会把有效记录误清掉，
//   导致原会话不隐藏、出现两份一样的会话）
await call('/api/session-rollback-begin', { childId: B, originalId: A, keepSeq: 5, turn: 3 })
check('重新登记后列表有 1 条', (await call('/api/session-rollback-list', {})).json.items.length, 1)
fs.rmSync(path.join(tmp, 'sessions', proj, B), { recursive: true, force: true })
r = await call('/api/session-rollback-list', {})
check('子会话目录没了 → 列表自动剔除', r.json.items.length, 0)
const pendingFile = path.join(tmp, 'storages', 'session-manager-rollback.json')
const pendingRaw = fs.existsSync(pendingFile) ? fs.readFileSync(pendingFile, 'utf8') : ''
check('  记录文件里也不再有它', pendingRaw.includes(B), false)

// 原会话目录不在了 → 同样剔除（没什么可隐藏/删除的了）
await call('/api/session-rollback-begin', { childId: B, originalId: A, keepSeq: 5, turn: 3 })
fs.mkdirSync(path.join(tmp, 'sessions', proj, B), { recursive: true })
fs.writeFileSync(path.join(tmp, 'sessions', proj, B, 'session.v4.jsonl.zstd'), 'stub')
fs.rmSync(path.join(tmp, 'sessions', proj, A), { recursive: true, force: true })
check('原会话目录没了 → 列表自动剔除', (await call('/api/session-rollback-list', {})).json.items.length, 0)

out(`\n${results.filter(Boolean).length}/${results.length} 通过`)
if (results.some((x) => !x)) process.exitCode = 1
fs.rmSync(tmp, { recursive: true, force: true })