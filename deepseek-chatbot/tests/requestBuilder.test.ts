import { describe, expect, it } from 'vitest'
import { buildAssistantEchoContent, toApiMessages } from '../src/api/history'
import { buildLatestReminder, formatReminderDate, formatReminderWeekday, reminderLanguageName } from '../src/api/reminder'
import { buildMessagesRequest, buildServerTools, messagesEndpoint } from '../src/api/requestBuilder'
import { DEFAULT_SETTINGS, type ChatMessage, type Settings } from '../src/types'

const settings: Settings = {
  ...DEFAULT_SETTINGS,
  apiKey: 'sk-test',
  location: '北京',
}

function userMessage(text: string, reminder?: string): ChatMessage {
  return {
    id: `u-${text}`,
    role: 'user',
    createdAt: 0,
    blocks: [{ type: 'text', text, citations: [] }],
    reminder,
  }
}

describe('latest_reminder', () => {
  it('格式为 <date>,<weekday>,<location>,<platform>,<language>', () => {
    const date = new Date(2026, 10, 9, 10, 0, 0) // 2026-11-09 星期一
    expect(formatReminderDate(date)).toBe('2026-11-09')
    expect(formatReminderWeekday(date, '中文')).toBe('星期一')
    expect(buildLatestReminder({ date, location: '新加坡', platform: 'Web', language: '中文' })).toBe(
      '2026-11-09,星期一,新加坡,Web,中文'
    )
  })

  it('location 可为空，英文星期用 Intl 生成', () => {
    const date = new Date(2026, 10, 9, 10, 0, 0)
    const reminder = buildLatestReminder({ date, platform: 'App', language: 'English' })
    expect(reminder.startsWith('2026-11-09,Monday,')).toBe(true)
    expect(reminder.endsWith(',App,English')).toBe(true)
  })

  it('界面语言 → 文档语言名', () => {
    expect(reminderLanguageName('zh-Hans')).toBe('中文')
    expect(reminderLanguageName('en')).toBe('English')
  })
})

describe('history → API messages', () => {
  it('latest_reminder 紧挨在所属 user 消息之前', () => {
    const apiMessages = toApiMessages(
      [userMessage('你好', '2026-11-09,星期一,北京,Web,中文'), userMessage('再问一句', '2026-11-09,星期一,北京,Web,中文')],
      settings
    )
    expect(apiMessages.map((m) => m.role)).toEqual(['latest_reminder', 'user', 'latest_reminder', 'user'])
    expect(apiMessages[0].content).toBe('2026-11-09,星期一,北京,Web,中文')
  })

  it('关闭 sendReminder 后不发送 latest_reminder', () => {
    const apiMessages = toApiMessages([userMessage('你好', '2026-11-09,星期一,北京,Web,中文')], {
      ...settings,
      sendReminder: false,
    })
    expect(apiMessages.map((m) => m.role)).toEqual(['user'])
  })

  it('assistant 只回传正文与带签名的 read_url 块（thinking / web_search 不回传）', () => {
    const echo = buildAssistantEchoContent([
      { type: 'thinking', thinking: '思考…', signature: 'sig' },
      { type: 'server_tool_use', id: 's1', name: 'deepseek_web_search', input: { queries: ['q'] } },
      { type: 'web_search_tool_result', tool_use_id: 's1', content: [{ url: 'https://a.com', title: 'A' }] },
      { type: 'server_tool_use', id: 'r1', name: 'deepseek_read_url', input: { url: 'https://b.com' } },
      { type: 'web_fetch_tool_result', tool_use_id: 'r1', content: { text: '页面内容' }, signature: 'sig-r1' },
      { type: 'text', text: '最终回答', citations: [{ url: 'https://a.com' }] },
    ])
    expect(echo.map((block) => block.type)).toEqual([
      'server_tool_use',
      'web_fetch_tool_result',
      'text',
    ])
    expect(echo[0].name).toBe('deepseek_read_url')
    expect(echo[1].signature).toBe('sig-r1')
    expect(echo[1].tool_use_id).toBe('r1')
    expect(echo[2]).toEqual({ type: 'text', text: '最终回答' })
  })
})

describe('buildMessagesRequest', () => {
  it('声明服务端工具 / thinking / safety_check / title，且不发送被忽略的采样参数', () => {
    const request = buildMessagesRequest({
      settings,
      messages: [userMessage('DeepSeek V4.1 有哪些更新？', '2026-11-09,星期一,北京,Web,中文')],
      isFirstTurn: true,
    })

    expect(request.url).toBe('https://api.deepseek.com/anthropic/v1/messages')
    expect(request.headers['x-api-key']).toBe('sk-test')

    const body = request.body
    expect(body.model).toBe('deepseek-flash')
    expect(body.stream).toBe(true)
    expect(body.thinking).toEqual({ type: 'enabled' })
    expect(body.safety_check).toEqual({ level: 'high' })
    expect(body.title).toEqual({ enabled: true })
    expect(body.tools).toEqual([
      { type: 'deepseek_web_search', name: 'deepseek_web_search' },
      { type: 'deepseek_read_url', name: 'deepseek_read_url' },
    ])
    // 扩展模式下被忽略的参数一个都不能发
    for (const key of ['temperature', 'top_p', 'top_k', 'stop_sequences', 'preserve_thinking', 'frequency_penalty']) {
      expect(body[key]).toBeUndefined()
    }
  })

  it('非首轮不请求 title；关闭开关后不声明对应能力', () => {
    const request = buildMessagesRequest({
      settings: { ...settings, thinking: false, webSearch: false, readUrl: false, safetyCheck: false, autoTitle: true },
      messages: [userMessage('继续')],
      isFirstTurn: false,
    })
    expect(request.body.title).toBeUndefined()
    expect(request.body.tools).toBeUndefined()
    expect(request.body.thinking).toBeUndefined()
    expect(request.body.safety_check).toBeUndefined()
  })

  it('apiOrigin 末尾斜杠会被规范化；tools 只声明开启的那几个', () => {
    expect(messagesEndpoint({ ...settings, apiOrigin: 'https://proxy.example.com/' })).toBe(
      'https://proxy.example.com/anthropic/v1/messages'
    )
    expect(buildServerTools({ ...settings, readUrl: false })).toEqual([
      { type: 'deepseek_web_search', name: 'deepseek_web_search' },
    ])
  })

  it('审查搭档：传入 system 时写入顶层 system 字段，不写进 messages 历史', () => {
    const request = buildMessagesRequest({
      settings,
      messages: [userMessage('帮我总结发明构思')],
      isFirstTurn: false,
      system: '你是一名资深专利审查员……',
    })
    expect(request.body.system).toBe('你是一名资深专利审查员……')
    const apiMessages = request.body.messages as Array<{ role: string }>
    expect(apiMessages.every((message) => message.role !== 'system')).toBe(true)
  })

  it('未传 / 空白 system 时不出现 system 字段', () => {
    const withoutSystem = buildMessagesRequest({
      settings,
      messages: [userMessage('你好')],
      isFirstTurn: false,
    })
    expect(withoutSystem.body.system).toBeUndefined()

    const blankSystem = buildMessagesRequest({
      settings,
      messages: [userMessage('你好')],
      isFirstTurn: false,
      system: '   ',
    })
    expect(blankSystem.body.system).toBeUndefined()
  })
})
