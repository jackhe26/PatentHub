import { create } from 'zustand'

/**
 * DeepSeek Chatbot 独立模块（嵌入页面）与主应用侧栏之间的桥
 *
 * - 模块是 iframe（origin: patenthub-chatbot://，自管 localStorage 会话数据）
 * - 模块通过 postMessage 把「会话列表 / 当前会话 / 搜索结果数 / 面板状态」同步过来（state）
 * - 主应用侧栏 / 页面头部通过 sendDeepseekChatbotCommand 发命令过去（command）
 *   （由 routes/deepseek-chatbot.tsx 监听自定义事件后转发给 iframe.contentWindow）
 */

export interface DeepseekConversationMeta {
  id: string
  title: string | null
  createdAt: number
  updatedAt: number
}

export interface DeepseekChatbotRemoteState {
  conversations: DeepseekConversationMeta[]
  activeId: string | null
  sourceCount: number
  panelOpen: boolean
}

interface DeepseekChatbotStoreState extends DeepseekChatbotRemoteState {
  ready: boolean
  setRemoteState: (payload: DeepseekChatbotRemoteState) => void
  reset: () => void
}

const EMPTY_STATE: DeepseekChatbotRemoteState = { conversations: [], activeId: null, sourceCount: 0, panelOpen: false }

export const useDeepseekChatbotStore = create<DeepseekChatbotStoreState>((set) => ({
  ready: false,
  ...EMPTY_STATE,
  setRemoteState: (payload) =>
    set({
      ready: true,
      conversations: payload.conversations ?? [],
      activeId: payload.activeId ?? null,
      sourceCount: payload.sourceCount ?? 0,
      panelOpen: Boolean(payload.panelOpen),
    }),
  reset: () => set({ ready: false, ...EMPTY_STATE }),
}))

export type DeepseekChatbotCommand =
  | { action: 'new' }
  | { action: 'select'; id: string }
  | { action: 'delete'; id: string }
  | { action: 'toggle-panel' }
  | { action: 'open-settings' }

export const DEEPSEEK_CHATBOT_COMMAND_EVENT = 'patenthub:deepseek-chatbot:command'

/** 向嵌入的 DeepSeek Chatbot 页面发送命令（路由页面监听并转发 postMessage） */
export function sendDeepseekChatbotCommand(command: DeepseekChatbotCommand): void {
  try {
    window.dispatchEvent(new CustomEvent(DEEPSEEK_CHATBOT_COMMAND_EVENT, { detail: command }))
  } catch (error) {
    console.error('[deepseek-chatbot] send command failed', error)
  }
}
