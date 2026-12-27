/**
 * 本地持久化（与官方 demo 一致：Key/设置只存浏览器本地）
 *
 * 说明：M1/M2 阶段设置与会话先放 localStorage；附件 Blob 的 IndexedDB 存储随文件上传（M3）一起接入。
 */
import { DEFAULT_SETTINGS, type Conversation, type Settings } from './types'

const SETTINGS_KEY = 'deepseek-chatbot:settings'
const CONVERSATIONS_KEY = 'deepseek-chatbot:conversations'
const ACTIVE_CONVERSATION_KEY = 'deepseek-chatbot:active-conversation'

function safeGet(key: string): string | null {
  try {
    return window.localStorage.getItem(key)
  } catch {
    return null
  }
}

function safeSet(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value)
  } catch {
    // 隐私模式 / 存储满：忽略，不影响当前会话
  }
}

export function loadSettings(): Settings {
  const raw = safeGet(SETTINGS_KEY)
  if (!raw) return { ...DEFAULT_SETTINGS }
  try {
    const parsed = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object') return { ...DEFAULT_SETTINGS }
    return { ...DEFAULT_SETTINGS, ...parsed }
  } catch {
    return { ...DEFAULT_SETTINGS }
  }
}

export function saveSettings(settings: Settings): void {
  safeSet(SETTINGS_KEY, JSON.stringify(settings))
}

export function loadConversations(): Conversation[] {
  const raw = safeGet(CONVERSATIONS_KEY)
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter((item) => item && typeof item.id === 'string' && Array.isArray(item.messages))
  } catch {
    return []
  }
}

export function saveConversations(conversations: Conversation[]): void {
  safeSet(CONVERSATIONS_KEY, JSON.stringify(conversations))
}

export function loadActiveConversationId(): string | null {
  return safeGet(ACTIVE_CONVERSATION_KEY)
}

export function saveActiveConversationId(id: string | null): void {
  if (!id) {
    try {
      window.localStorage.removeItem(ACTIVE_CONVERSATION_KEY)
    } catch {
      // ignore
    }
    return
  }
  safeSet(ACTIVE_CONVERSATION_KEY, id)
}
