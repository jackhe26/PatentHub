# Windows 7 原生安装版构建与踩坑全记录

> 存档日期：2026-11-03
> 目标：让 PatentHub 在 **Windows 7 SP1 x64** 上原生安装/免安装运行（不用 Web 版、不用远程桌面）

---

## 一、结论先行

| 结论 | 说明 |
|---|---|
| **Electron 26 不可能跑在 Win7 上** | 官方自 23 起移除 Win7/8/8.1；实测补完导入表后仍在 `0x80000003 (STATUS_BREAKPOINT)` 自断，连 15 行极简应用都起不来 |
| **唯一可行路径：降级到 Electron 22.3.27** | Chromium 108，最后一个支持 Win7 的版本；实测 exe 中 **0 个 Win8+ 静态导入** |
| **代码不用分叉** | 单仓库 + 双产物（标准包 Electron 26，Win7 包 Electron 22），产物名加 `-Win7` 后缀 |
| **Win7 包必须关自动更新** | 否则会被标准包的更新覆盖回 Electron 26，立刻"启动没反应" |

---

## 二、四个真正的根因（按发现顺序）

| # | 现象 | 根因 | 解决 |
|---|---|---|---|
| 1 | `无法定位程序输入点 DiscardVirtualMemory 于 KERNEL32.dll` | Electron 26 静态导入 **10 个 Win8+ 函数**（KERNEL32×8、USERENV×2），Win7 的 DLL 里没有这些导出；加载器在进入 `main()` 前就失败 | ① 先做"PE 导入表补丁 + shim DLL"（已实现，见 `tools/win7-shim`、`scripts/patch-win7-exe.cjs`）；② 补完后 Electron 26 仍运行期自断 → **最终改用 Electron 22** |
| 2 | `@libsql/.../index.node` 加载失败 | libsql 原生绑定静态依赖 `api-ms-win-core-synch-l1-2-0.dll`（Win8+ 的 API set），还需要 `VCRUNTIME140.dll` + UCRT（裸 Win7 没有） | ① 自建 `api-ms-win-core-synch-l1-2-0.dll` shim；② **libsql 改惰性加载**，Win7 自动降级（放弃知识库/技能） |
| 3 | `ReferenceError: TransformStream is not defined` | Electron 22 = **Node 16**，没有 Node 18 的 Web Streams 全局；且 electron-vite 把依赖的 `require()` 提到 bundle 顶部，源码里的 polyfill 来不及执行 | `scripts/prepend-polyfill.mjs`：**构建后把垫片注入 `main.js` 最前面**（先于一切 require） |
| 4 | 进程在跑、但**窗口永远不显示**、无任何弹窗 | 虚拟机/老显卡上 D3D11/D3D9 不可用 → Chromium GPU 进程 `GLDisplayEGL::Initialize failed` 后退出 → 合成器起不来 → `ready-to-show` 永不触发 | `src/main/main.ts`：Win7 上强制 `disable-gpu / disable-gpu-compositing / disable-direct-composition`（软件渲染） |

---

## 三、交付物清单

### 1) 构建入口
```bash
pnpm run package:win7     # 切 Electron 22 → 构建 → 注入垫片 → 打包 → 自动还原 package.json
```

### 2) 新增/修改的文件

| 文件 | 作用 |
|---|---|
| `electron-builder.win7.yml` | Win7 专用打包配置：独立输出目录、`-Win7` 产物名、附带 shim DLL |
| `scripts/build-win7.mjs` | 构建脚本：临时把 `electron` 换成 `22.3.27`，构建后自动还原 `package.json`/`pnpm-lock.yaml`；构建时不注入 `PATENTHUB_UPDATE_URL`（= 自动更新永久关闭） |
| `scripts/prepend-polyfill.mjs` | 构建后把 Node16 垫片注入 `release/app/dist/main/main.js` 开头（幂等） |
| `src/main/polyfills.ts` | Node16 兼容层源码（Web Streams / Blob / structuredClone / AbortSignal.timeout） |
| `src/main/main.ts` | ① 首个 import 引入 polyfills；② Win7 强制软件渲染；③ skills/agents 初始化 try/catch |
| `src/main/skills/database.ts` | `@libsql/client` 改成函数内 require；失败返回 `null`，并暴露 `isSkillsDbAvailable()` |
| `src/main/knowledge-base/db.ts` | `@mastra/libsql` 改成函数内 require（顶层只留 `import type`） |
| `tools/win7-shim/synchshim.c` | `api-ms-win-core-synch-l1-2-0.dll` shim（SRWLOCK + CONDITION_VARIABLE 分桶实现 WaitOnAddress） |
| `tools/win7-shim/k32shim.c`、`uenvshim.c`、`scripts/patch-win7-exe.cjs` | Electron 26 时代的 10 函数 shim 与 PE 补丁工具（**E22 下已不需要**，保留备查） |
| `tools/win7-shim/serve.js` | 调试用 HTTP 分发服务（含 `POST /upload` 文本回传通道） |

### 3) 产物

```
release\build-win7b\PatentHub-1.4.6-Portable-Win7.exe   126.9 MB   ✅ 已在 Win7 实测通过
release\build-win7b\PatentHub-1.4.6-Setup-Win7.exe      127.5 MB   ⚠️ 未验证安装流程
```

> `release\build-win7`（旧输出目录）被实时防护进程锁住无法删除，临时改用 `build-win7b` +
> `electron-builder.win7.tmp.yml`（`extends` 主配置 + 覆盖 output）。清理后可改回。

---

## 四、Win7 上的能力边界

| 功能 | Win7 包 | 原因 |
|---|---|---|
| 启动 / 对话 / 会话历史 | ✅ | Electron 22 + 软件渲染 |
| PDF / Office 文本解析 | ⚠️ 见第七节 | |
| 知识库 / 技能 / Agent 配置 | ❌ 自动降级 | libsql 依赖 Win8 API set + UCRT |
| OCR / PDF 翻译 / PPT→PPTX | ❌ | 随包 Python 3.11 官方要求 Win8.1+ |
| 自动更新 | ❌ 永久关闭 | 防止被标准包覆盖成 Electron 26 |

---

## 五、调试工具箱（本次最有价值的基础设施）

没有 Guest Additions 时，宿主机无法直接读写 guest 文件、也常常取不到截图。本次靠下面这套组合完成全部排错：

1. **HTTP 分发（主机 → 虚拟机）**
   ```powershell
   node tools/win7-shim/serve.js D:\win7-test 8899
   ```
   guest 里：`certutil -urlcache -split -f http://10.0.2.2:8899/<文件> <本地名>`
   > `10.0.2.2` = VirtualBox NAT 里"宿主机"的地址。

2. **文本回传（虚拟机 → 主机）**
   `serve.js` 支持 `POST /upload`，脚本用 `System.Net.WebClient.UploadString(...)` 把日志/状态发回，落到 `D:\win7-test\upload\*.txt`。
   - PowerShell 2.0 **没有** `Invoke-WebRequest`，必须用 `WebClient`
   - `Get-Content -Tail` 是 PS3+，用 `| Select-Object -Last N`

3. **键盘注入（不需要 GA）**
   ```powershell
   VBoxManage controlvm <vm> keyboardputscancode 1d 01 81 9d   # Ctrl+Esc 打开开始菜单
   VBoxManage controlvm <vm> keyboardputstring "cmd"
   VBoxManage controlvm <vm> keyboardputscancode 1c 9c          # Enter
   ```
   注意：`keyboardputstring` **打不出双引号**；应用窗口在前台时按键会被它吃掉，必须先 `Ctrl+Esc`。

4. **窗口/对话框文字抓取**
   `Add-Type` 调 `EnumWindows / EnumChildWindows / GetWindowTextW`，把所有可见窗口及子控件文本 dump 出来（`diag.ps1`），可直接读到错误对话框的完整文字。

5. **虚拟机设置要点**
   - `VBoxManage modifyvm <vm> --mouse usbtablet`：鼠标不再被"抓"，不用按右 Ctrl 释放
   - 判断"应用是否真的起来"：`Get-Process` + `MainWindowHandle != 0`（只有句柄非 0 才是真窗口）

---

## 六、发布与运维注意事项

1. **两个包同版本号**，只靠 `-Win7` 后缀区分；下载页必须写清系统要求。
2. **不要在同一台机器混装两个包**：`appId`/`productName` 相同，会互相覆盖安装目录。
3. Win7 包**永不注入** `PATENTHUB_UPDATE_URL`（`build-win7.mjs` 已强制清空）。
4. 裸 Win7 需 **SP1 + KB4474419（SHA-2）**；`assets/installer.nsh` 里的 VC++ 检查在 Win7 上可能因最新 redist 不支持而中断 —— 走 Setup 版前建议换成 VC++ 2015-2019(14.29) 或跳过该检查。
5. 32 位 Win7 无法支持（只有 x64 包）。

---

## 七、遗留问题与后续

| 项 | 状态 | 说明 |
|---|---|---|
| **PDF 解析（`Invalid Root reference.`）** | ✅ **已解决（2026-11-03 实测通过）** | 见下方「PDF 修复方案」 |
| **docx 解析** | ✅ **可用（用户实测通过）** | 之前日志里的 `officeparser ... ENOENT` 属早期包的问题；Win7 包内 `officeparser` 已在 `app.asar.unpacked` 中 |
| **`.wps` 解析（OLE2）** | ✅ **已验证（2026-11-03）** | 走 `word-extractor`：本机 Node16 提取 **4,212 字符**，内容正确（WPS 与 `.doc` 底层同为 OLE2）。`word-extractor` 打包在 `app.asar` 内部（非 unpacked），纯 JS 可正常 `require`，**无需改配置** |
| Setup 安装版未验证 | 待验证 | 先手工装一次，确认 `assets/installer.nsh` 的 VC++ 检查不卡住 |
| `release/build-win7*` 目录清理 | ⚠️ 基本完成（残留 411 MB） | 2026-11-03：产物归位 `release/build-win7`（Portable + Setup + blockmap，SHA256 `0DCADA1E…5CE87D` 已校验）；已删 `build-win7b/c` 的全部内容、`release/build`(1.38G)、`_mac_downloads`(153M)、2 个 dmg(331M)、`package.json.bak`、`electron-builder.win7.tmp.yml`。**残留**：3 个 `app.asar`（各 137.2 MB）。**注意：最初误判为 360 安全卫士，实际用 Sysinternals `handle64.exe -a app.asar` 查明持有者是 VS Code 自身的 `Code.exe`**（3 个 File 句柄，各对应一个 asar）。`handle64 -c` 关句柄需管理员，静默失败。**解决**：重启 VS Code 后删除（`.vscode/settings.json` 已加 `files.watcherExclude` / `search.exclude` 防复发） |
| 知识库/技能不可用 | 已接受 | 如需恢复：补 UCRT + 给 libsql 的 `.node` 打补丁（`GetSystemTimePreciseAsFileTime`） |
| OCR/翻译不可用 | 已接受 | 需把随包 Python 降到 3.9 重建环境，成本高 |

### PDF 修复方案（P1，已落地并验证）

**为什么不能靠"再补 polyfill"**：
- `pdf-parse@2.4.5` 依赖 `pdfjs-dist@5.4.296`，后者 `engines: node >=20.16 || >=22.3`；Electron 22 = **Node 16.17**
- pdf-parse 的 worker 通过 `postMessage(structuredClone + transfer)` 传数据，Node 16 没有 `structuredClone` → 数据流被破坏 → `Invalid Root reference.`（**不是文件损坏**）

**最终做法**：
1. **vendor `pdfjs-dist@3.11.174` legacy 构建**（`resources/pdfjs3/pdf.js` + `pdf.worker.js`，共 2.7MB），不新增 npm 依赖
2. 新增 `src/main/pdf-legacy.ts`：主线程逐页 `getTextContent()` 提取，按 Y 坐标补换行
3. `src/main/file-parser.ts`：`isWindows7OrOlder()` 时优先走 legacy，异常再回退 pdf-parse
4. **必须补三个 Node 17+ 全局**，缺一个都失败：
   | 缺失全局 | 症状 |
   |---|---|
   | `DOMException` | `require` 阶段就崩：`Cannot read properties of undefined (reading 'prototype')` |
   | `ReadableStream` / `WritableStream` / `TransformStream` | 解析**较大 PDF**时报 `ReadableStream is not defined`（小文件不触发，容易漏） |
   | `structuredClone` | pdf-parse worker 路径报 `structuredClone is not defined` |
5. **踩坑记录**：`file-parser.ts` 里不能用 `require('./pdf-legacy')` —— electron-vite 会把该模块打包进 `main.js`，运行时按相对路径找不到（日志表现为 `Cannot find module './pdf-legacy'` 后静默回退）。**必须用静态 `import`**（模块内部再懒加载 pdf.js）
6. 打包：`electron-builder.win7.yml` 的 `extraResources` 用 **`to: pdfjs3`**（`to` 是相对 `resources/`，写成 `resources/pdfjs3` 会变成 `resources/resources/pdfjs3`）

**验证数据**（Node16 本机 + Win7 实机）：
| 文件 | 页数 | 字符数 |
|---|---|---|
| test.pdf | 2 | 1,340 |
| 02CN120600002A.pdf | 16 | 18,707 |
| 03CN115482829A.PDF | 37 | 38,861 |


---

## 八、验收清单（Win7 SP1 x64）

- [x] Portable 版启动，主窗口可见（`Chrome_WidgetWin_1 title=PatentHub`，hwnd 非 0）
- [x] `%APPDATA%\PatentHub\logs\main.log` 正常写入；store / file-parser 模块正常加载
- [x] 知识库/技能不可用时不崩溃（自动降级）
- [x] PDF 解析成功（实测：16 页/18,707 字符；37 页/38,861 字符）
- [x] docx 解析成功（用户实测）
- [x] `.wps` 解析成功（Node16 + word-extractor，4,212 字符）
- [ ] 配模型后能发消息
- [ ] 重启后会话/配置保留
- [ ] Setup 安装版可安装可运行

---

## 九、一句话复盘

> 这次真正的"坑"不是某一个 API 缺失，而是**四层叠加**：运行时版本（Electron 26 不支持 Win7）→ 原生模块的 Win8 API 依赖（libsql）→ Node 版本差异（Node16 没有 Web Streams，且垫片被 rollup 提到 require 之后）→ 图形栈（虚拟机无 D3D，窗口不显示）。
> 排查的关键是**把"看不到的黑盒"变成可读文本**：HTTP 分发 + POST 回传 + 键盘注入 + 窗口枚举，这四件套让没有 GA 的虚拟机也能被完整诊断。

