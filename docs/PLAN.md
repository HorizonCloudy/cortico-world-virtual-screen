# 方案（Workflow A · 第 2 步）：cortico-world-android · cortico-world-virtual-screen

## 1. 任务与类型判定

**一句话**：自建两个 Cortico World 扩展，让 Coopanion 经 adb 操作安卓设备（模拟器 / 真机），并在一块独立目标显示器上截图与操作窗口、默认不移动真实光标不抢焦点。

**类型判定**：两者均为 Cortico 扩展，`cortico.kind = "world"`、`cortico.api = 6` [FACT：1a 报告 §1；Cortico 0.2.22 `manifest.ts` 契约锚 `{world:6, provider:6, bot:7}`；profile §1.2 / §2.2]。不是形象包（figure.json manifest 2 / api 2），不是 provider / bot。工具、配置、环境提示词都在 World 侧（profile §3.3–§3.6、§4.1），不需要 Bot 或 `core.injectInternal`；两扩展都不推事件（`describe.events: []`），不存在 trigger 档位选型。

---

## 2. A · `cortico-world-android`（World id `android`，label「Android 设备」）

### 2.1 定位
经 adb 通用操作任意可连接的安卓设备（模拟器实例、USB 真机、`adb connect` 无线真机），不绑定任何一家模拟器；**不提供任意 `adb shell`**。不做模拟器进程管理（开机/关机由用户做）。

### 2.2 入口与 manifest 关键字段
- `name: "cortico-world-android"`，`version: "0.1.0"`，`type: "module"`，`main: "./src/index.ts"`，`license: "MIT"`；`keywords: ["cortico-world","cortico"]`（profile §2.2）；`engines.node: ">=22"`。
- `os` 不写（有 adb 的平台即可；仅 Windows 实测，[未核验] 其余平台）。
- `cortico`: `{ kind: "world", api: 6, tags: ["apps","external-setup","sensitive-data","unsafe"], describe: "describe.json" }`。理由：`apps` = 操作其他应用（TAGS.md「no other tag fits」才用，此处贴切）；`external-setup` = 需先装 adb、开 USB 调试/模拟器；`sensitive-data` = 截图与控件树把设备屏幕内容送入模型；`unsafe` = 工具可自由点击/输入设备、启动应用。[FACT：TAGS.md 行 68–94]
- 运行时依赖：**零 npm 依赖**（只 spawn 外部 adb，固定 argv 数组、不开 shell）；devDependencies 同模板（`cortico ^0.2.22` 等）。
- `files: ["src","README.md","CHANGELOG.md","describe.json"]`。

### 2.3 工具表（前缀 `android_`，11 个；全部 ToolDef：name/description/tags/parameters/handler）

| 工具 | tags | 参数 | 行为 |
|---|---|---|---|
| `android_devices` | read | — | `adb devices -l`；返回 serial、state、model、kind（`emulator-` 开头为 `emulator`，否则 `device`）、当前选中设备 |
| `android_connect` | write | `address: host:port` | 校验地址后 `adb connect <address>` |
| `android_disconnect` | write | `address?` | `adb disconnect [address]` |
| `android_pair` | write | `address`, `code`（6 位数字） | `adb pair <address> <code>`；**配对码不进日志与回执**（回执脱敏）；描述写明仅用户在场时用 |
| `android_screenshot` | read, snapshot | `device?` | `adb -s <serial> exec-out screencap -p`，原始 PNG 作图片附件（BlobInput：bytes/mime/name/fallbackText）；文本写设备、分辨率、「坐标=这张截图的像素，与设备物理像素 1:1」。不缩放 |
| `android_ui_dump` | read | `device?` | `uiautomator dump /sdcard/window_dump.xml` → `exec-out cat`；解析 `<node>`（text、content-desc、resource-id、class、clickable、scrollable、long-clickable、enabled、focused、bounds）为精简 JSON，含 center=(x1+x2)/2,(y1+y2)/2；上限 200 节点并注明截断 |
| `android_tap` | write, act | `x ≥ 0, y ≥ 0, device?` | `adb shell input tap x y` |
| `android_swipe` | write, act | `x1,y1,x2,y2, durationMs?（默认 300）, device?` | `adb shell input swipe x1 y1 x2 y2 ms` |
| `android_input` | write, act | `text ≤ 200, device?` | 仅可打印 ASCII（0x20–0x7E）；空格→`%s`，单引号安全转义后作参数数组传，**绝不拼 shell**；含非 ASCII 失败并说明限制；受 `allowInput` 闸门约束 |
| `android_key` | write, act | `key, device?` | 白名单名（home/back/enter/delete/recent/menu/power/wake/sleep/volume_up/volume_down/up/down/left/right/tab/escape/space）/1–4 位 keycode/`KEYCODE_[A-Z0-9_]+` → `input keyevent <code>` |
| `android_app_start` | write, act | `package, device?` | 包名严格正则校验；`monkey -p <pkg> -c android.intent.category.LAUNCHER 1`；受 `allowInput` 闸门约束 |

耗时工具（screenshot / ui_dump / connect / pair / app_start）标 `interruptible: true` 并在提交副作用前检查 `ctx.signal`（profile §4.1）。

### 2.4 配置项（`worlds.android`，ConfigGroup schema，全部 `x-hot: true`）

| 键 | 默认值 | 说明 |
|---|---|---|
| `enabled` | `false` | 默认禁用，由 bot 声明或部署配置启用 |
| `adbPath` | `""` | 空 = 环境变量 `ANDROID_ADB`/`ADB_PATH` → 常见 SDK 路径（`%LOCALAPPDATA%\Android\Sdk\platform-tools\adb.exe`、`C:\Users\<user>\adb\platform-tools\adb.exe`、PATH）→ PATH 中 `adb` |
| `device` | `""` | 空 = 仅当在线设备恰好 1 台时自动选它；多台报错并列 serial |
| `allowInput` | `true` | 关掉后 tap/swipe/input/key/app_start 一律失败并说明；读取类仍可用 |
| `commandTimeoutMs` | `15000` | 每条 adb 命令超时 |

### 2.5 数据与事件
不落盘截图/数据（仅返回 blob）；无 `ctx.persist` 调用，无存储 key；`envPromptVars()` 只报 `android.adb`（找到/未找到）、`android.device`（当前设备）、`android.input`（允许/只读）。`describe.events: []`。

### 2.6 分层与文件清单
- **纯逻辑（不 import 宿主 API，可离线单测）**：`src/config.ts`（类型/默认值/ConfigGroup）；`src/adb.ts`（adb 参数构造、`adb devices -l` 解析、路径候选、超时/取消判定）；`src/ui-xml.ts`（uiautomator XML → 精简节点数组）；`src/text.ts`（input 转义与 ASCII 校验）；`src/keycodes.ts`（键名/keycode 校验）；`src/tools.ts`（工具声明 + 推荐中文摘要，供 `describeTools`）。
- **适配层**：`src/adb-runner.ts`（spawn 固定 argv、收集 stdout/stderr/二进制、超时 kill、AbortSignal kill、错误归一化）。
- **入口**：`src/definition.ts`（WorldDefinition + describe）、`src/index.ts`、`src/world.ts`（World 实例：tools() 绑定 handler、device 解析、allowInput 闸门）、`src/ENV_PROMPT.md`（先 devices 再截图、每步截图确认、密码/支付/验证码/登录交还用户、安装/授权/支付前先问、配对需用户在场、坐标基准）。
- **测试**：`tests/`（adb.ts、ui-xml.ts、text.ts、keycodes.ts 离线单测 + dry-mount + fake-host 工具回执；正常路径 + ≥1 边界 + ≥1 错误输入）。**文档**：`README.md`、`CHANGELOG.md`（`## 0.1.0`）、`AGENTS.md`。

### 2.7 失败降级
找不到 adb → 回执列已试路径 + 提示配 `adbPath`；设备离线/多设备未指定 → `failed: true` 列在线 serial；adb 超时/非零退出 → failed 回执带 stderr 摘要；取消 → kill 子进程并回 failed「已取消」。

### 2.8 安全边界
不提供任意 `adb shell`；`input` 只收 ASCII、仅参数数组；`pair` 配对码脱敏；`allowInput` 闸门；不做配对/安装/支付的自动确认（ENV_PROMPT 要求交还用户）。

### 2.9 验收口径 / 风险与未验证
静态闸 + 单测 + typecheck + security_audit 全过；隔离运行时能加载、工具表可列。**未验证**：真机/模拟器实机路径（本机无模拟器、`adb devices` 为空），原因写进验收记录。风险：`screencap` 原始 PNG 体积大（高分辨率真机数 MB），可能撑大模型上下文；多台设备并存时需用户显式 `device`。

---

## 3. B · `cortico-world-virtual-screen`（World id `virtual-screen`，label「虚拟屏幕」）

### 3.1 定位
给 bot 一块独立目标显示器（虚拟显示驱动产生的屏或现有副屏）。扩展**不创建/不安装虚拟显示驱动**（前置条件：管理员装 OS 级 IddCx 驱动，或用户接一块副屏；写进 README/ENV_PROMPT，并在只有一块屏时提示）。核心卖点：默认「后台输入」模式不移动真实光标、不抢焦点。

### 3.2 入口与 manifest 关键字段
- `name: "cortico-world-virtual-screen"`，`version: "0.1.0"`，`type: "module"`，`main: "./src/index.ts"`，`license: "MIT"`；`os: ["win32"]`；`keywords: ["cortico-world","cortico"]`；`engines.node: ">=22"`。
- `cortico`: `{ kind: "world", api: 6, tags: ["computer-use","external-setup","sensitive-data","unsafe"], describe: "describe.json" }`。理由：`computer-use` = 操作鼠标键盘窗口；`external-setup` = 需虚拟显示驱动或副屏；`sensitive-data` = 截屏送模型；`unsafe` = 可控键鼠、可启动任意可执行文件。[FACT：TAGS.md]
- 运行时依赖：`koffi@^3.3.1`、`jpeg-js@^0.4.4`（本机 Node v27 alpha 下 `koffi@3.5.1` + `jpeg-js` 能加载并调用 user32 [FACT]）。`files` 同 A。

### 3.3 坐标与编号约定（与宿主 `pet_cua_*` 对齐）
显示器从 1 起、从左到右再从上到下（按 x 再按 y）；所有输入坐标 = 最近一张 `display_capture` 截图的像素（工具描述与回执写死）；显示器排列签名变化（增删/移动/缩放）后，用旧截图坐标的输入被拒绝并提示重新截图；截图缩放适配 `screenshot.maxWidth×maxHeight`（JPEG）。

### 3.4 工具表（前缀 `display_`，12 个）

| 工具 | tags | 参数 | 行为 |
|---|---|---|---|
| `display_list` | read | — | 列显示器（index、id、primary、x/y/width/height 物理像素、是否目标、layout 签名）+ 单屏提示 |
| `display_select` | write | `display: 1..N` | `ctx.persist({ targetDisplay: <id> })` |
| `display_capture` | read, snapshot | `display?` | 截指定/目标显示器，JPEG 附件 + 文本（编号/尺寸/截图尺寸/scale/layout/目标）；记录最近截图状态 |
| `display_windows` | read | `display?` | 可见有标题顶层窗口（handle 十六进制、title、pid、rect=截图坐标、minimized、foreground、display 号） |
| `display_move_window` | write, act | `window, display?, x?, y?, width?, height?, maximize?, screenshot?` | `SetWindowPos`（不激活 `SWP_NOACTIVATE`）；默认移到目标屏左上角并保留尺寸 |
| `display_launch` | write, act | `path`（绝对路径、存在、可执行）, `args?`, `display?`, `waitMs?（默认 3000）`, `screenshot?` | `spawn(path, args, {detached:true, stdio:'ignore'})` 无 shell；轮询 engine windows 找该 pid 主窗口并移到目标屏 |
| `display_click` | write, act | `x, y, button?（left/right/middle）, clicks?: 1..3, window?, screenshot?` | background=向点所在/指定窗口 PostMessage 鼠标消息（客户区坐标 ScreenToClient 换算）；foreground=SendInput 绝对坐标（VIRTUALDESK，先让位）；off=拒绝 |
| `display_move` | write, act | `x, y, window?, screenshot?` | background=WM_MOUSEMOVE；foreground=移动光标；off=拒绝 |
| `display_drag` | write, act | `from:[x,y], to:[x,y], window?, screenshot?` | 按下→多步移动→抬起（background=WM_* 带 MK_LBUTTON；foreground=SendInput）；off=拒绝 |
| `display_scroll` | write, act | `x, y, down?: -30..30, right?: -30..30, window?, screenshot?` | background=WM_MOUSEWHEEL/HWHEEL（lParam 屏幕坐标、wParam 高字=delta×120）；foreground=SendInput wheel；off=拒绝 |
| `display_type` | write, act | `text ≤ 2000, window?, screenshot?` | background=WM_CHAR 逐字符（`\n` 发回车）；foreground=SendInput Unicode（与输入法无关，分段 16 字符并复查让位）；off=拒绝 |
| `display_key` | write, act | `keys`（如 `"ctrl+s"`、`"ctrl+a, delete"`）, `window?, screenshot?` | background=WM_KEYDOWN/UP（VK 码）；foreground=SendInput 组合键（先按后逆序松）；off=拒绝 |

耗时工具（capture / launch / drag / type）标 `interruptible: true` 并检查 `ctx.signal`。

### 3.5 配置项（`worlds.virtual-screen`，ConfigGroup schema，全部 `x-hot: true`，默认值里每键都有）

| 键 | 默认值 | 说明 |
|---|---|---|
| `enabled` | `false` | 默认禁用 |
| `targetDisplay` | `""` | 空=自动：首选非主屏，没有则主屏并提示可能干扰；也可写 `\\.\DISPLAY2`、`primary`、`secondary` 或 1 起序号字符串 |
| `inputMode` | `"background"` | 枚举 `background` / `foreground` / `off`：off=只读（仅 list/capture/windows/select）；background=PostMessage 定向窗口，不动真实光标不抢焦点；foreground=SendInput 到目标屏坐标（动光标抢焦点，带让位） |
| `screenshot.maxWidth` | `1280` | JPEG 缩放上限 |
| `screenshot.maxHeight` | `800` | 同上 |
| `screenshot.quality` | `75` | JPEG 质量 |
| `screenshot.afterAction` | `true` | 操作后附截图 |
| `screenshot.settleMs` | `300` | 截图前等待 |
| `userIdleMs` | `2000` | foreground 让位：用户静止时长 |
| `maxYieldWaitMs` | `15000` | foreground 让位最多等待 |

### 3.6 数据与事件
不落盘截图/数据（仅返回 blob）；唯一持久化是 `display_select` 的 `ctx.persist({ targetDisplay })` 写回 `worlds.virtual-screen.targetDisplay`（profile §3.9）；`envPromptVars()` 报目标屏编号/尺寸/模式。`describe.events: []`。

### 3.7 分层与文件清单
- **纯逻辑（不 import 宿主 API、不加载 koffi，可离线单测）**：`src/display.ts`（排序/编号、layout 签名、截图坐标↔显示器物理像素换算、窗口归属显示器）；`src/keys.ts`（键名→VK、组合键解析，参考 cua MIT 写法归并成自己的实现并注明出处）；`src/config.ts`；`src/tools.ts`；`src/image.ts`（fit/downscale/encodeJpeg，承 cua MIT 并保留出处说明）；`src/ipc.ts`（主↔子进程消息类型）。
- **适配层**：`src/engine-win32.ts`（koffi：SetProcessDpiAwarenessContext(-4)、EnumDisplayMonitors/GetMonitorInfoW、BitBlt+GetDIBits 按显示器 rect 截图、EnumWindows/GetWindowRect/DwmGetWindowAttribute/IsWindowVisible/IsIconic/GetWindowLongPtrW、WindowFromPoint/ScreenToClient/PostMessageW、SetWindowPos、SendInput/SetCursorPos/GetLastInputInfo/GetTickCount/GetSystemMetrics(SM_XVIRTUALSCREEN 等)）；`src/engine-child.ts`（子进程入口：按行 JSON 请求响应，不含任何 `cortico/*` import，按 op 惰性加载 koffi）；`src/engine-client.ts`（主进程侧 fork/超时/重启/退出清理）。
- **宿主适配**：`src/world.ts`（工具绑定、截图状态与 layout 校验、让位/foreground、afterAction 截图、错误回执）；`src/definition.ts`；`src/index.ts`；`src/ENV_PROMPT.md`（先 list/capture、看清再动、坐标基准、background 无效时如实报告并建议切 foreground/让用户处理、不要操作主屏上用户的窗口、支付/登录/删除确认前先问、输入文字/启动程序前确认）。
- **测试**：`tests/`（display.ts、keys.ts、image.ts、ipc 离线单测 + dry-mount + fake-host 回执/让位/布局失效拒收）。**文档**：`README.md`（前置条件与隐私边界）、`CHANGELOG.md`（`## 0.1.0`）、`AGENTS.md`、`THIRD_PARTY_NOTICES.md`（koffi、jpeg-js 与 cua 参考出处）。

### 3.8 失败降级
engine 子进程崩溃/超时 → 该次调用 failed 并自动重启引擎；只有一块屏 → list 正常但提示无副屏/虚拟屏，target 落主屏并警告；目标显示器消失 → 报错列当前显示器并保留 layout 校验要求重新 capture；background PostMessage 失败或窗口不可用 → 回执说明并建议 `inputMode: foreground` 或告知用户；foreground 用户不空闲超 `maxYieldWaitMs` → 不执行并说明 `yielded`；非 win32 → `preflight` 报错（`os: ["win32"]`）。

### 3.9 安全边界
`inputMode: "off"` 时只读；foreground 必过让位；`display_launch` 只接受绝对路径且无 shell；`display_move_window` 只移动明确指定的窗口；不安装驱动、不改显示设置。

### 3.10 验收口径 / 风险与未验证
同 A 的全部门禁。**未验证**：多显示器与虚拟屏实机路径（本机仅 1 块 `\\.\DISPLAY1 1536x864`、无 IddCx 驱动）、background PostMessage 在 Electron/Chromium、提权窗口（UIPI）与游戏上的生效程度 [INFERENCE/未核验]。风险：background 模式对部分窗口无效时只能靠回执如实告知；foreground 模式会动真实光标，靠让位兜底。

---

## 4. 共同约束
- `describe.json` 用 Cortico 0.2.22（本地检出 `<Cortico 检出>`）的 `pnpm describe:extension <包目录>` 生成，`check:extension` 复验（本机证书链跳过 tag 词表时用 `NODE_OPTIONS=--use-system-ca` 重试）。
- 工具名全局唯一：已核索引仓 542 包中 `android_` 0 个、`display_` 0 个；不用已占用的 `screen_`/`mumu_`/`phone_`。
- 不用 `eval`、不拼 shell（固定 argv 数组）、无个人绝对路径（`adbPath` 仅默认值示例，不含用户名硬编码——用 `%LOCALAPPDATA%` 与 `os.homedir()` 推导）。
- `package.json` `files` 含 `src` / `README.md` / `CHANGELOG.md` / `describe.json`；CHANGELOG 有 `## 0.1.0` 段；README 写明前置条件（adb / 虚拟显示驱动或副屏）与隐私边界（截图与设备/屏幕内容送模型端点）。
- 两扩展均 MIT，不抄 AGPL 宿主 `cortico-world-desktop-pet` 代码，只沿用其编号/坐标约定。

## 5. 验收清单（逐条可勾）
- [ ] 静态闸：两包 `pnpm describe:extension` 与 `pnpm check:extension`（Cortico 0.2.22 检出根）退 0。
- [ ] 两包 `pnpm test` 退 0；`pnpm typecheck` 退 0。
- [ ] `python ${FORGE_HOME}/scripts/security_audit.py <repo>` 放行：总分 ≥ 90、SEC-2 无命中。
- [ ] 隔离运行（Cortico 本地检出 + 空 `CORTICO_HOME` 起 core 或 dry-mount）：能加载、工具表可列（`describe.json` 工具名与 `tools()` 一致）。
- [ ] 真机/模拟器实机行为标「未验证」+ 原因（本机 `adb devices` 空、无模拟器）。
- [ ] 多显示器 / 虚拟屏实机行为标「未验证」+ 原因（本机单屏、无虚拟显示驱动）。

## 6. 边界与不做清单
不提供任意 `adb shell`、不管理模拟器进程、不安装/启动 Android 应用包以外的东西、不自动处理密码/支付/验证码/配对；不安装或创建虚拟显示驱动、不改显示分辨率与排列、不跨屏搬用户正在操作的窗口、不向主屏用户的窗口隐式注入输入、不落盘任何截图或设备数据、不引入除 `koffi`/`jpeg-js` 与模板 devDependencies 以外的依赖、不发 npm、不提 PR/issue（发布与外发动作需用户单独确认）。
