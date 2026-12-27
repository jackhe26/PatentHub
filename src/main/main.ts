/* eslint global-require: off, no-console: off, promise/always-return: off */

/**
 * This module executes inside of electron's main process. You can start
 * electron renderer process from here and communicate with the other processes
 * through IPC.
 *
 * When running `npm run build` or `npm run build:main`, this file is compiled to
 * `./src/main.js` using webpack. This gives us some performance wins.
 */

// ===== DOMMatrix polyfill for pdf-parse - 必须在所有 import 之前执行 =====
// 使用强制方式设置全局变量，确保在任何模块加载前 polyfill 就存在
const DOMMatrixPolyfill = class DOMMatrix {
  a = 1
  b = 0
  c = 0
  d = 1
  e = 0
  f = 0
  m11 = 1
  m12 = 0
  m13 = 0
  m14 = 0
  m21 = 0
  m22 = 1
  m23 = 0
  m24 = 0
  m31 = 0
  m32 = 0
  m33 = 1
  m34 = 0
  m41 = 0
  m42 = 0
  m43 = 0
  m44 = 1
  constructor(input?: string | number[]) {
    if (input && typeof input === 'string') {
      const match = input.match(/matrix\(([^)]+)\)/)
      if (match) {
        const values = match[1].split(',').map(Number)
        if (values.length === 6) {
          this.a = values[0]
          this.b = values[1]
          this.c = values[2]
          this.d = values[3]
          this.e = values[4]
          this.f = values[5]
          this.m11 = values[0]
          this.m12 = values[1]
          this.m21 = values[2]
          this.m22 = values[3]
          this.m41 = values[4]
          this.m42 = values[5]
        }
      }
    }
  }
  multiply() {
    return new DOMMatrixPolyfill()
  }
  translate() {
    return new DOMMatrixPolyfill()
  }
  scale() {
    return new DOMMatrixPolyfill()
  }
  rotate() {
    return new DOMMatrixPolyfill()
  }
  flipX() {
    return new DOMMatrixPolyfill()
  }
  flipY() {
    return new DOMMatrixPolyfill()
  }
  inverse() {
    return new DOMMatrixPolyfill()
  }
  toString() {
    return `matrix(${this.a}, ${this.b}, ${this.c}, ${this.d}, ${this.e}, ${this.f})`
  }
}
// 强制设置到 global 和 globalThis
;(global as any).DOMMatrix = DOMMatrixPolyfill
;(globalThis as any).DOMMatrix = DOMMatrixPolyfill

import './polyfills'

import { app, BrowserWindow, dialog, globalShortcut, ipcMain, Menu, nativeTheme, net, session, shell, Tray } from 'electron'
import electronDebug from 'electron-debug'
import log from 'electron-log/main'
import { autoUpdater } from 'electron-updater'
import os from 'os'
import path from 'path'
import fs from 'fs'

// ========== Windows 7：强制软件渲染 ==========
// Win7 上（尤其是虚拟机/老显卡）D3D11/D3D9 经常不可用，Chromium 的 GPU 进程会因
// EGL 初始化失败直接退出，导致 BrowserWindow 永远不会显示（进程在跑但没窗口）。
// 这里在 app ready 之前关掉 GPU 合成，走软件渲染。
if (process.platform === 'win32') {
  const winMajor = Number(os.release().split('.')[0])
  if (winMajor > 0 && winMajor < 6.2) {
    app.commandLine.appendSwitch('disable-gpu')
    app.commandLine.appendSwitch('disable-gpu-compositing')
    app.commandLine.appendSwitch('disable-direct-composition')
    console.log('[win7] GPU disabled (software rendering)')
  }
}

// ========== Portable版本用户数据目录配置 ==========
// 修复Portable版本PDF预览显示异常问题
// 当运行Portable版本时，Chromium需要用户数据目录才能正确初始化PDF Viewer
if (process.platform === 'win32') {
  // 检测是否是Portable版本（electron-builder会在Portable版本设置此环境变量）
  const portableDir = process.env.PORTABLE_EXECUTABLE_DIR
  if (portableDir) {
    // 将用户数据目录设置为Portable版本同文件夹下的userData目录
    const userDataPath = path.join(portableDir, 'userData')
    app.setPath('userData', userDataPath)
    console.log(`[Portable Mode] User data directory set to: ${userDataPath}`)
  }
}
// @ts-expect-error - source-map-support doesn't have type definitions
import * as sourceMapSupport from 'source-map-support'
import type { ShortcutSetting } from 'src/shared/types'
import * as analystic from './analystic-node'
import * as autoLauncher from './autoLauncher'
import { handleDeepLink } from './deeplinks'
import { parseFile } from './file-parser'
import { AppUpdater, isAutoUpdateEnabled } from './app-updater'
import Locale from './locales'
import * as mcpIpc from './mcp/ipc-stdio-transport'
import MenuBuilder from './menu'
import * as proxy from './proxy'
import {
  delStoreBlob,
  getConfig,
  getSettings,
  getStoreBlob,
  listStoreBlobKeys,
  setStoreBlob,
  store,
} from './store-node'
import * as windowState from './window_state'
import { registerIPCHandlers as registerPdfTranslateIPCHandlers } from './pdf-translate/index.js'
import { registerPDFConvertHandlers } from './pdf-convert/ipc-handlers.js'
import { registerTencentYuanbaoSearchHandler } from './tencent-yuanbao-search.js'
import {
  maybeAutoNavigateToEmbeddedChatbot,
  registerDeepseekChatbotIpc,
  registerDeepseekChatbotProtocol,
  registerDeepseekChatbotScheme,
} from './deepseek-chatbot-window.js'
import { initializeSkillsModule } from './skills'
import { initializeAgentsModule } from './agents'
import { abortAllRunningAgents, getRunningAgentSessions } from './agents/AgentExecutor'

// DeepSeek Chatbot 独立模块：自定义协议必须在 app ready 之前注册（否则页面为 opaque origin，localStorage / IndexedDB 不可用）
registerDeepseekChatbotScheme()

const knowledgeBaseInitPromise = import('./knowledge-base/index.js')
  .then((mod) => mod.getInitPromise())
  .catch((error) => {
    log.error('[KB] Failed to initialize knowledge base during bootstrap:', error)
  })

// 这行代码是解决 Windows 通知的标题和图标不正确的问题，标题会错误显示成 electron.app.Chatbox
// 参考：https://stackoverflow.com/questions/65859634/notification-from-electron-shows-electron-app-electron
if (process.platform === 'win32') {
  app.setAppUserModelId(app.name)
}

const RESOURCES_PATH = app.isPackaged
  ? path.join(process.resourcesPath, 'assets')
  : path.join(__dirname, '../../assets')

const getAssetPath = (...paths: string[]): string => {
  return path.join(RESOURCES_PATH, ...paths)
}

// 开发环境使用 chatbox-dev:// 协议，避免和正式版冲突
const PROTOCOL_SCHEME = process.defaultApp ? 'chatbox-dev' : 'chatbox'

if (process.defaultApp) {
  if (process.argv.length >= 2) {
    app.setAsDefaultProtocolClient(PROTOCOL_SCHEME, process.execPath, [path.resolve(process.argv[1])])
  }
} else {
  app.setAsDefaultProtocolClient(PROTOCOL_SCHEME)
}

console.log(`📱 URL Scheme registered: ${PROTOCOL_SCHEME}://`)

// --------- 全局变量 ---------

let mainWindow: BrowserWindow | null = null
let tray: Tray | null = null
/** 是否已经下载完更新包（未下载完成时忽略 install-update，防止误触发安装） */
let appUpdateDownloaded = false

// --------- 快捷键 ---------

/**
 * 将渲染层的 shortcut 转化成 electron 支持的格式
 * react-hotkeys-hook 的快捷键格式参考： https://react-hotkeys-hook.vercel.app/docs/documentation/useHotkeys/basic-usage#modifiers--special-keys
 * Electron 的快捷键格式参考： https://www.electronjs.org/docs/latest/api/accelerator
 */
function normalizeShortcut(shortcut: string) {
  if (!shortcut) {
    return ''
  }
  let keys = shortcut.split('+')
  keys = keys.map((key) => {
    switch (key) {
      case 'mod':
        return 'CommandOrControl'
      case 'option':
        return 'Alt'
      case 'backquote':
        return '`'
      default:
        return key
    }
  })
  return keys.join('+')
}

/**
 * 检查快捷键是否有效
 * @param shortcut 快捷键字符串
 * @returns 是否为有效的快捷键
 */
function isValidShortcut(shortcut: string): boolean {
  if (!shortcut) {
    return false
  }
  const keys = shortcut.split('+')
  // 检查是否至少包含一个非修饰键
  const hasNonModifier = keys.some((key) => {
    const normalizedKey = key.trim().toLowerCase()
    return ![
      'mod',
      'command',
      'cmd',
      'control',
      'ctrl',
      'commandorcontrol',
      'option',
      'alt',
      'shift',
      'super',
    ].includes(normalizedKey)
  })
  return hasNonModifier
}

function registerShortcuts(shortcutSetting?: ShortcutSetting) {
  if (!shortcutSetting) {
    shortcutSetting = getSettings().shortcuts
  }
  if (!shortcutSetting) {
    return
  }
  try {
    const quickToggle = normalizeShortcut(shortcutSetting.quickToggle)
    if (isValidShortcut(quickToggle)) {
      globalShortcut.register(quickToggle, () => showOrHideWindow())
    }
  } catch (error) {
    log.error('Failed to register shortcut [windowQuickToggle]:', error)
  }
}

function unregisterShortcuts() {
  return globalShortcut.unregisterAll()
}

// --------- Tray 图标 ---------

function createTray() {
  const locale = new Locale()
  let iconPath = getAssetPath('icon.png')
  if (process.platform === 'darwin') {
    // 生成 iconTemplate.png 的命令
    // gm convert -background none ./iconTemplateRawPreview.png -resize 130% -gravity center -extent 512x512 iconTemplateRaw.png
    // gm convert ./iconTemplateRaw.png -colorspace gray -negate -threshold 50% -resize 16x16 -units PixelsPerInch -density 72 iconTemplate.png
    // gm convert ./iconTemplateRaw.png -colorspace gray -negate -threshold 50% -resize 64x64 -units PixelsPerInch -density 144 iconTemplate@2x.png
    iconPath = getAssetPath('iconTemplate.png')
  } else if (process.platform === 'win32') {
    iconPath = getAssetPath('icon.ico')
  }
  tray = new Tray(iconPath)
  const contextMenu = Menu.buildFromTemplate([
    {
      label: locale.t('Show/Hide'),
      click: showOrHideWindow,
      accelerator: getSettings().shortcuts.quickToggle,
    },
    {
      label: locale.t('Exit'),
      click: () => app.quit(),
      accelerator: 'Command+Q',
    },
  ])
  tray.setToolTip('PatentHub')
  tray.setContextMenu(contextMenu)
  tray.on('double-click', showOrHideWindow)
  return tray
}

function ensureTray() {
  if (tray) {
    log.info('tray: already exists')
    return tray
  }
  try {
    createTray()
    log.info('tray: created')
  } catch (e) {
    log.error('tray: failed to create', e)
  }
}

function destroyTray() {
  if (!tray) {
    log.info('tray: skip destroy because it does not exist')
    return
  }
  try {
    tray.destroy()
    tray = null
    log.info('tray: destroyed')
  } catch (e) {
    log.error('tray: failed to destroy', e)
  }
}

// --------- 开发模式 ---------

if (process.env.NODE_ENV === 'production') {
  sourceMapSupport.install()
}

const isDebug = process.env.NODE_ENV === 'development' || process.env.DEBUG_PROD === 'true'

if (isDebug) {
  electronDebug()
}

// const installExtensions = async () => {
//     const installer = require('electron-devtools-installer')
//     const forceDownload = !!process.env.UPGRADE_EXTENSIONS
//     const extensions = ['REACT_DEVELOPER_TOOLS']

//     return installer
//         .default(
//             extensions.map((name) => installer[name]),
//             forceDownload
//         )
//         .catch(console.log)
// }

// --------- 窗口管理 ---------

// --------- Agent 任务运行中时的关窗/退出保护 ---------

/** 用户已确认「停止任务并退出」，此时放行关闭与退出 */
let forceQuitConfirmed = false
/** 防止确认弹窗被重复弹出（关窗 + before-quit 可能同时触发） */
let closeGuardDialogOpen = false

/**
 * Agent 任务运行中时的关窗/退出二次确认弹窗
 *
 * 行为：
 * - 「继续等待（不关闭）」：默认选项，取消本次关闭，等任务跑完再关
 * - 「最小化到托盘（后台继续运行）」：隐藏窗口，任务继续在后台执行，可从托盘重新打开
 * - 「停止任务并退出」：中止所有正在运行的 Agent 任务，然后退出应用
 */
async function confirmCloseWhileAgentRunning(): Promise<void> {
  if (closeGuardDialogOpen) {
    return
  }
  closeGuardDialogOpen = true
  try {
    const runningSessions = getRunningAgentSessions()
    const win = mainWindow && !mainWindow.isDestroyed() ? mainWindow : null
    const options: Electron.MessageBoxOptions = {
      type: 'warning',
      noLink: true,
      title: 'Agent 任务正在运行',
      message:
        runningSessions.length > 1
          ? `当前有 ${runningSessions.length} 个 Agent 任务正在执行`
          : '当前有 Agent 任务正在执行',
      detail: '现在关闭会中断正在执行的任务（可能正在读写文件或执行命令）。\n\n' + '建议等待任务执行完毕后再关闭窗口。',
      buttons: ['继续等待（不关闭）', '最小化到托盘（后台继续运行）', '停止任务并退出'],
      defaultId: 0,
      cancelId: 0,
    }

    const { response } = win ? await dialog.showMessageBox(win, options) : await dialog.showMessageBox(options)

    if (response === 1) {
      // 隐藏到托盘：窗口消失但应用与任务继续运行
      win?.hide()
      log.info('close-guard: window hidden to tray, agent tasks keep running')
    } else if (response === 2) {
      const aborted = abortAllRunningAgents()
      log.warn('close-guard: user chose to stop agent tasks and exit:', aborted.join(', '))
      forceQuitConfirmed = true
      closeGuardDialogOpen = false
      app.quit()
      return
    } else {
      log.info('close-guard: close cancelled by user, agent tasks keep running')
    }
  } catch (e) {
    log.error('close-guard: failed to show confirm dialog', e)
  } finally {
    closeGuardDialogOpen = false
  }
}

async function createWindow() {
  if (isDebug) {
    // 不在安装 DEBUG 浏览器插件。可能不兼容，所以不如直接在网页里debug
    // await installExtensions()
  }

  const [state] = windowState.getState()

  mainWindow = new BrowserWindow({
    show: false,
    // remove the default titlebar
    titleBarStyle: 'hidden',
    // expose window controlls in Windows/Linux
    frame: false,
    trafficLightPosition: { x: 10, y: 16 },
    width: state.width,
    height: state.height,
    x: state.x,
    y: state.y,
    minWidth: windowState.minWidth,
    minHeight: windowState.minHeight,
    icon: getAssetPath('icon.png'),
    webPreferences: {
      spellcheck: true,
      webSecurity: false, // 其中一个作用是解决跨域问题
      allowRunningInsecureContent: false,
      preload: app.isPackaged
        ? path.join(__dirname, '../preload/index.js')
        : path.join(__dirname, '../../out/preload/index.js'),
    },
  })

  // Load the local URL for development or the local
  // html file for production
  if (!app.isPackaged && process.env['ELECTRON_RENDERER_URL']) {
    mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    mainWindow.loadFile(path.join(__dirname, '../renderer/index.html'))
  }

  mainWindow.on('ready-to-show', () => {
    if (!mainWindow) {
      throw new Error('"mainWindow" is not defined')
    }
    if (process.env.START_MINIMIZED) {
      mainWindow.minimize()
    } else {
      if (state.mode === windowState.WindowMode.Maximized) {
        mainWindow.maximize()
      }
      if (state.mode === windowState.WindowMode.Fullscreen) {
        mainWindow.setFullScreen(true)
      }
      mainWindow.show()
    }
  })

  // 窗口关闭时保存窗口大小与位置
  mainWindow.on('close', (event) => {
    if (mainWindow) {
      windowState.saveState(mainWindow)
    }

    // Agent 任务运行中时，阻止直接关闭窗口，先弹窗提醒
    // （用户可选择：继续等待 / 最小化到托盘继续运行 / 停止任务并退出）
    if (!forceQuitConfirmed && getRunningAgentSessions().length > 0) {
      event.preventDefault()
      void confirmCloseWhileAgentRunning()
    }
  })

  mainWindow.on('closed', () => {
    mainWindow = null
  })

  // Send maximized state changes to renderer
  mainWindow.on('maximize', () => {
    mainWindow?.webContents.send('window:maximized-changed', true)
  })

  mainWindow.on('unmaximize', () => {
    mainWindow?.webContents.send('window:maximized-changed', false)
  })

  mainWindow.on('focus', () => {
    mainWindow?.webContents.send('window:focused')
  })

  const menuBuilder = new MenuBuilder(mainWindow)
  menuBuilder.buildMenu()

  // Open urls in the user's browser
  mainWindow.webContents.setWindowOpenHandler((edata) => {
    shell.openExternal(edata.url)
    return { action: 'deny' }
  })

  // 隐藏 Windows, Linux 应用顶部的菜单栏
  // https://www.computerhope.com/jargon/m/menubar.htm
  mainWindow.setMenuBarVisibility(false)

  // 网络问题
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    callback({
      responseHeaders: {
        ...details.responseHeaders,
        // 'Content-Security-Policy': ['default-src \'self\'']
        // 'Content-Security-Policy': ['*'], // 为了支持代理
      },
    })
  })

  // 监听系统主题更新
  nativeTheme.on('updated', () => {
    mainWindow?.webContents.send('system-theme-updated')
  })

  return mainWindow
}

async function showOrHideWindow() {
  if (!mainWindow) {
    await createWindow()
    return
  }
  if (mainWindow.isMinimized()) {
    mainWindow.restore()
    mainWindow.focus()
    mainWindow.webContents.send('window-show')
  } else if (mainWindow?.isFocused()) {
    // 解决MacOS全屏下隐藏将黑屏的问题
    if (mainWindow.isFullScreen()) {
      mainWindow.setFullScreen(false)
    }
    mainWindow.hide()
    // mainWindow.minimize()
  } else {
    // 解决MacOS下无法聚焦的问题
    mainWindow.hide()
    mainWindow.show()
    mainWindow.focus()
    // 解决MacOS全屏下无法聚焦的问题
    mainWindow.webContents.send('window-show')
  }
}

// --------- 应用管理 ---------

const gotTheLock = app.requestSingleInstanceLock()

if (!gotTheLock) {
  app.quit()
} else {
  app.on('second-instance', async (event, commandLine, workingDirectory) => {
    // on windows and linux, the deep link is passed in the command line
    const url = commandLine.find((arg) => arg.startsWith('chatbox://') || arg.startsWith('chatbox-dev://'))

    if (url) {
      // Deep Link 场景：总是显示并聚焦窗口
      if (!mainWindow) {
        // 窗口未创建，立即创建
        await createWindow()
      }

      if (mainWindow) {
        if (mainWindow.isMinimized()) {
          mainWindow.restore()
        }
        mainWindow.show()
        mainWindow.focus()

        // 确保窗口加载完成后再处理 Deep Link
        if (mainWindow.webContents.isLoading()) {
          mainWindow.webContents.once('did-finish-load', () => {
            if (mainWindow) {
              handleDeepLink(mainWindow, url)
            }
          })
        } else {
          handleDeepLink(mainWindow, url)
        }
      }
    } else {
      // 非 Deep Link 场景：切换显示/隐藏
      await showOrHideWindow()
    }
  })

  app.on('window-all-closed', () => {
    // Respect the OSX convention of having the application in memory even
    // after all windows have been closed
    // if (process.platform !== 'darwin') {
    //     app.quit()
    // }
  })

  app
    .whenReady()
    .then(async () => {
      await cleanupTempUploads()
      await knowledgeBaseInitPromise
      await createWindow()
      ensureTray()
      // Remove this if your app does not use auto updates
      // eslint-disable-next-line
      new AppUpdater(() => {
        appUpdateDownloaded = true
        mainWindow?.webContents.send('update-downloaded', {})
      })

      // 处理启动时的 Deep Link (Windows/Linux)
      // macOS 会通过 open-url 事件处理，不需要在这里处理
      if (process.platform !== 'darwin') {
        const url = process.argv.find((arg) => arg.startsWith('chatbox://') || arg.startsWith('chatbox-dev://'))
        if (url && mainWindow) {
          // 确保窗口加载完成后再处理 Deep Link
          if (mainWindow.webContents.isLoading()) {
            mainWindow.webContents.once('did-finish-load', () => {
              if (mainWindow) {
                handleDeepLink(mainWindow, url)
              }
            })
          } else {
            handleDeepLink(mainWindow, url)
          }
        }
      }
      app.on('activate', () => {
        // On macOS it's common to re-create a window in the app when the
        // dock icon is clicked and there are no other windows open.
        if (mainWindow === null) {
          createWindow()
        }
        if (mainWindow && !mainWindow.isVisible()) {
          mainWindow.show()
          mainWindow.focus()
        }
      })
      // 监听窗口大小位置变化的代码，很大程度参考了 VSCODE 的实现 /Users/benn/Documents/w/vscode/src/vs/platform/windows/electron-main/windowsStateHandler.ts
      // When a window looses focus, save all windows state. This allows to
      // prevent loss of window-state data when OS is restarted without properly
      // shutting down the application (https://github.com/microsoft/vscode/issues/87171)
      app.on('browser-window-blur', () => {
        if (mainWindow) {
          windowState.saveState(mainWindow)
        }
      })
      registerShortcuts()
      proxy.init()
      registerPdfTranslateIPCHandlers()
      registerPDFConvertHandlers()
      // T4: 腾讯云「元宝搜索」(wsa) —— TC3 签名在主进程完成
      registerTencentYuanbaoSearchHandler()
      // DeepSeek Chatbot 独立模块：patenthub-chatbot:// 静态产物协议 + 侧边栏入口 IPC
      registerDeepseekChatbotProtocol()
      registerDeepseekChatbotIpc()
      maybeAutoNavigateToEmbeddedChatbot(mainWindow)

      // Initialize Skills & Agents modules（Windows 7 上数据库不可用时会自动降级）
      try {
        await initializeSkillsModule()
      } catch (e) {
        log.error('[Skills] 初始化失败，继续以无 skills 模式运行:', e)
      }
      try {
        initializeAgentsModule()
      } catch (e) {
        log.error('[Agents] 初始化失败，继续以无 agents 模式运行:', e)
      }

      app.on('will-quit', () => {
        try {
          unregisterShortcuts()
        } catch (e) {
          log.error('shortcut: failed to unregister', e)
        }
        mcpIpc.closeAllTransports()
        destroyTray()
      })
      app.on('before-quit', (event) => {
        // Agent 任务运行中时，阻止直接退出应用（托盘 Exit / Cmd+Q / 重启），先弹窗提醒
        if (!forceQuitConfirmed && getRunningAgentSessions().length > 0) {
          event.preventDefault()
          void confirmCloseWhileAgentRunning()
          return
        }
        destroyTray()
      })
    })
    .catch(console.log)
}

// macos uses this event to handle deep links
app.on('open-url', async (_event, url) => {
  if (!mainWindow) {
    // 窗口未创建，立即创建
    await createWindow()
  }

  if (mainWindow) {
    if (mainWindow.isMinimized()) {
      mainWindow.restore()
    }
    mainWindow.show()
    mainWindow.focus()

    // 确保窗口加载完成后再处理 Deep Link
    if (mainWindow.webContents.isLoading()) {
      mainWindow.webContents.once('did-finish-load', () => {
        if (mainWindow) {
          handleDeepLink(mainWindow, url)
        }
      })
    } else {
      handleDeepLink(mainWindow, url)
    }
  }
})

// --------- IPC 监听 ---------

ipcMain.handle('getStoreValue', (event, key) => {
  return store.get(key)
})
ipcMain.handle('setStoreValue', (event, key, dataJson) => {
  // 仅在传输层用 JSON 序列化，存储层用原生数据，避免存储层 JSON 损坏后无法自动处理的情况
  const data = JSON.parse(dataJson)
  return store.set(key, data)
})
ipcMain.handle('delStoreValue', (event, key) => {
  return store.delete(key)
})
ipcMain.handle('getAllStoreValues', (event) => {
  return JSON.stringify(store.store)
})
ipcMain.handle('setAllStoreValues', (event, dataJson) => {
  const data = JSON.parse(dataJson)
  store.store = { ...store.store, ...data }
})

ipcMain.handle('getStoreBlob', async (event, key) => {
  return getStoreBlob(key)
})
ipcMain.handle('setStoreBlob', async (event, key, value: string) => {
  return setStoreBlob(key, value)
})
ipcMain.handle('delStoreBlob', async (event, key) => {
  return delStoreBlob(key)
})
ipcMain.handle('listStoreBlobKeys', async (event) => {
  return listStoreBlobKeys()
})

ipcMain.handle('getVersion', () => {
  return app.getVersion()
})
ipcMain.handle('getPlatform', () => {
  return process.platform
})
ipcMain.handle('getArch', () => {
  return process.arch
})
ipcMain.handle('getHostname', () => {
  return os.hostname()
})
ipcMain.handle('getDeviceName', () => {
  if (process.platform === 'darwin') {
    try {
      const { execSync } = require('child_process')
      const computerName = execSync('scutil --get ComputerName', { encoding: 'utf8' }).trim()
      return computerName || os.hostname()
    } catch (error) {
      return os.hostname()
    }
  } else if (process.platform === 'win32') {
    return process.env.COMPUTERNAME || os.hostname()
  } else {
    return os.hostname()
  }
})
ipcMain.handle('getLocale', () => {
  try {
    return app.getLocale()
  } catch (e: any) {
    return ''
  }
})
ipcMain.handle('openLink', (event, link) => {
  return shell.openExternal(link)
})
ipcMain.handle('ensureShortcutConfig', (event, json) => {
  const config: ShortcutSetting = JSON.parse(json)
  unregisterShortcuts()
  registerShortcuts(config)
})

ipcMain.handle('shouldUseDarkColors', () => nativeTheme.shouldUseDarkColors)

ipcMain.handle('ensureProxy', (event, json) => {
  const config: { proxy?: string } = JSON.parse(json)
  proxy.ensure(config.proxy)
})

ipcMain.handle('relaunch', () => {
  app.relaunch()
  app.quit()
})

ipcMain.handle('analysticTrackingEvent', (event, dataJson) => {
  const data = JSON.parse(dataJson)
  analystic.event(data.name, data.params).catch((e) => {
    log.error('analystic_tracking_event', e)
  })
})

ipcMain.handle('getConfig', (event) => {
  return getConfig()
})

ipcMain.handle('getSettings', (event) => {
  return getSettings()
})

ipcMain.handle('shouldShowAboutDialogWhenStartUp', (event) => {
  const currentVersion = app.getVersion()
  if (store.get('lastShownAboutDialogVersion', '') === currentVersion) {
    return false
  }
  store.set('lastShownAboutDialogVersion', currentVersion)
  return true
})

ipcMain.handle('appLog', (event, dataJson) => {
  const data: { level: string; message: string } = JSON.parse(dataJson)
  data.message = 'APP_LOG: ' + data.message
  switch (data.level) {
    case 'info':
      log.info(data.message)
      break
    case 'error':
      log.error(data.message)
      break
    default:
      log.info(data.message)
  }
})

ipcMain.handle('exportLogs', async () => {
  try {
    const fs = await import('fs/promises')
    const logPath = log.transports.file.getFile()?.path
    if (!logPath) {
      return ''
    }
    const content = await fs.readFile(logPath, 'utf-8')
    return content
  } catch (error) {
    log.error('Failed to export logs:', error)
    return ''
  }
})

ipcMain.handle('clearLogs', async () => {
  try {
    const fs = await import('fs/promises')
    const logPath = log.transports.file.getFile()?.path
    if (logPath) {
      await fs.writeFile(logPath, '', 'utf-8')
    }
  } catch (error) {
    log.error('Failed to clear logs:', error)
  }
})

ipcMain.handle('ensureAutoLaunch', (event, enable: boolean) => {
  if (isDebug) {
    log.info('ensureAutoLaunch: skip by debug mode')
    return
  }
  return autoLauncher.ensure(enable)
})

ipcMain.handle('parseFileLocally', async (event, dataJSON: string) => {
  const params: { filePath: string } = JSON.parse(dataJSON)
  try {
    const data = await parseFile(params.filePath)
    return JSON.stringify({ text: data, isSupported: true })
  } catch (e) {
    // 返回详细的错误信息
    const error = e instanceof Error ? e : new Error(String(e))
    const errorMessage = error.message || '未知错误'
    const errorStack = error.stack || ''

    // 直接使用错误消息，因为 file-parser.ts 已经抛出了详细的错误信息
    // 格式为 "解析器名称 解析失败: 具体原因"
    let detailedReason = errorMessage

    // 如果错误消息不够详细，添加额外的分析
    if (
      !errorMessage.includes('解析失败') &&
      !errorMessage.includes('Failed') &&
      !errorMessage.includes('无法加载模块')
    ) {
      // 检查是否是特定的库加载失败
      if (errorMessage.includes('Cannot find module') || errorMessage.includes('MODULE_NOT_FOUND')) {
        if (errorMessage.includes('officeparser')) {
          detailedReason = 'officeparser 库未正确加载，请检查打包配置'
        } else if (errorMessage.includes('pdf-parse') || errorMessage.includes('pdf-parse-2')) {
          detailedReason = 'pdf-parse 库未正确加载，请检查打包配置'
        } else if (errorMessage.includes('epub')) {
          detailedReason = 'epub 库未正确加载，请检查打包配置'
        } else {
          detailedReason = `缺少依赖模块: ${errorMessage}`
        }
      } else if (errorMessage.includes('ENOENT') || errorMessage.includes('no such file')) {
        detailedReason = '文件不存在或路径错误'
      } else if (errorMessage.includes('permission') || errorMessage.includes('EACCES')) {
        detailedReason = '没有文件读取权限'
      } else if (errorMessage.includes('out of memory') || errorMessage.includes('heap')) {
        detailedReason = '文件过大，内存不足'
      } else if (errorMessage.includes('Invalid') || errorMessage.includes('corrupt')) {
        detailedReason = '文件格式无效或已损坏'
      }
    }

    // 添加更多调试信息到错误消息中（帮助用户排查问题）
    const debugInfo = `\n\n【调试信息】\n- app.getAppPath(): ${app.getAppPath()}\n- app.isPackaged: ${app.isPackaged}\n- PORTABLE_EXECUTABLE_DIR: ${process.env.PORTABLE_EXECUTABLE_DIR || '未设置'}\n- process.resourcesPath: ${process.resourcesPath}`

    // 如果是模块加载失败，添加调试信息
    if (errorMessage.includes('无法加载模块') || errorMessage.includes('Failed to load')) {
      detailedReason = detailedReason + debugInfo
    }

    console.error('[parseFileLocally] Error:', error.message, '\nStack:', errorStack)

    return JSON.stringify({
      isSupported: false,
      error: detailedReason,
      rawError: errorMessage,
    })
  }
})

// 处理拖拽上传文件（无 file.path）：写临时文件后复用本地解析。返回 tempPath 供 PDF 预览使用。
ipcMain.handle('parseFileByContent', async (_event, payload: { name: string; content: ArrayBuffer | Uint8Array }) => {
  const tempDir = path.join(os.tmpdir(), 'chatbox-uploads')
  try {
    await fs.promises.mkdir(tempDir, { recursive: true })
    // 保留原扩展名，让 parseFile 走对应的解析分支（PDF/Office/Epub 等）
    const safeName = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}-${path.basename(payload.name)}`
    const tempPath = path.join(tempDir, safeName)
    const buffer = payload.content instanceof Uint8Array ? payload.content : new Uint8Array(payload.content)
    await fs.promises.writeFile(tempPath, buffer)
    const data = await parseFile(tempPath)
    return JSON.stringify({ text: data, isSupported: true, tempPath })
  } catch (err: any) {
    log.error('[parseFileByContent] failed:', err)
    return JSON.stringify({
      text: '',
      isSupported: false,
      error: err?.message || '文件解析失败',
      rawError: err?.stack,
    })
  }
})

// T26: 图片搜索图片下载 —— 主进程拉取外链 + 另存为对话框
// （渲染进程直链下载会被跨域 / 防盗链 / Electron 忽略 download 属性影响；主进程 net.fetch 还能走用户代理配置）
ipcMain.handle('downloadImageToFile', async (_event, payload: { url: string; filename?: string }) => {
  try {
    const url = String(payload?.url || '')
    if (!/^https?:\/\//i.test(url)) {
      return JSON.stringify({ success: false, error: '无效的图片地址' })
    }
    const res = await net.fetch(url)
    if (!res.ok) {
      const expired = res.status === 410 || res.status === 404
      return JSON.stringify({
        success: false,
        error: `图片下载失败（HTTP ${res.status}）${expired ? '：临时链接已过期，请重新搜索' : ''}`,
      })
    }
    const contentType = (res.headers.get('content-type') || '').split(';')[0].trim()
    if (!contentType.startsWith('image/')) {
      return JSON.stringify({ success: false, error: `返回内容不是图片（${contentType || 'unknown'}）` })
    }
    const buffer = Buffer.from(await res.arrayBuffer())
    const rawExt = contentType.split('/')[1]?.split('+')[0] || 'png'
    const ext = rawExt === 'jpeg' ? 'jpg' : rawExt
    const safeBase =
      String(payload?.filename || 'image')
        .replace(/[\\/:*?"<>|\r\n]+/g, '_')
        .trim()
        .slice(0, 60) || 'image'
    const owner = BrowserWindow.getFocusedWindow() ?? mainWindow ?? undefined
    const dialogOptions = {
      title: '保存图片',
      defaultPath: path.join(app.getPath('downloads'), `${safeBase}.${ext}`),
      filters: [
        { name: 'Image', extensions: [ext] },
        { name: 'All Files', extensions: ['*'] },
      ],
    }
    const result = owner ? await dialog.showSaveDialog(owner, dialogOptions) : await dialog.showSaveDialog(dialogOptions)
    if (result.canceled || !result.filePath) {
      return JSON.stringify({ success: false, canceled: true })
    }
    await fs.promises.writeFile(result.filePath, new Uint8Array(buffer))
    log.info('[downloadImageToFile] saved:', result.filePath)
    return JSON.stringify({ success: true, path: result.filePath })
  } catch (err: any) {
    log.error('[downloadImageToFile] failed:', err)
    return JSON.stringify({ success: false, error: err?.message || '图片下载失败' })
  }
})

// T21: 读取本地文件为 base64（发送时兜底：附件只有 providerFileId 而当前模型用不了 file_id 时，渲染进程用 Kimi 平台重新抽取文本）
ipcMain.handle('readFileBase64', async (_event, filePath: string) => {
  try {
    const buffer = await fs.promises.readFile(filePath)
    return JSON.stringify({ success: true, base64: buffer.toString('base64'), size: buffer.length })
  } catch (err: any) {
    log.error('[readFileBase64] failed:', err)
    return JSON.stringify({ success: false, error: err?.message || '读取文件失败' })
  }
})

// 仅为 PDF 预览写临时文件（供已缓存文件/拖拽场景使用，不做重新解析），返回 tempPath
ipcMain.handle('writeFileForPreview', async (_event, payload: { name: string; content: ArrayBuffer | Uint8Array }) => {
  const tempDir = path.join(os.tmpdir(), 'chatbox-uploads')
  try {
    await fs.promises.mkdir(tempDir, { recursive: true })
    const safeName = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}-${path.basename(payload.name)}`
    const tempPath = path.join(tempDir, safeName)
    const buffer = payload.content instanceof Uint8Array ? payload.content : new Uint8Array(payload.content)
    await fs.promises.writeFile(tempPath, buffer)
    return JSON.stringify({ tempPath })
  } catch (err: any) {
    log.error('[writeFileForPreview] failed:', err)
    return JSON.stringify({ tempPath: '' })
  }
})
// 启动时清理超过 24 小时的临时上传文件，避免拖拽文件累积占用磁盘
async function cleanupTempUploads() {
  const tempDir = path.join(os.tmpdir(), 'chatbox-uploads')
  try {
    if (!fs.existsSync(tempDir)) return
    const files = await fs.promises.readdir(tempDir)
    const now = Date.now()
    await Promise.all(
      files.map(async (f) => {
        const fp = path.join(tempDir, f)
        const st = await fs.promises.stat(fp)
        if (now - st.mtimeMs > 24 * 60 * 60 * 1000) {
          await fs.promises.unlink(fp).catch(() => {})
        }
      })
    )
  } catch (err) {
    log.warn('cleanupTempUploads failed:', err)
  }
}
ipcMain.handle('parseUrl', async (event, url: string) => {
  // const result = await readability(url, { maxLength: 1000 })
  // const key = 'parseUrl-' + uuidv4()
  // await setStoreBlob(key, result.text)
  // return JSON.stringify({ key, title: result.title })
  return JSON.stringify({ key: '', title: '' })
})

ipcMain.handle('isFullscreen', () => {
  return mainWindow?.isFullScreen() || false
})

ipcMain.handle('setFullscreen', (event, enable: boolean) => {
  if (!mainWindow) {
    return
  }
  if (enable) {
    mainWindow.setFullScreen(true)
  } else {
    // 解决MacOS全屏下隐藏将黑屏的问题
    if (mainWindow.isFullScreen()) {
      mainWindow.setFullScreen(false)
    }
    mainWindow.hide()
  }
})

ipcMain.handle('install-update', () => {
  // 未配置自家更新源、或尚未下载完更新包时，直接忽略
  // （历史上更新源指向 Chatbox，误点会触发 Chatbox 的安装包）
  if (!isAutoUpdateEnabled || !appUpdateDownloaded) {
    return
  }
  autoUpdater.quitAndInstall()
})

ipcMain.handle('switch-theme', (event, theme: 'dark' | 'light') => {
  if (!mainWindow || process.platform !== 'darwin' || typeof mainWindow.setTitleBarOverlay !== 'function') {
    return
  }
  mainWindow.setTitleBarOverlay({
    color: theme === 'dark' ? '#282828' : 'white',
    symbolColor: theme === 'dark' ? 'white' : 'black',
  })
})

ipcMain.handle('window:minimize', () => {
  mainWindow?.minimize()
})

let savedBounds: { x: number; y: number; width: number; height: number } | null = null
let fallbackMaximized = false

ipcMain.handle('window:maximize', () => {
  if (!mainWindow) return
  // Save current bounds before attempting maximize
  savedBounds = mainWindow.getBounds()
  mainWindow.maximize()
  // Electron 26.x 已知问题：窗口未显示时 maximize() 可能静默失败
  // 50ms 后检查是否真的最大化
  setTimeout(() => {
    if (mainWindow && !mainWindow.isMaximized()) {
      console.warn('[window:maximize] maximize() failed, using setBounds fallback')
      const { screen } = require('electron')
      const display = screen.getPrimaryDisplay()
      const workArea = display.workArea
      mainWindow.setBounds({
        x: workArea.x,
        y: workArea.y,
        width: workArea.width,
        height: workArea.height,
      })
      fallbackMaximized = true
      mainWindow.webContents.send('window:maximized-changed', true)
    }
  }, 50)
})

ipcMain.handle('window:unmaximize', () => {
  if (!mainWindow) return
  if (fallbackMaximized && savedBounds) {
    mainWindow.setBounds(savedBounds)
    fallbackMaximized = false
    mainWindow.webContents.send('window:maximized-changed', false)
  } else {
    mainWindow.unmaximize()
  }
})

ipcMain.handle('window:close', () => {
  mainWindow?.close()
})

ipcMain.handle('window:is-maximized', () => {
  return mainWindow?.isMaximized()
})
