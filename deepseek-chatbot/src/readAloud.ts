/**
 * 「朗读回答」播放器（对齐官方 chat-demo 的 readAloud）
 *
 * - 同一时间只读一条回复；再点同一条 = 停止
 * - 请求 TTS 的裸 PCM 流（24 kHz / 16-bit LE / 单声道），边收边用 AudioContext 按顺序排程播放，首帧到达即出声
 * - 长文本按 splitTextForTts 切块，顺序请求并接在同一个 AudioContext 时间轴上（听感连续）
 * - 状态：loading（已请求、未出声）→ playing → 结束回到 idle
 */
import { useSyncExternalStore } from 'react'
import { pcm16ToFloat32, splitTextForTts, synthesizeSpeech, TTS_SAMPLE_RATE, type TtsVoice } from './api/tts'

export type ReadAloudStatus = 'idle' | 'loading' | 'playing'

export interface ReadAloudState {
  /** 正在朗读的回复 id */
  messageId: string | null
  status: ReadAloudStatus
}

let state: ReadAloudState = { messageId: null, status: 'idle' }
const listeners = new Set<() => void>()

function setState(next: ReadAloudState): void {
  state = next
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function getReadAloudState(): ReadAloudState {
  return state
}

/** React hook：按钮据此显示 idle / loading / playing */
export function useReadAloudState(): ReadAloudState {
  return useSyncExternalStore(subscribe, getReadAloudState, getReadAloudState)
}

interface CurrentPlayback {
  controller: AbortController
  context: AudioContext
}

let current: CurrentPlayback | null = null

/** 首帧前多缓冲一点，减少网络抖动造成的断续 */
const START_DELAY = 0.1

function finish(controller: AbortController): void {
  if (current?.controller !== controller) return
  const context = current.context
  current = null
  void context.close().catch(() => {
    // 关闭失败忽略
  })
  setState({ messageId: null, status: 'idle' })
}

/** 停止当前朗读（发送、停止生成、切换会话等场景调用） */
export function stopReadAloud(): void {
  if (!current) return
  const { controller } = current
  controller.abort()
  finish(controller)
}

export interface ToggleReadAloudOptions {
  messageId: string
  text: string
  apiKey: string
  apiOrigin: string
  voice: TtsVoice
  /** 失败时回调 i18n key（needApiKey / ttsUnavailable / ttsAuthFailed / ttsRateLimited / ttsFailed） */
  onError?: (key: string) => void
}

/**
 * 开始朗读一条回复的正文；同一条正在朗读时调用等于停止。
 * 必须在点击事件中同步调用：AudioContext 需要用户手势才能出声。
 */
export function toggleReadAloud(options: ToggleReadAloudOptions): void {
  const { messageId, text, apiKey, apiOrigin, voice, onError } = options
  const readingId = state.messageId
  stopReadAloud()
  if (readingId === messageId) return

  if (!apiKey.trim()) {
    onError?.('needApiKey')
    return
  }

  const chunks = splitTextForTts(text, { voice })
  if (chunks.length === 0) {
    onError?.('ttsUnavailable')
    return
  }

  const AudioContextCtor = typeof window !== 'undefined' ? window.AudioContext : undefined
  if (!AudioContextCtor) {
    onError?.('ttsFailed')
    return
  }

  let context: AudioContext
  try {
    context = new AudioContextCtor({ sampleRate: TTS_SAMPLE_RATE })
  } catch {
    onError?.('ttsFailed')
    return
  }
  void context.resume().catch(() => {
    // 某些环境不允许自动 resume，后续用户点击/调度仍会尝试
  })

  const controller = new AbortController()
  current = { controller, context }
  setState({ messageId, status: 'loading' })

  void (async () => {
    let nextTime = 0
    let lastSource: AudioBufferSourceNode | null = null
    let receivedSamples = 0
    let rest = new Uint8Array(0)

    try {
      for (const chunk of chunks) {
        if (controller.signal.aborted) return
        const stream = await synthesizeSpeech({
          apiKey,
          apiOrigin,
          text: chunk,
          voice,
          signal: controller.signal,
        })
        const reader = stream.getReader()
        const onAbort = () => {
          void reader.cancel().catch(() => {
            // ignore
          })
        }
        controller.signal.addEventListener('abort', onAbort, { once: true })
        try {
          for (;;) {
            const { done, value } = await reader.read()
            if (done) break
            if (!value || value.length === 0) continue
            const bytes = new Uint8Array(rest.length + value.length)
            bytes.set(rest)
            bytes.set(value, rest.length)
            const samples = pcm16ToFloat32(bytes)
            // 奇数字节留到下一段（跨块也保留）
            rest = bytes.slice(samples.length * 2)
            if (samples.length === 0) continue
            receivedSamples += samples.length

            const buffer = context.createBuffer(1, samples.length, TTS_SAMPLE_RATE)
            buffer.copyToChannel(samples, 0)
            const source = context.createBufferSource()
            source.buffer = buffer
            source.connect(context.destination)
            // 网络慢于播放时从当前时间续上，不补播过去的时间；首帧留 START_DELAY 缓冲
            nextTime = Math.max(nextTime, context.currentTime + (lastSource ? 0 : START_DELAY))
            source.start(nextTime)
            nextTime += buffer.duration
            lastSource = source
            if (state.status === 'loading') {
              setState({ messageId, status: 'playing' })
            }
          }
        } finally {
          controller.signal.removeEventListener('abort', onAbort)
          try {
            reader.releaseLock()
          } catch {
            // ignore
          }
        }
      }

      if (controller.signal.aborted) return
      if (receivedSamples === 0) {
        finish(controller)
        onError?.('ttsUnavailable')
        return
      }
      if (lastSource) {
        lastSource.onended = () => finish(controller)
      } else {
        finish(controller)
      }
    } catch (error) {
      if (controller.signal.aborted) return
      finish(controller)
      const key = (error as { code?: string })?.code
      if (key) onError?.(key)
      else if ((error as Error)?.name !== 'AbortError') onError?.('ttsFailed')
    }
  })()
}
