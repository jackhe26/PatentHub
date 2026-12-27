import { describe, expect, it } from 'vitest'
import { buildAnswerMarkdown, cleanupAnswerMarkdown, parseCitationHref } from '../src/answerMarkdown'
import type { AnswerTextBlock } from '../src/answerMarkdown'

function textBlock(text: string, citations: AnswerTextBlock['citations'] = []): AnswerTextBlock {
  return { type: 'text', text, citations }
}

describe('cleanupAnswerMarkdown', () => {
  it('去掉孤立列表符号行（块边界截断出的 "-"）', () => {
    const cleaned = cleanupAnswerMarkdown('前文\n\n-\n\n后文')
    expect(cleaned).toBe('前文\n\n后文')
    expect(cleaned.split('\n').some((line) => /^\s*[-*+]\s*$/.test(line))).toBe(false)
  })

  it('松散列表压紧成紧凑列表', () => {
    expect(cleanupAnswerMarkdown('- a\n\n- b\n\n- c')).toBe('- a\n- b\n- c')
  })

  it('压缩连续空行 & trim', () => {
    expect(cleanupAnswerMarkdown('\n\np1\n\n\n\np2\n\n')).toBe('p1\n\np2')
  })
})

describe('buildAnswerMarkdown', () => {
  it('合并多个 text 块，并按 offset 插入行内引用标记、编号递增', () => {
    const built = buildAnswerMarkdown([
      textBlock('第一句。第二句。', [{ url: 'https://a.com', title: 'A', offset: 4 }]),
      textBlock('第三句。', [{ url: 'https://b.com', title: 'B', offset: 4 }, { url: 'https://c.com', offset: 0 }]),
    ])
    expect(built.citations.map((entry) => entry.index)).toEqual([1, 2, 3])
    expect(built.markdown).toContain('第一句。[[1]](#cite-1)第二句。')
    expect(built.markdown).toContain('第三句。[[2]](#cite-2)')
    // offset 0 的引用插在最前
    expect(built.markdown.split('\n').some((line) => line.startsWith('[[3]](#cite-3)'))).toBe(true)
  })

  it('没有 offset 的旧数据：引用标记追加到该块末尾', () => {
    const built = buildAnswerMarkdown([textBlock('旧回答没有位置信息', [{ url: 'https://old.com' }])])
    expect(built.markdown).toBe('旧回答没有位置信息[[1]](#cite-1)')
  })

  it('多块合并时清理松散列表 / 孤立符号', () => {
    const built = buildAnswerMarkdown([
      textBlock('- 人物与场合：A\n\n-\n'),
      textBlock('- 服装品牌：B'),
    ])
    expect(built.markdown).toBe('- 人物与场合：A\n- 服装品牌：B')
  })
})

describe('parseCitationHref', () => {
  it('解析 #cite-n / 非引用链接返回 null', () => {
    expect(parseCitationHref('#cite-3')).toBe(3)
    expect(parseCitationHref('https://a.com')).toBeNull()
    expect(parseCitationHref(undefined)).toBeNull()
    expect(parseCitationHref('#cite-0')).toBeNull()
  })
})
