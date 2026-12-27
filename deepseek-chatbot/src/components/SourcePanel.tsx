/** 右侧「搜索结果」面板（点击引用角标 / 搜索胶囊 / 头部按钮打开） */
import { useEffect, useRef } from 'react'
import type { SourceItem } from './BlockView'
import { IconClose } from './icons'

interface SourcePanelProps {
  open: boolean
  items: SourceItem[]
  activeUrl?: string | null
  t: (key: string) => string
  onClose: () => void
}

export default function SourcePanel({ open, items, activeUrl, t, onClose }: SourcePanelProps) {
  const listRef = useRef<HTMLDivElement | null>(null)

  // 打开 / 切换引用时，把对应来源卡片滚动到可见区域
  useEffect(() => {
    if (!open || !activeUrl || !listRef.current) return
    const cards = listRef.current.querySelectorAll<HTMLElement>('[data-source-url]')
    for (const card of Array.from(cards)) {
      if (card.dataset.sourceUrl === activeUrl) {
        card.scrollIntoView({ block: 'center' })
        break
      }
    }
  }, [open, activeUrl])

  if (!open) return null
  return (
    <aside className="source-panel" data-deepseek-source-panel="true">
      <div className="source-panel-header">
        <span>
          {t('searchPanelTitle')} ({items.length})
        </span>
        <button
          type="button"
          className="icon-button"
          data-deepseek-source-close="true"
          onClick={onClose}
          title={t('close')}
        >
          <IconClose size={16} />
        </button>
      </div>
      <div className="source-panel-list" ref={listRef}>
        {items.length === 0 ? <div className="source-panel-empty">—</div> : null}
        {items.map((item, index) => (
          <a
            key={`${item.url}-${index}`}
            data-source-url={item.url}
            className={`source-card${activeUrl && item.url === activeUrl ? ' active' : ''}`}
            href={item.url}
            target="_blank"
            rel="noreferrer"
          >
            <div className="source-card-top">
              {item.siteIcon ? <img className="favicon" src={item.siteIcon} alt="" /> : <span className="favicon placeholder" />}
              <span className="site-name">{item.siteName || item.url}</span>
              {item.date ? <span className="page-age">{item.date.slice(0, 10)}</span> : null}
            </div>
            <div className="source-card-title">{item.title || item.url}</div>
            {item.snippet ? <div className="source-card-snippet">{item.snippet}</div> : null}
            <div className="source-card-url">{item.url}</div>
          </a>
        ))}
      </div>
    </aside>
  )
}
