import { settingsStore } from '@/stores/settingsStore'
import { getAgentApiKey } from './agents'

/**
 * T25: 图片搜索配置读取（DeepSeek Search API）
 *
 * 设置项都在「设置 → 联网搜索 → DeepSeek Search」的 options 里：
 *  - imageCount：默认返回条数（1~50，默认 10）
 *  - allowModelImageSearch：是否允许模型自动调用 image_search 工具（'false' 关闭；默认开）
 */

function getDeepSeekAgentOptions(): Record<string, unknown> {
  const ws = settingsStore.getState().extension?.webSearch
  return (ws?.agents?.deepseek?.options as Record<string, unknown> | undefined) ?? {}
}

/** Key：搜索设置里的 DeepSeek agent Key → 兜底「模型提供商 → DeepSeek」Key */
export function getDeepSeekImageSearchApiKey(): string {
  const settings = settingsStore.getState()
  const ws = settings.extension?.webSearch
  const fromAgent = ws ? getAgentApiKey('deepseek', ws) : ''
  return fromAgent || settings.providers?.['deepseek']?.apiKey?.trim() || ''
}

/** 是否允许模型自动调用 image_search（默认允许） */
export function isModelImageSearchAllowed(): boolean {
  return getDeepSeekAgentOptions().allowModelImageSearch !== 'false'
}

/** 图片搜索默认条数（1~50，默认 10） */
export function getImageSearchDefaultCount(): number {
  const n = Number(getDeepSeekAgentOptions().imageCount)
  if (!Number.isFinite(n) || n <= 0) return 10
  return Math.min(50, Math.max(1, Math.round(n)))
}

/** 模型工具 image_search 是否可用（有 Key 且未被设置关闭） */
export function canUseImageSearchTool(): boolean {
  return !!getDeepSeekImageSearchApiKey() && isModelImageSearchAllowed()
}
