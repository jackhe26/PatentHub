import { describe, expect, it } from 'vitest'
import {
  getFileAcceptConfig,
  getFileAcceptString,
  getUnsupportedFileType,
  imageExts,
  isSupportedFile,
} from './file-extensions'

describe('file-extensions: 「选择文件」入口支持图片格式', () => {
  it('默认 accept 字符串保持原有行为（不含图片扩展名）', () => {
    const accept = getFileAcceptString().split(',')
    expect(accept).toContain('.pdf')
    expect(accept).toContain('.docx')
    expect(accept).toContain('.numbers')
    for (const ext of imageExts) {
      expect(accept).not.toContain(ext)
    }
  })

  it('includeImages 时 accept 字符串包含图片扩展名，且仍包含文档扩展名', () => {
    const accept = getFileAcceptString({ includeImages: true }).split(',')
    for (const ext of ['.jpg', '.jpeg', '.png', '.webp', '.bmp', '.gif']) {
      expect(accept).toContain(ext)
    }
    expect(accept).toContain('.pdf')
    expect(accept).toContain('.docx')
    expect(accept).toContain('.numbers')
    // 会被 unsupportedPatterns.image 拦下的格式不应放进 accept
    expect(accept).not.toContain('.heic')
    expect(accept).not.toContain('.psd')
  })

  it('includeImages 时 accept 字符串没有重复扩展名', () => {
    const accept = getFileAcceptString({ includeImages: true }).split(',')
    expect(new Set(accept).size).toBe(accept.length)
  })

  it('拖拽 accept 配置的 image/* 与 imageExts 保持一致', () => {
    const config = getFileAcceptConfig()
    expect(config['image/*']).toEqual(imageExts)
  })

  it('拖拽与点击上传支持的扩展名集合一致', () => {
    const config = getFileAcceptConfig()
    const configExts = new Set<string>()
    for (const exts of Object.values(config)) for (const e of exts) configExts.add(e)

    for (const ext of getFileAcceptString({ includeImages: true }).split(',')) {
      expect(configExts.has(ext)).toBe(true)
    }
  })

  it('图片格式仍不被 isSupportedFile 接受（由 insertFiles 的图片分支单独处理）', () => {
    expect(isSupportedFile('screenshot.png')).toBe(false)
    expect(isSupportedFile('报告.docx')).toBe(true)
    expect(getUnsupportedFileType('photo.heic')).toBe('image')
  })
})
