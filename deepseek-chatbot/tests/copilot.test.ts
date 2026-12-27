import { describe, expect, it } from 'vitest'
import { buildCandidates, matchCopilots } from '../src/components/slash-copilot/match'
import { patentCopilots } from '../src/copilots/patent-copilots'
import { resolveCopilotForRequest } from '../src/copilots/resolve'
import type { CopilotDetail } from '../src/copilots/types'
import type { Conversation } from '../src/types'

function conversation(overrides: Partial<Conversation> = {}): Conversation {
  return {
    id: 'c1',
    title: null,
    hasTitle: false,
    messages: [],
    createdAt: 0,
    updatedAt: 0,
    ...overrides,
  }
}

const copilots: CopilotDetail[] = [
  { id: 'patent-copilot:02-popular', name: '科普大白', prompt: '把专业内容讲给大众听' },
  { id: 'patent-copilot:03-elements', name: '提炼检索要素', prompt: '提炼检索要素的提示词' },
]

describe('内置审查搭档数据', () => {
  it('内置 10 个搭档，序号与主项目一致（/2 → 科普大白）', () => {
    expect(patentCopilots).toHaveLength(10)
    const candidates = buildCandidates(patentCopilots)
    expect(matchCopilots(candidates, '2')[0]?.copilot.name).toBe('科普大白')
    // 拼音首字母也能命中
    expect(matchCopilots(candidates, 'kpdb')[0]?.copilot.name).toBe('科普大白')
    expect(matchCopilots(candidates, '科普')[0]?.copilot.name).toBe('科普大白')
  })
})

describe('resolveCopilotForRequest', () => {
  it('无搭档：不注入 system，无会话补丁', () => {
    const resolution = resolveCopilotForRequest(conversation(), copilots)
    expect(resolution.copilot).toBeUndefined()
    expect(resolution.system).toBeUndefined()
    expect(resolution.patch).toEqual({})
  })

  it('默认一条一用：注入 system 并在发送后清掉 copilotId', () => {
    const resolution = resolveCopilotForRequest(conversation({ copilotId: 'patent-copilot:02-popular' }), copilots)
    expect(resolution.copilot?.name).toBe('科普大白')
    expect(resolution.system).toBe('把专业内容讲给大众听')
    expect(resolution.patch).toEqual({ copilotId: undefined })
  })

  it('保持到会话结束（copilotPinned）：注入 system 但不清 copilotId', () => {
    const resolution = resolveCopilotForRequest(
      conversation({ copilotId: 'patent-copilot:03-elements', copilotPinned: true }),
      copilots
    )
    expect(resolution.system).toBe('提炼检索要素的提示词')
    expect(resolution.patch).toEqual({})
  })

  it('搭档 id 已失效（自定义搭档被删）：不注入，并清掉悬空 id', () => {
    const resolution = resolveCopilotForRequest(conversation({ copilotId: 'custom:deleted' }), copilots)
    expect(resolution.copilot).toBeUndefined()
    expect(resolution.system).toBeUndefined()
    expect(resolution.patch).toEqual({ copilotId: undefined })
  })

  it('会话为 null（新对话草稿）：不注入', () => {
    expect(resolveCopilotForRequest(null, copilots)).toEqual({ patch: {} })
  })
})
