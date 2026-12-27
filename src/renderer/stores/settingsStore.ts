/** biome-ignore-all lint/suspicious/noExplicitAny: any */
/** biome-ignore-all lint/suspicious/noFallthroughSwitchClause: migrate */

import * as defaults from '@shared/defaults'
import { type ProviderSettings, type Settings, SettingsSchema } from '@shared/types'
import type { DocumentParserConfig } from '@shared/types/settings'
import deepmerge from 'deepmerge'
import type { WritableDraft } from 'immer'
import { createStore, useStore } from 'zustand'
import { createJSONStorage, persist, subscribeWithSelector } from 'zustand/middleware'
import { immer } from 'zustand/middleware/immer'
import { getLogger } from '@/lib/utils'
import platform from '@/platform'
import storage from '@/storage'

const log = getLogger('settings-store')

/**
 * Returns platform-specific default document parser configuration.
 * - Desktop: 'local' (has full Node.js environment for local parsing)
 * - Mobile/Web: 'local' (uses pdf.js for PDF parsing in browser)
 */
export function getPlatformDefaultDocumentParser(): DocumentParserConfig {
  // All platforms now support local parsing via pdf.js (mobile/web) or pdf-parse (desktop)
  return { type: 'local' }
}

type Action = {
  setSettings: (nextStateOrUpdater: Partial<Settings> | ((state: WritableDraft<Settings>) => void)) => void
  getSettings: () => Settings
}

export const settingsStore = createStore<Settings & Action>()(
  subscribeWithSelector(
    persist(
      immer((set, get) => ({
        ...SettingsSchema.parse(defaults.settings()),
        setSettings: (val) => set(val),
        getSettings: () => {
          const store = get()
          return SettingsSchema.parse(store)
        },
      })),
      {
        name: 'settings',
        storage: createJSONStorage(() => ({
          getItem: async (key) => {
            const res = await storage.getItem<(Settings & { __version?: number }) | null>(key, null)
            if (res) {
              const { __version = 0, ...state } = res
              return JSON.stringify({
                state,
                version: __version,
              })
            }

            return null
          },
          setItem: async (name, value) => {
            const { state, version } = JSON.parse(value) as { state: Settings; version?: number }
            await storage.setItem(name, { ...state, __version: version || 0 })
          },
          removeItem: async (name) => await storage.removeItem(name),
        })),
        version: 4,
        partialize: (state) => {
          try {
            return SettingsSchema.parse(state)
          } catch {
            return state
          }
        },
        migrate: (persisted: any, version) => {
          // merge the newly added fields in defaults.settings() into the persisted values (deep merge).
          const settings: any = deepmerge(defaults.settings(), persisted, {
            arrayMerge: (_target, source) => source,
          })

          switch (version) {
            case 0:
              // fix typo
              settings.shortcuts.inputBoxSendMessage =
                settings.shortcuts.inpubBoxSendMessage || settings.shortcuts.inputBoxSendMessage
              settings.shortcuts.inputBoxSendMessageWithoutResponse =
                settings.shortcuts.inpubBoxSendMessageWithoutResponse ||
                settings.shortcuts.inputBoxSendMessageWithoutResponse
            case 1:
              if (settings.licenseKey && !settings.licenseActivationMethod) {
                settings.licenseActivationMethod = 'manual'
                settings.memorizedManualLicenseKey = settings.licenseKey
              }
            default:
              break
          }

          // Apply platform-specific default for documentParser if not set
          if (!settings.extension?.documentParser) {
            settings.extension = {
              ...settings.extension,
              documentParser: getPlatformDefaultDocumentParser(),
            }
          }

          // T23: Chatbox AI 文档解析已移除（聊天里用不到了）→ 旧配置回落本地解析
          // 注意：知识库的 chatbox-ai 解析器（KnowledgeBaseForm / main/knowledge-base/parsers）不受影响
          if ((settings.extension?.documentParser?.type as string) === 'chatbox-ai') {
            settings.extension = {
              ...settings.extension,
              documentParser: { ...settings.extension?.documentParser, type: 'local' },
            }
          }

          // T1: webSearch 迁移（旧的 provider 单选 → agents + order + mode）
          // 既有用户的 provider 选择会被保留；新用户走 defaults（Bing 免费为默认）。
          // 见 docs/搜索编排.md
          const ws = settings.extension?.webSearch
          if (ws) {
            const persistedWs = (persisted as any)?.extension?.webSearch
            const legacyProvider = ['bing', 'baidu', 'tavily'].includes(persistedWs?.provider)
              ? persistedWs.provider
              : ws.provider || 'bing'
            const defaultOrder: string[] = [...defaults.SEARCH_AGENT_PRIORITY_ORDER]
            const agentsFromLegacy: Record<string, any> = {
              bing: { enabled: legacyProvider === 'bing' },
              baidu: { enabled: legacyProvider === 'baidu' },
              tavily: {
                enabled: legacyProvider === 'tavily',
                apiKey: ws.tavilyApiKey || '',
                options: {
                  searchDepth: ws.tavilySearchDepth,
                  maxResults: ws.tavilyMaxResults,
                  timeRange: ws.tavilyTimeRange,
                  includeRawContent: ws.tavilyIncludeRawContent,
                },
              },
            }
            const persistedAgents =
              persistedWs?.agents && typeof persistedWs.agents === 'object' ? persistedWs.agents : null
            ws.agents = persistedAgents ? { ...agentsFromLegacy, ...persistedAgents } : agentsFromLegacy
            // 顺序：以规划优先级为准（DeepSeek → Kimi → 元宝 → Bing/Baidu → ...），
            // 用户自定义里多出来的 id 追加在后面
            const persistedOrder: string[] = Array.isArray(persistedWs?.order) ? persistedWs.order : []
            const extraOrderIds = persistedOrder.filter((id) => !defaultOrder.includes(id))
            ws.order = [...defaultOrder, ...extraOrderIds]
            ws.mode = persistedWs?.mode || 'standard'
            const firstEnabled = ws.order.find((id: string) => ws.agents?.[id]?.enabled)
            ws.provider = ['bing', 'baidu', 'tavily'].includes(firstEnabled) ? firstEnabled : legacyProvider
          }

          return SettingsSchema.parse(settings)
        },
        skipHydration: true,
      }
    )
  )
)

/**
 * T1: 幂等归一化 webSearch.order
 *
 * - order 始终为「规划优先级（SEARCH_AGENT_PRIORITY_ORDER）+ 用户额外 id」
 * - 这样 T3~T9 新注册 agent 后无需改数据就会自动按优先级插位（DeepSeek → Kimi → 元宝 → Bing/Baidu → ...）
 * - 每次 hydration 后执行一次；没有变化则不写回
 */
function normalizeWebSearchOrder(): void {
  const state = settingsStore.getState()
  const ws = state.extension?.webSearch
  if (!ws) {
    return
  }
  const priority: readonly string[] = defaults.SEARCH_AGENT_PRIORITY_ORDER
  const order: string[] = Array.isArray(ws.order) ? ws.order : []
  const extraIds = order.filter((id) => !priority.includes(id))
  const expectedOrder = [...priority, ...extraIds]
  const sameOrder = order.length === expectedOrder.length && order.every((id, index) => id === expectedOrder[index])
  if (sameOrder) {
    return
  }
  state.setSettings({
    extension: { ...state.extension, webSearch: { ...ws, order: expectedOrder } },
  })
}

let _initSettingsStorePromise: Promise<Settings> | undefined
export const initSettingsStore = async () => {
  if (!_initSettingsStorePromise) {
    _initSettingsStorePromise = new Promise<Settings>((resolve) => {
      const unsub = settingsStore.persist.onFinishHydration((val) => {
        const providers = val?.providers
        const providersCount =
          providers && typeof providers === 'object' && !Array.isArray(providers) ? Object.keys(providers).length : 0
        if (providersCount === 0) {
          log.info(`[CONFIG_DEBUG] onFinishHydration: providersCount=0`)
        }
        normalizeWebSearchOrder()
        unsub()
        resolve(settingsStore.getState())
      })
      settingsStore.persist.rehydrate()
    })
  }

  return await _initSettingsStorePromise
}

settingsStore.subscribe((state, prevState) => {
  // 如果快捷键配置发生变化，需要重新注册快捷键
  if (state.shortcuts !== prevState.shortcuts) {
    platform.ensureShortcutConfig(state.shortcuts)
  }
  // 如果代理配置发生变化，需要重新注册代理
  if (state.proxy !== prevState.proxy) {
    platform.ensureProxyConfig({ proxy: state.proxy })
  }
  // 如果开机自启动配置发生变化，需要重新设置开机自启动
  if (Boolean(state.autoLaunch) !== Boolean(prevState.autoLaunch)) {
    platform.ensureAutoLaunch(state.autoLaunch)
  }
})

export function useSettingsStore<U>(selector: Parameters<typeof useStore<typeof settingsStore, U>>[1]) {
  return useStore<typeof settingsStore, U>(settingsStore, selector)
}

export const useLanguage = () => useSettingsStore((state) => state.language)
export const useTheme = () => useSettingsStore((state) => state.theme)
export const useMcpSettings = () => useSettingsStore((state) => state.mcp)

export const useProviderSettings = (providerId: string) => {
  const providers = useSettingsStore((state) => state.providers)

  const providerSettings = providers?.[providerId]

  const setProviderSettings = (
    val: Partial<ProviderSettings> | ((prev: ProviderSettings | undefined) => Partial<ProviderSettings>)
  ) => {
    settingsStore.setState((currentSettings) => {
      const currentProviderSettings = currentSettings.providers?.[providerId] || {}
      const newProviderSettings = typeof val === 'function' ? val(currentProviderSettings) : val

      return {
        providers: {
          ...(currentSettings.providers || {}),
          [providerId]: {
            ...currentProviderSettings,
            ...newProviderSettings,
          },
        },
      }
    })
  }

  return {
    providerSettings,
    setProviderSettings,
  }
}
