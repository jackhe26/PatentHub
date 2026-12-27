/**
 * 内容块分组（纯函数，便于单测）
 *
 * DeepSeek `deep_search` 的单条回复里，服务端工具调用是**批量**下发的：
 * 多个 `server_tool_use` 连续出现，对应的 `web_search_tool_result` / `web_fetch_tool_result`
 * 在后面集中返回，且可能乱序（例如搜索结果排在 fetch 结果之后）。
 * 另外 `deep_search` 的「打开页面」是 `deepseek_web_search` + `input.action='open_page'` + `input.url`，
 * 结果类型是 `web_fetch_tool_result` 而不是 `web_search_tool_result`。
 *
 * 因此这里按 `tool_use_id` 预建结果索引来配对（不要求相邻），并把「打开页面」归为浏览步骤；
 * 连续的浏览项合并成一条「浏览 N 个页面」。
 */
import type {
  ChatMessage,
  ContentBlock,
  SearchResultItem,
  ServerToolUseBlock,
  WebFetchToolResultBlock,
} from './types'

export interface SourceItem {
  url: string
  title?: string
  snippet?: string
  siteName?: string
  siteIcon?: string
  date?: string
}

export interface FetchPage {
  url: string
  title?: string
}

export type RenderItem =
  | { kind: 'block'; block: ContentBlock }
  | { kind: 'search'; id: string; queries: string[]; results: SearchResultItem[]; deep: boolean }
  | { kind: 'fetch'; id: string; queries: string[]; pages: FetchPage[] }

function isDeepKind(kind?: string): boolean {
  return kind === 'deep_search'
}

export function extractQueries(input: Record<string, unknown>): string[] {
  const queries = (input as any)?.queries
  if (Array.isArray(queries)) return queries.filter((q) => typeof q === 'string') as string[]
  const query = (input as any)?.query
  return typeof query === 'string' ? [query] : []
}

/**
 * 从 content 里尽量提取页面 { url, title }（web_fetch_tool_result / read_url 入参）。
 * 标题可能在 url 同一层（`{url,title}`），也可能藏在子对象里
 * （`{url, content:{title}}`，DeepSeek deep_search 的 web_fetch_result）。
 */
export function extractFetchPages(content: unknown): FetchPage[] {
  const pages: FetchPage[] = []
  const byUrl = new Map<string, FetchPage>()

  const upsert = (url: string, title?: string) => {
    const existing = byUrl.get(url)
    if (!existing) {
      const page: FetchPage = { url, title: title || undefined }
      byUrl.set(url, page)
      pages.push(page)
      return
    }
    if (!existing.title && title) existing.title = title
  }

  const visit = (node: unknown, depth: number, contextUrl?: string) => {
    if (!node || depth > 6) return
    if (Array.isArray(node)) {
      for (const item of node) visit(item, depth + 1, contextUrl)
      return
    }
    if (typeof node !== 'object') return
    const record = node as Record<string, unknown>
    let url = contextUrl
    if (typeof record.url === 'string' && /^https?:\/\//.test(record.url)) {
      url = record.url
      upsert(url, typeof record.title === 'string' ? record.title : undefined)
    }
    // 子对象里的 title（如 content.title）补到最近的 url 上
    if (url && typeof record.title === 'string' && record.title) upsert(url, record.title)
    for (const value of Object.values(record)) visit(value, depth + 1, url)
  }

  visit(content, 0)
  return pages
}

interface SearchBucket {
  results: SearchResultItem[]
  kind?: string
}

export function groupBlocksForRender(blocks: ContentBlock[]): RenderItem[] {
  const items: RenderItem[] = []

  // 1) 预建结果索引：tool_use_id → 结果（同一 id 的多个结果块合并）
  const searchByUseId = new Map<string, SearchBucket>()
  const fetchByUseId = new Map<string, WebFetchToolResultBlock[]>()
  const useIds = new Set<string>()

  for (const block of blocks) {
    if (!block) continue
    if (block.type === 'server_tool_use') {
      if (block.id) useIds.add(block.id)
    } else if (block.type === 'web_search_tool_result') {
      const bucket = searchByUseId.get(block.tool_use_id) ?? { results: [], kind: block.kind }
      if (Array.isArray(block.content)) bucket.results.push(...block.content)
      if (!bucket.kind && block.kind) bucket.kind = block.kind
      searchByUseId.set(block.tool_use_id, bucket)
    } else if (block.type === 'web_fetch_tool_result') {
      const list = fetchByUseId.get(block.tool_use_id) ?? []
      list.push(block)
      fetchByUseId.set(block.tool_use_id, list)
    }
  }

  // 2) 已被某个 server_tool_use 认领的结果块：主循环里跳过（由调用处统一产出）
  const consumedResults = new Set<ContentBlock>()
  for (const block of blocks) {
    if (!block) continue
    if (
      (block.type === 'web_search_tool_result' || block.type === 'web_fetch_tool_result') &&
      useIds.has(block.tool_use_id)
    ) {
      consumedResults.add(block)
    }
  }

  const pushFetch = (id: string, queries: string[], pages: FetchPage[]) => {
    const last = items[items.length - 1]
    if (last && last.kind === 'fetch') {
      // 连续的浏览项合并成一条「浏览 N 个页面」
      const seen = new Set(last.pages.map((page) => page.url))
      for (const page of pages) {
        if (seen.has(page.url)) continue
        seen.add(page.url)
        last.pages.push(page)
      }
      return
    }
    items.push({ kind: 'fetch', id, queries, pages })
  }

  // 3) 按 server_tool_use 的原始顺序产出步骤（此时结果已就绪，不会出现「结果后置 → 0 个网页」）
  for (const block of blocks) {
    if (!block) continue
    if (consumedResults.has(block)) continue

    if (block.type === 'server_tool_use') {
      const use = block as ServerToolUseBlock
      const input = (use.input ?? {}) as Record<string, unknown>
      const searches = searchByUseId.get(use.id)
      const fetches = fetchByUseId.get(use.id)
      const action = typeof input.action === 'string' ? input.action : undefined
      const inputUrl =
        typeof input.url === 'string' && /^https?:\/\//.test(input.url) ? (input.url as string) : undefined

      if (use.name === 'deepseek_web_search') {
        // deep_search 的「打开页面」：action=open_page + url，或该调用拿到的是 fetch 结果
        const treatAsFetch =
          Boolean(fetches && fetches.length > 0) || action === 'open_page' || (!searches && Boolean(inputUrl))
        if (treatAsFetch) {
          const contentPages = fetches ? fetches.flatMap((result) => extractFetchPages(result.content)) : []
          const pages = contentPages.length > 0 ? contentPages : inputUrl ? [{ url: inputUrl }] : []
          pushFetch(use.id, extractQueries(input), pages)
          continue
        }
        items.push({
          kind: 'search',
          id: use.id,
          queries: extractQueries(input),
          results: searches?.results ?? [],
          deep: isDeepKind(use.kind) || isDeepKind(searches?.kind),
        })
        continue
      }

      if (use.name === 'deepseek_read_url') {
        const contentPages = fetches ? fetches.flatMap((result) => extractFetchPages(result.content)) : []
        const inputPages = extractFetchPages(input)
        pushFetch(use.id, extractQueries(input), contentPages.length > 0 ? contentPages : inputPages)
        continue
      }

      items.push({ kind: 'block', block })
      continue
    }

    // 4) 兜底：找不到对应调用的结果块（例如结果块先于调用到达的历史数据）就地产出，避免静默丢失
    if (block.type === 'web_search_tool_result') {
      items.push({
        kind: 'search',
        id: block.tool_use_id,
        queries: [],
        results: Array.isArray(block.content) ? block.content : [],
        deep: isDeepKind(block.kind),
      })
      continue
    }
    if (block.type === 'web_fetch_tool_result') {
      pushFetch(block.tool_use_id, [], extractFetchPages(block.content))
      continue
    }

    items.push({ kind: 'block', block })
  }

  return items
}

/** 右侧「搜索结果」面板数据：会话内所有搜索条目 + 引用来源（按 url 去重） */
export function collectSources(messages: ChatMessage[]): SourceItem[] {
  const items: SourceItem[] = []
  const seen = new Set<string>()
  const push = (item: SourceItem) => {
    if (!item.url || seen.has(item.url)) return
    seen.add(item.url)
    items.push(item)
  }

  for (const message of messages ?? []) {
    for (const block of message.blocks ?? []) {
      if (!block) continue
      if (block.type === 'web_search_tool_result') {
        const content = Array.isArray(block.content) ? block.content : []
        for (const result of content) {
          push({
            url: result.url || '',
            title: result.title,
            snippet: result.snippet,
            siteName: result.site_name,
            siteIcon: result.site_icon,
            date: result.page_age,
          })
        }
      } else if (block.type === 'text') {
        for (const citation of block.citations ?? []) {
          push({ url: citation.url, title: citation.title, snippet: citation.cited_text })
        }
      }
    }
  }

  return items
}

