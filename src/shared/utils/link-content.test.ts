import { describe, expect, it } from 'vitest'
import { describeUnusableLinkContent, isBlockedLinkPage, isUsableLinkContent, visibleCharCount } from './link-content'

const CHALLENGE_TEXT = `
    Security Check
    Please wait while we verify your connection. This only takes a few seconds.
    Initializing...
    Attention Required. Enable JavaScript and cookies to continue.
`

describe('isBlockedLinkPage', () => {
  it('识别人机验证 / 安全校验页（Security Check、Just a moment 等）', () => {
    expect(isBlockedLinkPage('Security Check', CHALLENGE_TEXT)).toBe(true)
    expect(isBlockedLinkPage('Just a moment...', 'Checking your browser before accessing example.com')).toBe(true)
    expect(isBlockedLinkPage('人机验证', '请完成验证后继续访问')).toBe(true)
  })

  it('正常文章（含正文里提到验证词但标题正常）不误判', () => {
    expect(
      isBlockedLinkPage(
        'Example Domain',
        'This domain is for use in documentation examples without needing permission. This is not a service; avoid relying on it in operations.'
      )
    ).toBe(false)
    expect(isBlockedLinkPage('', '')).toBe(false)
  })
})

describe('isUsableLinkContent', () => {
  it('正常正文可用；空 / 过短 / 验证页不可用', () => {
    const article =
      'This domain is for use in documentation examples without needing permission. This is not a service; avoid relying on it in operations.'
    expect(isUsableLinkContent('Example Domain', article)).toBe(true)
    expect(isUsableLinkContent('Security Check', CHALLENGE_TEXT)).toBe(false)
    expect(isUsableLinkContent('', 'too short')).toBe(false)
    expect(isUsableLinkContent('', '   \n  ')).toBe(false)
    expect(isUsableLinkContent('', null)).toBe(false)
  })

  it('describeUnusableLinkContent 给出明确原因', () => {
    expect(describeUnusableLinkContent('Security Check', CHALLENGE_TEXT)).toContain('人机验证')
    expect(describeUnusableLinkContent('', 'short')).toContain('正文为空')
  })

  it('visibleCharCount 去掉空白计数', () => {
    expect(visibleCharCount(' a b\n c ')).toBe(3)
    expect(visibleCharCount(undefined)).toBe(0)
  })
})
