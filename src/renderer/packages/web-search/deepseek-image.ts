import type { ImageSearchResultItem } from '@shared/types'
import { ofetch } from 'ofetch'

/**
 * T25: DeepSeek Search API —— 图片搜索（以文搜图 / 以图搜图）
 *
 * - 端点：POST https://api.deepseek.com/v1/tools/search
 * - 认证：Authorization: Bearer <DeepSeek API Key>
 * - 计费：每 1,000 次成功请求 5 元（200 且 results 非空才计费；与文本搜索共用 QPS 100）
 * - text_to_image：query 必填
 * - image_to_image：image.url 与 image.base64 必须且只能传一个；query 可选（辅助检索文本）；
 *   可带 image.region（相对坐标 0~1，x_max>x_min / y_max>y_min）
 * - 返回 results[]：image{originurl?, image_alt, url?, thumbnail_url?} / title / url / snippet / summary /
 *   content[]（图文分段）/ site_name / site_icon / date / authority / rerank_score
 * - 图片外链（image.url / thumbnail_url）：7 天有效，免 Key 免计费，过期 410
 */
export const DEEPSEEK_SEARCH_ENDPOINT = 'https://api.deepseek.com/v1/tools/search'

export type DeepSeekImageSearchMode = 'text_to_image' | 'image_to_image'

export interface DeepSeekImageRegion {
  x_min?: number
  y_min?: number
  x_max?: number
  y_max?: number
}

export interface DeepSeekImageSearchOptions {
  apiKey: string
  mode: DeepSeekImageSearchMode
  /** text_to_image 必填；image_to_image 可选（辅助检索文本） */
  query?: string
  /** image_to_image：查询图片 URL（与 imageBase64 二选一） */
  imageUrl?: string
  /** image_to_image：查询图片纯 Base64（不带 data: 前缀；与 imageUrl 二选一） */
  imageBase64?: string
  region?: DeepSeekImageRegion
  count?: number
  needContent?: boolean
  signal?: AbortSignal
}

export interface DeepSeekImageSearchResult {
  mode: DeepSeekImageSearchMode
  query: string
  images: ImageSearchResultItem[]
}

export class DeepSeekImageSearchError extends Error {
  constructor(
    message: string,
    public status?: number,
    public code?: string
  ) {
    super(message)
    this.name = 'DeepSeekImageSearchError'
  }
}

/** 去掉 data URL 前缀（data:image/png;base64,xxx → xxx）并去除空白；API 要求纯 Base64 */
export function stripDataUrlPrefix(input: string): string {
  const trimmed = (input || '').trim()
  if (!trimmed) return ''
  if (trimmed.startsWith('data:')) {
    const idx = trimmed.indexOf('base64,')
    if (idx !== -1) {
      return trimmed.slice(idx + 'base64,'.length).replace(/\s+/g, '')
    }
  }
  return trimmed.replace(/\s+/g, '')
}

function clampCount(count?: number): number {
  const n = Number(count)
  if (!Number.isFinite(n)) return 10
  return Math.min(50, Math.max(1, Math.round(n)))
}

function normalizeRegion(region?: DeepSeekImageRegion): Record<string, number> | undefined {
  if (!region) return undefined
  const { x_min: xMin, y_min: yMin, x_max: xMax, y_max: yMax } = region
  const values = [xMin, yMin, xMax, yMax].filter((v): v is number => typeof v === 'number')
  if (values.length > 0 && values.some((v) => v < 0 || v > 1)) {
    throw new DeepSeekImageSearchError('裁剪区域 region 的坐标必须在 0~1 之间')
  }
  if (typeof xMin === 'number' && typeof xMax === 'number' && xMax <= xMin) {
    throw new DeepSeekImageSearchError('裁剪区域 region 需要 x_max > x_min')
  }
  if (typeof yMin === 'number' && typeof yMax === 'number' && yMax <= yMin) {
    throw new DeepSeekImageSearchError('裁剪区域 region 需要 y_max > y_min')
  }
  const out: Record<string, number> = {}
  if (typeof xMin === 'number') out.x_min = xMin
  if (typeof yMin === 'number') out.y_min = yMin
  if (typeof xMax === 'number') out.x_max = xMax
  if (typeof yMax === 'number') out.y_max = yMax
  return Object.keys(out).length > 0 ? out : undefined
}

/** T25: 构造 Search API 图片搜索请求体（纯函数，便于单测） */
export function buildDeepSeekImageSearchBody(options: DeepSeekImageSearchOptions): Record<string, unknown> {
  const count = clampCount(options.count)
  const needContent = !!options.needContent
  const query = (options.query || '').trim()

  if (options.mode === 'text_to_image') {
    if (!query) {
      throw new DeepSeekImageSearchError('以文搜图需要提供搜索词 query')
    }
    return { type: 'text_to_image', query, count, need_content: needContent }
  }

  const imageUrl = (options.imageUrl || '').trim()
  const imageBase64 = stripDataUrlPrefix(options.imageBase64 || '')
  if ((imageUrl && imageBase64) || (!imageUrl && !imageBase64)) {
    throw new DeepSeekImageSearchError('以图搜图需要且只能提供 imageUrl 或 imageBase64 之一')
  }
  const image: Record<string, unknown> = imageUrl ? { url: imageUrl } : { base64: imageBase64 }
  const region = normalizeRegion(options.region)
  if (region) {
    image.region = region
  }
  const body: Record<string, unknown> = { type: 'image_to_image', image, count, need_content: needContent }
  if (query) {
    body.query = query
  }
  return body
}

/** T25: Search API 图片结果 → 统一 ImageSearchResultItem */
export function mapDeepSeekImageResults(results: unknown): ImageSearchResultItem[] {
  const items = Array.isArray(results) ? results : []
  return items.map((raw: any) => ({
    title: String(raw?.title || raw?.image?.image_alt || ''),
    pageUrl: String(raw?.url || ''),
    imageUrl: raw?.image?.url ?? null,
    thumbnailUrl: raw?.image?.thumbnail_url ?? null,
    originUrl: raw?.image?.originurl ? String(raw.image.originurl) : undefined,
    alt: String(raw?.image?.image_alt || ''),
    summary: String(raw?.summary || raw?.snippet || ''),
    siteName: raw?.site_name ?? null,
    siteIcon: raw?.site_icon ?? null,
    date: raw?.date ?? raw?.page_age ?? null,
    score: typeof raw?.rerank_score === 'number' ? raw.rerank_score : undefined,
  }))
}

function describeHttpError(status: number, message: string): string {
  if (status === 400 && /content exists risk/i.test(message)) {
    return '查询内容未通过 DeepSeek 内容审核（Content Exists Risk）'
  }
  switch (status) {
    case 400:
      return `图片搜索请求不合法：${message}`
    case 401:
      return 'DeepSeek API Key 无效或缺失'
    case 402:
      return 'DeepSeek 账号余额不足，请充值后重试'
    case 408:
      return 'DeepSeek 图片搜索读取请求体超时，请重试'
    case 413:
      return 'DeepSeek 图片搜索请求体过大（查询图片需 ≤32MiB）'
    case 429:
      return 'DeepSeek 图片搜索 QPS 超限（100/s），请稍后重试'
    case 503:
      return 'DeepSeek 图片预处理服务繁忙，请稍后重试'
    case 504:
      return 'DeepSeek 图片搜索下游超时，请重试'
    default:
      return `DeepSeek 图片搜索失败（HTTP ${status}）：${message}`
  }
}

/** T25: 调 DeepSeek Search API 图片搜索（失败抛 DeepSeekImageSearchError，message 可直接给用户看） */
export async function searchDeepSeekImages(options: DeepSeekImageSearchOptions): Promise<DeepSeekImageSearchResult> {
  const body = buildDeepSeekImageSearchBody(options)
  try {
    const res = (await ofetch(DEEPSEEK_SEARCH_ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${options.apiKey}`,
      },
      body,
      signal: options.signal,
    })) as any

    return {
      mode: options.mode,
      query: (options.query || '').trim(),
      images: mapDeepSeekImageResults(res?.results),
    }
  } catch (error: any) {
    if (error instanceof DeepSeekImageSearchError) {
      throw error
    }
    const status: number | undefined = error?.response?.status ?? error?.status
    const data = error?.response?._data ?? error?.data
    const message = String(data?.error?.message || data?.message || error?.message || 'unknown error')
    if (status) {
      throw new DeepSeekImageSearchError(describeHttpError(status, message), status, data?.error?.code)
    }
    throw new DeepSeekImageSearchError(`DeepSeek 图片搜索失败：${message}`)
  }
}

