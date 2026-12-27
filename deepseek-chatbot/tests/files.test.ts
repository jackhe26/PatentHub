import { afterEach, describe, expect, it, vi } from 'vitest'
import { strToU8, zipSync } from 'fflate'
import {
  DEEPSEEK_FILES_BETA,
  SUPPORTED_ATTACHMENT_ACCEPT,
  WPS_EXTS,
  isSupportedAttachment,
  prepareUploadFile,
  resolveUploadPurpose,
  uploadAttachment,
  uploadErrorCodeForStatus,
} from '../src/api/files'
import { buildUserContent, hasFileAttachments, toApiMessages } from '../src/api/history'
import { buildMessagesRequest } from '../src/api/requestBuilder'
import { DEFAULT_SETTINGS, type ChatAttachment, type ChatMessage } from '../src/types'

function uploadedAttachment(overrides: Partial<ChatAttachment>): ChatAttachment {
  return {
    id: 'a1',
    name: 'report.pdf',
    mimeType: 'application/pdf',
    size: 1024,
    kind: 'document',
    purpose: 'rich_layout_recognition',
    fileId: 'file-api-1',
    status: 'uploaded',
    ...overrides,
  }
}

function userWithAttachments(attachments: ChatAttachment[]): ChatMessage {
  return {
    id: 'u1',
    role: 'user',
    createdAt: 0,
    blocks: [{ type: 'text', text: '总结这份文档', citations: [] }],
    attachments,
    reminder: '2026-11-09,星期一,北京,Web,中文',
  }
}

describe('resolveUploadPurpose', () => {
  it('图片不传 purpose', () => {
    expect(resolveUploadPurpose('scan.png', 'image/png')).toBeNull()
    expect(resolveUploadPurpose('photo.JPG', '')).toBeNull()
    expect(resolveUploadPurpose('img', 'image/webp')).toBeNull()
  })

  it('PDF / Word / PPT 默认 rich_layout_recognition，text 模式为 text_recognition', () => {
    expect(resolveUploadPurpose('report.pdf', 'application/pdf')).toBe('rich_layout_recognition')
    expect(resolveUploadPurpose('report.pdf', 'application/pdf', 'text')).toBe('text_recognition')
    expect(resolveUploadPurpose('slides.pptx', '')).toBe('rich_layout_recognition')
    expect(resolveUploadPurpose('doc.doc', '')).toBe('rich_layout_recognition')
  })

  it('纯文本 / 表格 / 电子书 → user_data', () => {
    for (const name of ['a.txt', 'a.md', 'a.csv', 'a.json', 'a.xlsx', 'a.xls', 'a.epub', 'a.mobi']) {
      expect(resolveUploadPurpose(name, '')).toBe('user_data')
    }
  })

  it('WPS 私有格式现在允许选择/上传（.wps / .et / .dps）', () => {
    expect(isSupportedAttachment('contract.wps', '')).toBe(true)
    expect(isSupportedAttachment('sheet.et', '')).toBe(true)
    expect(isSupportedAttachment('slides.dps', '')).toBe(true)
    expect(SUPPORTED_ATTACHMENT_ACCEPT.split(',')).toEqual(
      expect.arrayContaining(['.wps', '.et', '.dps'])
    )
    expect(WPS_EXTS).toEqual(['wps', 'et', 'dps'])
  })

  it('其它不支持格式仍拒绝（.exe / .xyz）', () => {
    expect(isSupportedAttachment('app.exe', 'application/octet-stream')).toBe(false)
    expect(isSupportedAttachment('data.xyz', '')).toBe(false)
    expect(isSupportedAttachment('report.pdf', 'application/pdf')).toBe(true)
    expect(isSupportedAttachment('scan.png', 'image/png')).toBe(true)
  })
})

describe('prepareUploadFile（WPS 本地解析 → txt / 改名兜底）', () => {
  it('.wps（OOXML zip）→ 提取文本后按 .txt + user_data 上传', async () => {
    const zip = zipSync({
      'word/document.xml': strToU8('<w:document><w:p><w:r><w:t>WPS 正文内容</w:t></w:r></w:p></w:document>'),
    })
    const file = new File([zip as unknown as BlobPart], '方案.wps')
    const prepared = await prepareUploadFile({ apiKey: 'sk-test', apiOrigin: 'https://api.deepseek.com', file })
    expect(prepared.filename).toBe('方案.txt')
    expect(prepared.purpose).toBe('user_data')
    expect(await prepared.blob.text()).toContain('WPS 正文内容')
  })

  it('.wps（OLE2 但解析失败）→ 兜底改名为 .doc（rich_layout_recognition）', async () => {
    const oleMagicOnly = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0, 0, 0])
    const file = new File([oleMagicOnly], '旧版.wps')
    const prepared = await prepareUploadFile({ apiKey: 'sk-test', apiOrigin: 'https://api.deepseek.com', file })
    expect(prepared.filename).toBe('旧版.doc')
    expect(prepared.purpose).toBe('rich_layout_recognition')
  })
})

describe('uploadAttachment（Files API）', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('multipart 里 purpose 必须在 file 之前，并带 x-api-key + anthropic-beta', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ id: 'file-api-123' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    )
    vi.stubGlobal('fetch', fetchMock)

    const file = new File(['hello'], 'report.pdf', { type: 'application/pdf' })
    const result = await uploadAttachment({
      apiKey: 'sk-test',
      apiOrigin: 'https://api.deepseek.com/',
      file,
      purpose: 'rich_layout_recognition',
    })

    expect(result.id).toBe('file-api-123')
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('https://api.deepseek.com/anthropic/v1/files')
    expect(init.method).toBe('POST')
    expect((init.headers as Record<string, string>)['x-api-key']).toBe('sk-test')
    expect((init.headers as Record<string, string>)['anthropic-beta']).toBe(DEEPSEEK_FILES_BETA)

    const form = init.body as FormData
    expect([...form.keys()]).toEqual(['purpose', 'file'])
    expect(form.get('purpose')).toBe('rich_layout_recognition')
  })

  it('图片不传 purpose（form 里只有 file）', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ id: 'file-api-img' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    )
    vi.stubGlobal('fetch', fetchMock)

    const file = new File(['png'], 'scan.png', { type: 'image/png' })
    await uploadAttachment({ apiKey: 'sk-test', apiOrigin: 'https://api.deepseek.com', file, purpose: null })

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect([...(init.body as FormData).keys()]).toEqual(['file'])
  })

  it('Anthropic 路径 404 时回退到 /files（Bearer 鉴权）', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response('not found', { status: 404 }))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ id: 'file-api-fallback' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      )
    vi.stubGlobal('fetch', fetchMock)

    const file = new File(['hello'], 'a.txt', { type: 'text/plain' })
    const result = await uploadAttachment({
      apiKey: 'sk-test',
      apiOrigin: 'https://api.deepseek.com',
      file,
      purpose: 'user_data',
    })

    expect(result.id).toBe('file-api-fallback')
    expect(fetchMock.mock.calls).toHaveLength(2)
    const [secondUrl, secondInit] = fetchMock.mock.calls[1] as [string, RequestInit]
    expect(secondUrl).toBe('https://api.deepseek.com/files')
    expect((secondInit.headers as Record<string, string>).Authorization).toBe('Bearer sk-test')
  })

  it('错误码映射（文档「限制与错误」）', () => {
    expect(uploadErrorCodeForStatus(400)).toBe('uploadError400')
    expect(uploadErrorCodeForStatus(408)).toBe('uploadError408')
    expect(uploadErrorCodeForStatus(413)).toBe('uploadError413')
    expect(uploadErrorCodeForStatus(429)).toBe('uploadError429')
    expect(uploadErrorCodeForStatus(500)).toBe('uploadError500')
    expect(uploadErrorCodeForStatus(503)).toBe('uploadError503')
    expect(uploadErrorCodeForStatus(504)).toBe('uploadError504')
    expect(uploadErrorCodeForStatus(418)).toBe('uploadFailed')
  })
})

describe('附件 → API 请求', () => {
  it('user 消息 content 变成 [document, image, text] 块', () => {
    const message = userWithAttachments([
      uploadedAttachment({}),
      uploadedAttachment({
        id: 'a2',
        name: 'scan.png',
        mimeType: 'image/png',
        kind: 'image',
        purpose: null,
        fileId: 'file-api-2',
      }),
    ])
    expect(buildUserContent(message)).toEqual([
      { type: 'document', source: { type: 'file', file_id: 'file-api-1' } },
      { type: 'image', source: { type: 'file', file_id: 'file-api-2' } },
      { type: 'text', text: '总结这份文档' },
    ])
  })

  it('未上传成功（无 fileId）的附件被忽略，退回纯文本', () => {
    const message = userWithAttachments([uploadedAttachment({ status: 'error', fileId: undefined })])
    expect(buildUserContent(message)).toBe('总结这份文档')
    expect(hasFileAttachments([message])).toBe(false)
  })

  it('带 file 块时请求头带 anthropic-beta；历史里保留 file 块', () => {
    const first = userWithAttachments([uploadedAttachment({})])
    const assistant: ChatMessage = {
      id: 'm2',
      role: 'assistant',
      createdAt: 0,
      blocks: [{ type: 'text', text: '好的', citations: [] }],
    }
    const second: ChatMessage = {
      id: 'u2',
      role: 'user',
      createdAt: 0,
      blocks: [{ type: 'text', text: '继续', citations: [] }],
    }

    const request = buildMessagesRequest({
      settings: { ...DEFAULT_SETTINGS, apiKey: 'sk-test' },
      messages: [first, assistant, second],
      isFirstTurn: false,
    })
    expect(request.headers['anthropic-beta']).toBe(DEEPSEEK_FILES_BETA)

    const apiMessages = toApiMessages([first, assistant, second], { ...DEFAULT_SETTINGS, sendReminder: false })
    const userMessages = apiMessages.filter((m) => m.role === 'user')
    expect(userMessages).toHaveLength(2)
    expect(Array.isArray(userMessages[0].content)).toBe(true)
    expect(userMessages[1].content).toBe('继续')
    expect(hasFileAttachments([second])).toBe(false)
  })
})
