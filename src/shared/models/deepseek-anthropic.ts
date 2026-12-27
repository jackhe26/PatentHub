import type { ImageSearchResultItem } from '../types'

/**
 * DeepSeek Anthropic 兼容协议（与官方 chat-demo 同款）
 *
 * - 文档：https://api-docs.deepseek.com/zh-cn/guides/build_a_chatbot/
 * - Files：POST {BASE}/files（multipart；purpose 必须在 file 字段之前）
 * - Messages：POST {BASE}/messages（stream:true；SSE，结束事件 message_stop，无 [DONE]）
 * - 服务端工具：deepseek_web_search（联网/深度思考搜索）、deepseek_read_url（阅读链接）
 * - 说明：声明了服务端工具 / title / safety_check=high 后进入「扩展模式」，部分参数被忽略；
 *   按 chat-demo 注释，扩展模式下不支持 document 文件块（需降级，见 docs/搜索编排.md）
 */
export const DEEPSEEK_ANTHROPIC_BASE_URL = 'https://api.deepseek.com/anthropic/v1'
export const DEEPSEEK_FILES_BETA = 'files-api-2025-04-14'

export type DeepSeekFilePurpose = 'text_recognition' | 'rich_layout_recognition' | 'user_data'

export interface DeepSeekFileObject {
  id: string
  type?: string
  size_bytes?: number
  created_at?: string
  filename?: string
  mime_type?: string
}

// ---------- 请求 ----------

export interface AnthropicTextBlockParam {
  type: 'text'
  text: string
}

export interface AnthropicFileBlockParam {
  type: 'image' | 'document'
  source: { type: 'file'; file_id: string }
}

/** 内联 base64 图片块（用于 unfile 的图片附件，例如聊天里贴的截图） */
export interface AnthropicImageBase64BlockParam {
  type: 'image'
  source: { type: 'base64'; media_type: string; data: string }
}

export type AnthropicUserBlockParam =
  | AnthropicTextBlockParam
  | AnthropicFileBlockParam
  | AnthropicImageBase64BlockParam
  | AnthropicToolResultBlockParam

/** T27: Anthropic 客户端工具结果块（把 image_search 的本地结果回传给模型） */
export interface AnthropicToolResultBlockParam {
  type: 'tool_result'
  tool_use_id: string
  content?: string | Array<{ type: 'text'; text: string }>
  is_error?: boolean
}

export type AnthropicUserContent = string | AnthropicUserBlockParam[]

export type AnthropicAssistantBlockParam = Record<string, unknown> & { type: string }

export type AnthropicMessageParam =
  | { role: 'latest_reminder'; content: string }
  | { role: 'user'; content: AnthropicUserContent }
  | { role: 'assistant'; content: AnthropicAssistantBlockParam[] }

export type DeepSeekServerTool =
  | { type: 'deepseek_web_search'; name: 'deepseek_web_search' }
  | { type: 'deepseek_read_url'; name: 'deepseek_read_url' }

/**
 * T27: Anthropic 协议里的「客户端函数工具」声明（标准 Anthropic 格式：name/description/input_schema）
 *
 * 注意：DeepSeek 扩展模式（用了 deepseek_web_search / deepseek_read_url / safety_check / title 时）
 * 把 `image_search` 作为保留名，客户端工具不能叫这个 → 我们用 `search_images`，映射回 UI 的 image_search 卡片。
 */
export interface DeepSeekClientToolParam {
  name: string
  description?: string
  input_schema: Record<string, unknown>
}

export type DeepSeekToolParam = DeepSeekServerTool | DeepSeekClientToolParam

export interface DeepSeekMessageRequest {
  model: string
  system?: string
  messages: AnthropicMessageParam[]
  thinking?: { type: 'enabled' | 'disabled' }
  tools?: DeepSeekToolParam[]
  safety_check?: { level: 'high' }
  title?: { enabled: boolean }
}

// ---------- 流式响应事件 ----------

export interface DeepSeekSearchResultItem {
  title?: string
  url?: string
  snippet?: string
  site_name?: string | null
  site_icon?: string | null
  page_age?: string | null
}

export type DeepSeekContentBlock =
  | { type: 'text'; text: string }
  | { type: 'thinking'; thinking: string; signature?: string }
  | {
      type: 'server_tool_use'
      id: string
      name: 'deepseek_web_search' | 'deepseek_read_url'
      input?: { action?: string; queries?: string[]; url?: string; pattern?: string }
      kind?: string
    }
  | { type: 'web_search_tool_result'; tool_use_id: string; content: unknown[]; kind?: string }
  // T25: 防御性兼容 —— 若服务端图片搜索返回独立的结果块
  | { type: 'image_search_tool_result'; tool_use_id: string; content: unknown[]; kind?: string }
  | { type: 'web_fetch_tool_result'; tool_use_id: string; content: unknown; signature?: string; kind?: string }
  | { type: 'tool_use'; id: string; name: string; input?: unknown }

export type DeepSeekStreamEvent =
  | { type: 'message_start'; message?: { id?: string; model?: string; usage?: DeepSeekUsage } }
  | { type: 'content_block_start'; index: number; content_block: DeepSeekContentBlock }
  | {
      type: 'content_block_delta'
      index: number
      delta: {
        type: 'text_delta' | 'thinking_delta' | 'signature_delta' | 'citations_delta' | 'input_json_delta'
        text?: string
        thinking?: string
        signature?: string
        citation?: unknown
        partial_json?: string
      }
    }
  | { type: 'content_block_stop'; index: number }
  | {
      type: 'message_delta'
      delta?: { stop_reason?: string; stop_details?: unknown; title?: string }
      usage?: DeepSeekUsage
    }
  | { type: 'message_stop' }
  | { type: 'ping' }

export interface DeepSeekUsage {
  input_tokens?: number
  cache_creation_input_tokens?: number
  cache_read_input_tokens?: number
  output_tokens?: number
  server_tool_use?: {
    web_search_requests?: number
    web_fetch_requests?: number
    tool_search?: number
    tool_fetch?: number
    /** T25: 服务端图片搜索次数 */
    tool_image_search?: number
  }
}

// ---------- 工具函数 ----------

function authHeaders(apiKey: string, beta: boolean): Record<string, string> {
  return {
    'x-api-key': apiKey,
    ...(beta ? { 'anthropic-beta': DEEPSEEK_FILES_BETA } : {}),
  }
}

async function readError(res: Response): Promise<string> {
  const text = await res.text().catch(() => '')
  try {
    const json = JSON.parse(text)
    const message = json?.error?.message
    if (message) {
      return `${res.status}: ${message}`
    }
  } catch {
    // 非 JSON 响应直接展示原文
  }
  return `HTTP ${res.status}: ${text.slice(0, 300)}`
}

const LAYOUT_EXTS = ['pdf', 'doc', 'docx', 'ppt', 'pptx']

/** DeepSeek Files API 以 user_data 上传的「纯文本 / 表格 / 电子书」类（服务端会转 Markdown） */
const USER_DATA_EXTS = ['txt', 'md', 'csv', 'json', 'xlsx', 'xls', 'epub', 'mobi']

/**
 * 该文件是否能交给 DeepSeek Files API 解析（T10 混合附件兜底判定）：
 *   - 图片（image/*）：可用（purpose 不传）
 *   - pdf/doc/docx/ppt/pptx：text_recognition / rich_layout_recognition
 *   - txt/md/csv/json/xlsx/xls/epub/mobi：user_data
 *   - WPS 私有格式（.wps / .et / .dps）等其它格式：**不支持 → 直接本地解析**（避免上传 400）
 */
export function isDeepSeekUploadSupported(filename: string, mimeType: string): boolean {
  if (mimeType?.startsWith('image/')) {
    return true
  }
  const ext = filename.toLowerCase().split('.').pop() || ''
  return LAYOUT_EXTS.includes(ext) || USER_DATA_EXTS.includes(ext)
}

/**
 * 判断错误是否为「带 document 块 + 服务端工具」被服务端拒绝（400），用于自动降级重试。
 * 实测（2026-12-26）该组合是允许的（200）；这里仅作为未来服务端策略变化的兜底。
 */
export function shouldRetryWithoutTools(errorMessage: string): boolean {
  if (!errorMessage) {
    return false
  }
  const is400 = /400|invalid_request_error/i.test(errorMessage)
  const mentionsDocumentOrExtended = /document|extended|extension|扩展/i.test(errorMessage)
  return is400 && mentionsDocumentOrExtended
}

/**
 * 按文件类型决定 Files API 的 purpose（对应 chat-demo 的 getUploadPurpose）：
 *  - 图片：不传 purpose（null）
 *  - PDF / Word / PPT：rich_layout_recognition（图文混排）或 text_recognition（只要文字）
 *  - 其它（txt/表格/电子书等）：user_data
 */
export function resolveDeepSeekFilePurpose(
  filename: string,
  mimeType: string,
  preferTextOnly = false
): DeepSeekFilePurpose | null {
  if (mimeType?.startsWith('image/')) {
    return null
  }
  const ext = filename.toLowerCase().split('.').pop() || ''
  if (LAYOUT_EXTS.includes(ext)) {
    return preferTextOnly ? 'text_recognition' : 'rich_layout_recognition'
  }
  return 'user_data'
}

/**
 * T25: 服务端工具结果里「图片搜索」项 → 统一 ImageSearchResultItem（防御性解析）
 *
 * 已知的可能是 Search API 同款结构：{ type, image: { originurl?, image_alt, url?, thumbnail_url? }, title, url, ... }；
 * 也兼容 { image_url / img_url / thumbnail_url } 等扁平字段。非图片项会被跳过。
 */
export function mapDeepSeekImageResultItems(content: unknown): ImageSearchResultItem[] {
  const rawItems: any[] = Array.isArray(content) ? (content as any[]) : []
  const result: ImageSearchResultItem[] = []
  for (const raw of rawItems) {
    const image = raw?.image ?? {}
    const imageUrl: string | null = image?.url ?? raw?.image_url ?? raw?.img_url ?? null
    const thumbnailUrl: string | null = image?.thumbnail_url ?? raw?.thumbnail_url ?? null
    const originUrlRaw = image?.originurl ?? raw?.originurl ?? raw?.img_url
    if (!imageUrl && !thumbnailUrl && !originUrlRaw) {
      continue
    }
    result.push({
      title: String(raw?.title || image?.image_alt || raw?.img_alt || ''),
      pageUrl: String(raw?.url || ''),
      imageUrl,
      thumbnailUrl,
      originUrl: originUrlRaw ? String(originUrlRaw) : undefined,
      alt: String(image?.image_alt || raw?.img_alt || ''),
      summary: String(raw?.summary || raw?.snippet || ''),
      siteName: raw?.site_name ?? null,
      siteIcon: raw?.site_icon ?? null,
      date: raw?.date ?? raw?.page_age ?? null,
      score: typeof raw?.rerank_score === 'number' ? raw.rerank_score : undefined,
    })
  }
  return result
}

// ---------- Files API ----------

/**
 * 上传文件到 DeepSeek Files API（服务端解析，解析成功后才返回 file_id）
 * 注意：purpose 必须 append 在 file 之前，否则返回 400。
 */
export async function uploadDeepSeekFile(params: {
  apiKey: string
  file: Blob
  filename: string
  /** null/undefined 表示图片（不传 purpose） */
  purpose?: DeepSeekFilePurpose | null
  signal?: AbortSignal
}): Promise<DeepSeekFileObject> {
  const form = new FormData()
  if (params.purpose) {
    form.append('purpose', params.purpose)
  }
  form.append('file', params.file, params.filename)

  const res = await fetch(`${DEEPSEEK_ANTHROPIC_BASE_URL}/files`, {
    method: 'POST',
    headers: authHeaders(params.apiKey, true),
    body: form,
    signal: params.signal,
  })
  if (!res.ok) {
    throw new Error(`DeepSeek 文件上传失败: ${await readError(res)}`)
  }
  return (await res.json()) as DeepSeekFileObject
}

export async function deleteDeepSeekFile(params: { apiKey: string; fileId: string }): Promise<void> {
  const res = await fetch(`${DEEPSEEK_ANTHROPIC_BASE_URL}/files/${encodeURIComponent(params.fileId)}`, {
    method: 'DELETE',
    headers: authHeaders(params.apiKey, true),
  })
  if (!res.ok) {
    throw new Error(`DeepSeek 删除文件失败: ${await readError(res)}`)
  }
}

// ---------- Messages（SSE） ----------

function hasFileBlock(body: DeepSeekMessageRequest): boolean {
  return body.messages.some(
    (message) =>
      message.role === 'user' &&
      Array.isArray(message.content) &&
      message.content.some((block) => block.type === 'image' || block.type === 'document')
  )
}

/**
 * 流式调用 POST {BASE}/messages，逐个产出事件；收到 message_stop 结束。
 * 事件名与 JSON 的 type 相同；ping 与保活注释会被忽略。
 */
export async function* streamDeepSeekMessage(params: {
  apiKey: string
  body: DeepSeekMessageRequest
  signal?: AbortSignal
}): AsyncGenerator<DeepSeekStreamEvent> {
  const res = await fetch(`${DEEPSEEK_ANTHROPIC_BASE_URL}/messages`, {
    method: 'POST',
    headers: {
      ...authHeaders(params.apiKey, hasFileBlock(params.body)),
      'Content-Type': 'application/json',
      Accept: 'text/event-stream',
    },
    body: JSON.stringify({ ...params.body, stream: true }),
    signal: params.signal,
  })
  if (!res.ok) {
    throw new Error(`DeepSeek 请求失败: ${await readError(res)}`)
  }
  if (!res.body) {
    throw new Error('DeepSeek: 响应体为空')
  }

  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''

  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) {
        break
      }
      buffer += decoder.decode(value, { stream: true })

      let separatorIndex = buffer.indexOf('\n\n')
      while (separatorIndex !== -1) {
        const rawEvent = buffer.slice(0, separatorIndex)
        buffer = buffer.slice(separatorIndex + 2)
        separatorIndex = buffer.indexOf('\n\n')

        let eventName = ''
        const dataLines: string[] = []
        for (const line of rawEvent.split('\n')) {
          if (line.startsWith('event:')) {
            eventName = line.slice(6).trim()
          } else if (line.startsWith('data:')) {
            dataLines.push(line.slice(5).trim())
          }
        }
        const data = dataLines.join('\n')
        if (!data) {
          continue
        }

        let payload: any
        try {
          payload = JSON.parse(data)
        } catch {
          continue
        }
        if (payload?.error) {
          throw new Error(`DeepSeek 流式错误: ${payload.error.message || JSON.stringify(payload.error)}`)
        }
        const type: string = payload?.type || eventName
        if (type === 'ping') {
          continue
        }
        yield { ...payload, type } as DeepSeekStreamEvent
        if (type === 'message_stop') {
          return
        }
      }
    }
  } finally {
    try {
      reader.releaseLock()
    } catch {
      // ignore
    }
  }
}
