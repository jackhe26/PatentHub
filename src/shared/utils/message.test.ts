import { describe, expect, it } from 'vitest'
import type { Message } from '../types'
import { mergeMessages, sequenceMessages } from './message'

const userMsgWithFile = (): Message => ({
  id: 'u1',
  role: 'user',
  contentParts: [{ type: 'text', text: '帮我翻译这份 PDF' }],
  files: [
    {
      id: 'f1',
      name: 'report.pdf',
      fileType: 'application/pdf',
      storageKey: 'k',
      providerFileId: 'file-api-123',
      parserUsed: 'deepseek',
      tokenCalculatedAt: {},
    },
  ],
})

describe('message merge / sequence（T10 回归：providerFileId 不能丢）', () => {
  it('mergeMessages 合并 contentParts 的同时保留 files / links', () => {
    const a: Message = { id: 'a', role: 'user', contentParts: [{ type: 'text', text: 'hi' }] }
    const b = userMsgWithFile()
    const merged = mergeMessages(a, b)

    expect(merged.contentParts.map((part) => ('text' in part ? part.text : ''))).toEqual(['hi', '帮我翻译这份 PDF'])
    expect(merged.files).toHaveLength(1)
    expect(merged.files?.[0].providerFileId).toBe('file-api-123')
  })

  it('sequenceMessages 保留首条 user 消息的 files（否则服务端收不到 document 块）', () => {
    const messages: Message[] = [
      { id: 's1', role: 'system', contentParts: [{ type: 'text', text: 'sys' }] },
      userMsgWithFile(),
      { id: 'a1', role: 'assistant', contentParts: [{ type: 'text', text: '好的' }] },
    ]

    const sequenced = sequenceMessages(messages)
    const userWithFile = sequenced.find((message) => message.role === 'user')

    expect(userWithFile?.files).toHaveLength(1)
    expect(userWithFile?.files?.[0]?.providerFileId).toBe('file-api-123')
  })
})
