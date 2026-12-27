/**
 * 审查搭档（Copilot）数据模型（与主项目 `src/shared/types.ts` 的 CopilotDetail 对齐；本模块只取用到的字段）
 */
export interface CopilotDetail {
  id: string
  name: string
  picUrl?: string
  prompt: string
  demoQuestion?: string
  demoAnswer?: string
  starred?: boolean
  usedCount?: number
  shared?: boolean
}
