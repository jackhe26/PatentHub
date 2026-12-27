import { Button, Flex, PasswordInput, Stack, Text, Title } from '@mantine/core'
import type { DocumentParserType } from '@shared/types/settings'
import { useCallback, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AdaptiveSelect } from '@/components/AdaptiveSelect'
import platform from '@/platform'
import { getPlatformDefaultDocumentParser, useSettingsStore } from '@/stores/settingsStore'

const ALL_PARSER_OPTIONS: {
  value: DocumentParserType
  label: string
  desktopOnly?: boolean
  mobileWebOnly?: boolean
}[] = [
  { value: 'deepseek', label: 'DeepSeek 平台解析（推荐）' },
  { value: 'kimi', label: 'Kimi 平台解析' },
  { value: 'none', label: 'Text Only' }, // Basic text file support only
  { value: 'local', label: 'Local' }, // Available on all platforms (desktop uses pdf-parse, mobile/web uses pdf.js)
  // T23: Chatbox AI 文档解析已移除（聊天里不再使用；知识库的 Chatbox AI 解析器不受影响）
  { value: 'mineru', label: 'MinerU', desktopOnly: true }, // Only available on desktop (requires IPC)
]

const PARSER_DESCRIPTIONS: Partial<Record<DocumentParserType, string>> = {
  deepseek:
    '把 PDF / Word / PPT / 图片等上传到 DeepSeek Files API 由平台解析，模型直接读原文（含扫描件、图表）；需要 DeepSeek API Key，且会话模型需选 deepseek-flash。若当前聊天模型不是 deepseek-flash（如 Kimi / Claude / GPT），会自动改用文本解析（优先 Kimi 平台抽取 → 本地解析），附件卡片会显示实际解析方式。上传失败会自动回退到本地解析。',
  kimi: '把 PDF / Word / PPT / Excel 等上传到 Kimi Files API（file-extract）抽取为 Markdown 文本后加入对话；需要 Moonshot (Kimi) API Key（复用「模型提供商」里的 Key）。文件抽取限时免费；扫描件抽不到文本时会自动回退到本地解析。',
  none: 'Only supports basic text files (.txt, .md, .json, code files, etc.). For PDF and Office files, please choose DeepSeek / Kimi parser.',
  local:
    'Uses built-in document parsing feature, supports common file types. Free usage, no compute points will be consumed.',
  mineru: 'Third-party cloud parsing service, supports PDF and most Office files. Requires API token.',
}

interface DocumentParserSettingsProps {
  showTitle?: boolean
}

export function DocumentParserSettings({ showTitle = true }: DocumentParserSettingsProps) {
  const { t } = useTranslation()

  const extension = useSettingsStore((state) => state.extension)
  const setSettings = useSettingsStore((state) => state.setSettings)

  const documentParser = extension?.documentParser
  const mineruToken = documentParser?.mineru?.apiToken || ''

  const [testingConnection, setTestingConnection] = useState(false)
  const [connectionResult, setConnectionResult] = useState<boolean | undefined>()

  const parserOptions = useMemo(() => {
    const isDesktop = platform.type === 'desktop'
    return ALL_PARSER_OPTIONS.filter((opt) => {
      if (opt.desktopOnly && !isDesktop) return false
      if (opt.mobileWebOnly && isDesktop) return false
      return true
    })
  }, [])

  // T23: 旧配置若还是 'chatbox-ai'（已移除），按本地解析显示与处理
  const rawParserType = documentParser?.type || getPlatformDefaultDocumentParser().type
  const currentParserType = (rawParserType as string) === 'chatbox-ai' ? 'local' : rawParserType

  const handleParserTypeChange = useCallback(
    (value: string | null) => {
      if (!value) return
      setSettings({
        extension: {
          ...extension,
          documentParser: {
            ...documentParser,
            type: value as DocumentParserType,
          },
        },
      })
      setConnectionResult(undefined)
    },
    [setSettings, extension, documentParser]
  )

  const handleMineruTokenChange = useCallback(
    (value: string) => {
      setConnectionResult(undefined)
      setSettings({
        extension: {
          ...extension,
          documentParser: {
            ...documentParser,
            type: documentParser?.type || 'mineru',
            mineru: { apiToken: value },
          },
        },
      })
    },
    [setSettings, extension, documentParser]
  )

  const handleTestConnection = useCallback(async () => {
    if (!mineruToken.trim()) return

    setTestingConnection(true)
    setConnectionResult(undefined)

    try {
      const result = await platform.getKnowledgeBaseController().testMineruConnection(mineruToken)
      setConnectionResult(result.success)
    } catch {
      setConnectionResult(false)
    } finally {
      setTestingConnection(false)
    }
  }, [mineruToken])

  return (
    <Stack p="md" gap="xxl">
      {showTitle && <Title order={5}>{t('Document Parser')}</Title>}

      <AdaptiveSelect
        comboboxProps={{ withinPortal: true, withArrow: true }}
        data={parserOptions.map((opt) => ({
          value: opt.value,
          label: t(opt.label),
        }))}
        value={currentParserType}
        onChange={handleParserTypeChange}
        label={t('Parser Type')}
        maw={320}
      />

      <Text size="xs" c="chatbox-gray">
        {t(PARSER_DESCRIPTIONS[currentParserType] || '')}
      </Text>

      {currentParserType === 'mineru' && (
        <Stack gap="xs">
          <Text fw="600">{t('MinerU API Token')}</Text>
          <Flex align="center" gap="xs">
            <PasswordInput
              flex={1}
              maw={320}
              value={mineruToken}
              onChange={(e) => handleMineruTokenChange(e.currentTarget.value)}
              error={connectionResult === false}
            />
            <Button
              color="blue"
              variant="light"
              onClick={handleTestConnection}
              loading={testingConnection}
              disabled={!mineruToken.trim()}
            >
              {t('Check')}
            </Button>
          </Flex>

          {typeof connectionResult === 'boolean' ? (
            connectionResult ? (
              <Text size="xs" c="chatbox-success">
                {t('Connection successful!')}
              </Text>
            ) : (
              <Text size="xs" c="chatbox-error">
                {t('API key invalid!')}
              </Text>
            )
          ) : null}
          <Button
            variant="transparent"
            size="compact-xs"
            px={0}
            className="self-start"
            onClick={() => platform.openLink('https://mineru.net/apiManage')}
          >
            {t('Get API Token')}
          </Button>
        </Stack>
      )}
    </Stack>
  )
}

export default DocumentParserSettings
