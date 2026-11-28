// v60 验证：源文件快照不再按大小跳过（原 >8MB 直接不快照）
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { fileURLToPath, pathToFileURL } from 'node:url'

const tmp = path.join(os.tmpdir(), 'snap-' + Date.now())
const sid = 'session-snaptest-0001'
const proj = '--C-Users-MX-Desktop-Test--'
const sessDir = path.join(tmp, 'sessions', proj, sid)
fs.mkdirSync(sessDir, { recursive: true })
// findSessionDir 只要求目录里有符合命名的日志文件
fs.writeFileSync(path.join(sessDir, 'session.v4.jsonl.zstd'), 'stub')
process.env.DSH_HOME = tmp

// 从仓库根加载 index.js，不依赖本机绝对路径
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const { apply } = await import(pathToFileURL(path.join(repoRoot, 'index.js')).href)
const listeners = new Map()
const ctx = {
  effect(fn) { const d = fn(); return () => { try { d?.() } catch {} } },
  on(name, fn) { listeners.set(name, fn); return () => {} },
  emit() {},
  webServer: { register() {} },
  workspaceRegistry: { list: () => [], get: () => undefined, resolveByPath: async () => undefined },
}
const origWarn = console.warn
const warns = []
console.warn = (...a) => warns.push(a.join(' '))
apply(ctx)
console.warn = origWarn

const out = (s) => process.stdout.write(s + '\n')
const emit = (ev) => listeners.get('session/event')?.({ id: sid }, ev)

const failures = []
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want)
  if (!ok) failures.push(name)
  out(`${ok ? 'PASS' : 'FAIL'}  ${name} → ${JSON.stringify(got)}（期望 ${JSON.stringify(want)}）`)
}

// 造一个 10MB 文件（超过旧的 8MB 上限）
const target = path.join(tmp, 'big.bin')
const big = crypto.randomBytes(10 * 1024 * 1024)
fs.writeFileSync(target, big)

emit({
  type: 'tool/call',
  seq: 1,
  time: Date.now(),
  data: { name: 'write', turn: 1, arguments: { file_path: target } },
})

const hist = path.join(sessDir, 'history-file')
const manifest = fs.existsSync(path.join(hist, 'manifest.jsonl'))
  ? fs.readFileSync(path.join(hist, 'manifest.jsonl'), 'utf8').split('\n').filter(Boolean)
  : []
check('大文件也记账（旧行为会跳过）', manifest.length, 1)
const entry = manifest[0] ? JSON.parse(manifest[0]) : null
check('  该条记录带 blob', Boolean(entry?.blob), true)

const blobPath = entry?.blob ? path.join(hist, 'blobs', entry.blob) : ''
const exists = blobPath !== '' && fs.existsSync(blobPath)
check('blob 已落盘', exists, true)
if (exists) {
  const size = fs.statSync(blobPath).size
  const digest = crypto.createHash('sha256').update(fs.readFileSync(blobPath)).digest('hex')
  check('  大小与源文件一致（10MB）', size, big.length)
  check('  内容与文件名（sha256）一致', digest, entry.blob)
}

// 不留临时文件
const leftovers = fs.existsSync(path.join(hist, 'blobs'))
  ? fs.readdirSync(path.join(hist, 'blobs')).filter((n) => n.startsWith('.tmp-'))
  : []
check('无 .tmp- 残留', leftovers.length, 0)
check('无告警', warns.length, 0)

// 再验证小文件仍正常
const small = path.join(tmp, 'small.txt')
fs.writeFileSync(small, 'hello')
emit({ type: 'tool/call', seq: 2, time: Date.now(), data: { name: 'edit', turn: 1, arguments: { file_path: small } } })
const m2 = fs.readFileSync(path.join(hist, 'manifest.jsonl'), 'utf8').split('\n').filter(Boolean)
check('小文件照常记账', m2.length, 2)
check('  第二条也带 blob', Boolean(JSON.parse(m2[1])?.blob), true)

fs.rmSync(tmp, { recursive: true, force: true })
if (failures.length > 0) {
  out(`\n${failures.length} 项失败：${failures.join('、')}`)
  process.exitCode = 1
} else {
  out('\n全部断言通过')
}