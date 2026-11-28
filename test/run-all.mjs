// 依次运行 test/ 下的全部用例。
//
//   node test/run-all.mjs
//
// 每个用例都会把 DSH_HOME 指向系统临时目录下的副本，**不会碰真实会话数据**。
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const files = fs
  .readdirSync(here)
  .filter((name) => name.endsWith('.test.mjs'))
  .sort()

if (files.length === 0) {
  console.log('没有找到 *.test.mjs 用例')
  process.exit(1)
}

const run = (file) =>
  new Promise((resolve) => {
    const child = spawn(process.execPath, [path.join(here, file)], { stdio: 'inherit' })
    child.on('close', (code) => resolve(code ?? 1))
    child.on('error', (error) => {
      console.error(`[${file}] 启动失败：`, error.message)
      resolve(1)
    })
  })

const failed = []
for (const file of files) {
  console.log(`\n──────── ${file} ────────`)
  const code = await run(file)
  if (code !== 0) failed.push(file)
}

console.log('\n════════ 汇总 ════════')
for (const file of files) {
  console.log(`${failed.includes(file) ? 'FAIL' : 'PASS'}  ${file}`)
}
if (failed.length > 0) {
  console.log(`\n${failed.length}/${files.length} 个用例失败`)
  process.exitCode = 1
} else {
  console.log(`\n全部 ${files.length} 个用例通过`)
}
