/** 输入框内 `/` 唤起的审查搭档选择面板（模块纯 CSS 版，移植自主项目 SlashCopilotMenu） */
import type { CopilotCandidate } from './match'

export interface SlashCopilotMenuProps {
  t: (key: string) => string
  results: CopilotCandidate[]
  activeIndex: number
  selectedId?: string
  onSelect(candidate: CopilotCandidate): void
  onHover(index: number): void
  onClear(): void
}

export default function SlashCopilotMenu({
  t,
  results,
  activeIndex,
  selectedId,
  onSelect,
  onHover,
  onClear,
}: SlashCopilotMenuProps) {
  return (
    <div className="slash-menu" role="listbox" data-deepseek-slash-menu="true">
      <div className="slash-menu-header">{t('copilots')}</div>
      {results.length === 0 ? (
        <div className="slash-menu-empty">{t('noMatchingCopilot')}</div>
      ) : (
        <div className="slash-menu-list">
          {results.map((candidate, index) => {
            const active = index === activeIndex
            const selected = candidate.copilot.id === selectedId
            return (
              <button
                key={candidate.copilot.id}
                type="button"
                role="option"
                aria-selected={active}
                data-copilot-id={candidate.copilot.id}
                className={`slash-item${active ? ' active' : ''}${selected ? ' selected' : ''}`}
                onMouseEnter={() => onHover(index)}
                // 用 mousedown 选中并 preventDefault，避免 textarea 失焦把面板关掉
                onMouseDown={(event) => {
                  event.preventDefault()
                  onSelect(candidate)
                }}
              >
                <span className="copilot-index">{candidate.index}</span>
                <span className="slash-item-name">{candidate.copilot.name}</span>
                {active ? <span className="slash-item-enter">{t('enter')}</span> : null}
              </button>
            )
          })}
        </div>
      )}
      {selectedId ? (
        <button
          type="button"
          className="slash-menu-clear"
          onMouseDown={(event) => {
            event.preventDefault()
            onClear()
          }}
        >
          {t('removeCopilot')}
        </button>
      ) : null}
    </div>
  )
}
