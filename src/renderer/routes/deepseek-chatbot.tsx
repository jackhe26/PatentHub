import { Button, Group } from '@mantine/core'
import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { useCallback, useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import Page from '@/components/layout/Page'
import { useMyCopilots } from '@/hooks/useCopilots'
import platform from '@/platform'
import {
  DEEPSEEK_CHATBOT_COMMAND_EVENT,
  type DeepseekChatbotCommand,
  sendDeepseekChatbotCommand,
  useDeepseekChatbotStore,
} from '@/stores/deepseekChatbotStore'
import { featureFlags } from '@/utils/feature-flags'

/**
 * DeepSeek Chatbot 独立模块（嵌入主界面）
 *
 * - 模块产物由主进程的 patenthub-chatbot:// 协议提供（origin 与主应用隔离）
 * - 以 iframe 方式嵌在主内容区，模块自带 React 树 / 样式 / i18n 不影响主应用
 * - ?embedded=1：模块隐藏自带侧栏与顶部工具条；会话列表与「新对话」交给主应用侧栏（SessionList 位置）
 * - 桥接：模块 postMessage state → useDeepseekChatbotStore；侧栏/本页头部 → 自定义事件 → 转发 postMessage
 */
const DEEPSEEK_CHATBOT_EMBED_URL = 'patenthub-chatbot://app/index.html?embedded=1'

interface ChatbotStateMessage {
  type?: string
  conversations?: Array<{ id: string; title: string | null; createdAt: number; updatedAt: number }>
  activeId?: string | null
  sourceCount?: number
  panelOpen?: boolean
}

function DeepSeekChatbotPage() {
  const navigate = useNavigate()
  const { t } = useTranslation()
  const iframeRef = useRef<HTMLIFrameElement | null>(null)
  const sourceCount = useDeepseekChatbotStore((s) => s.sourceCount)
  const panelOpen = useDeepseekChatbotStore((s) => s.panelOpen)
  // 审查搭档：把主应用的「我的搭档」（内置 + 自定义）同步进模块，供输入框 `/` 选择
  const { copilots: myCopilots } = useMyCopilots()
  const copilotsRef = useRef<Array<{ id: string; name: string; prompt: string }>>([])

  const postCopilots = useCallback(() => {
    const list = copilotsRef.current
    if (list.length === 0) return
    try {
      iframeRef.current?.contentWindow?.postMessage({ type: 'deepseek-chatbot:copilots', copilots: list }, '*')
    } catch (error) {
      console.error('[deepseek-chatbot] sync copilots failed', error)
    }
  }, [])

  useEffect(() => {
    copilotsRef.current = myCopilots.map(({ id, name, prompt }) => ({ id, name, prompt }))
    postCopilots()
  }, [myCopilots, postCopilots])

  useEffect(() => {
    if (!featureFlags.deepseekChatbot) {
      toast.error('DeepSeek Chatbot 仅在桌面端可用')
      void navigate({ to: '/' })
    }
  }, [navigate])

  // 模块 → 父窗口：ready 标记 + 会话列表 / 当前会话 / 搜索面板状态
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const data = event.data as ChatbotStateMessage | null
      if (!data || typeof data !== 'object') return
      if (data.type === 'deepseek-chatbot:ready') {
        ;(window as unknown as Record<string, unknown>).__deepseekChatbotReady = true
        // 模块就绪后补发一次搭档列表（首帧 postMessage 可能在模块监听器挂载前发出）
        postCopilots()
        return
      }
      if (data.type === 'deepseek-chatbot:state') {
        useDeepseekChatbotStore.getState().setRemoteState({
          conversations: data.conversations ?? [],
          activeId: data.activeId ?? null,
          sourceCount: data.sourceCount ?? 0,
          panelOpen: Boolean(data.panelOpen),
        })
      }
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [postCopilots])

  // 父窗口（侧栏 / 本页头部）→ 模块：转发命令
  useEffect(() => {
    const onCommand = (event: Event) => {
      const detail = (event as CustomEvent<DeepseekChatbotCommand>).detail
      if (!detail) return
      try {
        iframeRef.current?.contentWindow?.postMessage({ type: 'deepseek-chatbot:command', ...detail }, '*')
      } catch (error) {
        console.error('[deepseek-chatbot] forward command failed', error)
      }
    }
    window.addEventListener(DEEPSEEK_CHATBOT_COMMAND_EVENT, onCommand)
    return () => window.removeEventListener(DEEPSEEK_CHATBOT_COMMAND_EVENT, onCommand)
  }, [])

  // 离开页面时清空桥接状态（避免侧栏残留旧列表）
  useEffect(() => {
    return () => {
      useDeepseekChatbotStore.getState().reset()
    }
  }, [])

  return (
    <Page
      title="DeepSeek Chatbot"
      right={
        <Group gap="xs">
          {sourceCount > 0 && (
            <Button
              size="xs"
              variant={panelOpen ? 'light' : 'subtle'}
              onClick={() => sendDeepseekChatbotCommand({ action: 'toggle-panel' })}
            >
              {t('Search results')}
            </Button>
          )}
          <Button size="xs" variant="subtle" onClick={() => sendDeepseekChatbotCommand({ action: 'open-settings' })}>
            {t('Settings')}
          </Button>
          <Button
            size="xs"
            variant="subtle"
            onClick={() => {
              void platform.openDeepSeekChatbot?.()
            }}
          >
            独立窗口
          </Button>
        </Group>
      }
    >
      <iframe
        ref={iframeRef}
        className="block h-full w-full border-0"
        src={DEEPSEEK_CHATBOT_EMBED_URL}
        title="DeepSeek Chatbot"
      />
    </Page>
  )
}

export const Route = createFileRoute('/deepseek-chatbot')({
  component: DeepSeekChatbotPage,
})
