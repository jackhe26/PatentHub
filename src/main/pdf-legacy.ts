/**
 * Win7 专用 PDF 文本提取（pdfjs-dist 3.11.174 legacy，主线程解析）
 *
 * 为什么需要它：
 *   - pdf-parse 2.x 依赖 pdfjs-dist 5.x，官方要求 Node >= 20.16；Electron 22 = Node 16.17
 *   - pdf-parse 的 worker 通过 postMessage(structuredClone + transfer) 传数据，
 *     而 Node 16 没有全局 structuredClone → 数据流被破坏，表现为
 *     `Invalid Root reference.`（不是文件损坏）
 *   - pdfjs 3.11 的 legacy UMD 构建支持旧 Node，且可在主线程解析（无需 worker）
 *
 * 实现在 Node 16 下已实测通过（同一份 test.pdf：2 页 / 1340 字符）。
 */
import fs from 'node:fs'
import path from 'node:path'
import { getLogger } from './util'

const log = getLogger('pdf-legacy')

let pdfjsLib: any = null

/** 定位 vendor 目录：打包后在 process.resourcesPath/pdfjs3，开发时在 <repo>/resources/pdfjs3 */
function resolveVendorDir(): string | null {
  const candidates = [
    process.resourcesPath ? path.join(process.resourcesPath, 'pdfjs3') : '',
    process.resourcesPath ? path.join(process.resourcesPath, 'resources', 'pdfjs3') : '',
    path.join(__dirname, '..', '..', '..', 'resources', 'pdfjs3'),
    path.join(process.cwd(), 'resources', 'pdfjs3'),
  ].filter(Boolean)

  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, 'pdf.js'))) return dir
  }
  return null
}

/**
 * pdf.js 3.x 依赖的若干 Node 17+ 全局对象：
 *  - DOMException：core-js 垫片直接读 prototype，缺了会在 require 阶段崩
 *  - ReadableStream/WritableStream/TransformStream：处理较大 PDF（流式读取）时必用
 * 缺任何一个都会报 `xxx is not defined`。
 */
function ensureLegacyGlobals(): void {
  const g = globalThis as any
  if (typeof g.DOMException === 'undefined') {
    class DOMExceptionPolyfill extends Error {
      code = 0
      constructor(message?: string, name?: string) {
        super(message)
        this.name = name || 'Error'
      }
    }
    g.DOMException = DOMExceptionPolyfill
  }
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const web = require('node:stream/web')
    for (const key of [
      'ReadableStream',
      'WritableStream',
      'TransformStream',
      'ByteLengthQueuingStrategy',
      'CountQueuingStrategy',
    ]) {
      if (typeof g[key] === 'undefined' && web[key] !== undefined) {
        Object.defineProperty(g, key, { value: web[key], writable: true, configurable: true })
      }
    }
  } catch {
    /* ignore */
  }
}

function loadPdfjs(): any {
  if (pdfjsLib) return pdfjsLib
  const dir = resolveVendorDir()
  if (!dir) {
    throw new Error('未找到 pdfjs3 资源目录（resources/pdfjs3/pdf.js）')
  }
  ensureLegacyGlobals()
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  pdfjsLib = require(path.join(dir, 'pdf.js'))
  // Node 环境下让 fake worker 直接加载本地 worker 文件（失败也无妨，pdf.js 会退回主线程）
  try {
    const workerPath = path.join(dir, 'pdf.worker.js')
    if (fs.existsSync(workerPath)) {
      pdfjsLib.GlobalWorkerOptions.workerSrc = workerPath
    }
  } catch {
    /* ignore */
  }
  log.info(`[pdf-legacy] pdfjs loaded: ${pdfjsLib.version} from ${dir}`)
  return pdfjsLib
}

/** 用 pdfjs 3.11 在主线程提取 PDF 文本 */
export async function parsePdfWithLegacy(filePath: string): Promise<string> {
  const pdfjs = loadPdfjs()

  const buf = fs.readFileSync(filePath)
  const data = new Uint8Array(buf.length)
  data.set(buf)

  const doc = await pdfjs.getDocument({
    data,
    isEvalSupported: false,
    useSystemFonts: false,
    disableFontFace: true,
  }).promise

  try {
    const parts: string[] = []
    for (let i = 1; i <= doc.numPages; i++) {
      const page = await doc.getPage(i)
      const content = await page.getTextContent()
      let pageText = ''
      let lastY: number | null = null
      for (const item of content.items as any[]) {
        if (typeof item.str !== 'string') continue
        const y = item.transform ? item.transform[5] : null
        if (lastY !== null && y !== null && Math.abs(y - lastY) > 1) {
          pageText += '\n'
        }
        pageText += item.str
        lastY = y
      }
      parts.push(pageText)
    }
    const text = parts.join('\n\n')
    log.info(`[pdf-legacy] parsed ${filePath}: pages=${doc.numPages} chars=${text.length}`)
    return text
  } finally {
    try {
      await doc.destroy()
    } catch {
      /* ignore */
    }
  }
}
