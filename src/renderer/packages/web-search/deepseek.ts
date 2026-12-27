import type { SearchResult } from '@shared/types'
import { ofetch } from 'ofetch'
import WebSearch from './base'

/**
 * DeepSeek 网页搜索 API（Search）
 *
 * - 端点：POST https://api.deepseek.com/v1/tools/search
 * - 认证：Authorization: Bearer <DeepSeek API Key>
 * - 计费：每 1,000 次成功请求 5 元（见 docs/搜索编排.md）
 * - 参数：query / count(1~50，默认 10) / need_content(是否返回正文)
 * - 返回：results[] { rerank_score, title, url, snippet, summary, content, site_name, site_icon, date, authority }
 */
export class DeepSeekSearch extends WebSearch {
  constructor(
    private apiKey: string,
    private options: { count?: number; needContent?: boolean } = {}
  ) {
    super()
  }

  async search(query: string, signal?: AbortSignal): Promise<SearchResult> {
    try {
      const count = Math.min(50, Math.max(1, Number(this.options.count) || 10))
      const res = (await ofetch('https://api.deepseek.com/v1/tools/search', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.apiKey}`,
        },
        body: {
          type: 'text',
          query,
          count,
          need_content: !!this.options.needContent,
        },
        signal,
      })) as any

      const items = (res?.results || []).map((r: any) => ({
        title: String(r?.title || ''),
        link: String(r?.url || ''),
        // summary（600~800 字，适合给模型）优先；没有则用 snippet
        snippet: String(r?.summary || r?.snippet || ''),
        rawContent: r?.content ? String(r.content) : undefined,
      }))

      return { items }
    } catch (error) {
      console.error('DeepSeek search error:', error)
      return { items: [] }
    }
  }
}
