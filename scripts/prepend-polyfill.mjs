#!/usr/bin/env node
/**
 * prepend-polyfill.mjs — 把 Node 16 兼容垫片**前置**到主进程 bundle 的最开头。
 *
 * 为什么不能只在源码里 `import './polyfills'`：
 *   electron-vite 会把外部依赖（node_modules）保留为 `require(...)`，
 *   rollup 会把所有 require 提到 CJS 输出的最顶部。于是依赖模块会在
 *   polyfill 语句执行之前就被求值，Windows 7 包（Electron 22 = Node 16）上
 *   仍然会报 `TransformStream is not defined`。
 *
 * 这里在构建产物开头注入一段 IIFE，保证它在任何 require 之前运行。
 * 幂等：已注入则跳过。
 */
import fs from 'node:fs'
import path from 'node:path'

const target = path.join(process.cwd(), 'release', 'app', 'dist', 'main', 'main.js')
const marker = '/* __WIN7_NODE16_POLYFILL__ */'

if (!fs.existsSync(target)) {
  console.error('[polyfill] main bundle not found: ' + target)
  process.exit(1)
}

const src = fs.readFileSync(target, 'utf8')
if (src.includes(marker)) {
  console.log('[polyfill] already injected, skip')
  process.exit(0)
}

const block = `${marker}
;(function () {
  var g = globalThis
  function def(n, v) {
    if (typeof g[n] === 'undefined' && v !== undefined) {
      try { Object.defineProperty(g, n, { value: v, writable: true, configurable: true, enumerable: false }) } catch (e) {}
    }
  }
  try {
    var w = require('node:stream/web')
    def('ReadableStream', w.ReadableStream)
    def('WritableStream', w.WritableStream)
    def('TransformStream', w.TransformStream)
    def('ByteLengthQueuingStrategy', w.ByteLengthQueuingStrategy)
    def('CountQueuingStrategy', w.CountQueuingStrategy)
  } catch (e) {}
  if (typeof g.DOMException === 'undefined') {
    // Node 17+ 才把 DOMException 提升为全局；pdf.js / 部分依赖的 core-js 垫片会直接读它
    var DE = function (message, name) {
      var e = new Error(message)
      e.name = name || 'Error'
      e.code = 0
      return e
    }
    DE.prototype = Error.prototype
    def('DOMException', DE)
  }
  try { var b = require('node:buffer'); def('Blob', b.Blob) } catch (e) {}
  if (typeof g.structuredClone === 'undefined') {
    try { var v8 = require('node:v8'); def('structuredClone', function (x) { return v8.deserialize(v8.serialize(x)) }) } catch (e) {}
  }
})()
`

fs.writeFileSync(target, block + src)
console.log('[polyfill] injected into ' + path.relative(process.cwd(), target))
