/**
 * DeepSeek Chatbot 独立模块的 Electron 宿主
 *
 * - 自定义协议 patenthub-chatbot://：给模块一个独立 origin（localStorage / IndexedDB 与主应用隔离），
 *   从 deepseek-chatbot/dist 读取静态产物
 * - 单例窗口：侧边栏入口点击 → IPC 'deepseek-chatbot:open' → 打开/聚焦窗口
 * - 开发时可设 DEEPSEEK_CHATBOT_DEV_URL=http://localhost:8090 直接加载模块的 vite dev server（有 HMR）
 *
 * 注意：registerSchemesAsPrivileged 必须在 app ready 之前调用（见 main.ts 顶部调用处）
 */
import { app, BrowserWindow, ipcMain, protocol } from 'electron'
import log from 'electron-log/main'
import fs from 'fs'
import path from 'path'

export const DEEPSEEK_CHATBOT_SCHEME = 'patenthub-chatbot'
export const DEEPSEEK_CHATBOT_OPEN_CHANNEL = 'deepseek-chatbot:open'

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.map': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
}

const MISSING_DIST_HTML = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8" /><title>DeepSeek Chatbot</title></head>
<body style="font-family: system-ui, 'Microsoft YaHei', sans-serif; padding: 32px; line-height: 1.8">
<h2>DeepSeek Chatbot 模块尚未构建</h2>
<p>请先执行：</p>
<pre style="background:#f5f6f8;padding:12px;border-radius:8px">pnpm run chatbot:build</pre>
<p>构建完成后重新点击侧边栏「DeepSeek 对话」入口，或重启应用。</p>
</body></html>`

let chatbotWindow: BrowserWindow | null = null

/** 必须在 app ready 之前调用：把自定义协议注册为「标准 + 安全」协议，否则页面是 opaque origin（IndexedDB 不可用） */
export function registerDeepseekChatbotScheme(): void {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: DEEPSEEK_CHATBOT_SCHEME,
      privileges: {
        standard: true,
        secure: true,
        supportFetchAPI: true,
        corsEnabled: true,
        stream: true,
      },
    },
  ])
}

function resolveChatbotDistDir(): string {
  if (app.isPackaged) {
    return path.join(process.resourcesPath, 'deepseek-chatbot')
  }
  // 开发时 __dirname = <repo>/out/main → 上两级回到仓库根
  return path.resolve(__dirname, '../../deepseek-chatbot/dist')
}

function contentTypeFor(filePath: string): string {
  return MIME_TYPES[path.extname(filePath).toLowerCase()] || 'application/octet-stream'
}

function resolveRequestFile(distDir: string, requestUrl: string): string | null {
  let pathname = '/index.html'
  try {
    const url = new URL(requestUrl)
    pathname = decodeURIComponent(url.pathname || '/')
  } catch {
    // 非法 URL：按根路径处理
  }
  if (!pathname || pathname === '/') pathname = '/index.html'

  const root = path.normalize(distDir)
  const target = path.normalize(path.join(root, pathname))
  // 防路径穿越：目标必须仍在 dist 目录内
  if (target !== root && !target.startsWith(root + path.sep)) return null
  return target
}

async function readFileOrNull(filePath: string): Promise<Buffer | null> {
  try {
    return await fs.promises.readFile(filePath)
  } catch {
    return null
  }
}

/** app ready 之后调用：注册 protocol handler，从 dist 目录提供静态文件 */
export function registerDeepseekChatbotProtocol(): void {
  protocol.handle(DEEPSEEK_CHATBOT_SCHEME, async (request) => {
    const distDir = resolveChatbotDistDir()
    const indexFile = path.join(distDir, 'index.html')

    if (!fs.existsSync(indexFile)) {
      log.warn(`[deepseek-chatbot] dist not found: ${distDir}`)
      return new Response(MISSING_DIST_HTML, {
        status: 200,
        headers: { 'content-type': 'text/html; charset=utf-8' },
      })
    }

    const target = resolveRequestFile(distDir, request.url)
    if (!target) {
      return new Response('Forbidden', { status: 403 })
    }

    const data = await readFileOrNull(target)
    if (data) {
      return new Response(new Uint8Array(data), {
        status: 200,
        headers: { 'content-type': contentTypeFor(target), 'cache-control': 'no-cache' },
      })
    }

    // 无扩展名的路径回退到 index.html（静态单页兜底）
    if (!path.extname(target)) {
      const html = await readFileOrNull(indexFile)
      if (html) {
        return new Response(new Uint8Array(html), {
          status: 200,
          headers: { 'content-type': MIME_TYPES['.html'], 'cache-control': 'no-cache' },
        })
      }
    }

    return new Response('Not Found', { status: 404 })
  })
}

export function openDeepseekChatbotWindow(): void {
  if (chatbotWindow && !chatbotWindow.isDestroyed()) {
    if (chatbotWindow.isMinimized()) chatbotWindow.restore()
    chatbotWindow.show()
    chatbotWindow.focus()
    return
  }

  chatbotWindow = new BrowserWindow({
    width: 1280,
    height: 860,
    minWidth: 960,
    minHeight: 640,
    show: false,
    title: 'DeepSeek Chatbot',
    autoHideMenuBar: true,
    webPreferences: {
      spellcheck: true,
      // 与主窗口一致：模块在渲染进程直连 https://api.deepseek.com，需要放开跨域
      webSecurity: false,
    },
  })

  chatbotWindow.once('ready-to-show', () => {
    chatbotWindow?.show()
  })

  chatbotWindow.webContents.on('did-finish-load', async () => {
    log.info('[deepseek-chatbot] window loaded')
    // 自检：确认模块页面真的挂载了（避免只加载了空 HTML 却以为成功）
    try {
      const probe = await chatbotWindow?.webContents.executeJavaScript(
        `JSON.stringify({
          title: document.title,
          rootChildren: document.getElementById("root")?.childElementCount ?? 0,
          localStorage: (() => { try { localStorage.setItem("__probe", "1"); const ok = localStorage.getItem("__probe") === "1"; localStorage.removeItem("__probe"); return ok } catch (e) { return String(e) } })(),
          indexedDB: typeof indexedDB
        })`
      )
      log.info(`[deepseek-chatbot] renderer probe: ${probe}`)
    } catch (error) {
      log.warn('[deepseek-chatbot] renderer probe failed:', error)
    }

    // 验证用（仅开发态，DEEPSEEK_CHATBOT_VERIFY_PANEL=1）：
    // 选中一个有搜索结果的会话 → 点搜索胶囊 → 断言右侧「搜索结果」面板打开且宽度 504 / 中间无内联卡片；再点 × 关闭
    if (!app.isPackaged && process.env.DEEPSEEK_CHATBOT_VERIFY_PANEL === '1') {
      setTimeout(async () => {
        try {
          const result = await chatbotWindow?.webContents.executeJavaScript(
            `(async () => {
              const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
              const out = {};
              const items = Array.from(document.querySelectorAll('.conversation-item'));
              out.conversationCount = items.length;
              let pill = null;
              let maxFileIcons = 0;
              let brokenFileIcons = 0;
              for (const item of items.slice(0, 6)) {
                item.click();
                await sleep(700);
                const iconImgs = Array.from(document.querySelectorAll('img.file-type-icon'));
                if (iconImgs.length > maxFileIcons) {
                  maxFileIcons = iconImgs.length;
                  brokenFileIcons = iconImgs.filter((img) => !img.complete || img.naturalWidth === 0).length;
                }
                pill = document.querySelector('[data-deepseek-search-pill]');
                if (pill) break;
              }
              out.fileTypeIcons = maxFileIcons;
              out.brokenFileTypeIcons = brokenFileIcons;
              out.hasSearchPill = Boolean(pill);
              out.inlineGridBeforeClick = Boolean(document.querySelector('.search-grid'));
              out.thinkingOpen = Boolean(document.querySelector('.thinking-steps'));
              out.thinkingBullets = document.querySelectorAll('.step-bullet').length;
              out.stepSearchRows = document.querySelectorAll('.step-search').length;
              out.stepFetchRows = document.querySelectorAll('.step-fetch').length;
              out.searchRowTexts = Array.from(document.querySelectorAll('.step-search')).map((el) =>
                (el.textContent || '').trim()
              );
              out.fetchRowTexts = Array.from(document.querySelectorAll('.step-fetch')).map((el) =>
                (el.textContent || '').trim().slice(0, 80)
              );
              out.zeroSearchRows = Array.from(document.querySelectorAll('.step-search')).filter((el) =>
                (el.textContent || '').includes('到 0 个网页')
              ).length;
              out.stepLinks = document.querySelectorAll('.step-links a').length;
              out.citationRefsBlocks = document.querySelectorAll('.citation-refs').length;
              out.inlineCitations = document.querySelectorAll('.markdown .citation-ref').length;
              out.emptyListItems = Array.from(document.querySelectorAll('.markdown li')).filter(
                (li) => !(li.textContent || '').trim()
              ).length;
              if (pill) pill.click();
              await sleep(600);
              const panel = document.querySelector('.source-panel');
              out.panelOpen = Boolean(panel);
              out.panelWidth = panel ? Math.round(panel.getBoundingClientRect().width) : 0;
              out.sourceCards = document.querySelectorAll('.source-card').length;
              out.inlineGridAfterClick = Boolean(document.querySelector('.search-grid'));
              const close = document.querySelector('[data-deepseek-source-close]');
              out.hasClose = Boolean(close);
              if (close) close.click();
              await sleep(400);
              out.panelOpenAfterClose = Boolean(document.querySelector('.source-panel'));
              return JSON.stringify(out);
            })()`
          )
          log.info(`[deepseek-chatbot] panel probe: ${result}`)
        } catch (error) {
          log.warn('[deepseek-chatbot] panel probe failed:', error)
        }
      }, 2500)
    }

    // 验证用（仅开发态，DEEPSEEK_CHATBOT_VERIFY_COPILOT=1）：
    // 输入框输入 `/` 唤起审查搭档面板 → `/kpdb` 过滤 → Enter 挂载 → 出现 chip → 点 chip 换搭档 → pin → 移除
    if (!app.isPackaged && process.env.DEEPSEEK_CHATBOT_VERIFY_COPILOT === '1') {
      setTimeout(async () => {
        try {
          const result = await chatbotWindow?.webContents.executeJavaScript(
            `(async () => {
              const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
              const out = {};
              const textarea = document.querySelector('.composer-input');
              out.hasTextarea = Boolean(textarea);
              if (!textarea) return JSON.stringify(out);
              const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
              const type = (value) => {
                setter.call(textarea, value);
                textarea.dispatchEvent(new Event('input', { bubbles: true }));
              };
              textarea.focus();
              type('/');
              await sleep(350);
              out.menuOnSlash = Boolean(document.querySelector('[data-deepseek-slash-menu]'));
              out.itemsAll = document.querySelectorAll('.slash-item').length;
              type('/kpdb');
              await sleep(350);
              const filtered = Array.from(document.querySelectorAll('.slash-item'));
              out.kpdbCount = filtered.length;
              out.kpdbFirst = filtered[0] ? filtered[0].querySelector('.slash-item-name').textContent : null;
              out.kpdbBadge = filtered[0] ? filtered[0].querySelector('.copilot-index').textContent : null;
              textarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
              await sleep(400);
              const chip = document.querySelector('[data-deepseek-copilot-chip]');
              out.chipText = chip ? chip.textContent.trim() : null;
              out.menuAfterSelect = Boolean(document.querySelector('[data-deepseek-slash-menu]'));
              out.textAfterSelect = textarea.value;
              // 点 chip 手动唤起面板换搭档
              const chipMain = chip ? chip.querySelector('.copilot-chip-main') : null;
              if (chipMain) chipMain.click();
              await sleep(350);
              out.pickerOpen = Boolean(document.querySelector('[data-deepseek-slash-menu]'));
              out.pickerItems = document.querySelectorAll('.slash-item').length;
              const items = document.querySelectorAll('.slash-item');
              const third = items[2];
              out.pickThird = third ? third.querySelector('.slash-item-name').textContent : null;
              if (third) third.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
              await sleep(400);
              const chip2 = document.querySelector('[data-deepseek-copilot-chip]');
              out.chipAfterPick = chip2 ? chip2.textContent.trim() : null;
              // 「保持到会话结束」pin
              const pinBtn = chip2 ? chip2.querySelectorAll('.copilot-chip-btn')[0] : null;
              if (pinBtn) pinBtn.click();
              await sleep(300);
              const chip3 = document.querySelector('[data-deepseek-copilot-chip]');
              out.pinActive = Boolean(chip3 && chip3.querySelector('.copilot-chip-btn.active'));
              // 移除搭档
              const removeBtn = chip3 ? chip3.querySelectorAll('.copilot-chip-btn')[1] : null;
              if (removeBtn) removeBtn.click();
              await sleep(300);
              out.chipAfterRemove = Boolean(document.querySelector('[data-deepseek-copilot-chip]'));
              type('');
              return JSON.stringify(out);
            })()`
          )
          log.info(`[deepseek-chatbot] copilot probe: ${result}`)
        } catch (error) {
          log.warn('[deepseek-chatbot] copilot probe failed:', error)
        }
      }, 2500)
    }

    // 验证用（仅开发态，DEEPSEEK_CHATBOT_VERIFY_TTS=1）：
    // 打开一个已有会话，检查 assistant 消息底部是否渲染了「朗读」按钮（不自动点击，避免消耗 TTS 额度）
    if (!app.isPackaged && process.env.DEEPSEEK_CHATBOT_VERIFY_TTS === '1') {
      setTimeout(async () => {
        try {
          const result = await chatbotWindow?.webContents.executeJavaScript(
            `(async () => {
              const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
              const out = {};
              const items = Array.from(document.querySelectorAll('.conversation-item'));
              out.conversations = items.length;
              if (items.length > 0 && !document.querySelector('[data-deepseek-read-aloud]')) {
                items[0].click();
                await sleep(900);
              }
              const buttons = Array.from(document.querySelectorAll('[data-deepseek-read-aloud]'));
              out.readAloudButtons = buttons.length;
              out.buttonTitle = buttons[0] ? buttons[0].title : null;
              out.buttonStatus = buttons[0] ? buttons[0].getAttribute('data-status') : null;
              return JSON.stringify(out);
            })()`
          )
          log.info(`[deepseek-chatbot] tts probe: ${result}`)
        } catch (error) {
          log.warn('[deepseek-chatbot] tts probe failed:', error)
        }
      }, 2500)
    }
  })

  chatbotWindow.webContents.on('console-message', (_event, level, message) => {
    if (level >= 3) log.warn(`[deepseek-chatbot] console: ${message}`)
  })

  chatbotWindow.on('closed', () => {
    chatbotWindow = null
  })

  const devUrl = process.env.DEEPSEEK_CHATBOT_DEV_URL
  if (devUrl) {
    log.info(`[deepseek-chatbot] loading dev url: ${devUrl}`)
    void chatbotWindow.loadURL(devUrl)
  } else {
    void chatbotWindow.loadURL(`${DEEPSEEK_CHATBOT_SCHEME}://app/index.html`)
  }
}

export function registerDeepseekChatbotIpc(): void {
  ipcMain.handle(DEEPSEEK_CHATBOT_OPEN_CHANNEL, () => {
    openDeepseekChatbotWindow()
    return true
  })
  // 验证用（仅开发态）：DEEPSEEK_CHATBOT_AUTO_OPEN=1 时启动即打开独立窗口；打包版一律忽略
  if (!app.isPackaged && process.env.DEEPSEEK_CHATBOT_AUTO_OPEN === '1') {
    setTimeout(() => openDeepseekChatbotWindow(), 1500)
  }
}

/**
 * 验证用（仅开发态，DEEPSEEK_CHATBOT_EMBED_AUTO_NAV=1）：
 * 主窗口加载完成后自动导航到 /deepseek-chatbot，并打印嵌入页自检结果（路径 / iframe src / ready 标记）
 * 打包版忽略（避免环境变量残留导致启动自动跳页）。
 */
export function maybeAutoNavigateToEmbeddedChatbot(targetWindow: BrowserWindow | null): void {
  if (app.isPackaged || !targetWindow) return
  if (process.env.DEEPSEEK_CHATBOT_EMBED_AUTO_NAV !== '1') return

  // 主窗口渲染进程加载有快有慢（dev 首次编译较慢），多试几次确保 navigate-to 被接住
  let attempts = 0
  const navTimer = setInterval(() => {
    attempts++
    try {
      targetWindow.webContents.send('navigate-to', '/deepseek-chatbot')
    } catch (error) {
      log.warn('[deepseek-chatbot] embed auto nav failed:', error)
    }
    if (attempts >= 5) clearInterval(navTimer)
  }, 4000)

  setTimeout(async () => {
    try {
      const probe = await targetWindow.webContents.executeJavaScript(
        `(() => {
          const frame = document.querySelector('iframe[title="DeepSeek Chatbot"]');
          let frameInfo = null;
          try {
            const doc = frame && frame.contentDocument;
            frameInfo = doc
              ? {
                  embeddedBar: Boolean(doc.querySelector('.embedded-bar')),
                  moduleSidebar: Boolean(doc.querySelector('.sidebar')),
                  composer: Boolean(doc.querySelector('.composer')),
                  messages: doc.querySelectorAll('.message').length
                }
              : null;
          } catch (e) {
            frameInfo = String(e);
          }
          return JSON.stringify({
            hash: location.hash,
            iframeSrc: frame ? frame.getAttribute('src') : null,
            iframeHeight: frame ? Math.round(frame.getBoundingClientRect().height) : 0,
            ready: window.__deepseekChatbotReady === true,
            sidebarChatbotList: Boolean(document.querySelector('[data-deepseek-session-list]')),
            sidebarSessions: document.querySelectorAll('[data-deepseek-session]').length,
            frame: frameInfo
          });
        })()`
      )
      log.info(`[deepseek-chatbot] embed probe: ${probe}`)
    } catch (error) {
      log.warn('[deepseek-chatbot] embed probe failed:', error)
    }
  }, 24000)

  // 第二轮自检（~30s）：模拟点击侧栏「新对话」→ 应回主对话页；再点「DeepSeek 对话」→ 应回嵌入页；点列表头「+」→ 取消当前会话
  setTimeout(async () => {
    try {
      const flow = await targetWindow.webContents.executeJavaScript(
        `(async () => {
          const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
          const clickByText = (text) => {
            const button = Array.from(document.querySelectorAll('button')).find(
              (candidate) => (candidate.textContent || '').trim() === text
            );
            if (button) button.click();
            return Boolean(button);
          };
          const out = {};
          out.clickedNewChat = clickByText('新对话');
          await sleep(1500);
          out.hashAfterNewChat = location.hash;
          out.chatbotListAfterNewChat = Boolean(document.querySelector('[data-deepseek-session-list]'));
          out.clickedChatbotEntry = clickByText('DeepSeek 对话');
          await sleep(2500);
          out.hashAfterReturn = location.hash;
          out.chatbotListAfterReturn = Boolean(document.querySelector('[data-deepseek-session-list]'));
          out.sessionsAfterReturn = document.querySelectorAll('[data-deepseek-session]').length;
          const firstSession = document.querySelector('[data-deepseek-session]');
          out.clickedSession = Boolean(firstSession);
          if (firstSession) firstSession.click();
          await sleep(1500);
          out.activeBeforePlus = Boolean(document.querySelector('[data-deepseek-session-active="true"]'));
          const plus = document.querySelector('[data-deepseek-new-chat]');
          out.clickedPlus = Boolean(plus);
          if (plus) plus.click();
          await sleep(1500);
          out.activeAfterPlus = Boolean(document.querySelector('[data-deepseek-session-active="true"]'));
          return JSON.stringify(out);
        })()`
      )
      log.info(`[deepseek-chatbot] embed flow probe: ${flow}`)
    } catch (error) {
      log.warn('[deepseek-chatbot] embed flow probe failed:', error)
    }
  }, 30000)
}
