import type { SearchResult } from '@shared/types'
import { ofetch } from 'ofetch'
import WebSearch from './base'

/**
 * Kimi / Moonshot 联网搜索 REST
 *
 * - Basic：POST https://api.moonshot.cn/v1/tools/search        （title / url / snippet，可 include_content）
 * - Pro  ：POST https://api.moonshot.cn/v1/tools/search_pro    （相关正文片段 chunks，支持 sites / time_window）
 * - 认证：Authorization: Bearer <MOONSHOT_API_KEY>
 * - 计费：按次，成功且有结果才计费（单价见控制台；见 docs/搜索编排.md）
 * - 参数：text_query / limit(1~20，默认 5) / timeout_seconds(1~60)
 */
export class KimiSearch extends WebSearch {
  constructor(
    private apiKey: string,
    private options: {
      mode?: string
      limit?: number
      timeoutSeconds?: number
      sites?: string[]
    } = {}
  ) {
    super()
  }

  async search(query: string, signal?: AbortSignal): Promise<SearchResult> {
    const usePro = this.options.mode === 'pro'
    const url = usePro ? 'https://api.moonshot.cn/v1/tools/search_pro' : 'https://api.moonshot.cn/v1/tools/search'
    const limit = Math.min(20, Math.max(1, Number(this.options.limit) || 5))
    const timeoutSeconds = Math.min(60, Math.max(1, Number(this.options.timeoutSeconds) || 30))

    const body: Record<string, unknown> = {
      text_query: query,
      limit,
      timeout_seconds: timeoutSeconds,
    }
    if (usePro && Array.isArray(this.options.sites) && this.options.sites.length > 0) {
      body.sites = this.options.sites.slice(0, 5)
    }

    try {
      const res = (await ofetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.apiKey}`,
        },
        body,
        signal,
      })) as any

      const items = (res?.search_results || []).map((r: any) => {
        const chunkText = Array.isArray(r?.chunks)
          ? r.chunks
              .map((c: any) => (c && typeof c.text === 'string' ? c.text : ''))
              .filter(Boolean)
              .join('\n')
          : ''
        return {
          title: String(r?.title || ''),
          link: String(r?.url || ''),
          snippet: String(chunkText || r?.snippet || r?.content || r?.summary || ''),
        }
      })

      return { items }
    } catch (error) {
      console.error('Kimi search error:', error)
      return { items: [] }
    }
  }
}

/**
 * T21: Kimi 网页抓取 —— POST /v1/tools/fetch（URL → Markdown）
 * 计费：成功且抓到正文才计一次（与搜索同价）
 * 响应字段兼容：{ title, markdown } / { title, content } / { data: { markdown } }
 */
export async function fetchWithKimi(params: {
  apiKey: string
  url: string
  signal?: AbortSignal
}): Promise<{ url: string; title: string; content: string }> {
  const res = (await ofetch('https://api.moonshot.cn/v1/tools/fetch', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${params.apiKey}`,
    },
    body: { url: params.url },
    signal: params.signal,
  })) as any

  const content = String(res?.markdown || res?.content || res?.data?.markdown || '')
  const title = String(res?.title || res?.data?.title || '')
  return { url: params.url, title, content }
}
