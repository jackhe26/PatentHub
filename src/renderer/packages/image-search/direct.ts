import type { ImageSearchResultItem, Message } from '@shared/types'
import { DeepSeekImageSearchError, searchDeepSeekImages, stripDataUrlPrefix } from '@/packages/web-search/deepseek-image'
import { getDeepSeekImageSearchApiKey, getImageSearchDefaultCount } from '@/packages/web-search/image-search-config'
import storage from '@/storage'

/**
 * T25: 输入框「图片搜索」模式的直连执行（不经过模型决策）
 *
 * - 用户输入文字 → text_to_image
 * - 用户粘贴/拖入图片（可带文字）→ image_to_image（取消息里第一张图片，去掉 data: 前缀）
 * - 结果 payload 结构与模型工具 image_search 的 result 一致，共用图片卡片渲染
 */
export interface DirectImageSearchPayload {
  query: string
  mode: 'text_to_image' | 'image_to_image'
  images: ImageSearchResultItem[]
  engineId: string
  engineName: string
  error?: string
}

export interface DirectImageSearchOutcome {
  /** 是否由图片搜索接管（false = 当作普通消息交给模型） */
  handled: boolean
  payload?: DirectImageSearchPayload
  /** 助手消息正文（同时进会话上下文，后续追问模型能利用） */
  summaryText: string
}

const ENGINE_ID = 'deepseek-image'
const ENGINE_NAME = 'DeepSeek 图片搜索'

/** T25: 图片结果 → 给模型/用户看的文字摘要（只放文字，图片链接留在卡片里） */
export function buildImageSearchSummary(payload: DirectImageSearchPayload): string {
  if (payload.error) {
    return `图片搜索失败：${payload.error}`
  }
  if (payload.images.length === 0) {
    return '没有找到相关图片。'
  }
  const modeLabel = payload.mode === 'image_to_image' ? '以图搜图' : '以文搜图'
  const lines = payload.images.slice(0, 10).map((img, index) => {
    const name = img.title || img.alt || '图片'
    const site = img.siteName ? `（${img.siteName}）` : ''
    const summary = img.summary ? ` — ${img.summary.slice(0, 160)}` : ''
    return `${index + 1}. ${name}${site}${summary}`
  })
  return `已用 DeepSeek 图片搜索（${modeLabel}）找到 ${payload.images.length} 张图片：\n${lines.join('\n')}`
}

/** T25: 从用户消息里解析查询文字 + 第一张图片（纯 Base64） */
async function resolveMessageQueryAndImage(userMessage: Message): Promise<{ query: string; imageBase64?: string }> {
  const contentParts = userMessage.contentParts || []
  const query = contentParts
    .filter((part): part is { type: 'text'; text: string } => part.type === 'text')
    .map((part) => part.text)
    .join('\n')
    .trim()

  const imageParts = contentParts.filter(
    (part): part is { type: 'image'; storageKey: string } => part.type === 'image' && !!part.storageKey
  )
  for (const part of imageParts) {
    const blob = await storage.getBlob(part.storageKey).catch(() => null)
    const base64 = blob ? stripDataUrlPrefix(blob) : ''
    if (base64) {
      return { query, imageBase64: base64 }
    }
  }
  return { query }
}

/** T25: 执行直连图片搜索（失败不抛错，写进 payload.error） */
export async function runDirectImageSearchForMessage(
  userMessage: Message,
  options?: { count?: number; signal?: AbortSignal }
): Promise<DirectImageSearchOutcome> {
  const { query, imageBase64 } = await resolveMessageQueryAndImage(userMessage)
  if (!query && !imageBase64) {
    return { handled: false, summaryText: '' }
  }

  const mode: DirectImageSearchPayload['mode'] = imageBase64 ? 'image_to_image' : 'text_to_image'
  const base: DirectImageSearchPayload = {
    query,
    mode,
    images: [],
    engineId: ENGINE_ID,
    engineName: ENGINE_NAME,
  }

  if (mode === 'text_to_image' && !query) {
    const payload = { ...base, error: '以文搜图需要输入描述文字' }
    return { handled: true, payload, summaryText: buildImageSearchSummary(payload) }
  }

  const apiKey = getDeepSeekImageSearchApiKey()
  if (!apiKey) {
    const payload = {
      ...base,
      error: '图片搜索需要 DeepSeek API Key：请在 设置 → 联网搜索 → DeepSeek Search（或 模型提供商 → DeepSeek）中配置',
    }
    return { handled: true, payload, summaryText: buildImageSearchSummary(payload) }
  }

  try {
    const res = await searchDeepSeekImages({
      apiKey,
      mode,
      query: query || undefined,
      imageBase64,
      count: options?.count || getImageSearchDefaultCount(),
      signal: options?.signal,
    })
    const payload: DirectImageSearchPayload = { ...base, images: res.images }
    return { handled: true, payload, summaryText: buildImageSearchSummary(payload) }
  } catch (error) {
    const message =
      error instanceof DeepSeekImageSearchError
        ? error.message
        : error instanceof Error
          ? error.message
          : String(error)
    const payload = { ...base, error: message }
    return { handled: true, payload, summaryText: buildImageSearchSummary(payload) }
  }
}
