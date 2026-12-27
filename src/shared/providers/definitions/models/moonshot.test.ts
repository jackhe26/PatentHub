import { describe, expect, it } from 'vitest'
import type { Message } from '../../../types'
import Moonshot from './moonshot'

const createModel = (modelId: string, dependencies: Record<string, unknown> = {}) =>
  new Moonshot(
    {
      apiKey: 'sk-test',
      apiHost: 'https://api.moonshot.cn',
      model: { modelId },
      dalleStyle: 'vivid',
      temperature: 0.7,
      topP: 0.9,
      injectDefaultMetadata: false,
      useProxy: false,
    } as unknown as never,
    dependencies as unknown as never
  )

describe('Moonshot (Kimi) 模型（K1/K4）', () => {
  it('kimi-k3.2-flash（预留模型）：固定采样参数不显式传入', () => {
    const model = createModel('kimi-k3.2-flash')
    // biome-ignore lint/suspicious/noExplicitAny: 访问 protected 方法
    const settings = (model as any).getCallSettings({})
    expect(settings.temperature).toBeUndefined()
    expect(settings.topP).toBeUndefined()
  })

  it('kimi-k3.1-pro：保留 temperature / topP', () => {
    const model = createModel('kimi-k3.1-pro')
    // biome-ignore lint/suspicious/noExplicitAny: 访问 protected 方法
    const settings = (model as any).getCallSettings({})
    expect(settings.temperature).toBe(0.7)
    expect(settings.topP).toBe(0.9)
  })

  it('buildResponsesInput：system→instructions；user 文本/图片；assistant→output_text', async () => {
    const model = createModel('kimi-k3.1-pro', {
      storage: { getImage: async () => 'data:image/png;base64,AAA' },
    })
    const rawMessages: Message[] = [
      { id: 's1', role: 'system', contentParts: [{ type: 'text', text: 'sys prompt' }] },
      {
        id: 'u1',
        role: 'user',
        contentParts: [
          { type: 'text', text: '今天有什么新闻' },
          { type: 'image', storageKey: 'k1' },
        ],
      },
      { id: 'a1', role: 'assistant', contentParts: [{ type: 'text', text: '之前的回答' }] },
      { id: 'u2', role: 'user', contentParts: [{ type: 'text', text: '继续说' }] },
    ]

    // biome-ignore lint/suspicious/noExplicitAny: 访问 private 方法
    const result = await (model as any).buildResponsesInput(rawMessages)

    expect(result.instructions).toBe('sys prompt')
    expect(result.input).toEqual([
      {
        type: 'message',
        role: 'user',
        content: [
          { type: 'input_image', image_url: 'data:image/png;base64,AAA' },
          { type: 'input_text', text: '今天有什么新闻' },
        ],
      },
      { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: '之前的回答' }] },
      { type: 'message', role: 'user', content: [{ type: 'input_text', text: '继续说' }] },
    ])
  })

  it('buildResponsesInput：storageKey 为 data URL 的图片也能发送 input_image', async () => {
    const model = createModel('kimi-k3.1-pro', { storage: { getImage: async () => '' } })
    const rawMessages: Message[] = [
      {
        id: 'u1',
        role: 'user',
        contentParts: [
          { type: 'text', text: '看这张图' },
          { type: 'image', storageKey: 'data:image/jpeg;base64,CCCC' },
        ],
      },
    ]

    // biome-ignore lint/suspicious/noExplicitAny: 访问 private 方法
    const result = await (model as any).buildResponsesInput(rawMessages)

    expect(result.input).toEqual([
      {
        type: 'message',
        role: 'user',
        content: [
          { type: 'input_image', image_url: 'data:image/jpeg;base64,CCCC' },
          { type: 'input_text', text: '看这张图' },
        ],
      },
    ])
  })

  it('applyResponsesEvent：文本增量合并 + web_search_call（sources → searchResults）', () => {
    const model = createModel('kimi-k3.1-pro')
    // biome-ignore lint/suspicious/noExplicitAny: 访问 private 方法
    const anyModel = model as any
    const contentParts: any[] = []
    const state: any = { tools: new Map() }

    anyModel.applyResponsesEvent({ type: 'response.output_text.delta', delta: '你' }, contentParts, state)
    anyModel.applyResponsesEvent({ type: 'response.output_text.delta', delta: '好' }, contentParts, state)
    anyModel.applyResponsesEvent(
      {
        type: 'response.output_item.done',
        item: {
          type: 'web_search_call',
          id: 'ws_1',
          status: 'completed',
          action: { query: '今日新闻', sources: [{ type: 'url', url: 'https://a.com', title: 'A 新闻' }] },
        },
      },
      contentParts,
      state
    )

    expect(contentParts[0]).toMatchObject({ type: 'text', text: '你好' })
    const part = contentParts.find((p) => p.type === 'tool-call')
    expect(part).toMatchObject({
      toolName: 'web_search',
      toolCallId: 'ws_1',
      args: { query: '今日新闻' },
      state: 'result',
    })
    expect(part.result).toEqual({
      query: '今日新闻',
      searchResults: [{ title: 'A 新闻', link: 'https://a.com', snippet: '' }],
      // T22: 标注搜索来源（Kimi 服务端联网）
      engineId: 'kimi-server',
      engineName: 'Kimi 服务端联网',
    })
  })

  it('applyResponsesEvent：实测流只有 output_text.done（无 delta）时也能拿到全文', () => {
    const model = createModel('kimi-k3.1-pro')
    // biome-ignore lint/suspicious/noExplicitAny: 访问 private 方法
    const anyModel = model as any
    const contentParts: any[] = []
    const state: any = { tools: new Map() }

    anyModel.applyResponsesEvent(
      { type: 'response.output_text.done', text: '今天北京晴到多云，寒潮带来大风降温。' },
      contentParts,
      state
    )

    expect(contentParts[0]).toMatchObject({ type: 'text', text: '今天北京晴到多云，寒潮带来大风降温。' })
  })
})
