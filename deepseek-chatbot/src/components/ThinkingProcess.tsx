/**
 * 「思考过程 + 中间流程」时间线（对齐 DeepSeek web 端）
 *
 * 一个可折叠的「已思考（用时 X 秒）」头部，展开后按发生顺序列出：
 *   - thinking 段落（• 项目符号）
 *   - 「搜索到 N 个网页」+ 站点图标（点击开/关右侧「搜索结果」面板）
 *   - 「浏览 N 个页面」+ 页面链接（↗）
 * 默认展开（与 web 端一致），可点击头部折叠。
 */
import { useState } from 'react'
import type { RenderItem } from './BlockView'
import { IconArrowUpRight, IconChevronDown, IconGlobe, IconLink, IconSpark } from './icons'

interface ThinkingProcessProps {
  items: RenderItem[]
  t: (key: string) => string
  /** 思考耗时（秒），来自 message.thinkingMs */
  seconds?: number
  searchPanelOpen?: boolean
  onOpenSource?: (url?: string) => void
}

export default function ThinkingProcess({ items, t, seconds, searchPanelOpen, onOpenSource }: ThinkingProcessProps) {
  const [open, setOpen] = useState(true)
  if (items.length === 0) return null

  const label = seconds ? t('thoughtFor').replace('{seconds}', String(Math.max(1, Math.round(seconds)))) : t('thinkingLabel')

  return (
    <div className="thinking-wrap">
      <button
        type="button"
        className="pill thinking-pill"
        data-deepseek-thinking-toggle="true"
        onClick={() => setOpen((v) => !v)}
      >
        <IconSpark size={15} />
        <span>{label}</span>
        <IconChevronDown size={14} className={`chevron${open ? ' open' : ''}`} />
      </button>
      {open ? (
        <div className="thinking-steps" data-deepseek-thinking-steps="true">
          {items.map((item, index) => {
            if (item.kind === 'search') {
              return (
                <SearchStep
                  key={`search-${item.id}-${index}`}
                  item={item}
                  t={t}
                  active={searchPanelOpen}
                  onClick={() => onOpenSource?.()}
                />
              )
            }
            if (item.kind === 'fetch') {
              return <FetchStep key={`fetch-${item.id}-${index}`} item={item} t={t} />
            }
            if (item.kind === 'block' && item.block.type === 'thinking') {
              return <ThinkingStep key={`thinking-${index}`} text={item.block.thinking} />
            }
            return null
          })}
        </div>
      ) : null}
    </div>
  )
}

function ThinkingStep({ text }: { text: string }) {
  const paragraphs = text
    .split(/\n+/)
    .map((line) => line.trim())
    .filter(Boolean)
  if (paragraphs.length === 0) return null
  return (
    <div className="step-thinking">
      {paragraphs.map((paragraph, index) => (
        <p key={index} className="step-bullet">
          {paragraph}
        </p>
      ))}
    </div>
  )
}

function SearchStep({
  item,
  t,
  active,
  onClick,
}: {
  item: Extract<RenderItem, { kind: 'search' }>
  t: (key: string) => string
  active?: boolean
  onClick?: () => void
}) {
  const icons = item.results.slice(0, 4).filter((result) => result.site_icon)
  return (
    <button
      type="button"
      className={`step-row step-search${active ? ' active' : ''}`}
      data-deepseek-search-pill="true"
      title={item.queries.length > 0 ? `${t('searchQueries')}：${item.queries.join(' / ')}` : undefined}
      onClick={onClick}
    >
      <IconGlobe size={15} />
      <span>{t('searchFound').replace('{count}', String(item.results.length))}</span>
      {icons.length > 0 ? (
        <span className="pill-icons">
          {icons.map((result, index) => (
            <img key={`${result.url || 'icon'}-${index}`} src={result.site_icon} alt="" />
          ))}
        </span>
      ) : null}
    </button>
  )
}

function FetchStep({ item, t }: { item: Extract<RenderItem, { kind: 'fetch' }>; t: (key: string) => string }) {
  const count = item.pages.length || item.queries.length
  const pages = item.pages.slice(0, 4)
  return (
    <div className="step-row step-fetch">
      <IconLink size={15} />
      <span>{t('fetchVisited').replace('{count}', String(count))}</span>
      <span className="step-links">
        {pages.map((page, index) => (
          <a key={`${page.url}-${index}`} href={page.url} target="_blank" rel="noreferrer" title={page.url}>
            <span className="step-link-title">{page.title || page.url}</span>
            <IconArrowUpRight size={11} />
          </a>
        ))}
      </span>
    </div>
  )
}
