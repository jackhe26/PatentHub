import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  isKimiResponsesModel,
  shouldFallbackToChatCompletions,
  streamKimiResponse,
  type KimiResponsesEvent,
} from './kimi-responses'

function sseResponse(chunks: string[]): Response {
  const encoder = new TextEncoder()
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(encoder.encode(chunk))
      }
      controller.close()
    },
  })
  return new Response(stream, { status: 200, headers: { 'Content-Type': 'text/event-stream' } })
}

const sse = (type: string, payload: Record<string, unknown>) =>
  `event: ${type}\ndata: ${JSON.stringify({ type, ...payload })}\n\n`

describe('Kimi Responses API', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('isKimiResponsesModel：仅 k3.1-pro / k3.1-pro-highspeed / k3；k3.2-flash 不在白名单', () => {
    expect(isKimiResponsesModel('kimi-k3.1-pro')).toBe(true)
    expect(isKimiResponsesModel('kimi-k3.1-pro-highspeed')).toBe(true)
    expect(isKimiResponsesModel('kimi-k3')).toBe(true)
    expect(isKimiResponsesModel('kimi-k3.2-flash')).toBe(false)
    expect(isKimiResponsesModel('kimi-k2.6')).toBe(false)
  })

  it('shouldFallbackToChatCompletions：仅 400/404/405/422 或 unsupported 时回退', () => {
    expect(shouldFallbackToChatCompletions('Kimi Responses 请求失败: 404: not found')).toBe(true)
    expect(shouldFallbackToChatCompletions('Kimi Responses 请求失败: 400: invalid')).toBe(true)
    expect(shouldFallbackToChatCompletions('model not supported')).toBe(true)
    expect(shouldFallbackToChatCompletions('Kimi Responses 请求失败: 401: bad key')).toBe(false)
    expect(shouldFallbackToChatCompletions('')).toBe(false)
  })

  it('streamKimiResponse：解析 SSE，遇到 response.completed 结束', async () => {
    const events: KimiResponsesEvent[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        sseResponse([
          sse('response.created', { response: { id: 'resp_1' } }),
          sse('response.output_text.delta', { delta: '你好' }),
          sse('response.output_item.done', {
            item: { type: 'web_search_call', id: 'ws_1', status: 'completed', action: { query: 'q' } },
          }),
          sse('response.completed', { response: { id: 'resp_1', usage: { input_tokens: 10, output_tokens: 2 } } }),
        ])
      )
    )

    for await (const event of streamKimiResponse({
      apiKey: 'sk-test',
      baseUrl: 'https://api.moonshot.cn/v1',
      body: { model: 'kimi-k3.1-pro', input: 'hi' },
    })) {
      events.push(event)
    }

    expect(events.map((e) => e.type)).toEqual([
      'response.created',
      'response.output_text.delta',
      'response.output_item.done',
      'response.completed',
    ])
  })

  it('streamKimiResponse：非 2xx 抛错（带状态码，便于判断是否回退）', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(JSON.stringify({ error: { message: 'model does not support responses' } }), { status: 400 })
      )
    )

    await expect(async () => {
      for await (const _event of streamKimiResponse({
        apiKey: 'sk-test',
        baseUrl: 'https://api.moonshot.cn/v1',
        body: { model: 'kimi-k3.1-pro', input: 'hi' },
      })) {
        // consume
      }
    }).rejects.toThrow(/Kimi Responses 请求失败: 400/)
  })
})
