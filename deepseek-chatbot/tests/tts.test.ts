import { describe, expect, it } from 'vitest'
import {
  TTS_DEFAULT_CHUNK_BILLED_CHARS,
  TTS_DEFAULT_CHUNK_BODY_BYTES,
  TtsError,
  buildTtsRequestBody,
  describeTtsError,
  pcm16ToFloat32,
  splitTextForTts,
  ttsBillingLength,
  ttsEndpoint,
  ttsErrorKeyForStatus,
} from '../src/api/tts'

describe('ttsEndpoint', () => {
  it('拼接 /v1/tools/tts，并去掉 apiOrigin 末尾斜杠', () => {
    expect(ttsEndpoint('https://api.deepseek.com')).toBe('https://api.deepseek.com/v1/tools/tts')
    expect(ttsEndpoint('https://api.deepseek.com///')).toBe('https://api.deepseek.com/v1/tools/tts')
    expect(ttsEndpoint('https://proxy.example.com/openai')).toBe('https://proxy.example.com/openai/v1/tools/tts')
  })
})

describe('ttsBillingLength', () => {
  it('汉字算 2 个字符，英文字母/数字/空格等算 1 个', () => {
    expect(ttsBillingLength('你好')).toBe(4)
    expect(ttsBillingLength('abc')).toBe(3)
    expect(ttsBillingLength('你好 a1')).toBe(7)
    expect(ttsBillingLength('')).toBe(0)
  })
})

describe('buildTtsRequestBody', () => {
  it('默认 format=pcm、filter_markdown=true，带 voice_id', () => {
    expect(buildTtsRequestBody('你好', 'stella')).toEqual({
      text: '你好',
      voice_id: 'stella',
      format: 'pcm',
      filter_markdown: true,
    })
    expect(buildTtsRequestBody('hello', 'tide', 'wav')).toEqual({
      text: 'hello',
      voice_id: 'tide',
      format: 'wav',
      filter_markdown: true,
    })
  })
})

describe('splitTextForTts', () => {
  it('空文本 → []；短文本 → 原样一块', () => {
    expect(splitTextForTts('')).toEqual([])
    expect(splitTextForTts('   \n  ')).toEqual([])
    expect(splitTextForTts('  你好，我是 DeepSeek。  ')).toEqual(['你好，我是 DeepSeek。'])
  })

  it('超长中文按句子切成多块：每块不超计费字符上限，内容不丢', () => {
    const sentence = '这是一个用于测试语音合成的中文句子。'
    const original = sentence.repeat(300) // 17 汉字 + 句号 ≈ 37 计费字符/句 → 共 ~11,100
    const chunks = splitTextForTts(original)
    expect(chunks.length).toBeGreaterThan(1)
    for (const chunk of chunks) {
      expect(ttsBillingLength(chunk)).toBeLessThanOrEqual(TTS_DEFAULT_CHUNK_BILLED_CHARS)
    }
    // 不丢内容（按句切分，不做额外空白裁剪以外的事情）
    expect(chunks.join('')).toBe(original)
    expect(chunks.every((chunk) => chunk.endsWith('。'))).toBe(true)
  })

  it('超长英文单句（无标点）硬切：按 body 字节上限切块', () => {
    const original = 'a'.repeat(80_000)
    const chunks = splitTextForTts(original)
    expect(chunks.length).toBeGreaterThan(1)
    const encoder = new TextEncoder()
    for (const chunk of chunks) {
      const bodyBytes = encoder.encode(JSON.stringify(buildTtsRequestBody(chunk, 'stella'))).length
      expect(bodyBytes).toBeLessThanOrEqual(TTS_DEFAULT_CHUNK_BODY_BYTES)
    }
    expect(chunks.join('')).toBe(original)
  })

  it('可按自定义 maxBilledChars 切分（voice 也计入 body 估算）', () => {
    const chunks = splitTextForTts('你好世界。你好世界。', { maxBilledChars: 9 })
    expect(chunks.length).toBeGreaterThan(1)
    for (const chunk of chunks) expect(ttsBillingLength(chunk)).toBeLessThanOrEqual(9)
  })
})

describe('TTS 错误映射', () => {
  it('状态码 → i18n key', () => {
    expect(ttsErrorKeyForStatus(400)).toBe('ttsUnavailable')
    expect(ttsErrorKeyForStatus(401)).toBe('ttsAuthFailed')
    expect(ttsErrorKeyForStatus(402)).toBe('ttsAuthFailed')
    expect(ttsErrorKeyForStatus(403)).toBe('ttsAuthFailed')
    expect(ttsErrorKeyForStatus(429)).toBe('ttsRateLimited')
    expect(ttsErrorKeyForStatus(503)).toBe('ttsFailed')
    expect(ttsErrorKeyForStatus(504)).toBe('ttsFailed')
    expect(ttsErrorKeyForStatus(undefined)).toBe('ttsFailed')
  })

  it('describeTtsError：TtsError.code / AbortError / 未知错误', () => {
    expect(describeTtsError(new TtsError('ttsUnavailable', 400))).toBe('ttsUnavailable')
    const abort = new Error('aborted')
    abort.name = 'AbortError'
    expect(describeTtsError(abort)).toBe('')
    expect(describeTtsError(new Error('boom'))).toBe('ttsFailed')
  })
})

describe('pcm16ToFloat32', () => {
  it('16-bit 小端 PCM → Float32（-1..1），忽略末尾奇数字节', () => {
    const bytes = new Uint8Array([
      0x00, 0x00, // 0
      0x00, 0x80, // -32768 → -1
      0xff, 0x7f, // 32767 → ≈ 0.99997
      0x01, // 奇数字节（忽略）
    ])
    const samples = pcm16ToFloat32(bytes)
    expect(samples.length).toBe(3)
    expect(samples[0]).toBe(0)
    expect(samples[1]).toBe(-1)
    expect(samples[2]).toBeCloseTo(32767 / 32768, 5)
  })

  it('支持带 byteOffset 的 subarray', () => {
    const backing = new Uint8Array([9, 0x00, 0x80])
    const samples = pcm16ToFloat32(backing.subarray(1))
    expect(samples.length).toBe(1)
    expect(samples[0]).toBe(-1)
  })
})
