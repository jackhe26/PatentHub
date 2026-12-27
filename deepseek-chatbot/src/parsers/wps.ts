/**
 * WPS 私有格式（.wps / .et / .dps）本地文本提取
 *
 * 借鉴 / 复用主项目 `src/main/file-parser.ts` 的 WPS 解析思路（L363-470）：
 *   - .wps（OLE2 旧版 Word 二进制）→ word-extractor 的 OLE 提取器（与主项目一致；只引 word-ole-extractor + buffer-reader）
 *   - .et（/ .xls）→ xlsx（SheetJS）按 sheet 转 CSV（与主项目一致）
 *   - .dps（WPS 演示，OOXML）与新版 OOXML 形态的 .wps → fflate 解 zip + XML 提取文本
 * 旧版二进制 .dps（OLE2）这里返回空字符串，由上层回退到「改名为 .ppt 上传」。
 */
import { Buffer } from 'buffer'

export type OfficeMagic = 'zip' | 'ole2' | 'other'

export async function sniffOfficeMagic(file: Blob): Promise<OfficeMagic> {
  try {
    const head = new Uint8Array(await file.slice(0, 8).arrayBuffer())
    if (head[0] === 0x50 && head[1] === 0x4b) return 'zip'
    if (head[0] === 0xd0 && head[1] === 0xcf && head[2] === 0x11 && head[3] === 0xe0) return 'ole2'
  } catch {
    // 读取失败按未知处理
  }
  return 'other'
}

function decodeXmlText(raw: string): string {
  return raw
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex: string) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec: string) => String.fromCodePoint(Number(dec)))
    .replace(/&amp;/g, '&')
}

/** 从 word/document.xml 提取段落文本（<w:t>，</w:p> 换行） */
export function extractDocxTextFromXml(xml: string): string {
  const paragraphs: string[] = []
  for (const chunk of xml.split('</w:p>')) {
    const texts: string[] = []
    const pattern = /<w:t[^>]*>([\s\S]*?)<\/w:t>/g
    let match: RegExpExecArray | null
    while ((match = pattern.exec(chunk))) texts.push(decodeXmlText(match[1]))
    if (texts.length > 0) paragraphs.push(texts.join(''))
  }
  return paragraphs.join('\n').trim()
}

/** 从 ppt/slides/slideN.xml 列表提取文本（<a:t>，按页拼） */
export function extractPptTextFromSlideXml(slideXmlList: string[]): string {
  const slides: string[] = []
  slideXmlList.forEach((xml, index) => {
    const texts: string[] = []
    const pattern = /<a:t>([\s\S]*?)<\/a:t>/g
    let match: RegExpExecArray | null
    while ((match = pattern.exec(xml))) texts.push(decodeXmlText(match[1]))
    if (texts.length > 0) slides.push(`[Slide ${index + 1}]\n${texts.join('\n')}`)
  })
  return slides.join('\n\n').trim()
}

async function extractTextFromZipOoxml(bytes: Uint8Array, kind: 'word' | 'ppt'): Promise<string> {
  const { unzipSync } = await import('fflate')
  const files = unzipSync(bytes)
  const decoder = new TextDecoder('utf-8')
  if (kind === 'word') {
    const entry = files['word/document.xml']
    return entry ? extractDocxTextFromXml(decoder.decode(entry)) : ''
  }
  const slideNames = Object.keys(files)
    .filter((name) => /^ppt\/slides\/slide\d+\.xml$/.test(name))
    .sort((a, b) => Number(a.match(/slide(\d+)\.xml$/)?.[1] ?? 0) - Number(b.match(/slide(\d+)\.xml$/)?.[1] ?? 0))
  return extractPptTextFromSlideXml(slideNames.map((name) => decoder.decode(files[name])))
}

async function extractTextFromWorkbook(bytes: Uint8Array): Promise<string> {
  const imported: any = await import('xlsx')
  const XLSX = imported.default ?? imported
  const workbook = XLSX.read(bytes, { type: 'array' })
  const parts: string[] = []
  for (const sheetName of workbook.SheetNames ?? []) {
    const sheet = workbook.Sheets?.[sheetName]
    if (!sheet) continue
    const csv = String(XLSX.utils.sheet_to_csv(sheet) ?? '').trim()
    if (csv) parts.push(`[Sheet: ${sheetName}]\n${csv}`)
  }
  return parts.join('\n\n').trim()
}

async function extractTextFromLegacyWord(bytes: Uint8Array): Promise<string> {
  if (typeof (globalThis as any).Buffer === 'undefined') {
    ;(globalThis as any).Buffer = Buffer
  }
  const extractorModule: any = await import('word-extractor/lib/word-ole-extractor.js')
  const readerModule: any = await import('word-extractor/lib/buffer-reader.js')
  const WordOleExtractor = extractorModule.default ?? extractorModule
  const BufferReader = readerModule.default ?? readerModule
  const buffer = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const document = await new WordOleExtractor().extract(new BufferReader(buffer))
  return String(document?.getBody?.() ?? '').trim()
}

/** 按扩展名 + 文件头选择算法，返回提取到的纯文本（失败/无文本返回 ''） */
export async function extractWpsText(file: File): Promise<string> {
  const ext = file.name.toLowerCase().split('.').pop() || ''
  const bytes = new Uint8Array(await file.arrayBuffer())
  const magic = await sniffOfficeMagic(file)

  if (ext === 'et' || ext === 'xls') {
    return extractTextFromWorkbook(bytes)
  }
  if (ext === 'dps') {
    if (magic === 'ole2') return '' // 旧版二进制 dps → 上层改名 .ppt 上传
    return extractTextFromZipOoxml(bytes, 'ppt')
  }
  if (ext === 'wps') {
    if (magic === 'ole2') return extractTextFromLegacyWord(bytes)
    if (magic === 'zip') return extractTextFromZipOoxml(bytes, 'word')
  }
  return ''
}
