import type { ProviderModelInfo } from '@shared/types'
import { describe, expect, it } from 'vitest'
import { isModelInfoIncomplete, mergeDetectedIntoModel } from './model-capabilities'

function model(overrides: Partial<ProviderModelInfo> = {}): ProviderModelInfo {
  return { modelId: 'glm-5.3-flash', ...overrides } as ProviderModelInfo
}

describe('mergeDetectedIntoModel（T24：自动补齐能力，只补不覆盖）', () => {
  it('无能力 / 无上下文 → 补上识别到的能力与上下文', () => {
    const merged = mergeDetectedIntoModel(model(), {
      capabilities: ['reasoning', 'tool_use'],
      contextWindow: 1_048_576,
      maxOutput: 65_536,
      source: 'heuristic',
    })

    expect(merged.capabilities).toEqual(['reasoning', 'tool_use'])
    expect(merged.contextWindow).toBe(1_048_576)
    expect(merged.maxOutput).toBe(65_536)
  })

  it('已有能力 / 上下文 → 能力取并集，已有的上下文/最大输出不被覆盖', () => {
    const merged = mergeDetectedIntoModel(
      model({ capabilities: ['vision'], contextWindow: 128_000, maxOutput: 4096 }),
      { capabilities: ['reasoning', 'vision'], contextWindow: 999_999, maxOutput: 88_888, source: 'models.dev' }
    )

    expect(merged.capabilities).toEqual(['vision', 'reasoning'])
    expect(merged.contextWindow).toBe(128_000)
    expect(merged.maxOutput).toBe(4096)
  })

  it('embedding / rerank 模型不做能力补齐', () => {
    const embedding = model({ modelId: 'text-embedding-3-large', type: 'embedding' })
    const merged = mergeDetectedIntoModel(embedding, {
      capabilities: ['vision'],
      contextWindow: 8192,
      source: 'heuristic',
    })
    expect(merged).toEqual(embedding)
  })
})

describe('isModelInfoIncomplete', () => {
  it('能力为空或缺少上下文 → true；齐全 → false；embedding 不算缺失', () => {
    expect(isModelInfoIncomplete(model())).toBe(true)
    expect(isModelInfoIncomplete(model({ capabilities: [] }))).toBe(true)
    expect(isModelInfoIncomplete(model({ capabilities: ['vision'], contextWindow: 1000, maxOutput: 100 }))).toBe(false)
    expect(isModelInfoIncomplete(model({ type: 'embedding' }))).toBe(false)
  })
})
