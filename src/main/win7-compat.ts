/**
 * Windows 版本兼容判定（供 Win7 专用分支使用）
 */
import os from 'node:os'

/**
 * 是否 Windows 7 / 8 / 8.1（NT 6.1 / 6.2 / 6.3）。
 *
 * Windows 7 需要一整套兼容处理：
 *  - 强制软件渲染（GPU 进程在老显卡/虚拟机上会初始化失败）
 *  - PDF 解析改走 pdfjs-dist 3.11（pdf-parse 2.x 依赖的 pdf.js 5 需要 Node 20+）
 *  - 知识库/技能自动降级（libsql 依赖 Win8 API set）
 */
export function isWindows7OrOlder(): boolean {
  if (process.platform !== 'win32') return false
  const major = Number(os.release().split('.')[0])
  return major > 0 && major < 6.2
}
