/**
 * T24: 按模型 ID 推断能力（视觉 / 推理 / 工具使用）—— models.dev 等数据源查不到时的兜底。
 *
 * 只在「获取模型 / 编辑模型」时用来预勾选，用户仍可手动改。
 * 原则：只对已知家族做保守推断，未知模型返回 []（宁可不勾，不乱勾）。
 */
export type InferredCapability = 'vision' | 'reasoning' | 'tool_use'

/** 明显的非对话模型（embedding / rerank / 语音 / 图像生成等）→ 不推断任何对话能力 */
const NON_CHAT_MODEL_RE =
  /(embed|rerank|moderation|whisper|tts|speech|transcribe|audio|dall-?e|stable-?diffusion|flux|sora|veo|imagen|midjourney|bge-|m3e|text-similarity)/i

const VISION_RES: RegExp[] = [
  /(^|[^a-z0-9])gpt-4o/,
  /(^|[^a-z0-9])gpt-4\.1/,
  /(^|[^a-z0-9])gpt-4-turbo/,
  /(^|[^a-z0-9])gpt-4-vision/,
  /(^|[^a-z0-9])gpt-5/,
  // o1 / o3 / o4 支持图片输入（-mini 不支持视觉）
  /(^|[^a-z0-9])o[134](?!-mini)(?![a-z0-9])/,
  // Claude 3 / 3.5 / 3.7 / 4 / 5 全系支持视觉
  /claude-(3|4|5|sonnet|opus|haiku)/,
  /gemini-(1\.5|2|3|pro|flash|ultra)/,
  // GLM 视觉模型：glm-4v / glm-4.5v / glm-5v ...（glm-5.3-flash 这类无 v 后缀的不算）
  /(^|[^a-z0-9])glm-[a-z0-9.]*v(ision)?([^a-z0-9]|$)/,
  /qwen.*(-vl|-omni)|qvq/,
  // Kimi K3 / K2.5 系支持视觉（kimi-k3.1-pro / kimi-k3.2-flash 都算）
  /kimi-(k2\.5|k3|latest)|kimi-vl|moonshot-v1-[a-z0-9-]*vision/,
  /(^|[^a-z0-9])(vl|vision|multimodal)([^a-z0-9]|$)|-vl-/,
  /internvl|llava|pixtral|minicpm-v|deepseek-vl|deepseek-ocr|step-1[vo]|doubao.*vision|hunyuan.*vision|ernie.*vl/,
]

const REASONING_RES: RegExp[] = [
  /reason|think|(^|[^a-z0-9])r1([^a-z0-9]|$)|deepseek-r|glm-z1|qwq/,
  /(^|[^a-z0-9])o[134](-mini)?([^a-z0-9]|$)/,
  /gpt-5|gemini-(2\.5|3)/,
  /claude-(3\.7|sonnet-4|opus-4|4|5)/,
  /grok-[345]|grok-3-mini/,
  /kimi-k(3|2\.5)|minimax-m2|hunyuan-t1|step-3/,
  // GLM 4.5 起支持思考模式（4.5 / 4.6 / 5.x ...）
  /glm-(4\.5|4\.6|4\.7|5|6|7|8|9)/,
  /qwen-?3(\.[0-9])?/,
]

const TOOL_USE_RES: RegExp[] = [
  /gpt-3\.5|gpt-4|gpt-5|(^|[^a-z0-9])o[134]|chatgpt/,
  /claude|gemini|grok|mistral|mixtral|codestral|devstral|pixtral|command-(r|a)|sonar/,
  /glm-(4|5|6|7|8|9)|qwen|kimi|moonshot|deepseek-(chat|flash|v3|r1|reasoner|vl)|minimax|doubao|ernie|hunyuan|step-|internlm|baichuan|yi-(large|medium|lightning)/,
  /llama-?3\.[1-9]|llama-?4|gemma-?[23]|nemotron|phi-[45]/,
]

export function inferModelCapabilities(modelId: string): InferredCapability[] {
  const normalized = (modelId || '').trim().toLowerCase()
  if (!normalized) {
    return []
  }
  if (NON_CHAT_MODEL_RE.test(normalized)) {
    return []
  }
  const capabilities: InferredCapability[] = []
  if (VISION_RES.some((re) => re.test(normalized))) {
    capabilities.push('vision')
  }
  if (REASONING_RES.some((re) => re.test(normalized))) {
    capabilities.push('reasoning')
  }
  if (TOOL_USE_RES.some((re) => re.test(normalized))) {
    capabilities.push('tool_use')
  }
  return capabilities
}
