import { cachified } from '@epic-web/cachified'
import type { SearchResultItem } from '@shared/types'
import { truncate } from 'lodash'
import { getExtensionSettings, getLanguage } from '@/stores/settingActions'
import { ChatboxAIAPIError } from '../../../shared/models/errors'
import type WebSearch from './base'
import { BaiduSearch } from './baidu'
import { getAgentApiKey, getDefaultSearchAgentId, getSearchAgentName, isSearchAgentId, type SearchAgentId } from './agents'
import { BingSearch } from './bing'
import { BingNewsSearch } from './bing-news'
import { DeepSeekSearch } from './deepseek'
import { KimiSearch } from './kimi'
import { TavilySearch } from './tavily'
import { YuanbaoSearch } from './yuanbao'

const MAX_CONTEXT_ITEMS = 10

// 根据配置的搜索提供方来选择搜索服务
// agentId：主界面（输入框）里为当前会话选择的引擎；缺省时用设置里的默认引擎
function getSearchProviders(agentId?: string) {
  const settings = getExtensionSettings()

  const selectedProviders: WebSearch[] = []
  const provider = isSearchAgentId(agentId) ? agentId : getDefaultSearchAgentId(settings.webSearch)
  const language = getLanguage()

  switch (provider) {
    case 'deepseek': {
      const apiKey = getAgentApiKey('deepseek', settings.webSearch)
      if (!apiKey) {
        throw new Error('DeepSeek search API Key is required')
      }
      const opts = (settings.webSearch.agents?.deepseek?.options ?? {}) as Record<string, unknown>
      selectedProviders.push(
        new DeepSeekSearch(apiKey, {
          count: Number(opts.count) || 10,
          needContent: opts.needContent === 'true' || opts.needContent === true,
        })
      )
      break
    }
    case 'kimi': {
      const apiKey = getAgentApiKey('kimi', settings.webSearch)
      if (!apiKey) {
        throw new Error('Moonshot (Kimi) API Key is required')
      }
      const opts = (settings.webSearch.agents?.kimi?.options ?? {}) as Record<string, unknown>
      selectedProviders.push(
        new KimiSearch(apiKey, {
          mode: typeof opts.mode === 'string' ? opts.mode : 'basic',
          limit: Number(opts.limit) || 5,
          timeoutSeconds: Number(opts.timeoutSeconds) || 30,
        })
      )
      break
    }
    case 'yuanbao': {
      const secretKey = getAgentApiKey('yuanbao', settings.webSearch)
      const opts = (settings.webSearch.agents?.yuanbao?.options ?? {}) as Record<string, unknown>
      const secretId = typeof opts.secretId === 'string' ? opts.secretId.trim() : ''
      if (!secretKey || !secretId) {
        throw new Error('Tencent SecretId / SecretKey is required for Yuanbao search')
      }
      selectedProviders.push(
        new YuanbaoSearch(secretId, secretKey, {
          cnt: 10,
          versionId: typeof opts.versionId === 'string' ? opts.versionId : undefined,
          sourceScope: typeof opts.sourceScope === 'string' ? opts.sourceScope : undefined,
          needContent: opts.needContent === 'true' || opts.needContent === true,
        })
      )
      break
    }
    case 'bing':
      selectedProviders.push(new BingSearch())
      if (language !== 'zh-Hans') {
        selectedProviders.push(new BingNewsSearch()) // 国内无法使用
      }
      break
    case 'baidu':
      selectedProviders.push(new BaiduSearch())
      break
    case 'tavily':
      if (!settings.webSearch.tavilyApiKey) {
        throw ChatboxAIAPIError.fromCodeName('tavily_api_key_required', 'tavily_api_key_required')
      }
      selectedProviders.push(
        new TavilySearch(
          settings.webSearch.tavilyApiKey,
          settings.webSearch.tavilySearchDepth,
          settings.webSearch.tavilyMaxResults,
          settings.webSearch.tavilyTimeRange,
          settings.webSearch.tavilyIncludeRawContent
        )
      )
      break
    default:
      throw new Error(`Unsupported search provider: ${provider}`)
  }

  return selectedProviders
}

async function _searchRelatedResults(query: string, signal?: AbortSignal, agentId?: string) {
  const providers = getSearchProviders(agentId)
  const results = await Promise.all(
    providers.map(async (provider) => {
      try {
        const result = await provider.search(query, signal)
        console.debug(`web search result for "${query}":`, result.items)
        return result
      } catch (err) {
        console.error(err)
        return { items: [] }
      }
    })
  )

  const items: SearchResultItem[] = []

  // add items in turn
  let i = 0
  let hasMore = false
  do {
    hasMore = false
    for (const result of results) {
      const item = result.items[i]
      if (item) {
        hasMore = true
        items.push(item)
      } else {
      }
    }
    i++
  } while (hasMore && items.length < MAX_CONTEXT_ITEMS)

  console.debug('web search items', items)

  return items.map((item) => ({
    title: item.title,
    snippet: truncate(item.snippet, { length: 150 }),
    link: item.link,
    rawContent: item.rawContent,
  }))
}

const cache = new Map()

export const webSearchExecutor = async (
  { query, agentId }: { query: string; agentId?: string },
  { abortSignal }: { abortSignal?: AbortSignal }
) => {
  const settings = getExtensionSettings()
  // T22: 解析出「实际执行搜索的引擎」（会话所选 → 设置默认 → 优先级兜底），并带回结果供 UI 展示
  const resolvedAgentId: SearchAgentId = isSearchAgentId(agentId)
    ? agentId
    : getDefaultSearchAgentId(settings.webSearch)
  const searchResults = await cachified({
    cache,
    key: `search-context:${resolvedAgentId}:${query}`,
    ttl: 1000 * 60 * 5,
    getFreshValue: () => _searchRelatedResults(query, abortSignal, resolvedAgentId),
  })
  return {
    query,
    searchResults,
    engineId: resolvedAgentId,
    engineName: getSearchAgentName(resolvedAgentId),
  }
}

export type { SearchResultItem }
