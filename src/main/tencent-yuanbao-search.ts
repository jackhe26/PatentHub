/**
 * 腾讯云「元宝搜索」(wsa) —— SearchPro 接口（搜索 agent `yuanbao` 的主进程侧实现）
 *
 * - TC3-HMAC-SHA256 签名在主进程完成；SecretId / SecretKey 只在主进程使用，不进入渲染进程
 * - 文档：https://cloud.tencent.com/document/api/1806/121811
 *   · 域名：wsa.tencentcloudapi.com
 *   · Action：SearchPro / Version：2025-05-08
 *   · 认证：腾讯云 API 3.0（SecretId + TC3-HMAC-SHA256）
 *   · 响应：Response.Pages 为 JSON 字符串数组，需逐条 JSON.parse
 *   · 状态：Response.Msg 为 'hit' 表示命中；'black query' 等按无结果处理
 * - 详见 docs/搜索编排.md
 */
import * as crypto from 'crypto'
import { ipcMain } from 'electron'

const HOST = 'wsa.tencentcloudapi.com'
const SERVICE = 'wsa'
const ACTION = 'SearchPro'
const VERSION = '2025-05-08'

export interface TencentYuanbaoSearchParams {
  secretId: string
  secretKey: string
  query: string
  /** 返回条数：10 / 20 / 30 / 40 / 50 */
  cnt?: number
  /** general | flagship（不传使用控制台默认版本） */
  versionId?: string
  /** global_acc | cn_only | icp_only */
  sourceScope?: string
  /** d[N] / m[N] / y[N] / yyyy-mm-dd / yyyy-mm-dd,yyyy-mm-dd */
  freshness?: string
  /** 返回正文全文 */
  needContent?: boolean
}

export interface TencentYuanbaoSearchItem {
  title: string
  url: string
  snippet: string
  rawContent?: string
  siteName?: string
  publishedAt?: string
  score?: number
  authority?: number
}

export interface TencentYuanbaoSearchResult {
  success: boolean
  items?: TencentYuanbaoSearchItem[]
  error?: string
  requestId?: string
}

function sha256Hex(input: string): string {
  return crypto.createHash('sha256').update(input, 'utf8').digest('hex')
}

function hmacSha256(key: string | Buffer, input: string): Buffer {
  return crypto
    .createHmac('sha256', key as unknown as crypto.BinaryLike)
    .update(input, 'utf8')
    .digest()
}

/** 生成腾讯云 API 3.0（TC3-HMAC-SHA256）请求头 */
function buildTc3Headers(secretId: string, secretKey: string, payload: string, timestamp: number) {
  const date = new Date(timestamp * 1000).toISOString().slice(0, 10)
  const contentType = 'application/json; charset=utf-8'

  // 1) 规范请求串
  const canonicalHeaders = `content-type:${contentType}\nhost:${HOST}\n`
  const signedHeaders = 'content-type;host'
  const canonicalRequest = ['POST', '/', '', canonicalHeaders, signedHeaders, sha256Hex(payload)].join('\n')

  // 2) 待签名字符串
  const credentialScope = `${date}/${SERVICE}/tc3_request`
  const stringToSign = ['TC3-HMAC-SHA256', String(timestamp), credentialScope, sha256Hex(canonicalRequest)].join('\n')

  // 3) 签名
  const secretDate = hmacSha256(`TC3${secretKey}`, date)
  const secretService = hmacSha256(secretDate, SERVICE)
  const secretSigning = hmacSha256(secretService, 'tc3_request')
  const signature = crypto
    .createHmac('sha256', secretSigning as unknown as crypto.BinaryLike)
    .update(stringToSign, 'utf8')
    .digest('hex')

  return {
    Authorization: `TC3-HMAC-SHA256 Credential=${secretId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
    'Content-Type': contentType,
    Host: HOST,
    'X-TC-Action': ACTION,
    'X-TC-Timestamp': String(timestamp),
    'X-TC-Version': VERSION,
  }
}

function parsePages(pages: unknown): TencentYuanbaoSearchItem[] {
  if (!Array.isArray(pages)) {
    return []
  }
  const items: TencentYuanbaoSearchItem[] = []
  for (const raw of pages) {
    try {
      const page = typeof raw === 'string' ? JSON.parse(raw) : raw
      if (!page || typeof page !== 'object') {
        continue
      }
      const p = page as Record<string, any>
      const url = String(p.url || '')
      if (!url) {
        continue
      }
      items.push({
        title: String(p.title || ''),
        url,
        snippet: String(p.passage || p.content || ''),
        rawContent: p.content ? String(p.content) : undefined,
        siteName: p.site ? String(p.site) : undefined,
        publishedAt: p.date ? String(p.date) : undefined,
        score: typeof p.score === 'number' ? p.score : undefined,
        authority: typeof p.authority_level === 'number' ? p.authority_level : undefined,
      })
    } catch {
      // 单条解析失败忽略
    }
  }
  return items
}

export async function searchTencentYuanbao(params: TencentYuanbaoSearchParams): Promise<TencentYuanbaoSearchResult> {
  const secretId = params?.secretId?.trim()
  const secretKey = params?.secretKey?.trim()
  const query = params?.query?.trim()
  if (!secretId || !secretKey) {
    return { success: false, error: 'Tencent SecretId / SecretKey is required' }
  }
  if (!query) {
    return { success: false, error: 'query is required' }
  }

  const payloadObj: Record<string, unknown> = { Query: query }
  const cnt = Number(params.cnt)
  if ([10, 20, 30, 40, 50].includes(cnt)) {
    payloadObj.Cnt = cnt
  }
  if (params.versionId) {
    payloadObj.VersionID = params.versionId
  }
  if (params.sourceScope) {
    payloadObj.SourceScope = params.sourceScope
  }
  if (params.freshness) {
    payloadObj.Freshness = params.freshness
  }
  if (params.needContent) {
    payloadObj.NeedContent = true
  }

  const payload = JSON.stringify(payloadObj)
  const timestamp = Math.floor(Date.now() / 1000)
  const headers = buildTc3Headers(secretId, secretKey, payload, timestamp)

  try {
    const res = await fetch(`https://${HOST}`, {
      method: 'POST',
      headers,
      body: payload,
      signal: AbortSignal.timeout(30_000),
    })
    const text = await res.text()
    let json: any
    try {
      json = JSON.parse(text)
    } catch {
      return { success: false, error: `Invalid response (HTTP ${res.status}): ${text.slice(0, 200)}` }
    }
    const response = json?.Response
    if (!response) {
      return { success: false, error: `Invalid response: ${text.slice(0, 200)}` }
    }
    if (response.Error) {
      return {
        success: false,
        error: `${response.Error.Code || 'Error'}: ${response.Error.Message || ''}`.trim(),
        requestId: response.RequestId,
      }
    }
    if (response.Msg && response.Msg !== 'hit') {
      // 例如 'black query'（违规词）：按无结果处理（仍视为成功，便于上层降级）
      return { success: true, items: [], requestId: response.RequestId }
    }
    return { success: true, items: parsePages(response.Pages), requestId: response.RequestId }
  } catch (e) {
    return { success: false, error: e instanceof Error ? e.message : String(e) }
  }
}

/** 注册 IPC：web-search:tencent-yuanbao */
export function registerTencentYuanbaoSearchHandler(): void {
  ipcMain.handle('web-search:tencent-yuanbao', async (_event, params: TencentYuanbaoSearchParams) => {
    return await searchTencentYuanbao(params)
  })
}
