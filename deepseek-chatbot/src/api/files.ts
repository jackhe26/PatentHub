/**
 * DeepSeek Files API（文件上传解析）
 *
 * 文档：https://api-docs.deepseek.com/zh-cn/guides/document_parsing/
 * - 上传：POST {origin}/anthropic/v1/files（Anthropic 兼容；x-api-key + anthropic-beta: files-api-2025-04-14）
 *         **multipart 里 purpose 必须在 file 之前**，否则 400；图片不传 purpose
 * - 解析成功后才返回 file_id（file-api-...），即上传请求会一直等到解析完成
 * - purpose：pdf/doc/docx/ppt/pptx → rich_layout_recognition（图文混排）/ text_recognition（只要文字）
 *            txt/md/csv/json/xlsx/xls/epub/mobi → user_data（免费）
 *            图片（image/*）→ 不传 purpose
 * - 限制：单文件 ≤100MiB / 1000 页；每请求 ≤20 个文档、文档文字合计 ≤8MiB
 */
import type { AttachmentPurpose } from '../types'

export const DEEPSEEK_FILES_BETA = 'files-api-2025-04-14'

export const MAX_ATTACHMENT_BYTES = 100 * 1024 * 1024
export const MAX_DOCUMENTS_PER_REQUEST = 20

const LAYOUT_EXTS = ['pdf', 'doc', 'docx', 'ppt', 'pptx']
const USER_DATA_EXTS = ['txt', 'md', 'csv', 'json', 'xlsx', 'xls', 'epub', 'mobi']
const IMAGE_EXTS = ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'tif', 'tiff']
/** WPS 私有格式：浏览器本地解析出文本后上传为 .txt；解析不到时按内容改名成等价格式（doc/xls/ppt/…） */
export const WPS_EXTS = ['wps', 'et', 'dps']

/** 输入框 file input 的 accept（官方「限制」页的文件格式 + WPS 私有格式） */
export const SUPPORTED_ATTACHMENT_ACCEPT = [
  ...LAYOUT_EXTS.map((ext) => `.${ext}`),
  ...USER_DATA_EXTS.map((ext) => `.${ext}`),
  ...IMAGE_EXTS.map((ext) => `.${ext}`),
  ...WPS_EXTS.map((ext) => `.${ext}`),
].join(',')

function extOf(filename: string): string {
  return filename.toLowerCase().split('.').pop() || ''
}

export function isImageAttachment(filename: string, mimeType: string): boolean {
  if (mimeType?.startsWith('image/')) return true
  return IMAGE_EXTS.includes(extOf(filename))
}

export function isSupportedAttachment(filename: string, mimeType: string): boolean {
  if (mimeType?.startsWith('image/')) return true
  const ext = extOf(filename)
  return (
    LAYOUT_EXTS.includes(ext) ||
    USER_DATA_EXTS.includes(ext) ||
    IMAGE_EXTS.includes(ext) ||
    WPS_EXTS.includes(ext)
  )
}

export function attachmentKind(filename: string, mimeType: string): 'image' | 'document' {
  return isImageAttachment(filename, mimeType) ? 'image' : 'document'
}

/**
 * 按文件类型决定上传 purpose：
 *  - 图片：null（不传 purpose）
 *  - PDF / Word / PPT：layout → rich_layout_recognition；text → text_recognition
 *  - 纯文本 / 表格 / 电子书：user_data
 */
export function resolveUploadPurpose(
  filename: string,
  mimeType: string,
  docParseMode: 'layout' | 'text' = 'layout'
): AttachmentPurpose | null {
  if (isImageAttachment(filename, mimeType)) return null
  const ext = extOf(filename)
  if (LAYOUT_EXTS.includes(ext)) {
    return docParseMode === 'text' ? 'text_recognition' : 'rich_layout_recognition'
  }
  return 'user_data'
}

export class UploadError extends Error {
  code: string
  status?: number
  detail?: string

  constructor(code: string, message: string, options?: { status?: number; detail?: string }) {
    super(message)
    this.name = 'UploadError'
    this.code = code
    this.status = options?.status
    this.detail = options?.detail
  }
}

/** HTTP 状态码 → 文案 key（i18n 里同名 key） */
export function uploadErrorCodeForStatus(status: number): string {
  switch (status) {
    case 400:
      return 'uploadError400'
    case 408:
      return 'uploadError408'
    case 413:
      return 'uploadError413'
    case 429:
      return 'uploadError429'
    case 500:
      return 'uploadError500'
    case 503:
      return 'uploadError503'
    case 504:
      return 'uploadError504'
    default:
      return 'uploadFailed'
  }
}

function readErrorDetail(text: string): string {
  try {
    const json = JSON.parse(text)
    const message = json?.error?.message ?? json?.message
    if (typeof message === 'string' && message.trim()) return message.slice(0, 300)
  } catch {
    // 非 JSON：直接截断原文
  }
  return text.slice(0, 300)
}

interface UploadAttempt {
  url: string
  headers: Record<string, string>
}

function buildUploadAttempts(origin: string, apiKey: string): UploadAttempt[] {
  const normalizedOrigin = origin.replace(/\/+$/, '')
  return [
    // 1) Anthropic 兼容 Files API（与官方 chat-demo 一致）
    {
      url: `${normalizedOrigin}/anthropic/v1/files`,
      headers: { 'x-api-key': apiKey, 'anthropic-beta': DEEPSEEK_FILES_BETA },
    },
    // 2) 文档里的通用 Files API（Bearer 鉴权），仅在前者 404 时兜底
    {
      url: `${normalizedOrigin}/files`,
      headers: { Authorization: `Bearer ${apiKey}` },
    },
  ]
}

export interface UploadAttachmentOptions {
  apiKey: string
  apiOrigin: string
  file: File
  /** 显式 purpose（null 表示图片不传 purpose）；不传时按文件类型自动判定 */
  purpose?: AttachmentPurpose | null
  /** 文档解析方式（影响 pdf/doc/docx/ppt/pptx 的 purpose） */
  docParseMode?: 'layout' | 'text'
  signal?: AbortSignal
}

export interface PreparedUpload {
  blob: Blob
  filename: string
  purpose: AttachmentPurpose | null
}

/** WPS 兜底：本地解析不出文本时，按文件头把私有扩展名改成 DeepSeek 支持的等价格式（格式由实际内容判断） */
const WPS_FALLBACK_EXT_OLE2: Record<string, string> = { wps: 'doc', et: 'xls', dps: 'ppt' }
const WPS_FALLBACK_EXT_ZIP: Record<string, string> = { wps: 'docx', et: 'xlsx', dps: 'pptx' }

async function prepareWpsUpload(file: File, docParseMode: 'layout' | 'text'): Promise<PreparedUpload> {
  const ext = extOf(file.name)
  const { extractWpsText, sniffOfficeMagic } = await import('../parsers/wps')

  // 1) 本地解析出纯文本（复用主项目算法：wps→word-extractor / et→xlsx / dps→OOXML）→ 以 .txt（user_data）上传
  let text = ''
  try {
    text = await extractWpsText(file)
  } catch {
    // 解析失败：走下面的改名兜底
    text = ''
  }
  if (text.trim()) {
    const bytes = new TextEncoder().encode(text)
    // DeepSeek user_data：文本内容最大 8 MiB
    if (bytes.length > 8 * 1024 * 1024) {
      throw new UploadError('uploadErrorWpsTooLarge', `WPS 提取文本超过 8 MiB（${bytes.length} 字节）`)
    }
    const base = file.name.replace(/\.[^.]+$/, '')
    const filename = `${base}.txt`
    return { blob: new File([text], filename, { type: 'text/plain' }), filename, purpose: 'user_data' }
  }

  // 2) 兜底：改名上传（doc/xls/ppt；新版 zip 形态对应 docx/xlsx/pptx）
  const magic = await sniffOfficeMagic(file)
  const fallbackExt =
    magic === 'zip' ? WPS_FALLBACK_EXT_ZIP[ext] : magic === 'ole2' ? WPS_FALLBACK_EXT_OLE2[ext] : undefined
  if (!fallbackExt) {
    throw new UploadError('uploadErrorWps', '无法解析该 WPS 文件')
  }
  const filename = `${file.name.replace(/\.[^.]+$/, '')}.${fallbackExt}`
  const renamed = new File([file], filename, { type: file.type || 'application/octet-stream' })
  return { blob: renamed, filename, purpose: resolveUploadPurpose(filename, '', docParseMode) }
}

/** 上传前的准备：WPS 走本地解析/改名；其它文件按显式或自动判定的 purpose */
export async function prepareUploadFile(options: UploadAttachmentOptions): Promise<PreparedUpload> {
  const { file } = options
  const docParseMode = options.docParseMode ?? 'layout'
  const ext = extOf(file.name)
  if (WPS_EXTS.includes(ext)) {
    return prepareWpsUpload(file, docParseMode)
  }
  const purpose =
    options.purpose !== undefined ? options.purpose : resolveUploadPurpose(file.name, file.type, docParseMode)
  return { blob: file, filename: file.name, purpose }
}

/** 上传一个文件到 Files API；解析成功后才返回，拿到 file_id */
export async function uploadAttachment(options: UploadAttachmentOptions): Promise<{ id: string }> {
  const { apiKey, apiOrigin, signal } = options
  const prepared = await prepareUploadFile(options)
  const attempts = buildUploadAttempts(apiOrigin, apiKey)

  let lastError: UploadError | null = null
  for (let index = 0; index < attempts.length; index++) {
    const attempt = attempts[index]

    const form = new FormData()
    // 关键：purpose 必须先于 file（官方明确：写在 file 之后会 400）
    if (prepared.purpose) form.append('purpose', prepared.purpose)
    form.append('file', prepared.blob, prepared.filename)

    let response: Response
    try {
      response = await fetch(attempt.url, {
        method: 'POST',
        headers: attempt.headers,
        body: form,
        signal,
      })
    } catch (error) {
      if ((error as Error)?.name === 'AbortError') throw error
      throw new UploadError('uploadFailed', `无法连接 Files API：${(error as Error)?.message || '网络错误'}`)
    }

    if (response.ok) {
      const payload: any = await response.json().catch(() => null)
      const id = payload?.id
      if (!id || typeof id !== 'string') {
        throw new UploadError('uploadError500', 'Files API 未返回 file_id')
      }
      return { id }
    }

    const text = await response.text().catch(() => '')
    const code = uploadErrorCodeForStatus(response.status)
    lastError = new UploadError(code, `${response.status}: ${readErrorDetail(text)}`, {
      status: response.status,
      detail: readErrorDetail(text),
    })
    // 只有 404（路径不对）才尝试下一个端点
    if (response.status !== 404 || index === attempts.length - 1) throw lastError
  }

  throw lastError ?? new UploadError('uploadFailed', '上传失败')
}
