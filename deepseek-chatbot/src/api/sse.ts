/**
 * SSE 解析（Anthropic 兼容协议：`event: xxx` + `data: {...}`，帧以空行分隔，**没有 [DONE]**）
 *
 * 注意：网络 chunk 与 SSE 帧不对齐（半帧、多帧、CRLF 都可能出现），必须自己缓冲。
 */

export interface SseFrame {
  event: string
  data: string
}

export function parseSseFrame(raw: string): SseFrame | null {
  let event = 'message'
  const dataLines: string[] = []
  for (const line of raw.split('\n')) {
    if (!line || line.startsWith(':')) continue
    const sep = line.indexOf(':')
    const field = sep === -1 ? line : line.slice(0, sep)
    const value = sep === -1 ? '' : line.slice(sep + 1).replace(/^ /, '')
    if (field === 'event') event = value
    else if (field === 'data') dataLines.push(value)
  }
  if (dataLines.length === 0) return null
  return { event, data: dataLines.join('\n') }
}

export class SseParser {
  private buffer = ''

  push(chunk: string): SseFrame[] {
    this.buffer += chunk
    return this.drain()
  }

  /** 流结束时调用：把缓冲区里最后一帧也吐出来 */
  flush(): SseFrame[] {
    this.buffer += '\n\n'
    return this.drain()
  }

  private drain(): SseFrame[] {
    // 统一换行（跨 chunk 的 \r 与 \n 会在拼接后被合并成 \r\n）
    this.buffer = this.buffer.replace(/\r\n/g, '\n')
    const frames: SseFrame[] = []
    let index = this.buffer.indexOf('\n\n')
    while (index !== -1) {
      const raw = this.buffer.slice(0, index)
      this.buffer = this.buffer.slice(index + 2)
      const frame = parseSseFrame(raw)
      if (frame) frames.push(frame)
      index = this.buffer.indexOf('\n\n')
    }
    return frames
  }
}
