/**
 * Kimi Responses API（POST /v1/responses）—— 用于「模型侧联网搜索」
 *
 * 官方文档：https://platform.kimi.com/docs/api/responses
 *   - 支持模型（2026-12）：kimi-k3.1-pro / kimi-k3.1-pro-highspeed / kimi-k3
 *     （kimi-k3.2-flash 尚未上线 API，也不在 Responses 支持列表；上线后再加进白名单）
 *   - 联网搜索：tools:[{type:'web_search'}]（服务端执行）
 *     · 执行时 output 最前面多出 web_search_call item（action.query / action.sources）
 *     · sources 需 include:['web_search_call.action.sources']
 *     · 计费：服务端实际执行搜索时 ￥0.03/次
 *   - previous_response_id 固定为 null（不支持），多轮需把历史放进 input 数组
 *     （user: input_text / input_image(data URL)；assistant 回放: output_text）
 *   - 推理强度：reasoning:{effort:'low'|'high'|'max'}（默认 max）
 *   - 流式事件：response.created / output_item.added|done / output_text.delta|done /
 *     reasoning_summary_text.delta / web_search_call.in_progress|searching|completed /
 *     response.completed|incomplete|failed / error
 */
export const KIMI_RESPONSES_MODELS = ['kimi-k3.1-pro', 'kimi-k3.1-pro-highspeed', 'kimi-k3'] as const

export function isKimiResponsesModel(modelId: string): boolean {
  return (KIMI_RESPONSES_MODELS as readonly string[]).includes(modelId.toLowerCase())
}

// ---------- 请求 ----------

export interface KimiResponsesInputText {
  type: 'input_text'
  text: string
}

export interface KimiResponsesInputImage {
  type: 'input_image'
  /** data URL（base64）；Kimi 不支持公网图片 URL */
  image_url: string
}

export interface KimiResponsesOutputText {
  type: 'output_text'
  text: string
}

export type KimiResponsesInputContent = KimiResponsesInputText | KimiResponsesInputImage | KimiResponsesOutputText

export interface KimiResponsesInputMessage {
  type: 'message'
  role: 'user' | 'assistant' | 'system'
  content: KimiResponsesInputContent[]
}

export type KimiResponsesInputItem = KimiResponsesInputMessage | Record<string, unknown>

export interface KimiResponsesRequest {
  model: string
  instructions?: string
  input: string | KimiResponsesInputItem[]
  stream?: boolean
  max_output_tokens?: number
  reasoning?: { effort?: 'low' | 'high' | 'max' }
  tools?: Array<Record<string, unknown>>
  include?: string[]
  prompt_cache_key?: string
}

// ---------- 响应 ----------

export interface KimiWebSearchSource {
  type?: string
  url?: string
  title?: string
}

export interface KimiWebSearchCallItem {
  type: 'web_search_call'
  id?: string
  status?: string
  action?: {
    type?: string
    query?: string
    sources?: KimiWebSearchSource[]
  }
}

export interface KimiResponsesEvent {
  type: string
  sequence_number?: number
  [key: string]: unknown
}

export interface KimiResponsesUsage {
  input_tokens?: number
  output_tokens?: number
  total_tokens?: number
  input_tokens_details?: { cached_tokens?: number }
}

/**
 * Responses 调用失败（400/404/405/422 等）时可回退到 Chat Completions（原 AI SDK 路径）
 */
export function shouldFallbackToChatCompletions(errorMessage: string): boolean {
  if (!errorMessage) {
    return false
  }
  return (
    /Kimi Responses 请求失败: (400|404|405|422)/.test(errorMessage) || /not support|unsupported/i.test(errorMessage)
  )
}

async function readError(res: Response): Promise<string> {
  const text = await res.text().catch(() => '')
  try {
    const json = JSON.parse(text)
    const msg = json?.error?.message || json?.message
    if (msg) {
      return `${msg}`
    }
  } catch {
    // ignore
  }
  return text.slice(0, 300)
}

/**
 * 流式调用 POST {baseUrl}/responses，逐个产出 SSE 事件；response.completed / incomplete / failed 结束。
 */
export async function* streamKimiResponse(params: {
  apiKey: string
  baseUrl: string
  body: KimiResponsesRequest
  signal?: AbortSignal
}): AsyncGenerator<KimiResponsesEvent> {
  const url = `${params.baseUrl.replace(/\/$/, '')}/responses`
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${params.apiKey}`,
      'Content-Type': 'application/json',
      Accept: 'text/event-stream',
    },
    body: JSON.stringify({ ...params.body, stream: true }),
    signal: params.signal,
  })
  if (!res.ok) {
    const message = await readError(res)
    throw new Error(`Kimi Responses 请求失败: ${res.status}: ${message}`)
  }
  if (!res.body) {
    throw new Error('Kimi Responses 请求失败: 响应体为空')
  }

  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''

  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) {
        break
      }
      buffer += decoder.decode(value, { stream: true })

      let separatorIndex = buffer.indexOf('\n\n')
      while (separatorIndex !== -1) {
        const rawEvent = buffer.slice(0, separatorIndex)
        buffer = buffer.slice(separatorIndex + 2)
        separatorIndex = buffer.indexOf('\n\n')

        let eventName = ''
        const dataLines: string[] = []
        for (const line of rawEvent.split('\n')) {
          if (line.startsWith('event:')) {
            eventName = line.slice(6).trim()
          } else if (line.startsWith('data:')) {
            dataLines.push(line.slice(5).trim())
          }
        }
        const data = dataLines.join('\n')
        if (!data) {
          continue
        }
        let payload: any
        try {
          payload = JSON.parse(data)
        } catch {
          continue
        }
        const type: string = payload?.type || eventName
        yield { ...payload, type } as KimiResponsesEvent
        if (type === 'response.completed' || type === 'response.incomplete' || type === 'response.failed') {
          return
        }
      }
    }
  } finally {
    try {
      reader.releaseLock()
    } catch {
      // ignore
    }
  }
}
