# 1a 先搜后建（rbb）报告：安卓模拟器链接扩展 · 虚拟屏幕扩展

- 执行者：coopanion-forge-market-research（生态调研分析师）
- 日期：2026-12-28（检索时段 09:18–09:26 +08:00，见各轮）
- 分母：索引仓 `Pal-AI-Lab/cortico-extensions` 本地克隆 @ `104f47c7a79fcc53f296ab40f77bbf548e6ddf17`（2026-12-27T21:08:49Z）：`catalog.json` 542 个包、`packages/` 542 个文件、`comments/` 172 个文件（顶层评论 722、回复 529、`total` 字段合计 1251）[FACT]。与 profile §8.2（2026-11-15 快照 353）不是同一分母，本文所有百分比只用 542。
- 性质：只做调研与报告，未写代码、未写任何扩展文件。

---

## 1. 一句话任务与交付物类型判定

**任务**：为 Coopanion 自建两个 Cortico World 扩展——(A)「安卓链接」：经 adb 通用操作安卓模拟器与真机（设备发现、截图、点击、滑动、输入、控件树、启动应用）；(B)「虚拟屏幕」：给 Coopanion 一块独立目标显示器（虚拟屏或副屏），在指定显示器上截图 / 操作窗口 / 输入，尽量不干扰用户物理屏与键鼠。

**类型判定**：两者都是 **Cortico 扩展，`cortico.kind = "world"`，`cortico.api = 6`** [FACT]。依据：

| 依据 | 证据 |
|---|---|
| 契约锚 | 本地 `<Cortico 检出>`（0.2.22，git `70d4be94`，2026-12-21）`src/extensions/manifest.ts:24-26`：`world: 6, provider: 6, bot: 7` [FACT] |
| 宿主 | 本机已装 Coopanion 0.2.31（`resources/app/package.json` 的 `version`）[FACT]；本地 `<Coopanion 检出>` 仓 HEAD `44457dde` 是 0.2.29，版本号与安装体不同，规范以安装体为准 |
| 内容判型 | 两者都是「给 bot 一张工具表 + 配置」的 World；不是形象包（`figure.json`，manifest 2 / api 2），不按包名判 [FACT，profile §1.2 / §8.1] |
| 与本轮候选对比 | 候选 mumu / phone-alont1 / cua-alont1 / hands 的 npm `cortico.kind` 均为 `world` [FACT，`npm view`] |

---

## 2. 关键词扩展（独立步骤，不计轮次）

| 类别 | 词 |
|---|---|
| 功能词 | android emulator control、adb screenshot、tap / swipe / text、UI hierarchy（控件树）、device discovery、app launch、virtual display、second screen / secondary monitor target、isolated input、window automation、multi-monitor |
| 领域词 | Cortico World、Coopanion、桌宠、陪玩手游、安卓自动化、云手机、多屏办公、副屏看视频 |
| 机制词 | adb、adb connect、adbkit、scrcpy、uiautomator dump、`input tap`、MuMuManager、MuMu 12（16384）/ MuMu 6（7555）/ 雷电 LDPlayer / 夜神 Nox、ADBKeyboard、IddCx、Virtual-Display-Driver、SendInput、SetCursorPos、BitBlt、EnumDisplayMonitors、per-monitor DPI aware v2、GetLastInputInfo、koffi、engine child process |
| 竞品 / 引用词 | cortico-world-mumu、cortico-world-phone-alont1、cortico-world-hands、cortico-world-cua-alont1、cortico-world-cua、cortico-world-screen-look、cortico-world-screen-companion、cortico-world-localvision、内置 `pet_cua_*` / `cortico-world-desktop-pet`；外部：scrcpy、Appium、VirtualDrivers/Virtual-Display-Driver |

---

## 3. 三轮检索记录

### 轮 1 — GitHub 仓库与代码（来源：`gh` CLI、本地两个克隆、本机已装宿主）

时间：2026-12-28 09:18–09:24 +08:00

| 检索串 / 命令 | 命中摘要 |
|---|---|
| `gh repo list Pal-AI-Lab --limit 50` | 13 个仓：cortico-extensions（5★，2026-12-28T01:20:37Z）、Coopanion（4324★，2026-12-27T16:06:43Z）、Cortico（397★，2026-12-26T15:55:48Z）、CooLink（0★，2026-12-25，手机端伴侣）、cortico-world-cua（1★，2026-09-24T21:56:46Z）、cortico-world-vtuber（4★）、cortico-world-desktop-pet（0★，2026-09-24T21:56:51Z）、cortico-world-qqbot（0★）、cortico-world-coocowork（0★）、Cortina、ThereIsNoApp、META-TINA。无安卓控制仓、无虚拟屏仓 [FACT] |
| `gh search repos "cortico-world in:name" --limit 15` | 社区 World 仓（qq / figure / netease / browser / self-evolution / bottle / terrarium / parlor 等），无安卓、无虚拟屏 [FACT] |
| `gh search repos "cortico android in:name,description,readme"` | 最近命中：Pal-AI-Lab/CooLink（手机端 Coopanion）、maomaoyu61/coopanion-android、qiushi-l/coopal-android（把 Coopanion 做成安卓 App，不是用 adb 控制安卓）[FACT] |
| `gh search repos "cortico emulator in:name,description"` | 0 条 [FACT] |
| `gh search repos "cortico adb in:name,description"` | 0 条 [FACT] |
| `gh search repos "cortico world cua in:name,description"` | 仅 Phantivia/cortico-world-cua（0★，2026-10-02T04:19:45Z）[FACT] |
| `gh search repos "cortico-world-mumu in:name"` / `"cortico-world-hands in:name"` / `"cortico-world-phone in:name"` / `"cortico-world-cua in:name"` | mumu、hands：0 条；`cortico-world-phone` 只命中 biliye/cortico-world-phone（QQ 语音来电，**不相干**）；cua 只命中 Phantivia/cortico-world-cua [FACT] |
| `gh api repos/Pal-AI-Lab/cortico-world-cua` | stars 1、forks 1、MIT、created 2026-09-24T03:38:38Z、pushed_at 2026-09-24T21:56:46Z、open_issues 0 [FACT]；本地克隆 `.../forge-1a-20261228/cortico-world-cua` HEAD `ce44ed7f` 2026-09-24T03:06:06Z；`package.json`：name=cortico-world-cua 0.1.2、`cortico.kind=world`、`api: 5`、license MIT、repository 写 `Phantivia/cortico-world-cua`（该仓也存在，0★，pushed 2026-10-02T04:19:45Z）[FACT] |
| `gh api repos/alont123/cortico-extensions-alont1` + `contents/packages` | **本轮最重要新发现**：alont1 的包并非无源码仓。`alont123/cortico-extensions-alont1` 是 MIT 的 35 包 monorepo（0★，pushed 2026-10-28T05:48:38Z，首次公开 2026-10-28），内含 `packages/cortico-world-phone-alont1`（基线 0.1.2，api 6）与 `packages/cortico-world-cua-alont1`（基线 0.2.2，api 6），但 **npm 发布体已到 0.2.1 / 0.2.6**，且两份 package.json 的 `repository` 仍为 null [FACT] |
| `gh api repos/Pal-AI-Lab/Coopanion/contents/packages/cortico-world-desktop-pet/...` | **第二个新发现**：宿主内建桌宠的 CUA 源码在 Coopanion 主仓公开——`cortico-world-desktop-pet` 0.2.0、api 6、AGPL-3.0-or-later；`src/cua/` 含 `cua.ts`、`engine-child.ts`、`engine/display.ts`、`engine/win32.ts`、`engine/darwin.ts`、`engine/linux.ts` 等。独立仓 `Pal-AI-Lab/cortico-world-desktop-pet`（MIT，0★，2026-09-24）没有 `src/cua/`（contents 404），已落后于主仓 [FACT] |
| 本机已装宿主 `<HOME>/AppData/Local/Programs/Coopanion/resources/app/node_modules/cortico-world-desktop-pet` | describe.json 有 21 个 `pet_*` 工具，其中 14 个 `pet_cua_*`：`pet_cua_screenshot` 参数 `display`（integer ≥1，"1 = leftmost"），另有 click / move / drag / mouse_down / mouse_up / scroll / type / key / windows / focus / wait / zoom / open_settings [FACT]。`src/cua/engine/display.ts` 按 x/y 排序编号、`layoutOf()` 生成排列签名；`win32.ts` 用 `EnumDisplayMonitors` 枚举、`BitBlt` 分屏截图、`SendInput` + `SetCursorPos` 注入、`GetLastInputInfo` 判使用者空闲；`grep -rniE "iddcx|virtual display|虚拟显示|虚拟屏" src/` → 0 命中 [FACT] |
| 本地索引仓全量扫描（542 包） | 工具名前缀计数：`mumu_` 7、`phone_` 17（= phone-alont1 的 11 + 不相干的 cortico-world-phone 6）、`screen_` 21（全部是 screen-sense 的 screen_photo_* 与 screen_companion_*，无 `screen_list`/`screen_capture`）、`cua_` 16、`pet_` 5、`android_` 0、`display_` 0、`monitor_` 0、`virtual_` 0、`hand_` 0（hands 的索引 describe 为空）[FACT]。整包 JSON 词边界匹配 `adb` 仅 2 包：cortico-world-mumu、cortico-world-phone-alont1 [FACT]。关键词计数：`虚拟屏` 0、`虚拟显示` 0、`virtual display` 0、`virtual screen` 0、`scrcpy` 0、`uiautomator` 0、`控件树` 0、`多屏` 2（localvision、screen-companion）、`多显示器` 2（checkin、ocr）、`multi-monitor` 1（perch，桌宠窗口定位）[FACT] |
| `grep` profile + 市场 7 包引用 `pet_cua` | 市场无任何包声明 `pet_cua_*` 工具；7 个包（journey、music、astrbot、auto-interact、dafeiyu、localvision、siyu-tools）在文本里引用它 → `pet_cua_*` 的正源是宿主内建 desktop-pet，不是市场包 [FACT] |

### 轮 2 — 包生态与清单（来源：npm registry、`npm search`、索引仓 `packages/`）

时间：2026-12-28 09:21–09:23 +08:00

| 检索串 / 命令 | 命中摘要 |
|---|---|
| `npm view <pkg> name version license repository.url time.modified cortico.kind cortico.api os` × 7 包 | `cortico-world-mumu` 0.1.0 MIT 2026-10-28T08:14Z kind=world api=6，无 repository；`cortico-world-phone-alont1` 0.2.1 MIT 2026-10-26T04:43Z os=["win32"] api=6，无 repository；`cortico-world-hands` 0.22.1 MIT 2026-12-08T19:51Z api=**5**，无 repository；`cortico-world-cua-alont1` 0.2.6 MIT 2026-10-26T04:41Z os=["win32"] api=6，无 repository；`cortico-world-cua` 404（未发 npm）；`cortico-world-android` 404、`cortico-world-virtual-screen` 404（包名可用）[FACT] |
| `curl https://registry.npmjs.org/<pkg>` 读 readme 与 maintainers | mumu：maintainer `bailanjieg`（非 GitHub 用户）；README 自认「`input text` 只认 ASCII，中文得走输入法，这里不做」「`describe.json` 是这次手写的（手边没有 Cortico 源码仓，跑不了 `pnpm describe:extension`）」「面向 MuMu 模拟器」[FACT]。phone-alont1：maintainer `alont1`；README 写 `phone_text`「输入 ASCII（中文有限制）」且必填 `mumuDir`、`vmIndex`、含 `phone_sh`「任意 adb shell」[FACT]。hands：maintainer `mokils`；README 自称 api = 6、工具是 root/eyes/shell 三通道的 `hand_*` [FACT]。cua-alont1：maintainer `alont1`；README 自称「主屏幕」「默认只读，动手要主人显式打开」（`worlds.cua.allowInput` 默认 false、`idleMs` 1200）[FACT] |
| 版本数（registry `versions`） | mumu 2 个（0.0.0-stage, 0.1.0）；phone-alont1 8 个；cua-alont1 8 个；hands 149 个（0.0.0-stage → 0.22.1）[FACT] |
| `npm search --parseable --searchlimit=15 "cortico-world android"` / `"cortico-world adb"` / `"cortico-world emulator"` / `"cortico-world display"` / `"cortico-world screen"` / `"cortico-world virtual"` | 相关命中只有 cortico-world-hands（android / adb / display 三组）；cortico-world-mumu 与 phone-alont1 未进这些搜索前 15（关键词不含 "cortico-world android" 连续串）。screen 组返回 screen-sense / screen-diary / screen-canvas / screen-peek / screen-companion / screen-look 全为「看屏 / 陪伴 / 画布」；virtual / display / emulator 组的其余结果是无关 npm 包（adbkit、appium-adb、rc-virtual-list 等）[FACT] |
| `curl https://registry.npmjs.org/-/v1/search?text=cortico-world-display&size=5` | 无相关包（返回 qq / self-evolution / parlor 等）[FACT] |
| 索引仓 `packages/` 读 describe | cortico-world-mumu：7 工具（state/screenshot/tap/swipe/key/text/app_start）、`cortico.tags=["android","adb","game"]`（android、adb 不在 TAGS.md 29 词表内，scan 只留 `game`）；phone-alont1：11 工具，tags `["apps","external-setup","unsafe","sensitive-data"]`，`phone_text` 索引描述写「中文/日文等 Unicode 会自动切到 ADBKeyboard」，与 README「中文有限制」矛盾；hands：describe 文件只有 `{schema,name,version}`，无工具元数据；cua-alont1：16 工具，`cua_screenshot` 描述「截取主屏幕」；screen-look：`cortico.tags` 的 `display` 是配置项、工具 0 个事件 2 个、许可 AGPL-3.0-or-later；screen-companion：9 工具全为 screen_companion_* 看屏/记忆，配置含「显示器 id」；localvision：4 工具全截图/视觉，参数 `display`（1 起、1=最左），描述写「坐标可直接传给内置 pet_cua_click」[FACT] |
| 索引仓 `catalog.json` 读候选元数据 | mumu：下载 total 973 / week 25、discussion #419、1 条评论、summary.tools 7；phone-alont1：3427 / 51、discussion #163、0 评论、11 工具；hands：33564 / 754、discussion #192、0 评论、summary 为空；cua-alont1：4338 / 70、discussion #90、0 评论、16 工具 3 事件；screen-companion：1778 / 73、1 评论；screen-look：1099 / 21；localvision：4476 / 27、2 评论。下载数为索引仓 2026-12-27 快照口径 [FACT] |
| 全市场 542 描述词扫描 | 无任何包以「创建/挂载虚拟显示器」或「向指定显示器隔离注入输入」为功能；`副屏` 仅 2 包（postcard、presence，排版/存在感语义）；`多屏` 仅 localvision（截图选屏）与 screen-companion（截图选屏）；`多显示器` 仅 checkin、ocr（区域坐标可为负）[FACT] |

### 轮 3 — 人已经提过吗（来源：索引仓 `comments/`、`gh search issues`、`gh api` issue 详情）

时间：2026-12-28 09:20–09:25 +08:00

| 检索串 / 命令 | 命中摘要 |
|---|---|
| `grep -rlniE "虚拟屏\|副屏\|虚拟显示\|多屏\|双屏\|多显示器\|virtual display\|virtual screen\|multi.?monitor\|DISPLAY2" comments/`（172 文件） | 仅 1 个文件：`comments/cortico-world-screen-companion.json`——用户 2026-12-27T15:01:53Z：「显示器设成 DISPLAY2 时截回来整张纯黑，可那块屏是开着的；留空或者 DISPLAY1 都正常。」是 bug 反馈，不是功能请求 [FACT] |
| `grep -rliE "模拟器\|mumu\|夜神\|雷电\|真机\|投屏\|scrcpy\|uiautomator\|控件树" comments/`；`grep -rliE "\badb\b" comments/` | 模拟器 / adb / 控件树 / scrcpy / 投屏 / uiautomator：**0 条**；`真机` 3 条均为「硬件实机测试」语义（gpt-sovits、netease-companion、coopani-music），与安卓设备无关；`comments/cortico-world-mumu.json` 唯一评论（2026-10-30T07:27:35Z）：「能用这个让大肥鱼帮我玩手游吗」——使用诉求，不是功能请求 [FACT] |
| `gh search issues '虚拟屏' --repo Pal-AI-Lab/Coopanion --repo Pal-AI-Lab/Cortico --repo Pal-AI-Lab/cortico-extensions`（同跑 `虚拟显示器`、`副屏`、`多显示器`） | 命中的全是多屏显示 bug / 桌宠窗口定位（#908 DWM 重启后副屏黑屏、#453/#395 缩放不同偏移、#869 跨屏走动、#11、#287「多屏时请标明坐标基准是哪块屏」closed），以及 #514 云端/无头部署、Cortico#157 控制台 UX。无「虚拟目标屏 / 独立显示器给 bot 用」的需求帖 [FACT] |
| `gh search issues '安卓 模拟器'`、`'模拟器'`、`'adb'`、`'android'` | 「安卓 模拟器」0 条；「模拟器」命中无关（实时模型、无头部署、Minecraft 等）；「adb」仅 Coopanion#803（启动无响应，无关）；「android」命中 Coopanion#167「希望增加 Android 端：复用同一套核心与记忆」（closed，指安卓壳 App，不是 adb 控模拟器）、#676、#632；cortico-extensions#926/#519/#518（收录/认证贴）、#398 [FACT] |
| `gh api repos/Pal-AI-Lab/cortico-extensions/issues/398` | 标题「[other] cortico-world-hands 与宿主上版契约兼容层冲突，导致 Coopanion 启动即崩」，2026-10-28 提、2026-10-29 关；正文：实测 0.20.18「manifest 里 `cortico.api = "world"`、`cortico.api = 5`；但包内 README 写的是 `api = 6`」，装到 Coopanion 0.2.13 后 `RangeError: Maximum call stack size exceeded` 在上一版契约兼容层 [FACT] |
| `gh api repos/Pal-AI-Lab/Coopanion/issues/935`（open，2026-12-17） | 议题：内置扩展与市场上同名/同源包重合时如何处理（内置 World 为 console、desktop-pet、coopanion）。说明「内置桌宠」与「市场 World」是两套存在，本报告把内建 `pet_cua_*` 单列 [FACT] |
| `gh api repos/Pal-AI-Lab/Coopanion/issues/946`（closed，2026-12-18 → 2026-12-21） | 「电脑操作能否按需连续观察几秒画面，并听取指定应用的播放声音？」——对 `pet_cua_screenshot`/`pet_cua_wait` 的增量请求，不涉及虚拟屏或独立目标显示器 [FACT] |

**三轮小结**：安卓方向有 3 个市场 World（mumu、phone-alont1、hands）与 1 个桌面 CUA（cua-alont1）+ 2 个未发 npm 的桌面 CUA（cortico-world-cua、内建 pet_cua），全部是「MuMu 单模拟器 / 设备内无障碍 / 主屏」取向；**虚拟屏方向在 542 个市场包里 0 候选**，只有宿主内建 pet_cua 已有多显示器截图这一半能力，与 OS 级虚拟显示驱动（非 Cortico 扩展）。两类需求在 comments 与官方 issue 里均无人正式提过功能请求。

---

## 4. 候选清单表（细评 6 个 + 旁证）

| # | owner/name（npm 包） | stars | 最近提交 / 发布时间 | 许可 | 缺什么（相对本次需求） | 命中来源（轮次＋检索串） |
|---|---|---|---|---|---|---|
| 1 | npm `cortico-world-mumu`（maintainer bailanjieg；**无公开仓库**） | 未取到（无公开仓库） | npm 0.1.0 发布 2026-10-28T08:14Z（仅 2 个版本） | MIT | ① 只 MuMu（单设备默认 `127.0.0.1:16384`），无设备发现、无多设备、无真机；② 无控件树；③ `mumu_text` 只 ASCII；④ 无长按/多指；⑤ `describe.json` 手写、tags 含词表外 `android`/`adb`（索引只剩 `game`）；⑥ 无仓库 → 无法提 PR、无法 Fork 同步。有：7 工具、坐标=最近截图像素、`allowPackages` 白名单、下载 973（总）/25（周） | 轮 2 `npm view cortico-world-mumu`、`npm search "cortico-world android"`、registry readme、`packages/cortico-world-mumu.json`；轮 1 `gh search repos "cortico-world-mumu in:name"`（0）；轮 3 `comments/cortico-world-mumu.json` |
| 2 | npm `cortico-world-phone-alont1`（源码 `alont123/cortico-extensions-alont1` 的 `packages/cortico-world-phone-alont1`） | 0★（monorepo） | npm 0.2.1 发布 2026-10-26T04:43Z（8 版本）；monorepo 最后提交 2026-10-28T05:48:37Z，源码基线 0.1.2 | MIT | ① 硬绑 MuMuManager（必填 `mumuDir`、`vmIndex`，os 仅 win32），`phone_launch`/`phone_close` 是 MuMu 实例开关而非通用 adb；② 无真机、无设备发现；③ 无控件树；④ Unicode 输入自相矛盾（README「中文有限制」vs 索引 describe「自动切 ADBKeyboard」）；⑤ `phone_sh` 任意 adb shell（unsafe）；⑥ **源码落后 npm 4 个版本**（0.1.2 vs 0.2.1）；有：11 工具、下载 3427/51 | 轮 2 `npm view cortico-world-phone-alont1`、registry readme、索引 describe；轮 1 `gh api repos/alont123/cortico-extensions-alont1/contents/packages`；轮 3 issues 无对应请求 |
| 3 | npm `cortico-world-hands`（maintainer mokils；**无公开仓库**） | 未取到（无公开仓库） | npm 0.22.1 发布 2026-12-08T19:51Z（149 版本） | MIT | ① manifest `api: 5`，与 README 自称 api 6 不一致，且 #398 已因这处 api 5 与宿主上一版契约兼容层冲突导致 Coopanion 启动即崩；② 索引 describe 为空壳（无工具元数据）；③ 无截图 / 无控件树（`hand_look` 看的是设备「感觉桥 `/state`」）；④ 通道是设备内 root / 安卓壳无障碍 `/hand/*` / 命令模板（可填 `adb -s … shell "{cmd}"`），不是 adb 设备管理层；⑤ 默认 `enabled:false`；有：8 工具、演练/节流/叫停安全阀、下载 33564/754（全市场头部流量之一） | 轮 2 `npm view cortico-world-hands`、registry readme；轮 1 `gh search repos "cortico-world-hands in:name"`（0）；轮 3 `gh api .../cortico-extensions/issues/398` |
| 4 | npm `cortico-world-cua-alont1`（源码 `alont123/cortico-extensions-alont1` 的 `packages/cortico-world-cua-alont1`） | 0★（monorepo） | npm 0.2.6 发布 2026-10-26T04:41Z（8 版本）；源码基线 0.2.2 | MIT | ① 只主屏（`cua_screenshot`「截取主屏幕」），无显示器列表/选择；② 无虚拟屏；③ 无隔离输入；④ 方向是「与使用者共用电脑时让路」：`allowInput` 默认 false、`idleMs` 1200、PowerShell/.NET 引擎子进程；⑤ 源码落后 npm 四个发布（0.2.2 → 0.2.6）；有：16 工具 3 事件（含 `cua_wait`、`cua_free_*` 自由时段审批 4 件、`cua_danger_*` 授权 2 件）、下载 4338/70 | 轮 2 `npm view cortico-world-cua-alont1`、索引 describe/readme；轮 1 `gh api .../alont123/cortico-extensions-alont1` |
| 5 | `Pal-AI-Lab/cortico-world-cua`（GitHub；npm 404 **未发布、不在 542 市场**） | 1★（forks 1） | 提交 2026-09-24T03:06:06Z（pushed_at 2026-09-24T21:56:46Z；镜像 Phantivia/cortico-world-cua 0★ pushed 2026-10-02） | MIT | ① `api: 5`（上一版契约）；② 只 Windows/macOS **主屏**（`win32.ts` 用 `GetSystemMetrics(0)/(1)`，无 EnumDisplayMonitors）；③ 无虚拟屏、无显示器选择；④ 约 3 个月无提交（2026-09-24 之后）；**可借用的先例**：`engine-child.ts` 子进程隔离原生调用、koffi 调 Win32、per-monitor DPI v2 声明、让位（`userIdleMs` 2000 / `maxYieldWaitMs` 15000、`GetLastInputInfo`）、打字分段再检查、每轮先问 `askPermission` | 轮 1 `gh repo list Pal-AI-Lab`、`gh api repos/Pal-AI-Lab/cortico-world-cua`、本地克隆 `cortico-world-cua` 源码树与 grep |
| 6 | 宿主内建 `cortico-world-desktop-pet@0.2.0` 的 `pet_cua_*`（随 Coopanion 0.2.31 分发；源码 `Pal-AI-Lab/Coopanion` 的 `packages/cortico-world-desktop-pet`；独立仓 `Pal-AI-Lab/cortico-world-desktop-pet` 0★ 2026-09-24 且无 `src/cua`） | 4324★（Coopanion 仓） | Coopanion 仓 pushed 2026-12-27T16:06:43Z；npm 404、不在 542 | AGPL-3.0-or-later | **已有**（对虚拟屏需求的一半）：显示器枚举（1 起、1=最左）、按显示器 BitBlt 截图、排列签名（显示器变动后拒绝按旧截图坐标输入）、让位（`GetLastInputInfo`）、引擎子进程 + koffi + 跨平台 win32/darwin/linux。**缺**：① 虚拟显示器创建/挂载（源码 0 命中 iddcx / virtual display / 虚拟屏）；② 输入隔离——`SendInput`/`SetCursorPos` 打到真实键鼠与光标，是「让位」不是「隔离」；③ 按窗口定向输入；④ 无 `pet_cua_displays` 列表工具 [FACT] | 轮 1 本机宿主 `cortico-world-desktop-pet/describe.json`、`src/cua/cua.ts`、`src/cua/engine/{display.ts,win32.ts}`、`gh api repos/Pal-AI-Lab/Coopanion/contents/...`；轮 2 索引 `packages/` 无 desktop-pet、`npm view cortico-world-desktop-pet` 404 |

**旁证（未进细评表，截图已覆盖、输入未覆盖，均非本次候选底座）**：

- `cortico-world-screen-look`（lizhoule，npm 0.1.0，2026-10-21，**AGPL-3.0-or-later**，`cortico.tags` 的 `display` 配置选屏，工具 0、事件 2，热键触发单次看屏）——只截图不输入；AGPL 与自建扩展许可证不兼容 [FACT：catalog/packages 读取]。
- `cortico-world-screen-companion`（hu-jiayun，npm 0.1.1，2026-10-30，MIT，9 工具全为看屏/记忆，有显示器 id 配置）——只截图不输入；轮 3 用户反馈 DISPLAY2 截出纯黑（2026-12-27），是「副屏截图」现有坑点 [FACT]。
- `cortico-world-localvision`（hy-pt，npm 0.3.3，2026-10-22，MIT，4 工具，`display` 参数 1 起、与 `pet_cua_*` 同一编号）——只本地视觉/OCR 截图，并明确把点击交给内建 `pet_cua_click` [FACT]。
- **OS 级虚拟显示驱动**（VirtualDrivers/Virtual-Display-Driver，IddCx 开源虚拟显示驱动，需管理员安装驱动；scrcpy `--new-display` 仅 Android 15+）——来自用户附带资料的**二手**信息，本轮未联网核验，标 `[未核验]`；且它们是驱动 / 外部工具，不是 Cortico 扩展。

**虚拟屏方向结论**：**542 个市场包里没有做 Windows 多显示器 / 虚拟显示器目标屏的 Cortico 扩展**；该方向没有 Cortico 候选，只有 OS 级虚拟显示驱动（`[未核验]` 二手），以及宿主内建 `pet_cua_*` 已覆盖的「在已有显示器上按编号截图 + 让位式输入」这一半 [FACT]。

---

## 5. 可改性硬闸（绿 / 黄 / 红）与四档判决

> 绿 = 可 Join（公开、活跃、许可允许、有 issue/PR 通道）；黄 = 只能 Extend 或有限增量（能改但接缝/同步有代价）；红 = 不许 Join（不可改、不可同步、或许可/契约阻断）。对外发 issue / PR / 评论前，**每次**都需用户单独确认。

### 5.1 安卓链接扩展

| 候选 | 硬闸 | 依据 |
|---|---|---|
| cortico-world-mumu | **红** | 无公开仓库（npm `repository` 为空、maintainer 非 GitHub 用户、`gh search` 0 条）；MIT 只允许反编译式 Fork，无上游可同步 [FACT] |
| cortico-world-phone-alont1 | **黄** | MIT 源码公开于 35 包 monorepo、owner 活跃至 2026-10-28，可提 PR；但 npm 发布体 0.2.1 领先公开源码 0.1.2 四个版本，Fork 同步有断层；且包语义是作者自用的「她的手机」（MuMuManager 生命周期）[FACT] |
| cortico-world-hands | **红** | manifest `api: 5`（README 却写 api 6），#398 已记录其与宿主兼容层冲突致崩溃，按现行 `check:extension` 会被判失败；索引 describe 空壳；无公开仓库；149 个版本高频变动 [FACT] |
| cortico-world-cua-alont1 | **黄** | 同 alont1 monorepo；源码 0.2.2 落后 npm 0.2.6 四个发布（0.2.3–0.2.6）；只主屏 [FACT] |
| Pal-AI-Lab/cortico-world-cua | **绿**（仅通道绿） | MIT、官方 org 公开仓、可提 PR；但停在 `api: 5`、2026-09-24 后无提交、只主屏、未发 npm，方向与安卓需求无关 [FACT] |

**判决：Build（自建）**

```
不可复用原因 / Not reusable because: requirement mismatch
```

理由：本次安卓需求是「通用 adb 设备层」——发现/选择设备（MuMu 之外的模拟器端口、USB 真机、`adb connect` 无线）、截图、点击/滑动、Unicode 输入、控件树（uiautomator）、按白名单启动应用。现有 3 个市场 World 无一覆盖：mumu 只 MuMu + 只 ASCII + 无控件树 + 无仓库；phone-alont1 硬绑 MuMuManager、无控件树、带任意 shell、源码落后发布体；hands 是设备内 root/无障碍通道且 api 5、无截图/控件树；cua-alont1 是桌面主屏。平台侧也没有官方「adb 设备」接缝可挂（世界各自声明工具，见 profile §3.2/§3.3；跨 World 注册工具未见接口 —— `[INFERENCE]`，第 3 步契约门禁再核）。因此没有可 Join 的上游、没有可同步的 Fork、没有官方接缝可 Extend，只能 Build [VALUE JUDGMENT]。

可选替代路线（需用户拍板，默认不走）：若用户接受缩范围，可向 `alont123/cortico-extensions-alont1` 提增量 PR（例如把 `phone_text` 的 Unicode 能力与 README/describe 对齐，或加通用 adb 设备参数）；发 PR 前须用户单独确认，且产物是对方的包而不是独立扩展。

### 5.2 虚拟屏幕扩展

| 候选 | 硬闸 | 依据 |
|---|---|---|
| 市场 542 包（screen-look / screen-companion / localvision 等） | **红**（方向不符） | 全部只截图选屏、无输入、无虚拟显示器；screen-look 还是 AGPL-3.0-or-later（copyleft，不可并入自建扩展）[FACT] |
| cortico-world-cua-alont1 / cortico-world-cua | **黄** / **绿（仅通道）** | 都是主屏 + 让位，无显示器选择（cua-alont1）或无多显示器枚举（cua）；方向需求不匹配 [FACT] |
| 内建 `cortico-world-desktop-pet` 的 `pet_cua_*`（Coopanion 主仓 AGPL-3.0-or-later，4324★，活跃） | **绿**（可 Join 主仓，但对象是宿主 AGPL 内建件） | 已实现多显示器枚举 + 按屏截图 + 排列签名 + 让位；缺虚拟屏创建与隔离输入；源码在 Coopanion 主仓公开、可提 PR [FACT] |

**判决：Build（自建）**

```
不可复用原因 / Not reusable because: direction
```

理由：① 全市场 542 包零候选；② 宿主内建 `pet_cua_*` 的方向是「和用户共用真实显示器、用户一动就让位」，输入经 `SendInput`/`SetCursorPos` 打到全局键鼠与光标，与本次「独立目标显示器 + 尽量不干扰物理屏与键鼠」方向相反（让位 ≠ 隔离）[FACT]；③ 内建件是宿主内建 World，不是可安装的扩展，市场里也不存在同名包（npm 404），独立 World 无法把工具注入它的输入通道（`[INFERENCE]`，依据 profile §3.2/§3.3 与 #935 记录的内置/市场两套存在，留第 3 步核）；④ 虚拟显示器的创建需要 OS 级组件（IddCx 驱动，`[未核验]` 二手），这是自建扩展内要做的前置探测，不是可复用的 Cortico 代码。

可选替代路线（需用户拍板，默认不走）：**Join** 向 `Pal-AI-Lab/Coopanion` 主仓提 PR，给内建 `pet_cua_*` 加「按显示器隔离输入 / 虚拟屏」；但交付物变成宿主内建功能（AGPL）而不是用户要的独立扩展，且需用户单独确认才能发 issue/PR。

---

## 6. 证据分级速查

**核心结论的等级**

- `[FACT]` 两个交付物类型 = world / api 6（Cortico 0.2.22 `manifest.ts:24-26`；宿主 0.2.31 安装体已核）。
- `[FACT]` 分母口径：542 包 / 542 packages 文件 / 172 comments 文件（722 顶层、529 回复、total 1251），索引仓克隆 `104f47c` 2026-12-27T21:08:49Z。
- `[FACT]` 市场工具前缀：`mumu_` 7、`phone_` 17（phone-alont1 11 + 无关的 cortico-world-phone 6）、`screen_` 21、`cua_` 16、`android_` 0、`display_` 0、`virtual_` 0、`monitor_` 0；词边界 `adb` 仅 mumu 与 phone-alont1 两包。
- `[FACT]` 虚拟屏 / 虚拟显示 / virtual display / scrcpy / uiautomator / 控件树：市场 542 描述与工具名 0 命中。
- `[FACT]` 候选发布时间、版本数、许可：npm registry 2026-12-28 09:21–09:23 +08:00 查询（见表）。
- `[FACT]` mumu / phone-alont1 / hands / cua-alont1 的 npm `repository` 字段均缺失；alont1 的两包有公开 monorepo 源码（基线 0.1.2 / 0.2.2），mumu 与 hands 无公开源码。
- `[FACT]` hands manifest `api: 5`、README 自称 api 6、索引 describe 空壳、#398 崩溃记录。
- `[FACT]` 内建 `cortico-world-desktop-pet@0.2.0` 有 `pet_cua_screenshot(display)`、`EnumDisplayMonitors` + `BitBlt` + `SendInput`/`SetCursorPos` + `GetLastInputInfo`，无 iddcx / virtual display 字样；许可 AGPL-3.0-or-later。
- `[FACT]` 轮 3：comments 仅 1 条多屏相关（screen-companion DISPLAY2 纯黑 bug，2026-12-27）；模拟器 / adb / 控件树相关 0 条；官方 issue 无「安卓模拟器控制」与「虚拟目标屏」功能请求。
- `[INFERENCE]` 独立扩展无法向另一个 World 的工具表注册工具（依据 profile §3.2/§3.3 与 #935；留第 3 步契约门禁核）。
- `[INFERENCE]` phone-alont1 的「源码落后发布体 + 硬绑 MuMuManager」使 Fork 同步成本高于自建（依据版本号差与 README）。`[VALUE JUDGMENT]`
- `[VALUE JUDGMENT]` 两方向均判 Build；替代路线 Join 已写明并挂「需用户单独确认」。
- `[未核验]` 外部工具细节（均来自用户附带资料，二手）：adb / scrcpy（`--new-display` 仅 Android 15+）、uiautomator dump、VirtualDrivers/Virtual-Display-Driver（IddCx，需管理员装驱动）。
- `[未核验]` mumu 是否兼容 MuMu Pro / macOS、`mumu_key` 完整键码表（README 说支持 `KEYCODE_*` 名，未实测）。

---

## 7. 对本团队实现的含义（自建时承接的现成先例）

1. **原生隔离模式承 `cortico-world-cua`**：`engine-child.ts` + `engine-ipc.ts` 把 koffi / Win32 调用放进子进程、主进程可重启引擎；`per-monitor DPI aware v2` 必须在任何取尺寸/坐标调用前声明（否则 150% 缩放下 2560×1600 被报成 1707×1067）[FACT，cua README 与 win32.ts:7]。安卓侧同理：adb 以 `execFile` 参数数组调用、不拼 shell 字符串。
2. **多显示器编号与坐标约定承内建 `cua.ts` / `display.ts`**：显示器从左到右、从上到下编号（1 起，1=最左）；截图坐标 = 物理像素 ÷ scale，回传时 `toLocal` 映射到该显示器物理像素；`layoutOf()` 排列签名——显示器排列一变就拒绝按旧截图坐标输入；与 `localvision` 的 `display` 参数编号一致，避免「副屏坐标基准靠猜」（Coopanion#287 的教训）[FACT]。
3. **让位机制承 cua / cua-alont1**：`GetLastInputInfo` 比引擎上次注入时间、指针偏离上次落点即视为用户动了；`userIdleMs`（1.2–2 s）+ `maxYieldWaitMs`（15 s 封顶）+ 打字分段复查 [FACT]。虚拟屏扩展要在此之上多做一层「输入定向到目标屏」，但让位仍应保留（用户切到目标屏时也要让）。
4. **授权闸参考 cua-alont1**：`allowInput` 默认 false，只读（截图/列窗口）不需要开；`allowPackages` 白名单（mumu）对应到安卓侧就是 `allowPackages` + 禁止任意 shell；`phone_sh` 的 `unsafe` 标签是前车之鉴——自建不要把任意 `adb shell` 暴露成工具 [FACT]。
5. **菜单与工具形状承 mumu**：7 个工具的最小集（state / screenshot / tap / swipe / key / text / app_start）、坐标「最近一张截图的像素」并在工具描述与回执里写死、`mumu_state` 在找不到 adb 时逐条列出试过的路径；我们扩到「设备列表 + 选中设备 + UI 树 + Unicode 输入」，但保留这套最小集与「每步回执说清成没成」的写法 [FACT]。
6. **描述物与标签**：`describe.json` 要由 `pnpm describe:extension` 生成（mumu 手写被自认隐患）；`cortico.tags` 只用 TAGS.md 词表（`game` 不适用于通用安卓自动化，`apps` / `computer-use` / `unsafe` / `sensitive-data` / `external-setup` 按实际勾，越界词会被 scan 丢弃）[FACT]。
7. **补丁与兼容教训**：`cua` 用 README 写 api 6 而 manifest api 5（hands #398）已经被宿主上一版契约兼容层打成崩溃，我们两个扩展的 `cortico.api` 必须是 6，且 README 与 manifest 不得互相矛盾 [FACT]。
8. **不要在测试/说明里依赖「内置 pet_cua 会帮我们点」**：`localvision` 把点击交给 `pet_cua_click` 是它的选择；我们的虚拟屏扩展需要自己完成输入通道，并在契约阶段确认「目标屏存在哪、虚拟屏用什么驱动、没有驱动时降到副屏」的降级路径（`[未核验]`，留第 3 步）。
