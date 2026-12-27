import { isTextFilePath } from '@shared/file-extensions'
import { canModelConsumeProviderFileId } from '@shared/utils/provider-file-capability'
import type {
  ExportChatFormat,
  ExportChatScope,
  Session,
  SessionMeta,
  SessionSettings,
  SessionThread,
  SessionThreadBrief,
  Settings,
} from '@shared/types'
import type { DocumentParserConfig } from '@shared/types/settings'
import { getMessageText, migrateMessage } from '@shared/utils/message'
import { describeUnusableLinkContent, isUsableLinkContent } from '@shared/utils/link-content'
import { pick } from 'lodash'
import i18n from '@/i18n'
import { formatChatAsHtml, formatChatAsMarkdown, formatChatAsPdf, formatChatAsTxt } from '@/lib/format-chat'
import { getLogger } from '@/lib/utils'
import { PREVIEW_LINES } from '@/packages/context-management/attachment-payload'
import * as remote from '@/packages/remote'
import { fetchWithKimi } from '@/packages/web-search/kimi'
import { estimateTokens, getTokenizerType } from '@/packages/token'
import platform from '@/platform'
import storage from '@/storage'
import { StorageKey, StorageKeyGenerator } from '@/storage/StoreStorage'
import { migrateSession, sortSessions } from '@/utils/session-utils'
import * as defaults from '../../shared/defaults'
import { createMessage, type Message, SessionSettingsSchema, TOKEN_CACHE_KEYS } from '../../shared/types'
import { lastUsedModelStore } from './lastUsedModelStore'
import {
  isDeepSeekUploadSupported,
  resolveDeepSeekFilePurpose,
  uploadDeepSeekFile,
} from '@shared/models/deepseek-anthropic'
import {
  deleteKimiFile,
  getKimiFileContent,
  isKimiFileExtractSupported,
  uploadKimiFile,
} from '@shared/models/kimi-files'
import * as settingActions from './settingActions'
import { getPlatformDefaultDocumentParser, settingsStore } from './settingsStore'

const log = getLogger('session-helpers')

/** T10: 取 DeepSeek API Key（复用「模型提供商」里 DeepSeek 的 Key） */
function getDeepSeekApiKey(): string {
  return settingsStore.getState().providers?.['deepseek']?.apiKey?.trim() || ''
}

/**
 * T10: DeepSeek 平台解析 —— 上传到 Files API，返回 file_id，由模型直读原文（含扫描件/图表）
 * 失败时抛出，由调用方回退本地解析
 */
async function parseFileWithDeepSeek(
  file: File,
  uniqKey: string
): Promise<{
  content: string
  storageKey: string
  tokenCountMap: Record<string, number>
  providerFileId: string
  parserUsed: string
}> {
  const apiKey = getDeepSeekApiKey()
  if (!apiKey) {
    throw new Error('DeepSeek API Key is required for DeepSeek file parsing')
  }
  const parserConfig = getEffectiveDocumentParserConfig()
  const purpose = resolveDeepSeekFilePurpose(file.name, file.type || '', !!parserConfig.deepseek?.textOnly)
  const uploaded = await uploadDeepSeekFile({ apiKey, file, filename: file.name, purpose })
  if (!uploaded?.id) {
    throw new Error('DeepSeek 文件上传未返回 file_id')
  }
  await storage.setItem(`${uniqKey}_meta`, {
    providerFileId: uploaded.id,
    purpose,
    provider: 'deepseek',
    parserUsed: 'deepseek',
  })
  // T22: parserUsed 用于附件卡片显示「DeepSeek 服务端直读」
  return { content: '', storageKey: uniqKey, tokenCountMap: {}, providerFileId: uploaded.id, parserUsed: 'deepseek' }
}

/** T20: 取 Kimi / Moonshot API Key（复用「模型提供商」里 Moonshot 的 Key） */
function getKimiApiKey(): string {
  return settingsStore.getState().providers?.['moonshot']?.apiKey?.trim() || ''
}

/**
 * T20: Kimi 平台文件解析 —— file-extract 抽取 Markdown 文本（放入消息上下文）
 *  - 失败（含扫描件抽出空文本）抛错，由调用方回退本地解析
 *  - 取完文本即删云端文件（释放 10GiB 组织配额；本地 blob 已是缓存）
 */
async function parseFileWithKimi(
  file: File,
  uniqKey: string
): Promise<{ content: string; storageKey: string; tokenCountMap: Record<string, number>; parserUsed: string }> {
  const apiKey = getKimiApiKey()
  if (!apiKey) {
    throw new Error('Moonshot (Kimi) API Key is required for Kimi file parsing')
  }
  const uploaded = await uploadKimiFile({ apiKey, file, filename: file.name })
  if (!uploaded?.id) {
    throw new Error('Kimi 文件上传未返回 file_id')
  }
  let content = ''
  try {
    content = await getKimiFileContent({ apiKey, fileId: uploaded.id })
  } finally {
    deleteKimiFile({ apiKey, fileId: uploaded.id }).catch(() => {})
  }
  if (!content || content.trim().length < 10) {
    throw new Error('Kimi 未抽取到有效文本（可能是扫描件）')
  }
  await storage.setBlob(uniqKey, content)
  const tokenCountMap: Record<string, number> = {
    [TOKEN_CACHE_KEYS.default]: estimateTokens(content),
    [TOKEN_CACHE_KEYS.deepseek]: estimateTokens(content, { provider: '', modelId: 'deepseek' }),
  }
  await storage.setItem(`${uniqKey}_tokenMap`, tokenCountMap)
  await storage.setItem(`${uniqKey}_meta`, { provider: 'kimi', fileId: uploaded.id, parserUsed: 'kimi' })
  return { content, storageKey: uniqKey, tokenCountMap, parserUsed: 'kimi' }
}

/** T21: 扫描件/无文本时给出可读错误（不再静默返回 0 B 空附件） */
function emptyTextError(detail?: string): Error {
  return new Error(
    `附件未抽取到文本：当前模型无法直接读取该文件，且本地解析也没有文本（可能是扫描件）${detail ? `（${detail}）` : ''}。请在「设置 → 文档解析」改用支持 OCR 的解析器（如 Kimi 平台解析）后重新添加文件`
  )
}

/**
 * T21: 为「不能直接消费 providerFileId 的模型」（如 Kimi）取文本：
 *   ① Kimi 平台 file-extract（有 Key 且格式支持，含扫描件 OCR）
 *   ② 本地解析
 * 两者都拿不到文本时抛错，避免生成一个 0 B 的空附件（模型什么都看不到）
 */
async function parseFileAsText(
  file: File,
  uniqKey: string
): Promise<{
  content: string
  storageKey: string
  tokenCountMap: Record<string, number>
  tempPath?: string
  parserUsed?: string
}> {
  if (getKimiApiKey() && isKimiFileExtractSupported(file.name, file.type || '')) {
    try {
      return await parseFileWithKimi(file, uniqKey)
    } catch (error) {
      log.info('[kimi-parser] 平台解析失败，回退本地解析:', error)
    }
  }
  const local = await parseFileWithLocalParser(file, uniqKey)
  if (!local.content || !local.content.trim()) {
    throw emptyTextError()
  }
  return local
}

function getCurrentTokenizerType(): 'default' | 'deepseek' {
  const currentModel = lastUsedModelStore.getState().chat
  return getTokenizerType(currentModel)
}

export function computePreviewMetadata(
  content: string,
  tokenizerType: 'default' | 'deepseek',
  existingTokenMap: Record<string, number> = {}
): {
  lineCount: number
  byteLength: number
  tokenCountMap: Record<string, number>
  tokenCalculatedAt: Record<string, number>
} {
  const lineCount = content.split('\n').length
  const byteLength = new TextEncoder().encode(content).length
  const now = Date.now()

  const previewContent = content.split('\n').slice(0, PREVIEW_LINES).join('\n')

  const tokenCountMap: Record<string, number> = { ...existingTokenMap }
  const tokenCalculatedAt: Record<string, number> = {}

  // Only calculate for the specified tokenizer
  const fullKey = tokenizerType // 'default' or 'deepseek'
  const previewKey = `${tokenizerType}_preview`

  if (tokenCountMap[fullKey] === undefined) {
    tokenCountMap[fullKey] = estimateTokens(
      content,
      tokenizerType === 'deepseek' ? { provider: '', modelId: 'deepseek' } : undefined
    )
    tokenCalculatedAt[fullKey] = now
  }

  tokenCountMap[previewKey] = estimateTokens(
    previewContent,
    tokenizerType === 'deepseek' ? { provider: '', modelId: 'deepseek' } : undefined
  )
  tokenCalculatedAt[previewKey] = now

  return { lineCount, byteLength, tokenCountMap, tokenCalculatedAt }
}

function getEffectiveDocumentParserConfig(): DocumentParserConfig {
  const globalConfig = settingsStore.getState().extension?.documentParser
  const config = globalConfig ?? getPlatformDefaultDocumentParser()
  // T23: Chatbox AI 文档解析已移除（聊天里用不到了）；旧配置仍为 'chatbox-ai' 时按本地解析处理
  if ((config.type as string) === 'chatbox-ai') {
    return { ...config, type: 'local' }
  }
  return config
}

/**
 * Parse file using local parser (desktop only)
 */
async function parseFileWithLocalParser(
  file: File,
  uniqKey: string
): Promise<{
  content: string
  storageKey: string
  tokenCountMap: Record<string, number>
  tempPath?: string
  parserUsed: string
}> {
  const result = await platform.parseFileLocally(file)

  if (!result.isSupported || !result.key) {
    // 直接传递原始错误信息，弹窗会显示具体原因
    const errorDetail = result.error || '未知错误'
    throw new Error(errorDetail)
  }

  // Get content from temporary storage
  const content = (await storage.getBlob(result.key).catch(() => '')) || ''

  // Store content to unique key
  if (content) {
    await storage.setBlob(uniqKey, content)
  }

  // Calculate token counts
  const tokenCountMap: Record<string, number> = content
    ? {
        [TOKEN_CACHE_KEYS.default]: estimateTokens(content),
        [TOKEN_CACHE_KEYS.deepseek]: estimateTokens(content, { provider: '', modelId: 'deepseek' }),
      }
    : {}

  if (content) {
    await storage.setItem(`${uniqKey}_tokenMap`, tokenCountMap)
  }

  return { content, storageKey: uniqKey, tokenCountMap, tempPath: result.tempPath, parserUsed: 'local' }
}

/**
 * Parse file using MinerU service (Desktop only)
 */
async function parseFileWithMineruService(
  file: File,
  uniqKey: string,
  apiToken: string
): Promise<{ content: string; storageKey: string; tokenCountMap: Record<string, number>; parserUsed: string }> {
  // Check if platform supports MinerU parsing
  if (!platform.parseFileWithMineru) {
    throw new Error('third_party_parser_not_supported_in_chat')
  }

  // Call platform method to parse file
  const result = await platform.parseFileWithMineru(file, apiToken)

  // Handle cancellation - throw a special error that will be caught silently
  if (result.cancelled) {
    throw new Error('parsing_cancelled')
  }

  if (!result.success || !result.content) {
    throw new Error('third_party_parser_failed')
  }

  const content = result.content

  // Store content to unique key
  await storage.setBlob(uniqKey, content)

  // Calculate token counts
  const tokenCountMap: Record<string, number> = {
    [TOKEN_CACHE_KEYS.default]: estimateTokens(content),
    [TOKEN_CACHE_KEYS.deepseek]: estimateTokens(content, { provider: '', modelId: 'deepseek' }),
  }

  await storage.setItem(`${uniqKey}_tokenMap`, tokenCountMap)

  return { content, storageKey: uniqKey, tokenCountMap, parserUsed: 'mineru' }
}

/**
 * 预处理文件以获取内容和存储键
 * @param file 文件对象
 * @param settings 会话设置
 * @returns 预处理后的文件信息
 */
export async function preprocessFile(
  file: File,
  settings: SessionSettings
): Promise<{
  file: File
  content: string
  storageKey: string
  filePath?: string // Electron 特有：文件真实路径
  tokenCountMap?: Record<string, number>
  lineCount?: number
  byteLength?: number
  /** T10: DeepSeek Files API 返回的 file_id（模型直读） */
  providerFileId?: string
  /** T22: 实际使用的解析方式（deepseek / kimi / local / mineru / pdfjs；历史数据可能含 chatbox-ai） */
  parserUsed?: string
  error?: string
}> {
  // Get file path from Electron's File object (if available)
  let filePath: string | undefined = (file as any).path

  try {
    const uniqKey = StorageKeyGenerator.fileUniqKey(file)

    // T21: 只有 deepseek-flash 能直接消费 providerFileId（document 块）；
    // Kimi 等其它模型拿不到 file_id，必须走文本解析（否则模型收到「空附件」）
    const canUseProviderFileId = canModelConsumeProviderFileId(settings?.provider, settings?.modelId)

    // T10: 已由 DeepSeek 平台解析过（缓存命中，避免重复上传计费）
    const cachedMeta = (await storage.getItem(`${uniqKey}_meta`, null).catch(() => null)) as {
      providerFileId?: string
      purpose?: string
      parserUsed?: string
    } | null
    if (cachedMeta?.providerFileId && canUseProviderFileId) {
      return {
        file,
        content: '',
        storageKey: uniqKey,
        filePath,
        providerFileId: cachedMeta.providerFileId,
        parserUsed: cachedMeta.parserUsed || 'deepseek',
        tokenCountMap: {},
        lineCount: 0,
        byteLength: file.size,
      }
    }

    // Check if file has already been processed (cache hit)
    const existingContent = await storage.getBlob(uniqKey).catch(() => null)
    if (existingContent) {
      log.debug(`File already preprocessed: ${file.name}, using cached content.`)
      const existingTokenMap: Record<string, number> = (await storage.getItem(`${uniqKey}_tokenMap`, {})) as Record<
        string,
        number
      >

      const tokenizerType = getCurrentTokenizerType()
      const { lineCount, byteLength, tokenCountMap } = computePreviewMetadata(
        existingContent,
        tokenizerType,
        existingTokenMap
      )

      await storage.setItem(`${uniqKey}_tokenMap`, tokenCountMap)

      // 拖拽文件无真实路径时，为 PDF 预览写临时文件并返回路径
      let effectiveFilePath = filePath
      if (!effectiveFilePath && platform.type !== 'mobile') {
        effectiveFilePath = (await platform.writeFileForPreview?.(file)) || undefined
      }
      return {
        file,
        content: existingContent,
        storageKey: uniqKey,
        filePath: effectiveFilePath, // 拖拽时为临时路径供 PDF 预览
        parserUsed: cachedMeta?.parserUsed || 'local',
        tokenCountMap,
        lineCount,
        byteLength,
      }
    }

    // Get document parser configuration from global settings
    const parserConfig = getEffectiveDocumentParserConfig()
    log.debug(`Using document parser: ${parserConfig.type} for file: ${file.name}`)

    let result: {
      content: string
      storageKey: string
      tokenCountMap: Record<string, number>
      tempPath?: string
      providerFileId?: string
      parserUsed?: string
    }

    // Text files always use local parsing for efficiency (same as Knowledge Base behavior)
    // This applies to all platforms (desktop/web/mobile)
    if (isTextFilePath(file.name)) {
      log.debug(`Text file detected, using local parser: ${file.name}`)
      try {
        result = await parseFileWithLocalParser(file, uniqKey)
      } catch (error) {
        // 重新抛出原始错误，让弹窗显示具体原因
        throw error
      }
    } else {
      // Non-text files use the configured parser
      switch (parserConfig.type) {
        case 'none': {
          // No parser configured - non-text files are not supported
          // Prompt user to enable a parser in settings
          throw new Error('document_parser_not_configured')
        }

        case 'local': {
          // Local parsing - only available on desktop
          // On mobile/web, use pdf.js for PDF files
          // Check if this is a PDF file and we're on mobile or web
          if (
            (platform.type === 'mobile' || platform.type === 'web') &&
            file.name.toLowerCase().endsWith('.pdf') &&
            platform.parsePdfWithPdfJs
          ) {
            // Mobile PDF parsing using pdf.js
            try {
              // Store raw PDF bytes in IndexedDB for native rendering (PdfRenderer.openWithBase64)
              // Using FileReader.readAsDataURL() instead of btoa() for better memory handling on Android
              try {
                const rawBase64 = await new Promise<string>((resolve, reject) => {
                  const reader = new FileReader()
                  reader.onload = () => {
                    const result = reader.result as string
                    // Remove the "data:application/pdf;base64," prefix
                    resolve(result.split(',')[1])
                  }
                  reader.onerror = () => reject(new Error('FileReader failed'))
                  reader.readAsDataURL(file)
                })
                await storage.setBlob(`${uniqKey}_pdf_raw`, rawBase64)
                log.debug('Stored PDF raw bytes to IndexedDB, size:', rawBase64.length)
              } catch (rawErr) {
                log.error('Failed to store PDF raw bytes:', rawErr)
              }

              const parseResult = (await platform.parsePdfWithPdfJs(file)) as {
                content: string
                error?: string
                textParts?: string[]
                textBlocks?: any[][]
              }
              if (parseResult.error) {
                throw new Error(parseResult.error)
              }
              // Store the parsed content
              await storage.setBlob(uniqKey, parseResult.content)
              // Calculate token counts
              const tokenCountMap: Record<string, number> = {
                [TOKEN_CACHE_KEYS.default]: estimateTokens(parseResult.content),
                [TOKEN_CACHE_KEYS.deepseek]: estimateTokens(parseResult.content, { provider: '', modelId: 'deepseek' }),
              }
              await storage.setItem(`${uniqKey}_tokenMap`, tokenCountMap)

              // Store per-page text for copy feature (Feature 3: Long-press text modal)
              if (parseResult.textParts && parseResult.textParts.length > 0) {
                await storage.setBlob(`${uniqKey}_pdf_pages`, JSON.stringify(parseResult.textParts))
              }

              // Store text blocks with Y coordinates for paragraph location
              if (parseResult.textBlocks && parseResult.textBlocks.length > 0) {
                await storage.setBlob(`${uniqKey}_pdf_blocks`, JSON.stringify(parseResult.textBlocks))
                log.debug('Stored PDF text blocks with Y coordinates, pages:', parseResult.textBlocks.length)
              }

              result = { content: parseResult.content, storageKey: uniqKey, tokenCountMap, parserUsed: 'pdfjs' }
            } catch (error) {
              throw new Error(`mobile_pdf_parsing_failed: ${error instanceof Error ? error.message : '未知错误'}`)
            }
          } else {
            // Desktop local parsing
            try {
              result = await parseFileWithLocalParser(file, uniqKey)
            } catch (error) {
              // 重新抛出原始错误，让弹窗显示具体原因
              throw error
            }
          }
          break
        }

        case 'mineru': {
          // MinerU parsing - available on desktop only
          const apiToken = parserConfig.mineru?.apiToken
          if (!apiToken) {
            throw new Error('mineru_api_token_required')
          }
          try {
            result = await parseFileWithMineruService(file, uniqKey, apiToken)
          } catch (error) {
            // Re-throw known errors, wrap unknown ones
            if (error instanceof Error && error.message.startsWith('third_party_parser')) {
              throw error
            }
            throw new Error('third_party_parser_failed')
          }
          break
        }

        case 'deepseek': {
          // T21: 当前模型不是 deepseek-flash（如 Kimi）→ file_id 发不进模型，必须取文本
          if (!canUseProviderFileId) {
            log.info(
              `[deepseek-parser] 当前模型(${settings?.provider || ''}/${settings?.modelId || ''})无法直接读取 file_id，改用文本解析:`,
              file.name
            )
            result = await parseFileAsText(file, uniqKey)
            break
          }
          // T10: DeepSeek 平台解析（Files API 上传 →模型直读原文）；失败自动回退本地解析
          // WPS 私有格式（.wps / .et / .dps）等平台不支持的格式：直接本地解析，避免无谓的上传 400
          if (!isDeepSeekUploadSupported(file.name, file.type || '')) {
            log.info('[deepseek-parser] 平台不支持该格式，直接本地解析:', file.name)
            result = await parseFileWithLocalParser(file, uniqKey)
            await storage.setItem(`${uniqKey}_meta`, { parserUsed: 'local' })
            break
          }
          try {
            result = await parseFileWithDeepSeek(file, uniqKey)
          } catch (error) {
            log.info('[deepseek-parser] 平台解析失败，回退本地解析:', error)
            result = await parseFileWithLocalParser(file, uniqKey)
            if (!result.content || !result.content.trim()) {
              throw emptyTextError(error instanceof Error ? error.message : undefined)
            }
            await storage.setItem(`${uniqKey}_meta`, { parserUsed: 'local' })
          }
          break
        }

        case 'kimi': {
          // T20: Kimi 平台解析（file-extract → Markdown 文本）；失败/扫描件抽出空文本 → 本地兜底
          if (!isKimiFileExtractSupported(file.name, file.type || '')) {
            log.info('[kimi-parser] 平台不支持该格式，直接本地解析:', file.name)
            result = await parseFileWithLocalParser(file, uniqKey)
            if (!result.content || !result.content.trim()) {
              throw emptyTextError('该格式 Kimi 平台不支持抽取')
            }
            break
          }
          try {
            result = await parseFileWithKimi(file, uniqKey)
          } catch (error) {
            log.info('[kimi-parser] 平台解析失败，回退本地解析:', error)
            result = await parseFileWithLocalParser(file, uniqKey)
            await storage.setItem(`${uniqKey}_meta`, { parserUsed: 'local' })
            if (!result.content || !result.content.trim()) {
              throw emptyTextError(error instanceof Error ? error.message : undefined)
            }
          }
          break
        }

        default: {
          // Unknown parser type, fall back to error
          throw new Error('document_parser_not_configured')
        }
      }
    }

    const tokenizerType = getCurrentTokenizerType()
    const { lineCount, byteLength, tokenCountMap } = computePreviewMetadata(
      result.content,
      tokenizerType,
      result.tokenCountMap
    )
    await storage.setItem(`${result.storageKey}_tokenMap`, tokenCountMap)

    return {
      file,
      content: result.content,
      storageKey: result.storageKey,
      filePath: filePath || result.tempPath, // 包含 filePath（拖拽文件用临时路径供 PDF 预览）
      providerFileId: result.providerFileId,
      // T22: 附件卡片显示「用什么解析的」（deepseek / kimi / local ...）
      parserUsed: result.parserUsed ?? (result.providerFileId ? 'deepseek' : 'local'),
      tokenCountMap,
      lineCount,
      // T10: 平台解析时 content 为空，用原文件大小（否则附件卡片会显示 0 B）
      byteLength: result.providerFileId ? file.size || byteLength : byteLength,
    }
  } catch (error) {
    log.error('Failed to preprocess file:', error)
    return {
      file,
      content: '',
      storageKey: '',
      filePath, // 即使出错也要返回 filePath
      error: error instanceof Error ? error.message : 'Unknown error',
    }
  }
}

/** Kimi 网页抓取用的 Key（搜索 agent 配置优先，其次 Moonshot 模型 Key） */
function getKimiFetchApiKey(): string {
  const settings = settingsStore.getState()
  return (
    settings.extension?.webSearch?.agents?.kimi?.apiKey?.trim() ||
    settings.providers?.['moonshot']?.apiKey?.trim() ||
    ''
  )
}

/**
 * 读取链接正文（带兜底）：
 *   1. Chatbox 免费网页抓取代理（cors-proxy.chatboxai.app/api/fetch-webpage；需带 CHATBOX-* 平台头，见 isChatboxAPI）
 *   2. Kimi 网页抓取 /v1/tools/fetch（配置了 Kimi / Moonshot Key 时）
 *
 * 抓取到人机验证 / 安全校验页（如 "Security Check"）或正文过短都视为失败，
 * 避免把验证页文本当正文注入上下文（模型会答非所问）。
 */
async function resolveLinkContent(url: string): Promise<{ title: string; content: string }> {
  const failures: string[] = []

  try {
    const parsed = await remote.parseUserLinkFree({ url })
    const title = (parsed.title || '').trim()
    const content = (parsed.text || '').trim()
    if (isUsableLinkContent(title, content)) return { title, content }
    failures.push(describeUnusableLinkContent(title, content))
  } catch (error) {
    failures.push(error instanceof Error ? error.message : String(error))
  }

  const kimiKey = getKimiFetchApiKey()
  if (kimiKey) {
    try {
      const fetched = await fetchWithKimi({ apiKey: kimiKey, url })
      const title = (fetched.title || '').trim()
      const content = (fetched.content || '').trim()
      if (isUsableLinkContent(title, content)) return { title, content }
      failures.push(`Kimi 抓取：${describeUnusableLinkContent(title, content)}`)
    } catch (error) {
      failures.push(`Kimi 抓取失败：${error instanceof Error ? error.message : String(error)}`)
    }
  }

  throw new Error(`链接内容读取失败（${failures.join('；')}）`)
}

/**
 * 预处理链接以获取内容
 * @param url 链接地址
 * @param settings 会话设置
 * @returns 预处理后的链接信息
 */
export async function preprocessLink(
  url: string,
  settings: SessionSettings
): Promise<{
  url: string
  title: string
  content: string
  storageKey: string
  tokenCountMap?: Record<string, number>
  lineCount?: number
  byteLength?: number
  error?: string
}> {
  try {
    const isPro = settingActions.isPro()
    const uniqKey = StorageKeyGenerator.linkUniqKey(url)

    // 检查是否已经处理过这个链接（旧缓存是验证页/空内容时忽略并重新抓取）
    const existingContent = await storage.getBlob(uniqKey).catch(() => null)
    if (existingContent) {
      // 如果已经有内容，尝试从内容中提取标题
      const titleMatch = existingContent.match(/<title[^>]*>([^<]+)<\/title>/i)
      const title = titleMatch ? titleMatch[1] : url.replace(/^https?:\/\//, '')
      if (isUsableLinkContent(title, existingContent)) {
        // Get existing token map or create new one
        const existingTokenMap: Record<string, number> = (await storage.getItem(`${uniqKey}_tokenMap`, {})) as Record<
          string,
          number
        >

        const tokenizerType = getCurrentTokenizerType()
        const { lineCount, byteLength, tokenCountMap } = computePreviewMetadata(
          existingContent,
          tokenizerType,
          existingTokenMap
        )

        await storage.setItem(`${uniqKey}_tokenMap`, tokenCountMap)

        return {
          url,
          title,
          content: existingContent,
          storageKey: uniqKey,
          tokenCountMap,
          lineCount,
          byteLength,
        }
      }
    }

    let title = ''
    let content = ''
    if (isPro) {
      // ChatboxAI 方案：优先远程解析（拿到验证页/空内容时走下面的公共兜底）
      try {
        const licenseKey = settingActions.getLicenseKey()
        const parsed = await remote.parseUserLinkPro({ licenseKey: licenseKey || '', url })
        title = (parsed.title || '').trim()
        content = ((await storage.getBlob(parsed.storageKey).catch(() => '')) || '').trim()
      } catch (error) {
        log.info('parseUserLinkPro failed, fallback to free/kimi:', error)
      }
    }
    if (!isUsableLinkContent(title, content)) {
      // 本地方案 / 兜底：免费抓取代理 → Kimi 网页抓取（校验人机验证页 & 正文长度）
      const resolved = await resolveLinkContent(url)
      title = resolved.title || title
      content = resolved.content
    }
    title = title || url.replace(/^https?:\/\//, '')
    content = content.trim()

    // 将内容存储到唯一键下
    await storage.setBlob(uniqKey, content)

    const tokenizerType = getCurrentTokenizerType()
    const { lineCount, byteLength, tokenCountMap } = computePreviewMetadata(content, tokenizerType)

    await storage.setItem(`${uniqKey}_tokenMap`, tokenCountMap)

    return {
      url,
      title,
      content,
      storageKey: uniqKey,
      tokenCountMap,
      lineCount,
      byteLength,
    }
  } catch (error) {
    return {
      url,
      title: url.replace(/^https?:\/\//, ''),
      content: '',
      storageKey: '',
      error: error instanceof Error ? error.message : 'Unknown error',
    }
  }
}

/**
 * 构建用户消息，只包含元数据不包含内容
 * @param text 消息文本
 * @param pictureKeys 图片存储键列表
 * @param preprocessedFiles 预处理后的文件信息
 * @param preprocessedLinks 预处理后的链接信息
 * @returns 构建好的消息对象
 */
export function constructUserMessage(
  text: string,
  pictureKeys: string[] = [],
  preprocessedFiles: Array<{
    file: File
    content: string
    storageKey: string
    filePath?: string // Electron 文件路径
    tokenCountMap?: Record<string, number>
    lineCount?: number
    byteLength?: number
    /** T10: DeepSeek Files API 的 file_id */
    providerFileId?: string
    /** T22: 实际使用的解析方式 */
    parserUsed?: string
  }> = [],
  preprocessedLinks: Array<{
    url: string
    title: string
    content: string
    storageKey: string
    tokenCountMap?: Record<string, number>
    lineCount?: number
    byteLength?: number
  }> = []
): Message {
  // 只使用原始文本，不添加文件和链接内容
  const msg = createMessage('user', text)

  // 添加图片
  if (pictureKeys.length > 0) {
    msg.contentParts = msg.contentParts ?? []
    msg.contentParts.push(...pictureKeys.map((k) => ({ type: 'image' as const, storageKey: k })))
  }

  if (preprocessedFiles.length > 0) {
    msg.files = preprocessedFiles.map((f) => ({
      id: f.storageKey || f.file.name,
      name: f.file.name,
      fileType: f.file.type,
      url: f.filePath, // 存储 Electron 文件路径供 PDF 预览使用
      storageKey: f.storageKey,
      providerFileId: f.providerFileId,
      // T22: 实际使用的解析方式（deepseek / kimi / local / mineru / pdfjs；历史数据可能含 chatbox-ai）
      parserUsed: f.parserUsed ?? (f.providerFileId ? 'deepseek' : 'local'),
      tokenCountMap: f.tokenCountMap,
      lineCount: f.lineCount,
      byteLength: f.byteLength,
    }))
  }

  if (preprocessedLinks.length > 0) {
    msg.links = preprocessedLinks.map((l) => ({
      id: l.storageKey || l.url,
      url: l.url,
      title: l.title,
      storageKey: l.storageKey,
      tokenCountMap: l.tokenCountMap,
      lineCount: l.lineCount,
      byteLength: l.byteLength,
    }))
  }

  return msg
}

/** 剥离 session.name 中残留的文件扩展名（如 .PDF / .pdf），避免导出文件名混淆 */
function stripExtension(name: string): string {
  return name.replace(/\.(pdf|PDF|doc|docx|DOCX|txt|TXT|md|MD|html|HTML)$/, '')
}

export async function exportChat(session: Session, scope: ExportChatScope, format: ExportChatFormat) {
  const threads: SessionThread[] = scope === 'all_threads' ? [...(session.threads || [])] : []
  threads.push({
    id: session.id,
    name: session.threadName || session.name,
    messages: session.messages,
    createdAt: Date.now(),
  })

  const cleanName = stripExtension(session.name)

  if (format === 'Markdown') {
    const content = formatChatAsMarkdown(session.name, threads)
    platform.exporter.exportTextFile(`${cleanName}.md`, content)
  } else if (format === 'TXT') {
    const content = formatChatAsTxt(session.name, threads)
    platform.exporter.exportTextFile(`${cleanName}.txt`, content)
  } else if (format === 'HTML') {
    const content = await formatChatAsHtml(session.name, threads)
    platform.exporter.exportTextFile(`${cleanName}.html`, content)
  } else if (format === 'PDF') {
    // Desktop: 使用 Electron BrowserWindow.printToPDF（Chromium 引擎，不传 outputPath 由主进程自动生成）
    const html = await formatChatAsPdf(session.name, threads)
    if (platform.type === 'desktop' && typeof window !== 'undefined' && (window as any).electronAPI) {
      try {
        // 使用独立 IPC 通道 export:html-to-pdf（不影响 pdf-convert 原有功能）
        // 不传 outputPath，由主进程自动生成到临时目录
        const res = await (window as any).electronAPI.invoke('export:save-pdf', {
          html,
          suggestedName: `${cleanName}-chat`,
          format: 'A4',
        })
        if (res?.success) return
        if (res?.canceled) return
        throw new Error(res?.error || 'PDF 导出失败')
      } catch (e) {
        console.error('[ExportChat] PDF 导出失败，回退 HTML:', e)
        platform.exporter.exportTextFile(`${cleanName}.html`, html)
      }
    } else {
      // 非桌面端: 保存为 HTML
      platform.exporter.exportTextFile(`${cleanName}.html`, html)
    }
  } else if (format === 'DOCX') {
    // 生成 Word 兼容的 HTML（内联样式，MS Word / WPS 可直接打开编辑）
    const html = await formatChatAsPdf(session.name, threads)
    const docHtml = `<html xmlns:o="urn:schemas-microsoft-com:office:office"
      xmlns:w="urn:schemas-microsoft-com:office:word"
      xmlns="http://www.w3.org/TR/REC-html40">
<head><meta charset="utf-8"><meta http-equiv="Content-Type" content="text/html; charset=utf-8">
<!--[if gte mso 9]><xml><w:WordDocument><w:View>Print</w:View><w:Zoom>100</w:Zoom></w:WordDocument></xml><![endif]-->
<style>@page { size: A4; margin: 2cm; }</style></head>
<body>${html}</body></html>`
    const blob = new Blob(['\ufeff' + docHtml], { type: 'application/msword' })
    platform.exporter.exportBlob(`${cleanName}-chat.doc`, blob)
  }
}

export function mergeSettings(
  globalSettings: Settings,
  sessionSetting?: SessionSettings,
  sessionType?: 'picture' | 'chat'
): SessionSettings {
  if (!sessionSetting) {
    return SessionSettingsSchema.parse(globalSettings)
  }
  return SessionSettingsSchema.parse({
    ...globalSettings,
    ...(sessionType === 'picture'
      ? {
          imageGenerateNum: defaults.pictureSessionSettings().imageGenerateNum,
          dalleStyle: defaults.pictureSessionSettings().dalleStyle,
        }
      : {
          maxContextMessageCount: defaults.chatSessionSettings().maxContextMessageCount,
        }),
    ...sessionSetting,
  })
}

export function initEmptyChatSession(): Omit<Session, 'id'> {
  const settings = settingsStore.getState().getSettings()
  const { chat: lastUsedChatModel } = lastUsedModelStore.getState()
  const newSession: Omit<Session, 'id'> = {
    name: 'Untitled',
    type: 'chat',
    messages: [],
    settings: {
      maxContextMessageCount: settings.maxContextMessageCount ?? Number.MAX_SAFE_INTEGER,
      temperature: settings.temperature || undefined,
      topP: settings.topP || undefined,
      ...(settings.defaultChatModel
        ? {
            provider: settings.defaultChatModel.provider,
            modelId: settings.defaultChatModel.model,
          }
        : lastUsedChatModel),
    },
  }
  if (settings.defaultPrompt) {
    newSession.messages.push(createMessage('system', settings.defaultPrompt || defaults.getDefaultPrompt()))
  }
  return newSession
}

export function initEmptyPictureSession(): Omit<Session, 'id'> {
  const { picture: lastUsedPictureModel } = lastUsedModelStore.getState()

  return {
    name: 'Untitled',
    type: 'picture',
    messages: [createMessage('system', i18n.t('Image Creator Intro') || '')],
    settings: {
      ...lastUsedPictureModel,
    },
  }
}

export function getSessionMeta(session: SessionMeta) {
  return pick(session, ['id', 'name', 'starred', 'assistantAvatarKey', 'picUrl', 'type'])
}

function _searchSessions(regexp: RegExp, s: Session) {
  const session = migrateSession(s)
  const matchedMessages: Message[] = []
  for (let i = session.messages.length - 1; i >= 0; i--) {
    const message = session.messages[i]
    if (regexp.test(getMessageText(message))) {
      matchedMessages.push(message)
    }
  }
  // 搜索会话的历史主题
  if (session.threads) {
    for (let i = session.threads.length - 1; i >= 0; i--) {
      const thread = session.threads[i]
      for (let j = thread.messages.length - 1; j >= 0; j--) {
        const message = thread.messages[j]
        if (regexp.test(getMessageText(message))) {
          matchedMessages.push(message)
        }
      }
    }
  }
  return matchedMessages.map((m) => migrateMessage(m))
}

export async function searchSessions(searchInput: string, sessionId?: string, onResult?: (result: Session[]) => void) {
  const safeInput = searchInput.replace(/[-[\]{}()*+?.,\\^$|#\s]/g, '\\$&')
  const regexp = new RegExp(safeInput, 'i')
  let matchedMessageTotal = 0

  const emitBatch = (batch: Session[]) => {
    if (batch.length === 0) {
      return
    }
    onResult?.(batch)
  }

  if (sessionId) {
    const session = await storage.getItem<Session | null>(StorageKeyGenerator.session(sessionId), null)
    if (session) {
      const matchedMessages = _searchSessions(regexp, session)
      matchedMessageTotal += matchedMessages.length
      emitBatch([{ ...session, messages: matchedMessages }])
    }
  } else {
    const sessionsList = sortSessions(await storage.getItem<SessionMeta[]>(StorageKey.ChatSessionsList, []))

    for (const sessionMeta of sessionsList) {
      const session = await storage.getItem<Session | null>(StorageKeyGenerator.session(sessionMeta.id), null)
      if (session) {
        const messages = _searchSessions(regexp, session)
        if (messages.length > 0) {
          matchedMessageTotal += messages.length
          emitBatch([{ ...session, messages }])
        }
        if (matchedMessageTotal >= 50) {
          break
        }
      }
    }
  }
}

export function getCurrentThreadHistoryHash(s: Session) {
  const ret: { [firstMessageId: string]: SessionThreadBrief } = {}
  if (s.threads) {
    for (const thread of s.threads) {
      if (!thread.messages || thread.messages.length === 0) {
        continue
      }
      ret[thread.messages[0].id] = {
        id: thread.id,
        name: thread.name,
        createdAt: thread.createdAt,
        createdAtLabel: new Date(thread.createdAt).toLocaleString(),
        firstMessageId: thread.messages[0].id,
        messageCount: thread.messages.length,
      }
    }
    if (s.messages && s.messages.length > 0) {
      ret[s.messages[0].id] = {
        id: s.id,
        name: s.threadName || '',
        firstMessageId: s.messages[0].id,
        messageCount: s.messages.length,
      }
    }
  }
  return ret
}

export function getAllMessageList(s: Session) {
  let messageContext: Message[] = []
  if (s.threads) {
    for (const thread of s.threads) {
      messageContext = messageContext.concat(thread.messages)
    }
  }
  if (s.messages) {
    messageContext = messageContext.concat(s.messages)
  }
  return messageContext
}
