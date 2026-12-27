import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  isDeepSeekUploadSupported,
  mapDeepSeekImageResultItems,
  resolveDeepSeekFilePurpose,
  shouldRetryWithoutTools,
  streamDeepSeekMessage,
  uploadDeepSeekFile,
  type DeepSeekStreamEvent,
} from './deepseek-anthropic'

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

describe('DeepSeek Anthropic 兼容协议', () => {
  it('isDeepSeekUploadSupported：wps/et/dps 不支持（走本地兜底），pdf/xlsx/图片 支持', () => {
    expect(isDeepSeekUploadSupported('report.pdf', 'application/pdf')).toBe(true)
    expect(isDeepSeekUploadSupported('doc.docx', '')).toBe(true)
    expect(isDeepSeekUploadSupported('table.xlsx', '')).toBe(true)
    expect(isDeepSeekUploadSupported('scan.png', 'image/png')).toBe(true)
    // WPS 私有格式：平台不支持 → 直接本地解析
    expect(isDeepSeekUploadSupported('contract.wps', '')).toBe(false)
    expect(isDeepSeekUploadSupported('sheet.et', '')).toBe(false)
    expect(isDeepSeekUploadSupported('slides.dps', '')).toBe(false)
  })
  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('shouldRetryWithoutTools：仅识别 document/扩展模式的 400', () => {
    expect(shouldRetryWithoutTools('DeepSeek 请求失败: 400: document is not supported in extended mode')).toBe(true)
    expect(shouldRetryWithoutTools('DeepSeek 请求失败: 401: invalid api key')).toBe(false)
    expect(shouldRetryWithoutTools('DeepSeek 请求失败: 400: invalid parameter')).toBe(false)
    expect(shouldRetryWithoutTools('')).toBe(false)
  })

  it('resolveDeepSeekFilePurpose：按类型选 purpose', () => {
    expect(resolveDeepSeekFilePurpose('report.pdf', 'application/pdf')).toBe('rich_layout_recognition')
    expect(resolveDeepSeekFilePurpose('report.pdf', 'application/pdf', true)).toBe('text_recognition')
    expect(resolveDeepSeekFilePurpose('slide.pptx', '')).toBe('rich_layout_recognition')
    expect(resolveDeepSeekFilePurpose('notes.txt', 'text/plain')).toBe('user_data')
    expect(resolveDeepSeekFilePurpose('scan.png', 'image/png')).toBeNull()
  })

  it('uploadDeepSeekFile：purpose 在 file 之前，带 anthropic-beta 头', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ id: 'file-api-123' }), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)

    const res = await uploadDeepSeekFile({
      apiKey: 'sk-test',
      file: new Blob(['%PDF-1.4'], { type: 'application/pdf' }),
      filename: 'report.pdf',
      purpose: 'rich_layout_recognition',
    })

    expect(res.id).toBe('file-api-123')
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, any]
    expect(url).toBe('https://api.deepseek.com/anthropic/v1/files')
    expect(init.headers['anthropic-beta']).toBe('files-api-2025-04-14')
    expect(init.headers['x-api-key']).toBe('sk-test')
    const form = init.body as any
    const keys = Array.from<string>(form.keys())
    expect(keys[0]).toBe('purpose')
    expect(keys).toContain('file')
    expect(form.get('purpose')).toBe('rich_layout_recognition')
  })

  it('uploadDeepSeekFile：图片不传 purpose', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ id: 'file-api-img' }), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)

    await uploadDeepSeekFile({
      apiKey: 'sk-test',
      file: new Blob(['img'], { type: 'image/png' }),
      filename: 'a.png',
      purpose: null,
    })

    const [, init] = fetchMock.mock.calls[0] as unknown as [string, any]
    expect(Array.from<string>((init.body as any).keys())).toEqual(['file'])
  })

  it('streamDeepSeekMessage：解析 SSE 事件、跳过 ping、message_stop 结束', async () => {
    const events: DeepSeekStreamEvent[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        sseResponse([
          sse('message_start', { message: { id: 'm1', usage: { input_tokens: 10 } } }),
          sse('ping', {}),
          sse('content_block_start', { index: 0, content_block: { type: 'thinking', thinking: '' } }),
          sse('content_block_delta', { index: 0, delta: { type: 'thinking_delta', thinking: '思考中' } }),
          sse('content_block_stop', { index: 0 }),
          sse('content_block_start', { index: 1, content_block: { type: 'text', text: '' } }),
          sse('content_block_delta', { index: 1, delta: { type: 'text_delta', text: '你好' } }),
          sse('content_block_stop', { index: 1 }),
          sse('message_delta', { delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 5 } }),
          sse('message_stop', {}),
        ])
      )
    )

    for await (const event of streamDeepSeekMessage({
      apiKey: 'sk-test',
      body: { model: 'deepseek-flash', messages: [] },
    })) {
      events.push(event)
    }

    expect(events.map((e) => e.type)).toEqual([
      'message_start',
      'content_block_start',
      'content_block_delta',
      'content_block_stop',
      'content_block_start',
      'content_block_delta',
      'content_block_stop',
      'message_delta',
      'message_stop',
    ])
    const textDelta = events[5] as Extract<DeepSeekStreamEvent, { type: 'content_block_delta' }>
    expect(textDelta.delta.text).toBe('你好')
  })

  it('streamDeepSeekMessage：非 2xx 抛错并带上服务端信息', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ error: { message: 'invalid api key' } }), { status: 401 }))
    )

    await expect(async () => {
      for await (const _event of streamDeepSeekMessage({
        apiKey: 'bad',
        body: { model: 'deepseek-flash', messages: [] },
      })) {
        // consume
      }
    }).rejects.toThrow(/invalid api key/)
  })

describe('T25: mapDeepSeekImageResultItems（服务端图片搜索结果防御性解析）', () => {
  it('image 对象结构（同 Search API）→ ImageSearchResultItem', () => {
    const images = mapDeepSeekImageResultItems([
      {
        type: 'image_search_result',
        image: {
          originurl: 'https://img.example.com/a.png',
          image_alt: '示例图',
          url: 'https://example.com/img/tok',
          thumbnail_url: 'https://example.com/img/thumb',
        },
        title: '示例标题',
        url: 'https://example.com/page',
        summary: '长摘要',
        rerank_score: 1.9,
        site_name: 'Example',
        site_icon: 'https://example.com/favicon.ico',
        date: '2026-06-01T08:00:00+08:00',
      },
    ])
    expect(images).toEqual([
      {
        title: '示例标题',
        pageUrl: 'https://example.com/page',
        imageUrl: 'https://example.com/img/tok',
        thumbnailUrl: 'https://example.com/img/thumb',
        originUrl: 'https://img.example.com/a.png',
        alt: '示例图',
        summary: '长摘要',
        siteName: 'Example',
        siteIcon: 'https://example.com/favicon.ico',
        date: '2026-06-01T08:00:00+08:00',
        score: 1.9,
      },
    ])
  })

  it('扁平的 image_url / img_url 字段也兼容；纯文本结果项被跳过', () => {
    const images = mapDeepSeekImageResultItems([
      { type: 'web_search_result', title: '普通网页', url: 'https://a.com', snippet: '文本' },
      { title: '扁平图', url: 'https://b.com', img_url: 'https://img.example.com/b.jpg', img_alt: 'b图' },
    ])
    expect(images).toHaveLength(1)
    expect(images[0]).toMatchObject({
      title: '扁平图',
      pageUrl: 'https://b.com',
      imageUrl: 'https://img.example.com/b.jpg',
      originUrl: 'https://img.example.com/b.jpg',
      alt: 'b图',
    })
    expect(mapDeepSeekImageResultItems(null)).toEqual([])
  })
})

})
