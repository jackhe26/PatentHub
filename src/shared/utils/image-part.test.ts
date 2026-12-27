import { describe, expect, it } from 'vitest'
import { parseImageDataUrl, resolveContentImagePart } from './image-part'

describe('parseImageDataUrl', () => {
  it('解析 base64 图片 data URL，保留真实 media_type', () => {
    expect(parseImageDataUrl('data:image/jpeg;base64,AAAA')).toEqual({
      dataUrl: 'data:image/jpeg;base64,AAAA',
      mediaType: 'image/jpeg',
      data: 'AAAA',
    })
    expect(parseImageDataUrl('  data:IMAGE/PNG;BASE64,BBBB  ')).toEqual({
      dataUrl: 'data:image/png;base64,BBBB',
      mediaType: 'image/png',
      data: 'BBBB',
    })
  })

  it('非图片 / 非 base64 / 缺数据 → null', () => {
    expect(parseImageDataUrl('data:text/plain;base64,AAAA')).toBeNull()
    expect(parseImageDataUrl('data:image/svg+xml,<svg/>')).toBeNull()
    expect(parseImageDataUrl('data:image/png;base64,')).toBeNull()
    expect(parseImageDataUrl('https://example.com/a.png')).toBeNull()
  })
})

describe('resolveContentImagePart', () => {
  it('storageKey 为 data URL：直接解析，不调用 getImage', async () => {
    let called = 0
    const resolved = await resolveContentImagePart(
      { type: 'image', storageKey: 'data:image/webp;base64,WWWW' },
      async () => {
        called++
        return ''
      }
    )
    expect(resolved).toEqual({
      ok: true,
      image: { dataUrl: 'data:image/webp;base64,WWWW', mediaType: 'image/webp', data: 'WWWW' },
    })
    expect(called).toBe(0)
  })

  it('storageKey 为 blob key：通过 getImage 读取 data URL', async () => {
    const resolved = await resolveContentImagePart({ type: 'image', storageKey: 'picture:input-box:1' }, async () =>
      'data:image/jpeg;base64,AAAA'
    )
    expect(resolved).toEqual({
      ok: true,
      image: { dataUrl: 'data:image/jpeg;base64,AAAA', mediaType: 'image/jpeg', data: 'AAAA' },
    })
  })

  it('getImage 只返回纯 base64 → 按 image/png 包装', async () => {
    const resolved = await resolveContentImagePart({ type: 'image', storageKey: 'k1' }, async () => 'BBBB')
    expect(resolved).toEqual({
      ok: true,
      image: { dataUrl: 'data:image/png;base64,BBBB', mediaType: 'image/png', data: 'BBBB' },
    })
  })

  it('读取失败 / 空结果 → 返回明确 reason（不抛错）', async () => {
    expect(await resolveContentImagePart({ type: 'image', storageKey: 'k1' }, async () => '')).toEqual({
      ok: false,
      reason: 'image-not-found',
    })
    const failed = await resolveContentImagePart({ type: 'image', storageKey: 'k1' }, async () => {
      throw new Error('disk error')
    })
    expect(failed.ok).toBe(false)
    expect(failed.ok ? '' : failed.reason).toContain('get-image-failed')
    expect(await resolveContentImagePart({ type: 'image', storageKey: '' }, async () => 'AAAA')).toEqual({
      ok: false,
      reason: 'empty-storage-key',
    })
    expect(await resolveContentImagePart({ type: 'text' }, async () => 'AAAA')).toEqual({
      ok: false,
      reason: 'not-image',
    })
  })
})
