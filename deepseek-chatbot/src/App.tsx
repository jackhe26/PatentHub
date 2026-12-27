import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { applyStreamEvent, createSnapshot, finalizeBlocks, type StreamSnapshot } from './api/blockBuilder'
import {
  attachmentKind,
  isSupportedAttachment,
  MAX_ATTACHMENT_BYTES,
  MAX_DOCUMENTS_PER_REQUEST,
  resolveUploadPurpose,
  UploadError,
  uploadAttachment,
} from './api/files'
import { userTextOf } from './api/history'
import { streamMessages } from './api/messages'
import { buildLatestReminder, reminderLanguageName } from './api/reminder'
import { buildMessagesRequest } from './api/requestBuilder'
import Composer from './components/Composer'
import { patentCopilots } from './copilots/patent-copilots'
import { resolveCopilotForRequest } from './copilots/resolve'
import type { CopilotDetail } from './copilots/types'
import ConversationList from './components/ConversationList'
import MessageList from './components/MessageList'
import SourcePanel from './components/SourcePanel'
import SettingsModal from './components/SettingsModal'
import type { SourceItem } from './components/BlockView'
import { IconGlobe } from './components/icons'
import { createTranslator } from './i18n'
import { stopReadAloud } from './readAloud'
import { collectSources } from './renderItems'
import {
  loadActiveConversationId,
  loadConversations,
  loadSettings,
  saveActiveConversationId,
  saveConversations,
  saveSettings,
} from './storage'
import type { ChatAttachment, ChatMessage, Conversation, Settings } from './types'
import { createImagePreview, newId, truncateForTitle } from './utils'

interface StreamingState {
  conversationId: string
  messageId: string
  snapshot: StreamSnapshot
}

/** 上次可能在流式中途关闭应用：把没有内容也没有报错的空 assistant 占位消息清掉 */
function sanitizeConversations(list: Conversation[]): Conversation[] {
  return list.map((conversation) => ({
    ...conversation,
    messages: conversation.messages.filter(
      (message) => message.role === 'user' || message.blocks.length > 0 || Boolean(message.error)
    ),
  }))
}

export default function App() {
  const [settings, setSettings] = useState<Settings>(() => loadSettings())
  const [conversations, setConversations] = useState<Conversation[]>(() => sanitizeConversations(loadConversations()))
  const [activeId, setActiveId] = useState<string | null>(() => loadActiveConversationId())
  const [streaming, setStreaming] = useState<StreamingState | null>(null)
  const [showSettings, setShowSettings] = useState(false)
  const [pendingAttachments, setPendingAttachments] = useState<ChatAttachment[]>([])
  const [composerNotice, setComposerNotice] = useState<string | null>(null)
  const [panelOpen, setPanelOpen] = useState(false)
  const [activeSourceUrl, setActiveSourceUrl] = useState<string | null>(null)
  /** 审查搭档列表：默认内置 10 个；嵌入时由主应用同步「我的搭档」（含自定义/远端）覆盖 */
  const [copilots, setCopilots] = useState<CopilotDetail[]>(() => patentCopilots)
  /** 新对话（尚未创建会话）时选的搭档，发送创建会话时落到 conversation 上 */
  const [pendingCopilotId, setPendingCopilotId] = useState<string | undefined>(undefined)
  const [pendingCopilotPinned, setPendingCopilotPinned] = useState(false)
  const [toast, setToast] = useState<string | null>(null)
  const abortRef = useRef<AbortController | null>(null)
  const fileRefs = useRef<Map<string, File>>(new Map())
  const uploadAbortRef = useRef<Map<string, AbortController>>(new Map())
  const toastTimerRef = useRef<number | null>(null)

  /** 嵌入主窗口（?embedded=1）：隐藏模块自带侧栏与顶部工具条，会话列表/新对话由主应用侧栏接管 */
  const isEmbedded = useMemo(() => {
    try {
      return new URLSearchParams(window.location.search).get('embedded') === '1'
    } catch {
      return false
    }
  }, [])

  useEffect(() => {
    if (!isEmbedded) return
    try {
      window.parent?.postMessage({ type: 'deepseek-chatbot:ready' }, '*')
    } catch {
      // ignore
    }
  }, [isEmbedded])

  const t = useMemo(() => createTranslator(settings.language), [settings.language])

  const activeConversation = useMemo(
    () => conversations.find((conversation) => conversation.id === activeId) ?? null,
    [conversations, activeId]
  )

  const activeCopilotId = activeConversation ? activeConversation.copilotId : pendingCopilotId
  const activeCopilotPinned = activeConversation ? Boolean(activeConversation.copilotPinned) : pendingCopilotPinned

  /** 右侧「搜索结果」面板数据：当前会话里所有搜索条目 + 引用来源（按 url 去重） */
  const sources = useMemo<SourceItem[]>(
    () => collectSources(activeConversation?.messages ?? []),
    [activeConversation]
  )

  const openSourcePanel = useCallback((url?: string) => {
    if (url) {
      // 引用角标：打开右侧面板并高亮/定位到该来源
      setActiveSourceUrl(url)
      setPanelOpen(true)
      return
    }
    // 搜索胶囊：开/关右侧「搜索结果」面板（卡片在面板里展开，不再铺在对话中间）
    setPanelOpen((prev) => !prev)
  }, [])

  useEffect(() => {
    saveSettings(settings)
  }, [settings])

  useEffect(() => {
    saveConversations(conversations)
  }, [conversations])

  useEffect(() => {
    saveActiveConversationId(activeId)
  }, [activeId])

  const patchSettings = useCallback((patch: Partial<Settings>) => {
    setSettings((prev) => ({ ...prev, ...patch }))
  }, [])

  const showToast = useCallback((message: string) => {
    setToast(message)
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current)
    toastTimerRef.current = window.setTimeout(() => setToast(null), 3200)
  }, [])

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current)
    }
  }, [])

  /** 上传单个附件（Files API：解析成功后才拿到 file_id） */
  const startUpload = useCallback(
    async (attachment: ChatAttachment, file: File) => {
      const controller = new AbortController()
      uploadAbortRef.current.set(attachment.id, controller)
      try {
        const { id } = await uploadAttachment({
          apiKey: settings.apiKey,
          apiOrigin: settings.apiOrigin,
          file,
          purpose: attachment.purpose,
          docParseMode: settings.docParseMode,
          signal: controller.signal,
        })
        setPendingAttachments((prev) =>
          prev.map((item) => (item.id === attachment.id ? { ...item, status: 'uploaded', fileId: id } : item))
        )
      } catch (error) {
        if ((error as Error)?.name === 'AbortError') {
          setPendingAttachments((prev) => prev.filter((item) => item.id !== attachment.id))
          return
        }
        const code = error instanceof UploadError ? error.code : 'uploadFailed'
        setPendingAttachments((prev) =>
          prev.map((item) => (item.id === attachment.id ? { ...item, status: 'error', error: t(code) } : item))
        )
      } finally {
        uploadAbortRef.current.delete(attachment.id)
      }
    },
    [settings.apiKey, settings.apiOrigin, settings.docParseMode, t]
  )

  const handleAttachFiles = useCallback(
    (files: File[]) => {
      if (files.length === 0) return
      if (!settings.apiKey.trim()) {
        setShowSettings(true)
        return
      }
      setComposerNotice(null)
      let documentCount = pendingAttachments.filter((item) => item.kind === 'document').length
      const accepted: ChatAttachment[] = []
      for (const file of files) {
        if (!isSupportedAttachment(file.name, file.type)) {
          setComposerNotice(`${t('unsupportedAttachment')}：${file.name}`)
          continue
        }
        if (file.size > MAX_ATTACHMENT_BYTES) {
          setComposerNotice(`${t('tooLargeFile')}：${file.name}`)
          continue
        }
        const kind = attachmentKind(file.name, file.type)
        if (kind === 'document' && documentCount >= MAX_DOCUMENTS_PER_REQUEST) {
          setComposerNotice(t('tooManyAttachments'))
          continue
        }
        const attachment: ChatAttachment = {
          id: newId(),
          name: file.name,
          mimeType: file.type || '',
          size: file.size,
          kind,
          purpose: resolveUploadPurpose(file.name, file.type, settings.docParseMode),
          status: 'uploading',
        }
        if (kind === 'document') documentCount++
        accepted.push(attachment)
        fileRefs.current.set(attachment.id, file)
        void startUpload(attachment, file)
        // 图片：生成缩略图 dataURL，用于输入区与用户消息里的预览（对齐 DeepSeek web 端）
        if (kind === 'image') {
          void createImagePreview(file)
            .then((previewUrl) => {
              if (!previewUrl) return
              setPendingAttachments((prev) =>
                prev.map((item) => (item.id === attachment.id ? { ...item, previewUrl } : item))
              )
            })
            .catch(() => {
              // 缩略图生成失败：退化为文件 chip
            })
        }
      }
      if (accepted.length > 0) setPendingAttachments((prev) => [...prev, ...accepted])
    },
    [pendingAttachments, settings.apiKey, settings.docParseMode, startUpload, t]
  )

  const handleRemoveAttachment = useCallback((id: string) => {
    uploadAbortRef.current.get(id)?.abort()
    uploadAbortRef.current.delete(id)
    fileRefs.current.delete(id)
    setComposerNotice(null)
    setPendingAttachments((prev) => prev.filter((item) => item.id !== id))
  }, [])

  const handleRetryAttachment = useCallback(
    (id: string) => {
      const file = fileRefs.current.get(id)
      const attachment = pendingAttachments.find((item) => item.id === id)
      if (!file || !attachment) return
      const retry: ChatAttachment = { ...attachment, status: 'uploading', error: undefined }
      setPendingAttachments((prev) => prev.map((item) => (item.id === id ? retry : item)))
      void startUpload(retry, file)
    },
    [pendingAttachments, startUpload]
  )

  const runCompletion = useCallback(
    async (options: {
      conversationId: string
      baseMessages: ChatMessage[]
      isFirstTurn: boolean
      titleFallback: string
      /** 审查搭档提示词（顶层 system 字段） */
      system?: string
    }) => {
      const { conversationId, baseMessages, isFirstTurn, titleFallback, system } = options
      const assistantMessage: ChatMessage = { id: newId(), role: 'assistant', blocks: [], createdAt: Date.now() }

      setConversations((prev) =>
        prev.map((conversation) =>
          conversation.id === conversationId
            ? { ...conversation, messages: [...baseMessages, assistantMessage], updatedAt: Date.now() }
            : conversation
        )
      )

      const controller = new AbortController()
      abortRef.current = controller
      let snapshot = createSnapshot()
      setStreaming({ conversationId, messageId: assistantMessage.id, snapshot })
      // 记录思考耗时（「已思考（用时 X 秒）」）
      let thinkingStartedAt: number | null = null
      let thinkingFinishedAt: number | null = null

      try {
        const request = buildMessagesRequest({ settings, messages: baseMessages, isFirstTurn, system })
        for await (const event of streamMessages(request, controller.signal)) {
          snapshot = applyStreamEvent(snapshot, event)
          if (thinkingStartedAt === null && snapshot.blocks.some((b) => b?.type === 'thinking' && b.thinking)) {
            thinkingStartedAt = Date.now()
          }
          if (
            thinkingStartedAt !== null &&
            thinkingFinishedAt === null &&
            snapshot.blocks.some((b) => b?.type === 'text' && b.text)
          ) {
            thinkingFinishedAt = Date.now()
          }
          setStreaming({ conversationId, messageId: assistantMessage.id, snapshot })
        }
        if (snapshot.error) throw new Error(snapshot.error)
      } catch (error) {
        const aborted = controller.signal.aborted
        snapshot = { ...snapshot, error: aborted ? undefined : (error as Error)?.message || String(error) }
      } finally {
        const blocks = finalizeBlocks(snapshot)
        const aborted = controller.signal.aborted
        const thinkingMs =
          thinkingStartedAt !== null ? Math.max(1, (thinkingFinishedAt ?? Date.now()) - thinkingStartedAt) : undefined
        setConversations((prev) =>
          prev.map((conversation) => {
            if (conversation.id !== conversationId) return conversation
            const serverTitle = snapshot.title
            const fallbackTitle = settings.autoTitle && isFirstTurn ? truncateForTitle(titleFallback) : null
            return {
              ...conversation,
              title: conversation.title ?? serverTitle ?? fallbackTitle ?? null,
              hasTitle: conversation.hasTitle || Boolean(serverTitle),
              updatedAt: Date.now(),
              messages: conversation.messages.map((message) =>
                message.id === assistantMessage.id
                  ? {
                      ...message,
                      blocks,
                      stopReason: snapshot.stopReason ?? null,
                      usage: snapshot.usage,
                      model: snapshot.model ?? settings.model,
                      thinkingMs,
                      interrupted: aborted || undefined,
                      error: snapshot.error,
                    }
                  : message
              ),
            }
          })
        )
        setStreaming(null)
        abortRef.current = null
      }
    },
    [settings]
  )

  const handleSend = useCallback(
    (text: string) => {
      const trimmed = text.trim()
      stopReadAloud()
      if (!trimmed || streaming) return
      if (!settings.apiKey.trim()) {
        setShowSettings(true)
        return
      }
      const now = Date.now()
      let conversation = activeConversation
      if (!conversation) {
        const created: Conversation = {
          id: newId(),
          title: null,
          hasTitle: false,
          messages: [],
          createdAt: now,
          updatedAt: now,
          // 新对话草稿里选的搭档落到新建会话上
          copilotId: pendingCopilotId,
          copilotPinned: pendingCopilotPinned || undefined,
        }
        conversation = created
        setConversations((prev) => [created, ...prev])
        setActiveId(created.id)
      }
      const targetConversation = conversation
      const isFirstTurn = !targetConversation.hasTitle && targetConversation.messages.length === 0
      const readyAttachments = pendingAttachments.filter(
        (attachment) => attachment.status === 'uploaded' && Boolean(attachment.fileId)
      )
      const userMessage: ChatMessage = {
        id: newId(),
        role: 'user',
        createdAt: now,
        blocks: [{ type: 'text', text: trimmed, citations: [] }],
        attachments: readyAttachments.length > 0 ? readyAttachments : undefined,
        reminder: settings.sendReminder
          ? buildLatestReminder({
              location: settings.location,
              platform: settings.platformLabel,
              language: reminderLanguageName(settings.language),
            })
          : undefined,
      }
      // 审查搭档：本轮请求带上 system；除「保持」外发送后即摘除（一条一用）
      const copilotResolution = resolveCopilotForRequest(targetConversation, copilots)
      // 附件已随消息发出，清空待发送区
      setPendingAttachments([])
      setComposerNotice(null)
      fileRefs.current.clear()
      setPendingCopilotId(undefined)
      setPendingCopilotPinned(false)
      void runCompletion({
        conversationId: targetConversation.id,
        baseMessages: [...targetConversation.messages, userMessage],
        isFirstTurn,
        titleFallback: trimmed,
        system: copilotResolution.system,
      })
      if (Object.keys(copilotResolution.patch).length > 0) {
        setConversations((prev) =>
          prev.map((item) => (item.id === targetConversation.id ? { ...item, ...copilotResolution.patch } : item))
        )
      }
    },
    [
      activeConversation,
      copilots,
      pendingAttachments,
      pendingCopilotId,
      pendingCopilotPinned,
      runCompletion,
      settings,
      streaming,
    ]
  )

  const handleRegenerate = useCallback(() => {
    stopReadAloud()
    if (streaming || !activeConversation) return
    const messages = [...activeConversation.messages]
    while (messages.length > 0 && messages[messages.length - 1].role === 'assistant') messages.pop()
    if (messages.length === 0) return
    const lastUser = messages[messages.length - 1]
    const copilotResolution = resolveCopilotForRequest(activeConversation, copilots)
    void runCompletion({
      conversationId: activeConversation.id,
      baseMessages: messages,
      isFirstTurn: false,
      titleFallback: userTextOf(lastUser),
      system: copilotResolution.system,
    })
    if (Object.keys(copilotResolution.patch).length > 0) {
      setConversations((prev) =>
        prev.map((item) => (item.id === activeConversation.id ? { ...item, ...copilotResolution.patch } : item))
      )
    }
  }, [activeConversation, copilots, runCompletion, streaming])

  const handleStop = useCallback(() => {
    stopReadAloud()
    abortRef.current?.abort()
  }, [])

  const handleSelectCopilot = useCallback(
    (copilot?: CopilotDetail) => {
      if (activeConversation) {
        setConversations((prev) =>
          prev.map((item) =>
            item.id === activeConversation.id
              ? {
                  ...item,
                  copilotId: copilot?.id,
                  copilotPinned: copilot ? item.copilotPinned : undefined,
                }
              : item
          )
        )
        return
      }
      setPendingCopilotId(copilot?.id)
      if (!copilot) setPendingCopilotPinned(false)
    },
    [activeConversation]
  )

  const handleToggleCopilotPinned = useCallback(() => {
    if (activeConversation) {
      setConversations((prev) =>
        prev.map((item) =>
          item.id === activeConversation.id ? { ...item, copilotPinned: !item.copilotPinned } : item
        )
      )
      return
    }
    if (pendingCopilotId) setPendingCopilotPinned((value) => !value)
  }, [activeConversation, pendingCopilotId])

  const handleNewConversation = useCallback(() => {
    stopReadAloud()
    setActiveId(null)
    setPendingCopilotId(undefined)
    setPendingCopilotPinned(false)
  }, [])

  const handleSelectConversation = useCallback((id: string) => {
    stopReadAloud()
    setPendingCopilotId(undefined)
    setPendingCopilotPinned(false)
    setActiveId(id)
  }, [])

  const handleDeleteConversation = useCallback((id: string) => {
    stopReadAloud()
    setConversations((prev) => prev.filter((conversation) => conversation.id !== id))
    setActiveId((prev) => (prev === id ? null : prev))
  }, [])

  /** 朗读失败：needApiKey 时直接打开设置，其余用顶部轻提示展示 */
  const handleTtsError = useCallback(
    (key: string) => {
      if (key === 'needApiKey') {
        setShowSettings(true)
        showToast(t('needApiKey'))
        return
      }
      showToast(t(key))
    },
    [showToast, t]
  )

  const canRegenerate = Boolean(activeConversation?.messages.some((message) => message.role === 'assistant'))

  // 嵌入主窗口时：把会话列表 / 当前会话 / 搜索结果数 / 面板状态同步给父窗口（主应用侧栏据此渲染「对话」列表）
  useEffect(() => {
    if (!isEmbedded) return
    try {
      window.parent?.postMessage(
        {
          type: 'deepseek-chatbot:state',
          conversations: conversations.map((conversation) => ({
            id: conversation.id,
            title: conversation.title,
            createdAt: conversation.createdAt,
            updatedAt: conversation.updatedAt,
          })),
          activeId: activeConversation?.id ?? null,
          sourceCount: sources.length,
          panelOpen,
        },
        '*'
      )
    } catch {
      // ignore
    }
  }, [isEmbedded, conversations, activeConversation, sources.length, panelOpen])

  // 嵌入主窗口时：接收主应用（侧栏「新对话/会话项」、页面头部按钮）发来的命令 + 审查搭档同步
  useEffect(() => {
    if (!isEmbedded) return
    const onMessage = (event: MessageEvent) => {
      const data = event.data as {
        type?: string
        action?: string
        id?: string
        copilots?: unknown
      } | null
      if (!data || typeof data !== 'object') return
      if (data.type === 'deepseek-chatbot:copilots') {
        // 主应用发来「我的搭档」（内置 + 自定义）；只收白名单字段
        const incoming = Array.isArray(data.copilots) ? data.copilots : []
        const list: CopilotDetail[] = []
        for (const raw of incoming) {
          const item = raw as Partial<CopilotDetail> | null
          if (item && typeof item.id === 'string' && typeof item.name === 'string' && typeof item.prompt === 'string') {
            list.push({ id: item.id, name: item.name, prompt: item.prompt })
          }
        }
        if (list.length > 0) setCopilots(list)
        return
      }
      if (data.type !== 'deepseek-chatbot:command') return
      if (data.action === 'new') {
        handleNewConversation()
      } else if (data.action === 'select' && typeof data.id === 'string') {
        handleSelectConversation(data.id)
      } else if (data.action === 'delete' && typeof data.id === 'string') {
        handleDeleteConversation(data.id)
      } else if (data.action === 'toggle-panel') {
        setPanelOpen((v) => !v)
      } else if (data.action === 'open-settings') {
        setShowSettings(true)
      }
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [isEmbedded, handleNewConversation, handleDeleteConversation, handleSelectConversation])

  return (
    <div className={`app${isEmbedded ? ' embedded' : ''}`}>
      {!isEmbedded ? (
        <ConversationList
          conversations={conversations}
          activeId={activeConversation?.id ?? null}
          t={t}
          onSelect={handleSelectConversation}
          onNew={handleNewConversation}
          onDelete={handleDeleteConversation}
          onOpenSettings={() => setShowSettings(true)}
        />
      ) : null}
      <main className="chat">
        {!isEmbedded ? (
          <header className="chat-header">
            <div className="chat-title">{activeConversation?.title || t('untitled')}</div>
            <div className="chat-header-actions">
              {sources.length > 0 ? (
                <button
                  type="button"
                  className={`icon-button${panelOpen ? ' active' : ''}`}
                  title={t('searchPanelTitle')}
                  onClick={() => setPanelOpen((v) => !v)}
                >
                  <IconGlobe size={17} />
                </button>
              ) : null}
            </div>
          </header>
        ) : null}
        <MessageList
          messages={activeConversation?.messages ?? []}
          streaming={streaming ? { messageId: streaming.messageId, snapshot: streaming.snapshot } : null}
          t={t}
          canRegenerate={canRegenerate}
          onRegenerate={handleRegenerate}
          onOpenSource={openSourcePanel}
          searchPanelOpen={panelOpen}
          ttsApiKey={settings.apiKey}
          ttsApiOrigin={settings.apiOrigin}
          ttsVoice={settings.ttsVoice}
          onTtsError={handleTtsError}
        />
        <Composer
          t={t}
          settings={settings}
          streaming={Boolean(streaming)}
          attachments={pendingAttachments}
          notice={composerNotice}
          copilots={copilots}
          copilotId={activeCopilotId}
          copilotPinned={activeCopilotPinned}
          onSelectCopilot={handleSelectCopilot}
          onToggleCopilotPinned={handleToggleCopilotPinned}
          onSend={handleSend}
          onStop={handleStop}
          onToggle={patchSettings}
          onAttachFiles={handleAttachFiles}
          onRemoveAttachment={handleRemoveAttachment}
          onRetryAttachment={handleRetryAttachment}
        />
      </main>
      <SourcePanel
        open={panelOpen}
        items={sources}
        activeUrl={activeSourceUrl}
        t={t}
        onClose={() => setPanelOpen(false)}
      />
      {showSettings ? (
        <SettingsModal settings={settings} onChange={patchSettings} onClose={() => setShowSettings(false)} t={t} />
      ) : null}
      {toast ? (
        <div className="app-toast" role="status">
          {toast}
        </div>
      ) : null}
    </div>
  )
}
