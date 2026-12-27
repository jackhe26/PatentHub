/**
 * 用户元信息标记（latest_reminder）
 *
 * 文档：https://api-docs.deepseek.com/zh-cn/guides/latest_reminder/
 * 格式：<date>,<weekday>,<location>,<platform>,<language>
 * - date: YYYY-MM-DD
 * - weekday: 用 language 对应的语言书写
 * - location: 可选（可以为空，可包含逗号）
 * - platform: App | Web
 * - language: 该语言自身书写的语言名（English / 中文 ...）
 */
import type { Settings } from '../types'

const WEEKDAYS_ZH = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六']

/**
 * 文档要求 language 字段用「该语言自身书写的语言名」（English / 中文 ...），
 * 而 Intl.DateTimeFormat 需要 BCP 47 语言标签（en / zh-CN ...），这里做一层映射。
 */
const LANGUAGE_TAG_MAP: Record<string, string> = {
  English: 'en',
  中文: 'zh-CN',
  中文繁體: 'zh-TW',
  中文香港: 'zh-HK',
  日本語: 'ja',
  한국어: 'ko',
  Deutsch: 'de',
  français: 'fr',
  español: 'es',
  русский: 'ru',
  العربية: 'ar',
  português: 'pt',
  italiano: 'it',
  TiếngViệt: 'vi',
  ไทย: 'th',
  Nederlands: 'nl',
  polski: 'pl',
  Türkçe: 'tr',
}

export function formatReminderDate(date: Date): string {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

export function formatReminderWeekday(date: Date, language: string): string {
  if (language.startsWith('中文')) return WEEKDAYS_ZH[date.getDay()]
  const tag = LANGUAGE_TAG_MAP[language] ?? language
  try {
    return new Intl.DateTimeFormat(tag, { weekday: 'long' }).format(date)
  } catch {
    try {
      return new Intl.DateTimeFormat('en-US', { weekday: 'long' }).format(date)
    } catch {
      return WEEKDAYS_ZH[date.getDay()]
    }
  }
}

/** 界面语言 → 文档语言名（该语言自身书写） */
export function reminderLanguageName(uiLanguage: Settings['language']): string {
  return uiLanguage === 'zh-Hans' ? '中文' : 'English'
}

export interface ReminderInput {
  date?: Date
  location?: string
  platform?: string
  language?: string
}

export function buildLatestReminder(input: ReminderInput = {}): string {
  const date = input.date ?? new Date()
  const language = input.language ?? '中文'
  const location = input.location ?? ''
  const platform = input.platform ?? 'Web'
  return [formatReminderDate(date), formatReminderWeekday(date, language), location, platform, language].join(',')
}
