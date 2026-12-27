import { ActionIcon, alpha, Box, Button, Code, Collapse, Group, Modal, Paper, SimpleGrid, Space, Stack, Text } from '@mantine/core'
import {
  type Message,
  type MessageReasoningPart,
  type MessageToolCallPart,
  MessageToolCallPartSchema,
} from '@shared/types'
import {
  IconArrowRight,
  IconBulb,
  IconChevronRight,
  IconCircleCheckFilled,
  IconCircleXFilled,
  IconCode,
  IconCopy,
  IconDownload,
  IconExternalLink,
  IconLoader,
  IconPhoto,
  IconTool,
} from '@tabler/icons-react'
import clsx from 'clsx'
import { type FC, type ReactNode, useCallback, useState } from 'react'
import { useTranslation } from 'react-i18next'
import z from 'zod'
import { formatElapsedTime, useThinkingTimer } from '@/hooks/useThinkingTimer'
import { cn } from '@/lib/utils'
import { getToolName } from '@/packages/tools'
import type { SearchResultItem } from '@/packages/web-search'
import platform from '@/platform'
import * as toastActions from '@/stores/toastActions'
import { ScalableIcon } from '../common/ScalableIcon'

const ToolCallHeader: FC<{ part: MessageToolCallPart; action: ReactNode; onClick: () => void; badge?: ReactNode }> = (
  props
) => {
  return (
    <Paper withBorder radius="md" px="xs" onClick={props.onClick} className="cursor-pointer group">
      <Group justify="space-between" className="w-full">
        <Group gap="xs">
          <Text fw={600}>{getToolName(props.part.toolName)}</Text>
          <ScalableIcon icon={IconTool} color="var(--chatbox-tint-success)" />
          {props.badge}
          {props.part.state === 'call' ? (
            <ScalableIcon icon={IconLoader} className="animate-spin" color="var(--chatbox-tint-brand)" />
          ) : props.part.state === 'error' ? (
            <ScalableIcon icon={IconCircleXFilled} color="var(--chatbox-tint-error)" />
          ) : (
            <ScalableIcon icon={IconCircleCheckFilled} color="var(--chatbox-tint-success)" />
          )}
        </Group>
        <Space miw="xl" />
        {props.action}
      </Group>
    </Paper>
  )
}

const WebBrowsingToolCallPartSchema = MessageToolCallPartSchema.extend({
  toolName: z.literal('web_search'),
  args: z.object({
    query: z.string(),
  }),
  result: z
    .object({
      query: z.string(),
      searchResults: z.array(
        z.object({
          title: z.string(),
          snippet: z.string(),
          link: z.string(),
        })
      ),
      // T22: 实际执行搜索的引擎（客户端 agent id / 服务端 <provider>-server）
      engineId: z.string().optional(),
      engineName: z.string().optional(),
    })
    .optional(),
})

type WebBrowsingToolCallPart = MessageToolCallPart<
  { query: string },
  { query: string; searchResults: SearchResultItem[]; engineId?: string; engineName?: string }
>

const getSafeExternalHref = (raw: string): string | null => {
  const trimmed = raw.trim()
  if (!trimmed) return null

  if (!/^https?:\/\//i.test(trimmed)) {
    return null
  }

  try {
    return new URL(trimmed).toString()
  } catch (_error) {
    const encoded = trimmed.replace(/%(?![0-9A-Fa-f]{2})/g, '%25')
    try {
      return new URL(encoded).toString()
    } catch (_innerError) {
      return null
    }
  }
}

const SearchResultCard: FC<{ index: number; result: SearchResultItem }> = ({ index, result }) => {
  const href = getSafeExternalHref(result.link)

  const content = (
    <Paper radius="md" p={8} bg={'var(--chatbox-background-gray-secondary)'} maw={200} title={result.title}>
      <Text size="sm" truncate="end" m={0}>
        <b>{index + 1}.</b> {result.title}
      </Text>
      <Text size="xs" truncate="end" c="chatbox-tertiary" m={0} mt={4}>
        {result.link}
      </Text>
    </Paper>
  )

  if (!href) {
    return content
  }

  return (
    <Box component="a" href={href} target="_blank" rel="noopener noreferrer" className="no-underline">
      {content}
    </Box>
  )
}

const WebSearchToolCallUI: FC<{ part: WebBrowsingToolCallPart }> = ({ part }) => {
  const { t } = useTranslation()
  const [expaned, setExpand] = useState(false)
  // T22: 显示「这次搜索实际由谁执行」（服务端联网 / 客户端引擎）
  const engineName = part.result?.engineName
  return (
    <Stack gap="xs" mb="xs">
      <ToolCallHeader
        part={part}
        onClick={() => setExpand((prev) => !prev)}
        badge={
          engineName ? (
            <Text size="xs" c="chatbox-tertiary" m={0}>
              {engineName}
            </Text>
          ) : null
        }
        action={
          <ScalableIcon icon={IconChevronRight} className={clsx('transition-transform', expaned ? 'rotate-90' : '')} />
        }
      />
      <Collapse in={expaned}>
        <Stack gap="xs">
          <Group gap="xs" my={2}>
            <Text c="chatbox-tertiary" m={0}>
              {t('Search query')}:
            </Text>
            <Text fw={600} size="sm" m={0} fs="italic">
              {part.args.query}
            </Text>
            {engineName ? (
              <Text size="xs" c="chatbox-tertiary" m={0}>
                · {t('Search engine')}: {engineName}
              </Text>
            ) : null}
          </Group>
          {part.result && (
            <SimpleGrid cols={{ sm: 3, md: 4 }} spacing="xs">
              {part.result.searchResults.map((result, index) => (
                <SearchResultCard key={result.link} index={index} result={result} />
              ))}
            </SimpleGrid>
          )}
        </Stack>
      </Collapse>
      <Collapse in={!expaned}>
        {part.result && (
          <Group gap="xs" wrap="nowrap" className="overflow-x-auto" pb="xs">
            {part.result.searchResults.map((result, index) => (
              <SearchResultCard key={result.link} index={index} result={result} />
            ))}
          </Group>
        )}
      </Collapse>
    </Stack>
  )
}

// ===== T25: 图片搜索卡片（DeepSeek 图片搜索：text_to_image / image_to_image） =====

const ImageSearchItemSchema = z.object({
  title: z.string().optional(),
  pageUrl: z.string().optional(),
  imageUrl: z.string().nullable().optional(),
  thumbnailUrl: z.string().nullable().optional(),
  originUrl: z.string().optional(),
  alt: z.string().optional(),
  summary: z.string().optional(),
  siteName: z.string().nullable().optional(),
  siteIcon: z.string().nullable().optional(),
  date: z.string().nullable().optional(),
  score: z.number().optional(),
})

const ImageSearchToolCallPartSchema = MessageToolCallPartSchema.extend({
  toolName: z.literal('image_search'),
  args: z.object({
    query: z.string().optional(),
    mode: z.string().optional(),
    imageSource: z.string().optional(),
    imageUrl: z.string().optional(),
    count: z.number().optional(),
  }),
  result: z
    .object({
      query: z.string().optional(),
      mode: z.string().optional(),
      images: z.array(ImageSearchItemSchema),
      engineId: z.string().optional(),
      engineName: z.string().optional(),
      error: z.string().optional(),
    })
    .optional(),
})

type ImageSearchRow = z.infer<typeof ImageSearchItemSchema>
type ImageSearchResultPayload = NonNullable<z.infer<typeof ImageSearchToolCallPartSchema>['result']>
type ImageSearchToolCallPart = MessageToolCallPart<
  { query?: string; mode?: string; imageSource?: string; imageUrl?: string; count?: number },
  ImageSearchResultPayload
>

function getImageDisplayUrl(item: ImageSearchRow): string | undefined {
  return item.thumbnailUrl || item.imageUrl || item.originUrl || undefined
}

function getImageFullUrl(item: ImageSearchRow): string | undefined {
  return item.imageUrl || item.originUrl || item.thumbnailUrl || undefined
}

const ImageSearchCell: FC<{
  item: ImageSearchRow
  onPreview: () => void
  onDownload?: () => void
  downloading?: boolean
}> = ({ item, onPreview, onDownload, downloading }) => {
  const [broken, setBroken] = useState(false)
  const displayUrl = getImageDisplayUrl(item)
  const caption = item.title || item.alt || item.pageUrl || ''

  return (
    <Stack gap={4}>
      <Box
        className="group/image-cell relative overflow-hidden rounded-md bg-[var(--chatbox-background-gray-secondary)] cursor-pointer"
        style={{ height: 120 }}
        onClick={onPreview}
        title={caption}
      >
        {displayUrl && !broken ? (
          <img
            src={displayUrl}
            alt={item.alt || item.title || ''}
            loading="lazy"
            referrerPolicy="no-referrer"
            className="w-full h-full object-cover"
            onError={() => setBroken(true)}
          />
        ) : (
          <div className="w-full h-full flex flex-col items-center justify-center gap-1 text-chatbox-tertiary px-1">
            <ScalableIcon icon={IconPhoto} size={20} />
            <Text size="xs" c="chatbox-tertiary" ta="center" lineClamp={2}>
              {broken ? '图片已失效 / 无法加载' : '无图片链接'}
            </Text>
          </div>
        )}
        {/* T26: hover 下载按钮 */}
        {onDownload && getImageFullUrl(item) && (
          <ActionIcon
            size="sm"
            radius="xl"
            variant="filled"
            color="dark"
            className="absolute top-1 right-1 opacity-0 group-hover/image-cell:opacity-100 transition-opacity"
            title="下载图片"
            loading={downloading}
            onClick={(e) => {
              e.stopPropagation()
              onDownload()
            }}
          >
            <ScalableIcon icon={IconDownload} size={14} />
          </ActionIcon>
        )}
      </Box>
      <Text size="xs" c="chatbox-tertiary" truncate title={caption} m={0}>
        {caption}
      </Text>
    </Stack>
  )
}

/** T26: 图片下载文件名（标题/alt/站点 → 安全文件名） */
function buildImageDownloadName(item: ImageSearchRow): string {
  const base = (item.title || item.alt || item.siteName || 'image')
    .replace(/[\\/:*?"<>|\r\n]+/g, '_')
    .trim()
    .slice(0, 50)
  return base || 'image'
}

const ImageSearchToolCallUI: FC<{ part: ImageSearchToolCallPart }> = ({ part }) => {
  const { t } = useTranslation()
  const [expanded, setExpanded] = useState(false)
  const [preview, setPreview] = useState<ImageSearchRow | null>(null)
  // T26: 下载图片到本地（主进程拉取外链 + 另存为对话框）
  const [downloadingUrl, setDownloadingUrl] = useState<string | null>(null)
  const handleDownload = useCallback(async (item: ImageSearchRow) => {
    const url = getImageFullUrl(item)
    if (!url) {
      toastActions.add('该图片没有可下载的链接（可能已过期，请重新搜索）')
      return
    }
    const name = buildImageDownloadName(item)
    setDownloadingUrl(url)
    try {
      if (platform.downloadImageToFile) {
        const res = await platform.downloadImageToFile(url, name)
        if (res?.success) {
          toastActions.add(res.path ? `图片已保存：${res.path}` : '图片已保存')
        } else if (!res?.canceled) {
          toastActions.add(res?.error || '图片下载失败')
        }
      } else {
        await platform.exporter.exportByUrl(`${name}.png`, url)
      }
    } catch (error) {
      toastActions.add(error instanceof Error ? error.message : '图片下载失败')
    } finally {
      setDownloadingUrl(null)
    }
  }, [])

  const result = part.result
  const images = result?.images ?? []
  const engineName = result?.engineName
  const mode =
    result?.mode ||
    part.args.mode ||
    (part.args.imageSource === 'url' || part.args.imageUrl ? 'image_to_image' : 'text_to_image')
  const query = result?.query || part.args.query || ''
  const modeLabel = mode === 'image_to_image' ? '以图搜图' : '以文搜图'

  return (
    <Stack gap="xs" mb="xs">
      <ToolCallHeader
        part={part}
        onClick={() => setExpanded((prev) => !prev)}
        badge={
          engineName ? (
            <Text size="xs" c="chatbox-tertiary" m={0}>
              {engineName}
            </Text>
          ) : null
        }
        action={
          <ScalableIcon icon={IconChevronRight} className={clsx('transition-transform', expanded ? 'rotate-90' : '')} />
        }
      />

      <Collapse in={expanded}>
        <Stack gap="xs">
          <Group gap="xs" my={2}>
            <Text c="chatbox-tertiary" m={0}>
              {t('Search query')}:
            </Text>
            <Text fw={600} size="sm" m={0} fs="italic">
              {query || `(${modeLabel})`}
            </Text>
            <Text size="xs" c="chatbox-tertiary" m={0}>
              · {modeLabel}
              {mode === 'image_to_image' && part.args.imageSource === 'url' && part.args.imageUrl
                ? ` · 参考图: ${part.args.imageUrl}`
                : mode === 'image_to_image'
                  ? ' · 参考图: 会话中最近一张用户图片'
                  : ''}
            </Text>
          </Group>

          {result?.error && (
            <Text size="sm" c="chatbox-error" m={0}>
              {result.error}
            </Text>
          )}

          {images.length > 0 ? (
            <SimpleGrid cols={{ base: 2, sm: 4, md: 5 }} spacing="xs" verticalSpacing="xs">
              {images.map((item, index) => (
                <ImageSearchCell
                  key={`${item.pageUrl || item.title || 'img'}-${index}`}
                  item={item}
                  onPreview={() => setPreview(item)}
                  onDownload={() => handleDownload(item)}
                  downloading={!!downloadingUrl && downloadingUrl === getImageFullUrl(item)}
                />
              ))}
            </SimpleGrid>
          ) : (
            !result?.error && (
              <Text size="sm" c="chatbox-tertiary" m={0}>
                {part.state === 'call' ? '正在搜索图片…' : '没有找到相关图片'}
              </Text>
            )
          )}

          {images.length > 0 && (
            <Text size="xs" c="chatbox-tertiary" m={0}>
              图片由 DeepSeek 图片搜索提供（外链 7 天内有效，过期请重新搜索）
            </Text>
          )}
        </Stack>
      </Collapse>

      <Collapse in={!expanded}>
        {result?.error ? (
          <Text size="sm" c="chatbox-error" m={0}>
            {result.error}
          </Text>
        ) : images.length > 0 ? (
          <Group gap="xs" wrap="nowrap" className="overflow-x-auto" pb="xs">
            {images.slice(0, 12).map((item, index) => (
              <Box
                key={`${item.pageUrl || item.title || 'img'}-${index}-mini`}
                className="flex-none rounded-md overflow-hidden bg-[var(--chatbox-background-gray-secondary)] cursor-pointer"
                style={{ width: 84, height: 84 }}
                onClick={() => setPreview(item)}
                title={item.title || item.alt || ''}
              >
                {getImageDisplayUrl(item) ? (
                  <img
                    src={getImageDisplayUrl(item)}
                    alt={item.alt || item.title || ''}
                    loading="lazy"
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <div className="w-full h-full flex items-center justify-center text-chatbox-tertiary">
                    <ScalableIcon icon={IconPhoto} size={18} />
                  </div>
                )}
              </Box>
            ))}
          </Group>
        ) : null}
      </Collapse>

      <Modal
        opened={!!preview}
        onClose={() => setPreview(null)}
        title={preview?.title || preview?.alt || t('Image Search')}
        size="xl"
        centered
      >
        {preview && (
          <Stack gap="sm">
            {getImageFullUrl(preview) ? (
              <img
                src={getImageFullUrl(preview)}
                alt={preview.alt || preview.title || ''}
                referrerPolicy="no-referrer"
                className="max-w-full max-h-[70vh] mx-auto object-contain rounded"
              />
            ) : (
              <Text c="chatbox-tertiary">没有可预览的图片链接（临时外链可能已过期，请重新搜索）</Text>
            )}
            {preview.summary && (
              <Text size="sm" c="chatbox-secondary">
                {preview.summary}
              </Text>
            )}
            <Group gap="xs">
              {getImageFullUrl(preview) && (
                <Button
                  size="xs"
                  variant="filled"
                  leftSection={<ScalableIcon icon={IconDownload} size={14} />}
                  loading={!!downloadingUrl && downloadingUrl === getImageFullUrl(preview)}
                  onClick={() => handleDownload(preview)}
                >
                  下载图片
                </Button>
              )}
              {preview.pageUrl && (
                <Button
                  size="xs"
                  variant="light"
                  leftSection={<ScalableIcon icon={IconExternalLink} size={14} />}
                  onClick={() => preview.pageUrl && platform.openLink(preview.pageUrl)}
                >
                  打开来源页
                </Button>
              )}
              {getImageFullUrl(preview) && (
                <Button
                  size="xs"
                  variant="subtle"
                  onClick={() => {
                    const url = getImageFullUrl(preview)
                    if (url) platform.openLink(url)
                  }}
                >
                  打开原图
                </Button>
              )}
              {preview.siteName && (
                <Text size="xs" c="chatbox-tertiary" m={0}>
                  {preview.siteName}
                </Text>
              )}
            </Group>
          </Stack>
        )}
      </Modal>
    </Stack>
  )
}

const GeneralToolCallUI: FC<{ part: MessageToolCallPart }> = ({ part }) => {
  const { t } = useTranslation()
  const [expaned, setExpand] = useState(false)
  return (
    <Stack gap="xs" mb="xs">
      <ToolCallHeader
        part={part}
        onClick={() => setExpand((prev) => !prev)}
        action={
          <ScalableIcon icon={IconChevronRight} className={clsx('transition-transform', expaned ? 'rotate-90' : '')} />
        }
      />

      <Collapse in={expaned}>
        <Paper withBorder radius="md" p="sm">
          <Stack gap="xs">
            <Group gap="xs" c="chatbox-tertiary">
              <ScalableIcon icon={IconCode} />
              <Text fw={600} size="xs" c="chatbox-tertiary" m="0">
                {t('Arguments')}
              </Text>
            </Group>
            <Box>
              <Code block>{JSON.stringify(part.args, null, 2)}</Code>
            </Box>
          </Stack>
          {!!part.result && (
            <Stack gap="xs" className="mt-2">
              <Group gap="xs" c="chatbox-tertiary">
                <ScalableIcon icon={IconArrowRight} />
                <Text fw={600} size="xs" c="chatbox-tertiary" m="0">
                  {t('Result')}
                </Text>
              </Group>
              <Box>
                <Code block>{JSON.stringify(part.result, null, 2)}</Code>
              </Box>
            </Stack>
          )}
        </Paper>
      </Collapse>
    </Stack>
  )
}

export const ToolCallPartUI: FC<{ part: MessageToolCallPart }> = ({ part }) => {
  // T25: 图片搜索卡片（DeepSeek 图片搜索）
  if (part.toolName === 'image_search') {
    const parsedImagePart = ImageSearchToolCallPartSchema.safeParse(part)
    if (parsedImagePart.success) {
      return <ImageSearchToolCallUI part={parsedImagePart.data as ImageSearchToolCallPart} />
    }
  }
  if (part.toolName === 'web_search') {
    const parsedPart = WebBrowsingToolCallPartSchema.safeParse(part)
    if (parsedPart.success) {
      return <WebSearchToolCallUI part={parsedPart.data as WebBrowsingToolCallPart} />
    }
  }
  return <GeneralToolCallUI part={part} />
}

export const ReasoningContentUI: FC<{
  message: Message
  part?: MessageReasoningPart
  onCopyReasoningContent: (content: string) => (e: React.MouseEvent<HTMLButtonElement>) => void
}> = ({ message, part, onCopyReasoningContent }) => {
  const reasoningContent = part?.text || message.reasoningContent || ''
  const { t } = useTranslation()
  const isThinking =
    (message.generating &&
      part &&
      message.contentParts &&
      message.contentParts.length > 0 &&
      message.contentParts[message.contentParts.length - 1] === part) ||
    false
  const [isExpanded, setIsExpanded] = useState<boolean>(false)

  // Timer state management:
  // - elapsedTime: Real-time updates while thinking is active (updates every 100ms)
  // - isThinking: True when message is generating AND this reasoning part is the last content part
  // - shouldShowTimer: Only show timer for streaming responses, hide for non-streaming
  const elapsedTime = useThinkingTimer(part?.startTime, isThinking)
  const shouldShowTimer = message.isStreamingMode === true // Show timer only when explicitly marked as streaming

  // Timer display logic with clear priority order:
  // 1. If we have a final duration (thinking completed), always show it (persistent display)
  // 2. If actively thinking and we have elapsed time, show real-time updates
  // 3. Otherwise show 0 (fallback for edge cases)
  // This ensures the timer stops immediately when thinking ends and persists the final duration
  const displayTime =
    part?.duration && part.duration > 0 ? part.duration : isThinking && elapsedTime > 0 ? elapsedTime : 0

  const toggleExpanded = useCallback(() => {
    setIsExpanded((prev) => !prev)
  }, [])

  return (
    <Paper withBorder radius="md" mb="xs">
      <Box onClick={toggleExpanded} className="cursor-pointer group">
        <Group px="xs" justify="space-between" className="w-full">
          <Group gap="xs" className={cn(isThinking ? 'animate-pulse' : '')}>
            <ScalableIcon icon={IconBulb} color="var(--chatbox-tint-warning)" />
            <Text fw={600} size="sm">
              {isThinking ? t('Thinking') : t('Deeply thought')}
            </Text>
            {reasoningContent.length > 0 && shouldShowTimer && (
              <Text size="xs" c="chatbox-tertiary">
                ({formatElapsedTime(displayTime)})
              </Text>
            )}
          </Group>
          <Space miw="xl" />
          <Group gap="xs">
            <ActionIcon
              variant="subtle"
              c="chatbox-gray"
              size="sm"
              onClick={(e) => {
                e.stopPropagation()
                onCopyReasoningContent(reasoningContent)(e)
              }}
              aria-label={t('Copy reasoning content')}
            >
              <ScalableIcon icon={IconCopy} />
            </ActionIcon>

            <ScalableIcon
              icon={IconChevronRight}
              className={clsx('transition-transform', isExpanded ? 'rotate-90' : '')}
            />
          </Group>
        </Group>
      </Box>

      <Collapse in={isExpanded}>
        <Box
          style={{
            borderTop: '1px solid var(--paper-border-color)',
          }}
        >
          <Text size="sm" px={'sm'} style={{ whiteSpace: 'pre-line', lineHeight: 1.5 }}>
            {reasoningContent}
          </Text>
        </Box>
      </Collapse>
    </Paper>
  )
}
