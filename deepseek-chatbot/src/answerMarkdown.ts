/**
 * 正文（text 块）渲染前的预处理：纯函数，方便单测
 *
 * 背景：DeepSeek 扩展模式下一条回答可能被拆成多个 text 块（每块带自己的 citations），
 * 逐个渲染会出现「每条下面挂一个 1 芯片」「markdown 在块边界被截断出孤立 •」的排版问题。
 * 这里把全部 text 块合并成一份 markdown，并按 citation.offset 把引用插成行内标记 `[[n]](#cite-n)`。
 */
import type { Citation, ContentBlock } from './types'

export type AnswerTextBlock = Extract<ContentBlock, { type: 'text' }>

export interface AnswerCitationEntry {
  /** 从 1 开始的引用编号（整条回答内递增） */
  index: number
  citation: Citation
}

export function citationHref(index: number): string {
  return `#cite-${index}`
}

export function parseCitationHref(href: string | undefined): number | null {
  if (!href || !href.startsWith('#cite-')) return null
  const index = Number(href.slice('#cite-'.length))
  return Number.isFinite(index) && index > 0 ? index : null
}

function insertCitationMarkers(text: string, placements: Array<{ offset: number; index: number }>): string {
  if (placements.length === 0) return text
  const sorted = [...placements].sort((a, b) => a.offset - b.offset || a.index - b.index)
  let result = text
  for (let i = sorted.length - 1; i >= 0; i--) {
    const { offset, index } = sorted[i]
    const safeOffset = Math.max(0, Math.min(result.length, offset))
    const marker = `[[${index}]](${citationHref(index)})`
    result = result.slice(0, safeOffset) + marker + result.slice(safeOffset)
  }
  return result
}

/**
 * markdown 清洗（消除「太分散」）：
 * - 去掉孤立列表符号行（模型/块边界截断出的 `-`）→ 不再出现空 <li> 和孤立 `•`
 * - 松散列表（列表项之间空行）压紧成紧凑列表
 * - 连续空行压缩到最多一个空行；首尾 trim
 */
export function cleanupAnswerMarkdown(text: string): string {
  let result = text.replace(/\r\n/g, '\n')

  // 孤立列表符号行：整行只有 - / * / +
  result = result.replace(/^[ \t]*[-*+][ \t]*$/gm, '')

  // 松散列表压紧：列表项之间只保留一个换行
  let previous = ''
  while (previous !== result) {
    previous = result
    result = result.replace(
      /(^[ \t]*(?:[-*+]|\d+\.)[ \t]+[^\n]+)\n{2,}(?=[ \t]*(?:[-*+]|\d+\.)[ \t]+)/gm,
      '$1\n'
    )
  }

  // 连续空行压缩
  result = result.replace(/\n{3,}/g, '\n\n')
  return result.trim()
}

export function buildAnswerMarkdown(blocks: AnswerTextBlock[]): {
  markdown: string
  citations: AnswerCitationEntry[]
} {
  const entries: AnswerCitationEntry[] = []
  let markdown = ''

  for (const block of blocks) {
    const raw = block.text ?? ''
    const placements: Array<{ offset: number; index: number }> = []
    for (const citation of block.citations ?? []) {
      const index = entries.length + 1
      entries.push({ index, citation })
      const offset = typeof citation.offset === 'number' ? citation.offset : raw.length
      placements.push({ offset, index })
    }
    const part = insertCitationMarkers(raw, placements)
    if (!part) continue
    if (!markdown) {
      markdown = part
    } else if (markdown.endsWith('\n') || part.startsWith('\n')) {
      markdown += part
    } else {
      markdown += `\n${part}`
    }
  }

  return { markdown: cleanupAnswerMarkdown(markdown), citations: entries }
}
