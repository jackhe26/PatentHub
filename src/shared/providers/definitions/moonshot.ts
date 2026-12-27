import { ModelProviderEnum, ModelProviderType } from '../../types'
import { defineProvider } from '../registry'
import Moonshot from './models/moonshot'

export const moonshotProvider = defineProvider({
  id: ModelProviderEnum.Moonshot,
  name: 'Moonshot (Kimi)',
  type: ModelProviderType.OpenAI,
  urls: {
    website: 'https://platform.kimi.com/',
    docs: 'https://platform.kimi.com/docs',
    apiKey: 'https://platform.kimi.com/console/api-keys',
  },
  defaultSettings: {
    apiHost: 'https://api.moonshot.cn',
    models: [
      {
        modelId: 'kimi-k3.1-pro',
        capabilities: ['vision', 'reasoning', 'tool_use'],
        contextWindow: 1_048_576,
        maxOutput: 1_048_576,
      },
      {
        modelId: 'kimi-k3.1-pro-highspeed',
        capabilities: ['vision', 'reasoning', 'tool_use'],
        contextWindow: 1_048_576,
        maxOutput: 1_048_576,
      },
      {
        modelId: 'kimi-k3',
        capabilities: ['vision', 'reasoning', 'tool_use'],
        contextWindow: 1_048_576,
        maxOutput: 1_048_576,
      },
      {
        // 预留位：K3.2 Flash 尚未上线 API 开放平台（上线后此处零改动可用，详见 docs/搜索编排.md）
        modelId: 'kimi-k3.2-flash',
        nickname: 'K3.2 Flash (预留 · 未上线)',
        capabilities: ['vision', 'reasoning', 'tool_use'],
        contextWindow: 1_048_576,
        maxOutput: 1_048_576,
        labels: ['upcoming'],
      },
      // Legacy：K2 系列已停止向新注册用户开放，预计 2026 年底下线
      {
        modelId: 'kimi-k2.6',
        capabilities: ['reasoning', 'tool_use'],
        contextWindow: 256_000,
        labels: ['legacy'],
      },
      {
        modelId: 'kimi-k2.7-code',
        capabilities: ['reasoning', 'tool_use'],
        contextWindow: 256_000,
        labels: ['legacy'],
      },
      {
        modelId: 'kimi-k2.7-code-highspeed',
        capabilities: ['reasoning', 'tool_use'],
        contextWindow: 256_000,
        labels: ['legacy'],
      },
    ],
  },
  createModel: (config) => {
    return new Moonshot(
      {
        apiKey: config.providerSetting.apiKey || '',
        apiHost: config.formattedApiHost,
        model: config.model,
        dalleStyle: config.settings.dalleStyle || 'vivid',
        temperature: config.settings.temperature,
        topP: config.settings.topP,
        maxOutputTokens: config.settings.maxTokens,
        injectDefaultMetadata: config.globalSettings.injectDefaultMetadata,
        useProxy: false,
        stream: config.settings.stream,
      },
      config.dependencies
    )
  },
  getDisplayName: (modelId, providerSettings) => {
    return `Moonshot API (${providerSettings?.models?.find((m) => m.modelId === modelId)?.nickname || modelId})`
  },
})
