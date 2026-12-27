/** 轻量工具函数 */

export function newId(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID()
    }
  } catch {
    // ignore
  }
  return `id-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

export function clampText(text: string, maxLength: number): string {
  const normalized = text.replace(/\s+/g, ' ').trim()
  if (normalized.length <= maxLength) return normalized
  return `${normalized.slice(0, maxLength)}…`
}

export function truncateForTitle(text: string): string {
  return clampText(text, 24)
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

/** 文件扩展名徽标（PDF / DOCX / XLSX ...，最多 4 个字符） */
export function fileExtLabel(name: string): string {
  const ext = name.split('.').pop() || ''
  if (!ext || ext === name) return 'FILE'
  return ext.slice(0, 4).toUpperCase()
}

/**
 * 生成图片缩略图 dataURL（用于用户消息 / 输入区里的图片附件预览）
 * 最多 maxSize 像素，jpeg 0.82（png 保持 png 以保留透明）；失败返回 null
 */
export function createImagePreview(file: File, maxSize = 320): Promise<string | null> {
  return new Promise((resolve) => {
    try {
      const objectUrl = URL.createObjectURL(file)
      const image = new Image()
      image.onload = () => {
        try {
          URL.revokeObjectURL(objectUrl)
          const sourceWidth = image.width || maxSize
          const sourceHeight = image.height || maxSize
          const scale = Math.min(1, maxSize / Math.max(sourceWidth, sourceHeight))
          const width = Math.max(1, Math.round(sourceWidth * scale))
          const height = Math.max(1, Math.round(sourceHeight * scale))
          const canvas = document.createElement('canvas')
          canvas.width = width
          canvas.height = height
          const context = canvas.getContext('2d')
          if (!context) {
            resolve(null)
            return
          }
          context.drawImage(image, 0, 0, width, height)
          const isPng = (file.type || '').toLowerCase().includes('png')
          resolve(canvas.toDataURL(isPng ? 'image/png' : 'image/jpeg', 0.82))
        } catch {
          resolve(null)
        }
      }
      image.onerror = () => {
        URL.revokeObjectURL(objectUrl)
        resolve(null)
      }
      image.src = objectUrl
    } catch {
      resolve(null)
    }
  })
}
