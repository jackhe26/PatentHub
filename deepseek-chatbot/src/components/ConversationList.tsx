/** 左侧会话栏（DeepSeek 风格：品牌头 / 开启新对话 / 今天·昨天·7 天内 分组） */
import type { Conversation } from '../types'
import { IconClose, IconPlus, IconSettings } from './icons'

interface ConversationListProps {
  conversations: Conversation[]
  activeId: string | null
  t: (key: string) => string
  onSelect: (id: string) => void
  onNew: () => void
  onDelete: (id: string) => void
  onOpenSettings: () => void
}

interface Group {
  key: string
  label: string
  items: Conversation[]
}

function groupConversations(conversations: Conversation[], t: (key: string) => string): Group[] {
  const now = new Date()
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  const day = 24 * 60 * 60 * 1000
  const buckets: Record<string, Conversation[]> = { today: [], yesterday: [], week: [], older: [] }

  const sorted = [...conversations].sort((a, b) => (b.updatedAt || b.createdAt) - (a.updatedAt || a.createdAt))
  for (const conversation of sorted) {
    const time = conversation.updatedAt || conversation.createdAt || 0
    if (time >= startOfToday) buckets.today.push(conversation)
    else if (time >= startOfToday - day) buckets.yesterday.push(conversation)
    else if (time >= startOfToday - 7 * day) buckets.week.push(conversation)
    else buckets.older.push(conversation)
  }

  const groups: Group[] = [
    { key: 'today', label: t('groupToday'), items: buckets.today },
    { key: 'yesterday', label: t('groupYesterday'), items: buckets.yesterday },
    { key: 'week', label: t('groupWeek'), items: buckets.week },
    { key: 'older', label: t('groupOlder'), items: buckets.older },
  ]
  return groups.filter((group) => group.items.length > 0)
}

export default function ConversationList({
  conversations,
  activeId,
  t,
  onSelect,
  onNew,
  onDelete,
  onOpenSettings,
}: ConversationListProps) {
  const groups = groupConversations(conversations, t)
  return (
    <aside className="sidebar">
      <div className="sidebar-top">
        <span className="brand">deepseek</span>
        <button type="button" className="icon-button" title={t('settings')} onClick={onOpenSettings}>
          <IconSettings size={18} />
        </button>
      </div>

      <button type="button" className="new-chat-button" onClick={onNew}>
        <IconPlus size={16} />
        <span>{t('newChat')}</span>
      </button>

      <div className="conversation-list">
        {conversations.length === 0 ? <div className="sidebar-empty">{t('noConversations')}</div> : null}
        {groups.map((group) => (
          <div key={group.key} className="conversation-group">
            <div className="group-label">{group.label}</div>
            {group.items.map((conversation) => (
              <div
                key={conversation.id}
                className={`conversation-item${conversation.id === activeId ? ' active' : ''}`}
                onClick={() => onSelect(conversation.id)}
              >
                <span className="conversation-title">{conversation.title || t('untitled')}</span>
                <button
                  type="button"
                  className="icon-button item-delete"
                  title={t('deleteConversation')}
                  onClick={(event) => {
                    event.stopPropagation()
                    onDelete(conversation.id)
                  }}
                >
                  <IconClose size={13} />
                </button>
              </div>
            ))}
          </div>
        ))}
      </div>
    </aside>
  )
}
