import platform from '@/platform'

export const featureFlags = {
  mcp: platform.type === 'desktop',
  knowledgeBase: platform.type === 'desktop',
  // PDF Translate 依赖桌面端 BabelDOC + Python 环境，移动端（包括 Android / iOS）暂不支持
  pdfTranslate: platform.type === 'desktop',
  // DeepSeek Chatbot 独立模块（patenthub-chatbot:// 独立窗口）仅桌面端可用
  deepseekChatbot: platform.type === 'desktop',
}
