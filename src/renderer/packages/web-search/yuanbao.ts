import type { SearchResult } from '@shared/types'
import platform from '@/platform'
import WebSearch from './base'

/**
 * 腾讯云「元宝搜索」(wsa) —— SearchPro
 *
 * - 桌面端：走主进程 IPC（`platform.tencentYuanbaoSearch`），TC3-HMAC-SHA256 签名在主进程完成，
 *   SecretId / SecretKey 不进入渲染进程（见 src/main/tencent-yuanbao-search.ts）
 * - 计费：腾讯云计费（需先在腾讯云控制台开通「元宝搜索」；见 docs/搜索编排.md）
 * - 参数：query / cnt(10|20|30|40|50) / versionId(general|flagship) / sourceScope / freshness / needContent
 */
export class YuanbaoSearch extends WebSearch {
  constructor(
    private secretId: string,
    private secretKey: string,
    private options: {
      cnt?: number
      versionId?: string
      sourceScope?: string
      freshness?: string
      needContent?: boolean
    } = {}
  ) {
    super()
  }

  async search(query: string, _signal?: AbortSignal): Promise<SearchResult> {
    if (!platform.tencentYuanbaoSearch) {
      console.warn('Yuanbao search is only available on desktop')
      return { items: [] }
    }

    const rawCnt = Number(this.options.cnt)
    const cnt = [10, 20, 30, 40, 50].includes(rawCnt) ? rawCnt : 10
    const versionId = this.options.versionId && this.options.versionId !== 'auto' ? this.options.versionId : undefined
    const sourceScope =
      this.options.sourceScope && this.options.sourceScope !== 'auto' ? this.options.sourceScope : undefined

    try {
      const res = await platform.tencentYuanbaoSearch({
        secretId: this.secretId,
        secretKey: this.secretKey,
        query,
        cnt,
        versionId,
        sourceScope,
        freshness: this.options.freshness || undefined,
        needContent: !!this.options.needContent,
      })

      if (!res?.success) {
        console.error('Yuanbao search error:', res?.error)
        return { items: [] }
      }

      const items = (res.items || []).map((r) => ({
        title: r.title,
        link: r.url,
        snippet: r.snippet,
        rawContent: r.rawContent,
      }))

      return { items }
    } catch (error) {
      console.error('Yuanbao search error:', error)
      return { items: [] }
    }
  }
}
