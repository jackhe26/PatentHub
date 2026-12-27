import { ActionIcon, Flex, Text, Tooltip } from '@mantine/core'
import { IconMessageChatbot, IconPlus, IconTrash } from '@tabler/icons-react'
import clsx from 'clsx'
import { useTranslation } from 'react-i18next'
import { sendDeepseekChatbotCommand, useDeepseekChatbotStore } from '@/stores/deepseekChatbotStore'

/**
 * DeepSeek Chatbot 的「对话」列表（渲染在原 SessionList 的位置）
 *
 * 数据来自嵌入模块的 postMessage（useDeepseekChatbotStore），操作通过 sendDeepseekChatbotCommand 发回模块：
 * - 头部「+」→ 新建 DeepSeek 会话（new）；会话项点击 → select；删除按钮 → delete
 * - 侧栏底部的「新对话」按钮仍是主应用的对话页（/），不在这里处理
 */
export default function DeepseekChatbotSessionList() {
  const { t } = useTranslation()
  const conversations = useDeepseekChatbotStore((s) => s.conversations)
  const activeId = useDeepseekChatbotStore((s) => s.activeId)

  return (
    <>
      <Flex align="center" py="xs" px="md" gap={'xs'}>
        <Text c="chatbox-tertiary" flex={1}>
          {t('chat')}
        </Text>

        <Tooltip label={t('New Chat')} openDelay={1000} withArrow>
          <ActionIcon
            data-deepseek-new-chat="true"
            variant="subtle"
            color="chatbox-tertiary"
            size={20}
            onClick={() => sendDeepseekChatbotCommand({ action: 'new' })}
          >
            <IconPlus />
          </ActionIcon>
        </Tooltip>
      </Flex>

      <div className="flex-1 overflow-y-auto" data-deepseek-session-list="true">
        {conversations.length === 0 ? (
          <Text c="chatbox-tertiary" size="xs" px="md" py="xs">
            {t('No conversations yet')}
          </Text>
        ) : null}
        {conversations.map((conversation) => {
          const selected = conversation.id === activeId
          return (
            <Flex
              key={conversation.id}
              align="center"
              data-deepseek-session={conversation.id}
              data-deepseek-session-active={selected ? 'true' : 'false'}
              className={clsx(
                'cursor-pointer rounded-sm group/ds-session-item',
                selected ? 'bg-chatbox-background-brand-secondary' : 'hover:bg-chatbox-background-gray-secondary'
              )}
              mx="xs"
              px="xs"
              py={10}
              gap={10}
              onClick={() => sendDeepseekChatbotCommand({ action: 'select', id: conversation.id })}
            >
              <IconMessageChatbot
                size={18}
                className={selected ? 'text-chatbox-brand' : 'text-chatbox-tertiary'}
                stroke={1.6}
              />
              <Text span flex={1} lineClamp={1} c={selected ? 'chatbox-brand' : 'chatbox-primary'}>
                {conversation.title || t('New Chat')}
              </Text>
              <ActionIcon
                variant="transparent"
                size={20}
                color="chatbox-tertiary"
                title={t('delete')}
                className="group-hover/ds-session-item:visible invisible"
                onClick={(event) => {
                  event.stopPropagation()
                  event.preventDefault()
                  sendDeepseekChatbotCommand({ action: 'delete', id: conversation.id })
                }}
              >
                <IconTrash size={14} />
              </ActionIcon>
            </Flex>
          )
        })}
      </div>
    </>
  )
}
