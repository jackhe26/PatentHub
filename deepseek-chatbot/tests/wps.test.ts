import { describe, expect, it } from 'vitest'
import { strToU8, zipSync } from 'fflate'
import * as XLSX from 'xlsx'
import {
  extractDocxTextFromXml,
  extractPptTextFromSlideXml,
  extractWpsText,
  sniffOfficeMagic,
} from '../src/parsers/wps'

function makeZipFile(files: Record<string, string>, name: string, type = 'application/octet-stream'): File {
  const zip = zipSync(Object.fromEntries(Object.entries(files).map(([path, content]) => [path, strToU8(content)])))
  return new File([zip as unknown as BlobPart], name, { type })
}

describe('sniffOfficeMagic', () => {
  it('识别 zip / ole2 / 其它', async () => {
    const zip = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0, 0, 0, 0])
    const ole = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])
    const other = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8])
    expect(await sniffOfficeMagic(new File([zip], 'a.zip'))).toBe('zip')
    expect(await sniffOfficeMagic(new File([ole], 'a.doc'))).toBe('ole2')
    expect(await sniffOfficeMagic(new File([other], 'a.bin'))).toBe('other')
  })
})

describe('XML 文本提取', () => {
  it('word/document.xml → 段落（<w:t>，</w:p> 换行；实体解码）', () => {
    const xml =
      '<w:document><w:body>' +
      '<w:p><w:r><w:t>专利</w:t></w:r><w:r><w:t>申请 &amp; 审查</w:t></w:r></w:p>' +
      '<w:p><w:r><w:t>第二段</w:t></w:r></w:p>' +
      '</w:body></w:document>'
    expect(extractDocxTextFromXml(xml)).toBe('专利申请 & 审查\n第二段')
  })

  it('slide xml → 按页文本', () => {
    expect(extractPptTextFromSlideXml(['<p:sld><a:t>第一页</a:t></p:sld>', '<p:sld><a:t>第二页</a:t></p:sld>'])).toBe(
      '[Slide 1]\n第一页\n\n[Slide 2]\n第二页'
    )
  })
})

describe('extractWpsText', () => {
  it('.wps（OOXML zip）→ 读取 word/document.xml', async () => {
    const file = makeZipFile(
      { 'word/document.xml': '<w:document><w:p><w:r><w:t>这是新版 WPS 文档</w:t></w:r></w:p></w:document>' },
      '报告.wps'
    )
    expect(await extractWpsText(file)).toBe('这是新版 WPS 文档')
  })

  it('.dps（OOXML zip）→ 读取 ppt/slides/slide*.xml（按页码排序）', async () => {
    const file = makeZipFile(
      {
        'ppt/slides/slide2.xml': '<p:sld><a:t>第二页</a:t></p:sld>',
        'ppt/slides/slide1.xml': '<p:sld><a:t>第一页</a:t></p:sld>',
      },
      '演示.dps'
    )
    expect(await extractWpsText(file)).toBe('[Slide 1]\n第一页\n\n[Slide 2]\n第二页')
  })

  it('.et（xlsx 工作簿）→ xlsx 按 sheet 转 CSV', async () => {
    const workbook = XLSX.utils.book_new()
    const sheet = XLSX.utils.aoa_to_sheet([
      ['名称', '数量'],
      ['专利A', 3],
    ])
    XLSX.utils.book_append_sheet(workbook, sheet, '明细')
    const data = XLSX.write(workbook, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer
    const file = new File([data], '表格.et')
    const text = await extractWpsText(file)
    expect(text).toContain('[Sheet: 明细]')
    expect(text).toContain('专利A,3')
  })

  it('不支持的扩展名返回空串', async () => {
    expect(await extractWpsText(new File(['hello'], 'a.txt'))).toBe('')
  })
})
