import { describe, expect, it, vi } from 'vitest'

// agents.ts 顶层引入了 @/platform（其中 desktop_platform 依赖浏览器 navigator），测试环境打桩
vi.mock('@/platform', () => ({ default: {} }))

import {
  getAgentApiKey,
  getDefaultSearchAgentId,
  getUsableSearchAgents,
  isSearchAgentId,
  sortBySearchAgentOrder,
} from './agents'

describe('search agents（deepseek / kimi / yuanbao 等）', () => {
  it('优先级：deepseek → kimi → yuanbao → bing', () => {
    const ws = {
      provider: 'bing',
      agents: {
        bing: { enabled: true },
        deepseek: { enabled: true, apiKey: 'dk' },
        kimi: { enabled: true, apiKey: 'mk' },
        yuanbao: { enabled: true, apiKey: 'sk', options: { secretId: 'AKID' } },
      },
    }

    expect(getUsableSearchAgents(ws).map((agent) => agent.id)).toEqual(['deepseek', 'kimi', 'yuanbao', 'bing'])
    expect(getDefaultSearchAgentId(ws)).toBe('deepseek')
  })

  it('缺 Key 的 kimi / 缺 SecretId 的 yuanbao 不可用，自动落到 bing', () => {
    const ws = {
      provider: 'bing',
      agents: {
        bing: { enabled: true },
        kimi: { enabled: true, apiKey: '' },
        yuanbao: { enabled: true, apiKey: 'secretKey' },
      },
    }

    expect(getUsableSearchAgents(ws).map((agent) => agent.id)).toEqual(['bing'])
    expect(getDefaultSearchAgentId(ws)).toBe('bing')
  })

  it('显式默认引擎（defaultAgentId）优先于优先级', () => {
    const ws = {
      provider: 'bing',
      defaultAgentId: 'bing',
      agents: {
        bing: { enabled: true },
        deepseek: { enabled: true, apiKey: 'dk' },
      },
    }

    expect(getDefaultSearchAgentId(ws)).toBe('bing')
  })

  it('显式默认引擎失效时回退到优先级第一个可用', () => {
    const ws = {
      provider: 'bing',
      defaultAgentId: 'kimi',
      agents: {
        bing: { enabled: true },
        kimi: { enabled: false, apiKey: 'mk' },
        deepseek: { enabled: true, apiKey: 'dk' },
      },
    }

    expect(getDefaultSearchAgentId(ws)).toBe('deepseek')
  })

  it('未注册的 id 排在最后（为 T3~T8 预留）', () => {
    const sorted = sortBySearchAgentOrder(
      [{ id: 'tavily' }, { id: 'tinyfish' }, { id: 'deepseek' }],
      ['deepseek', 'tavily']
    )

    expect(sorted.map((agent) => agent.id)).toEqual(['deepseek', 'tavily', 'tinyfish'])
  })

  it('isSearchAgentId 只认已注册的 id', () => {
    expect(isSearchAgentId('deepseek')).toBe(true)
    expect(isSearchAgentId('kimi')).toBe(true)
    expect(isSearchAgentId('yuanbao')).toBe(true)
    expect(isSearchAgentId('tinyfish')).toBe(false)
  })

  it('getAgentApiKey：Tavily 兼容旧的顶层 tavilyApiKey', () => {
    expect(getAgentApiKey('tavily', { tavilyApiKey: 'legacy' })).toBe('legacy')
    expect(getAgentApiKey('deepseek', { agents: { deepseek: { apiKey: ' dk ' } } })).toBe('dk')
  })
})
