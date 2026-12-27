import { afterEach, describe, expect, it, vi } from 'vitest'

// 主进程模块顶层 import 了 electron 的 ipcMain，这里在测试环境下打桩
vi.mock('electron', () => ({ ipcMain: { handle: vi.fn() } }))

import { searchTencentYuanbao } from './tencent-yuanbao-search'

const hitResponse = {
  Response: {
    RequestId: 'req-1',
    Query: 'AI',
    Version: 'general',
    Msg: 'hit',
    Pages: [
      JSON.stringify({
        title: 'T1',
        url: 'https://a.com',
        passage: 'P1',
        content: 'C1',
        site: 'A站',
        date: '2026-01-01',
        score: 0.9,
        authority_level: 4,
      }),
    ],
  },
}

describe('searchTencentYuanbao (元宝搜索 wsa SearchPro)', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('使用 TC3 签名请求，并正确解析 Pages（JSON 字符串数组）', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify(hitResponse), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)

    const res = await searchTencentYuanbao({ secretId: 'AKIDxxx', secretKey: 'secret', query: 'AI', cnt: 10 })

    expect(res.success).toBe(true)
    expect(res.items).toHaveLength(1)
    expect(res.items?.[0]).toMatchObject({
      title: 'T1',
      url: 'https://a.com',
      snippet: 'P1',
      rawContent: 'C1',
      siteName: 'A站',
      publishedAt: '2026-01-01',
      score: 0.9,
      authority: 4,
    })

    const [, init] = fetchMock.mock.calls[0] as unknown as [string, any]
    expect(init.method).toBe('POST')
    expect(init.headers['X-TC-Action']).toBe('SearchPro')
    expect(init.headers['X-TC-Version']).toBe('2025-05-08')
    expect(String(init.headers.Authorization)).toMatch(
      /^TC3-HMAC-SHA256 Credential=AKIDxxx\/\d{4}-\d{2}-\d{2}\/wsa\/tc3_request, SignedHeaders=content-type;host, Signature=[0-9a-f]{64}$/
    )
    expect(JSON.parse(init.body)).toMatchObject({ Query: 'AI', Cnt: 10 })
  })

  it('black query 视为成功但无结果', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ Response: { Msg: 'black query', Pages: [], RequestId: 'r1' } })))
    )

    const res = await searchTencentYuanbao({ secretId: 'a', secretKey: 'b', query: 'x' })

    expect(res).toEqual({ success: true, items: [], requestId: 'r1' })
  })

  it('透传腾讯云错误（例如未开通 ResourceNotFound）', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              Response: { Error: { Code: 'ResourceNotFound', Message: 'resource not activated' }, RequestId: 'r2' },
            })
          )
      )
    )

    const res = await searchTencentYuanbao({ secretId: 'a', secretKey: 'b', query: 'x' })

    expect(res.success).toBe(false)
    expect(res.error).toContain('ResourceNotFound')
    expect(res.requestId).toBe('r2')
  })

  it('缺少 Secret 时直接失败（不发请求）', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)

    const res = await searchTencentYuanbao({ secretId: '', secretKey: '', query: 'x' })

    expect(res.success).toBe(false)
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
