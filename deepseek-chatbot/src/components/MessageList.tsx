/** 消息列表（DeepSeek 风格：右对齐用户气泡 + 思考/搜索/浏览/正文 分组渲染） */
import { useEffect, useRef, useState } from 'react'
import type { StreamSnapshot } from '../api/blockBuilder'
import { userTextOf } from '../api/history'
import type { AnswerTextBlock } from '../answerMarkdown'
import type { ChatMessage, TtsVoice, Usage } from '../types'
import { formatFileSize } from '../utils'
import { AnswerView, groupBlocksForRender } from './BlockView'
import FileTypeIcon from './FileTypeIcon'
import ReadAloudButton from './ReadAloudButton'
import ThinkingProcess from './ThinkingProcess'
import { IconCheck, IconCopy, IconImage } from './icons'

interface StreamingView {
  messageId: string
  snapshot: StreamSnapshot
}

interface MessageListProps {
  messages: ChatMessage[]
  streaming: StreamingView | null
  t: (key: string) => string
  canRegenerate: boolean
  onRegenerate: () => void
  onOpenSource?: (url?: string) => void
  /** 右侧「搜索结果」面板是否打开（用于搜索胶囊的激活态） */
  searchPanelOpen?: boolean
  /** 朗读（TTS）配置：沿用模块设置里的 API Key / API 地址 / 音色 */
  ttsApiKey: string
  ttsApiOrigin: string
  ttsVoice: TtsVoice
  onTtsError: (key: string) => void
}

function formatUsage(usage: Usage | undefined, t: (key: string) => string): string {
  if (!usage) return ''
  const parts: string[] = []
  if (typeof usage.input_tokens === 'number') parts.push(`${t('usageInput')} ${usage.input_tokens}`)
  if (typeof usage.output_tokens === 'number') parts.push(`${t('usageOutput')} ${usage.output_tokens}`)
  if (typeof usage.cache_read_input_tokens === 'number' && usage.cache_read_input_tokens > 0) {
    parts.push(`${t('usageCache')} ${usage.cache_read_input_tokens}`)
  }
  return parts.join(' · ')
}

function CopyButton({ text, t }: { text: string; t: (key: string) => string }) {
  const [copied, setCopied] = useState(false)
  if (!text.trim()) return null
  return (
    <button
      type="button"
      className="icon-button copy-button"
      title={copied ? t('copied') : t('copy')}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text)
          setCopied(true)
          setTimeout(() => setCopied(false), 1500)
        } catch {
          // 剪贴板不可用时忽略
        }
      }}
    >
      {copied ? <IconCheck size={15} /> : <IconCopy size={15} />}
    </button>
  )
}

function UserMessageView({ message, t }: { message: ChatMessage; t: (key: string) => string }) {
  const text = userTextOf(message)
  const attachments = message.attachments ?? []
  const images = attachments.filter((attachment) => attachment.kind === 'image')
  const files = attachments.filter((attachment) => attachment.kind !== 'image')
  return (
    <div className="message message-user">
      {/* 图片附件：直接渲染缩略图（对齐 DeepSeek web 端） */}
      {images.length > 0 ? (
        <div className="user-images">
          {images.map((attachment) =>
            attachment.previewUrl ? (
              <img
                key={attachment.id}
                className="user-image-preview"
                src={attachment.previewUrl}
                alt={attachment.name}
                title={`${attachment.name} · ${formatFileSize(attachment.size)}`}
              />
            ) : (
              <span key={attachment.id} className="user-attachment" title={attachment.name}>
                <IconImage size={13} />
                <span className="user-attachment-name">{attachment.name}</span>
                <em>{formatFileSize(attachment.size)}</em>
              </span>
            )
          )}
        </div>
      ) : null}
      {/* 文档附件：文件类型徽标 + 文件名 + 大小 */}
      {files.length > 0 ? (
        <div className="user-attachments">
          {files.map((attachment) => (
            <span key={attachment.id} className="user-attachment" title={attachment.name}>
              <FileTypeIcon filename={attachment.name} size={18} />
              <span className="user-attachment-name">{attachment.name}</span>
              <em>{formatFileSize(attachment.size)}</em>
            </span>
          ))}
        </div>
      ) : null}
      <div className="bubble">{text}</div>
      <div className="message-actions">
        <CopyButton text={text} t={t} />
      </div>
    </div>
  )
}

export default function MessageList({
  messages,
  streaming,
  t,
  canRegenerate,
  onRegenerate,
  onOpenSource,
  searchPanelOpen,
  ttsApiKey,
  ttsApiOrigin,
  ttsVoice,
  onTtsError,
}: MessageListProps) {
  const bottomRef = useRef<HTMLDivElement>(null)

  // 流式期间自动跟随底部
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ block: 'end' })
  }, [messages.length, streaming?.snapshot])

  if (messages.length === 0) {
    return (
      <div className="message-list empty">
        <div className="empty-card">
          <h2>{t('emptyHint')}</h2>
          <p>{t('emptyHintSub')}</p>
        </div>
      </div>
    )
  }

  return (
    <div className="message-list">
      {messages.map((message) => {
        if (message.role === 'user') {
          return <UserMessageView key={message.id} message={message} t={t} />
        }

        const isStreamingThis = streaming?.messageId === message.id
        const snapshot = isStreamingThis ? streaming.snapshot : null
        const blocks = snapshot ? snapshot.blocks.filter(Boolean) : message.blocks
        const stopReason = snapshot ? snapshot.stopReason : message.stopReason
        const usage = snapshot ? snapshot.usage : message.usage
        const model = snapshot?.model || message.model
        const isRefusal = stopReason === 'refusal'
        const isLast = message === messages[messages.length - 1]
        const showRegenerate = isLast && !snapshot && canRegenerate
        const thinkingSeconds = message.thinkingMs ? message.thinkingMs / 1000 : undefined
        const items = groupBlocksForRender(blocks)
        // 思考 / 搜索 / 浏览 → 一个「已思考（用时 X 秒）」时间线；正文单独渲染
        const processItems = items.filter((item) => item.kind !== 'block' || item.block.type !== 'text')
        const answerBlocks = items
          .filter((item) => item.kind === 'block' && item.block.type === 'text')
          .map((item) => (item as { kind: 'block'; block: AnswerTextBlock }).block)
        const answerText = message.blocks
          .filter((block) => block.type === 'text')
          .map((block) => (block as { text: string }).text)
          .join('\n\n')

        return (
          <div key={message.id} className="message message-assistant">
            <div className="assistant-body">
              {isRefusal ? (
                <div className="block-refusal">{t('refusal')}</div>
              ) : (
                <>
                  {processItems.length > 0 ? (
                    <ThinkingProcess
                      items={processItems}
                      t={t}
                      seconds={thinkingSeconds}
                      searchPanelOpen={searchPanelOpen}
                      onOpenSource={onOpenSource}
                    />
                  ) : null}
                  {answerBlocks.length > 0 ? (
                    <AnswerView blocks={answerBlocks} onOpenSource={onOpenSource} />
                  ) : null}
                </>
              )}

              {message.error ? (
                <div className="block-error">
                  <strong>{t('errorLabel')}：</strong>
                  {message.error}
                </div>
              ) : null}

              {message.interrupted && !snapshot ? <div className="hint-line">{t('interrupted')}</div> : null}

              <div className="message-footer">
                <span className="footer-meta">
                  {model ? `model: ${model}` : ''}
                  {usage ? `${model ? ' · ' : ''}${formatUsage(usage, t)}` : ''}
                </span>
                {!snapshot ? <CopyButton text={answerText} t={t} /> : null}
                {!snapshot && !isRefusal ? (
                  <ReadAloudButton
                    messageId={message.id}
                    text={answerText}
                    t={t}
                    apiKey={ttsApiKey}
                    apiOrigin={ttsApiOrigin}
                    voice={ttsVoice}
                    onError={onTtsError}
                  />
                ) : null}
                {showRegenerate ? (
                  <button type="button" className="link-button" onClick={onRegenerate}>
                    {t('regenerate')}
                  </button>
                ) : null}
              </div>
            </div>
          </div>
        )
      })}
      <div ref={bottomRef} />
    </div>
  )
}
