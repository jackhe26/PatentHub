import { describe, expect, it } from 'vitest'
import { parseModelsDevMeta } from './index'

describe('parseModelsDevMeta（T24：models.dev → 能力 / 上下文 / 最大输出）', () => {
  it('解析 reasoning / tool_call / modalities.input(image) / limit', () => {
    const meta = parseModelsDevMeta({
      openai: {
        models: {
          'gpt-4o': {
            reasoning: false,
            tool_call: true,
            modalities: { input: ['text', 'image'] },
            limit: { context: 128000, output: 16384 },
          },
          o3: {
            reasoning: true,
            tool_call: true,
            modalities: { input: ['text', 'image'] },
            limit: { context: 200000, output: 100000 },
          },
        },
      },
      'text-only': {
        models: {
          foo: { reasoning: false, tool_call: false, modalities: { input: ['text'] } },
        },
      },
    })

    expect(meta['gpt-4o']).toEqual({
      contextWindow: 128000,
      maxOutput: 16384,
      capabilities: ['tool_use', 'vision'],
    })
    expect(meta['o3']).toEqual({
      contextWindow: 200000,
      maxOutput: 100000,
      capabilities: ['reasoning', 'tool_use', 'vision'],
    })
    // 既没有能力也没有 limit 的模型不进入结果
    expect(meta.foo).toBeUndefined()
  })

  it('同一个 modelId 出现在多个 provider 下 → 合并能力与字段', () => {
    const meta = parseModelsDevMeta({
      a: { models: { dup: { tool_call: true, limit: { context: 1000 } } } },
      b: { models: { dup: { reasoning: true, modalities: { input: ['image'] }, limit: { output: 100 } } } },
    })

    expect(meta.dup.contextWindow).toBe(1000)
    expect(meta.dup.maxOutput).toBe(100)
    expect(meta.dup.capabilities?.sort()).toEqual(['reasoning', 'tool_use', 'vision'])
  })
})
