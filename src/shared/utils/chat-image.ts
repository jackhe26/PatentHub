/**
 * 「聊天图片是否真的发给了模型」的通用检测（对所有供应商生效）
 *
 * 背景：个别 AI SDK 适配器（例如 @ai-sdk/deepseek）会把 user 消息里的 image part
 * 静默丢弃，只在 warnings 里留一条 `{ type: 'unsupported', feature: 'user message part type: image' }`，
 * 于是模型会回答「没收到图片」。这里把判断逻辑抽成纯函数，供模型层 / 渲染层复用与单测。
 */

/** AI SDK 转换后的 ModelMessage 里是否包含用户图片 part */
export function coreMessagesHaveImage(messages: unknown): boolean {
  if (!Array.isArray(messages)) return false
  for (const message of messages) {
    if (!message || typeof message !== 'object') continue
    const record = message as { role?: string; content?: unknown }
    if (record.role !== 'user' || !Array.isArray(record.content)) continue
    for (const part of record.content) {
      if (part && typeof part === 'object' && (part as { type?: string }).type === 'image') return true
    }
  }
  return false
}

const UNSUPPORTED_IMAGE_FEATURE_RE = /(user message part type:\s*(image|file))|(image part)|(image input)/i

/** AI SDK stream-start warnings 里是否提示「用户消息里的图片被丢弃」 */
export function hasUnsupportedImageWarning(warnings: unknown): boolean {
  if (!Array.isArray(warnings)) return false
  return warnings.some((warning) => {
    if (!warning || typeof warning !== 'object') return false
    const record = warning as { type?: string; feature?: unknown }
    if (record.type !== 'unsupported' && record.type !== 'compatibility') return false
    if (typeof record.feature !== 'string') return false
    return UNSUPPORTED_IMAGE_FEATURE_RE.test(record.feature)
  })
}

const IMAGE_UNSUPPORTED_ERROR_RE =
  /(image_url is only supported|invalid content type.*image|image(_url)?\s+(is\s+)?not supported|does not support image|not support image input|unsupported (?:content type|functionality|message part type|role).*image|unknown (?:content|message) (?:part|type).*image)/i

/** 供应商 API 报错是否属于「该接口不支持图片输入」 */
export function looksLikeImageUnsupportedError(message: string | null | undefined): boolean {
  if (typeof message !== 'string' || !message) return false
  return IMAGE_UNSUPPORTED_ERROR_RE.test(message)
}
