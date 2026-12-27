import type { WebSearchAgentConfig } from '@shared/types/settings'
import {
  Badge,
  Button,
  Card,
  Flex,
  Group,
  PasswordInput,
  Select,
  Stack,
  Switch,
  Text,
  Title,
  Tooltip,
} from '@mantine/core'
import { createFileRoute } from '@tanstack/react-router'
import { useCallback, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AdaptiveSelect } from '@/components/AdaptiveSelect'
import {
  DEFAULT_SEARCH_AGENT_ORDER,
  SEARCH_AGENTS,
  getDefaultSearchAgentId,
  getSearchAgentName,
  getUsableSearchAgents,
  sortBySearchAgentOrder,
} from '@/packages/web-search/agents'
import platform from '@/platform'
import { useSettingsStore } from '@/stores/settingsStore'

export const Route = createFileRoute('/settings/web-search')({
  component: RouteComponent,
})

const LEGACY_PROVIDERS = ['bing', 'baidu', 'tavily'] as const

/**
 * 搜索设置页（T1）
 *
 * - 每个搜索 agent 一张卡片：启用开关 +（需要 Key 时）Key 输入框 / 测试连接 / 获取 Key / 清除
 * - 设置即时自动保存（zustand persist → storage → 主进程 config.json），没有「保存」按钮
 * - 旧字段 webSearch.provider / tavily* 仍然保持同步，保证现有搜索执行器可用
 *   （T2 会改由编排器统一读取 agents 配置）
 * - 设计说明见 docs/搜索编排.md
 */
export function RouteComponent() {
  const { t } = useTranslation()
  const setSettings = useSettingsStore((state) => state.setSettings)
  const extension = useSettingsStore((state) => state.extension)
  const ws = extension.webSearch
  const order = ws.order && ws.order.length > 0 ? ws.order : DEFAULT_SEARCH_AGENT_ORDER
  const agents = ws.agents ?? {}

  const [testingId, setTestingId] = useState<string>()
  const [testResults, setTestResults] = useState<Record<string, boolean | undefined>>({})

  const updateWebSearch = useCallback(
    (patch: Partial<typeof ws>) => {
      setSettings({ extension: { ...extension, webSearch: { ...ws, ...patch } } })
    },
    [extension, setSettings, ws]
  )

  const syncProvider = useCallback(
    (nextAgents: Record<string, WebSearchAgentConfig>) => {
      const firstEnabled = order.find((id) => nextAgents[id]?.enabled)
      return firstEnabled && (LEGACY_PROVIDERS as readonly string[]).includes(firstEnabled)
        ? (firstEnabled as (typeof LEGACY_PROVIDERS)[number])
        : ws.provider
    },
    [order, ws.provider]
  )

  const setAgentConfig = useCallback(
    (id: string, patch: Partial<WebSearchAgentConfig>) => {
      const nextAgents = { ...agents, [id]: { ...agents[id], ...patch } }
      updateWebSearch({ agents: nextAgents, provider: syncProvider(nextAgents) })
    },
    [agents, syncProvider, updateWebSearch]
  )

  const getApiKey = (id: string) =>
    id === 'tavily' ? agents.tavily?.apiKey || ws.tavilyApiKey || '' : agents[id]?.apiKey || ''

  const handleToggle = (id: string, enabled: boolean) => {
    setTestResults((prev) => ({ ...prev, [id]: undefined }))
    setAgentConfig(id, { enabled })
  }

  const handleKeyChange = (id: string, apiKey: string) => {
    setTestResults((prev) => ({ ...prev, [id]: undefined }))
    if (id === 'tavily') {
      // 同步旧字段：现有执行器（packages/web-search/index.ts）仍读取 tavilyApiKey
      updateWebSearch({ tavilyApiKey: apiKey, agents: { ...agents, tavily: { ...agents.tavily, apiKey } } })
      return
    }
    setAgentConfig(id, { apiKey })
  }

  const handleClearKey = (id: string) => {
    handleKeyChange(id, '')
  }

  const handleTest = async (id: string) => {
    const descriptor = SEARCH_AGENTS.find((a) => a.id === id)
    const apiKey = getApiKey(id).trim()
    if (!descriptor?.testConnection || !apiKey) {
      return
    }
    setTestingId(id)
    setTestResults((prev) => ({ ...prev, [id]: undefined }))
    try {
      await descriptor.testConnection(apiKey, (agents[id]?.options ?? {}) as Record<string, unknown>)
      setTestResults((prev) => ({ ...prev, [id]: true }))
    } catch {
      setTestResults((prev) => ({ ...prev, [id]: false }))
    } finally {
      setTestingId(undefined)
    }
  }

  const setTavilyOption = (
    legacyKey: 'tavilySearchDepth' | 'tavilyMaxResults' | 'tavilyTimeRange' | 'tavilyIncludeRawContent',
    optionKey: string,
    value: unknown
  ) => {
    updateWebSearch({
      [legacyKey]: value,
      agents: {
        ...agents,
        tavily: { ...agents.tavily, options: { ...(agents.tavily?.options ?? {}), [optionKey]: value } },
      },
    } as Partial<typeof ws>)
  }

  const setAgentOption = (id: string, optionKey: string, value: unknown) => {
    const nextAgents = {
      ...agents,
      [id]: { ...agents[id], options: { ...(agents[id]?.options ?? {}), [optionKey]: value } },
    }
    updateWebSearch({ agents: nextAgents })
  }

  const enabledCount = SEARCH_AGENTS.filter((agent) => agents[agent.id]?.enabled).length
  const usableAgents = getUsableSearchAgents(ws)
  const defaultAgentId = getDefaultSearchAgentId(ws)
  // 卡片顺序按规划优先级（DeepSeek → Kimi → 元宝 → Bing/Baidu → TinyFish → ... → Tavily）
  const orderedAgents = sortBySearchAgentOrder(SEARCH_AGENTS, ws.order)

  const handleDefaultAgentChange = (value: string | null) => {
    if (!value) {
      return
    }
    // 'auto' = 按优先级（order）自动选第一个可用引擎；
    // 显式指定某个引擎时只改「默认引擎」，不改 order 优先级（DeepSeek/Kimi/元宝 永远在最前）
    if (value === 'auto') {
      updateWebSearch({ defaultAgentId: undefined })
      return
    }
    updateWebSearch({
      defaultAgentId: value,
      provider: (LEGACY_PROVIDERS as readonly string[]).includes(value)
        ? (value as (typeof LEGACY_PROVIDERS)[number])
        : ws.provider,
    })
  }

  return (
    <Stack p="md" gap="xl">
      <Title order={5}>{t('Web Search')}</Title>

      <Text size="xs" c="chatbox-gray">
        {t('Settings are saved automatically.')}
      </Text>

      <Stack gap="xs">
        <Text fw={600} size="sm">
          {t('Default Search Engine')}
        </Text>
        <AdaptiveSelect
          comboboxProps={{ withinPortal: true, withArrow: true }}
          data={[
            { value: 'auto', label: `Auto (${getSearchAgentName(defaultAgentId)})` },
            ...usableAgents.map((agent) => ({ value: agent.id, label: agent.name })),
          ]}
          value={
            ws.defaultAgentId && usableAgents.some((agent) => agent.id === ws.defaultAgentId)
              ? ws.defaultAgentId
              : 'auto'
          }
          onChange={handleDefaultAgentChange}
          placeholder={usableAgents.length === 0 ? String(t('Enable an engine below first')) : undefined}
          disabled={usableAgents.length === 0}
          maw={320}
        />
        <Text size="xs" c="chatbox-gray">
          {t(
            'Auto follows the priority: DeepSeek → Kimi → Yuanbao → Bing/Baidu → TinyFish → Exa → Parallel → Octen → Perplexity → Tavily. You can also switch it per conversation in the input box.'
          )}
        </Text>
        {/* T22: 说明「什么时候不用这里的引擎」——模型自带服务端联网时优先用模型服务端搜索 */}
        <Text size="xs" c="chatbox-gray">
          {t(
            'Note: models with built-in server-side search (DeepSeek deepseek-flash, Kimi kimi-k3.1-pro / k3.1-pro-highspeed / k3) search on the provider side when web search is enabled, so the engine selected here is not used for them. Other models use this engine. You can see which engine actually searched in the search result card.'
          )}
        </Text>
        {/* T25: 图片搜索说明 */}
        <Text size="xs" c="chatbox-gray">
          {t(
            'Image search (DeepSeek): in the input box turn on the 🖼 image search mode and send text (text_to_image) or paste/drag an image (image_to_image) — results appear as an image card. When web search is on, models can also call the image_search tool automatically (see the DeepSeek options below). Search API is billed per successful request (5 CNY / 1000).'
          )}
        </Text>
      </Stack>

      {enabledCount === 0 && (
        <Text size="sm" c="chatbox-error">
          {t('No search agent is enabled. Please enable at least one.')}
        </Text>
      )}

      <Stack gap="md">
        {orderedAgents.map((agent) => {
          const agentConfig = agents[agent.id] ?? {}
          const enabled = !!agentConfig.enabled
          const apiKey = getApiKey(agent.id)
          const testResult = testResults[agent.id]
          return (
            <Card key={agent.id} withBorder radius="md" p="md">
              <Group justify="space-between" align="flex-start" wrap="nowrap">
                <div>
                  <Group gap="xs">
                    <Text fw={600}>{agent.name}</Text>
                    {agent.requiresKey ? (
                      <Badge size="xs" variant="light" color="blue">
                        {t('API Key')}
                      </Badge>
                    ) : (
                      <Badge size="xs" variant="light" color="green">
                        {t('Free')}
                      </Badge>
                    )}
                    {enabled && ws.provider === agent.id && (
                      <Badge size="xs" variant="dot" color="teal">
                        {t('In Use')}
                      </Badge>
                    )}
                  </Group>
                  {agent.description && (
                    <Text size="xs" c="chatbox-gray" mt={4}>
                      {t(agent.description)}
                    </Text>
                  )}
                </div>
                <Switch
                  checked={enabled}
                  onChange={(e) => handleToggle(agent.id, e.currentTarget.checked)}
                  aria-label={agent.name}
                />
              </Group>

              {enabled && agent.requiresKey && (
                <Stack gap="xs" mt="sm">
                  {agent.extraFields?.map((field) => (
                    <Stack key={field.optionKey} gap={4}>
                      <Text fw={600} size="sm">
                        {t(field.label)}
                      </Text>
                      <PasswordInput
                        maw={320}
                        placeholder={field.placeholder || ''}
                        value={String(agentConfig.options?.[field.optionKey] ?? '')}
                        onChange={(e) => setAgentOption(agent.id, field.optionKey, e.currentTarget.value)}
                      />
                    </Stack>
                  ))}
                  <Text fw={600} size="sm">
                    {t(agent.keyLabel || 'API Key')}
                  </Text>
                  <Flex align="center" gap="xs" wrap="wrap">
                    <PasswordInput
                      flex={1}
                      maw={320}
                      placeholder={String(t('Paste your API Key'))}
                      value={apiKey}
                      onChange={(e) => handleKeyChange(agent.id, e.currentTarget.value)}
                      error={testResult === false}
                    />
                    <Button
                      color="blue"
                      variant="light"
                      onClick={() => handleTest(agent.id)}
                      loading={testingId === agent.id}
                      disabled={!apiKey.trim()}
                    >
                      {t('Check')}
                    </Button>
                    <Button variant="subtle" color="gray" onClick={() => handleClearKey(agent.id)} disabled={!apiKey}>
                      {t('Clear')}
                    </Button>
                  </Flex>
                  {typeof testResult === 'boolean' ? (
                    testResult ? (
                      <Text size="xs" c="chatbox-success">
                        {t('Connection successful!')}
                      </Text>
                    ) : (
                      <Text size="xs" c="chatbox-error">
                        {t('API key invalid!')}
                      </Text>
                    )
                  ) : null}
                  {agent.getKeyUrl && (
                    <Button
                      variant="transparent"
                      size="compact-xs"
                      px={0}
                      className="self-start"
                      onClick={() => platform.openLink(agent.getKeyUrl!)}
                    >
                      {t('Get API Key')}
                    </Button>
                  )}
                </Stack>
              )}

              {enabled && agent.hasOptions && (
                <Stack mt="md" gap="sm">
                  <Title order={6}>{t('Tavily Search Options')}</Title>

                  {/* Search Depth */}
                  <Stack gap="xs">
                    <Flex align="center" gap="xs">
                      <Text size="sm">{t('Search Depth')}</Text>
                      <Tooltip
                        label={t(
                          'The depth of the search. advanced search is tailored to retrieve the most relevant sources and content snippets for your query, while basic search provides generic content snippets from each source. Using "advanced" costs 2 credits per query.'
                        )}
                      >
                        <Text size="sm" c="gray">
                          ⓘ
                        </Text>
                      </Tooltip>
                    </Flex>
                    <Select
                      comboboxProps={{ withinPortal: true, withArrow: true }}
                      data={[
                        { value: 'basic', label: 'Basic' },
                        { value: 'advanced', label: 'Advanced' },
                      ]}
                      value={ws.tavilySearchDepth || 'basic'}
                      onChange={(e) => e && setTavilyOption('tavilySearchDepth', 'searchDepth', e)}
                      maw={320}
                    />
                  </Stack>

                  {/* Max Results */}
                  <Stack gap="xs">
                    <Flex align="center" gap="xs">
                      <Text size="sm">{t('Max Results')}</Text>
                      <Tooltip label={t('Maximum number of results to return.')}>
                        <Text size="sm" c="gray">
                          ⓘ
                        </Text>
                      </Tooltip>
                    </Flex>
                    <Select
                      comboboxProps={{ withinPortal: true, withArrow: true }}
                      data={['1', '2', '3', '4', '5', '6', '7', '8', '9', '10'].map((n) => ({ value: n, label: n }))}
                      value={String(ws.tavilyMaxResults || 5)}
                      onChange={(e) => e && setTavilyOption('tavilyMaxResults', 'maxResults', parseInt(e, 10))}
                      maw={320}
                    />
                  </Stack>

                  {/* Time Range */}
                  <Stack gap="xs">
                    <Flex align="center" gap="xs">
                      <Text size="sm">{t('Time Range')}</Text>
                      <Tooltip label={t('Time range of the search. For example, the last month.')}>
                        <Text size="sm" c="gray">
                          ⓘ
                        </Text>
                      </Tooltip>
                    </Flex>
                    <Select
                      comboboxProps={{ withinPortal: true, withArrow: true }}
                      data={[
                        { value: 'none', label: 'None' },
                        { value: 'day', label: 'Day' },
                        { value: 'week', label: 'Week' },
                        { value: 'month', label: 'Month' },
                        { value: 'year', label: 'Year' },
                      ]}
                      value={ws.tavilyTimeRange || 'none'}
                      onChange={(e) => e && setTavilyOption('tavilyTimeRange', 'timeRange', e)}
                      maw={320}
                    />
                  </Stack>

                  {/* Include Raw Content */}
                  <Stack gap="xs">
                    <Flex align="center" gap="xs">
                      <Text size="sm">{t('Include Raw Content')}</Text>
                      <Tooltip label={t('Include the raw content of each search result.')}>
                        <Text size="sm" c="gray">
                          ⓘ
                        </Text>
                      </Tooltip>
                    </Flex>
                    <Select
                      comboboxProps={{ withinPortal: true, withArrow: true }}
                      data={[
                        { value: 'none', label: 'None' },
                        { value: 'text', label: 'Text' },
                        { value: 'markdown', label: 'Markdown' },
                      ]}
                      value={ws.tavilyIncludeRawContent || 'none'}
                      onChange={(e) => e && setTavilyOption('tavilyIncludeRawContent', 'includeRawContent', e)}
                      maw={320}
                    />
                  </Stack>
                </Stack>
              )}

              {enabled && agent.optionSelects && agent.optionSelects.length > 0 && (
                <Stack mt="md" gap="sm">
                  {agent.optionSelects.map((field) => (
                    <Stack key={field.optionKey} gap="xs">
                      <Text size="sm">{t(field.label)}</Text>
                      <Select
                        comboboxProps={{ withinPortal: true, withArrow: true }}
                        data={field.data.map((d) => ({ value: d.value, label: d.label }))}
                        value={String(agentConfig.options?.[field.optionKey] ?? field.defaultValue)}
                        onChange={(e) => e !== null && setAgentOption(agent.id, field.optionKey, e)}
                        maw={320}
                      />
                    </Stack>
                  ))}
                </Stack>
              )}
            </Card>
          )
        })}
      </Stack>
    </Stack>
  )
}
