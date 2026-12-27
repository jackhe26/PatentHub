# deepseek-chatbot

复刻官方 [构建 Chatbot](https://api-docs.deepseek.com/zh-cn/guides/build_a_chatbot/) 与参考客户端 [deepseek-ai/chat-demo](https://github.com/deepseek-ai/chat-demo) 的**独立模块**：纯静态前端，浏览器 / Electron 主窗口内嵌（iframe）直连 DeepSeek API，API Key / 会话只保存在本机。

- 独立目录：不 import PatentHub 主应用任何代码（`src/**`），自带 `vite.config.ts` / `tsconfig.json` / `vitest.config.ts`
- 入口：PatentHub 侧边栏「**DeepSeek 对话**」→ 主窗口内路由 `/deepseek-chatbot`（`iframe` 加载 `patenthub-chatbot://app/index.html?embedded=1`）；页面右上角保留「独立窗口」按钮（`platform.openDeepSeekChatbot`）
- 依赖：复用仓库根 `node_modules`（react / vite / vitest / typescript 等），无需在本目录安装

## 运行

```powershell
# 仓库根目录执行
pnpm run chatbot:dev      # http://127.0.0.1:8090（vite dev server，可单独在浏览器里看 UI）
pnpm run chatbot:build    # 构建到 deepseek-chatbot/dist（Electron 嵌入视图读这份产物）
pnpm run chatbot:test     # vitest（sse / blockBuilder / requestBuilder / files 共 32 个用例）
npx tsc --noEmit -p deepseek-chatbot/tsconfig.json   # 模块类型检查
```

Electron：

```powershell
pnpm run chatbot:build
pnpm start                     # 点侧边栏「DeepSeek 对话」→ 主窗口内嵌显示
# 验证用环境变量：
$env:DEEPSEEK_CHATBOT_EMBED_AUTO_NAV="1"; pnpm start   # 启动后自动跳到嵌入页并打印自检日志
$env:DEEPSEEK_CHATBOT_AUTO_OPEN="1"; pnpm start        # 额外自动弹出独立窗口（patenthub-chatbot://）
```

首次使用点左下/顶部「设置」填 DeepSeek API Key（默认模型 `deepseek-flash`）。

## 已实现

| 官方能力 | 现状 |
|---|---|
| 协议 | Anthropic 兼容 Messages：`POST {apiOrigin}/anthropic/v1/messages`（`x-api-key`，SSE，无 `[DONE]`）；非流式 JSON 兜底 |
| 联网搜索 / 深度思考搜索 | `deepseek_web_search` → 胶囊「搜索到 N 个网页」+ 站点图标；**点胶囊在右侧「搜索结果」栏（504px）展开/收起卡片**（不再铺在对话中间）；`kind=deep_search` 标为深度思考搜索。按 `tool_use_id` 配对结果（deep_search 会批量发多个 `server_tool_use`、结果后置/乱序，不能再依赖相邻块） |
| 阅读链接 | `deepseek_read_url` → 胶囊「浏览 N 个页面」+ 页面链接列表；`deep_search` 的「打开页面」（`deepseek_web_search` + `input.action='open_page'` + `url`，结果类型 `web_fetch_tool_result`）同样归为浏览步骤，连续打开合并成一条「浏览 N 个页面」 |
| 思考过程 / 中间流程 | 对齐 DeepSeek web 端：一个「已思考（用时 X 秒）」可折叠时间线（**默认展开**，耗时存 `message.thinkingMs`），内含 thinking 段落（• 项目符号）、「搜索到 N 个网页」行（站点图标，点击开/关右侧结果栏）、「浏览 N 个页面」行（页面标题链接 ↗）按 `server_tool_use` 发生顺序排列（分组逻辑在 `src/renderItems.ts`，纯函数可单测） |
| 引用 / 排版 | 合并所有 `text` 块为一份 markdown；`citations_delta` 记录 `offset`（当时文本长度），渲染成**行内上标** `1 2 3`（点击打开右侧结果栏并滚动高亮来源）；旧数据无 offset 时回退块尾；清洗孤立 `-`/空行、松散列表压紧、紧凑的 Markdown 间距 |
| 右侧结果面板 | 汇总当前会话的搜索结果 + 引用来源（`SourcePanel`，**宽 504px = 原 336×1.5**，头部显示条数 + × 关闭），头部地球/「搜索结果」按钮可开关 |
| 模型内容安全 | `safety_check:{level:'high'}`；`stop_reason=refusal` → 拒答文案替换回答 |
| 会话标题 | 仅首轮 `title:{enabled:true}`，读 `message_delta.delta.title`；兜底用首条用户消息前 24 字 |
| 用户元信息 | 每条 user 前插 `latest_reminder`（`<date>,<weekday>,<location>,<platform>,<language>`），随历史回传 |
| 文件输入（Files API） | `POST {apiOrigin}/anthropic/v1/files`（**FormData 先 `purpose` 再 `file`**，见 `src/api/files.ts`）：图片不传 purpose、pdf/doc/docx/ppt/pptx → `rich_layout_recognition`（设置可切 `text_recognition`）、txt/md/csv/json/xlsx/xls/epub/mobi → `user_data`；消息里以 `document`/`image` 的 `file_id` 块引用；带文件块时请求头自动加 `anthropic-beta: files-api-2025-04-14`；支持 📎、拖拽、剪贴板粘贴；错误码 400/408/413/429/500/503/504 均有中英文提示；≤100MiB / 每轮 ≤20 文档校验 |
| 附件渲染 | 图片：上传时用 canvas 生成 ≤320px 缩略图（`previewUrl` dataURL，随会话存 localStorage）→ 输入区小缩略图 + 用户消息里**直接显示图片预览**（对齐 DeepSeek web 端）；文档：**复用主项目 FileIcon 的 icons8 文件类型图标**（`components/FileTypeIcon.tsx` + `assets/icons/`，PDF 红 / Word / Excel / PPT / WPS 等）+ 文件名 + 大小 |
| WPS 格式（.wps/.et/.dps） | 已加入 accept 与校验；上传时**本地提取文本**（复用主项目 `file-parser.ts` 的算法：`.wps` OLE2 → `word-extractor` 的 OLE 提取器（`buffer` polyfill + 内置 `stream` 垫片）、`.et` → `xlsx` 按 sheet 转 CSV、`.dps`/新版 OOXML `.wps` → `fflate` 解 zip 提取 XML 文本）→ 文本以 `.txt`（`user_data`，≤8MiB）上传拿 `file_id`；提取失败则按文件头改名成 `.doc/.xls/.ppt`（或 zip 形态 `.docx/.xlsx/.pptx`）兜底；都失败给 `uploadErrorWps` 提示 |
| 审查搭档（Copilots） | 移植主项目「审查搭档」：`copilots/patent-copilots.ts` 内置 10 个搭档（与 `src/renderer/data/patent-copilots.ts` 同源同步）；输入框输入 `/` 唤起面板（`useSlashCommand` / `match` / `pinyinIndex` 复用主项目逻辑：`/2`、`/kpdb`、`/科普`、多 token 过滤，↑↓ Enter Esc、点击选中）；选中后静默挂载并显示 **序号徽章 + 名称** chip（点 chip 换搭档、图钉保持、× 移除）；发送时把 `prompt` 作为 **顶层 `system`** 传给 DeepSeek（`requestBuilder.ts`）；默认**一条一用**（本轮发出后自动摘除），`copilotPinned` 则保持到会话结束；嵌入时由主应用把「我的搭档」（内置 + 自定义）通过 `postMessage({type:'deepseek-chatbot:copilots'})` 同步覆盖，独立窗口用内置列表 |
| 语音合成（朗读回答） | 对齐官方 chat-demo：assistant 消息底部「朗读」按钮（`ReadAloudButton`，播放中显示跳动音量条，再点停止）；调用 `POST {apiOrigin}/v1/tools/tts`（`format:'pcm'`、`filter_markdown:true`），24 kHz / 16-bit / 单声道 PCM 流用 `AudioContext` 边收边排程播放（首帧到达即出声，0.1s 起播缓冲）；长文本按句子切块（≤9000 计费字符、JSON body ≤60 KiB）顺序续播；同一时间只读一条，发送/重新生成/停止/切换或新建/删除会话时自动停止；设置里可选音色 `stella` 海星（女声，默认）/ `tide` 暗潮（男声）；失败（400 不可读 / 401·402·403 鉴权余额 / 429 并发 / 其它）用顶部 toast 提示；由 DeepSeek TTS 按字符计费 |
| 界面 | 对齐 DeepSeek 官方对话样式：`deepseek` 品牌侧栏 + 「开启新对话」+ 今天/昨天/7 天内分组；用户气泡右对齐 + 复制；思考/搜索/浏览胶囊；圆角输入卡 + 深度思考/智能搜索/阅读链接胶囊 + 📎 + 圆形发送；底部「内容由 AI 生成，请仔细甄别」；亮/暗主题跟随系统；中/英界面 |
| 嵌入模式 | `?embedded=1` 隐藏模块自带侧栏**与顶部工具条**：会话列表由主应用侧栏（原「对话」列表位置）接管（列表头部「+」= 新建 DeepSeek 会话、会话项点击切换、悬浮删除）；主应用侧栏底部「新对话」始终回到主对话页 `/`；模块与主应用通过 postMessage 同步会话状态、转发命令（新建 / 切换 / 删除 / 搜索结果面板 / 设置） |
| 其他 | 多会话、自动标题、删除、重新生成、停止生成、usage（输入/输出/缓存命中）、localStorage 存设置与会话 |
| 被忽略的参数 | 扩展模式下不发送 `temperature / top_p / top_k / stop_sequences / preserve_thinking` 等 |

## 未实现（后续里程碑）

- **M4 会话管理**：编辑消息 / 继续生成（assistant prefill）/ 消息分支树 / 会话重命名 / ZIP 导入导出（导入覆盖；排除 Key 与设置）
- **M5 体验**：KaTeX / Mermaid / 代码高亮、`/asr` 语音输入、移动端布局完善（朗读回答已实现：见上表「语音合成」）
- **M6 协议切换**：Responses API / Chat Completions 适配
- **附件增强**：原图预览 / IndexedDB 存 Blob / 导出时带原图

## 目录结构

```
deepseek-chatbot/
├─ index.html  vite.config.ts  vitest.config.ts  tsconfig.json  package.json
├─ src/
│  ├─ main.tsx / App.tsx            # 入口与页面状态（会话、流式、附件上传、右侧面板、嵌入模式）
│  ├─ app.css                       # DeepSeek 风格样式（亮/暗/紧凑排版）
│  ├─ answerMarkdown.ts             # 正文多 text 块合并 + 行内引用标记 + markdown 清洗
│  ├─ renderItems.ts                # 内容块分组（按 tool_use_id 配对 search/fetch、open_page→浏览、连续浏览合并）+ collectSources 面板汇总
│  ├─ parsers/wps.ts（+ vendor/stream-shim.ts） # WPS 本地解析（word-extractor OLE / xlsx / fflate OOXML）
│  ├─ assets/icons/                 # 从主项目复制的 icons8 文件类型图标
│  ├─ types.ts / storage.ts / utils.ts / i18n.ts
│  ├─ copilots/
│  │  ├─ patent-copilots.ts         # 内置 10 个审查搭档（复制自主项目 src/renderer/data/patent-copilots.ts）
│  │  ├─ types.ts                   # CopilotDetail
│  │  └─ resolve.ts                 # resolveCopilotForRequest：注入 system + 一条一用/pin 补丁
│  ├─ api/
│  │  ├─ sse.ts / blockBuilder.ts   # SSE 分帧、流式事件 → 内容块（citation 记录 offset）
│  │  ├─ requestBuilder.ts          # tools / thinking / safety_check / title / anthropic-beta / system（搭档）
│  │  ├─ history.ts                 # 历史回传（含 document/image 文件块）
│  │  ├─ reminder.ts                # latest_reminder
│  │  ├─ files.ts                   # Files API 上传（purpose 顺序、错误码映射、/files 兜底、WPS 预处理）
│  │  ├─ tts.ts                    # 语音合成 POST /v1/tools/tts（计费字符/长文本分块/错误映射/PCM 解码）
│  │  └─ messages.ts                # fetch + SSE 客户端
│  ├─ readAloud.ts                  # 朗读播放器：PCM 流 → AudioContext 排程（useReadAloudState / toggleReadAloud / stopReadAloud）
│  ├─ components/                   # ConversationList / MessageList / BlockView / ThinkingProcess / SourcePanel / Composer / ReadAloudButton / FileTypeIcon / SettingsModal / icons
│  └─ components/slash-copilot/     # 移植主项目：match.ts / pinyinIndex.ts / useSlashCommand.ts / SlashCopilotMenu.tsx（模块纯 CSS 版）
└─ tests/                           # sse / blockBuilder / requestBuilder / files / answerMarkdown / wps / utils / renderItems / slash-match / copilot / tts
```

## Electron 宿主（主项目侧，供排查）

- `src/renderer/routes/deepseek-chatbot.tsx`：嵌入页（`Page` + `iframe` + 「独立窗口」按钮 + 监听模块 `postMessage({type:'deepseek-chatbot:ready'})` + `useMyCopilots()` 把「我的搭档」`postMessage({type:'deepseek-chatbot:copilots'})` 同步给模块）
- `src/renderer/stores/deepseekChatbotStore.ts`：桥接状态（会话列表 / 当前会话 / 搜索结果数 / 面板开关）+ `sendDeepseekChatbotCommand`（自定义事件 → 路由页转发 postMessage）
- `src/renderer/components/session/DeepseekChatbotSessionList.tsx`：DeepSeek 页面时渲染在原 `SessionList` 位置的「对话」列表；侧栏「新对话」在该页面下走 chatbot 的 `new` 命令
- `src/main/deepseek-chatbot-window.ts`：`patenthub-chatbot://` 协议（standard + secure + supportFetchAPI）、dist 缺失提示页、独立窗口、`deepseek-chatbot:open` IPC、**仅开发态**的验证用环境变量（`DEEPSEEK_CHATBOT_EMBED_AUTO_NAV` / `DEEPSEEK_CHATBOT_AUTO_OPEN` / `DEEPSEEK_CHATBOT_VERIFY_PANEL` / `DEEPSEEK_CHATBOT_VERIFY_COPILOT` / `DEEPSEEK_CHATBOT_VERIFY_TTS`，打包版忽略；`DEEPSEEK_CHATBOT_DEV_URL` 可切 dev server）
- 产物路径：开发 `deepseek-chatbot/dist`；打包 `process.resourcesPath/deepseek-chatbot`（`electron-builder.yml` 的 `extraResources`）
- 窗口 `webSecurity:false`（与主窗口一致）→ iframe 内直连 `https://api.deepseek.com` 不受 CORS 限制
