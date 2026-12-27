/**
 * DeepSeek Chatbot 独立模块：协议 / 数据模型
 *
 * 对齐官方文档：https://api-docs.deepseek.com/zh-cn/guides/build_a_chatbot/
 * - 协议：Anthropic 兼容 Messages（POST {origin}/anthropic/v1/messages，SSE，无 [DONE]）
 * - 客户端职责：展示服务端返回的内容块，并在下一轮把块原样回传
 */

export interface Citation {
  type?: string
  url: string
  title?: string
  cited_text?: string
  encrypted_index?: string
  /** 引用出现位置：citations_delta 到达时该 text 块已累积的字符数（用于行内上标定位；旧数据可能没有） */
  offset?: number
}

export interface SearchResultItem {
  type?: string
  title?: string
  url?: string
  snippet?: string
  site_name?: string
  site_icon?: string
  page_age?: string
  encrypted_content?: string
}

export interface Usage {
  input_tokens?: number
  output_tokens?: number
  cache_creation_input_tokens?: number
  cache_read_input_tokens?: number
  service_tier?: string
  server_tool_use?: Record<string, number>
}

export interface ThinkingBlock {
  type: 'thinking'
  thinking: string
  signature?: string
}

export interface TextBlock {
  type: 'text'
  text: string
  citations: Citation[]
}

export interface ServerToolUseBlock {
  type: 'server_tool_use'
  id: string
  name: string
  input: Record<string, unknown>
  kind?: string
  /** 流式 input_json_delta 累加中的临时字段（content_block_stop 时解析进 input） */
  partialJson?: string
}

export interface WebSearchToolResultBlock {
  type: 'web_search_tool_result'
  tool_use_id: string
  content: SearchResultItem[]
  kind?: string
}

export interface WebFetchToolResultBlock {
  type: 'web_fetch_tool_result'
  tool_use_id: string
  content: unknown
  signature?: string
  kind?: string
}

export type ContentBlock =
  | ThinkingBlock
  | TextBlock
  | ServerToolUseBlock
  | WebSearchToolResultBlock
  | WebFetchToolResultBlock

/** Files API 的 purpose（图片不传 purpose，用 null 表示） */
export type AttachmentPurpose = 'text_recognition' | 'rich_layout_recognition' | 'user_data'

export type AttachmentStatus = 'uploading' | 'uploaded' | 'error'

export interface ChatAttachment {
  id: string
  name: string
  mimeType: string
  size: number
  /** image → {type:'image'} 块；document → {type:'document'} 块 */
  kind: 'document' | 'image'
  purpose: AttachmentPurpose | null
  /** 上传成功后返回的 file_id（file-api-...） */
  fileId?: string
  /** 图片缩略图 dataURL（用于用户消息 / 输入区的图片预览；随会话一起存 localStorage） */
  previewUrl?: string
  status: AttachmentStatus
  error?: string
}

export interface ChatMessage {
  id: string
  role: 'user' | 'assistant'
  blocks: ContentBlock[]
  createdAt: number
  /** 用户消息对应的 latest_reminder 原文（随历史一起回传，提高上下文缓存命中） */
  reminder?: string
  /** 用户消息的附件（Files API 上传结果，随历史每轮回传） */
  attachments?: ChatAttachment[]
  /** 思考耗时（毫秒）：用于「已思考（用时 X 秒）」 */
  thinkingMs?: number
  stopReason?: string | null
  usage?: Usage
  interrupted?: boolean
  error?: string
  model?: string
}

export interface Conversation {
  id: string
  title: string | null
  /** 是否已经从服务端拿到过标题（拿到后下一轮不再请求 title） */
  hasTitle: boolean
  messages: ChatMessage[]
  createdAt: number
  updatedAt: number
  /** 审查搭档 id（提示词以 system 注入；默认「一条一用」，发送后清掉） */
  copilotId?: string
  /** true = 搭档保持到会话结束（不自动摘除） */
  copilotPinned?: boolean
}

export interface Settings {
  apiKey: string
  apiOrigin: string
  model: string
  thinking: boolean
  webSearch: boolean
  readUrl: boolean
  safetyCheck: boolean
  autoTitle: boolean
  sendReminder: boolean
  /** 界面语言（同时用于推导 latest_reminder 的 language 字段） */
  language: 'zh-Hans' | 'en'
  location: string
  platformLabel: 'Web' | 'App'
  /** 文档解析方式：layout = rich_layout_recognition（图文混排，默认）；text = text_recognition（只要文字） */
  docParseMode: 'layout' | 'text'
  /** 朗读音色：stella 海星（女声，默认）/ tide 暗潮（男声） */
  ttsVoice: TtsVoice
}

/** DeepSeek 语音合成音色（POST /v1/tools/tts 的 voice_id） */
export type TtsVoice = 'stella' | 'tide'

export const DEFAULT_SETTINGS: Settings = {
  apiKey: '',
  apiOrigin: 'https://api.deepseek.com',
  model: 'deepseek-flash',
  thinking: true,
  webSearch: true,
  readUrl: true,
  safetyCheck: true,
  autoTitle: true,
  sendReminder: true,
  language: 'zh-Hans',
  location: '',
  platformLabel: 'Web',
  docParseMode: 'layout',
  ttsVoice: 'stella',
}
