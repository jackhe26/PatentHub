import { describe, expect, it } from 'vitest'
import {
  buildDeepSeekImageSearchBody,
  DeepSeekImageSearchError,
  mapDeepSeekImageResults,
  stripDataUrlPrefix,
} from './deepseek-image'

describe('T25 DeepSeek 图片搜索（Search API）请求体', () => {
  it('text_to_image：query 必填，count 收敛到 1~50', () => {
    expect(buildDeepSeekImageSearchBody({ apiKey: 'k', mode: 'text_to_image', query: '长城 图片' })).toEqual({
      type: 'text_to_image',
      query: '长城 图片',
      count: 10,
      need_content: false,
    })
    expect(buildDeepSeekImageSearchBody({ apiKey: 'k', mode: 'text_to_image', query: ' q ', count: 999 }).count).toBe(50)
    expect(buildDeepSeekImageSearchBody({ apiKey: 'k', mode: 'text_to_image', query: 'q', count: 0 }).count).toBe(1)
    expect(() => buildDeepSeekImageSearchBody({ apiKey: 'k', mode: 'text_to_image', query: '   ' })).toThrow(
      DeepSeekImageSearchError
    )
  })

  it('image_to_image：url / base64 必须且只能传一个；base64 去掉 data: 前缀', () => {
    const byUrl = buildDeepSeekImageSearchBody({
      apiKey: 'k',
      mode: 'image_to_image',
      imageUrl: 'https://example.com/a.png',
      query: '同款',
    })
    expect(byUrl).toEqual({
      type: 'image_to_image',
      image: { url: 'https://example.com/a.png' },
      query: '同款',
      count: 10,
      need_content: false,
    })

    const byBase64 = buildDeepSeekImageSearchBody({
      apiKey: 'k',
      mode: 'image_to_image',
      imageBase64: 'data:image/png;base64,QUJD',
    })
    expect(byBase64.image).toEqual({ base64: 'QUJD' })

    expect(() =>
      buildDeepSeekImageSearchBody({ apiKey: 'k', mode: 'image_to_image' })
    ).toThrow(DeepSeekImageSearchError)
    expect(() =>
      buildDeepSeekImageSearchBody({
        apiKey: 'k',
        mode: 'image_to_image',
        imageUrl: 'https://example.com/a.png',
        imageBase64: 'QUJD',
      })
    ).toThrow(DeepSeekImageSearchError)
  })

  it('image_to_image：region 相对坐标校验（0~1、x_max>x_min、y_max>y_min）', () => {
    const body = buildDeepSeekImageSearchBody({
      apiKey: 'k',
      mode: 'image_to_image',
      imageBase64: 'QUJD',
      region: { x_min: 0.1, y_min: 0.2, x_max: 0.85, y_max: 0.9 },
    })
    expect((body.image as any).region).toEqual({ x_min: 0.1, y_min: 0.2, x_max: 0.85, y_max: 0.9 })

    expect(() =>
      buildDeepSeekImageSearchBody({
        apiKey: 'k',
        mode: 'image_to_image',
        imageBase64: 'QUJD',
        region: { x_min: 0.5, x_max: 0.4 },
      })
    ).toThrow(/x_max > x_min/)
    expect(() =>
      buildDeepSeekImageSearchBody({
        apiKey: 'k',
        mode: 'image_to_image',
        imageBase64: 'QUJD',
        region: { y_min: 0.2, y_max: 0.2 },
      })
    ).toThrow(/y_max > y_min/)
    expect(() =>
      buildDeepSeekImageSearchBody({
        apiKey: 'k',
        mode: 'image_to_image',
        imageBase64: 'QUJD',
        region: { x_min: -0.1 },
      })
    ).toThrow(/0~1/)
  })

  it('stripDataUrlPrefix：data URL → 纯 Base64；普通 Base64 原样（去空白）', () => {
    expect(stripDataUrlPrefix('data:image/jpeg;base64,QUJD')).toBe('QUJD')
    expect(stripDataUrlPrefix(' QUJD \n')).toBe('QUJD')
    expect(stripDataUrlPrefix('')).toBe('')
  })
})

describe('T25 DeepSeek 图片结果映射', () => {
  it('image 对象 → ImageSearchResultItem（thumbnail/url/originurl/alt/summary/score）', () => {
    const images = mapDeepSeekImageResults([
      {
        image: {
          originurl: 'https://img.example.com/a.png',
          image_alt: '长城海报',
          url: 'https://example.com/image/tok',
          thumbnail_url: 'https://example.com/image/thumb',
        },
        rerank_score: 2.1,
        title: '长城海报',
        url: 'https://example.com/page',
        snippet: '短摘要',
        summary: '长摘要内容',
        site_name: 'Example',
        site_icon: 'https://example.com/favicon.ico',
        date: '2026-06-01T08:00:00+08:00',
      },
    ])

    expect(images).toEqual([
      {
        title: '长城海报',
        pageUrl: 'https://example.com/page',
        imageUrl: 'https://example.com/image/tok',
        thumbnailUrl: 'https://example.com/image/thumb',
        originUrl: 'https://img.example.com/a.png',
        alt: '长城海报',
        summary: '长摘要内容',
        siteName: 'Example',
        siteIcon: 'https://example.com/favicon.ico',
        date: '2026-06-01T08:00:00+08:00',
        score: 2.1,
      },
    ])
  })

  it('缺失字段 / null 链接 / 非数组 → 安全降级', () => {
    expect(mapDeepSeekImageResults(null)).toEqual([])
    expect(
      mapDeepSeekImageResults([{ title: 'T', url: 'https://x', image: { url: null, thumbnail_url: null } }])[0]
    ).toMatchObject({
      title: 'T',
      pageUrl: 'https://x',
      imageUrl: null,
      thumbnailUrl: null,
      alt: '',
      summary: '',
      score: undefined,
    })
  })
})
