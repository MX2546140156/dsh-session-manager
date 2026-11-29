// v66 冒烟测试：客户端模块能否在无浏览器环境下构建成功。
//
// 只验证"模块顶层 + 工厂函数"没有异常、关键注册代码存在——真正的 React 渲染
// 需要浏览器，跑不了。用途是拦住"改 client.js 时手滑写坏语法/漏定义"这类问题。
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import { fileURLToPath } from 'node:url'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const code = fs.readFileSync(path.join(repoRoot, 'client.js'), 'utf8')

const out = (s) => process.stdout.write(s + '\n')
const results = []
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want)
  results.push(ok)
  out(`${ok ? 'PASS' : 'FAIL'}  ${name} → ${JSON.stringify(got)}${ok ? '' : `（期望 ${JSON.stringify(want)}）`}`)
}

// 极简 React 桩：覆盖模块顶层会碰到的成员
const React = {
  createElement: () => null,
  Fragment: 'fragment',
  memo: (fn) => fn,
  useState: (v) => [typeof v === 'function' ? v() : v, () => {}],
  useEffect: () => {},
  useLayoutEffect: () => {},
  useRef: (v) => ({ current: v }),
  useMemo: (fn) => fn(),
  useCallback: (fn) => fn,
  useSyncExternalStore: (_sub, get) => get(),
}

const classListStub = { add: () => {}, remove: () => {}, contains: () => false, toggle: () => {} }
const makeElement = () => ({
  style: {},
  dataset: {},
  classList: classListStub,
  setAttribute: () => {},
  removeAttribute: () => {},
  appendChild: () => {},
  append: () => {},
  insertBefore: () => {},
  remove: () => {},
  addEventListener: () => {},
  removeEventListener: () => {},
  querySelector: () => null,
  querySelectorAll: () => [],
  getBoundingClientRect: () => ({ left: 0, top: 0, width: 0, height: 0, bottom: 0, right: 0 }),
})

let captured = null
const windowStub = {
  __ModuleLoader__: { load(config) { captured = config } },
  setTimeout: () => 0,
  clearTimeout: () => {},
  setInterval: () => 0,
  clearInterval: () => {},
  requestAnimationFrame: () => 0,
  cancelAnimationFrame: () => {},
  addEventListener: () => {},
  removeEventListener: () => {},
  innerWidth: 1280,
  innerHeight: 800,
}
const documentStub = {
  head: { appendChild: () => {} },
  body: makeElement(),
  documentElement: makeElement(),
  querySelector: () => null,
  querySelectorAll: () => [],
  createElement: makeElement,
  addEventListener: () => {},
  removeEventListener: () => {},
  styleSheets: [],
  activeElement: null,
}

const sandbox = {
  window: windowStub,
  document: documentStub,
  React,
  require: (name) => {
    if (name === 'react') return React
    throw new Error(`unexpected require: ${name}`)
  },
  console: { log: () => {}, warn: () => {}, error: () => {}, info: () => {} },
  fetch: async () => ({ ok: true, json: async () => ({ ok: true }) }),
  setTimeout: () => 0,
  clearTimeout: () => {},
  setInterval: () => 0,
  clearInterval: () => {},
  performance: { now: () => 0 },
  URL,
  AbortController,
  localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
}
sandbox.globalThis = sandbox
vm.createContext(sandbox)

let topLevelError = null
try {
  vm.runInContext(code, sandbox, { filename: 'client.js' })
} catch (e) {
  topLevelError = e
}
check('模块顶层无异常', topLevelError === null, true)
check('调用了 ModuleLoader.load', captured !== null, true)
check('插件 id', captured?.id, 'dsh-session-manager')

let plugin = null
let factoryError = null
try {
  plugin = captured.factory(sandbox.require)
} catch (e) {
  factoryError = e
}
check('工厂函数无异常', factoryError === null, true)
check('返回 apply', typeof plugin?.apply, 'function')
check('inject 含 slots', Array.isArray(plugin?.inject) && plugin.inject.includes('slots'), true)

// 关键结构抽查（防止重构时误删）
check('批量删除图标常驻', code.includes('SE_BATCH_SVG') && code.includes('SE_CHECK_MARK_SVG'), true)
check('批量状态是模块级单例', code.includes('const seBatch = { active: false'), true)
check('标题栏批量控件已注入', code.includes('function syncBatchHeader()') && code.includes("'[class*=\"_headerActions\"]'"), true)
check('行首复选框接入增量扫描', code.includes('if (seBatch.active) syncBatchRows()'), true)
check('capture 阶段拦截行点击', code.includes("document.addEventListener('click', onBatchClickCapture, true)"), true)
check('未使用原生 confirm/alert', /window\.(confirm|alert|prompt)\(/.test(code), false)

out(`\n${results.filter(Boolean).length}/${results.length} 通过`)
if (results.some((r) => !r)) process.exitCode = 1
