/**
 * 内容块分组 + 正文渲染
 *
 * - 思考 / 搜索 / 浏览 → 由 `ThinkingProcess` 渲染成「已思考（用时 X 秒）」时间线（对齐 DeepSeek web 端）
 * - 正文 text(+citations) → `AnswerView`（合并所有 text 块为一份 markdown；引用按 offset 变成行内上标）
 */
import { useMemo } from 'react'
import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { type AnswerTextBlock, buildAnswerMarkdown, parseCitationHref } from '../answerMarkdown'
export type { FetchPage, RenderItem, SourceItem } from '../renderItems'
export { collectSources, extractFetchPages, groupBlocksForRender } from '../renderItems'

/** 正文（Markdown + 引用角标） */
/**
 * 正文渲染：把一条消息的所有 text 块合并成一份 markdown，
 * 引用标记 `[[n]](#cite-n)` 在这里替换成行内上标按钮（点击打开右侧结果栏并高亮来源）
 */
export function AnswerView({
  blocks,
  onOpenSource,
}: {
  blocks: AnswerTextBlock[]
  onOpenSource?: (url?: string) => void
}) {
  const { markdown, citationByIndex } = useMemo(() => {
    const built = buildAnswerMarkdown(blocks)
    const map = new Map<number, { url?: string; title?: string }>()
    for (const entry of built.citations) {
      map.set(entry.index, { url: entry.citation.url, title: entry.citation.title || entry.citation.url })
    }
    return { markdown: built.markdown, citationByIndex: map }
  }, [blocks])

  const components = useMemo(
    () => ({
      a: (props: any) => {
        const href: string | undefined = props.href
        const citationIndex = parseCitationHref(href)
        if (citationIndex !== null) {
          const citation = citationByIndex.get(citationIndex)
          return (
            <button
              type="button"
              className="citation-ref"
              data-citation-index={citationIndex}
              title={citation?.title || citation?.url || ''}
              onClick={(event) => {
                event.preventDefault()
                event.stopPropagation()
                onOpenSource?.(citation?.url)
              }}
            >
              {citationIndex}
            </button>
          )
        }
        return <a {...props} target="_blank" rel="noreferrer" />
      },
    }),
    [citationByIndex, onOpenSource]
  )

  if (!markdown.trim()) return null
  return (
    <div className="block-text">
      <div className="markdown">
        <Markdown remarkPlugins={[remarkGfm]} components={components as any}>
          {markdown}
        </Markdown>
      </div>
    </div>
  )
}
