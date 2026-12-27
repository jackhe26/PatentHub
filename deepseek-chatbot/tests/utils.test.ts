import { describe, expect, it } from 'vitest'
import { fileExtLabel, formatFileSize, truncateForTitle } from '../src/utils'

describe('utils', () => {
  it('fileExtLabel：扩展名徽标（最多 4 位大写）', () => {
    expect(fileExtLabel('01本申请+CN115482829A.PDF')).toBe('PDF')
    expect(fileExtLabel('report.docx')).toBe('DOCX')
    expect(fileExtLabel('slides.pptx')).toBe('PPTX')
    expect(fileExtLabel('screenshot.png')).toBe('PNG')
    expect(fileExtLabel('no-extension')).toBe('FILE')
    expect(fileExtLabel('archive.tar.gz')).toBe('GZ')
  })

  it('formatFileSize / truncateForTitle 基础行为', () => {
    expect(formatFileSize(0)).toBe('0 B')
    expect(formatFileSize(1024)).toBe('1.0 KB')
    expect(formatFileSize(2 * 1024 * 1024)).toBe('2.0 MB')
    expect(truncateForTitle('  泰勒·斯威夫特巡演照  ')).toBe('泰勒·斯威夫特巡演照')
  })
})
