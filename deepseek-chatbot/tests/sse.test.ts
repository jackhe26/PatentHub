import { describe, expect, it } from 'vitest'
import { SseParser, parseSseFrame } from '../src/api/sse'

describe('parseSseFrame', () => {
  it('解析 event + data', () => {
    expect(parseSseFrame('event: message_stop\ndata: {"type":"message_stop"}')).toEqual({
      event: 'message_stop',
      data: '{"type":"message_stop"}',
    })
  })

  it('多行 data 合并、忽略注释行', () => {
    const frame = parseSseFrame(': keep-alive\nevent: ping\ndata: line1\ndata: line2')
    expect(frame).toEqual({ event: 'ping', data: 'line1\nline2' })
  })

  it('没有 data 的帧返回 null', () => {
    expect(parseSseFrame('event: ping')).toBeNull()
    expect(parseSseFrame(': comment')).toBeNull()
  })
})

describe('SseParser', () => {
  it('处理跨 chunk 的半帧', () => {
    const parser = new SseParser()
    expect(parser.push('event: content_block_del')).toEqual([])
    expect(parser.push('ta\ndata: {"type":"content_block_delta","index":0}\n')).toEqual([])
    const frames = parser.push('\n')
    expect(frames).toHaveLength(1)
    expect(frames[0].event).toBe('content_block_delta')
    expect(JSON.parse(frames[0].data).index).toBe(0)
  })

  it('一次 push 里有多帧 + CRLF 换行', () => {
    const parser = new SseParser()
    const chunk =
      'event: message_start\r\ndata: {"type":"message_start"}\r\n\r\nevent: message_stop\r\ndata: {"type":"message_stop"}\r\n\r\n'
    const frames = parser.push(chunk)
    expect(frames.map((f) => f.event)).toEqual(['message_start', 'message_stop'])
  })

  it('flush 吐出缓冲区里最后一帧（文档样例没有 [DONE]）', () => {
    const parser = new SseParser()
    expect(parser.push('event: message_stop\ndata: {"type":"message_stop"}')).toEqual([])
    const frames = parser.flush()
    expect(frames).toHaveLength(1)
    expect(frames[0].event).toBe('message_stop')
  })

  it('CR 与 LF 被拆到两个 chunk 时也能正确分帧', () => {
    const parser = new SseParser()
    parser.push('data: {"a":1}\r')
    const frames = parser.push('\n\r\n')
    expect(frames).toHaveLength(1)
    expect(frames[0].data).toBe('{"a":1}')
  })
})
