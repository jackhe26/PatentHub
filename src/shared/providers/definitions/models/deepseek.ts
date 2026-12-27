import { createDeepSeek, type DeepSeekChatOptions } from '@ai-sdk/deepseek'
import type { LanguageModelV3 } from '@ai-sdk/provider'
import type { FinishReason, LanguageModelUsage, ModelMessage } from 'ai'
import AbstractAISDKModel, { type CallSettings } from '../../../models/abstract-ai-sdk'
import {
  type AnthropicAssistantBlockParam,
  type AnthropicMessageParam,
  type AnthropicTextBlockParam,
  type AnthropicToolResultBlockParam,
  type AnthropicUserBlockParam,
  type DeepSeekMessageRequest,
  type DeepSeekStreamEvent,
  type DeepSeekToolParam,
  type DeepSeekUsage,
  mapDeepSeekImageResultItems,
  shouldRetryWithoutTools,
  streamDeepSeekMessage,
} from '../../../models/deepseek-anthropic'
import { ApiError } from '../../../models/errors'
import type { CallChatCompletionOptions } from '../../../models/types'
import type {
  Message,
  MessageContentParts,
  MessageReasoningPart,
  MessageTextPart,
  MessageToolCallPart,
  ProviderModelInfo,
  StreamTextResult,
  ToolUseScope,
} from '../../../types'
import type { ModelDependencies } from '../../../types/adapters'
import { resolveContentImagePart } from '../../../utils/image-part'
import { getMessageText } from '../../../utils/message'
import { getServerSearchEngineFields, SERVER_SEARCH_ROUTES } from '../../../utils/provider-search-route'

interface Options {
  apiKey: string
  model: ProviderModelInfo
  temperature?: number
  topP?: number
  maxOutputTokens?: number
  stream?: boolean
}

/** T27: DeepSeek 扩展模式下 `image_search` 是保留名（客户端工具不能叫这个）→ 用 search_images 声明，UI 仍映射回 image_search 卡片 */
const CLIENT_IMAGE_SEARCH_TOOL_NAME = 'search_images'

/** T27: 客户端图片搜索工具声明（标准 Anthropic input_schema） */
const CLIENT_IMAGE_SEARCH_TOOL_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    query: {
      type: 'string',
      description: 'Search keywords. Required for text_to_image; optional hint for image_to_image.',
    },
    mode: { type: 'string', enum: ['text_to_image', 'image_to_image'] },
    imageSource: { type: 'string', enum: ['last_user_image', 'url'] },
    imageUrl: { type: 'string', description: 'Query image URL when imageSource=url.' },
    count: { type: 'integer', description: 'Number of image results (1~50).' },
    region: {
      type: 'object',
      properties: {
        x_min: { type: 'number' },
        y_min: { type: 'number' },
        x_max: { type: 'number' },
        y_max: { type: 'number' },
      },
    },
  },
}

interface AnthropicClientToolCall {
  id: string
  name: string
  input: Record<string, unknown>
  part: MessageToolCallPart
}

interface AnthropicRoundState {
  /** 本轮原始响应块（按 index）→ 回放 assistant 历史用（text / thinking+signature / tool_use） */
  rawBlocks: Map<number, Record<string, any>>
  /** tool_use 的 input_json_delta 累积 */
  partialJson: Map<number, string>
  /** 本轮待执行的客户端工具调用 */
  pendingClientTools: AnthropicClientToolCall[]
}

export default class DeepSeek extends AbstractAISDKModel {
  public name = 'DeepSeek'

  constructor(
    public options: Options,
    dependencies: ModelDependencies
  ) {
    super(options, dependencies)
  }

  protected getProvider() {
    return createDeepSeek({
      apiKey: this.options.apiKey,
    })
  }

  protected getChatModel(_options: CallChatCompletionOptions): LanguageModelV3 {
    const provider = this.getProvider()
    return provider.chat(this.options.model.modelId)
  }

  protected getCallSettings(_options: CallChatCompletionOptions): CallSettings {
    const isReasonerModel = this.options.model.modelId === 'deepseek-reasoner'
    const settings: CallSettings = {
      maxOutputTokens: this.options.maxOutputTokens,
    }

    // reasoner model doesn't support temperature and topP
    if (!isReasonerModel) {
      settings.temperature = this.options.temperature
      settings.topP = this.options.topP
    }

    // Enable thinking for reasoner model
    if (this.isSupportReasoning()) {
      settings.providerOptions = {
        deepseek: {
          thinking: {
            type: 'enabled',
          },
        } satisfies DeepSeekChatOptions,
      }
    }

    return settings
  }

  // ===== T10/T12: DeepSeek Anthropic 兼容协议（chat-demo 同款） =====

  /** 只有支持服务端工具 / 文件直读的模型才走 Anthropic 路径 */
  private isServerModeModel(): boolean {
    return this.options.model.modelId.toLowerCase().startsWith('deepseek-flash')
  }

  /**
   * 是否走 Anthropic 协议路径：
   *   1) 会话里有 DeepSeek Files 上传的附件（providerFileId）
   *   2) 用户消息里带有聊天图片（@ai-sdk/deepseek 的普通 Chat Completions 适配器会静默丢弃 image part；
   *      Anthropic 协议的 base64 image 块已实测支持；仅模型具备 vision 能力时启用）
   *   3) 开启了服务端联网搜索 / 阅读链接
   * 其它情况保持原有 AI SDK 路径（MCP 工具、客户端的 web_search 工具都不受影响）
   */
  private shouldUseAnthropicPath(options: CallChatCompletionOptions): boolean {
    if (!this.isServerModeModel()) {
      return false
    }
    const raw = options.rawMessages
    if (!raw || raw.length === 0) {
      return false
    }
    const hasProviderFiles = raw.some((message) =>
      (message.files ?? []).some((file) => !!(file as unknown as { providerFileId?: string }).providerFileId)
    )
    const hasUserImages =
      this.isSupportVision() &&
      raw.some(
        (message) =>
          message.role === 'user' && (message.contentParts ?? []).some((part) => part.type === 'image')
      )
    return hasProviderFiles || hasUserImages || !!options.serverSearch || !!options.serverReadUrl
  }

  public async chat(messages: ModelMessage[], options: CallChatCompletionOptions): Promise<StreamTextResult> {
    if (!this.shouldUseAnthropicPath(options) || !options.rawMessages) {
      return await super.chat(messages, options)
    }
    return await this.chatViaAnthropic(options.rawMessages, options)
  }

  /**
   * 把项目消息（原始 Message[]）拼成 Anthropic Messages 请求体：
   *  - system 消息 → body.system
   *  - user：providerFileId 附件 → document/image 文件块（无文件时仍是纯文本）
   *  - assistant 历史：只回传正文 + 带签名的 read_link（deepseek_read_url）
   *    （历史思考块、web_search 结果不回传，与 chat-demo 规则一致）
   */
  private async buildAnthropicBody(
    rawMessages: Message[],
    options: CallChatCompletionOptions
  ): Promise<DeepSeekMessageRequest> {
    const systemParts: string[] = []
    const messages: AnthropicMessageParam[] = []

    for (const msg of rawMessages) {
      if (msg.role === 'system') {
        const text = getMessageText(msg)
        if (text) {
          systemParts.push(text)
        }
        continue
      }
      if (msg.role === 'tool') {
        continue
      }

      // 用户消息里的图片会作为真实 image 块发送，这里不重复拼 `[image]` 占位符
      const text = getMessageText(msg, false)

      if (msg.role === 'user') {
        const blocks: AnthropicUserBlockParam[] = []
        for (const file of msg.files ?? []) {
          const fileId = (file as unknown as { providerFileId?: string }).providerFileId
          if (!fileId) {
            continue
          }
          const isImage = !!file.fileType?.startsWith('image/')
          blocks.push({ type: isImage ? 'image' : 'document', source: { type: 'file', file_id: fileId } })
        }
        // 聊天里贴的图片（contentParts.type === 'image'）→ 内联 base64 图片块。
        // 走 Anthropic 路径时不会经过 AI SDK 的图片转换，这里补齐（DeepSeek 已实测支持 base64 图片块）
        for (const part of msg.contentParts ?? []) {
          if (part.type !== 'image') continue
          const resolved = await resolveContentImagePart(part, (key) => this.dependencies.storage.getImage(key))
          if (!resolved.ok) {
            console.warn(`[deepseek-anthropic] 跳过无法读取的图片（${part.storageKey || '空 key'}）：${resolved.reason}`)
            continue
          }
          blocks.push({
            type: 'image',
            source: { type: 'base64', media_type: resolved.image.mediaType, data: resolved.image.data },
          })
        }
        const hasFiles = blocks.length > 0
        if (text) {
          blocks.push({ type: 'text', text })
        }
        const content = hasFiles ? blocks : text
        const prev = messages[messages.length - 1]
        if (prev && prev.role === 'user') {
          // 合并连续的 user 消息，避免协议层拒绝
          const prevBlocks = typeof prev.content === 'string' ? [{ type: 'text', text: prev.content }] : prev.content
          const nextBlocks = typeof content === 'string' ? [{ type: 'text', text: content }] : content
          prev.content = [...prevBlocks, ...nextBlocks] as AnthropicUserBlockParam[]
        } else if (typeof content === 'string' ? content.length > 0 : content.length > 0) {
          messages.push({ role: 'user', content })
        }
        continue
      }

      // assistant：回放正文 + 带签名的 read_link 工具块
      const assistantBlocks: AnthropicAssistantBlockParam[] = []
      let textBuffer = ''
      const flushText = () => {
        if (textBuffer) {
          assistantBlocks.push({ type: 'text', text: textBuffer })
          textBuffer = ''
        }
      }
      for (const part of msg.contentParts ?? []) {
        if (part.type === 'text') {
          textBuffer += part.text
        } else if (part.type === 'tool-call' && part.toolName === 'parse_link') {
          const result = part.result as
            | { url?: string; title?: string; content?: string; publishedAt?: string | null; signature?: string }
            | undefined
          const signature = typeof result?.signature === 'string' ? result.signature.trim() : ''
          if (!signature) {
            continue
          }
          const url = String(result?.url || (part.args as { url?: string } | undefined)?.url || '')
          flushText()
          assistantBlocks.push({
            type: 'server_tool_use',
            id: part.toolCallId,
            name: 'deepseek_read_url',
            input: { action: 'read_link', url },
            kind: 'read_link',
          })
          assistantBlocks.push({
            type: 'web_fetch_tool_result',
            tool_use_id: part.toolCallId,
            kind: 'read_link',
            signature,
            content: {
              type: 'web_fetch_result',
              url,
              published_at: result?.publishedAt ?? null,
              content: {
                type: 'document',
                source: { type: 'text', media_type: 'text/plain', data: String(result?.content || '') },
                title: result?.title ?? null,
              },
            },
          })
        }
      }
      flushText()
      if (assistantBlocks.length > 0) {
        messages.push({ role: 'assistant', content: assistantBlocks })
      }
    }

    const tools: DeepSeekToolParam[] = []
    // 实测（2026-12-26）document 块 + 服务端工具同轮可用（chat-demo 注释已过时）；
    // 若未来服务端策略变化被拒，chatViaAnthropic 会自动去 tools 重试（见 shouldRetryWithoutTools）
    if (options.serverSearch) {
      tools.push({ type: 'deepseek_web_search', name: 'deepseek_web_search' })
    }
    if (options.serverSearch || options.serverReadUrl) {
      tools.push({ type: 'deepseek_read_url', name: 'deepseek_read_url' })
    }
    // T27: 把客户端图片搜索工具挂到 Anthropic 协议上（实测可与服务端工具同轮混用；名字只能用 search_images）
    const clientImageSearchTool = (options.tools as Record<string, any> | undefined)?.image_search
    if (clientImageSearchTool && typeof clientImageSearchTool.execute === 'function') {
      tools.push({
        name: CLIENT_IMAGE_SEARCH_TOOL_NAME,
        description:
          'Search web images (DeepSeek Image Search). Use when the user asks to see/find pictures, photos, product appearance or visual references. mode=text_to_image (default) searches images by query; image_to_image searches similar images from the image the user attached in the conversation (imageSource=last_user_image) or a given imageUrl. Results contain titles and summaries; answer the user in text based on them, never invent image URLs.',
        input_schema: CLIENT_IMAGE_SEARCH_TOOL_SCHEMA,
      })
    }

    const body: DeepSeekMessageRequest = {
      model: this.options.model.modelId,
      messages,
      thinking: { type: 'enabled' },
    }
    if (systemParts.length > 0) {
      body.system = systemParts.join('\n\n')
    }
    if (tools.length > 0) {
      body.tools = tools
    }
    return body
  }

  /**
   * 走 DeepSeek Anthropic 协议路径
   * 实测（2026-12-26）：document 块 + 服务端工具同轮可用（扫描 PDF 也能 OCR 读出）；
   * 为防未来服务端策略变化，带 tools 的请求若因 document/扩展模式被拒，自动去 tools 重试一次。
   */
  private async chatViaAnthropic(
    rawMessages: Message[],
    options: CallChatCompletionOptions
  ): Promise<StreamTextResult> {
    const body = await this.buildAnthropicBody(rawMessages, options)
    const contentParts: MessageContentParts = []
    let totalInput = 0
    let totalOutput = 0
    let finishReason: FinishReason = 'stop'
    let roundBody = body
    let retriedWithoutTools = false
    const MAX_TOOL_ROUNDS = 3

    for (let round = 0; round <= MAX_TOOL_ROUNDS; round++) {
      let stream: Awaited<ReturnType<DeepSeek['runAnthropicStream']>>
      try {
        stream = await this.runAnthropicStream(roundBody, options, contentParts)
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        if (!retriedWithoutTools && round === 0 && roundBody.tools?.length && shouldRetryWithoutTools(message)) {
          console.warn('[deepseek-anthropic] 带服务端工具被拒，去掉 tools 重试:', message)
          retriedWithoutTools = true
          roundBody = { ...roundBody, tools: undefined }
          round--
          continue
        }
        throw error
      }

      totalInput += stream.usage.input
      totalOutput += stream.usage.output
      finishReason = (stream.result.finishReason as FinishReason | undefined) ?? finishReason

      const pending = stream.round.pendingClientTools
      if (pending.length === 0 || round >= MAX_TOOL_ROUNDS) {
        break
      }

      // T27: 本地执行客户端工具（image_search），把精简结果作为 tool_result 回传给模型继续作答
      const toolResults: AnthropicToolResultBlockParam[] = []
      for (const call of pending) {
        const payload = await this.executeAnthropicClientTool(call, options)
        call.part.result = payload
        call.part.state = payload?.error ? 'error' : 'result'
        toolResults.push({
          type: 'tool_result',
          tool_use_id: call.id,
          is_error: !!payload?.error,
          content: JSON.stringify(this.compactToolResultForModel(payload)),
        })
      }
      // 让 UI 先看到图片卡片（state: result + images），再接收第二轮文本
      options.onResultChange?.({ contentParts: [...contentParts] })
      if (options.signal?.aborted) {
        break
      }

      roundBody = {
        ...roundBody,
        messages: [
          ...roundBody.messages,
          { role: 'assistant', content: this.collectReplayBlocks(stream.round) },
          { role: 'user', content: toolResults },
        ],
      }
    }

    const usage = {
      inputTokens: totalInput,
      outputTokens: totalOutput,
      totalTokens: totalInput + totalOutput,
    } as LanguageModelUsage
    options.onResultChange?.({
      contentParts,
      tokenCount: usage.outputTokens,
      tokensUsed: usage.totalTokens,
    })
    return { contentParts, usage, finishReason }
  }

  /** T27: 执行 Anthropic 路径上的客户端工具（目前只有图片搜索 search_images → image_search） */
  private async executeAnthropicClientTool(
    call: AnthropicClientToolCall,
    options: CallChatCompletionOptions
  ): Promise<Record<string, any>> {
    const fallbackBase = {
      query: String(call.input?.query || ''),
      mode: String(call.input?.mode || 'text_to_image'),
      images: [],
      engineId: 'deepseek-image',
      engineName: 'DeepSeek 图片搜索',
    }
    if (call.name !== CLIENT_IMAGE_SEARCH_TOOL_NAME) {
      return { ...fallbackBase, error: `客户端工具 ${call.name} 暂不支持` }
    }
    const toolSet = options.tools as Record<string, any> | undefined
    const imageSearchTool = toolSet?.image_search
    if (!imageSearchTool || typeof imageSearchTool.execute !== 'function') {
      return {
        ...fallbackBase,
        error: 'image_search 工具不可用（未配置 DeepSeek API Key，或在 设置 → 联网搜索 → DeepSeek 中关闭了模型图片搜索）',
      }
    }
    try {
      const output = await imageSearchTool.execute(call.input, {
        abortSignal: options.signal,
        toolCallId: call.id,
      })
      if (!output || typeof output !== 'object') {
        return { ...fallbackBase, error: '图片搜索没有返回结果' }
      }
      return output as Record<string, any>
    } catch (error) {
      return {
        ...fallbackBase,
        error: error instanceof Error ? error.message : String(error),
      }
    }
  }

  /** T27: 回传给模型的工具结果（只放文字摘要，不放图片 URL / 二进制，省 token） */
  private compactToolResultForModel(payload: Record<string, any>): Record<string, unknown> {
    const images: any[] = Array.isArray(payload?.images) ? payload.images : []
    return {
      query: payload?.query,
      mode: payload?.mode,
      count: images.length,
      results: images.slice(0, 10).map((img) => ({
        title: img?.title || img?.alt || '',
        site: img?.siteName ?? undefined,
        summary: String(img?.summary || '').slice(0, 180),
        pageUrl: img?.pageUrl || '',
      })),
      ...(payload?.error ? { error: payload.error } : {}),
    }
  }

  /** T27: 本轮响应块 → 可回放的 assistant content（text / thinking+signature / tool_use） */
  private collectReplayBlocks(round: AnthropicRoundState): AnthropicAssistantBlockParam[] {
    const blocks: AnthropicAssistantBlockParam[] = []
    const indexes = Array.from(round.rawBlocks.keys()).sort((a, b) => a - b)
    for (const index of indexes) {
      const raw = round.rawBlocks.get(index)
      if (!raw) continue
      if (raw.type === 'text') {
        const text = String(raw.text || '')
        if (text) {
          blocks.push({ type: 'text', text })
        }
      } else if (raw.type === 'thinking') {
        const thinking = String(raw.thinking || '')
        if (thinking) {
          blocks.push({ type: 'thinking', thinking, ...(raw.signature ? { signature: raw.signature } : {}) })
        }
      } else if (raw.type === 'tool_use') {
        blocks.push({ type: 'tool_use', id: String(raw.id || ''), name: String(raw.name || ''), input: raw.input ?? {} })
      }
    }
    return blocks
  }

  /** 执行一次 Anthropic SSE 流并映射为项目 contentParts（text / reasoning / tool-call）；支持多轮共享 contentParts */
  private async runAnthropicStream(
    body: DeepSeekMessageRequest,
    options: CallChatCompletionOptions,
    sharedContentParts?: MessageContentParts
  ): Promise<{
    result: StreamTextResult
    usage: { input: number; output: number }
    round: AnthropicRoundState
  }> {
    const contentParts: MessageContentParts = sharedContentParts ?? []
    const blockToPart = new Map<number, number>()
    const toolParts = new Map<string, MessageToolCallPart>()
    const round: AnthropicRoundState = {
      rawBlocks: new Map(),
      partialJson: new Map(),
      pendingClientTools: [],
    }
    let usage: DeepSeekUsage | undefined
    let finishReason: FinishReason = 'stop'

    try {
      for await (const event of streamDeepSeekMessage({
        apiKey: this.options.apiKey,
        body,
        signal: options.signal,
      })) {
        this.applyAnthropicEvent(event, contentParts, blockToPart, toolParts, round)
        if (event.type === 'message_delta') {
          if (event.usage) {
            usage = event.usage
          }
          const reason = event.delta?.stop_reason
          if (reason === 'max_tokens') {
            finishReason = 'length'
          } else if (reason === 'refusal') {
            finishReason = 'content-filter'
          }
        } else if (event.type === 'message_start' && event.message?.usage) {
          usage = event.message.usage
        }
        options.onResultChange?.({ contentParts: [...contentParts] })
      }
    } catch (error) {
      if (error instanceof Error && (error.name === 'AbortError' || options.signal?.aborted)) {
        throw error
      }
      throw new ApiError(`DeepSeek 服务端调用失败: ${error instanceof Error ? error.message : String(error)}`)
    }

    // 收尾：补齐 reasoning 时长
    const now = Date.now()
    for (const part of contentParts) {
      if (part.type === 'reasoning' && part.startTime && !part.duration) {
        part.duration = Math.max(1, now - part.startTime)
      }
    }

    const inputTokens =
      (usage?.input_tokens ?? 0) + (usage?.cache_read_input_tokens ?? 0) + (usage?.cache_creation_input_tokens ?? 0)
    const outputTokens = usage?.output_tokens ?? 0
    const mappedUsage = {
      inputTokens,
      outputTokens,
      totalTokens: inputTokens + outputTokens,
    } as LanguageModelUsage

    options.onResultChange?.({
      contentParts: [...contentParts],
      tokenCount: mappedUsage.outputTokens,
      tokensUsed: mappedUsage.totalTokens,
    })

    return {
      result: { contentParts, usage: mappedUsage, finishReason },
      usage: { input: inputTokens, output: outputTokens },
      round,
    }
  }

  /** 单条事件 → contentParts（处理文本 / 思考 / 服务端工具块） */
  private applyAnthropicEvent(
    event: DeepSeekStreamEvent,
    contentParts: MessageContentParts,
    blockToPart: Map<number, number>,
    toolParts: Map<string, MessageToolCallPart>,
    round: AnthropicRoundState
  ): void {
    switch (event.type) {
      case 'content_block_start': {
        const block = event.content_block
        // T27: 记录原始响应块（回放 assistant 历史：thinking 的 signature / tool_use 等）
        round.rawBlocks.set(event.index, { ...(block as any) })
        if (block.type === 'text') {
          const part: MessageTextPart = { type: 'text', text: block.text || '' }
          contentParts.push(part)
          blockToPart.set(event.index, contentParts.length - 1)
        } else if (block.type === 'thinking') {
          const part: MessageReasoningPart = { type: 'reasoning', text: block.thinking || '', startTime: Date.now() }
          contentParts.push(part)
          blockToPart.set(event.index, contentParts.length - 1)
        } else if (block.type === 'server_tool_use') {
          // T25: deepseek_web_search 的 kind 可能是 search / deep_search / image_search / deep_image_search
          const serverKind = String((block as { kind?: string }).kind || '')
          const isImageSearch = serverKind === 'image_search' || serverKind === 'deep_image_search'
          const part: MessageToolCallPart =
            block.name === 'deepseek_web_search'
              ? isImageSearch
                ? {
                    type: 'tool-call',
                    state: 'call',
                    toolCallId: block.id,
                    toolName: 'image_search',
                    args: {
                      query: (block.input?.queries || []).join(' ') || (block.input as any)?.query || '',
                      serverKind,
                    },
                  }
                : {
                    type: 'tool-call',
                    state: 'call',
                    toolCallId: block.id,
                    toolName: 'web_search',
                    args: { query: (block.input?.queries || []).join(' ') || '' },
                  }
              : {
                  type: 'tool-call',
                  state: 'call',
                  toolCallId: block.id,
                  toolName: 'parse_link',
                  args: { url: block.input?.url || '' },
                }
          contentParts.push(part)
          toolParts.set(block.id, part)
        } else if (block.type === 'web_search_tool_result' || block.type === 'image_search_tool_result') {
          const part = toolParts.get(block.tool_use_id)
          if (part) {
            if (part.toolName === 'image_search' || block.type === 'image_search_tool_result') {
              // T25: 服务端图片搜索结果（防御性解析，字段同 Search API 图片结果）
              part.result = {
                query: (part.args as { query?: string })?.query || '',
                mode: 'text_to_image',
                images: mapDeepSeekImageResultItems(block.content),
                engineId: 'deepseek-server-image',
                engineName: 'DeepSeek 图片搜索（服务端）',
              }
            } else {
              const items = (Array.isArray(block.content) ? block.content : [])
                .filter((item: any) => item && item.type === 'web_search_result')
                .map((item: any) => ({
                  title: String(item.title || ''),
                  link: String(item.url || ''),
                  snippet: String(item.snippet || ''),
                }))
              part.result = {
                query: (part.args as { query?: string })?.query || '',
                searchResults: items,
                // T22: 告诉 UI 这是 DeepSeek 服务端联网搜的
                ...getServerSearchEngineFields(SERVER_SEARCH_ROUTES.deepseek),
              }
            }
            part.state = 'result'
          }
        } else if (block.type === 'web_fetch_tool_result') {
          const part = toolParts.get(block.tool_use_id)
          if (part) {
            const content = block.content as
              | {
                  type?: string
                  url?: string
                  published_at?: string | null
                  error_code?: string
                  content?: { title?: string | null; source?: { data?: string } }
                }
              | undefined
            if (content?.type === 'web_fetch_result') {
              const url = String(content?.url || (part.args as { url?: string })?.url || '')
              part.args = { url }
              part.result = {
                url,
                title: content?.content?.title ?? '',
                content: content?.content?.source?.data ?? '',
                publishedAt: content?.published_at ?? null,
                signature: block.signature,
              }
              part.state = 'result'
            } else {
              part.result = {
                error: content?.error_code || 'unavailable',
                url: (part.args as { url?: string })?.url || '',
              }
              part.state = 'error'
            }
          }
        } else if (block.type === 'tool_use') {
          // T27: 客户端工具调用（Anthropic 标准块；我们的 search_images → UI 的 image_search 卡片）
          const uiToolName = block.name === CLIENT_IMAGE_SEARCH_TOOL_NAME ? 'image_search' : block.name
          const part: MessageToolCallPart = {
            type: 'tool-call',
            state: 'call',
            toolCallId: block.id,
            toolName: uiToolName,
            args:
              block.input && typeof block.input === 'object' ? (block.input as Record<string, unknown>) : ({} as Record<string, unknown>),
          }
          contentParts.push(part)
          blockToPart.set(event.index, contentParts.length - 1)
          toolParts.set(block.id, part)
          round.partialJson.set(event.index, '')
        }
        break
      }
      case 'content_block_delta': {
        const partIndex = blockToPart.get(event.index)
        const part = partIndex === undefined ? undefined : contentParts[partIndex]
        const delta = event.delta
        // T27: 同步累积原始块（回放 assistant 历史用：text / thinking + signature / tool_use 的 input_json）
        const rawBlock = round.rawBlocks.get(event.index)
        if (rawBlock && delta) {
          if (delta.type === 'text_delta' && delta.text) {
            rawBlock.text = (rawBlock.text || '') + delta.text
          } else if (delta.type === 'thinking_delta' && delta.thinking) {
            rawBlock.thinking = (rawBlock.thinking || '') + delta.thinking
          } else if (delta.type === 'signature_delta' && delta.signature) {
            rawBlock.signature = (rawBlock.signature || '') + delta.signature
          } else if (delta.type === 'input_json_delta') {
            round.partialJson.set(event.index, (round.partialJson.get(event.index) || '') + (delta.partial_json || ''))
          }
        }
        if (part?.type === 'text' && delta?.type === 'text_delta' && delta.text) {
          part.text += delta.text
        } else if (part?.type === 'reasoning' && delta?.type === 'thinking_delta' && delta.thinking) {
          part.text += delta.thinking
        }
        break
      }
      case 'content_block_stop': {
        const partIndex = blockToPart.get(event.index)
        if (partIndex !== undefined) {
          const part = contentParts[partIndex]
          if (part.type === 'reasoning' && part.startTime && !part.duration) {
            part.duration = Math.max(1, Date.now() - part.startTime)
          }
          blockToPart.delete(event.index)
        }
        // T27: 客户端 tool_use 的 input_json_delta 在块结束时解析并登记到待执行列表
        if (round.partialJson.has(event.index)) {
          const rawBlock = round.rawBlocks.get(event.index)
          const jsonText = round.partialJson.get(event.index) || ''
          round.partialJson.delete(event.index)
          let input: Record<string, unknown> = {}
          if (jsonText.trim()) {
            try {
              const parsed = JSON.parse(jsonText)
              if (parsed && typeof parsed === 'object') {
                input = parsed as Record<string, unknown>
              }
            } catch {
              input = {}
            }
          }
          if (rawBlock) {
            rawBlock.input = input
          }
          const callId = String(rawBlock?.id || '')
          const part = callId ? toolParts.get(callId) : undefined
          if (part) {
            part.args = input
            round.pendingClientTools.push({
              id: callId,
              name: String(rawBlock?.name || ''),
              input,
              part,
            })
          }
        }
        break
      }
      default:
        break
    }
  }

  isSupportToolUse(scope?: ToolUseScope) {
    if (
      scope &&
      ['web-browsing', 'read-file'].includes(scope) &&
      /deepseek-(v3|r1)$/.test(this.options.model.modelId.toLowerCase())
    ) {
      return false
    }
    return super.isSupportToolUse()
  }

  async listModels(): Promise<ProviderModelInfo[]> {
    const res = await this.dependencies.request.apiRequest({
      url: 'https://api.deepseek.com/models',
      method: 'GET',
      headers: {
        Authorization: `Bearer ${this.options.apiKey}`,
      },
    })
    const json = await res.json()
    if (!json.data) {
      throw new ApiError(JSON.stringify(json))
    }
    return json.data
      .map((m: { id: string; owned_by?: string }) => ({
        modelId: m.id,
        type: 'chat' as const,
      }))
      .sort((a: ProviderModelInfo, b: ProviderModelInfo) => a.modelId.localeCompare(b.modelId))
  }
}
