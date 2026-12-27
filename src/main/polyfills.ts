/**
 * Node 16 兼容补丁（Windows 7 专用包使用 Electron 22 = Node 16.17）。
 *
 * 标准包跑在 Electron 26（Node 18）上，一些依赖会直接使用 Node 18 才有的
 * 全局对象（如 TransformStream）。这些全局对象在 Node 16 里需要通过模块引入。
 *
 * 注意：本文件必须是 main.ts 的**第一个** import —— ES import 会按声明顺序
 * 求值，只有这样才能保证在其它模块的顶层代码执行前完成补丁。
 */

type AnyGlobal = typeof globalThis & Record<string, unknown>

function defineIfMissing(name: string, value: unknown): void {
  const g = globalThis as AnyGlobal
  if (typeof g[name] === 'undefined' && value !== undefined) {
    Object.defineProperty(g, name, {
      value,
      writable: true,
      configurable: true,
      enumerable: false,
    })
  }
}

// DOMException（Node 17+ 才是全局；pdf.js 等库的 core-js 垫片会直接读它）
if (typeof (globalThis as AnyGlobal).DOMException === 'undefined') {
  try {
    class DOMExceptionPolyfill extends Error {
      code = 0
      constructor(message?: string, name?: string) {
        super(message)
        this.name = name || 'Error'
      }
    }
    defineIfMissing('DOMException', DOMExceptionPolyfill)
  } catch {
    /* ignore */
  }
}

try {
  // Web Streams（Node 16 里在 node:stream/web 下，Node 18 才提升为全局）
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const webStreams = require('node:stream/web') as Record<string, unknown>
  defineIfMissing('ReadableStream', webStreams.ReadableStream)
  defineIfMissing('WritableStream', webStreams.WritableStream)
  defineIfMissing('TransformStream', webStreams.TransformStream)
  defineIfMissing('ByteLengthQueuingStrategy', webStreams.ByteLengthQueuingStrategy)
  defineIfMissing('CountQueuingStrategy', webStreams.CountQueuingStrategy)
} catch {
  /* ignore */
}

try {
  // Blob / File（Node 16 在 node:buffer 下）
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const buffer = require('node:buffer') as Record<string, unknown>
  defineIfMissing('Blob', buffer.Blob)
} catch {
  /* ignore */
}

// structuredClone（Node 17+）
if (typeof (globalThis as AnyGlobal).structuredClone === 'undefined') {
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const v8 = require('node:v8') as typeof import('node:v8')
    defineIfMissing('structuredClone', <T>(value: T): T => v8.deserialize(v8.serialize(value)))
  } catch {
    /* ignore */
  }
}

// AbortSignal.timeout（Node 17.3+）
try {
  const AS = AbortSignal as unknown as Record<string, unknown>
  if (typeof AS.timeout !== 'function') {
    AS.timeout = (ms: number): AbortSignal => {
      const controller = new AbortController()
      const timer = setTimeout(() => {
        controller.abort(new Error('The operation was aborted due to timeout'))
      }, ms)
      // 避免定时器阻塞进程退出
      if (typeof timer === 'object' && timer && typeof (timer as any).unref === 'function') {
        ;(timer as any).unref()
      }
      return controller.signal
    }
  }
} catch {
  /* ignore */
}
