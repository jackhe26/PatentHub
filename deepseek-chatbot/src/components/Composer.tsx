/** 输入区（DeepSeek 风格）：圆角输入卡 + 审查搭档 `/` 选择 + 深度思考/智能搜索胶囊 + 回形针 + 圆形发送按钮 */
import type React from 'react'
import { useEffect, useRef, useState } from 'react'
import { SUPPORTED_ATTACHMENT_ACCEPT } from '../api/files'
import type { CopilotDetail } from '../copilots/types'
import type { ChatAttachment, Settings } from '../types'
import { formatFileSize } from '../utils'
import FileTypeIcon from './FileTypeIcon'
import {
  IconArrowUp,
  IconClip,
  IconClose,
  IconGlobe,
  IconImage,
  IconLink,
  IconPin,
  IconSpark,
  IconStop,
} from './icons'
import SlashCopilotMenu from './slash-copilot/SlashCopilotMenu'
import type { CopilotCandidate } from './slash-copilot/match'
import { useSlashCommand } from './slash-copilot/useSlashCommand'

interface ComposerProps {
  t: (key: string) => string
  settings: Settings
  streaming: boolean
  attachments: ChatAttachment[]
  notice: string | null
  /** 可用的审查搭档（内置 / 主窗口同步的「我的搭档」） */
  copilots: CopilotDetail[]
  /** 当前会话（或新对话草稿）挂载的搭档 id */
  copilotId?: string
  /** 搭档是否「保持到会话结束」 */
  copilotPinned: boolean
  onSelectCopilot: (copilot?: CopilotDetail) => void
  onToggleCopilotPinned: () => void
  onSend: (text: string) => void
  onStop: () => void
  onToggle: (patch: Partial<Settings>) => void
  onAttachFiles: (files: File[]) => void
  onRemoveAttachment: (id: string) => void
  onRetryAttachment: (id: string) => void
}

export default function Composer({
  t,
  settings,
  streaming,
  attachments,
  notice,
  copilots,
  copilotId,
  copilotPinned,
  onSelectCopilot,
  onToggleCopilotPinned,
  onSend,
  onStop,
  onToggle,
  onAttachFiles,
  onRemoveAttachment,
  onRetryAttachment,
}: ComposerProps) {
  const [text, setText] = useState('')
  const [dragOver, setDragOver] = useState(false)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const slash = useSlashCommand(copilots, text)

  const selectedCopilot = copilots.find((copilot) => copilot.id === copilotId)
  const selectedCopilotIndex = selectedCopilot
    ? copilots.findIndex((copilot) => copilot.id === selectedCopilot.id) + 1
    : 0

  const uploading = attachments.some((attachment) => attachment.status === 'uploading')
  const canSend = Boolean(text.trim()) && !streaming && !uploading

  /** 选中搭档：删掉 `/query`、静默挂载（不发送）；手动唤起（点 Chip）时不动文本 */
  const applySlashCopilot = (candidate: CopilotCandidate) => {
    const caret = textareaRef.current?.selectionStart ?? text.length
    const remaining = slash.manual ? { text, cursor: caret } : slash.buildRemaining(text, caret)
    slash.close()
    setText(remaining.text)
    onSelectCopilot(candidate.copilot)
    requestAnimationFrame(() => {
      const node = textareaRef.current
      if (!node) return
      node.focus()
      const pos = Math.min(remaining.cursor, node.value.length)
      node.setSelectionRange(pos, pos)
    })
  }

  /** 点击输入区外收起面板（手动唤起时没有 /query 可锚定） */
  useEffect(() => {
    if (!slash.open) return
    const onPointerDown = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null
      if (!target || target.closest('.composer')) return
      slash.close()
    }
    document.addEventListener('mousedown', onPointerDown)
    return () => document.removeEventListener('mousedown', onPointerDown)
  }, [slash.open, slash.close])

  const submit = () => {
    // 面板开着点发送：先应用当前高亮搭档并停下，避免把 `/xx` 当文本发出去
    if (slash.open) {
      const target = slash.results[slash.activeIndex] ?? slash.results[0]
      if (target) {
        applySlashCopilot(target)
        return
      }
      slash.close()
    }
    if (!canSend) return
    onSend(text)
    setText('')
  }

  const handleKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing) return
    if (slash.open) {
      if (event.key === 'ArrowDown') {
        event.preventDefault()
        slash.moveActive(1)
        return
      }
      if (event.key === 'ArrowUp') {
        event.preventDefault()
        slash.moveActive(-1)
        return
      }
      if (event.key === 'Escape') {
        event.preventDefault()
        slash.close()
        return
      }
      if (event.key === 'Enter' && !event.shiftKey) {
        event.preventDefault()
        const target = slash.results[slash.activeIndex] ?? slash.results[0]
        if (target) applySlashCopilot(target)
        else slash.close()
        return
      }
    }
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault()
      submit()
    }
  }

  const pickFiles = (event: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? [])
    if (files.length > 0) onAttachFiles(files)
    event.target.value = ''
  }

  const handlePaste = (event: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const files = Array.from(event.clipboardData?.files ?? [])
    if (files.length > 0) onAttachFiles(files)
  }

  const handleDrop = (event: React.DragEvent) => {
    event.preventDefault()
    setDragOver(false)
    const files = Array.from(event.dataTransfer?.files ?? [])
    if (files.length > 0) onAttachFiles(files)
  }

  return (
    <footer
      className={`composer-wrap${dragOver ? ' drag-over' : ''}`}
      onDragOver={(event) => {
        event.preventDefault()
        setDragOver(true)
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={handleDrop}
    >
      <div className="composer">
        {slash.open ? (
          <SlashCopilotMenu
            t={t}
            results={slash.results}
            activeIndex={slash.activeIndex}
            selectedId={selectedCopilot?.id}
            onSelect={applySlashCopilot}
            onHover={slash.setActiveIndex}
            onClear={() => {
              slash.close()
              onSelectCopilot(undefined)
              textareaRef.current?.focus()
            }}
          />
        ) : null}
        {selectedCopilot ? (
          <div className="copilot-bar">
            <div className="copilot-chip" data-deepseek-copilot-chip="true">
              <button
                type="button"
                className="copilot-chip-main"
                title={t('changeCopilot')}
                onClick={() => {
                  textareaRef.current?.focus()
                  slash.openPicker()
                }}
              >
                <span className="copilot-index">{selectedCopilotIndex}</span>
                <span className="copilot-chip-name">{selectedCopilot.name}</span>
              </button>
              <button
                type="button"
                className={`copilot-chip-btn${copilotPinned ? ' active' : ''}`}
                title={copilotPinned ? t('unpinCopilot') : t('pinCopilot')}
                aria-pressed={copilotPinned}
                onClick={onToggleCopilotPinned}
              >
                <IconPin size={12} />
              </button>
              <button
                type="button"
                className="copilot-chip-btn"
                title={t('removeCopilot')}
                onClick={() => onSelectCopilot(undefined)}
              >
                <IconClose size={12} />
              </button>
            </div>
          </div>
        ) : null}
        {attachments.length > 0 ? (
          <div className="attachment-bar">
            {attachments.map((attachment) => (
              <div
                key={attachment.id}
                className={`attachment-chip ${attachment.status}`}
                title={attachment.error || attachment.name}
              >
                {attachment.kind === 'image' ? (
                  attachment.previewUrl ? (
                    <img className="attachment-thumb" src={attachment.previewUrl} alt="" />
                  ) : (
                    <IconImage size={14} />
                  )
                ) : (
                  <FileTypeIcon filename={attachment.name} size={18} />
                )}
                <span className="attachment-name">{attachment.name}</span>
                <span className="attachment-meta">
                  {attachment.status === 'uploading' ? t('uploading') : formatFileSize(attachment.size)}
                </span>
                {attachment.status === 'error' ? (
                  <button type="button" className="chip-action" onClick={() => onRetryAttachment(attachment.id)}>
                    {t('retry')}
                  </button>
                ) : null}
                <button
                  type="button"
                  className="chip-action icon-only"
                  title={t('remove')}
                  onClick={() => onRemoveAttachment(attachment.id)}
                >
                  <IconClose size={12} />
                </button>
                {attachment.status === 'error' && attachment.error ? (
                  <span className="attachment-error">{attachment.error}</span>
                ) : null}
              </div>
            ))}
          </div>
        ) : null}

        <textarea
          ref={textareaRef}
          className="composer-input"
          rows={1}
          value={text}
          onChange={(event) => {
            const value = event.target.value
            setText(value)
            slash.sync(value, event.target.selectionStart ?? value.length)
          }}
          onClick={(event) => slash.sync(text, event.currentTarget.selectionStart ?? text.length)}
          onKeyDown={handleKeyDown}
          onPaste={handlePaste}
          placeholder={t('inputPlaceholder')}
        />

        {notice ? <div className="composer-notice">{notice}</div> : null}

        <div className="composer-toolbar">
          <button
            type="button"
            className={`pill-toggle${settings.thinking ? ' active' : ''}`}
            onClick={() => onToggle({ thinking: !settings.thinking })}
          >
            <IconSpark size={15} />
            <span>{t('thinking')}</span>
          </button>
          <button
            type="button"
            className={`pill-toggle${settings.webSearch ? ' active' : ''}`}
            onClick={() => onToggle({ webSearch: !settings.webSearch })}
          >
            <IconGlobe size={15} />
            <span>{t('webSearch')}</span>
          </button>
          <button
            type="button"
            className={`pill-toggle${settings.readUrl ? ' active' : ''}`}
            onClick={() => onToggle({ readUrl: !settings.readUrl })}
          >
            <IconLink size={15} />
            <span>{t('readUrl')}</span>
          </button>
          <button
            type="button"
            className={`pill-toggle${selectedCopilot ? ' active' : ''}`}
            title={t('copilotHint')}
            onClick={() => {
              textareaRef.current?.focus()
              slash.openPicker()
            }}
          >
            <span>/</span>
            <span>{t('copilots')}</span>
          </button>
          <button
            type="button"
            className="icon-button attach-button"
            title={t('attachFile')}
            onClick={() => fileInputRef.current?.click()}
          >
            <IconClip size={18} />
          </button>
          <input ref={fileInputRef} type="file" multiple hidden accept={SUPPORTED_ATTACHMENT_ACCEPT} onChange={pickFiles} />
          <span className="spacer" />
          {streaming ? (
            <button type="button" className="send-button stop" title={t('stop')} onClick={onStop}>
              <IconStop size={16} />
            </button>
          ) : (
            <button type="button" className="send-button" title={t('send')} onClick={submit} disabled={!canSend}>
              <IconArrowUp size={17} />
            </button>
          )}
        </div>
      </div>
      {dragOver ? <div className="drop-hint">{t('attachmentDropHint')}</div> : null}
      <div className="composer-footnote">{t('disclaimer')}</div>
    </footer>
  )
}
