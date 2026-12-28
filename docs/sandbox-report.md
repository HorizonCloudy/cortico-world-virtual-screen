# 隔离运行时验证报告（Workflow F / Workflow A 第 6 步）

> 角色：coopanion-forge-sandbox（运行时验证工程师）
> 日期：2026-12-28
> 被测对象（只读，未改扩展代码/测试）：
> - `<HOME>/Documents/Qoder/2026-12-28/4376da03/cortico-world-android`（World id `android`，11 工具）
> - `<HOME>/Documents/Qoder/2026-12-28/4376da03/cortico-world-virtual-screen`（World id `virtual-screen`，12 工具，deps `koffi`/`jpeg-js`，`os: ["win32"]`）
>
> 隔离宿主：本地 Cortico 检出 `<Cortico 检出>`，`package.json` version `0.2.22`，git HEAD `70d4be946119ba896eead05bf225c64e4948c9f6`（2026-12-21），`git status --porcelain` 无改动。Node `v27.0.0-alpha`，`pnpm` 11.28.6。

## 1. 结论（先给答案）

| 验证项 | 结果 | 证据等级 |
|---|---|---|
| `cortico-world-android` 在隔离 core 里加载 | **成功**：`GET /api/extensions` 该包 `state == "loaded"`、`loaded == true`、`worldId == "android"`、`api == 6`、`kind == "world"` | [FACT] §3.1 |
| `cortico-world-virtual-screen` 在隔离 core 里加载 | **成功**：`state == "loaded"`、`loaded == true`、`worldId == "virtual-screen"`、`api == 6`、`kind == "world"` | [FACT] §3.1 |
| 世界激活（`POST /api/worlds/activation`） | **两个都成功**：HTTP 200 `{"ok":true,"result":"…已启用"}`；`GET /api/worlds` 两者 `status == "active"`；配置写入隔离部署 `config.json` 的 `worlds.<id>.enabled: true` | [FACT] §3.2 |
| 工具面注册（只读 `/api/tool-schemas`） | 激活前 12 个工具（无 android/display）；激活后 35 个：`android_*` 11 个 + `display_*` 12 个，`owner` 分别为 `world:android` / `world:virtual-screen` | [FACT] §3.3 |
| 平台自带 HTTP 安装路由（`POST /api/extensions/install`） | **在本机失败（HTTP 400）**，原因为沙箱环境：Node 27 发行版不带 `corepack`，框架 `runPnpm` 写死 `corepack pnpm`；与扩展无关。随后改走路径 A（`file:` 依赖 + 本机 `pnpm install`）装载成功 | [FACT] §2.2、§4 |
| 真实设备/多屏行为 | **未验证**（本沙箱不证明；未调用任何世界工具、未启动引擎子进程） | [未核验] §6 |

一句话：**两个扩展包在这份隔离 core（Cortico 0.2.22 / Node 27 / 端口 18851）里都成功加载为 World 并成功激活、工具已注册；唯一失败点是框架的 HTTP 安装路由依赖缺失的 `corepack`，属沙箱环境配置问题，不归因于扩展。**

## 2. 环境与命令

### 2.1 环境

| 项 | 值 |
|---|---|
| 沙箱根 | `<HOME>/AppData/Local/Temp/forge-sandbox-20261228` |
| `CORTICO_HOME` | `<HOME>/AppData/Local/Temp/forge-sandbox-20261228/home`（空目录起步；部署 `mybot` / bot `cormini` 由 launcher `--create-default` 自建） |
| `CORTICO_EXTENSIONS_DIR` | `<HOME>/AppData/Local/Temp/forge-sandbox-20261228/home/extensions`（不写 `<Cortico 检出>/extensions`） |
| 隔离 WebUI 端口 | `18851`（启动前 `netstat -ano` 确认 18851/18852/18950/19951 空闲；用户宿主占用的 17788 与 7797 未触碰） |
| 其它环境变量 | `CORTICO_START_PAUSED=1`、`CORTICO_OPEN_BROWSER=0` |
| 隔离部署配置 | `<home>/mybot/config.json` 写入 `{"web":{"port":18851}}`；激活后自动追加 `worlds.android.enabled=true`、`worlds.virtual-screen.enabled=true` |
| 日志 | `<sandbox>/logs/*`（stdout 与各路由原始 JSON）；core 运行日志 `<home>/mybot/data/runs/r-20261228-100742-95ff/log.jsonl`（core#1）与 `r-20261228-100832-997c/log.jsonl`（core#2） |

启动方式说明（与 profile §7.1b 的差异，如实记录）：

- 未执行 `node bin/cortico.mjs`，原因是它对 WebUI 产物做新旧校验：`webAssetsProblem(REPO_ROOT)` 返回 `构建后 bots/cormini/webui/strings.de.ts 有改动，另有 69 个源文件有变化`，走 `bin/cortico.mjs` 会触发 `pnpm build:web` 写 `<Cortico 检出>/dist/web`（对共享检出的副作用）。[FACT]
- 改为复刻 `bin/cortico.mjs` 的监管动作（它 `fork(src/launcher.ts, argv, {execArgv:['--import','tsx']})`）：先用 launcher 自己的 `--create-default` 建部署，再用同样命令形态起 core：`node --import tsx src/launcher.ts mybot`。core 启动表里仅多一行 `⚠ WebUI 产物需要重建…`（静态页可能偏旧，API 路由不受影响）。[FACT]

### 2.2 可复现命令与结果

以下命令都在 `<Cortico 检出>` 下执行，`SB=<HOME>/AppData/Local/Temp/forge-sandbox-20261228`，并预设 `CORTICO_HOME=$SB/home`、`CORTICO_EXTENSIONS_DIR=$SB/home/extensions`、`CORTICO_START_PAUSED=1`、`CORTICO_OPEN_BROWSER=0`。

| # | 命令 | 结果 |
|---|---|---|
| 1 | `node --import tsx src/launcher.ts --create-default` | 输出 `mybot`，退出码 0；生成 `<home>/mybot/deployment.json`（`{"bot":"cormini"}`）与 `.onboarding` |
| 2 | `node --import tsx src/launcher.ts mybot > $SB/logs/core1-stdout.log 2>&1`（后台，core#1，空扩展目录） | 端口 18851 就绪；Windows PID **9296**（`--import tsx src/launcher.ts mybot`，监听 18851） |
| 3 | `curl -s -o … -w "%{http_code}" http://127.0.0.1:18851/api/status` 等 5 条 GET | 全部 HTTP 200，curl 退出码 0（见 §3 基线） |
| 4 | `curl -s -o … -w "%{http_code}" -X POST http://127.0.0.1:18851/api/extensions/check -H "Content-Type: application/json" -d '{"target":{"path":"<HOME>/Documents/Qoder/2026-12-28/4376da03/cortico-world-android"}}'` | HTTP 200，退出码 0：`{"name":"cortico-world-android","version":"0.1.0","kind":"world"}` |
| 5 | `curl -s -o … -w "%{http_code}" -X POST http://127.0.0.1:18851/api/extensions/install -H "Content-Type: application/json" -d '{"path":"<HOME>/Documents/Qoder/2026-12-28/4376da03/cortico-world-android"}'` | **HTTP 400**，退出码 0（curl 正常返回）；响应体见 §4.1，`core#1` 日志同记一条 `ERROR webui: 扩展安装失败` |
| 6 | `taskkill /PID 9296 /T /F` | 成功终止 PID 38340（子）与 9296；`netstat` 确认 18851 已释放 |
| 7 | 路径 A 安装：写 `<home>/extensions/package.json`（`cortico-world-android` / `cortico-world-virtual-screen` 均为 `file:<包绝对路径>`，`packageManager: pnpm@11.28.6`，`pnpm-workspace.yaml` 为空文件），在 `<home>/extensions` 跑 `pnpm install --config.strict-dep-builds=false` | **退出码 0**，1.2s；`+ cortico-world-android 0.1.0`、`+ cortico-world-virtual-screen 0.1.0`；输出 `Ignored build scripts: koffi@3.5.1.`；两个包经硬链接进 `node_modules/.pnpm/…`，virtual-screen 的 `koffi`、`jpeg-js` 在 virtual store 内正确链接（原包目录 node_modules 未被共享写入）；全量输出存 `logs/pnpm-install.log` |
| 8 | `node --import tsx src/launcher.ts mybot > $SB/logs/core2-stdout.log 2>&1`（后台，core#2，两包已安装） | 端口 18851 就绪；Windows PID **58516**；stdout 打出两行 `扩展: … → World android/virtual-screen`（见 §3.4） |
| 9 | `GET /api/status`、`GET /api/run/lifecycle`、`GET /api/extensions`、`GET /api/worlds`、`GET /api/tool-schemas`、`GET /api/webui/manifest` | 全部 HTTP 200，退出码 0（原始 JSON 存 `logs/core2-*.json`） |
| 10 | `POST /api/worlds/activation` body `{"id":"android","enabled":true}` 与 `{"id":"virtual-screen","enabled":true}` | 均 HTTP 200 `{"ok":true,"result":"…已启用"}` |
| 11 | 激活后 `GET /api/worlds`、`GET /api/tool-schemas` | HTTP 200；两世界 `status:"active"`，工具 35 个（§3.2、§3.3） |
| 12 | `taskkill /PID 58516 /T /F` | 成功终止 PID 63080（子，esbuild）与 58516；`netstat` 确认 18851 已释放；无残留沙箱进程 |

## 3. 加载证据

### 3.1 `GET /api/extensions`（core#2，HTTP 200，`logs/core2-extensions.json`）

`dir = <HOME>\AppData\Local\Temp\forge-sandbox-20261228\home\extensions`，`platform = win32`，共 9 条（2 个扩展包 + 7 条 `builtin:*`）。两个被测包的完整关键字段：

```json
{
  "name": "cortico-world-android",
  "spec": "file:<HOME>/Documents/Qoder/2026-12-28/4376da03/cortico-world-android",
  "version": "0.1.0",
  "installedVersion": "0.1.0",
  "kind": "world",
  "api": 6,
  "worldId": "android",
  "label": "Android 设备",
  "webUiClient": false,
  "webUi": "none",
  "loaded": true,
  "state": "loaded",
  "enabled": false,
  "metadata": { "license": "MIT", "engines": ">=22", "dependencies": [], "keywords": ["cortico-world","cortico"] }
}
```

```json
{
  "name": "cortico-world-virtual-screen",
  "spec": "file:<HOME>/Documents/Qoder/2026-12-28/4376da03/cortico-world-virtual-screen",
  "version": "0.1.0",
  "installedVersion": "0.1.0",
  "kind": "world",
  "api": 6,
  "worldId": "virtual-screen",
  "label": "虚拟屏幕",
  "webUiClient": false,
  "webUi": "none",
  "loaded": true,
  "state": "loaded",
  "enabled": false,
  "metadata": { "license": "MIT", "engines": ">=22", "dependencies": ["jpeg-js","koffi"], "keywords": ["cortico-world","cortico"] }
}
```

说明：两条均无 `reason`、无 `warnings`、无 `error`（`state` 由 `src/extensions.ts` 的 `list()` 五态判定算出，`loaded` 为装载器置位）。`enabled:false` 是 `core#2` 首次查询（激活前）的值；激活后见 §3.2。

core#1 基线（空扩展目录）对照：`/api/extensions` 只含 7 条 `builtin:*`；`GET /api/status` 200、`GET /api/run/lifecycle` 200。

### 3.2 激活回执与 `/api/worlds`

`POST /api/worlds/activation`（`logs/core2-activate-*.json`）：

```json
{"ok":true,"result":"Android 设备（android）已启用"}
{"ok":true,"result":"虚拟屏幕（virtual-screen）已启用"}
```

激活前 `GET /api/worlds`：两世界 `{"id":"android","status":"inactive","label":"Android 设备","declared":false}`、`{"id":"virtual-screen","status":"inactive","label":"虚拟屏幕","declared":false}`；`logs/core2-worlds.json`。

激活后 `GET /api/worlds`（`logs/core2-worlds-after.json`，节选）：

```json
{ "id": "android", "status": "active", "label": "Android 设备", "declared": false, "workspace": "worlds/android",
  "visible": true, "prefixDrifted": false,
  "tools": ["android_devices","android_connect","android_disconnect","android_pair","android_screenshot",
            "android_ui_dump","android_tap","android_swipe","android_input","android_key","android_app_start"] }
{ "id": "virtual-screen", "status": "active", "label": "虚拟屏幕", "declared": false, "workspace": "worlds/virtual-screen",
  "visible": true, "prefixDrifted": false,
  "tools": ["display_list","display_select","display_capture","display_windows","display_move_window","display_launch",
            "display_click","display_move","display_drag","display_scroll","display_type","display_key"] }
```

两者都带 `envPrompt`（android 的提示里 `adb：已找到 adb：<HOME>\adb\platform-tools\adb.exe`，来自 `envPromptVars()` 的 `existsSync` 探测，未执行 adb；virtual-screen 显示 `输入模式：background；目标显示器配置：自动；最近枚举到的显示器数量：未知`，即 `displaysCache` 为空、引擎未启动）。[FACT：读码 `cortico-world-android/src/world.ts:104-166` + 上述响应]

隔离部署 `config.json` 落盘：

```json
{ "web": { "port": 18851 }, "worlds": { "android": { "enabled": true }, "virtual-screen": { "enabled": true } } }
```

### 3.3 工具面（只读 `GET /api/tool-schemas`）

- 激活前：`count = 12`（`read_file, write_file, edit_file, append_file, delete_file, move_file, list_files, glob_files, grep_files, save_blob, console_send, end_turn`），无任何 `android_*` / `display_*`。
- 激活后：`count = 35`；`android_*` 11 个归属 `owner.id = "android"`（`Android 设备`）；`display_*` 12 个归属 `owner.id = "virtual-screen"`（`虚拟屏幕`）；其余 12 个为 persona/console 原有工具。未调用任何世界工具。

### 3.4 启动表与运行日志

`core#2` stdout（`logs/core2-stdout.log`，节选，原样）：

```
  World:    console
  World:    qq · 未激活
  World:    bilibili · 未激活
  World:    minecraft · 未激活
  World:    websearch · 未激活
  World:    android · 未激活
  World:    virtual-screen · 未激活
  扩展:      cortico-world-android@0.1.0 → World android
  扩展:      cortico-world-virtual-screen@0.1.0 → World virtual-screen
  主模型:    未配置；请在 WebUI「模型供应商」页选择连接与模型
  ⏸ 已暂停
[10:08:51.222] INFO  core: World 已启动: android
[10:08:51.234] WARN  core.loop/prefix-reload: 当前session系统前缀已重载 { keptMessages: 0 }
[10:08:51.237] WARN  webui: World 激活状态已改 { id: 'android', enabled: true }
[10:08:51.412] INFO  core: World 已启动: virtual-screen
```

`core#2` 运行日志 `home/mybot/data/runs/r-20261228-100832-997c/log.jsonl` 与两扩展相关行：

```json
{"seq":7,"level":"info","area":"core","msg":"World 已启动: android"}
{"seq":8,"level":"warn","area":"core.loop","msg":"当前session系统前缀已重载","event":"prefix-reload","data":{"keptMessages":0}}
{"seq":9,"level":"warn","area":"webui","msg":"World 激活状态已改","data":{"id":"android","enabled":true}}
{"seq":10,"level":"info","area":"core","msg":"World 已启动: virtual-screen"}
```

观测到的小异常（如实记录，不猜测根因）：`log.jsonl` 共 12 行，`seq` 在 10 与 13 之间缺 11/12；`virtual-screen` 激活对应的 `World 激活状态已改` 行未在日志文件出现（HTTP 回执 200 `ok:true`、`World 已启动: virtual-screen` 与 `config.json` 落盘都在）；稍后 `seq 13/14` 是 android 的重复行（`"repeat":1`）。无任何与扩展相关的 `ERROR`、`导入失败`、`id 已被占用`、`不能加载` 行。[FACT：文件内容；根因未定 [未核验]]

`core#1` 日志（安装失败那次）唯一错误行：

```json
{"seq":6,"level":"error","area":"webui","msg":"扩展安装失败","data":{"target":{"path":"<HOME>/Documents/Qoder/2026-12-28/4376da03/cortico-world-android"},"error":"pnpm add 退出码 1:\n'corepack' …"}}
```

## 4. 归因

### 4.1 唯一失败：`POST /api/extensions/install` → HTTP 400

原始响应（`logs/core1-install-android.json`；错误串是 Windows 控制台 GBK 被按 UTF-8 读出的乱码，归一化后即 `'corepack' 不是内部或外部命令，也不是可运行的程序或批处理文件。`）：

```json
{"error":"pnpm add 退出码 1:\n'corepack' 不是内部或外部命令，也不是可运行的程序或批处理文件。"}
```

- 归类：**沙箱/环境配置错**（不是扩展缺陷，也不是依赖缺失）。[FACT]
- 依据：
  1. 本机 Node `v27.0.0-alpha` 安装目录 `C:/Program Files/nodejs` 下只有 `npm*`，无 `corepack*`；Shell 实测 `corepack --version` 走 `cmd` 报「不是内部或外部命令」，而 `pnpm --version` 正常返回 `11.28.6`。[FACT]
  2. 框架安装事务 `ExtensionManager.runPnpm`（`<Cortico 检出>/src/extensions.ts:606-620`）写死 `spawn('corepack', ['pnpm', ...args])`；同一仓的 `bin/cortico.mjs:94-98` 则会回退到 `pnpm`。因此这是框架与「无 corepack 的 Node 发行版」的环境不匹配，任何扩展（含官方包）在本机走 HTTP 安装都会撞同一条错，不是被测包的属性。[FACT：读码 + 实测]
  3. 安装前预检 `POST /api/extensions/check` 对同一路径返回 200 且 `kind: "world"`，说明 manifest 合法；`prepareDir()` 已写出 `<home>/extensions/package.json`（`{"name":"cortico-extensions","private":true,"dependencies":{},"packageManager":"pnpm@11.28.6"}`）与空 `pnpm-workspace.yaml`。[FACT]

### 4.2 加载与激活无失败

- 两个包 `state = "loaded"`，无 `reason`/`warnings`；`pnpm install` 退出码 0；`koffi`、`jpeg-js` 在 virtual store 内链接就位；`koffi` 3.5.1 构建脚本被 pnpm 忽略（`Ignored build scripts: koffi@3.5.1`），但其预编译可选依赖 `@koromix/koffi-win32-x64@3.5.1`（`win32_x64` 目录）随包安装到位，且 `koffi` 只在 `engine-win32.ts` 里被动态 `import koffi from 'koffi'`（`cortico-world-virtual-screen/src/engine-win32.ts:19`），本沙箱未触发引擎，故未实际加载 koffi 原生模块。[FACT：读码与目录清点；koffi 运行时加载 [未核验]]
- 启动期核心子进程只有 tsx 的 `esbuild.exe` 常驻服务，没有引擎子进程、没有 adb 子进程（激活只调用了两 World 的空 `start()`/构造器）。[FACT：`Win32_Process` 子进程清点]
- 扩展代码/测试未做任何修改；`<Cortico 检出>` 工作区 `git status --porcelain` 为空（未触发 `build:web`，未写 `dist/`）。[FACT]

## 5. 清理情况

- 已停止（只杀自己启动的进程树，`taskkill /PID <pid> /T /F`，未按进程名杀）：
  - core#1：Windows PID `9296`（子 PID `38340`），10:08 终止；端口 18851 释放。
  - core#2：Windows PID `58516`（子 PID `63080` esbuild.exe），10:10 终止；端口 18851 释放。
- 复核：`netstat -ano` 无 18851 监听；`Get-CimInstance Win32_Process` 中 `launcher.ts mybot` 进程数为 0、无命令行引用 `forge-sandbox-20261228` 的残留进程。
- 用户宿主未触碰：`Coopanion.exe` 仍在运行，`127.0.0.1:17788`（控制台）与 `127.0.0.1:7797`（桌宠服务）仍由原 PID `50596` 监听，未启停、未写其数据目录。
- 保留供复核（未删）：
  - `<HOME>/AppData/Local/Temp/forge-sandbox-20261228/home`（`CORTICO_HOME`：隔离部署 `mybot`、`extensions/`、`data/runs/*/log.jsonl`）
  - `<HOME>/AppData/Local/Temp/forge-sandbox-20261228/logs`（stdout 与各 HTTP 响应原件）
  - `<HOME>/AppData/Local/Temp/forge-sandbox-20261228/probe-install`（pnpm `file:` 安装行为预演目录，非必需）
  - 一行清理命令（复核完再执行）：`rm -rf "<HOME>/AppData/Local/Temp/forge-sandbox-20261228"`

## 6. 边界声明

- 本沙箱只证明：两个扩展包能被隔离 core（Cortico 0.2.22）从 `extensions/` 装载为 World（`state=loaded`）、能被热激活（`status=active`）、其工具能注册进工具表（`/api/tool-schemas`）。不能证明「已加载 = 已启用后的行为正确」，也不能证明任何工具调用。 [FACT / 边界]
- 未验证（保持 [未核验]，属用户环境验收）：adb 真机/模拟器路径（`android_devices`、`android_screenshot`、`android_tap` 等）与 `adbPath` 解析后的实际执行；Windows 多显示器 / 虚拟显示驱动的 `display_*` 行为；`display_launch` / `foreground` 输入与让位；`engine-child.ts` + `koffi` 原生模块在真实子进程里的运行；`web.port` 以外的部署配置与模型接入。
- 未验证原因：本沙箱纪律（不接触真实设备/屏幕、不调用工具触发引擎/桌面动作），且总线暂停、主模型未配置，core 不会自主调用工具。
- 与 profile 的相关差异如实备注：profile §7.2 的行号按 0.2.21/0.2.16 记；本地 0.2.22 的 `src/web/server.ts` 中 `/api/worlds`、`/api/worlds/activation`、`/api/run/lifecycle`、`/api/extensions`、`/api/extensions/check`、`/api/extensions/install`、`/api/tool-schemas`、`/api/webui/manifest` 均存在（分别在 1945/1977/2012/2017/2110/2129/2268/2291 行）并实测可用；`src/extensions.ts` 的 `LENIENT_BUILDS`/`UNDECIDED_BUILD` 锚点在 525/543 行（profile 记 498/516，行号漂移，语义一致）；契约档位 `EXTENSION_API_VERSIONS` 仍为 world 6 / provider 6 / bot 7（`src/extensions/manifest.ts:23-27`）。
