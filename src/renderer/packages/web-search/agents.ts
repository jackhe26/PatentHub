import { SEARCH_AGENT_PRIORITY_ORDER } from '@shared/defaults'
import type { WebSearchAgentConfig } from '@shared/types/settings'
import { ofetch } from 'ofetch'
import platform from '@/platform'

/**
 * 搜索 Agent 描述表
 *
 * - T1：Bing / Baidu（免费抓取）+ Tavily，用于设置页渲染（是否需要 Key、获取 Key 链接、测试连接）
 * - T4：接入 DeepSeek / Kimi / 腾讯元宝 三个第一梯队引擎（均需要 Key）
 * - T2 起在此基础上扩展「编排器」（mode / order / 质量门 / 成本护栏）
 * - T3/T5~T8 再接入 TinyFish / Exa / Parallel / Octen / Perplexity
 *
 * 说明：完整设计见 docs/搜索编排.md
 */

/** 已注册的 agent id（新增 agent 时在此扩展 + 加入 SEARCH_AGENTS + 在 index.ts 加执行分支） */
export type SearchAgentId = 'deepseek' | 'kimi' | 'yuanbao' | 'bing' | 'baidu' | 'tavily'

/** 额外文本字段（如腾讯云 SecretId），存到 agents[id].options[optionKey] */
export interface SearchAgentExtraField {
  optionKey: string
  label: string
  placeholder?: string
}

/** 额外下拉选项，存到 agents[id].options[optionKey] */
export interface SearchAgentOptionSelect {
  optionKey: string
  label: string
  data: { value: string; label: string }[]
  defaultValue: string
}

export interface SearchAgentDescriptor {
  id: SearchAgentId
  /** 展示用短名 */
  name: string
  /** 是否需要 API Key */
  requiresKey: boolean
  /** 说明文案（i18n key，缺 key 时 i18next 会回退显示英文 key 本身） */
  description: string
  /** 申请 Key 的链接（通过 platform.openLink 打开） */
  getKeyUrl?: string
  /** Key 输入框标签（i18n key） */
  keyLabel?: string
  /** 是否有额外的参数面板（Tavily 的 search depth 等） */
  hasOptions?: boolean
  /** 额外必填字段（例如腾讯云 SecretId）；未填则该 agent 视为「不可用」 */
  extraFields?: SearchAgentExtraField[]
  /** 额外下拉选项 */
  optionSelects?: SearchAgentOptionSelect[]
  /** 测试连接：成功 resolve，失败 throw；options 为 agents[id].options */
  testConnection?: (apiKey: string, options?: Record<string, unknown>) => Promise<void>
}

async function testTavilyConnection(apiKey: string): Promise<void> {
  await ofetch('https://api.tavily.com/search', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: {
      query: 'Chatbox',
      search_depth: 'basic',
      include_domains: [],
      exclude_domains: [],
    },
  })
}

async function testDeepSeekConnection(apiKey: string): Promise<void> {
  await ofetch('https://api.deepseek.com/v1/tools/search', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: { type: 'text', query: 'ping', count: 1 },
  })
}

async function testKimiConnection(apiKey: string): Promise<void> {
  await ofetch('https://api.moonshot.cn/v1/tools/search', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: { text_query: 'ping', limit: 1, timeout_seconds: 10 },
  })
}

async function testYuanbaoConnection(secretKey: string, options?: Record<string, unknown>): Promise<void> {
  const secretId = String(options?.secretId || '').trim()
  if (!secretId) {
    throw new Error('Tencent SecretId is required')
  }
  if (!platform.tencentYuanbaoSearch) {
    throw new Error('Yuanbao search is only supported on desktop')
  }
  const res = await platform.tencentYuanbaoSearch({ secretId, secretKey, query: 'ping', cnt: 10 })
  if (!res?.success) {
    throw new Error(res?.error || 'Yuanbao search failed')
  }
}

/** 设置页展示顺序（也是 order 的默认值）；实际展示会再按 order 优先级排序 */
export const SEARCH_AGENTS: SearchAgentDescriptor[] = [
  {
    id: 'deepseek',
    name: 'DeepSeek Search',
    requiresKey: true,
    keyLabel: 'DeepSeek API Key',
    description:
      'DeepSeek 搜索 API（POST /v1/tools/search）：文本搜索 text + 图片搜索 text_to_image（以文搜图）/ image_to_image（以图搜图，支持裁剪区域），带 rerank_score / authority 打分；每 1,000 次成功请求 5 元（200 且 results 非空才计费）。图片搜索可在输入框 🖼 图片搜索模式下直连，或由模型通过 image_search 工具调用。',
    getKeyUrl: 'https://platform.deepseek.com/api_keys',
    testConnection: testDeepSeekConnection,
    optionSelects: [
      {
        optionKey: 'count',
        label: 'Max Results',
        data: ['5', '10', '20', '30'].map((n) => ({ value: n, label: n })),
        defaultValue: '10',
      },
      {
        optionKey: 'needContent',
        label: 'Include Page Content',
        data: [
          { value: 'false', label: 'Off' },
          { value: 'true', label: 'On (slower, more tokens)' },
        ],
        defaultValue: 'false',
      },
      {
        optionKey: 'imageCount',
        label: 'Image Search Max Results',
        data: ['5', '10', '20'].map((n) => ({ value: n, label: n })),
        defaultValue: '10',
      },
      {
        optionKey: 'allowModelImageSearch',
        label: 'Allow model to call Image Search',
        data: [
          { value: 'true', label: 'On (model can call image_search)' },
          { value: 'false', label: 'Off (input box image search only)' },
        ],
        defaultValue: 'true',
      },
    ],
  },
  {
    id: 'kimi',
    name: 'Kimi (Moonshot)',
    requiresKey: true,
    keyLabel: 'Kimi (Moonshot) API Key',
    description: 'Kimi 联网搜索 REST（/v1/tools/search 或 /v1/tools/search_pro），按次计费、成功且有结果才计费。',
    getKeyUrl: 'https://platform.kimi.com/console/api-keys',
    testConnection: testKimiConnection,
    optionSelects: [
      {
        optionKey: 'mode',
        label: 'Search Mode',
        data: [
          { value: 'basic', label: 'Basic' },
          { value: 'pro', label: 'Pro (相关正文片段)' },
        ],
        defaultValue: 'basic',
      },
      {
        optionKey: 'limit',
        label: 'Max Results',
        data: ['3', '5', '10', '20'].map((n) => ({ value: n, label: n })),
        defaultValue: '5',
      },
      {
        optionKey: 'timeoutSeconds',
        label: 'Timeout (seconds)',
        data: ['10', '30', '60'].map((n) => ({ value: n, label: n })),
        defaultValue: '30',
      },
    ],
  },
  {
    id: 'yuanbao',
    name: '腾讯元宝搜索',
    requiresKey: true,
    keyLabel: 'Tencent SecretKey',
    description:
      '腾讯云「元宝搜索」wsa SearchPro（中文索引强、带权威度打分）。SecretId/SecretKey 通过主进程 TC3-HMAC-SHA256 签名调用，需先在腾讯云控制台开通「元宝搜索」。',
    getKeyUrl: 'https://console.cloud.tencent.com/cam/capi',
    testConnection: testYuanbaoConnection,
    extraFields: [{ optionKey: 'secretId', label: 'Tencent SecretId', placeholder: 'AKID...' }],
    optionSelects: [
      {
        optionKey: 'versionId',
        label: 'Version',
        data: [
          { value: 'auto', label: 'Default' },
          { value: 'general', label: 'General' },
          { value: 'flagship', label: 'Flagship' },
        ],
        defaultValue: 'auto',
      },
      {
        optionKey: 'sourceScope',
        label: 'Source Scope',
        data: [
          { value: 'auto', label: 'Default' },
          { value: 'global_acc', label: 'Global' },
          { value: 'cn_only', label: 'CN only' },
          { value: 'icp_only', label: 'ICP only' },
        ],
        defaultValue: 'auto',
      },
      {
        optionKey: 'needContent',
        label: 'Include Page Content',
        data: [
          { value: 'false', label: 'Off' },
          { value: 'true', label: 'On (slower, more tokens)' },
        ],
        defaultValue: 'false',
      },
    ],
  },
  {
    id: 'bing',
    name: 'Bing (Free)',
    requiresKey: false,
    description:
      'Bing Search is provided for free use, but it may have limitations and is subject to change by Microsoft.',
  },
  {
    id: 'baidu',
    name: 'Baidu (国内免费)',
    requiresKey: false,
    description: 'Baidu Search is free and optimized for Chinese queries. Best for users in China.',
  },
  {
    id: 'tavily',
    name: 'Tavily',
    requiresKey: true,
    keyLabel: 'Tavily API Key',
    description: '',
    getKeyUrl: 'https://app.tavily.com?utm_source=chatbox',
    hasOptions: true,
    testConnection: testTavilyConnection,
  },
]

export function getSearchAgent(id: string): SearchAgentDescriptor | undefined {
  return SEARCH_AGENTS.find((agent) => agent.id === id)
}

/** 是否是已注册的 agent id（未注册的未来 id 会被忽略，不影响解析） */
export function isSearchAgentId(id: string | undefined): id is SearchAgentId {
  return !!id && SEARCH_AGENTS.some((agent) => agent.id === id)
}

export function getSearchAgentName(id: string): string {
  return getSearchAgent(id)?.name || id
}

/** 已注册 agent 的默认顺序（按 SEARCH_AGENT_PRIORITY_ORDER 过滤出已注册的） */
export const DEFAULT_SEARCH_AGENT_ORDER: SearchAgentId[] = SEARCH_AGENT_PRIORITY_ORDER.filter(
  (id): id is SearchAgentId => SEARCH_AGENTS.some((agent) => agent.id === id)
)

/**
 * 按 order（缺省用规划优先级）排序 agent 列表；不在 order 里的排最后。
 * 顺序：DeepSeek → Kimi → 元宝 → Bing/Baidu（免费）→ TinyFish → Exa → Parallel → Octen → Perplexity → Tavily
 */
export function sortBySearchAgentOrder<T extends { id: string }>(agents: T[], order?: string[]): T[] {
  const orderList: readonly string[] = order && order.length > 0 ? order : SEARCH_AGENT_PRIORITY_ORDER
  const rank = (id: string) => {
    const index = orderList.indexOf(id)
    return index === -1 ? Number.MAX_SAFE_INTEGER : index
  }
  return [...agents].sort((a, b) => rank(a.id) - rank(b.id))
}

/** settings.extension.webSearch 的结构子集（便于复用与单测） */
export interface WebSearchConfigLike {
  provider?: string
  /** 用户显式指定的默认引擎（缺省/'auto' = 按 order 优先级自动选） */
  defaultAgentId?: string
  order?: string[]
  /** 兼容旧字段：Tavily 的 Key 顶层存储 */
  tavilyApiKey?: string
  agents?: Record<string, WebSearchAgentConfig | undefined>
}

/** 读取某个 agent 的 API Key（Tavily 兼容旧的顶层 tavilyApiKey 字段） */
export function getAgentApiKey(id: string, ws: WebSearchConfigLike): string {
  const fromAgent = ws.agents?.[id]?.apiKey?.trim()
  if (fromAgent) {
    return fromAgent
  }
  if (id === 'tavily') {
    return ws.tavilyApiKey?.trim() || ''
  }
  return ''
}

/**
 * 该 agent 是否「已启用且可用」：
 *   - enabled === true
 *   - requiresKey 的必须已填 Key
 *   - extraFields（如腾讯云 SecretId）必须全部已填
 */
export function isSearchAgentReady(agent: SearchAgentDescriptor, ws: WebSearchConfigLike): boolean {
  const config = ws.agents?.[agent.id]
  if (!config?.enabled) {
    return false
  }
  if (agent.requiresKey && !getAgentApiKey(agent.id, ws)) {
    return false
  }
  for (const field of agent.extraFields ?? []) {
    const value = config.options?.[field.optionKey]
    if (typeof value !== 'string' || !value.trim()) {
      return false
    }
  }
  return true
}

/** 已启用且可用的搜索 agent（主界面切换菜单 / 默认引擎解析都用它），按 order 排序 */
export function getUsableSearchAgents(ws: WebSearchConfigLike) {
  return sortBySearchAgentOrder(
    SEARCH_AGENTS.filter((agent) => isSearchAgentReady(agent, ws)),
    ws.order
  )
}

/** 已启用（不校验 Key）的搜索 agent —— 设置页卡片列表用 */
export function getEnabledSearchAgents(agents: Record<string, WebSearchAgentConfig | undefined> | undefined) {
  return SEARCH_AGENTS.filter((agent) => agents?.[agent.id]?.enabled)
}

/**
 * 默认搜索 agent（= 设置里的「默认搜索引擎」）：
 *   1) 用户显式指定的 defaultAgentId（设置页下拉），且该引擎仍「已启用且可用」
 *   2) 否则（Auto）按 order 优先级取第一个可用的：
 *      DeepSeek → Kimi → 元宝 → Bing/Baidu → TinyFish → Exa → Parallel → Octen → Perplexity → Tavily
 *   3) 没有可用引擎时：兜底 provider（若已注册）→ 最后兜底 bing（免费）
 */
export function getDefaultSearchAgentId(ws: WebSearchConfigLike): SearchAgentId {
  const usable = getUsableSearchAgents(ws)
  if (usable.length === 0) {
    return isSearchAgentId(ws.provider) ? ws.provider : 'bing'
  }
  const explicit = ws.defaultAgentId
  if (explicit && usable.some((agent) => agent.id === explicit)) {
    return explicit as SearchAgentId
  }
  // Auto：按优先级取第一个可用引擎
  return usable[0].id
}
