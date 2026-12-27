import { describe, expect, it } from 'vitest'
import { isChatboxAPI } from './chatboxai_pool'

describe('isChatboxAPI', () => {
  it('Chatbox API origin 与免费网页抓取代理都算 Chatbox 域名（会附加 CHATBOX-* 平台头）', () => {
    expect(isChatboxAPI('https://api.chatboxai.app/api/links/parse')).toBe(true)
    expect(isChatboxAPI('https://cors-proxy.chatboxai.app/api/fetch-webpage')).toBe(true)
    expect(isChatboxAPI(new URL('https://cors-proxy.chatboxai.app/api/fetch-webpage'))).toBe(true)
  })

  it('其它站点不算 Chatbox 域名', () => {
    expect(isChatboxAPI('https://api.moonshot.cn/v1/tools/fetch')).toBe(false)
    expect(isChatboxAPI('https://www.science-photo.de/bilder/1')).toBe(false)
  })
})
