import { describe, expect, it } from 'vitest'
import { canModelConsumeProviderFileId } from './provider-file-capability'

describe('canModelConsumeProviderFileId（T21：providerFileId 只有 deepseek-flash 能用）', () => {
  it('deepseek + deepseek-flash → true', () => {
    expect(canModelConsumeProviderFileId('deepseek', 'deepseek-flash')).toBe(true)
  })

  it('deepseek + deepseek-flash-xxx → true（允许版本后缀）', () => {
    expect(canModelConsumeProviderFileId('deepseek', 'deepseek-flash-20260101')).toBe(true)
  })

  it('deepseek + deepseek-chat / reasoner → false（不会走 Anthropic document 块）', () => {
    expect(canModelConsumeProviderFileId('deepseek', 'deepseek-chat')).toBe(false)
    expect(canModelConsumeProviderFileId('deepseek', 'deepseek-reasoner')).toBe(false)
  })

  it('Kimi (moonshot) 模型 → false（拿不到 file_id，必须走文本解析）', () => {
    expect(canModelConsumeProviderFileId('moonshot', 'kimi-k3.1-pro')).toBe(false)
    expect(canModelConsumeProviderFileId('moonshot', 'kimi-k3')).toBe(false)
    expect(canModelConsumeProviderFileId('moonshot', 'kimi-k3.2-flash')).toBe(false)
  })

  it('空 provider / 空 modelId → false', () => {
    expect(canModelConsumeProviderFileId('', '')).toBe(false)
    expect(canModelConsumeProviderFileId(undefined, undefined)).toBe(false)
    expect(canModelConsumeProviderFileId('deepseek', '')).toBe(false)
  })
})
