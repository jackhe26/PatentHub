import { describe, expect, it } from 'vitest'
import { applyStreamEvent, createSnapshot, finalizeBlocks } from '../src/api/blockBuilder'

function runEvents(events: any[]) {
  let snapshot = createSnapshot()
  for (const event of events) snapshot = applyStreamEvent(snapshot, event)
  return { snapshot, blocks: finalizeBlocks(snapshot) }
}

/** 取自官方 build_a_chatbot 总览页的流式样例（有删节，补全为完整序列） */
const sampleEvents: any[] = [
  {
    type: 'message_start',
    message: {
      id: 'b161a9be',
      type: 'message',
      role: 'assistant',
      model: 'deepseek-flash',
      content: [],
      stop_reason: null,
      usage: { input_tokens: 40, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 0 },
    },
  },
  { type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '', signature: '' } },
  { type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: '我需要先搜索' } },
  { type: 'content_block_delta', index: 0, delta: { type: 'signature_delta', signature: 'sig-' } },
  { type: 'content_block_stop', index: 0 },
  {
    type: 'content_block_start',
    index: 1,
    content_block: {
      type: 'server_tool_use',
      id: 'srvtoolu_ds_00_1',
      name: 'deepseek_web_search',
      input: { action: 'search', queries: ['DeepSeek V4.1 new features'] },
      kind: 'deep_search',
    },
  },
  { type: 'content_block_stop', index: 1 },
  {
    type: 'content_block_start',
    index: 2,
    content_block: {
      type: 'web_search_tool_result',
      tool_use_id: 'srvtoolu_ds_00_1',
      content: [
        {
          type: 'web_search_result',
          title: '新闻',
          url: 'https://api-docs.deepseek.com/news/news261017/',
          snippet: '...',
          site_name: 'DeepSeek',
          site_icon: 'https://cdn.deepseek.com/site-icons/deepseek.com',
          page_age: '2026-10-16T16:00:00+00:00',
        },
      ],
      kind: 'deep_search',
    },
  },
  { type: 'content_block_stop', index: 2 },
  { type: 'content_block_start', index: 15, content_block: { type: 'text', text: '' } },
  { type: 'content_block_delta', index: 15, delta: { type: 'text_delta', text: 'Deep' } },
  { type: 'content_block_delta', index: 15, delta: { type: 'text_delta', text: 'Seek V4.1' } },
  {
    type: 'content_block_delta',
    index: 15,
    delta: {
      type: 'citations_delta',
      citation: {
        type: 'web_search_result_location',
        url: 'https://api-docs.deepseek.com/news/news261017/',
        title: '新闻',
      },
    },
  },
  { type: 'content_block_stop', index: 15 },
  {
    type: 'message_delta',
    delta: { stop_reason: 'end_turn', stop_sequence: null, title: 'DeepSeek V4.1 更新' },
    usage: {
      input_tokens: 9078,
      cache_read_input_tokens: 4096,
      output_tokens: 1686,
      server_tool_use: { web_search_requests: 1 },
    },
  },
  { type: 'message_stop' },
]

describe('blockBuilder.applyStreamEvent', () => {
  it('按 index 聚合出 thinking / server_tool_use / web_search_tool_result / text 四类块', () => {
    const { blocks } = runEvents(sampleEvents)
    expect(blocks.map((block) => block.type)).toEqual([
      'thinking',
      'server_tool_use',
      'web_search_tool_result',
      'text',
    ])

    const thinking = blocks[0]
    expect(thinking.type === 'thinking' && thinking.thinking).toBe('我需要先搜索')
    expect(thinking.type === 'thinking' && thinking.signature).toBe('sig-')

    const toolUse = blocks[1] as any
    expect(toolUse.kind).toBe('deep_search')
    expect(toolUse.input.queries).toEqual(['DeepSeek V4.1 new features'])

    const searchResult = blocks[2] as any
    expect(searchResult.content[0].site_name).toBe('DeepSeek')

    const text = blocks[3] as any
    expect(text.text).toBe('DeepSeek V4.1')
    expect(text.citations).toHaveLength(1)
    expect(text.citations[0].url).toContain('news261017')
    // citations_delta 到达时记录当时文本长度，供渲染行内上标定位
    expect(text.citations[0].offset).toBe('DeepSeek V4.1'.length)
  })

  it('收集 message_delta 的 title / stop_reason / usage 与 message_start 的 model', () => {
    const { snapshot } = runEvents(sampleEvents)
    expect(snapshot.title).toBe('DeepSeek V4.1 更新')
    expect(snapshot.stopReason).toBe('end_turn')
    expect(snapshot.model).toBe('deepseek-flash')
    expect(snapshot.messageId).toBe('b161a9be')
    expect(snapshot.usage?.cache_read_input_tokens).toBe(4096)
    expect(snapshot.usage?.server_tool_use?.web_search_requests).toBe(1)
    expect(snapshot.done).toBe(true)
  })

  it('分片 text_delta 会累积，且不修改原 snapshot（不可变更新）', () => {
    let snapshot = createSnapshot()
    snapshot = applyStreamEvent(snapshot, {
      type: 'content_block_start',
      index: 0,
      content_block: { type: 'text', text: '' },
    })
    const first = applyStreamEvent(snapshot, {
      type: 'content_block_delta',
      index: 0,
      delta: { type: 'text_delta', text: 'A' },
    })
    const second = applyStreamEvent(first, {
      type: 'content_block_delta',
      index: 0,
      delta: { type: 'text_delta', text: 'B' },
    })
    expect((first.blocks[0] as any).text).toBe('A')
    expect((second.blocks[0] as any).text).toBe('AB')
  })

  it('server_tool_use 的 input_json_delta 在 content_block_stop 时解析进 input', () => {
    const { blocks } = runEvents([
      {
        type: 'content_block_start',
        index: 0,
        content_block: { type: 'server_tool_use', id: 't1', name: 'deepseek_read_url' },
      },
      { type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: '{"url":' } },
      {
        type: 'content_block_delta',
        index: 0,
        delta: { type: 'input_json_delta', partial_json: '"https://example.com"}' },
      },
      { type: 'content_block_stop', index: 0 },
    ])
    const toolUse = blocks[0] as any
    expect(toolUse.input).toEqual({ url: 'https://example.com' })
    expect(toolUse.partialJson).toBeUndefined()
  })

  it('refusal 与 error 事件', () => {
    const { snapshot } = runEvents([
      { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
      { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: '已展示的部分回答' } },
      { type: 'message_delta', delta: { stop_reason: 'refusal' } },
      { type: 'message_stop' },
    ])
    expect(snapshot.stopReason).toBe('refusal')

    const errored = applyStreamEvent(createSnapshot(), { type: 'error', error: { message: 'rate limited' } })
    expect(errored.error).toBe('rate limited')
  })
})
