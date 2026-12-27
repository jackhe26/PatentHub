import react from '@vitejs/plugin-react'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'

const root = path.dirname(fileURLToPath(import.meta.url))

// 独立子应用：base 必须是 './'，这样 patenthub-chatbot://app/index.html（Electron 自定义协议）
// 与纯静态部署（file:// 或子路径）都能按相对路径加载资源。
export default defineConfig({
  root,
  base: './',
  plugins: [react()],
  resolve: {
    alias: {
      '@': path.resolve(root, 'src'),
      // 浏览器里复用主项目的 WPS 解析算法（word-extractor 的 OLE 提取器）：
      // - buffer → npm 的 buffer polyfill（根 node_modules 已有）
      // - stream → 模块内置极简 Readable 垫片（只满足 StorageStream 的 push/on 用法）
      buffer: path.resolve(root, '../node_modules/buffer/index.js'),
      stream: path.resolve(root, 'src/parsers/vendor/stream-shim.ts'),
    },
  },
  define: {
    global: 'globalThis',
  },
  server: {
    host: '127.0.0.1',
    port: 8090,
    strictPort: true,
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    commonjsOptions: {
      // word-extractor / xlsx 等 CJS 包位于 node_modules，交由 rollup commonjs 插件转换
      include: [/node_modules/, /word-extractor/],
      transformMixedEsModules: true,
    },
  },
})
