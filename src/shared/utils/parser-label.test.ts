import { describe, expect, it } from 'vitest'
import { getParserLabel } from './parser-label'

describe('getParserLabel（T22：附件解析方式展示）', () => {
  it('已注册的解析方式都有中文标签', () => {
    expect(getParserLabel('deepseek')).toBe('DeepSeek 服务端直读')
    expect(getParserLabel('kimi')).toBe('Kimi 平台解析')
    expect(getParserLabel('local')).toBe('本地解析')
    expect(getParserLabel('chatbox-ai')).toBe('Chatbox AI 解析')
    expect(getParserLabel('mineru')).toBe('MinerU 解析')
    expect(getParserLabel('pdfjs')).toBe('PDF.js 解析')
    expect(getParserLabel('text-recovered')).toBe('自动重新解析')
  })

  it('未知 / 空值 → 空字符串（UI 不显示标签）', () => {
    expect(getParserLabel('')).toBe('')
    expect(getParserLabel(undefined)).toBe('')
    expect(getParserLabel('unknown-parser')).toBe('')
  })
})
