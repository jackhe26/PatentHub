/**
 * DeepSeek 语音合成（TTS）：POST {origin}/v1/tools/tts
 *
 * 文档：https://api-docs.deepseek.com/zh-cn/guides/tts/
 * - 鉴权：Authorization: Bearer <API Key>
 * - 请求体：{ text, voice_id: 'stella' | 'tide', format: 'pcm' | 'wav', filter_markdown }
 * - 响应：音频在响应体中流式返回；pcm = 24 kHz / 16-bit LE / 单声道裸 PCM
 * - 限制：单次 text ≤ 10,000 计费字符（汉字 2、其它 1）、请求体 ≤ 64 KiB、单次音频 ≤ 30 分钟
 * - 错误：400 无文本/内容审核、429 并发超限、503 繁忙、504 超时；音频中途断开按失败处理
 */
import type { TtsVoice } from '../types'

export type { TtsVoice } from '../types'

/** 裸 PCM 参数（服务端固定）：24 kHz、单声道、16-bit 小端 */
export const TTS_SAMPLE_RATE = 24000
export const TTS_MAX_BILLED_CHARS = 10000
export const TTS_MAX_BODY_BYTES = 64 * 1024
/** 默认单块上限（留 10% 余量：标点/转义等） */
export const TTS_DEFAULT_CHUNK_BILLED_CHARS = 9000
/** 默认单块 JSON body 目标上限（留余量） */
export const TTS_DEFAULT_CHUNK_BODY_BYTES = 60 * 1024

export function ttsEndpoint(apiOrigin: string): string {
  return `${apiOrigin.replace(/\/+$/, '')}/v1/tools/tts`
}

function isCjk(codePoint: number): boolean {
  return (
    (codePoint >= 0x3400 && codePoint <= 0x4dbf) ||
    (codePoint >= 0x4e00 && codePoint <= 0x9fff) ||
    (codePoint >= 0xf900 && codePoint <= 0xfaff) ||
    (codePoint >= 0x20000 && codePoint <= 0x2ebef) ||
    (codePoint >= 0x2f800 && codePoint <= 0x2fa1f)
  )
}

/** 计费字符数：汉字 2，英文字母/数字/空格/标点等其它字符 1 */
export function ttsBillingLength(text: string): number {
  let count = 0
  for (const char of text ?? '') {
    const codePoint = char.codePointAt(0) ?? 0
    count += isCjk(codePoint) ? 2 : 1
  }
  return count
}

export interface TtsRequestBody {
  text: string
  voice_id: TtsVoice
  format: 'pcm' | 'wav'
  filter_markdown: boolean
}

export function buildTtsRequestBody(text: string, voice: TtsVoice, format: 'pcm' | 'wav' = 'pcm'): TtsRequestBody {
  return { text, voice_id: voice, format, filter_markdown: true }
}

export interface SplitTtsOptions {
  voice?: TtsVoice
  maxBilledChars?: number
  maxBodyBytes?: number
}

/** 按「句子/段落」切分（delimiter 仍留在前一段末尾） */
function splitIntoSentences(text: string): string[] {
  const units = text.match(/[^。！？!?；;\n]+[。！？!?；;\n]*/g)
  return units && units.length > 0 ? units : [text]
}

/**
 * 把长文本切成多个 TTS 请求块：
 * - 每块计费字符 ≤ maxBilledChars（默认 9000，文档上限 10000）
 * - 每块 JSON body ≤ maxBodyBytes（默认 60 KiB，文档上限 64 KiB）
 * - 优先按段落/句子边界切；单个句子过长时按字符硬切
 */
export function splitTextForTts(text: string, options: SplitTtsOptions = {}): string[] {
  const voice = options.voice ?? 'stella'
  const maxBilledChars = Math.min(options.maxBilledChars ?? TTS_DEFAULT_CHUNK_BILLED_CHARS, TTS_MAX_BILLED_CHARS)
  const maxBodyBytes = Math.min(options.maxBodyBytes ?? TTS_DEFAULT_CHUNK_BODY_BYTES, TTS_MAX_BODY_BYTES)
  const encoder = new TextEncoder()
  const bodyBytes = (chunk: string) => encoder.encode(JSON.stringify(buildTtsRequestBody(chunk, voice))).length
  const fits = (chunk: string) => ttsBillingLength(chunk) <= maxBilledChars && bodyBytes(chunk) <= maxBodyBytes

  const source = (text ?? '').replace(/\r\n/g, '\n').trim()
  if (!source) return []
  if (fits(source)) return [source]

  const chunks: string[] = []
  let current = ''
  const flush = () => {
    const trimmed = current.trim()
    if (trimmed) chunks.push(trimmed)
    current = ''
  }

  for (const unit of splitIntoSentences(source)) {
    if (!unit) continue
    if (fits(current + unit)) {
      current += unit
      continue
    }
    flush()
    if (fits(unit)) {
      current = unit
      continue
    }
    // 单个句子超限：按能放入的最大前缀二分硬切
    let start = 0
    while (start < unit.length) {
      let low = start + 1
      let high = unit.length
      let best = start + 1
      while (low <= high) {
        const mid = (low + high) >> 1
        if (fits(unit.slice(start, mid))) {
          best = mid
          low = mid + 1
        } else {
          high = mid - 1
        }
      }
      const part = unit.slice(start, best).trim()
      if (part) chunks.push(part)
      start = best
    }
  }
  flush()
  return chunks
}

export class TtsError extends Error {
  code: string
  status?: number
  detail?: string

  constructor(code: string, status?: number, detail?: string) {
    super(detail ? `${code}: ${detail}` : code)
    this.name = 'TtsError'
    this.code = code
    this.status = status
    this.detail = detail
  }
}

/** HTTP 状态码 → i18n 文案 key（400 表示这段正文服务端无法合成，与其它失败区分） */
export function ttsErrorKeyForStatus(status?: number): string {
  if (status === 400) return 'ttsUnavailable'
  if (status === 401 || status === 402 || status === 403) return 'ttsAuthFailed'
  if (status === 429) return 'ttsRateLimited'
  return 'ttsFailed'
}

export function describeTtsError(error: unknown): string {
  if (error instanceof TtsError) return error.code
  if ((error as Error)?.name === 'AbortError') return ''
  return 'ttsFailed'
}

export interface SynthesizeSpeechParams {
  apiKey: string
  apiOrigin: string
  text: string
  voice: TtsVoice
  signal?: AbortSignal
}

/** 请求整段 TTS（format=pcm），返回音频字节流（首帧到达即开始返回） */
export async function synthesizeSpeech(params: SynthesizeSpeechParams): Promise<ReadableStream<Uint8Array>> {
  const { apiKey, apiOrigin, text, voice, signal } = params
  if (!apiKey.trim()) throw new TtsError('needApiKey')

  let response: Response
  try {
    response = await fetch(ttsEndpoint(apiOrigin), {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey.trim()}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(buildTtsRequestBody(text, voice)),
      signal,
    })
  } catch (error) {
    if ((error as Error)?.name === 'AbortError') throw error
    throw new TtsError('ttsFailed', undefined, (error as Error)?.message || 'network error')
  }

  if (!response.ok) {
    const detail = await response.text().catch(() => '')
    throw new TtsError(ttsErrorKeyForStatus(response.status), response.status, detail.slice(0, 500))
  }

  const contentType = (response.headers.get('content-type') || '').toLowerCase()
  if (!response.body || contentType.includes('application/json')) {
    const detail = await response.text().catch(() => '')
    throw new TtsError('ttsFailed', response.status, detail.slice(0, 500))
  }

  return response.body
}

/** 16-bit 小端 PCM → Float32（-1..1）；末尾多出的奇数字节忽略（调用方保留到下一段） */
export function pcm16ToFloat32(bytes: Uint8Array): Float32Array<ArrayBuffer> {
  const sampleCount = bytes.length >> 1
  const samples = new Float32Array(sampleCount)
  const view = new DataView(bytes.buffer, bytes.byteOffset, sampleCount * 2)
  for (let i = 0; i < sampleCount; i++) {
    samples[i] = view.getInt16(i * 2, true) / 0x8000
  }
  return samples
}

