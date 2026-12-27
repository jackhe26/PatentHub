/**
 * 流式内容块状态机：把 Anthropic 兼容协议的 SSE 事件聚合成「内容块」
 *
 * 事件序列（见官方 build_a_chatbot 总览）：
 *   message_start → content_block_start → content_block_delta* → content_block_stop → ... → message_delta → message_stop
 * 内容块：thinking / text(+citations) / server_tool_use / web_search_tool_result / web_fetch_tool_result
 */
import type {
  Citation,
  ContentBlock,
  SearchResultItem,
  Usage,
  WebFetchToolResultBlock,
  WebSearchToolResultBlock,
} from '../types'

export interface StreamSnapshot {
  /** 按服务端 index 排列的内容块（可能稀疏，用 finalizeBlocks 清理） */
  blocks: ContentBlock[]
  messageId?: string
  model?: string
  stopReason?: string | null
  title?: string
  usage?: Usage
  done: boolean
  error?: string
}

export function createSnapshot(): StreamSnapshot {
  return { blocks: [], done: false }
}

function cloneBlock(block: ContentBlock): ContentBlock {
  switch (block.type) {
    case 'thinking':
      return { ...block }
    case 'text':
      return { ...block, citations: block.citations.map((c) => ({ ...c })) }
    case 'server_tool_use':
      return { ...block, input: { ...block.input } }
    case 'web_search_tool_result':
      return { ...block, content: block.content.map((item) => ({ ...item })) }
    default:
      return { ...block }
  }
}

function cloneUsage(usage?: Usage): Usage | undefined {
  if (!usage) return undefined
  return {
    ...usage,
    server_tool_use: usage.server_tool_use ? { ...usage.server_tool_use } : undefined,
  }
}

function cloneSnapshot(snapshot: StreamSnapshot): StreamSnapshot {
  return {
    ...snapshot,
    blocks: snapshot.blocks.map((block) => (block ? cloneBlock(block) : block)),
    usage: cloneUsage(snapshot.usage),
  }
}

function mergeUsage(prev: Usage | undefined, next: Usage): Usage {
  return {
    ...prev,
    ...next,
    server_tool_use: next.server_tool_use ?? prev?.server_tool_use,
  }
}

export function normalizeContentBlock(raw: any): ContentBlock | null {
  if (!raw || typeof raw !== 'object') return null
  switch (raw.type) {
    case 'thinking':
      return { type: 'thinking', thinking: raw.thinking ?? '', signature: raw.signature }
    case 'text':
      return {
        type: 'text',
        text: raw.text ?? '',
        citations: Array.isArray(raw.citations) ? (raw.citations as Citation[]) : [],
      }
    case 'server_tool_use':
      return {
        type: 'server_tool_use',
        id: raw.id ?? '',
        name: raw.name ?? '',
        input: raw.input && typeof raw.input === 'object' ? raw.input : {},
        kind: raw.kind,
      }
    case 'web_search_tool_result': {
      const block: WebSearchToolResultBlock = {
        type: 'web_search_tool_result',
        tool_use_id: raw.tool_use_id ?? '',
        content: Array.isArray(raw.content) ? (raw.content as SearchResultItem[]) : [],
        kind: raw.kind,
      }
      return block
    }
    case 'web_fetch_tool_result': {
      const block: WebFetchToolResultBlock = {
        type: 'web_fetch_tool_result',
        tool_use_id: raw.tool_use_id ?? '',
        content: raw.content,
        signature: raw.signature,
        kind: raw.kind,
      }
      return block
    }
    default:
      return null
  }
}

export function applyStreamEvent(prev: StreamSnapshot, event: any): StreamSnapshot {
  const next = cloneSnapshot(prev)
  const type = event?.type

  switch (type) {
    case 'message_start': {
      const message = event.message ?? {}
      next.messageId = message.id ?? next.messageId
      next.model = message.model ?? next.model
      if (message.usage) next.usage = mergeUsage(next.usage, message.usage)
      break
    }
    case 'content_block_start': {
      const block = normalizeContentBlock(event.content_block)
      if (block) {
        const index = typeof event.index === 'number' ? event.index : next.blocks.length
        next.blocks[index] = block
      }
      break
    }
    case 'content_block_delta': {
      const index = typeof event.index === 'number' ? event.index : 0
      const block = next.blocks[index]
      const delta = event.delta ?? {}
      if (!block) break
      if (delta.type === 'thinking_delta' && block.type === 'thinking') {
        block.thinking += delta.thinking ?? ''
      } else if (delta.type === 'signature_delta' && block.type === 'thinking') {
        block.signature = (block.signature ?? '') + (delta.signature ?? '')
      } else if (delta.type === 'text_delta' && block.type === 'text') {
        block.text += delta.text ?? ''
      } else if (delta.type === 'citations_delta' && block.type === 'text') {
        if (delta.citation) {
          const citation = delta.citation as Citation
          block.citations.push({
            ...citation,
            offset: typeof citation.offset === 'number' ? citation.offset : block.text.length,
          })
        }
      } else if (delta.type === 'input_json_delta' && block.type === 'server_tool_use') {
        block.partialJson = (block.partialJson ?? '') + (delta.partial_json ?? '')
      }
      break
    }
    case 'content_block_stop': {
      const index = typeof event.index === 'number' ? event.index : 0
      const block = next.blocks[index]
      if (block?.type === 'server_tool_use' && block.partialJson) {
        try {
          block.input = JSON.parse(block.partialJson)
        } catch {
          // 解析失败时保留 content_block_start 给的 input
        }
        delete block.partialJson
      }
      break
    }
    case 'message_delta': {
      next.stopReason = event.delta?.stop_reason ?? next.stopReason
      if (event.delta?.title) next.title = event.delta.title
      if (event.usage) next.usage = mergeUsage(next.usage, event.usage)
      break
    }
    case 'message_stop': {
      next.done = true
      break
    }
    case 'error': {
      next.error = event.error?.message || event.message || 'stream error'
      break
    }
    default:
      break
  }

  return next
}

/** 收尾：去掉稀疏空洞、清掉临时字段 */
export function finalizeBlocks(snapshot: StreamSnapshot): ContentBlock[] {
  return snapshot.blocks
    .filter((block): block is ContentBlock => Boolean(block))
    .map((block) => {
      if (block.type === 'server_tool_use') {
        const rest = { ...block }
        delete rest.partialJson
        return rest
      }
      return block
    })
}
