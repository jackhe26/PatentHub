/**
 * 内容里的图片 part 解析（自建协议路径共用：DeepSeek Anthropic / Kimi Responses / OCR 预处理）
 *
 * 支持两种来源：
 * - `storageKey` 本身就是 data URL（旧数据 / 某些粘贴场景）→ 直接解析（以前会被 `startsWith('data:')` 跳过导致丢图）
 * - `storageKey` 是 blob key → 通过 dependencies.storage.getImage 读取 data URL
 *
 * 读取失败时返回明确的 reason（调用方统一 console.warn），不再静默吞掉。
 */
export interface ResolvedImageData {
  /** 规范化后的 data URL（`data:image/<type>;base64,<data>`） */
  dataUrl: string
  mediaType: string
  /** 纯 base64（不含 data: 前缀） */
  data: string
}

export type ResolveImageResult = { ok: true; image: ResolvedImageData } | { ok: false; reason: string }

const DATA_URL_HEADER_RE = /^data:(image\/[^;,]+)(;base64)?,/i

/** 解析 base64 形式的图片 data URL；格式不合法 / 非 base64 返回 null */
export function parseImageDataUrl(value: string): ResolvedImageData | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  const match = DATA_URL_HEADER_RE.exec(trimmed)
  if (!match) return null
  if (!match[2]) return null // 只支持 base64 data URL（普通文本不会出现在图片 part 里）
  const mediaType = match[1].toLowerCase()
  const data = trimmed.slice(match[0].length)
  if (!data) return null
  return { dataUrl: `data:${mediaType};base64,${data}`, mediaType, data }
}

export async function resolveContentImagePart(
  part: { type?: string; storageKey?: string } | null | undefined,
  getImage: (storageKey: string) => Promise<string>
): Promise<ResolveImageResult> {
  if (!part || part.type !== 'image') return { ok: false, reason: 'not-image' }
  const storageKey = typeof part.storageKey === 'string' ? part.storageKey.trim() : ''
  if (!storageKey) return { ok: false, reason: 'empty-storage-key' }

  if (storageKey.startsWith('data:')) {
    const parsed = parseImageDataUrl(storageKey)
    return parsed ? { ok: true, image: parsed } : { ok: false, reason: 'invalid-data-url' }
  }

  try {
    const raw = await getImage(storageKey)
    if (!raw) return { ok: false, reason: 'image-not-found' }
    const trimmed = raw.trim()
    if (trimmed.startsWith('data:')) {
      const parsed = parseImageDataUrl(trimmed)
      return parsed ? { ok: true, image: parsed } : { ok: false, reason: 'invalid-image-data' }
    }
    // 兼容只返回纯 base64 的存储实现：按 png 处理
    return {
      ok: true,
      image: { dataUrl: `data:image/png;base64,${trimmed}`, mediaType: 'image/png', data: trimmed },
    }
  } catch (error) {
    return { ok: false, reason: `get-image-failed: ${(error as Error)?.message || String(error)}` }
  }
}
