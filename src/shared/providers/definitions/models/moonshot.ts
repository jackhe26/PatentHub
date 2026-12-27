import type { FinishReason, LanguageModelUsage, ModelMessage } from 'ai'
import { ApiError } from '../../../models/errors'
import {
  type KimiResponsesEvent,
  type KimiResponsesInputContent,
  type KimiResponsesInputItem,
  type KimiResponsesRequest,
  type KimiResponsesUsage,
  isKimiResponsesModel,
  shouldFallbackToChatCompletions,
  streamKimiResponse,
} from '../../../models/kimi-responses'
import type { CallChatCompletionOptions } from '../../../models/types'
import type {
  Message,
  MessageContentParts,
  MessageReasoningPart,
  MessageTextPart,
  MessageToolCallPart,
  StreamTextResult,
} from '../../../types'
import { getMessageText } from '../../../utils/message'
import { resolveContentImagePart } from '../../../utils/image-part'
import { getServerSearchEngineFields, SERVER_SEARCH_ROUTES } from '../../../utils/provider-search-route'
import OpenAI from './openai'

/**
 * Moonshot (Kimi) 模型
 *
 * - 普通对话：沿用 OpenAI 兼容的 Chat Completions 路径（与原来一致）
 * - 联网搜索（K4）：模型为 kimi-k3.1-pro / k3.1-pro-highspeed / kimi-k3 且会话开启联网搜索时，
 *   走 Kimi Responses API（POST /v1/responses + tools:[{type:'web_search'}]），服务端执行搜索并返回 web_search_call
 * - K3.2 Flash（预留）：其固定参数 temperature/top_p/n/penalty 不能显式传入 → getCallSettings 里剔除
 */
export default class Moonshot extends OpenAI {
  public name = 'Moonshot (Kimi)'

  /** K3.2 Flash 等新模型的采样参数为固定值（禁止显式传 temperature/top_p/n/penalty） */
  private isFixedSamplingParamsModel(): boolean {
    return this.options.model.modelId.toLowerCase().startsWith('kimi-k3.2')
  }

  protected getCallSettings(options: CallChatCompletionOptions) {
    if (!this.isFixedSamplingParamsModel()) {
      return super.getCallSettings(options)
    }
    // K3.2 Flash：temperature/top_p/n/penalty 为固定值不可显式传入，只保留 maxOutputTokens
    return {
      temperature: undefined,
      topP: undefined,
      maxOutputTokens: this.options.maxOutputTokens,
      providerOptions: {},
    }
  }

  private shouldUseResponses(options: CallChatCompletionOptions): boolean {
    return isKimiResponsesModel(this.options.model.modelId) && !!options.serverSearch && !!options.rawMessages?.length
  }

  public async chat(messages: ModelMessage[], options: CallChatCompletionOptions): Promise<StreamTextResult> {
    if (!this.shouldUseResponses(options) || !options.rawMessages) {
      return await super.chat(messages, options)
    }
    try {
      return await this.chatViaResponses(options.rawMessages, options)
    } catch (error) {
      if (error instanceof Error && (error.name === 'AbortError' || options.signal?.aborted)) {
        throw error
      }
      const message = error instanceof Error ? error.message : String(error)
      if (shouldFallbackToChatCompletions(message)) {
        console.warn('[kimi-responses] Responses 调用失败，回退 Chat Completions:', message)
        return await super.chat(messages, options)
      }
      throw error
    }
  }

  /**
   * 把项目消息转换为 Responses API 的 input：
   *  - system → instructions
   *  - user：文本 → input_text；聊天图片 → input_image(data URL)
   *  - assistant 历史：正文 → output_text（不回放工具调用/思考）
   */
  private async buildResponsesInput(
    rawMessages: Message[]
  ): Promise<{ instructions?: string; input: KimiResponsesInputItem[] }> {
    const systemParts: string[] = []
    const input: KimiResponsesInputItem[] = []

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

      const text = getMessageText(msg, false)

      if (msg.role === 'user') {
        const parts: KimiResponsesInputContent[] = []
        for (const part of msg.contentParts ?? []) {
          if (part.type !== 'image') continue
          const resolved = await resolveContentImagePart(part, (key) => this.dependencies.storage.getImage(key))
          if (!resolved.ok) {
            console.warn(`[kimi-responses] 跳过无法读取的图片（${part.storageKey || '空 key'}）：${resolved.reason}`)
            continue
          }
          parts.push({ type: 'input_image', image_url: resolved.image.dataUrl })
        }
        if (text) {
          parts.push({ type: 'input_text', text })
        }
        if (parts.length === 0) {
          continue
        }
        input.push({ type: 'message', role: 'user', content: parts })
      } else {
        if (!text) {
          continue
        }
        input.push({ type: 'message', role: 'assistant', content: [{ type: 'output_text', text }] })
      }
    }

    return {
      instructions: systemParts.length > 0 ? systemParts.join('\n\n') : undefined,
      input,
    }
  }

  /** 走 Kimi Responses API（服务端 web_search） */
  private async chatViaResponses(
    rawMessages: Message[],
    options: CallChatCompletionOptions
  ): Promise<StreamTextResult> {
    const { instructions, input } = await this.buildResponsesInput(rawMessages)
    const body: KimiResponsesRequest = {
      model: this.options.model.modelId,
      input,
      tools: [{ type: 'web_search' }],
      include: ['web_search_call.action.sources'],
      // 官方默认 max（思考过长），这里取 high 折中；需要更强可后续做成可配置
      reasoning: { effort: 'high' },
      stream: true,
    }
    if (instructions) {
      body.instructions = instructions
    }
    if (options.sessionId) {
      body.prompt_cache_key = options.sessionId
    }
    if (this.options.maxOutputTokens) {
      body.max_output_tokens = this.options.maxOutputTokens
    }

    const contentParts: MessageContentParts = []
    const state: {
      text?: MessageTextPart
      reasoning?: MessageReasoningPart
      tools: Map<string, MessageToolCallPart>
    } = { tools: new Map() }
    let usage: KimiResponsesUsage | undefined
    let finishReason: FinishReason = 'stop'

    try {
      for await (const event of streamKimiResponse({
        apiKey: this.options.apiKey,
        baseUrl: this.options.apiHost,
        body,
        signal: options.signal,
      })) {
        this.applyResponsesEvent(event, contentParts, state)
        if (event.type === 'response.completed' || event.type === 'response.incomplete') {
          const response = event.response as
            | {
                usage?: KimiResponsesUsage
                output?: Array<Record<string, unknown>>
                incomplete_details?: { reason?: string }
              }
            | undefined
          usage = response?.usage ?? usage
          if (event.type === 'response.incomplete' || response?.incomplete_details?.reason === 'max_output_tokens') {
            finishReason = 'length'
          }
          // 兜底：从完整 output 里补齐（流式事件可能缺 sources / 文本）
          this.applyCompletedOutput(response, contentParts, state)
        } else if (event.type === 'response.failed') {
          const err = (event.response as { error?: { message?: string } } | undefined)?.error
          throw new Error(`Kimi Responses 失败: ${err?.message || 'unknown error'}`)
        } else if (event.type === 'error') {
          const err = (event as { error?: { message?: string }; message?: string }).error
          throw new Error(
            `Kimi Responses 流式错误: ${err?.message || (event as { message?: string }).message || 'unknown error'}`
          )
        }
        options.onResultChange?.({ contentParts: [...contentParts] })
      }
    } catch (error) {
      if (error instanceof Error && (error.name === 'AbortError' || options.signal?.aborted)) {
        throw error
      }
      throw new ApiError(`Kimi 服务端调用失败: ${error instanceof Error ? error.message : String(error)}`)
    }

    const now = Date.now()
    for (const part of contentParts) {
      if (part.type === 'reasoning' && part.startTime && !part.duration) {
        part.duration = Math.max(1, now - part.startTime)
      }
    }

    const inputTokens = usage?.input_tokens ?? 0
    const outputTokens = usage?.output_tokens ?? 0
    const mappedUsage = {
      inputTokens,
      outputTokens,
      totalTokens: usage?.total_tokens ?? inputTokens + outputTokens,
    } as LanguageModelUsage

    options.onResultChange?.({
      contentParts,
      tokenCount: mappedUsage.outputTokens,
      tokensUsed: mappedUsage.totalTokens,
    })

    return { contentParts, usage: mappedUsage, finishReason }
  }

  /** 单条 Responses 流式事件 → contentParts（文本 / 思考摘要 / web_search 工具块） */
  private applyResponsesEvent(
    event: KimiResponsesEvent,
    contentParts: MessageContentParts,
    state: {
      text?: MessageTextPart
      reasoning?: MessageReasoningPart
      tools: Map<string, MessageToolCallPart>
    }
  ): void {
    if (event.type === 'response.output_text.delta') {
      const delta = typeof event.delta === 'string' ? event.delta : ''
      if (!delta) {
        return
      }
      if (!state.text) {
        state.text = { type: 'text', text: '' }
        contentParts.push(state.text)
      }
      state.text.text += delta
      return
    }
    if (event.type === 'response.output_text.done') {
      // 实测（2026-12-26）：Responses 流可能不发送 output_text.delta，只在 done 里给全文
      const fullText = typeof event.text === 'string' ? event.text : ''
      if (fullText) {
        if (!state.text) {
          state.text = { type: 'text', text: fullText }
          contentParts.push(state.text)
        } else if (state.text.text !== fullText) {
          state.text.text = fullText
        }
      }
      return
    }
    if (event.type === 'response.reasoning_summary_text.delta') {
      const delta = typeof event.delta === 'string' ? event.delta : ''
      if (!delta) {
        return
      }
      if (!state.reasoning) {
        state.reasoning = { type: 'reasoning', text: '', startTime: Date.now() }
        contentParts.push(state.reasoning)
      }
      state.reasoning.text += delta
      return
    }
    if (event.type === 'response.output_item.added' || event.type === 'response.output_item.done') {
      const item = event.item as { type?: string; [key: string]: unknown } | undefined
      if (item?.type === 'web_search_call') {
        this.upsertWebSearchPart(item, contentParts, state.tools)
      }
    }
  }

  /** 从 response.completed / incomplete 的完整 output 兜底补齐（web_search_call / 文本） */
  private applyCompletedOutput(
    response: { output?: Array<Record<string, unknown>> } | undefined,
    contentParts: MessageContentParts,
    state: {
      text?: MessageTextPart
      reasoning?: MessageReasoningPart
      tools: Map<string, MessageToolCallPart>
    }
  ): void {
    for (const item of response?.output ?? []) {
      if (!item || typeof item !== 'object') {
        continue
      }
      if (item.type === 'web_search_call') {
        this.upsertWebSearchPart(item, contentParts, state.tools)
      } else if (item.type === 'message' && Array.isArray(item.content)) {
        for (const part of item.content as Array<{ type?: string; text?: string }>) {
          if (part?.type === 'output_text' && part.text && !state.text) {
            state.text = { type: 'text', text: part.text }
            contentParts.push(state.text)
          }
        }
      }
    }
  }

  /** 新增/更新 web_search 工具块（来源 sources → 现有搜索卡片可渲染的 searchResults） */
  private upsertWebSearchPart(
    item: {
      type?: string
      id?: string
      item_id?: string
      status?: string
      action?: { query?: string; sources?: Array<{ url?: string; title?: string }> }
      [key: string]: unknown
    },
    contentParts: MessageContentParts,
    tools: Map<string, MessageToolCallPart>
  ): void {
    const id = String(item.id || item.item_id || `web_search_${tools.size + 1}`)
    const action = item.action || {}
    const query = String(action.query || '')
    const sources = Array.isArray(action.sources) ? action.sources : []
    const searchResults = sources.map((s) => ({
      title: String(s?.title || ''),
      link: String(s?.url || ''),
      snippet: '',
    }))

    let part = tools.get(id)
    if (!part) {
      part = { type: 'tool-call', state: 'call', toolCallId: id, toolName: 'web_search', args: { query } }
      tools.set(id, part)
      contentParts.push(part)
    }
    if (query) {
      part.args = { query }
    }
    if (item.status === 'completed' || searchResults.length > 0) {
      part.result = {
        query,
        searchResults,
        // T22: 告诉 UI 这是 Kimi 服务端联网搜的
        ...getServerSearchEngineFields(SERVER_SEARCH_ROUTES.kimi),
      }
      part.state = 'result'
    }
  }
}
