import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  getKimiFileContent,
  isKimiFileExtractSupported,
  normalizeKimiExtractedText,
  uploadKimiFile,
} from './kimi-files'

describe('Kimi Files API（file-extract）', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('isKimiFileExtractSupported：常见文档格式支持，图片/WPS 不支持', () => {
    expect(isKimiFileExtractSupported('a.pdf', 'application/pdf')).toBe(true)
    expect(isKimiFileExtractSupported('a.docx', '')).toBe(true)
    expect(isKimiFileExtractSupported('a.pptx', '')).toBe(true)
    expect(isKimiFileExtractSupported('a.xlsx', '')).toBe(true)
    expect(isKimiFileExtractSupported('scan.png', 'image/png')).toBe(false)
    expect(isKimiFileExtractSupported('contract.wps', '')).toBe(false)
  })

  it('normalizeKimiExtractedText：兼容 JSON {content} / 纯文本，并清理 {=html}<!-- --> 标记', () => {
    expect(normalizeKimiExtractedText('{"content":"# Title"}')).toBe('# Title')
    expect(normalizeKimiExtractedText('# Title\n正文')).toBe('# Title\n正文')
    expect(normalizeKimiExtractedText('A{=html}<!-- -->B')).toBe('AB')
  })

  it('uploadKimiFile：purpose=file-extract 在 file 之前，带 Bearer 头', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ id: 'file-abc' }), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)

    const res = await uploadKimiFile({
      apiKey: 'sk-kimi',
      file: new Blob(['%PDF'], { type: 'application/pdf' }),
      filename: 'report.pdf',
    })

    expect(res.id).toBe('file-abc')
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, any]
    expect(url).toBe('https://api.moonshot.cn/v1/files')
    expect(init.headers.Authorization).toBe('Bearer sk-kimi')
    const form = init.body as any
    expect(Array.from<string>(form.keys())[0]).toBe('purpose')
    expect(form.get('purpose')).toBe('file-extract')
    expect(Array.from<string>(form.keys())).toContain('file')
  })

  it('getKimiFileContent：text/plain 与 JSON {content} 都能解析', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('# Markdown\n内容', { status: 200 }))
    )
    expect(await getKimiFileContent({ apiKey: 'k', fileId: 'f1' })).toBe('# Markdown\n内容')

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ content: 'JSON 里的内容' }), { status: 200 }))
    )
    expect(await getKimiFileContent({ apiKey: 'k', fileId: 'f1' })).toBe('JSON 里的内容')
  })

  it('getKimiFileContent：非 2xx 抛错并带服务端信息', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ error: { message: 'file not found' } }), { status: 404 }))
    )
    await expect(getKimiFileContent({ apiKey: 'k', fileId: 'bad' })).rejects.toThrow(/file not found/)
  })
})
