import { describe, expect, it } from 'vitest'
import { inferModelCapabilities } from './model-capability-inference'

describe('inferModelCapabilities（T24：按模型 ID 推断能力）', () => {
  it('glm-5.3-flash → 推理 + 工具使用（无视觉：没有 v 后缀）', () => {
    expect(inferModelCapabilities('glm-5.3-flash').sort()).toEqual(['reasoning', 'tool_use'])
  })

  it('glm-4.5v → 视觉 + 推理 + 工具使用', () => {
    expect(inferModelCapabilities('glm-4.5v').sort()).toEqual(['reasoning', 'tool_use', 'vision'])
  })

  it('gpt-4o → 视觉 + 工具使用（非推理模型）', () => {
    expect(inferModelCapabilities('gpt-4o').sort()).toEqual(['tool_use', 'vision'])
  })

  it('o3-mini → 推理 + 工具使用（mini 无视觉）；o3 → 视觉 + 推理 + 工具使用', () => {
    expect(inferModelCapabilities('o3-mini').sort()).toEqual(['reasoning', 'tool_use'])
    expect(inferModelCapabilities('o3').sort()).toEqual(['reasoning', 'tool_use', 'vision'])
  })

  it('claude-sonnet-4-5 → 视觉 + 推理 + 工具使用', () => {
    expect(inferModelCapabilities('claude-sonnet-4-5').sort()).toEqual(['reasoning', 'tool_use', 'vision'])
  })

  it('kimi 系列：kimi-k3.1-pro 视觉+推理+工具；kimi-k3.2-flash 同（kimi-k3 前缀）', () => {
    expect(inferModelCapabilities('kimi-k3.1-pro').sort()).toEqual(['reasoning', 'tool_use', 'vision'])
    expect(inferModelCapabilities('kimi-k3.2-flash').sort()).toEqual(['reasoning', 'tool_use', 'vision'])
  })

  it('deepseek-chat → 仅工具使用；deepseek-reasoner → 推理 + 工具使用', () => {
    expect(inferModelCapabilities('deepseek-chat')).toEqual(['tool_use'])
    expect(inferModelCapabilities('deepseek-reasoner').sort()).toEqual(['reasoning', 'tool_use'])
  })

  it('qwen2.5-vl-72b-instruct → 视觉 + 工具使用（非推理）', () => {
    expect(inferModelCapabilities('qwen2.5-vl-72b-instruct').sort()).toEqual(['tool_use', 'vision'])
  })

  it('embedding / rerank / 语音 / 图像生成 → 空（不推断对话能力）', () => {
    expect(inferModelCapabilities('text-embedding-3-large')).toEqual([])
    expect(inferModelCapabilities('bge-reranker-v2-m3')).toEqual([])
    expect(inferModelCapabilities('whisper-1')).toEqual([])
    expect(inferModelCapabilities('dall-e-3')).toEqual([])
  })

  it('未知模型 → 空数组；空字符串 → 空数组', () => {
    expect(inferModelCapabilities('some-random-model')).toEqual([])
    expect(inferModelCapabilities('')).toEqual([])
  })
})
