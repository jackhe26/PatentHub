/**
 * DeepSeek Messages（Anthropic 兼容）流式客户端
 *
 * - 正常：SSE 帧（event: content_block_delta / message_delta ...），没有 [DONE]，以 message_stop 结束
 * - 兜底：如果服务端/代理直接返回 application/json（非流式 message 对象），这里也转成同一套事件序列
 */
import type { ApiRequestSpec } from './requestBuilder'
import { SseParser, type SseFrame } from './sse'

export class DeepSeekApiError extends Error {
  status?: number

  constructor(message: string, status?: number) {
    super(message)
    this.name = 'DeepSeekApiError'
    this.status = status
  }
}

function* framesToEvents(frames: SseFrame[]): Generator<any> {
  for (const frame of frames) {
    const data = frame.data.trim()
    if (!data) continue
    let payload: any
    try {
      payload = JSON.parse(data)
    } catch {
      continue
    }
    if (payload && typeof payload === 'object' && typeof payload.type !== 'string') {
      payload.type = frame.event
    }
    yield payload
  }
}

export async function* streamMessages(spec: ApiRequestSpec, signal?: AbortSignal): AsyncGenerator<any> {
  let response: Response
  try {
    response = await fetch(spec.url, {
      method: 'POST',
      headers: spec.headers,
      body: JSON.stringify(spec.body),
      signal,
    })
  } catch (error) {
    if ((error as Error)?.name === 'AbortError') throw error
    throw new DeepSeekApiError(`无法连接 DeepSeek API：${(error as Error)?.message || '网络错误'}`)
  }

  if (!response.ok) {
    let detail = ''
    try {
      detail = await response.text()
    } catch {
      // ignore
    }
    throw new DeepSeekApiError(
      `请求失败（HTTP ${response.status}）${detail ? `: ${detail.slice(0, 500)}` : ''}`,
      response.status
    )
  }

  // 非流式兜底（某些代理/网关直接返回 JSON）
  const contentType = response.headers.get('content-type') || ''
  if (!response.body || contentType.includes('application/json')) {
    const payload: any = await response.json()
    const message = payload?.type === 'message' ? payload : payload?.message ?? payload
    if (message && Array.isArray(message.content)) {
      yield { type: 'message_start', message }
      for (let index = 0; index < message.content.length; index++) {
        yield { type: 'content_block_start', index, content_block: message.content[index] }
        yield { type: 'content_block_stop', index }
      }
      yield {
        type: 'message_delta',
        delta: { stop_reason: message.stop_reason, title: message.title },
        usage: message.usage,
      }
    }
    yield { type: 'message_stop' }
    return
  }

  const reader = response.body.getReader()
  const decoder = new TextDecoder('utf-8')
  const parser = new SseParser()

  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      const text = decoder.decode(value, { stream: true })
      yield* framesToEvents(parser.push(text))
    }
    yield* framesToEvents(parser.push(decoder.decode()))
    yield* framesToEvents(parser.flush())
  } finally {
    reader.releaseLock()
  }
}
