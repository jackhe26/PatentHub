import { BUILTIN_MODEL_CONTEXT } from './builtin-data'

// T24: v2 —— 除上下文窗口外，还缓存 models.dev 的 maxOutput / reasoning / tool_call / vision
const CACHE_KEY = 'model-context-cache-v2'
const CACHE_EXPIRY_MS = 7 * 24 * 60 * 60 * 1000
const API_URL = 'https://models.dev/api.json'
const DEFAULT_CONTEXT_WINDOW = 96_000

export type ModelsDevCapability = 'vision' | 'reasoning' | 'tool_use'

export interface ModelsDevModelMeta {
  contextWindow?: number
  maxOutput?: number
  capabilities?: ModelsDevCapability[]
}

interface CacheEntry {
  data: Record<string, ModelsDevModelMeta>
  timestamp: number
}

interface ModelsDevModelRaw {
  limit?: {
    context?: number
    output?: number
  }
  reasoning?: boolean
  tool_call?: boolean
  modalities?: {
    input?: string[]
    output?: string[]
  }
}

interface ModelsDevResponse {
  [providerId: string]: {
    models?: {
      [modelId: string]: ModelsDevModelRaw
    }
  }
}

let runtimeCache: Record<string, ModelsDevModelMeta> | null = null
let fetchPromise: Promise<Record<string, ModelsDevModelMeta>> | null = null

function getCache(): CacheEntry | null {
  try {
    const cached = localStorage.getItem(CACHE_KEY)
    if (!cached) return null
    return JSON.parse(cached) as CacheEntry
  } catch {
    return null
  }
}

function setCache(data: Record<string, ModelsDevModelMeta>): void {
  try {
    const entry: CacheEntry = {
      data,
      timestamp: Date.now(),
    }
    localStorage.setItem(CACHE_KEY, JSON.stringify(entry))
  } catch {
    // localStorage might be unavailable or full
  }
}

function isCacheValid(entry: CacheEntry): boolean {
  return Date.now() - entry.timestamp < CACHE_EXPIRY_MS
}

function mergeMeta(target: ModelsDevModelMeta, incoming: ModelsDevModelMeta): ModelsDevModelMeta {
  const capabilities = Array.from(new Set([...(target.capabilities ?? []), ...(incoming.capabilities ?? [])]))
  return {
    contextWindow: target.contextWindow ?? incoming.contextWindow,
    maxOutput: target.maxOutput ?? incoming.maxOutput,
    capabilities: capabilities.length > 0 ? capabilities : undefined,
  }
}

/** T24: 解析 models.dev api.json → 每个 modelId 的上下文 / 最大输出 / 能力 */
export function parseModelsDevMeta(response: ModelsDevResponse): Record<string, ModelsDevModelMeta> {
  const result: Record<string, ModelsDevModelMeta> = {}

  for (const providerId of Object.keys(response)) {
    const provider = response[providerId]
    if (!provider?.models) continue

    for (const modelId of Object.keys(provider.models)) {
      const model = provider.models[modelId]
      if (!model) continue

      const capabilities: ModelsDevCapability[] = []
      if (model.reasoning === true) capabilities.push('reasoning')
      if (model.tool_call === true) capabilities.push('tool_use')
      if (Array.isArray(model.modalities?.input) && model.modalities.input.includes('image')) {
        capabilities.push('vision')
      }

      const incoming: ModelsDevModelMeta = {}
      const contextWindow = model.limit?.context
      if (typeof contextWindow === 'number' && contextWindow > 0) {
        incoming.contextWindow = contextWindow
      }
      const maxOutput = model.limit?.output
      if (typeof maxOutput === 'number' && maxOutput > 0) {
        incoming.maxOutput = maxOutput
      }
      if (capabilities.length > 0) {
        incoming.capabilities = capabilities
      }
      if (!incoming.contextWindow && !incoming.maxOutput && !incoming.capabilities?.length) {
        continue
      }

      // 同一个 modelId 可能在多个 provider 下出现 → 合并信息（不缺字段优先）
      result[modelId] = result[modelId] ? mergeMeta(result[modelId], incoming) : incoming
    }
  }

  return result
}

async function fetchModelContextData(): Promise<Record<string, ModelsDevModelMeta>> {
  const response = await fetch(API_URL)
  if (!response.ok) {
    throw new Error(`Failed to fetch models.dev: ${response.status}`)
  }
  const data = (await response.json()) as ModelsDevResponse
  return parseModelsDevMeta(data)
}

function builtinMeta(): Record<string, ModelsDevModelMeta> {
  const result: Record<string, ModelsDevModelMeta> = {}
  for (const key of Object.keys(BUILTIN_MODEL_CONTEXT)) {
    result[key] = { contextWindow: BUILTIN_MODEL_CONTEXT[key] }
  }
  return result
}

function getModelContextData(): Promise<Record<string, ModelsDevModelMeta>> {
  if (runtimeCache) {
    return Promise.resolve(runtimeCache)
  }

  const cached = getCache()
  if (cached && isCacheValid(cached)) {
    runtimeCache = cached.data
    return Promise.resolve(cached.data)
  }

  if (fetchPromise) {
    return fetchPromise
  }

  fetchPromise = fetchModelContextData()
    .then((data) => {
      runtimeCache = data
      setCache(data)
      fetchPromise = null
      return data
    })
    .catch(() => {
      fetchPromise = null
      return builtinMeta()
    })

  return fetchPromise
}

function findExactMatch(modelId: string, data: Record<string, ModelsDevModelMeta>): ModelsDevModelMeta | null {
  const normalized = modelId.toLowerCase()
  for (const key of Object.keys(data)) {
    if (key.toLowerCase() === normalized) {
      return data[key]
    }
  }
  return null
}

function findPrefixMatch(modelId: string, data: Record<string, ModelsDevModelMeta>): ModelsDevModelMeta | null {
  const normalized = modelId.toLowerCase()

  let bestMatch: { key: string; value: ModelsDevModelMeta } | null = null
  for (const key of Object.keys(data)) {
    const keyLower = key.toLowerCase()
    if (normalized.startsWith(keyLower) || keyLower.startsWith(normalized)) {
      if (!bestMatch || key.length > bestMatch.key.length) {
        bestMatch = { key, value: data[key] }
      }
    }
  }

  return bestMatch?.value ?? null
}

function getMetaFromCache(modelId: string): ModelsDevModelMeta | null {
  const cacheData = runtimeCache ?? getCache()?.data
  if (!cacheData) return null
  return findExactMatch(modelId, cacheData) ?? findPrefixMatch(modelId, cacheData)
}

/** T24: 取 models.dev 的完整模型信息（上下文窗口 / 最大输出 / 能力） */
export async function getModelMetaFromModelsDev(modelId: string): Promise<ModelsDevModelMeta | null> {
  if (!modelId) return null
  const data = await getModelContextData()
  const matched = findExactMatch(modelId, data) ?? findPrefixMatch(modelId, data)
  if (!matched) return null
  return matched.capabilities?.length || matched.contextWindow || matched.maxOutput ? matched : null
}

/** 同步版本（只用已缓存数据，不发请求） */
export function getModelMetaFromModelsDevSync(modelId: string): ModelsDevModelMeta | null {
  if (!modelId) return null
  return getMetaFromCache(modelId)
}

export async function getModelContextWindow(modelId: string): Promise<number | null> {
  if (!modelId) return null

  const meta = (await getModelMetaFromModelsDev(modelId)) ?? getMetaFromCache(modelId)
  const metaContext = meta?.contextWindow
  if (metaContext) return metaContext

  const builtin = builtinMeta()
  const builtinExact = findExactMatch(modelId, builtin)?.contextWindow ?? null
  if (builtinExact !== null) return builtinExact

  const builtinPrefix = findPrefixMatch(modelId, builtin)?.contextWindow ?? null
  if (builtinPrefix !== null) return builtinPrefix

  return null
}

export function getModelContextWindowSync(modelId: string): number | null {
  if (!modelId) return null

  const metaContext = getMetaFromCache(modelId)?.contextWindow
  if (metaContext) return metaContext

  const builtin = builtinMeta()
  const builtinExact = findExactMatch(modelId, builtin)?.contextWindow ?? null
  if (builtinExact !== null) return builtinExact

  const builtinPrefix = findPrefixMatch(modelId, builtin)?.contextWindow ?? null
  if (builtinPrefix !== null) return builtinPrefix

  return null
}

export function getModelContextWindowWithDefault(modelId: string): number {
  return getModelContextWindowSync(modelId) ?? DEFAULT_CONTEXT_WINDOW
}

export function prefetchModelContextData(): void {
  getModelContextData().catch(() => {})
}

export { DEFAULT_CONTEXT_WINDOW, BUILTIN_MODEL_CONTEXT }
