import { describe, expect, it } from 'vitest'
import { collectSources, extractFetchPages, groupBlocksForRender } from '../src/renderItems'
import type { ChatMessage, ContentBlock } from '../src/types'

function useBlock(
  id: string,
  input: Record<string, unknown>,
  options: { kind?: string; name?: string } = {}
): ContentBlock {
  return {
    type: 'server_tool_use',
    id,
    name: options.name ?? 'deepseek_web_search',
    kind: options.kind ?? 'deep_search',
    input,
  }
}

function searchResult(useId: string, count: number, options: { urlPrefix?: string; kind?: string } = {}): ContentBlock {
  const prefix = options.urlPrefix ?? 'https://example.com'
  return {
    type: 'web_search_tool_result',
    tool_use_id: useId,
    kind: options.kind ?? 'deep_search',
    content: Array.from({ length: count }, (_, index) => ({
      type: 'web_search_result',
      title: `Result ${useId}-${index}`,
      url: `${prefix}/${useId}/${index}`,
      snippet: 'snippet',
      site_name: 'Example',
    })),
  }
}

function fetchResult(useId: string, url: string, title: string): ContentBlock {
  return {
    type: 'web_fetch_tool_result',
    tool_use_id: useId,
    kind: 'deep_search',
    content: {
      type: 'web_fetch_result',
      url,
      content: { type: 'document', source: { type: 'text', media_type: 'text/plain', data: '' }, title },
      published_at: '2026-05-25T16:00:00+00:00',
    },
  }
}

function thinking(text = 'thinking'): ContentBlock {
  return { type: 'thinking', thinking: text }
}

function textBlock(text: string, citations: Array<{ url: string; title?: string }> = []): ContentBlock {
  return { type: 'text', text, citations: citations.map((citation) => ({ ...citation, offset: 0 })) }
}

/** 还原真实会话（「平凡发音说话人识别检索」）的块序列：批量调用 + 结果后置/乱序 + open_page */
function realDeepSearchBlocks(): ContentBlock[] {
  const blocks: ContentBlock[] = []
  blocks.push(thinking())
  blocks.push(useBlock('s1', { action: 'search', queries: ['q1', 'q2'] }))
  blocks.push(searchResult('s1', 43))
  blocks.push(thinking())
  for (let i = 1; i <= 5; i++) blocks.push(useBlock(`f${i}`, { action: 'open_page', url: `https://site.test/f${i}` }))
  for (let i = 1; i <= 5; i++) blocks.push(fetchResult(`f${i}`, `https://site.test/f${i}`, `Page f${i}`))
  blocks.push(thinking())
  blocks.push(useBlock('s2', { action: 'search', queries: ['q3'] }))
  blocks.push(useBlock('f6', { action: 'open_page', url: 'https://site.test/f6' }))
  blocks.push(useBlock('f7', { action: 'open_page', url: 'https://site.test/f7' }))
  blocks.push(fetchResult('f6', 'https://site.test/f6', 'Page f6'))
  blocks.push(fetchResult('f7', 'https://site.test/f7', 'Page f7'))
  // 真实数据里 33 条搜索结果排在 2 个 fetch 结果之后（与调用块不相邻）
  blocks.push(searchResult('s2', 33))
  blocks.push(thinking())
  blocks.push(textBlock('final answer', [{ url: 'https://example.com/s1/0', title: 'Result s1-0' }]))
  return blocks
}

describe('groupBlocksForRender（deep_search 批量/乱序）', () => {
  it('按 tool_use_id 配对：43 + 33 两条搜索结果都正确显示，open_page 归为浏览步骤', () => {
    const items = groupBlocksForRender(realDeepSearchBlocks())
    const searches = items.filter((item) => item.kind === 'search')
    const fetches = items.filter((item) => item.kind === 'fetch')

    expect(searches.map((item) => item.results.length)).toEqual([43, 33])
    expect(searches[0]).toMatchObject({ id: 's1', queries: ['q1', 'q2'], deep: true })
    expect(searches[1]).toMatchObject({ id: 's2', queries: ['q3'], deep: true })

    expect(fetches.map((item) => item.pages.length)).toEqual([5, 2])
    expect(fetches[0].pages.map((page) => page.url)).toEqual([
      'https://site.test/f1',
      'https://site.test/f2',
      'https://site.test/f3',
      'https://site.test/f4',
      'https://site.test/f5',
    ])
    // 标题藏在 content.title 里也要能取到
    expect(fetches[0].pages[0].title).toBe('Page f1')
    expect(fetches[1].pages.map((page) => page.title)).toEqual(['Page f6', 'Page f7'])

    // 不再出现「搜索到 0 个网页」的搜索行
    expect(searches.every((item) => item.results.length > 0)).toBe(true)

    // 步骤顺序跟随 server_tool_use：思考 → 搜索43 → 思考 → 浏览5 → 思考 → 搜索33 → 浏览2 → 思考 → 正文
    expect(items.map((item) => (item.kind === 'block' ? item.block.type : item.kind))).toEqual([
      'thinking',
      'search',
      'thinking',
      'fetch',
      'thinking',
      'search',
      'fetch',
      'thinking',
      'text',
    ])
  })

  it('连续浏览项合并去重；deepseek_read_url 回归仍按 fetch 展示', () => {
    const blocks: ContentBlock[] = [
      useBlock('r1', { url: 'https://a.test/page' }, { name: 'deepseek_read_url', kind: undefined }),
      {
        type: 'web_fetch_tool_result',
        tool_use_id: 'r1',
        content: { url: 'https://a.test/page', title: 'A Page' },
      },
      useBlock('r2', { url: 'https://a.test/page' }, { name: 'deepseek_read_url', kind: undefined }),
      {
        type: 'web_fetch_tool_result',
        tool_use_id: 'r2',
        content: { url: 'https://a.test/page', title: 'A Page' },
      },
    ]
    const items = groupBlocksForRender(blocks)
    const fetches = items.filter((item) => item.kind === 'fetch')
    expect(fetches).toHaveLength(1)
    expect(fetches[0].pages).toEqual([{ url: 'https://a.test/page', title: 'A Page' }])
  })

  it('流式中（结果还没到）：open_page 用 input.url 兜底，search 显示 0 条；同 id 多个结果块合并', () => {
    const inFlight = groupBlocksForRender([
      useBlock('f1', { action: 'open_page', url: 'https://site.test/f1' }),
      useBlock('s1', { action: 'search', queries: ['q'] }),
    ])
    expect(inFlight[0]).toMatchObject({ kind: 'fetch', pages: [{ url: 'https://site.test/f1' }] })
    expect(inFlight[1]).toMatchObject({ kind: 'search', results: [] })

    const merged = groupBlocksForRender([
      useBlock('s1', { action: 'search', queries: ['q'] }),
      searchResult('s1', 2, { urlPrefix: 'https://a.test' }),
      searchResult('s1', 3, { urlPrefix: 'https://b.test' }),
    ])
    const searches = merged.filter((item) => item.kind === 'search')
    expect(searches).toHaveLength(1)
    expect(searches[0].results).toHaveLength(5)
  })

  it('孤儿结果块（没有对应调用）不再被丢弃', () => {
    const items = groupBlocksForRender([
      thinking(),
      searchResult('orphan', 2),
      fetchResult('orphan-fetch', 'https://orphan.test/page', 'Orphan Page'),
    ])
    const searches = items.filter((item) => item.kind === 'search')
    expect(searches[0]).toMatchObject({ id: 'orphan' })
    expect(searches[0].results).toHaveLength(2)
    const fetches = items.filter((item) => item.kind === 'fetch')
    expect(fetches).toHaveLength(1)
    expect(fetches[0].pages).toEqual([{ url: 'https://orphan.test/page', title: 'Orphan Page' }])
  })
})

describe('collectSources（右栏面板）', () => {
  it('汇总全部搜索结果与引用并去重：43 + 33（含 3 条重复）= 73', () => {
    const blocks = realDeepSearchBlocks()
    // 让 s2 的 3 条结果与 s1 重复（真实会话 76 条去重后 73）
    const message: ChatMessage = {
      id: 'a1',
      role: 'assistant',
      createdAt: 0,
      blocks: blocks.map((block) => {
        if (block.type !== 'web_search_tool_result' || block.tool_use_id !== 's2') return block
        const content = block.content.map((item, index) => ({
          ...item,
          url: index < 3 ? `https://example.com/s1/${index}` : item.url,
        }))
        return { ...block, content }
      }),
    }
    const sources = collectSources([message])
    expect(sources).toHaveLength(73)
    expect(new Set(sources.map((item) => item.url)).size).toBe(73)
  })
})

describe('extractFetchPages', () => {
  it('兼容 {url,title} 与嵌套 {url, content:{title}}；title 补齐到最近的 url', () => {
    expect(
      extractFetchPages({
        type: 'web_fetch_result',
        url: 'https://nested.test/a',
        content: { type: 'document', title: 'Nested Title', source: { data: '' } },
        published_at: '2026-05-25T16:00:00+00:00',
      })
    ).toEqual([{ url: 'https://nested.test/a', title: 'Nested Title' }])

    expect(extractFetchPages({ url: 'https://flat.test/b', title: 'Flat Title' })).toEqual([
      { url: 'https://flat.test/b', title: 'Flat Title' },
    ])
    expect(extractFetchPages([{ url: 'https://x.test/1' }, { url: 'https://x.test/1', title: 'Peer Title' }])).toEqual([
      { url: 'https://x.test/1', title: 'Peer Title' },
    ])
    expect(extractFetchPages(null)).toEqual([])
  })
})
