/** 朗读按钮（对齐官方 chat-demo 的 ReadAloudButton）：未朗读=播放图标，加载/播放=跳动条（点击停止） */
import type { TtsVoice } from '../api/tts'
import { toggleReadAloud, useReadAloudState } from '../readAloud'
import { IconSpeaker } from './icons'

interface ReadAloudButtonProps {
  messageId: string
  text: string
  t: (key: string) => string
  apiKey: string
  apiOrigin: string
  voice: TtsVoice
  onError?: (key: string) => void
}

export default function ReadAloudButton({
  messageId,
  text,
  t,
  apiKey,
  apiOrigin,
  voice,
  onError,
}: ReadAloudButtonProps) {
  const state = useReadAloudState()
  const active = state.messageId === messageId && state.status !== 'idle'
  if (!text.trim()) return null
  const label = active ? t('ttsStop') : t('ttsPlay')
  return (
    <button
      type="button"
      className={`icon-button read-aloud-button${active ? ' active' : ''}`}
      data-deepseek-read-aloud={messageId}
      data-status={active ? state.status : 'idle'}
      title={label}
      aria-label={label}
      aria-pressed={active}
      onClick={() => toggleReadAloud({ messageId, text, apiKey, apiOrigin, voice, onError })}
    >
      {active ? <ReadingBars /> : <IconSpeaker size={15} />}
    </button>
  )
}

/** 加载/朗读中的跳动音量条（纯 CSS 动画） */
function ReadingBars() {
  return (
    <span className="reading-bars" aria-hidden="true">
      <span />
      <span />
      <span />
    </span>
  )
}
