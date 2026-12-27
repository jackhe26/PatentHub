import NiceModal, { useModal } from '@ebay/nice-modal-react'
import { Button, Checkbox, Flex, Loader, NumberInput, Select, Stack, Text, TextInput, Tooltip } from '@mantine/core'
import type { ProviderModelInfo } from '@shared/types'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { createModelDependencies } from '@/adapters'
import { AdaptiveSelect } from '@/components/AdaptiveSelect'
import { AdaptiveModal } from '@/components/common/AdaptiveModal'
import platform from '@/platform'
import { useSettingsStore } from '@/stores/settingsStore'
import { detectModelInfo } from '@/utils/model-capabilities'
import { type ModelTestState, testModelCapabilities } from '@/utils/model-tester'

const ModelEdit = NiceModal.create((props: { model?: ProviderModelInfo; providerId?: string }) => {
  const modal = useModal()
  const { t } = useTranslation()
  const settings = useSettingsStore((state) => state)

  const isNew = !props.model
  const [modelId, setModelId] = useState(props.model?.modelId || '')
  const [nickname, setNickname] = useState(props.model?.nickname || '')
  const [capabilities, setCapabilities] = useState(props.model?.capabilities || [])
  const [type, setType] = useState<ProviderModelInfo['type']>(props.model?.type || 'chat')
  const [contextWindow, setContextWindow] = useState<number | undefined>(props.model?.contextWindow)
  const [maxOutput, setMaxOutput] = useState<number | undefined>(props.model?.maxOutput)
  const [testState, setTestState] = useState<ModelTestState>({
    testing: false,
  })
  // T24: 自动识别能力（视觉 / 推理 / 工具使用）——用户手动改过之后不再自动覆盖
  const [capsTouched, setCapsTouched] = useState(false)
  const [autoDetectHint, setAutoDetectHint] = useState<string | null>(null)

  const typeOptions = [
    { value: 'chat', label: t('Chat')?.toString() ?? 'Chat' },
    { value: 'embedding', label: t('Embedding')?.toString() ?? 'Embedding' },
    { value: 'rerank', label: t('Rerank')?.toString() ?? 'Rerank' },
  ]

  useEffect(() => {
    setModelId(props.model?.modelId || '')
    setNickname(props.model?.nickname || '')
    setCapabilities(props.model?.capabilities || [])
    setType(props.model?.type || 'chat')
    setContextWindow(props.model?.contextWindow)
    setMaxOutput(props.model?.maxOutput)
    setTestState({ testing: false })
    setCapsTouched(false)
    setAutoDetectHint(null)
  }, [props])

  // T24: 打开弹窗 / 填写 Model ID 后，自动识别能力（models.dev + 模型名启发式）并勾选
  //  - 用户手动勾选过（capsTouched）或模型已保存了能力 → 不再自动改
  useEffect(() => {
    if (capsTouched) return
    if (props.model?.capabilities?.length) return
    if (type !== 'chat') return
    const id = modelId.trim()
    if (!id) return
    let cancelled = false
    const timer = setTimeout(async () => {
      try {
        const detected = await detectModelInfo(id)
        if (cancelled) return
        const capLabelMap: Record<string, string> = {
          vision: t('Vision'),
          reasoning: t('Reasoning'),
          tool_use: t('Tool use'),
        }
        const labels: string[] = []
        if (detected.capabilities.length > 0) {
          setCapabilities((prev) => Array.from(new Set([...(prev || []), ...detected.capabilities])))
          labels.push(...detected.capabilities.map((c) => capLabelMap[c] || c))
        }
        if (detected.contextWindow) {
          setContextWindow((prev) => prev ?? detected.contextWindow)
        }
        if (detected.maxOutput) {
          setMaxOutput((prev) => prev ?? detected.maxOutput)
        }
        if (labels.length > 0) {
          setAutoDetectHint(labels.join(' / '))
        }
      } catch {
        // 识别失败忽略（用户仍可手动勾选）
      }
    }, 350)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [modelId, type, capsTouched, props.model])

  const handleTestModel = async () => {
    if (!modelId || !props.providerId) return

    const configs = await platform.getConfig()
    const dependencies = await createModelDependencies()

    await testModelCapabilities({
      providerId: props.providerId,
      modelId,
      settings,
      configs,
      dependencies,
      onStateChange: (state) => {
        setTestState(state)

        // Auto-enable capabilities based on test results
        if (state.visionTest?.status === 'success') {
          setCapabilities((prev = []) => (prev.includes('vision') ? prev : [...prev, 'vision']))
        }
        if (state.toolTest?.status === 'success') {
          setCapabilities((prev = []) => (prev.includes('tool_use') ? prev : [...prev, 'tool_use']))
        }
      },
    })
  }

  const handleCancel = () => {
    modal.resolve()
    modal.hide()
  }

  const handleSave = () => {
    modal.resolve({
      modelId,
      type,
      nickname: nickname || undefined,
      capabilities,
      contextWindow,
      maxOutput,
    })
    modal.hide()
  }

  return (
    <AdaptiveModal
      keepMounted={false}
      opened={modal.visible}
      onClose={handleCancel}
      title={t('Edit Model')}
      centered={true}
      w={456}
    >
      <Stack gap="md">
        {/* Model ID & NickName */}
        <Stack gap="xs">
          <Flex align="center" gap="lg">
            <Stack gap={0}>
              <Text>{t('Model ID')}</Text>
              <Text className="select-none h-0 overflow-hidden opacity-0">{t('Nickname')}</Text>
            </Stack>
            <TextInput disabled={!isNew} flex={1} value={modelId} onChange={(e) => setModelId(e.currentTarget.value)} />
          </Flex>
          <Flex align="center" gap="lg">
            <Stack gap={0}>
              <Text className="select-none h-0 overflow-hidden opacity-0">{t('Model ID')}</Text>
              <Text>{t('Nickname')}</Text>
            </Stack>
            <TextInput
              placeholder={String(t('optional') ?? 'optional')}
              flex={1}
              value={nickname}
              onChange={(e) => setNickname(e.target.value)}
            />
          </Flex>
        </Stack>

        {/* Model Type */}
        <Stack gap="xs">
          <Text fw="600">{t('Model Type')}</Text>
          <AdaptiveSelect
            classNames={{ dropdown: 'pointer-events-auto' }}
            comboboxProps={{ withinPortal: false }}
            allowDeselect={false}
            styles={{
              label: {
                fontWeight: 400,
              },
            }}
            data={typeOptions}
            value={type}
            onChange={(v) => setType(v as ProviderModelInfo['type'])}
          />
        </Stack>

        {/* Capabilities */}
        {type === 'chat' && (
          <Stack gap="xs">
            <Text fw="600">{t('Capabilities')}</Text>
            <Flex align="center" gap="md">
              <Checkbox
                flex={1}
                label={t('Vision')}
                checked={capabilities?.includes('vision')}
                onChange={(e) => {
                  setCapsTouched(true)
                  const checked = e.currentTarget.checked
                  if (checked) {
                    setCapabilities([...(capabilities || []), 'vision'])
                  } else {
                    setCapabilities([...(capabilities?.filter((c) => c !== 'vision') || [])])
                  }
                }}
              />
              <Checkbox
                flex={1}
                label={t('Reasoning')}
                checked={capabilities?.includes('reasoning')}
                onChange={(e) => {
                  setCapsTouched(true)
                  const checked = e.currentTarget.checked
                  if (checked) {
                    setCapabilities([...(capabilities || []), 'reasoning'])
                  } else {
                    setCapabilities([...(capabilities?.filter((c) => c !== 'reasoning') || [])])
                  }
                }}
              />
              <Checkbox
                flex={1}
                label={t('Tool use')}
                checked={capabilities?.includes('tool_use')}
                onChange={(e) => {
                  setCapsTouched(true)
                  const checked = e.currentTarget.checked
                  if (checked) {
                    setCapabilities([...(capabilities || []), 'tool_use'])
                  } else {
                    setCapabilities([...(capabilities?.filter((c) => c !== 'tool_use') || [])])
                  }
                }}
              />
            </Flex>
            {/* T24: 自动识别结果提示 */}
            {autoDetectHint && (
              <Text size="xs" c="chatbox-gray">
                已根据模型信息自动勾选：{autoDetectHint}（可手动调整）
              </Text>
            )}
          </Stack>
        )}

        {/* Context Window and Max Output */}
        <Stack gap="xs">
          <Text fw="600">{t('Advanced Settings')}</Text>
          <Flex gap="md">
            <Stack gap="xs" flex={1}>
              <Text size="sm">{t('Context Window')}</Text>
              <NumberInput
                placeholder={String(t('e.g. 128000'))}
                value={contextWindow}
                onChange={(value) => setContextWindow(typeof value === 'number' ? value : undefined)}
                min={1}
                max={10_000_000}
                step={1000}
                thousandSeparator=","
                clampBehavior="strict"
              />
            </Stack>
            <Stack gap="xs" flex={1}>
              <Text size="sm">{t('Max Output Tokens')}</Text>
              <NumberInput
                placeholder={String(t('e.g. 4096'))}
                value={maxOutput}
                onChange={(value) => setMaxOutput(typeof value === 'number' ? value : undefined)}
                min={1}
                max={1_000_000}
                step={100}
                thousandSeparator=","
                clampBehavior="strict"
              />
            </Stack>
          </Flex>
        </Stack>

        <AdaptiveModal.Actions>
          {testState.basicTest?.status === 'success' ? (
            <Text c="chatbox-success" className="text-center">
              {t('Test successful')}
            </Text>
          ) : testState.basicTest?.status === 'error' ? (
            <Tooltip label={testState.basicTest.error} multiline maw={300}>
              <Text c="chatbox-error" style={{ cursor: 'help' }} className="text-center">
                {t('Test failed')}
              </Text>
            </Tooltip>
          ) : null}
          <AdaptiveModal.CloseButton onClick={handleCancel} />
          <Button variant="light" onClick={handleTestModel}>
            {testState.testing ? <Loader size="xs" /> : t('Test Model')}
          </Button>
          <Button onClick={handleSave}>{t('Save')}</Button>
        </AdaptiveModal.Actions>
      </Stack>
    </AdaptiveModal>
  )
})

export default ModelEdit
