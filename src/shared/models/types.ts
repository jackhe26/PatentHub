import type { ModelMessage, ToolSet } from 'ai'
import {
  type Message,
  type MessageContentParts,
  type MessageStatus,
  type ProviderOptions,
  ProviderOptionsSchema,
  type StreamTextResult,
  type ToolUseScope,
} from 'src/shared/types'
import { z } from 'zod'

export interface ModelInterface {
  name: string
  modelId: string
  isSupportVision(): boolean
  isSupportToolUse(scope?: ToolUseScope): boolean
  isSupportSystemMessage(): boolean
  chat: (messages: ModelMessage[], options: CallChatCompletionOptions) => Promise<StreamTextResult>
  paint: (
    params: {
      prompt: string
      images?: { imageUrl: string }[]
      num: number
      aspectRatio?: string
      size?: string
    },
    signal?: AbortSignal,
    callback?: (picBase64: string) => void
  ) => Promise<string[]>
}

export const CallChatCompletionOptionsSchema = z.object({
  sessionId: z.string().optional(),
  signal: z.instanceof(AbortSignal).optional(),
  onResultChange: z.custom<OnResultChange>().optional(),
  tools: z.custom<ToolSet>().optional(),
  providerOptions: ProviderOptionsSchema.optional(),
})

export interface CallChatCompletionOptions<Tools extends ToolSet = ToolSet> {
  sessionId?: string
  signal?: AbortSignal
  onResultChange?: OnResultChange
  onStatusChange?: OnStatusChange
  tools?: Tools
  providerOptions?: ProviderOptions
  maxSteps?: number
  /**
   * T10: 原始项目消息（含 files / contentParts）。
   * 供需要「原样回传富内容块」的 provider 使用，例如 DeepSeek Anthropic 协议的
   * document(image/file) 块与 read_link 签名回传（见 docs/搜索编排.md）
   */
  rawMessages?: Message[]
  /** T12: 服务端联网搜索（DeepSeek: deepseek_web_search）；关闭思考=联网搜索，开启思考=深度思考搜索 */
  serverSearch?: boolean
  /** T12: 阅读链接（DeepSeek: deepseek_read_url） */
  serverReadUrl?: boolean
}

export interface ResultChange {
  // webBrowsing?: MessageWebBrowsing
  // reasoningContent?: string
  // toolCalls?: MessageToolCalls
  contentParts?: MessageContentParts
  tokenCount?: number // 当前消息的 token 数量
  tokensUsed?: number // 生成当前消息的 token 使用量
}

export type OnResultChangeWithCancel = (data: ResultChange & { cancel?: () => void }) => void
export type OnResultChange = (data: ResultChange) => void
export type OnStatusChange = (status: MessageStatus | null) => void
