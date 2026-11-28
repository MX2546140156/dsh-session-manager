// v61（B 方案）验证：回滚后可用"撤销上次回滚"把文件拿回来
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { fileURLToPath, pathToFileURL } from 'node:url'

const tmp = path.join(os.tmpdir(), 'undo-' + Date.now())
const sid = 'session-undotest-0001'
const sessDir = path.join(tmp, 'sessions', '--C-Users-MX-Desktop-Test--', sid)
fs.mkdirSync(sessDir, { recursive: true })
fs.writeFileSync(path.join(sessDir, 'session.v4.jsonl.zstd'), 'stub')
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
const failures = []
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want)
  if (!ok) failures.push(name)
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
const emit = (ev) => listeners.get('session/event')?.({ id: sid }, ev)
const read = () => fs.readFileSync(target, 'utf8')
const hist = path.join(sessDir, 'history-file')

const target = path.join(tmp, 'a.txt')
fs.writeFileSync(target, 'v1')

// seq 10：AI 把 v1 改成 v2（tool/call 先记改前内容 v1）
emit({ type: 'tool/call', seq: 10, time: Date.now(), data: { name: 'write', turn: 1, arguments: { file_path: target } } })
fs.writeFileSync(target, 'v2')
// seq 20：AI 把 v2 改成 v3
emit({ type: 'tool/call', seq: 20, time: Date.now(), data: { name: 'write', turn: 2, arguments: { file_path: target } } })
fs.writeFileSync(target, 'v3')

out(`当前内容: ${read()}（期望 v3）`)
const blobsBefore = fs.readdirSync(path.join(hist, 'blobs'))
out(`快照 blob 数: ${blobsBefore.length}（期望 2：v1、v2）`)

// 回滚到 keepSeq=5（第 1 轮之前）
let r = await call('/api/session-files-restore', { sessionId: sid, keepSeq: 5 })
check('回滚成功', r.code, 200)
check('文件回到 v1', read(), 'v1')

const undoPath = path.join(hist, 'last-rollback.json')
check('记录了回滚现场', fs.existsSync(undoPath) ? 'yes' : 'no', 'yes')
const undoRecord = JSON.parse(fs.readFileSync(undoPath, 'utf8'))
out(`  现场记录: before=${undoRecord.before.length} 条, consumed=${undoRecord.consumed.length} 条, keepSeq=${undoRecord.keepSeq}`)
const v3Blob = crypto.createHash('sha256').update('v3').digest('hex')
check('  已保存回滚前的 v3 内容', undoRecord.before[0]?.blob === v3Blob ? 'yes' : 'no', 'yes')

// 回滚后 blob 仍保留（v2 被消费但未删）
const blobsAfterRollback = fs.readdirSync(path.join(hist, 'blobs'))
out(`回滚后 blob 数: ${blobsAfterRollback.length}（v1+v2+v3 都在）`)

// 撤销回滚 → 文件回到 v3
r = await call('/api/session-files-undo-rollback', { sessionId: sid })
check('撤销回滚成功', r.code, 200)
check('文件回到 v3', read(), 'v3')
check('撤销后记录已作废', fs.existsSync(undoPath) ? 'yes' : 'no', 'no')

// 再撤销一次 → 404
r = await call('/api/session-files-undo-rollback', { sessionId: sid })
check('重复撤销', r.code, 404)

// 新建文件场景：回滚时删除，撤销时恢复
const created = path.join(tmp, 'b.txt')
emit({ type: 'tool/call', seq: 30, time: Date.now(), data: { name: 'write', turn: 3, arguments: { file_path: created } } })
fs.writeFileSync(created, 'brand new')
r = await call('/api/session-files-restore', { sessionId: sid, keepSeq: 25 })
check('回滚删掉新建文件', fs.existsSync(created) ? 'yes' : 'no', 'no')
r = await call('/api/session-files-undo-rollback', { sessionId: sid })
check('撤销后文件回来', fs.existsSync(created) ? 'yes' : 'no', 'yes')
check('  内容正确', fs.existsSync(created) ? fs.readFileSync(created, 'utf8') : '', 'brand new')

// 第二次回滚会覆盖上一次的撤销数据（只留最近一次）
await call('/api/session-files-restore', { sessionId: sid, keepSeq: 25 })
const undoA = JSON.parse(fs.readFileSync(path.join(hist, 'last-rollback.json'), 'utf8'))
check('回滚后记录 keepSeq', undoA.keepSeq, 25)
await call('/api/session-files-restore', { sessionId: sid, keepSeq: 35 })
const undoB = JSON.parse(fs.readFileSync(path.join(hist, 'last-rollback.json'), 'utf8'))
check('新回滚覆盖旧记录', undoB.keepSeq, 35)
check('始终只有一个记录文件', fs.readdirSync(hist).filter((n) => n === 'last-rollback.json').length, 1)

fs.rmSync(tmp, { recursive: true, force: true })
if (failures.length > 0) {
  out(`\n${failures.length} 项失败：${failures.join('、')}`)
  process.exitCode = 1
} else {
  out('\n全部断言通过')
}