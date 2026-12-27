/**
 * 请求体策略（Anthropic 兼容 Messages 协议）
 *
 * 文档要点：
 * - 声明 deepseek_web_search / deepseek_read_url、safety_check=high、或开启 title 后，
 *   服务端进入「扩展模式」：temperature / top_p / top_k / stop_sequences / thinking.budget_tokens /
 *   preserve_thinking 等参数由服务端决定（传入会被忽略），因此这里**根本不发送**它们。
 * - title 建议只在会话第一次请求时开启；拿到标题后不再开启。
 * - latest_reminder 见 history.ts
 */
import type { ChatMessage, Settings } from '../types'
import { DEEPSEEK_FILES_BETA } from './files'
import { hasFileAttachments, toApiMessages } from './history'

export interface ApiRequestSpec {
  url: string
  headers: Record<string, string>
  body: Record<string, unknown>
}

export function messagesEndpoint(settings: Settings): string {
  return `${settings.apiOrigin.replace(/\/+$/, '')}/anthropic/v1/messages`
}

export function buildServerTools(settings: Settings): Array<Record<string, string>> {
  const tools: Array<Record<string, string>> = []
  if (settings.webSearch) tools.push({ type: 'deepseek_web_search', name: 'deepseek_web_search' })
  if (settings.readUrl) tools.push({ type: 'deepseek_read_url', name: 'deepseek_read_url' })
  return tools
}

export interface BuildMessagesRequestArgs {
  settings: Settings
  /** 送给模型的完整历史（含本轮用户消息） */
  messages: ChatMessage[]
  /** 是否为本会话的第一轮（只有第一轮且还没拿到标题时才请求 title） */
  isFirstTurn: boolean
  /** 审查搭档提示词（Anthropic 兼容协议顶层 system 字段） */
  system?: string
}

export function buildMessagesRequest(args: BuildMessagesRequestArgs): ApiRequestSpec {
  const { settings, messages, isFirstTurn, system } = args

  const body: Record<string, unknown> = {
    model: settings.model,
    messages: toApiMessages(messages, settings),
    stream: true,
  }

  if (system && system.trim()) {
    // 审查搭档：作为系统提示词传入（不写入消息历史）
    body.system = system
  }

  if (settings.thinking) {
    body.thinking = { type: 'enabled' }
  }

  const tools = buildServerTools(settings)
  if (tools.length > 0) {
    body.tools = tools
  }

  if (settings.safetyCheck) {
    body.safety_check = { level: 'high' }
  }

  if (settings.autoTitle && isFirstTurn) {
    body.title = { enabled: true }
  }

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'x-api-key': settings.apiKey,
  }
  // 引用 Files API 文件（document / image 块）时，Messages 请求必须带 beta 头
  if (hasFileAttachments(messages)) {
    headers['anthropic-beta'] = DEEPSEEK_FILES_BETA
  }

  return {
    url: messagesEndpoint(settings),
    headers,
    body,
  }
}
