import { isKimiResponsesModel } from '../models/kimi-responses'
import { ModelProviderEnum } from '../types/provider'

/**
 * T22: 模型自带的「服务端联网搜索」路由。
 *
 * 会话开启联网搜索时：
 *   - 命中这里的模型 → 搜索由模型服务端执行（deepseek_web_search / Kimi Responses web_search），
 *     不经过「搜索设置 / 输入框引擎选择」里的第三方搜索 agent；
 *   - 未命中 → 走客户端工具 web_search → packages/web-search 的 agent 注册表。
 */
export type ServerSearchEngineId = 'deepseek' | 'kimi'

export interface ServerSearchRoute {
  id: ServerSearchEngineId
  /** 展示名（输入框 / 搜索卡片） */
  name: string
  /** 说明（tooltip） */
  note: string
}

export const SERVER_SEARCH_ROUTES: Record<ServerSearchEngineId, ServerSearchRoute> = {
  deepseek: {
    id: 'deepseek',
    name: 'DeepSeek 服务端联网',
    note: '模型内置 deepseek_web_search / deepseek_read_url（服务端执行、按次计费），不使用客户端搜索引擎设置',
  },
  kimi: {
    id: 'kimi',
    name: 'Kimi 服务端联网',
    note: '模型内置 Kimi Responses web_search（服务端执行，￥0.03/次），不使用客户端搜索引擎设置',
  },
}

export function getServerSearchRoute(provider?: string, modelId?: string): ServerSearchRoute | null {
  if (!modelId) {
    return null
  }
  const id = modelId.toLowerCase()
  if (provider === ModelProviderEnum.DeepSeek && id.startsWith('deepseek-flash')) {
    return SERVER_SEARCH_ROUTES.deepseek
  }
  if (provider === ModelProviderEnum.Moonshot && isKimiResponsesModel(id)) {
    return SERVER_SEARCH_ROUTES.kimi
  }
  return null
}

/** 服务端联网搜索的结果里给搜索卡片用的 engine 字段 */
export function getServerSearchEngineFields(route: ServerSearchRoute): { engineId: string; engineName: string } {
  return { engineId: `${route.id}-server`, engineName: route.name }
}
