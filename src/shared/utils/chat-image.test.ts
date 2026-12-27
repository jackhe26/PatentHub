import { describe, expect, it } from 'vitest'
import { coreMessagesHaveImage, hasUnsupportedImageWarning, looksLikeImageUnsupportedError } from './chat-image'

describe('coreMessagesHaveImage', () => {
  it('识别 AI SDK ModelMessage 里的用户图片 part', () => {
    expect(
      coreMessagesHaveImage([
        { role: 'system', content: 'sys' },
        {
          role: 'user',
          content: [
            { type: 'text', text: '看图' },
            { type: 'image', image: 'AAAA', mediaType: 'image/png' },
          ],
        },
      ])
    ).toBe(true)
  })

  it('纯文本 / assistant 图片 / 非数组 → false', () => {
    expect(coreMessagesHaveImage([{ role: 'user', content: [{ type: 'text', text: '你好' }] }])).toBe(false)
    expect(
      coreMessagesHaveImage([{ role: 'assistant', content: [{ type: 'image', image: 'AAAA' }] }])
    ).toBe(false)
    expect(coreMessagesHaveImage('Hello')).toBe(false)
    expect(coreMessagesHaveImage(undefined)).toBe(false)
  })
})

describe('hasUnsupportedImageWarning', () => {
  it('@ai-sdk/deepseek 的 warning（user message part type: image）→ true', () => {
    expect(
      hasUnsupportedImageWarning([{ type: 'unsupported', feature: 'user message part type: image' }])
    ).toBe(true)
  })

  it('其它 unsupported（非图片）/ 非数组 → false', () => {
    expect(hasUnsupportedImageWarning([{ type: 'unsupported', feature: 'topK' }])).toBe(false)
    expect(hasUnsupportedImageWarning([{ type: 'compatibility', feature: 'tool choice' }])).toBe(false)
    expect(hasUnsupportedImageWarning(null)).toBe(false)
  })
})

describe('looksLikeImageUnsupportedError', () => {
  it('OpenAI 的 image_url 报错与常见「不支持图片」文案 → true', () => {
    expect(
      looksLikeImageUnsupportedError('Invalid content type. image_url is only supported by certain models.')
    ).toBe(true)
    expect(looksLikeImageUnsupportedError('This model does not support image input')).toBe(true)
    expect(looksLikeImageUnsupportedError('Unsupported content type: image')).toBe(true)
  })

  it('普通错误（超时 / 限流 / 文本错误）→ false', () => {
    expect(looksLikeImageUnsupportedError('Rate limit exceeded')).toBe(false)
    expect(looksLikeImageUnsupportedError('Internal server error')).toBe(false)
    expect(looksLikeImageUnsupportedError('')).toBe(false)
    expect(looksLikeImageUnsupportedError(undefined)).toBe(false)
  })
})
