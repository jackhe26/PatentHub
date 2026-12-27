/**
 * Kimi / Moonshot Files API（文件解析 = file-extract）
 *
 * 官方文档：
 *   - 上传：https://platform.kimi.com/docs/api/files-upload
 *   - 取文本：https://platform.kimi.com/docs/api/files-content
 *   - 文件问答：https://platform.kimi.com/docs/guide/use-kimi-api-for-file-based-qa
 *
 * 流程：POST /v1/files（multipart：purpose=file-extract + file）→ file_id
 *      GET  /v1/files/{file_id}/content → Markdown 文本（text/plain；旧版可能返回 JSON {content}）
 *      DELETE /v1/files/{file_id}（取完文本即可删，释放 10GiB 组织配额）
 *
 * 注意：Kimi 与 DeepSeek 不同 —— 必须把「提取出的文本」放进 messages，
 *      不能把 file_id 放进 messages，也不能 base64 内联 PDF。
 * 限制：单文件 ≤100 MiB；组织总存储默认 10 GiB；文件抽取/存储限时免费。
 */
export const KIMI_BASE_URL = 'https://api.moonshot.cn/v1'

/** file-extract 支持的格式（官方文档白名单；图片不支持抽取，需 purpose=image + vision） */
const KIMI_FILE_EXTRACT_EXTS = [
  'pdf',
  'txt',
  'csv',
  'doc',
  'docx',
  'xls',
  'xlsx',
  'ppt',
  'pptx',
  'md',
  'dot',
  'epub',
  'html',
  'json',
  'mobi',
  'log',
  'go',
  'h',
  'c',
  'cpp',
  'cxx',
  'cc',
  'cs',
  'java',
  'js',
  'css',
  'jsp',
  'php',
  'py',
  'py3',
  'asp',
  'yaml',
  'yml',
  'ini',
  'conf',
  'ts',
  'tsx',
]

export function isKimiFileExtractSupported(filename: string, mimeType?: string): boolean {
  if (mimeType?.startsWith('image/')) {
    return false
  }
  const ext = filename.toLowerCase().split('.').pop() || ''
  return KIMI_FILE_EXTRACT_EXTS.includes(ext)
}

export interface KimiFileObject {
  id: string
  object?: string
  bytes?: number
  created_at?: number
  filename?: string
  purpose?: string
}

async function readError(res: Response): Promise<string> {
  const text = await res.text().catch(() => '')
  try {
    const json = JSON.parse(text)
    const msg = json?.error?.message
    if (msg) {
      return `${res.status}: ${msg}`
    }
  } catch {
    // 非 JSON 响应直接展示原文
  }
  return `HTTP ${res.status}: ${text.slice(0, 300)}`
}

/**
 * 清理 Kimi 抽取结果：
 *  - 兼容 JSON `{content}` 与纯 Markdown 文本
 *  - 删除 `{=html}` 包裹的 `<!-- -->` 空注释块（官方说明：属于正常输出，可安全删除）
 */
export function normalizeKimiExtractedText(raw: string): string {
  let text = raw ?? ''
  const trimmed = text.trim()
  if (trimmed.startsWith('{')) {
    try {
      const json = JSON.parse(trimmed)
      if (json && typeof json.content === 'string') {
        text = json.content
      }
    } catch {
      // 不是 JSON，保持原文
    }
  }
  text = text.replace(/\{=html\}\s*<!--[\s\S]*?-->/g, '')
  return text.trim()
}

/** 上传文件（purpose=file-extract） */
export async function uploadKimiFile(params: {
  apiKey: string
  file: Blob
  filename: string
  signal?: AbortSignal
  baseUrl?: string
}): Promise<KimiFileObject> {
  const form = new FormData()
  form.append('purpose', 'file-extract')
  form.append('file', params.file, params.filename)

  const res = await fetch(`${params.baseUrl || KIMI_BASE_URL}/files`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${params.apiKey}` },
    body: form,
    signal: params.signal,
  })
  if (!res.ok) {
    throw new Error(`Kimi 文件上传失败: ${await readError(res)}`)
  }
  return (await res.json()) as KimiFileObject
}

/** 获取 file-extract 提取结果（Markdown 文本） */
export async function getKimiFileContent(params: {
  apiKey: string
  fileId: string
  signal?: AbortSignal
  baseUrl?: string
}): Promise<string> {
  const res = await fetch(`${params.baseUrl || KIMI_BASE_URL}/files/${encodeURIComponent(params.fileId)}/content`, {
    headers: { Authorization: `Bearer ${params.apiKey}` },
    signal: params.signal,
  })
  if (!res.ok) {
    throw new Error(`Kimi 获取文件内容失败: ${await readError(res)}`)
  }
  const raw = await res.text()
  return normalizeKimiExtractedText(raw)
}

/** 删除已上传文件（释放组织配额） */
export async function deleteKimiFile(params: { apiKey: string; fileId: string; baseUrl?: string }): Promise<void> {
  const res = await fetch(`${params.baseUrl || KIMI_BASE_URL}/files/${encodeURIComponent(params.fileId)}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${params.apiKey}` },
  })
  if (!res.ok) {
    throw new Error(`Kimi 删除文件失败: ${await readError(res)}`)
  }
}
