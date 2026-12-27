#!/usr/bin/env node
/**
 * build-win7.mjs — 构建 Windows 7 专用安装包（Electron 22）
 *
 * ⏸ 已暂停（2026-12-26）：Win7 专用包不再随主分支更新。
 *    本脚本默认直接退出（只打印提示），必须显式设置 ALLOW_WIN7_BUILD=1 才执行。
 *    当前工作版本：Electron 26 → Windows 11 / macOS / Linux，见 docs/开发基线-工作版本.md
 *
 * 设计目标（方案 B：单仓库 + 双产物）：
 *   - 源码只有一份，标准包（Electron 26）完全不受影响
 *   - 构建期间临时把 electron 切到 22.3.27，构建结束后恢复 package.json / 锁文件
 *   - 产物输出到 release/build-win7，文件名带 -Win7 后缀
 *   - 不注入 PATENTHUB_UPDATE_URL：自动更新天然关闭，避免被标准包更新覆盖
 *
 * 用法：pnpm run package:win7
 */
import { execSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const WIN7_ELECTRON = '22.3.27'
const root = process.cwd()
const pkgPath = path.join(root, 'package.json')
const lockPath = path.join(root, 'pnpm-lock.yaml')

if (!fs.existsSync(pkgPath)) {
  console.error('请在项目根目录运行此脚本')
  process.exit(1)
}

// ⏸ 暂停门禁：默认不执行任何操作（2026-12-26 起 Win7 专用包暂停更新）
// Win7 包会把 electron 临时降级到 22.3.27（Node 16），且构建结束后 node_modules 里的
// electron 不会自动装回 26 —— 这是上次开发环境静默跑在 Electron 22 上的根因。
if (!process.env.ALLOW_WIN7_BUILD && !process.argv.includes('--force')) {
  console.error(`
================================================================
  ⏸  Win7 专用包已暂停（2026-12-26），本脚本未执行任何操作。

  当前工作版本：Electron 26 → Windows 11 / macOS / Linux
  Win7 包需要 Electron 22（Node 16），会降级 node_modules 里的 electron。

  如确需恢复构建：
    PowerShell :  $env:ALLOW_WIN7_BUILD="1"; pnpm run package:win7
    bash       :  ALLOW_WIN7_BUILD=1 pnpm run package:win7
  构建完成后请执行 pnpm install 把 electron 装回 26。

  详见 docs/开发基线-工作版本.md
================================================================
`)
  process.exit(0)
}

const pkgBackup = fs.readFileSync(pkgPath, 'utf8')
const lockBackup = fs.existsSync(lockPath) ? fs.readFileSync(lockPath) : null
let exitCode = 0

function run(cmd, extraEnv = {}) {
  console.log('\n=== ' + cmd + ' ===')
  execSync(cmd, {
    stdio: 'inherit',
    env: {
      ...process.env,
      ELECTRON_MIRROR: process.env.ELECTRON_MIRROR || 'https://npmmirror.com/mirrors/electron/',
      // Win7 包永不启用自动更新（否则会被标准包的更新覆盖回 Electron 26）
      PATENTHUB_UPDATE_URL: '',
      ...extraEnv,
    },
  })
}

try {
  const pkg = JSON.parse(pkgBackup)
  pkg.devDependencies = pkg.devDependencies || {}
  pkg.devDependencies.electron = WIN7_ELECTRON
  fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + '\n')
  console.log(`[win7] electron 临时切换为 ${WIN7_ELECTRON}`)

  run('pnpm install --no-frozen-lockfile')
  run('pnpm run build')
  // Electron 22 = Node 16：必须把 Web Streams 等垫片前置到 bundle 最开头，
  // 否则依赖模块会在垫片执行前就求值（见 scripts/prepend-polyfill.mjs 注释）
  run('node scripts/prepend-polyfill.mjs')
  run('npx electron-builder -c electron-builder.win7.yml --publish never --win')

  console.log('\n[win7] 构建完成，产物在 release/build-win7/')
} catch (err) {
  exitCode = 1
  console.error('\n[win7] 构建失败:', err && err.message)
} finally {
  fs.writeFileSync(pkgPath, pkgBackup)
  if (lockBackup) fs.writeFileSync(lockPath, lockBackup)
  console.log('[win7] 已恢复 package.json / pnpm-lock.yaml')
  console.log('[win7] ⚠️ node_modules 里的 electron 可能仍是 22.3.27（Win7 运行时）')
  console.log('[win7] ⚠️ 请执行 pnpm install 把 Electron 装回 26（工作版本），见 docs/开发基线-工作版本.md')
}

process.exit(exitCode)
