/**
 * 历史消息 → API messages（下一轮「原样回传」）
 *
 * 文档：客户端只需展示服务端返回的内容块，并在下一轮把它们原样回传。
 * 实测策略（与官方 chat-demo / 本仓库 T10–T12 结论一致）：
 * - assistant：回传正文 text + 带签名的 read_url 块（server_tool_use + web_fetch_tool_result）
 * - 历史 thinking 与 web_search 结果不回传（服务端会自动处理，回传反而占上下文）
 * - user：紧挨着它插入一条 latest_reminder（如果该消息记录过 reminder）
 */
import type { ChatAttachment, ChatMessage, ContentBlock, Settings, TextBlock } from '../types'

export interface ApiMessage {
  role: 'user' | 'assistant' | 'latest_reminder'
  content: string | any[]
}

export function userTextOf(message: ChatMessage): string {
  return message.blocks
    .filter((b): b is TextBlock => b.type === 'text')
    .map((b) => b.text)
    .join('\n')
    .trim()
}

/** 已上传成功的附件（有 file_id） */
export function uploadedAttachments(message: ChatMessage): ChatAttachment[] {
  return (message.attachments ?? []).filter((attachment) => attachment.status === 'uploaded' && Boolean(attachment.fileId))
}

/**
 * user 消息的 API content：
 * - 没有已上传附件 → 纯字符串（保持与官方示例一致）
 * - 有附件 → 数组：[document / image 文件块..., text 块]
 *   文档：{ type:'document', source:{ type:'file', file_id } }
 *   图片：{ type:'image',    source:{ type:'file', file_id } }
 * 历史轮次同样带上这些块（官方：多轮中 file_id 文档内容会完整保留在上下文中）
 */
export function buildUserContent(message: ChatMessage): string | any[] {
  const text = userTextOf(message)
  const attachments = uploadedAttachments(message)
  if (attachments.length === 0) return text
  const blocks: any[] = attachments.map((attachment) =>
    attachment.kind === 'image'
      ? { type: 'image', source: { type: 'file', file_id: attachment.fileId } }
      : { type: 'document', source: { type: 'file', file_id: attachment.fileId } }
  )
  if (text) blocks.push({ type: 'text', text })
  return blocks
}

/** 历史里是否引用了 Files API 文件（Messages 请求需要带 anthropic-beta: files-api-2025-04-14） */
export function hasFileAttachments(messages: ChatMessage[]): boolean {
  return messages.some((message) => message.role === 'user' && uploadedAttachments(message).length > 0)
}

/** 供下一轮回传的 assistant 内容块（只保留正文与带签名的 read_url 块） */
export function buildAssistantEchoContent(blocks: ContentBlock[]): any[] {
  const content: any[] = []
  let readUrlToolId: string | null = null
  for (const block of blocks) {
    if (block.type === 'text' && block.text.trim()) {
      content.push({ type: 'text', text: block.text })
    } else if (block.type === 'server_tool_use' && block.name === 'deepseek_read_url') {
      readUrlToolId = block.id
      const echo: Record<string, unknown> = {
        type: 'server_tool_use',
        id: block.id,
        name: block.name,
        input: block.input,
      }
      if (block.kind) echo.kind = block.kind
      content.push(echo)
    } else if (block.type === 'web_fetch_tool_result' && readUrlToolId) {
      const echo: Record<string, unknown> = {
        type: 'web_fetch_tool_result',
        tool_use_id: block.tool_use_id,
        content: block.content,
      }
      if (block.signature) echo.signature = block.signature
      if (block.kind) echo.kind = block.kind
      content.push(echo)
      readUrlToolId = null
    }
  }
  return content
}

export function toApiMessages(messages: ChatMessage[], settings: Settings): ApiMessage[] {
  const apiMessages: ApiMessage[] = []
  for (const message of messages) {
    if (message.role === 'user') {
      if (settings.sendReminder && message.reminder) {
        apiMessages.push({ role: 'latest_reminder', content: message.reminder })
      }
      apiMessages.push({ role: 'user', content: buildUserContent(message) })
      continue
    }
    const content = buildAssistantEchoContent(message.blocks)
    if (content.length > 0) {
      apiMessages.push({ role: 'assistant', content })
    }
  }
  return apiMessages
}

/** 最后一轮是否为 assistant（用于「继续生成」：把已生成内容作为 prefill） */
export function endsWithAssistant(messages: ChatMessage[]): boolean {
  return messages.length > 0 && messages[messages.length - 1].role === 'assistant'
}
