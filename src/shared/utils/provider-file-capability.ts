import { ModelProviderEnum } from '../types/provider'

/**
 * T21: 判断给定模型能否直接消费 `providerFileId`（DeepSeek Files API 返回的 file_id）。
 *
 * 目前只有 DeepSeek 的 `deepseek-flash`（Anthropic 兼容协议路径）会把 `providerFileId`
 * 转成 document/image 文件块发给模型；其它模型（Kimi / Moonshot / Claude / GPT 等）
 * 即使会话里带着 `providerFileId` 也什么都拿不到，必须先由解析器抽出文本。
 */
export function canModelConsumeProviderFileId(provider?: string, modelId?: string): boolean {
  return provider === ModelProviderEnum.DeepSeek && !!modelId && modelId.toLowerCase().startsWith('deepseek-flash')
}
