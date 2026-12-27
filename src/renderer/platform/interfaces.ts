/** biome-ignore-all lint/suspicious/noExplicitAny: <any> */
import type { Config, Language, Settings, ShortcutSetting } from '@shared/types'
import type { ImageGenerationStorage } from '@/storage/ImageGenerationStorage'
import type { KnowledgeBaseController } from './knowledge-base/interface'

export type PlatformType = 'web' | 'desktop' | 'mobile'

export interface Storage {
  getStorageType(): string
  setStoreValue(key: string, value: any): Promise<void>
  getStoreValue(key: string): Promise<any>
  delStoreValue(key: string): Promise<void>
  getAllStoreValues(): Promise<{ [key: string]: any }>
  getAllStoreKeys(): Promise<string[]>
  setAllStoreValues(data: { [key: string]: any }): Promise<void>
}

export interface Platform extends Storage {
  type: PlatformType

  exporter: Exporter

  // 系统相关

  getVersion(): Promise<string>
  getPlatform(): Promise<string>
  getArch(): Promise<string>
  shouldUseDarkColors(): Promise<boolean>
  onSystemThemeChange(callback: () => void): () => void
  onWindowShow(callback: () => void): () => void
  onWindowFocused(callback: () => void): () => void
  onUpdateDownloaded(callback: () => void): () => void
  onNavigate?(callback: (path: string) => void): () => void
  openLink(url: string): Promise<void>
  getDeviceName(): Promise<string>
  getInstanceName(): Promise<string>
  getLocale(): Promise<Language>
  ensureShortcutConfig(config: ShortcutSetting): Promise<void>
  ensureProxyConfig(config: { proxy?: string }): Promise<void>
  relaunch(): Promise<void>

  // 数据配置

  getConfig(): Promise<Config>
  getSettings(): Promise<Settings>

  // Blob 存储

  getStoreBlob(key: string): Promise<string | null>
  setStoreBlob(key: string, value: string): Promise<void>
  delStoreBlob(key: string): Promise<void>
  listStoreBlobKeys(): Promise<string[]>

  // 追踪

  initTracking(): void
  trackingEvent(name: string, params: { [key: string]: string }): void

  // 通知
  shouldShowAboutDialogWhenStartUp(): Promise<boolean>

  appLog(level: string, message: string): Promise<void>

  // 日志导出与管理
  exportLogs(): Promise<string> // 返回日志内容
  clearLogs(): Promise<void> // 清空日志

  ensureAutoLaunch(enable: boolean): Promise<void>

  parseFileLocally(file: File): Promise<{ key?: string; isSupported: boolean; error?: string; tempPath?: string }>

  // T21: 按真实路径重新本地解析（发送时兜底：附件只有 providerFileId 而当前模型用不了 file_id 时重新取文本；仅桌面端实现）
  parseLocalFileByPath?(filePath: string): Promise<{ text: string; isSupported: boolean; error?: string }>

  // T21: 读取本地文件为 base64（发送时兜底：用 Kimi 平台重新抽取扫描件文本；仅桌面端实现）
  readLocalFileBase64?(filePath: string): Promise<string | undefined>

  // T26: 下载图片到本地（主进程拉取外链 + 另存为对话框；仅桌面端实现）
  downloadImageToFile?(
    url: string,
    filename?: string
  ): Promise<{ success: boolean; canceled?: boolean; path?: string; error?: string }>

  // 为 PDF 预览写一个临时文件，返回其路径（拖拽/缓存命中场景使用；仅桌面端实现）
  writeFileForPreview?(file: File): Promise<string | undefined>

  // Parse PDF using pdf.js (Mobile only)
  parsePdfWithPdfJs?(
    file: File
  ): Promise<{ content: string; error?: string; textParts?: string[]; textBlocks?: any[][] }>

  // Parse file using MinerU service (Desktop only)
  parseFileWithMineru?(
    file: File,
    apiToken: string
  ): Promise<{ success: boolean; content?: string; error?: string; cancelled?: boolean }>

  // Cancel MinerU parsing task (Desktop only)
  cancelMineruParse?(filePath: string): Promise<{ success: boolean; error?: string }>

  // DeepSeek Chatbot 独立模块：打开/聚焦其独立窗口（Desktop only）
  openDeepSeekChatbot?(): Promise<void>

  // T4: 腾讯云「元宝搜索」(wsa SearchPro) —— 桌面端走主进程做 TC3 签名（Secret 不进渲染进程）
  tencentYuanbaoSearch?(params: {
    secretId: string
    secretKey: string
    query: string
    cnt?: number
    versionId?: string
    sourceScope?: string
    freshness?: string
    needContent?: boolean
  }): Promise<{
    success: boolean
    items?: {
      title: string
      url: string
      snippet: string
      rawContent?: string
      siteName?: string
      publishedAt?: string
      score?: number
      authority?: number
    }[]
    error?: string
    requestId?: string
  }>

  // parseUrl(url: string): Promise<{ key: string, title: string }>

  isFullscreen(): Promise<boolean>
  setFullscreen(enabled: boolean): Promise<void>
  installUpdate(): Promise<void>

  getKnowledgeBaseController(): KnowledgeBaseController

  getImageGenerationStorage(): ImageGenerationStorage

  // window controls
  minimize(): Promise<void>

  maximize(): Promise<void>

  unmaximize(): Promise<void>

  closeWindow(): Promise<void>

  isMaximized(): Promise<boolean>

  onMaximizedChange(callback: (isMaximized: boolean) => void): () => void
}

export interface Exporter {
  exportBlob: (filename: string, blob: Blob, encoding?: 'utf8' | 'ascii' | 'utf16') => Promise<void>
  exportTextFile: (filename: string, content: string) => Promise<void>
  exportImageFile: (basename: string, base64: string) => Promise<void>
  exportByUrl: (filename: string, url: string) => Promise<void>
  exportStreamingJson: (filename: string, dataCallback: () => AsyncGenerator<string, void, unknown>) => Promise<void>
}
