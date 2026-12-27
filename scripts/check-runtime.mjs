#!/usr/bin/env node
/**
 * check-runtime.mjs — 启动前校验 Electron 运行时是否与「工作版本」一致
 *
 * 背景：
 *   - 工作版本（Windows 11 / macOS / Linux）使用 Electron 26（见 package.json devDependencies.electron）
 *   - Win7 专用包（已暂停）需要 Electron 22（Node 16）；scripts/build-win7.mjs 会临时降级 electron，
 *     且构建结束后 node_modules 里的 electron 仍然停留在 22.x
 *     → 之后 `pnpm start` 会静默跑在 Node 16 上（知识库 / Skills 报 `Request is not defined` 并降级）
 *
 * 行为：
 *   - 版本一致：静默通过
 *   - 版本不一致：打印修复指引并 exit 1
 *   - 临时跳过：设置环境变量 PATENTHUB_SKIP_RUNTIME_CHECK=1
 *
 * 用法：pnpm run check:runtime（已内置到 pnpm start 前置步骤）
 */
import fs from 'node:fs'
import path from 'node:path'

const root = process.cwd()
const skip = ['1', 'true', 'yes'].includes(String(process.env.PATENTHUB_SKIP_RUNTIME_CHECK || '').toLowerCase())

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    return null
  }
}

function majorOf(version) {
  const m = String(version || '').match(/(\d+)/)
  return m ? Number(m[1]) : NaN
}

const pkg = readJson(path.join(root, 'package.json'))
const declared = pkg?.devDependencies?.electron
const installed = readJson(path.join(root, 'node_modules', 'electron', 'package.json'))?.version

const expectedMajor = majorOf(declared)
const actualMajor = majorOf(installed)

if (Number.isNaN(actualMajor)) {
  console.error(`
[check-runtime] 未找到 node_modules/electron，依赖可能尚未安装。
  请先执行：pnpm install
`)
  process.exit(skip ? 0 : 1)
}

if (!Number.isNaN(expectedMajor) && actualMajor !== expectedMajor) {
  const isWin7Leftover = actualMajor === 22
  console.error(`
================================================================
[check-runtime] Electron 运行时与工作版本不一致，已阻止启动

  工作版本（package.json）：Electron ${expectedMajor}.x  (${declared})
  当前实际安装            ：Electron ${installed}
${isWin7Leftover ? '  → 这是 Win7 专用包（Electron 22 / Node 16）的残留，会让知识库 / Skills 功能降级\n' : ''}
  修复方法：  pnpm install
  临时跳过：  $env:PATENTHUB_SKIP_RUNTIME_CHECK="1"（PowerShell）

  说明：Win7 专用包已于 2026-12-26 暂停，详见 docs/开发基线-工作版本.md
================================================================
`)
  process.exit(skip ? 0 : 1)
}

// Node 版本提示（仅警告，不阻塞）：engines.node = ">=20.0.0 <23.0.0"
const nodeMajor = Number(process.versions.node.split('.')[0])
if (nodeMajor < 20 || nodeMajor >= 23) {
  console.warn(`[check-runtime] Node ${process.versions.node} 不在 package.json engines 要求范围（>=20 <23）内，可能影响构建。`)
}
