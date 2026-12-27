/**
 * 网页抓取结果可用性判断（链接预处理 / parse_link 共用）
 *
 * 有些站点会对非浏览器流量返回人机验证 / 安全校验页（例如 "Security Check"、"Just a moment..."），
 * 抓取代理仍返回 200 + 一小段验证页文本。若直接当正文注入上下文，模型只会看到验证页内容。
 */

const BLOCKED_PAGE_RE =
  /(security check|just a moment|attention required|checking your browser|verify (?:that )?you are (?:a )?human|please wait while we verify|enable javascript and cookies|cf-chl|ddos protection|captcha|are you a robot|人机验证|安全验证|访问验证|正在验证您的连接|请完成验证)/i

/** 正文有效字符数（去掉空白） */
export function visibleCharCount(text: string | null | undefined): number {
  if (typeof text !== 'string') return 0
  return text.replace(/\s+/g, '').length
}

/** 是否是 + 人机验证 / 反爬校验页（只看标题 + 正文开头，避免正文里提到 captcha 等词被误伤） */
export function isBlockedLinkPage(title: string | null | undefined, text: string | null | undefined): boolean {
  const head = `${title || ''}\n${(text || '').slice(0, 800)}`
  return BLOCKED_PAGE_RE.test(head)
}

/**
 * 抓取到的正文是否可用：
 * - 空 / 太短（去空白后 < 80 字符，例如只有导航或验证页骨架）→ 不可用
 * - 人机验证 / 安全校验页 → 不可用
 * - 正常文章（如 example.com 的 150+ 字符）→ 可用
 */
export function isUsableLinkContent(title: string | null | undefined, text: string | null | undefined): boolean {
  if (typeof text !== 'string' || !text.trim()) return false
  if (isBlockedLinkPage(title, text)) return false
  return visibleCharCount(text) >= 80
}

/** 给用户看的失败原因（供 link 解析错误提示使用） */
export function describeUnusableLinkContent(
  title: string | null | undefined,
  text: string | null | undefined
): string {
  if (isBlockedLinkPage(title, text)) return '网页需要人机验证/安全校验，无法自动抓取正文'
  if (!text || !text.trim() || visibleCharCount(text) < 80) return '网页正文为空或过短'
  return '网页内容不可用'
}
