/**
 * 审查搭档的请求解析（对齐主项目 `applyCopilot` + `detachCopilot` 语义）
 *
 * - 搭档提示词通过 DeepSeek Messages 的顶层 `system` 字段注入（不写入消息历史）
 * - 默认「一条一用」：本轮请求发出后清掉会话上的 `copilotId`；`copilotPinned` 为真则保留到会话结束
 */
import type { Conversation } from '../types'
import type { CopilotDetail } from './types'

export interface CopilotResolution {
  copilot?: CopilotDetail
  /** 本轮请求的 system prompt */
  system?: string
  /** 发送后需要写回会话的补丁（一条一用 → 清 copilotId） */
  patch: Partial<Pick<Conversation, 'copilotId' | 'copilotPinned'>>
}

export function resolveCopilotForRequest(
  conversation: Conversation | null | undefined,
  copilots: CopilotDetail[]
): CopilotResolution {
  const copilotId = conversation?.copilotId
  if (!copilotId) return { patch: {} }

  const copilot = copilots.find((item) => item.id === copilotId)
  if (!copilot) {
    // 搭档已不存在（例如父窗口同步的自定义搭档被删除）：清掉悬空 id
    return { patch: { copilotId: undefined } }
  }

  const pinned = Boolean(conversation?.copilotPinned)
  return {
    copilot,
    system: copilot.prompt,
    patch: pinned ? {} : { copilotId: undefined },
  }
}
