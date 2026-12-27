import type { ProviderModelInfo } from '@shared/types'
import { inferModelCapabilities, type InferredCapability } from '@shared/utils/model-capability-inference'
import { getModelMetaFromModelsDev } from '@/packages/model-context'

export interface DetectedModelInfo {
  capabilities: InferredCapability[]
  contextWindow?: number
  maxOutput?: number
  /** models.dev 有记录 / 仅按模型名推断 / 都没有 */
  source: 'models.dev' | 'heuristic' | 'none'
}

/**
 * T24: 自动识别模型能力（视觉 / 推理 / 工具使用）+ 上下文窗口 / 最大输出。
 *
 * 数据来源优先级：
 *   1) models.dev（字段：reasoning / tool_call / modalities.input 含 image / limit.context / limit.output）
 *   2) 模型 ID 启发式（shared/utils/model-capability-inference.ts，对已知家族保守推断）
 *
 * 用于「获取模型」后自动补全，以及「编辑模型」弹窗自动勾选能力（用户仍可手动改）
 */
export async function detectModelInfo(modelId: string): Promise<DetectedModelInfo> {
  const id = (modelId || '').trim()
  if (!id) {
    return { capabilities: [], source: 'none' }
  }

  let meta: Awaited<ReturnType<typeof getModelMetaFromModelsDev>> = null
  try {
    meta = await getModelMetaFromModelsDev(id)
  } catch {
    meta = null
  }

  const heuristic = inferModelCapabilities(id)
  const capabilities = Array.from(new Set<InferredCapability>([...(meta?.capabilities ?? []), ...heuristic]))

  const source: DetectedModelInfo['source'] =
    meta && (meta.capabilities?.length || meta.contextWindow || meta.maxOutput)
      ? 'models.dev'
      : capabilities.length > 0
        ? 'heuristic'
        : 'none'

  return {
    capabilities,
    contextWindow: meta?.contextWindow,
    maxOutput: meta?.maxOutput,
    source,
  }
}

/**
 * T24: 把识别结果合并进模型信息（只补不覆盖）：
 *   - capabilities 取并集
 *   - contextWindow / maxOutput 仅当原模型缺失时补
 *   - 非 chat 模型（embedding / rerank）不处理
 */
export function mergeDetectedIntoModel(model: ProviderModelInfo, detected: DetectedModelInfo): ProviderModelInfo {
  if (model.type && model.type !== 'chat') {
    return model
  }
  const mergedCapabilities = Array.from(new Set<string>([...(model.capabilities ?? []), ...detected.capabilities]))
  const next: ProviderModelInfo = { ...model }
  if (mergedCapabilities.length > 0) {
    next.capabilities = mergedCapabilities as ProviderModelInfo['capabilities']
  }
  if (!next.contextWindow && detected.contextWindow) {
    next.contextWindow = detected.contextWindow
  }
  if (!next.maxOutput && detected.maxOutput) {
    next.maxOutput = detected.maxOutput
  }
  return next
}

/** T24: 判断模型信息是否还缺能力/上下文（用于决定是否需要自动识别） */
export function isModelInfoIncomplete(model: ProviderModelInfo): boolean {
  if (model.type && model.type !== 'chat') {
    return false
  }
  const hasCapabilities = Array.isArray(model.capabilities) && model.capabilities.length > 0
  const hasContext = !!model.contextWindow
  const hasMaxOutput = !!model.maxOutput
  return !hasCapabilities || !hasContext || !hasMaxOutput
}
