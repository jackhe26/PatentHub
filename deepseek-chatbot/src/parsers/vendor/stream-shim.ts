/**
 * 极简 `stream.Readable` 垫片：只满足 word-extractor 的 OLE 提取器用法
 * （`StorageStream extends Readable`，对外用 `push(chunk)` + `on('data' | 'end' | 'error')`）。
 * 目的：在浏览器里复用 `word-extractor/lib/word-ole-extractor.js` 而不引入 Node 的 stream。
 */
type Listener = (arg?: any) => void

export class Readable {
  private dataListeners: Listener[] = []
  private endListeners: Listener[] = []
  private errorListeners: Listener[] = []
  private scheduled = false
  private ended = false

  on(event: string, listener: Listener) {
    if (event === 'data') {
      this.dataListeners.push(listener)
      this.schedule()
    } else if (event === 'end') {
      this.endListeners.push(listener)
      if (this.ended) listener()
    } else if (event === 'error') {
      this.errorListeners.push(listener)
    }
    return this
  }

  once(event: string, listener: Listener) {
    const wrapper: Listener = (arg?: any) => {
      this.off(event, wrapper)
      listener(arg)
    }
    return this.on(event, wrapper)
  }

  off(event: string, listener: Listener) {
    if (event === 'data') this.dataListeners = this.dataListeners.filter((l) => l !== listener)
    else if (event === 'end') this.endListeners = this.endListeners.filter((l) => l !== listener)
    else if (event === 'error') this.errorListeners = this.errorListeners.filter((l) => l !== listener)
    return this
  }

  removeListener(event: string, listener: Listener) {
    return this.off(event, listener)
  }

  push(chunk: unknown) {
    if (this.ended) return
    if (chunk === null || chunk === undefined) {
      this.ended = true
      for (const listener of [...this.endListeners]) listener()
      return
    }
    for (const listener of [...this.dataListeners]) listener(chunk)
    this.schedule()
  }

  destroy() {
    this.ended = true
  }

  _read(): unknown {
    return undefined
  }

  private schedule() {
    if (this.scheduled || this.ended) return
    this.scheduled = true
    Promise.resolve().then(() => {
      this.scheduled = false
      if (this.ended) return
      try {
        const result = this._read()
        if (result && typeof (result as Promise<unknown>).then === 'function') {
          ;(result as Promise<unknown>).catch((error: unknown) => this.emitError(error))
        }
      } catch (error) {
        this.emitError(error)
      }
    })
  }

  private emitError(error: unknown) {
    for (const listener of [...this.errorListeners]) listener(error)
  }
}

export default { Readable }
