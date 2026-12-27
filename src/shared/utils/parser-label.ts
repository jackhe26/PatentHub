/**
 * T22: 附件解析方式 → 用户可读标签（附件卡片 / 设置提示用）。
 * 取值来自 preprocessFile 的 parserUsed（见 renderer/stores/sessionHelpers.ts）。
 */
export function getParserLabel(parserUsed?: string): string {
  switch (parserUsed) {
    case 'deepseek':
      return 'DeepSeek 服务端直读'
    case 'kimi':
      return 'Kimi 平台解析'
    case 'local':
      return '本地解析'
    case 'chatbox-ai':
      // T23: 聊天文档解析已移除该选项；保留标签仅用于兼容历史消息里的 parserUsed
      return 'Chatbox AI 解析'
    case 'mineru':
      return 'MinerU 解析'
    case 'pdfjs':
      return 'PDF.js 解析'
    case 'text-recovered':
      return '自动重新解析'
    default:
      return ''
  }
}
