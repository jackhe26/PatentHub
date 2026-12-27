import { ChatboxAIAPIError } from '@shared/models/errors'
import { tool } from 'ai'
import z from 'zod'
import * as remote from '@/packages/remote'
import { webSearchExecutor } from '@/packages/web-search'
import {
  DeepSeekImageSearchError,
  searchDeepSeekImages,
  stripDataUrlPrefix,
} from '@/packages/web-search/deepseek-image'
import {
  getDeepSeekImageSearchApiKey,
  getImageSearchDefaultCount,
} from '@/packages/web-search/image-search-config'
import { fetchWithKimi } from '@/packages/web-search/kimi'
import platform from '@/platform'
import storage from '@/storage'
import * as chatStore from '@/stores/chatStore'
import * as settingActions from '@/stores/settingActions'
import { settingsStore } from '@/stores/settingsStore'
import { uiStore } from '@/stores/uiStore'

const toolSetDescription = `
Use these tools to search the web and extract content from URLs.

## web_search
Search the web for current information. Use short, concise queries (English preferred).

## parse_link
Extract readable content from a URL. Use when you need detailed information from a specific webpage.
`

export const webSearchTool = tool({
  description:
    'Search the web for current events and real-time information. Use short, concise queries (English preferred).',
  inputSchema: z.object({
    query: z.string().describe('the search query'),
  }),
  execute: async (input: { query: string }, { abortSignal }: { abortSignal?: AbortSignal }) => {
    return await webSearchExecutor({ query: input.query }, { abortSignal })
  },
})

/**
 * T1: 会话级搜索工具
 *
 * 主界面的「搜索引擎」选择是按会话保存的（uiStore.sessionSearchAgentMap），
 * 这里在工具执行时读取该会话的覆盖值；未选择时走设置里的默认引擎（order 中第一个已启用）。
 */
export function createWebSearchTool(sessionId?: string) {
  return tool({
    description:
      'Search the web for current events and real-time information. Use short, concise queries (English preferred).',
    inputSchema: z.object({
      query: z.string().describe('the search query'),
    }),
    execute: async (input: { query: string }, { abortSignal }: { abortSignal?: AbortSignal }) => {
      const agentId = sessionId ? uiStore.getState().sessionSearchAgentMap[sessionId] : undefined
      return await webSearchExecutor({ query: input.query, agentId }, { abortSignal })
    },
  })
}

/**
 * T25: 图片搜索工具（DeepSeek Search API：text_to_image / image_to_image）
 *
 * - 以文搜图：mode=text_to_image，query 必填
 * - 以图搜图：mode=image_to_image；查询图片由本地执行器解析（imageSource=last_user_image → 本会话最近的
 *   用户图片附件；imageSource=url → imageUrl），**不让模型编造 base64**
 * - 结果：{ query, mode, images: ImageSearchResultItem[], engineId, engineName, error? }
 *   图片链接只给 UI 渲染；模型基于 title/summary 文字作答，避免把长 URL / 图片塞进上下文
 */
export const imageSearchToolDescription = `

## image_search
Search web images (DeepSeek Image Search). Use when the user asks for pictures/photos, product appearance, visual references or "find me images of ...".
- mode=text_to_image: search images by query (query is required).
- mode=image_to_image: search similar images from the image the user attached in this conversation (imageSource=last_user_image) or from a given imageUrl (imageSource=url); query is an optional hint.
Results contain image links (for the UI) plus titles and summaries. Answer the user in text based on titles/summaries, and never invent image URLs.
`

export function createImageSearchTool(sessionId?: string) {
  return tool({
    description:
      'Search web images (DeepSeek Image Search). Use when the user asks to see or find pictures/photos, product appearance or visual references. text_to_image searches by query; image_to_image searches similar images from the image the user attached (imageSource=last_user_image) or a given imageUrl.',
    inputSchema: z.object({
      query: z
        .string()
        .optional()
        .describe('Search keywords. Required for text_to_image; optional hint for image_to_image.'),
      mode: z
        .enum(['text_to_image', 'image_to_image'])
        .optional()
        .describe('text_to_image (search by text, default) or image_to_image (search by image).'),
      imageSource: z
        .enum(['last_user_image', 'url'])
        .optional()
        .describe('Query image source for image_to_image: last_user_image (default) or url (with imageUrl).'),
      imageUrl: z.string().url().optional().describe('Query image URL when imageSource=url.'),
      count: z.number().int().min(1).max(50).optional().describe('Number of image results (1~50).'),
      region: z
        .object({
          x_min: z.number().min(0).max(1).optional(),
          y_min: z.number().min(0).max(1).optional(),
          x_max: z.number().min(0).max(1).optional(),
          y_max: z.number().min(0).max(1).optional(),
        })
        .optional()
        .describe('Optional crop region (relative coordinates 0~1) of the query image.'),
    }),
    execute: async (
      input: {
        query?: string
        mode?: 'text_to_image' | 'image_to_image'
        imageSource?: 'last_user_image' | 'url'
        imageUrl?: string
        count?: number
        region?: { x_min?: number; y_min?: number; x_max?: number; y_max?: number }
      },
      { abortSignal }: { abortSignal?: AbortSignal }
    ) => {
      const mode = input.mode || (input.imageSource === 'url' || input.imageUrl ? 'image_to_image' : 'text_to_image')
      // 模型可能输出 "关键词A||关键词B" 的多查询拼接 → 统一成空格分隔
      const query = (input.query || '').replace(/\s*\|\|\s*/g, ' ').trim()
      const base = {
        query,
        mode,
        engineId: 'deepseek-image',
        engineName: 'DeepSeek 图片搜索',
      }

      const apiKey = getDeepSeekImageSearchApiKey()
      if (!apiKey) {
        return {
          ...base,
          images: [],
          error: '未配置 DeepSeek API Key：请在 设置 → 联网搜索 → DeepSeek Search 或 模型提供商 → DeepSeek 中填写',
        }
      }

      try {
        if (mode === 'text_to_image') {
          if (!query) {
            return { ...base, images: [], error: '以文搜图需要提供搜索词 query' }
          }
          const res = await searchDeepSeekImages({
            apiKey,
            mode,
            query,
            count: input.count || getImageSearchDefaultCount(),
            signal: abortSignal,
          })
          return { ...base, images: res.images }
        }

        let imageUrl: string | undefined
        let imageBase64: string | undefined
        if (input.imageSource === 'url' || (input.imageUrl && !input.imageSource)) {
          imageUrl = input.imageUrl
        }
        if (!imageUrl) {
          imageBase64 = await loadLastUserImageBase64(sessionId)
        }
        if (!imageUrl && !imageBase64) {
          return { ...base, images: [], error: '以图搜图需要一个查询图片：用户未附图片，也未提供 imageUrl' }
        }
        const res = await searchDeepSeekImages({
          apiKey,
          mode,
          query: query || undefined,
          imageUrl,
          imageBase64,
          region: input.region,
          count: input.count || getImageSearchDefaultCount(),
          signal: abortSignal,
        })
        return { ...base, images: res.images }
      } catch (error) {
        const message =
          error instanceof DeepSeekImageSearchError
            ? error.message
            : error instanceof Error
              ? error.message
              : String(error)
        return { ...base, images: [], error: message }
      }
    },
  })
}

/** T25: 从会话里找最近一条用户消息附带的图片，读出纯 Base64（供 image_to_image） */
async function loadLastUserImageBase64(sessionId?: string): Promise<string | undefined> {
  if (!sessionId) return undefined
  try {
    const session = await chatStore.getSession(sessionId)
    if (!session) return undefined
    const allMessages = [
      ...(session.messages || []),
      ...(session.threads || []).flatMap((thread) => thread.messages || []),
    ]
    for (let i = allMessages.length - 1; i >= 0; i--) {
      const msg = allMessages[i]
      if (msg.role !== 'user') continue
      const imagePart = [...(msg.contentParts || [])]
        .reverse()
        .find((part): part is { type: 'image'; storageKey: string } => part.type === 'image' && !!part.storageKey)
      if (imagePart) {
        const blob = await storage.getBlob(imagePart.storageKey).catch(() => null)
        if (blob) {
          const base64 = stripDataUrlPrefix(blob)
          if (base64) return base64
        }
      }
    }
  } catch (error) {
    console.warn('[image-search] 读取会话图片失败:', error)
  }
  return undefined
}

const DEFAULT_PARSE_LINK_MAX_CHARS = 12_000

export const parseLinkTool = tool({
  description:
    'Parses the readable content of a web page. Use this when you need to extract detailed information from a specific URL shared by the user.',
  inputSchema: z.object({
    url: z.string().url().describe('The URL to parse. Always include the schema, e.g. https://example.com'),
    maxLength: z
      .number()
      .int()
      .min(500)
      .max(50_000)
      .optional()
      .describe('Optional maximum number of characters to return from the parsed content.'),
  }),
  execute: async (input: { url: string; maxLength?: number }, _context: { abortSignal?: AbortSignal }) => {
    const licenseKey = settingActions.getLicenseKey()

    let title = ''
    let content = ''

    if (licenseKey) {
      const parsed = await remote.parseUserLinkPro({ licenseKey, url: input.url })
      content = ((await platform.getStoreBlob(parsed.storageKey)) || '').trim()
      title = parsed.title
    } else {
      // T21: 没有 Chatbox AI 授权时，用 Kimi 网页抓取（/v1/tools/fetch）兜底
      const settings = settingsStore.getState()
      const kimiKey =
        settings.extension?.webSearch?.agents?.kimi?.apiKey?.trim() ||
        settings.providers?.['moonshot']?.apiKey?.trim() ||
        ''
      if (!kimiKey) {
        throw ChatboxAIAPIError.fromCodeName('license_key_required', 'license_key_required')
      }
      const fetched = await fetchWithKimi({ apiKey: kimiKey, url: input.url, signal: _context.abortSignal })
      content = (fetched.content || '').trim()
      title = fetched.title
    }

    const maxLength = input.maxLength ?? DEFAULT_PARSE_LINK_MAX_CHARS
    const normalizedMaxLength = Math.min(Math.max(maxLength, 500), 50_000)
    const truncatedContent = content.slice(0, normalizedMaxLength)

    return {
      url: input.url,
      title,
      content: truncatedContent,
      originalLength: content.length,
      truncated: content.length > truncatedContent.length,
    }
  },
})

export default {
  description: toolSetDescription,
  tools: {
    web_search: webSearchTool,
    parse_link: parseLinkTool,
  },
}
