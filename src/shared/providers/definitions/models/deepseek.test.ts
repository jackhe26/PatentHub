import { describe, expect, it } from 'vitest'
import type { Message } from '../../../types'
import DeepSeek from './deepseek'

const createModel = (dependencies: Record<string, unknown> = {}, model: Record<string, unknown> = {}) =>
  new DeepSeek(
    {
      apiKey: 'sk-test',
      model: { modelId: 'deepseek-flash', capabilities: ['vision', 'reasoning', 'tool_use'], ...model },
    } as unknown as never,
    dependencies as unknown as never
  )

// biome-ignore lint/suspicious/noExplicitAny: 测试里直接访问私有方法
const buildBody = async (
  model: DeepSeek,
  rawMessages: Message[],
  options: Record<string, unknown> = {}
): Promise<any> =>
  // biome-ignore lint/suspicious/noExplicitAny: 同上
  (model as any).buildAnthropicBody(rawMessages, options)

const pdfFile = {
  id: 'f1',
  name: 'PCT.pdf',
  fileType: 'application/pdf',
  storageKey: 'k1',
  providerFileId: 'file-api-123',
  tokenCalculatedAt: {},
}

describe('DeepSeek Anthropic 请求体（T10/T12）', () => {
  it('providerFileId 附件 → document 文件块；服务端工具照常声明（实测同轮可用）', async () => {
    const model = createModel()
    const rawMessages: Message[] = [
      { id: 's1', role: 'system', contentParts: [{ type: 'text', text: 'sys prompt' }] },
      {
        id: 'u1',
        role: 'user',
        contentParts: [{ type: 'text', text: '帮我翻译这份 PDF' }],
        files: [pdfFile],
      },
    ]

    const body = await buildBody(model, rawMessages, { serverSearch: true })

    expect(body.model).toBe('deepseek-flash')
    expect(body.system).toBe('sys prompt')
    const user = body.messages.find((m: { role: string }) => m.role === 'user')
    expect(user.content).toEqual([
      { type: 'document', source: { type: 'file', file_id: 'file-api-123' } },
      { type: 'text', text: '帮我翻译这份 PDF' },
    ])
    // 2026-12-26 实测：document 块 + 服务端工具同轮 200（扫描 PDF 也能 OCR 读出、搜索也开）
    expect(body.tools).toEqual([
      { type: 'deepseek_web_search', name: 'deepseek_web_search' },
      { type: 'deepseek_read_url', name: 'deepseek_read_url' },
    ])
  })

  it('没有 document 块且开启搜索 → 声明 deepseek_web_search + deepseek_read_url', async () => {
    const model = createModel()
    const body = await buildBody(
      model,
      [{ id: 'u1', role: 'user', contentParts: [{ type: 'text', text: '今天有什么新闻' }] }],
      { serverSearch: true }
    )

    expect(body.tools).toEqual([
      { type: 'deepseek_web_search', name: 'deepseek_web_search' },
      { type: 'deepseek_read_url', name: 'deepseek_read_url' },
    ])
  })

  it('assistant 历史：只回传正文 + 带签名的 read_link，不回传历史思考 / web_search', async () => {
    const model = createModel()
    const rawMessages: Message[] = [
      { id: 'u1', role: 'user', contentParts: [{ type: 'text', text: '读这个链接' }] },
      {
        id: 'a1',
        role: 'assistant',
        contentParts: [
          { type: 'reasoning', text: '历史思考（不应回传）' },
          {
            type: 'tool-call',
            state: 'result',
            toolCallId: 'srvtoolu_rl_1',
            toolName: 'parse_link',
            args: { url: 'https://example.com/post' },
            result: {
              url: 'https://example.com/post',
              title: '示例文章',
              content: '正文内容',
              publishedAt: '2026-01-02',
              signature: 'sig-abc',
            },
          },
          {
            type: 'tool-call',
            state: 'result',
            toolCallId: 'srvtoolu_s_1',
            toolName: 'web_search',
            args: { query: 'q' },
            result: { query: 'q', searchResults: [] },
          },
          { type: 'text', text: '回答正文' },
        ],
      },
      { id: 'u2', role: 'user', contentParts: [{ type: 'text', text: '继续' }] },
    ]

    const body = await buildBody(model, rawMessages)
    const assistant = body.messages.find((m: { role: string }) => m.role === 'assistant')

    expect(assistant.content).toEqual([
      {
        type: 'server_tool_use',
        id: 'srvtoolu_rl_1',
        name: 'deepseek_read_url',
        input: { action: 'read_link', url: 'https://example.com/post' },
        kind: 'read_link',
      },
      expect.objectContaining({ type: 'web_fetch_tool_result', tool_use_id: 'srvtoolu_rl_1', signature: 'sig-abc' }),
      { type: 'text', text: '回答正文' },
    ])
    // 历史思考与 web_search 结果都不回传
    expect(JSON.stringify(assistant.content)).not.toContain('历史思考')
    expect(JSON.stringify(assistant.content)).not.toContain('srvtoolu_s_1')
  })

  it('图片附件 → image 文件块', async () => {
    const model = createModel()
    const body = await buildBody(model, [
      {
        id: 'u1',
        role: 'user',
        contentParts: [{ type: 'text', text: '看图' }],
        files: [{ ...pdfFile, fileType: 'image/png', providerFileId: 'file-api-img' }],
      },
    ])

    const user = body.messages.find((m: { role: string }) => m.role === 'user')
    expect(user.content[0]).toEqual({ type: 'image', source: { type: 'file', file_id: 'file-api-img' } })
  })

  it('混合附件：document 块 + 聊天图片(base64) + 文本（如 wps 本地解析出的正文）同时存在', async () => {
    const model = createModel({ storage: { getImage: async () => 'data:image/png;base64,AAAA' } })
    const body = await buildBody(model, [
      {
        id: 'u1',
        role: 'user',
        contentParts: [
          { type: 'text', text: '对比这份 PDF、截图和 WPS 文档' },
          { type: 'image', storageKey: 'img-key-1' },
        ],
        files: [
          pdfFile,
          // wps 走本地解析 → 没有 providerFileId，其正文已注入到 text（ATTACHMENT_FILE）
        ],
      },
    ])

    const user = body.messages.find((m: { role: string }) => m.role === 'user')
    expect(user.content).toEqual([
      { type: 'document', source: { type: 'file', file_id: 'file-api-123' } },
      { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' } },
      { type: 'text', text: '对比这份 PDF、截图和 WPS 文档' },
    ])
  })
})

describe('T27: Anthropic 路径客户端工具（search_images → image_search）', () => {
  it('有 image_search 工具时声明 search_images（不能用保留名 image_search）', async () => {
    const model = createModel()
    const body = await buildBody(
      model,
      [{ id: 'u1', role: 'user', contentParts: [{ type: 'text', text: '帮我搜黄乐的图片' }] }],
      { serverSearch: true, tools: { image_search: { execute: async () => ({}) } } }
    )

    expect(body.tools[0]).toEqual({ type: 'deepseek_web_search', name: 'deepseek_web_search' })
    const clientTool = body.tools.find((tool: { name?: string }) => tool.name === 'search_images')
    expect(clientTool).toBeTruthy()
    expect(clientTool.input_schema.type).toBe('object')
    expect(clientTool.input_schema.properties.query).toBeTruthy()
    // image_search 是扩展模式保留名 → 不能出现
    expect(body.tools.some((tool: { name?: string }) => tool.name === 'image_search')).toBe(false)
  })

  it('客户端 tool_use 事件 → image_search 卡片 + 待执行列表 + 可回放块（thinking 带 signature）', () => {
    const model = createModel()
    // biome-ignore lint/suspicious/noExplicitAny: 访问私有方法
    const anyModel = model as any
    const contentParts: any[] = []
    const blockToPart = new Map<number, number>()
    const toolParts = new Map<string, any>()
    const round: any = { rawBlocks: new Map(), partialJson: new Map(), pendingClientTools: [] }

    const apply = (event: any) => anyModel.applyAnthropicEvent(event, contentParts, blockToPart, toolParts, round)

    // thinking 块（含 signature 增量）
    apply({ type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '' } })
    apply({ type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: '思考中' } })
    apply({ type: 'content_block_delta', index: 0, delta: { type: 'signature_delta', signature: 'sig-1' } })
    apply({ type: 'content_block_stop', index: 0 })

    // 客户端 tool_use（search_images）流式 input_json_delta
    apply({
      type: 'content_block_start',
      index: 1,
      content_block: { type: 'tool_use', id: 'toolu_1', name: 'search_images', input: {} },
    })
    apply({ type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: '{"query":"黄乐' } })
    apply({
      type: 'content_block_delta',
      index: 1,
      delta: { type: 'input_json_delta', partial_json: ' 图片","count":8}' },
    })
    apply({ type: 'content_block_stop', index: 1 })

    const part = contentParts.find((p) => p.type === 'tool-call')
    expect(part).toMatchObject({
      toolName: 'image_search',
      toolCallId: 'toolu_1',
      state: 'call',
      args: { query: '黄乐 图片', count: 8 },
    })
    expect(round.pendingClientTools).toHaveLength(1)
    expect(round.pendingClientTools[0]).toMatchObject({
      id: 'toolu_1',
      name: 'search_images',
      input: { query: '黄乐 图片', count: 8 },
    })

    const replay = anyModel.collectReplayBlocks(round)
    expect(replay).toEqual([
      { type: 'thinking', thinking: '思考中', signature: 'sig-1' },
      { type: 'tool_use', id: 'toolu_1', name: 'search_images', input: { query: '黄乐 图片', count: 8 } },
    ])
  })

  it('compactToolResultForModel：只回传文字摘要（不含图片 URL）', () => {
    const model = createModel()
    // biome-ignore lint/suspicious/noExplicitAny: 访问私有方法
    const compact = (model as any).compactToolResultForModel({
      query: '黄乐 图片',
      mode: 'text_to_image',
      engineId: 'deepseek-image',
      engineName: 'DeepSeek 图片搜索',
      images: [
        {
          title: '图1',
          pageUrl: 'https://example.com/1',
          imageUrl: 'https://img.example.com/xxx',
          thumbnailUrl: 'https://img.example.com/thumb',
          summary: 'S'.repeat(300),
          siteName: 'Site',
        },
      ],
    })

    expect(compact.count).toBe(1)
    expect(compact.results[0].title).toBe('图1')
    expect(compact.results[0].summary.length).toBe(180)
    expect(JSON.stringify(compact)).not.toContain('img.example.com')
  })
})

describe('聊天图片走 Anthropic 路径（@ai-sdk/deepseek 会丢弃 image part）', () => {
  const imageMessage = (storageKey = 'picture:input-box:abc'): Message => ({
    id: 'u1',
    role: 'user',
    contentParts: [
      { type: 'text', text: '搜图' },
      { type: 'image', storageKey },
    ],
  })

  const shouldUseAnthropic = (model: DeepSeek, rawMessages: Message[], serverSearch = false): boolean =>
    // biome-ignore lint/suspicious/noExplicitAny: 测试里直接访问私有方法
    (model as any).shouldUseAnthropicPath({ rawMessages, serverSearch })

  it('用户消息含图片（有 vision、未开联网、无文件）→ 走 Anthropic 路径', () => {
    expect(shouldUseAnthropic(createModel(), [imageMessage()])).toBe(true)
  })

  it('无图片且未开联网 → 保持 AI SDK 普通路径', () => {
    const raw: Message[] = [{ id: 'u1', role: 'user', contentParts: [{ type: 'text', text: '你好' }] }]
    expect(shouldUseAnthropic(createModel(), raw)).toBe(false)
  })

  it('非 deepseek-flash 模型 / 未开启 vision → 不走 Anthropic 路径', () => {
    expect(shouldUseAnthropic(createModel({}, { modelId: 'deepseek-chat' }), [imageMessage()])).toBe(false)
    expect(
      shouldUseAnthropic(createModel({}, { capabilities: ['reasoning', 'tool_use'] }), [imageMessage()])
    ).toBe(false)
  })

  it('纯图片消息（无文字）→ 只发 image 块，不产生空 text 块', async () => {
    const model = createModel({ storage: { getImage: async () => 'data:image/jpeg;base64,AAAA' } })
    const body = await buildBody(model, [
      { id: 'u1', role: 'user', contentParts: [{ type: 'image', storageKey: 'k1' }] },
    ])
    const user = body.messages.find((m: { role: string }) => m.role === 'user')
    expect(user.content).toEqual([
      { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: 'AAAA' } },
    ])
  })

  it('storageKey 为 data URL 的图片也能发送（不调用 getImage）', async () => {
    let called = 0
    const model = createModel({
      storage: {
        getImage: async () => {
          called++
          return ''
        },
      },
    })
    const body = await buildBody(model, [
      {
        id: 'u1',
        role: 'user',
        contentParts: [
          { type: 'image', storageKey: 'data:image/png;base64,BBBB' },
          { type: 'text', text: '看图' },
        ],
      },
    ])
    const user = body.messages.find((m: { role: string }) => m.role === 'user')
    expect(user.content).toEqual([
      { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'BBBB' } },
      { type: 'text', text: '看图' },
    ])
    expect(called).toBe(0)
  })

  it('图片读取失败 → 跳过图片但文字照发（并输出 warning）', async () => {
    const warn = console.warn
    const warnings: unknown[][] = []
    console.warn = (...args: unknown[]) => {
      warnings.push(args)
    }
    try {
      const model = createModel({ storage: { getImage: async () => '' } })
      const body = await buildBody(model, [
        {
          id: 'u1',
          role: 'user',
          contentParts: [
            { type: 'image', storageKey: 'missing-key' },
            { type: 'text', text: '看图' },
          ],
        },
      ])
      const user = body.messages.find((m: { role: string }) => m.role === 'user')
      expect(user.content).toBe('看图')
      expect(warnings.length).toBe(1)
      expect(String(warnings[0][0])).toContain('image-not-found')
    } finally {
      console.warn = warn
    }
  })
})
