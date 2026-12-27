# 存档：2026-12-27 DeepSeek Chatbot 独立模块（patenthub-chatbot://）

> 需求：复刻 https://api-docs.deepseek.com/zh-cn/guides/build_a_chatbot/ （官方 chat-demo 形态）为一个**独立模块**；
> 入口放在 PatentHub 侧边栏「新对话」正上方，点击弹出独立窗口加载该模块界面。

## 1. 一页纸总览

| 项 | 值 |
|---|---|
| 模块目录 | `deepseek-chatbot/`（与 `patent-api/` 同级的独立子项目，不进 pnpm workspace，不 import 主应用代码） |
| 运行形态 | 纯静态前端（React 18 + Vite 7），浏览器/Electron 窗口直连 DeepSeek API；Key 与会话只存本地 |
| 依赖 | 复用仓库根 `node_modules`（零安装）；`deepseek-chatbot/package.json` 留档依赖清单 |
| 协议 | Anthropic 兼容 Messages：`POST {apiOrigin}/anthropic/v1/messages`（`x-api-key`，SSE，无 `[DONE]`） |
| Electron 宿主 | 自定义协议 `patenthub-chatbot://` + 单例窗口 + IPC `deepseek-chatbot:open` |
| 入口 | 侧边栏「DeepSeek 对话」（`featureFlags.deepseekChatbot`，仅桌面端） |
| 本次里程碑 | M1（骨架 + 协议层 + 最小对话 + 单测）与 M2（全部内容块渲染：思考/搜索卡片/阅读链接/引用/拒答/标题/usage） |

## 2. 新增文件

### 模块 `deepseek-chatbot/`
- 工程：`package.json`、`vite.config.ts`（`base: './'`、端口 8090）、`vitest.config.ts`、`tsconfig.json`、`index.html`、`README.md`
- `src/types.ts`（Block / ChatMessage / Conversation / Settings / DEFAULT_SETTINGS）
- `src/api/sse.ts`（SSE 分帧：跨 chunk、CRLF、注释、多行 data；`flush()` 处理无 `[DONE]`）
- `src/api/blockBuilder.ts`（事件 → 内容块：thinking / server_tool_use / web_search_tool_result / web_fetch_tool_result / text+citations；`input_json_delta` 累积；`message_delta` 的 title / stop_reason / usage；不可变更新）
- `src/api/history.ts`（下一轮「原样回传」：只回传正文 + 带签名的 read_url 块；latest_reminder 紧贴 user 之前）
- `src/api/requestBuilder.ts`（tools / thinking / safety_check / title（仅首轮）/ **不发送扩展模式被忽略的参数**）
- `src/api/reminder.ts`（`<date>,<weekday>,<location>,<platform>,<language>`；语言名→BCP47 映射）
- `src/api/messages.ts`（fetch + SSE 客户端；非流式 JSON 兜底；AbortSignal 停止生成）
- `src/storage.ts`（localStorage：设置 / 会话 / 当前会话）、`src/utils.ts`、`src/i18n.ts`（中/英）
- `src/App.tsx` + `src/components/`（ConversationList / MessageList / BlockView / Composer / SettingsModal）+ `src/styles.css`
- 测试：`tests/sse.test.ts`（7）、`tests/blockBuilder.test.ts`（5）、`tests/requestBuilder.test.ts`（9）= 21 用例

### 主项目接线
| 文件 | 改动 |
|---|---|
| `src/main/deepseek-chatbot-window.ts`（新） | `registerDeepseekChatbotScheme()`（app ready 前）、`registerDeepseekChatbotProtocol()`（`protocol.handle` + MIME + 路径穿越防护 + dist 缺失提示页）、`openDeepseekChatbotWindow()`（单例，1280×860，`webSecurity:false`）、`registerDeepseekChatbotIpc()`；`DEEPSEEK_CHATBOT_DEV_URL` 可切 dev server；`DEEPSEEK_CHATBOT_AUTO_OPEN=1` 便于验证 |
| `src/main/main.ts` | 顶部 import 后调用 `registerDeepseekChatbotScheme()`；`whenReady` 里 `registerTencentYuanbaoSearchHandler()` 之后注册 protocol + IPC |
| `src/preload/index.ts` | `electronAPI.deepseekChatbot.open()` → `ipcRenderer.invoke('deepseek-chatbot:open')` |
| `src/shared/electron-types.ts` | `ElectronIPC.deepseekChatbot: { open(): Promise<boolean> }` |
| `src/renderer/platform/interfaces.ts` | 可选方法 `openDeepSeekChatbot?(): Promise<void>` |
| `src/renderer/platform/desktop_platform.ts` | `openDeepSeekChatbot()` → `this.ipc.deepseekChatbot.open()` |
| `src/renderer/utils/feature-flags.ts` | `deepseekChatbot: platform.type === 'desktop'` |
| `src/renderer/Sidebar.tsx` | 「新对话」上方新增入口按钮（`IconSparkles` + `t('DeepSeek Chatbot')`），点击开窗 + `trackingEvent('open_deepseek_chatbot')` |
| `src/renderer/i18n/locales/zh-Hans|en/translation.json` | 新增 `"DeepSeek Chatbot"`（zh-Hans: `DeepSeek 对话`） |
| `electron-builder.yml` | `extraResources: deepseek-chatbot/dist → resources/deepseek-chatbot` |
| `package.json` | 新增 `chatbot:dev` / `chatbot:build` / `chatbot:test`；`package` 与 `package:all` 前置 `pnpm run chatbot:build &&` |
| `tsconfig.json` | `exclude` 加 `"deepseek-chatbot"`（根 tsc 无 include，否则会误扫独立模块） |

## 3. 关键决策与坑

1. **为什么用自定义协议而不是 `loadFile`**：`file://` 在 Chromium 下是 opaque origin，IndexedDB 基本不可用（会话存不住）；`patenthub-chatbot://` 先 `registerSchemesAsPrivileged({ standard:true, secure:true, supportFetchAPI:true, corsEnabled:true })`，再 `protocol.handle` 提供静态文件 → 独立 origin + 可持续存储。
2. **`registerSchemesAsPrivileged` 必须在 app ready 之前调用** —— 放在 `main.ts` 顶层（import 之后）。
3. **跨域**：chatbot 窗口沿用主窗口的 `webSecurity: false`（主窗口注释即「解决跨域问题」），模块可直接 `fetch('https://api.deepseek.com/...')`，无需 main 进程代理。
4. **Vite `base: './'`**：保证 `patenthub-chatbot://app/index.html` 下相对路径的 assets 能加载（`dist/assets/index-*.js`）。
5. **扩展模式不发送被忽略参数**：声明服务端工具 / `safety_check=high` / `title` 后，`temperature / top_p / top_k / stop_sequences / preserve_thinking` 等由服务端决定，requestBuilder 里根本不写。
6. **标题**：只在「首轮且还没拿到过标题」时带 `title:{enabled:true}`；服务端可能不给标题 → 兜底用首条用户消息前 24 字。
7. **latest_reminder 的星期**：文档要求 `language` 用「该语言自身书写的语言名」（`English` / `中文`），而 `Intl.DateTimeFormat` 只认 BCP47 标签 → `reminder.ts` 里做了映射（`English → en` 等），否则会抛 RangeError。
8. **历史回传策略**：assistant 只回传正文 + 带 `signature` 的 read_url 块（与本仓库 T10–T12 实测 / 官方 chat-demo 一致），历史 thinking 与 web_search 结果不回传。
9. **模块自身仍可独立运行**（`pnpm run chatbot:dev` → 8090），Electron 只是给它套了入口 + 静态服务；`DEEPSEEK_CHATBOT_DEV_URL=http://localhost:8090` 即可在窗口里用 HMR。

## 4. 验证记录（2026-12-27）

- `npx vitest run --config deepseek-chatbot/vitest.config.ts` → 3 files / **21 tests passed**
- `npx tsc --noEmit -p deepseek-chatbot/tsconfig.json` → exit 0
- `npx vite build --config deepseek-chatbot/vite.config.ts` → `dist/index.html` + `assets/index-*.js|css`
- `npx tsc --noEmit`（根）→ 改动文件 0 新增错误（仅历史存量 `stores/migration.test.ts`）
- `npx electron-vite build` → main / preload / renderer 全部构建成功
- 运行验证（`$env:DEEPSEEK_CHATBOT_AUTO_OPEN="1"; pnpm start`）日志：
  ```
  [deepseek-chatbot] window loaded
  [deepseek-chatbot] renderer probe: {"title":"DeepSeek Chatbot","rootChildren":1}
  ```
  → `patenthub-chatbot://app/index.html` 加载成功且 React 根节点已挂载
- dev server 拉取 `http://localhost:1212/Sidebar.tsx`：`hasButton=True hasHandler=True`（入口按钮已在渲染进程）

## 5. 二次迭代：嵌入主窗口 + 附件上传 + DeepSeek 风格 UI（2026-12-27 晚）

### 5.1 从独立弹窗改为主窗口内嵌
- 新增 `src/renderer/routes/deepseek-chatbot.tsx`（路由 `/deepseek-chatbot`，TanStackRouterVite 自动重生成 `routeTree.gen.ts`）
  - `Page` 布局（自带 `title-bar` 拖动区 / 侧栏折叠 / `WindowControls`）+ `iframe src="patenthub-chatbot://app/index.html?embedded=1"`
  - 页面监听模块 `postMessage({type:'deepseek-chatbot:ready'})` → 记到 `window.__deepseekChatbotReady`（自检用）
  - 右上角「独立窗口」按钮 → `platform.openDeepSeekChatbot()`（保留原 BrowserWindow）
- `Sidebar.tsx`：入口由「开窗」改为 `navigate({ to: '/deepseek-chatbot' })`，`useLocation` 高亮（`variant=filled`）
- 模块 `?embedded=1`：隐藏自带侧栏，改顶部紧凑条（开启新对话 / 会话下拉 / 删除当前 / 设置）
- 主窗口已有 `setWindowOpenHandler → shell.openExternal`，iframe 内 `target=_blank` 外链自动走系统浏览器
- 验证（`DEEPSEEK_CHATBOT_EMBED_AUTO_NAV=1` 自动导航 + 24s 后自检）：
  `embed probe: {"hash":"#/deepseek-chatbot","iframeSrc":"patenthub-chatbot://app/index.html?embedded=1","iframeHeight":1177,"ready":true}`

### 5.2 附件上传（M3）
- `src/api/files.ts`：`POST {apiOrigin}/anthropic/v1/files`（`x-api-key` + `anthropic-beta: files-api-2025-04-14`；404 时兜底 `POST /files` + Bearer）
  - **FormData 顺序：`purpose` 先于 `file`**；图片不传 purpose
  - purpose：pdf/doc/docx/ppt/pptx → `rich_layout_recognition`（设置可切 `text_recognition`）；txt/md/csv/json/xlsx/xls/epub/mobi → `user_data`
  - 错误码映射 400/408/413/429/500/503/504 → i18n key；≤100MiB、每轮 ≤20 文档前端校验
- `types.ts`：`ChatAttachment`、`ChatMessage.attachments`、`Settings.docParseMode`
- `history.ts`：`buildUserContent`（user content 变 `[document/image(file_id)…, text]`，历史每轮都带）+ `hasFileAttachments`
- `requestBuilder.ts`：含文件块时自动加 `anthropic-beta` 头（有单测）
- `App.tsx`：`pendingAttachments` 状态机（uploading/uploaded/error + retry + abort）、上传前校验、发送后清空
- `Composer.tsx`：📎按钮 + 隐藏 input（按官方格式 accept）+ 拖拽 + 粘贴 + 附件 chips
- 单测：`tests/files.test.ts`（11 个）→ 合计 32 个用例

### 5.3 DeepSeek 风格 UI 改版（参考截图与 chat-demo）
- 侧栏：`deepseek` 品牌字 + 设置图标；「开启新对话」圆角按钮；会话按 **今天 / 昨天 / 7 天内 / 更早** 分组；当前项淡蓝高亮
- 消息：用户气泡右对齐（淡蓝圆角）+ 复制按钮；附件以 chip 形式显示在气泡上方
- 助手：思考 → 「已思考（用时 X 秒）」蓝色胶囊（`message.thinkingMs` 由流式首末时间差计算）可展开；搜索 → 「搜索到 N 个网页」胶囊 + 站点图标，展开为结果卡片；浏览 → 「浏览 N 个页面」胶囊 + 页面链接；正文 markdown + 末尾引用角标 `1 2 3`
- 右侧「搜索结果」面板（`SourcePanel`）：汇总当前会话搜索结果 + 引用来源，可点开；头部地球按钮开关
- 输入区：圆角输入卡 + `深度思考 / 智能搜索 / 阅读链接` 胶囊（激活淡蓝）+ 📎 + 圆形发送/停止按钮；底部「内容由 AI 生成，请仔细甄别」
- 新文件：`src/app.css`（替换 `styles.css`）、`components/icons.tsx`（内联 SVG，无图标库依赖）、`components/SourcePanel.tsx`；重写 `ConversationList / BlockView / MessageList / Composer / i18n`
- `BlockView.tsx` 新增 `groupBlocksForRender()`：把 `server_tool_use` 与紧随的 `web_search_tool_result` / `web_fetch_tool_result` 合成一项（有 `extractFetchPages` 兜底解析）

### 5.4 验证
- `npx tsc --noEmit -p deepseek-chatbot/tsconfig.json` → exit 0
- `npx vitest run --config deepseek-chatbot/vitest.config.ts` → 4 files / **32 tests passed**
- `npx vite build --config deepseek-chatbot/vite.config.ts` → dist（含新样式与组件）
- `pnpm start` + 自动导航自检 → 见 5.1 embed probe（高度 1177、ready=true、无 console error）
- 根 `npx tsc --noEmit` → 仅历史存量错误

### 5.5 会话列表合并进主应用侧栏（去掉嵌入页里的重复工具条）
- 现象：嵌入页顶部还有「开启新对话 + 会话下拉」，与主应用侧栏「对话」列表重复、占空间
- 方案：模块 `?embedded=1` 不再渲染自带侧栏 / 顶部条；主应用原 `SessionList` 位置改为渲染 `DeepseekChatbotSessionList`
- 桥接协议（postMessage）：
  - 模块 → 父窗口：`{ type:'deepseek-chatbot:state', conversations:[{id,title,createdAt,updatedAt}], activeId, sourceCount, panelOpen }`（会话/当前会话/搜索结果数/面板状态变化时推送）
  - 父窗口 → 模块：`{ type:'deepseek-chatbot:command', action:'new' | 'select' | 'delete' | 'toggle-panel' | 'open-settings', id? }`
- 新增 `src/renderer/stores/deepseekChatbotStore.ts`（zustand 桥接状态 + `sendDeepseekChatbotCommand` 自定义事件）
- 新增 `src/renderer/components/session/DeepseekChatbotSessionList.tsx`（沿用 `SessionItem` 样式：图标 + 标题 + 悬浮删除，点击切会话）
- `Sidebar.tsx`：`/deepseek-chatbot` 路由时渲染 chatbot 列表；「新对话」按钮在该页面改为发 `new` 命令（其他页面仍是跳 `/`）；「DeepSeek 对话」入口高亮
- `routes/deepseek-chatbot.tsx`：iframe ref + state/command 双向转发；Page 头部右侧「搜索结果 / 设置 / 独立窗口」（搜索结果按钮随 `sourceCount>0` 出现、随 `panelOpen` 高亮）；卸载时 `reset()` 桥接状态
- i18n：`zh-Hans`/`en` 新增 `No conversations yet`、`Search results`
- 验证（`embed probe`，2026-12-27）：
  `{"hash":"#/deepseek-chatbot","iframeSrc":"patenthub-chatbot://app/index.html?embedded=1","iframeHeight":1177,"ready":true,"sidebarChatbotList":true,"sidebarSessions":2,"frame":null}`
  → 侧栏已渲染 chatbot 列表且同步到 2 个会话；dist 中已无 `embedded-bar` / `embedded-select`（嵌入页顶部条已移除）

### 5.6 修复：DeepSeek 页面点侧栏「新对话」无反应
- **现象**：新对话 → DeepSeek 对话 正常；反向 DeepSeek 对话 → 新对话 无反应；DeepSeek 对话 → 生成图片 正常
- **根因**：5.5 里 `Sidebar.handleCreateNewSession` 在 `isDeepSeekChatbotActive` 时改为 `sendDeepseekChatbotCommand({action:'new'})` 后直接 `return`，不再 `navigate('/')`；而「生成图片」是无条件 `navigate` → 所以只有「新对话」失效。模块 `new` 只是 `setActiveId(null)`，若本就空状态则完全无变化（截图中侧栏无高亮即此）
- **修复**：
  - `Sidebar.tsx`：`handleCreateNewSession` 恢复为始终 `navigate({ to: '/' })`（去掉 chatbot 分支与 dependency）
  - `DeepseekChatbotSessionList.tsx`：在「对话」标题行右侧加 `ActionIcon(IconPlus)`（`data-deepseek-new-chat`，Tooltip「新对话」）→ 发 `{action:'new'}`；会话项加 `data-deepseek-session-active` 便于自检
  - 语义定为：侧栏底部「新对话」= 主应用对话页；DeepSeek 新建会话 = 合并后的「对话」列表头部「+」
- **验证**（`DEEPSEEK_CHATBOT_EMBED_AUTO_NAV=1` 第二轮脚本化点击 `embed flow probe`）：
  `{"clickedNewChat":true,"hashAfterNewChat":"#/","chatbotListAfterNewChat":false,"clickedChatbotEntry":true,"hashAfterReturn":"#/deepseek-chatbot","chatbotListAfterReturn":true,"sessionsAfterReturn":2,"clickedSession":true,"activeBeforePlus":true,"clickedPlus":true,"activeAfterPlus":false}`
  → 新对话可正常回到 `#/` 且侧栏切回原 SessionList；返回 DeepSeek 正常；「+」能新建并取消当前会话

### 5.7 右侧「搜索结果」栏加宽（×1.5）+ 搜索结果改到右栏展开 + 修「启动弹两个窗口」
- **启动弹两个窗口**：根因是之前自动化验证的调试环境变量残留在终端会话里 ——`DEEPSEEK_CHATBOT_AUTO_OPEN=1`（启动 1.5s 后额外开独立窗口）与 `DEEPSEEK_CHATBOT_EMBED_AUTO_NAV=1`（主窗口自动跳 `/deepseek-chatbot` + 自检）。业务本身不会自动开窗（`openDeepseekChatbotWindow()` 只被 IPC 或调试钩子调用）
  - `deepseek-chatbot-window.ts`：`AUTO_OPEN` 加 `!app.isPackaged`；`maybeAutoNavigateToEmbeddedChatbot()` 开头 `if (app.isPackaged) return`；新增 `DEEPSEEK_CHATBOT_VERIFY_PANEL`（同样仅开发态）做面板自检
  - 清理环境变量后干净重启，日志无 `[deepseek-chatbot] window loaded` / probe，只剩主窗口
- **右侧结果栏加宽**：`deepseek-chatbot/src/app.css` `.source-panel` 336px → **504px**（`flex: 0 0 504px`）；`≤1080px` 浮层 `width: min(504px, 85vw)`；`source-card-snippet` 显示 3 行
- **搜索结果从中间挪到右栏**：
  - `BlockView.tsx` `SearchView`：删除中间内联 `.search-grid` 展开（连带删除 `SearchCard` 与 `.search-grid/.search-card*` CSS）；胶囊点击 → `onOpenSource?.()` 开/关右侧面板，激活态 `.tool-pill.active`；新增 `data-deepseek-search-pill`
  - `App.tsx` `openSourcePanel(url?)`：带 `url`（引用角标）→ 打开并高亮；不带 `url`（搜索胶囊）→ 切换面板开关；`MessageList` 透传 `searchPanelOpen`
  - `SourcePanel.tsx`：卡片加 `data-source-url`；`open && activeUrl` 时 `scrollIntoView({ block: 'center' })`；头部显示「搜索结果 (N)」+ `data-deepseek-source-close`
- **验证**（`DEEPSEEK_CHATBOT_AUTO_OPEN=1` + `DEEPSEEK_CHATBOT_VERIFY_PANEL=1`，独立窗口与嵌入页同源共享会话数据）：
  `panel probe: {"conversationCount":3,"hasSearchPill":true,"inlineGridBeforeClick":false,"panelOpen":true,"panelWidth":504,"sourceCards":109,"inlineGridAfterClick":false,"hasClose":true,"panelOpenAfterClose":false}`
  → 点搜索胶囊打开右栏、宽度 504、卡片 109 张、中间无内联卡片、× 可关闭；随后清环境变量干净重启验证只开一个主窗口

### 5.8 思考过程时间线（对齐 web 端）+ 图片/附件正常渲染
- **思考过程 / 中间流程**：原先是多个独立胶囊（思考一次、搜索一行、浏览一行），与 web 端"已思考（用时 3 秒）→ 展开内含思考段落 • / 搜索到 N 个网页 / 浏览 N 个页面 链接"不一致
  - 新增 `components/ThinkingProcess.tsx`：一个「已思考（用时 X 秒）」折叠头（**默认展开**），内部按 block 顺序渲染
    - `thinking` 段 → `.step-bullet`（• 项目符号，按换行分段）
    - `search` → `.step-search` 行（「搜索到 N 个网页」+ 站点图标，点击开/关右侧结果栏，`data-deepseek-search-pill`）
    - `fetch` → `.step-fetch` 行（「浏览 N 个页面」+ 最多 4 个页面标题链接 ↗）
  - `BlockView.tsx` 精简为：`groupBlocksForRender`（配对 server_tool_use + result）+ `AnswerTextView`（Markdown + 引用角标）；删除旧 ThinkingView/SearchView/FetchView/RenderItemView
  - `MessageList.tsx`：`processItems = items.filter(非 text)` → `<ThinkingProcess>`；`answerBlocks = text 块` → `<AnswerTextView>`，保持「流程在上、正文在下」
- **图片附件正常显示**：
  - `types.ts` `ChatAttachment.previewUrl?: string`；`utils.ts` 新增 `createImagePreview(file, maxSize=320)`（canvas 缩放 → dataURL，png 保留 png / 其它 jpeg 0.82）+ `fileExtLabel`
  - `App.tsx` `handleAttachFiles`：图片附件异步生成缩略图写入 `previewUrl`，随消息进 localStorage
  - `Composer.tsx`：图片 chip 显示 `.attachment-thumb` 缩略图；文档 chip 显示 `.file-badge`（PDF/DOCX/…）替代空图标
  - `MessageList.tsx` `UserMessageView`：图片附件渲染 `.user-image-preview`（≤220px 圆角预览，对齐 web 端截图）；文档附件渲染 `file-badge` + 文件名 + 大小
- 单测：新增 `tests/utils.test.ts`（fileExtLabel / formatFileSize / truncateForTitle）→ 合计 5 文件 / **34 用例**
- **验证**（`DEEPSEEK_CHATBOT_AUTO_OPEN=1` + `DEEPSEEK_CHATBOT_VERIFY_PANEL=1`）：
  `panel probe: {"conversationCount":3,"hasSearchPill":true,"inlineGridBeforeClick":false,"thinkingOpen":true,"thinkingBullets":4,"stepSearchRows":11,"stepFetchRows":0,"stepLinks":0,"panelOpen":true,"panelWidth":504,"sourceCards":109,"inlineGridAfterClick":false,"hasClose":true,"panelOpenAfterClose":false}`
  → 时间线默认展开、4 段思考 bullet、11 行搜索步骤、无内联卡片；点搜索行打开 504px 右栏（109 张卡）并可关闭；dist 中确认 `step-bullet / user-image-preview / file-badge / attachment-thumb / toDataURL` 均在产物里

### 5.9 排版紧凑化（多 text 块合并 + 行内引用）+ 复用主项目文件图标 + WPS 本地解析
- **排版太分散的根因**：DeepSeek 扩展模式下正文被拆成多个 `text` 块且各带 1 条 citation，之前逐块渲染 `<AnswerTextView>` → 每条 bullet 后挂一个独立 `1` 芯片、markdown 在块边界被截断出孤立 `•`（空 `<li>`）、加上 `.markdown p 10px / li 4px / message-list gap 22px` 等间距叠加
  - `types.ts` `Citation.offset?`；`blockBuilder.ts`：`citations_delta` 记录 `block.text.length` 作为 offset
  - 新增 `src/answerMarkdown.ts`：`buildAnswerMarkdown`（多 text 块合并、按 offset 插 `[[n]](#cite-n)` 行内标记、无 offset 回退块尾、编号递增）+ `cleanupAnswerMarkdown`（删孤立 `-` 行、松散列表压紧、压缩空行）
  - `BlockView.tsx`：`AnswerTextView` → `AnswerView`（接收全部 text 块；自定义 `a` 渲染器把 `#cite-n` 渲染成行内 `.citation-ref` 按钮，点击打开右侧结果栏并定位）
  - `app.css` 紧凑化：markdown `p 3px / li 2px / li>p 2px / ul 4px / h 12px 0 6px / pre 8px 10px`、`line-height 1.6`、`message-list gap 14px padding 16px 20px 6px`、`assistant-body gap 8px`、thinking `gap 6/4`、`.citation-ref` 行内上标
- **文件类型图标复用主项目**：`src/renderer/components/FileIcon.tsx` 的 `extIconHash` + `src/renderer/static/icons/icons8-*.png` → 复制 26 张图标到 `deepseek-chatbot/src/assets/icons/`，新增 `components/FileTypeIcon.tsx`（同映射 + 未知类型回退 `IconDocument`）；Composer 附件 chip 与用户消息附件改用 `<FileTypeIcon>`（替换上一版文字 `.file-badge`）
- **WPS 本地解析（借鉴 `src/main/file-parser.ts` L363-470）**：
  - 新增 `src/parsers/wps.ts`：`sniffOfficeMagic`（PK/OLE2）、`.wps`(OLE2) → `word-extractor/lib/word-ole-extractor.js` + `buffer-reader.js`（`Buffer` 走 npm `buffer` polyfill，`stream` 走 `src/parsers/vendor/stream-shim.ts` 极简 Readable）、`.et`/`.xls` → `xlsx` 按 sheet `sheet_to_csv`、`.dps`/新版 `.wps` → `fflate` 解 zip 提取 `<a:t>` / `<w:t>` 文本
  - `vite.config.ts`：alias `buffer → ../node_modules/buffer/index.js`、`stream → src/parsers/vendor/stream-shim.ts`，`define.global=globalThis`，`commonjsOptions` 覆盖 node_modules；动态 import 使 word-extractor/xlsx 拆成按需 chunk（构建产物：`wps-*.js 30KB`、`word-ole-extractor-*.js 16.5KB`、`xlsx-*.js 429KB`）
  - `files.ts`：`WPS_EXTS` 入 accept/校验；新增 `prepareUploadFile`——WPS 先本地提取文本 → 以 `.txt` + `purpose: user_data` 上传（≤8MiB 校验）；失败按文件头改名兜底（OLE2→doc/xls/ppt；zip→docx/xlsx/pptx）；都不行抛 `uploadErrorWps`（i18n 中/英）
  - `App.tsx` 上传时传 `docParseMode`；`types.ts` 无变化；测试：`answerMarkdown.test.ts`(7)、`wps.test.ts`(7)、`files.test.ts` 扩到 14、`blockBuilder.test.ts` 加 offset 断言
- **验证**：
  - `vitest`：7 文件 / **51 用例通过**；`tsc -p deepseek-chatbot/tsconfig.json` exit 0；`vite build` 成功（含新 chunk 与图标资源）
  - 运行 `panel probe`（2026-12-27）：
    `{"conversationCount":1,"fileTypeIcons":0,"brokenFileTypeIcons":0,"hasSearchPill":true,"inlineGridBeforeClick":false,"thinkingOpen":true,"thinkingBullets":3,"stepSearchRows":4,"citationRefsBlocks":0,"inlineCitations":4,"emptyListItems":0,"panelOpen":true,"panelWidth":504,"sourceCards":7,"inlineGridAfterClick":false,"hasClose":true,"panelOpenAfterClose":false}`
    → 引用全部行内（4 个 `.markdown .citation-ref`）、无旧式 `.citation-refs` 整行、无空 `<li>`；右栏 504 正常
  - `embed probe / flow probe` 仍通过（侧栏列表、新对话、+ 新建会话正常）

### 5.10 审查搭档（Copilots）移植（2026-12-27）
- **目标**：把主应用「审查搭档」完整搬进 DeepSeek 模块：`/` 唤起、拼音/序号过滤、静默挂载 chip、发送时以 `system` 注入提示词、默认一条一用 / 可 pin 保持。
- **数据**：
  - 新增 `deepseek-chatbot/src/copilots/patent-copilots.ts`：复制主项目 `src/renderer/data/patent-copilots.ts`（10 个内置搭档的长 prompt，仅把 `@shared/types` 改成模块本地 `copilots/types.ts` 的 `CopilotDetail`）
  - 新增 `copilots/types.ts`（`CopilotDetail` 只留 id/name/picUrl/prompt/demo*）与 `copilots/resolve.ts`：`resolveCopilotForRequest(conversation, copilots) → { copilot, system, patch }`——有搭档返回 `system = prompt`；默认 `patch = { copilotId: undefined }`（一条一用），`copilotPinned` 时 `patch = {}`；搭档 id 失效时清悬空 id
  - 嵌入时主应用同步：`src/renderer/routes/deepseek-chatbot.tsx` 引 `useMyCopilots()`，变化时 + 模块 `ready` 后 `postMessage({ type:'deepseek-chatbot:copilots', copilots:[{id,name,prompt}] })`；模块 `App.tsx` 监听后覆盖本地列表（含自定义搭档；独立窗口无父窗口则用内置 10 个）
- **交互（移植主项目 slash-copilot）**：
  - 复制 `match.ts` / `pinyinIndex.ts` / `useSlashCommand.ts` 到 `deepseek-chatbot/src/components/slash-copilot/`（只改类型 import）；新增模块纯 CSS 版 `SlashCopilotMenu.tsx`（头部「审查搭档」、行 = 圆形序号徽章 + 名称 + 当前项 Enter 提示、底部「移除审查搭档」）
  - `Composer.tsx`：`useSlashCommand(copilots, text)`；`onChange` → `slash.sync(value, caret)`；面板开时 ↑↓ 移动 / Enter 静默挂载 / Esc 关闭；点击输入区外收起；面板开着点发送 → 先应用高亮搭档不发送（避免把 `/xx` 发出去）
  - 已选 chip：`.copilot-chip`（序号徽章 + 名称 + 图钉 pin + × 移除），点 chip 手动唤起面板换搭档（`slash.openPicker()`）；工具栏新增 `/ 审查搭档` 胶囊按钮同一入口
- **请求注入**：`types.ts` `Conversation` 增加 `copilotId?` / `copilotPinned?`；`requestBuilder.ts` `buildMessagesRequest({ ..., system? })` → `body.system = system`（顶层 system，不写入消息历史）；`App.tsx` 发送/重新生成时 `resolveCopilotForRequest` 取 `system` 并写回 `patch`（一条一用）；新对话草稿用 `pendingCopilotId`，创建会话时落到 `conversation`
- **样式 / 文案**：`app.css` 新增 `.copilot-bar/.copilot-chip/.copilot-chip-btn/.copilot-index/.slash-menu*`（亮/暗跟随变量）；`i18n.ts` 新增 copilots / noMatchingCopilot / enter / changeCopilot / pinCopilot / unpinCopilot / removeCopilot / copilotHint 中英文
- **测试**：新增 `tests/slash-match.test.ts`（移植主项目 15 例）、`tests/copilot.test.ts`（内置 10 个 + `/2` `/kpdb` `/科普` 命中 + resolve 五种分支）、`requestBuilder.test.ts` 加 system 注入 / 空白不注入 2 例 → 合计 9 文件 / **74 用例通过**
- **验证**：
  - `tsc -p deepseek-chatbot/tsconfig.json` exit 0；根 `tsc` 无本次新增错误；`pnpm run chatbot:build` 成功（dist `index-*.js` 520KB）
  - 新增仅开发态探针 `DEEPSEEK_CHATBOT_VERIFY_COPILOT=1`（`src/main/deepseek-chatbot-window.ts`），`DEEPSEEK_CHATBOT_AUTO_OPEN=1` 运行结果：
    `copilot probe: {"hasTextarea":true,"menuOnSlash":true,"itemsAll":10,"kpdbCount":1,"kpdbFirst":"科普大白","kpdbBadge":"2","chipText":"2科普大白","menuAfterSelect":false,"textAfterSelect":"","pickerOpen":true,"pickerItems":10,"pickThird":"提炼检索要素","chipAfterPick":"3提炼检索要素","pinActive":true,"chipAfterRemove":false}`
    → `/` 唤起 10 项；`/kpdb` 过滤到「科普大白」(序号 2)；Enter 静默挂载且清空 `/kpdb`；点 chip 换搭档成功；pin 生效；× 可移除

### 5.11 修复 deep_search 时间线行与右栏结果对不上 / 大量「搜索到 0 个网页」（2026-12-27）
- **现象**（会话「平凡发音说话人识别检索」）：时间线第一行「搜索到 43 个网页」，后面 8 行全是「搜索到 0 个网页」；右栏「搜索结果 (73)」与行内数量对不上。
- **排查**：直接读 `%APPDATA%\PatentHub\Local Storage\leveldb`（Snappy 块 + LevelDB 前缀压缩，用临时 node 脚本解出 `deepseek-chatbot:conversations`）拿到真实块序列：
  - `1` `server_tool_use(deepseek_web_search, kind=deep_search, input={action:'search', queries:[6]})` → `2` `web_search_tool_result` **43** 条（唯一相邻配对）
  - `4..8` 5 × `server_tool_use(deepseek_web_search, input={action:'open_page', url})` → `9..13` 5 × `web_fetch_tool_result`（`{type:'web_fetch_result', url, content:{type:'document', title, source}, published_at}`，`title` 在 `content.title`）
  - `15` search 调用；`16..17` 2 × open_page 调用；`18..19` 2 × fetch 结果；`20` `web_search_tool_result` **33** 条（与 15 不相邻）；`22..29` 8 × text（7 citations）
  - 2 个搜索结果 43 + 33 = 76 条，去重 3 个重复 URL → 右栏 **73** ✓
- **根因**：`BlockView.tsx` 的 `groupBlocksForRender` 只认「`blocks[index+1]` 且 `tool_use_id` 相同」的相邻配对，且只把 `deepseek_read_url` 当浏览调用 → deep_search 批量调用/结果乱序时，33 条搜索结果漏配（显示 0）、7 个 `action='open_page'` 调用被当成搜索显示 0 且其 fetch 结果被当孤立块丢弃；右栏 `sources` 则遍历全部结果块去重 → 口径不一致。
- **修复**：
  - 新增 `deepseek-chatbot/src/renderItems.ts`：抽出 `RenderItem` / `extractQueries` / `extractFetchPages` / `groupBlocksForRender` / `collectSources`；按 `tool_use_id` 预建 `searchByUseId` / `fetchByUseId` 索引（同 id 多结果块合并）；`deepseek_web_search` 依据 `fetches` / `input.action==='open_page'` / `input.url` 产出 fetch 项，否则产出 search 项；`deepseek_read_url` 仍 fetch；孤儿结果块就地产出兜底；**连续 fetch 项合并成一条「浏览 N 个页面」**（去重 url）；`extractFetchPages` 支持把子对象 `content.title` 补到最近的 `url`
  - `BlockView.tsx` 改为从 `renderItems` 重新导出（`MessageList` / `ThinkingProcess` 无需改 import）；`App.tsx` 的 `sources` 改用 `collectSources()`；不改存储结构 → 历史会话刷新即修复
  - `deepseek-chatbot-window.ts` 的 `panel probe` 增加 `searchRowTexts` / `fetchRowTexts` / `zeroSearchRows`
- **测试**：新增 `tests/renderItems.test.ts`（6 例：真实序列还原 43+33 与 5/2 浏览合并、read_url 回归、流式中兜底、多结果块合并、孤儿结果、collectSources 76→73 去重、extractFetchPages 嵌套 title）→ 合计 10 文件 / **80 用例通过**；`tsc -p deepseek-chatbot/tsconfig.json` exit 0；`chatbot:build` 成功
- **验证**（`DEEPSEEK_CHATBOT_AUTO_OPEN=1` + `DEEPSEEK_CHATBOT_VERIFY_PANEL=1`）：
  `panel probe: {"conversationCount":3,"hasSearchPill":true,"thinkingOpen":true,"thinkingBullets":4,"stepSearchRows":2,"stepFetchRows":2,"searchRowTexts":["搜索到 43 个网页","搜索到 33 个网页"],"fetchRowTexts":["浏览 5 个页面…","浏览 2 个页面…"],"zeroSearchRows":0,"stepLinks":6,"inlineCitations":7,"panelWidth":504,"sourceCards":73}`
  → 不再有 0 结果行；两行 43/33 与右栏 73（43+33 去重 3 条）一致；随后清环境变量干净重启，仅主窗口

### 5.12 语音合成（朗读回答）移植（2026-12-27）
- **依据**：DeepSeek TTS 指南（`POST /v1/tools/tts`、`voice_id: stella|tide`、`format: pcm|wav`、`filter_markdown` 默认 true；pcm = 24 kHz / 16-bit LE / 单声道；单次 ≤10,000 计费字符（汉字 2、其它 1）、body ≤64 KiB；400 无文本/内容审核、429 并发 50、503/504；计费 3 元/万字符）与官方 chat-demo（`src/services/api/speech.ts` + `src/services/speech/readAloud.ts` + `ReadAloudButton.tsx`：整段 POST 拿 PCM 字节流，`AudioContext({sampleRate:24000})` 边收边排程，首帧 0.1s 缓冲）。
- **模块实现**：
  - `src/api/tts.ts`（新）：`ttsEndpoint`、`ttsBillingLength`（汉字 2/其它 1）、`buildTtsRequestBody`（`format:'pcm', filter_markdown:true`）、`splitTextForTts`（按句子切块：≤9000 计费字符 & JSON body ≤60 KiB，长单句二分硬切）、`TtsError` + `ttsErrorKeyForStatus`（400→ttsUnavailable；401/402/403→ttsAuthFailed；429→ttsRateLimited；其它→ttsFailed）、`synthesizeSpeech`（Bearer 鉴权，返回 PCM 流；非 2xx / json 响应抛 TtsError）、`pcm16ToFloat32`
  - `src/readAloud.ts`（新）：模块级状态（`useSyncExternalStore`，`useReadAloudState` / `toggleReadAloud` / `stopReadAloud`）；点击时同步建 `AudioContext(24000)`，逐块顺序请求并在同一时间轴排程（`nextTime = max(nextTime, currentTime + (lastSource ? 0 : 0.1))`），奇数字节跨块保留；再点同一条/abort 停止并关闭 context；0 音频报 ttsUnavailable；`needApiKey` 由 App 打开设置
  - `src/components/ReadAloudButton.tsx`（新）+ `icons.tsx` `IconSpeaker`；`MessageList.tsx` assistant 消息 footer（`CopyButton` 旁）渲染按钮（流式中/拒答不显示；`data-deepseek-read-aloud` + `data-status` 便于探针）
  - `src/App.tsx`：`stopReadAloud()` 接入 send / regenerate / stop / new / select / delete；顶部轻提示 `app-toast` + `handleTtsError`（needApiKey → 打开设置）；向 MessageList 传 `ttsApiKey/ttsApiOrigin/ttsVoice/onTtsError`
  - `src/types.ts` `Settings.ttsVoice: 'stella' | 'tide'`（默认 stella）；`SettingsModal.tsx` 新增「朗读音色」下拉 + 计费说明小字；`i18n.ts` 新增 tts 中英文案（朗读/停止朗读/音色/失败原因等）；`app.css` `.reading-bars` 动画、`.app-toast`、`.read-aloud-button`
- **测试**：新增 `tests/tts.test.ts`（11 例：endpoint / 计费长度 / 请求体 / 分块（中文句子、80k 英文硬切 body 上限、自定义上限）/ 错误映射 / PCM 解码）→ 合计 11 文件 / **91 用例通过**；`tsc -p deepseek-chatbot/tsconfig.json` exit 0；`chatbot:build` 成功（dist `index-B0xiUzHs.js`）
- **实测**：
  - 直连 `POST /v1/tools/tts`（`format:'pcm'`, `filter_markdown:true`, 文本「你好，我是 DeepSeek。」）：`stella` → 200 `audio/pcm; rate=24000; encoding=signed-integer; bits=16; channels=1`，92,160 bytes（≈1.92s）；`tide` → 200，115,200 bytes（≈2.40s）
  - 新增仅开发态探针 `DEEPSEEK_CHATBOT_VERIFY_TTS=1`（`src/main/deepseek-chatbot-window.ts`，只检查按钮不自动点击，避免消耗 TTS 额度）：`tts probe: {"conversations":1,"readAloudButtons":1,"buttonTitle":"朗读","buttonStatus":"idle"}`
- **说明**：未做 WebSocket「边生成边朗读」与自动朗读（与官方 chat-demo 一致，点击按钮朗读已完成的回答）；后续可按需追加。

## 6. 后续接续点

- **M4 会话管理**：编辑消息 / 继续生成（assistant prefill）/ 消息分支树 / 会话重命名 / ZIP 导入导出（导入覆盖；排除 Key 与设置）
- **M5 体验**：KaTeX / Mermaid / 代码高亮、`/tts`、`/asr`、移动端布局
- **M6 协议切换**：Responses API / Chat Completions（title / refusal / 元信息位置不同，需按各自指南再核对）
- **附件增强**：原图预览 / IndexedDB 存 Blob / 导出时带原图
