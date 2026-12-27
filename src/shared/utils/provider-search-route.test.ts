import { describe, expect, it } from 'vitest'
import { getServerSearchEngineFields, getServerSearchRoute } from './provider-search-route'

describe('getServerSearchRoute（T22：哪个模型会走服务端联网搜索）', () => {
  it('deepseek + deepseek-flash* → DeepSeek 服务端联网', () => {
    const route = getServerSearchRoute('deepseek', 'deepseek-flash')
    expect(route?.id).toBe('deepseek')
    expect(getServerSearchEngineFields(route!)).toEqual({ engineId: 'deepseek-server', engineName: 'DeepSeek 服务端联网' })
    expect(getServerSearchRoute('deepseek', 'deepseek-flash-20260101')?.id).toBe('deepseek')
  })

  it('deepseek + deepseek-chat / reasoner → null（走客户端搜索引擎）', () => {
    expect(getServerSearchRoute('deepseek', 'deepseek-chat')).toBeNull()
    expect(getServerSearchRoute('deepseek', 'deepseek-reasoner')).toBeNull()
  })

  it('moonshot + kimi-k3.1-pro / highspeed / k3 → Kimi 服务端联网', () => {
    expect(getServerSearchRoute('moonshot', 'kimi-k3.1-pro')?.id).toBe('kimi')
    expect(getServerSearchRoute('moonshot', 'kimi-k3.1-pro-highspeed')?.id).toBe('kimi')
    expect(getServerSearchRoute('moonshot', 'kimi-k3')?.id).toBe('kimi')
    expect(getServerSearchEngineFields(getServerSearchRoute('moonshot', 'kimi-k3')!)).toEqual({
      engineId: 'kimi-server',
      engineName: 'Kimi 服务端联网',
    })
  })

  it('moonshot + kimi-k3.2-flash / k2.6 → null（不在 Responses 白名单，走客户端搜索引擎）', () => {
    expect(getServerSearchRoute('moonshot', 'kimi-k3.2-flash')).toBeNull()
    expect(getServerSearchRoute('moonshot', 'kimi-k2.6')).toBeNull()
  })

  it('其它提供商模型 → null', () => {
    expect(getServerSearchRoute('openai', 'gpt-4o')).toBeNull()
    expect(getServerSearchRoute('claude', 'claude-sonnet-4-5')).toBeNull()
    expect(getServerSearchRoute(undefined, undefined)).toBeNull()
    expect(getServerSearchRoute('moonshot', '')).toBeNull()
  })
})
