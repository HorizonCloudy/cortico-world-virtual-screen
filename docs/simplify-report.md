# 极简化审视报告：cortico-world-android · cortico-world-virtual-screen

- 审视者：coopanion-forge-simplifier（只读，未修改任何源码/测试/配置）
- 日期：2026-12-28
- 范围：`cortico-world-android/src/**`（~1565 行）、`cortico-world-virtual-screen/src/**`（~3695 行，其中 world.ts 1253、engine-win32.ts 853）、两包 `tests/**`
- 对照：`docs/review-report.md`（R-01~R-05 / S-01~S-12 已修项不重复纠结）、constitution.md、coopanion-forge-simplifier.md
- 本次实测（[FACT]）：`cortico-world-android` `pnpm test` 6 文件 **185 passed**；`cortico-world-virtual-screen` `pnpm test` 6 文件 **194 passed**（均退 0，2026-12-28 本机复跑）

---

## 1. 结论

**整体已经足够精简，无需大改；本轮值得做的是 2 条中等收益的重复代码合并 + 1 条纯死类型删除，其余为可选微项。**

- 没有发现死模块、无用依赖、未用导出（除 1 个 0 引用的类型 `EngineReplyFor`）、注释掉的代码或整段不可达的实现；两包 `src` 无「为不存在的场景」写的大块兼容逻辑。
- 估算可删改上限约 **~85 行源码（≈ 5,260 行源码的 1.6%）**，其中 ~65 行来自 3 条合批项（清单 1–3），其余为微项。
- 风险一句话：**清单 1–4、7 零测试改动、零行为变化；清单 5、6、8 需同步调整 3 处测试断言（均为对无操作字段/冗余请求计数的断言，不削弱安全与覆盖）。**
- 所有条目都不触碰 `src/tools.ts`、`src/ENV_PROMPT.md`、`src/config.ts` 的 schema → **无需重跑 `describe:extension`，契约 10 条附条件第 1/2/3/9 条不受影响。**

---

## 2. 删改清单（8 条，按收益排序）

| 编号 | 文件:行 | 删什么 / 换成什么 | 估计收益 | 风险 · 测试/契约影响 |
|---|---|---|---|---|
| 1 | `cortico-world-virtual-screen/src/ipc.ts:100-110` | 删 `export type EngineReplyFor<R extends EngineRequest> = …`（全仓 grep 仅此 1 处出现，0 引用，[FACT]） | ~11 行 | **低**。纯类型擦除，运行/测试/契约均零影响；`EngineRequest`/`ChildToMain`/`MainToChild` 等其余类型保留 |
| 2 | `cortico-world-virtual-screen/src/world.ts:516-527`、`622-634`、`702-713`、`822-833` | 4 处「`wantIndex` 索引 → 不在列表则报错 / 否则 `resolveTargetDisplay(cfg.targetDisplay)`」逐字重复，合并为一个私有方法 `pickTarget(tool, ordered, wantIndex): { ok:true; target; warning? } \| { ok:false; out }`；顺带删 `:634` 的 `if (!target)`（两个分支都已赋值或提前 return，[FACT] 不可达） | ~28 行 | **低**。错误文案按 `[${tool} 没执行] …` 原样保持（`find` 失败行、`resolved.reason` 行都原样搬进 helper）；未命中测试断言（grep 确认无测试断言这些文案）；`display_windows` 的 `找不到目标显示器` 断言（tests/world.test.ts:1321-1325）仍成立 |
| 3 | `cortico-world-virtual-screen/src/world.ts:500-506`、`600-605`、`685-690`、`808-813` | 4 处 `args.display` 合法性校验（`let wantIndex=null; if (args.display!==undefined){ if (typeof…!==…\|\|!Number.isInteger\|\|<1) return …; wantIndex=args.display }`）合并为 `readDisplayIndex(tool, v): { ok:true; index:number\|null } \| { ok:false; out }`；`doCapture` 原文案多一句「（1 起，先用 display_list 查看可用显示器）」，helper 收一个可选后缀即可原样保留 | ~14 行 | **低**。行为/文案逐字保持；无测试断言这些文案（grep「必须是 ≥1」0 命中） |
| 4 | `cortico-world-virtual-screen/src/world.ts:1141-1152+1167-1170`（doType）与 `1205-1215+1230-1233`（doKey） | 两段逐字相同的「取 mode + `given ?? lastWindow` 选 handle + background 无窗口报错 + `ensureLayout` + `viewDisplayId` 缺失报错」合并为 `prepareTyping(tool, args)`（doType 的 `ctx.signal.aborted` 检查留在调用方）；两处仅工具名不同 | ~12 行 | **低**。文案按 `[${tool} 没执行]` 原样保持；`display_key` 不带 `interruptible`（tools.ts 未动），取消检查位置不变 |
| 5 | `cortico-world-android/src/adb-runner.ts:7`；`src/world.ts:237-243`、`268-269`、`414` | `AdbRunOptions.binary?: boolean` 从未被 `runAdb` 读取（grep `binary` 在 adb-runner.ts 仅声明行 1 处，[FACT]；stdout 始终按 `Uint8Array` 返回），是死选项。删接口字段 + `runOpts` 的 `binary` 形参与 `if (binary) opts.binary = true` + `runAdbCommand` 的 `binary` 形参 + screenshot 调用末尾的 `, true`。**行为零变化**（截图一直拿的就是原始字节） | ~5 行（src） | **低，但需同步 2 处测试**：`tests/adb-runner.test.ts:31-37` 去掉 `{ binary: true }` 实参（保留「字节原样」断言，改标题）；`tests/world.test.ts:557,566` 标题去 `binary` 并删 `expect(opts?.binary).toBe(true)`（`tests/helpers/fake-adb.ts:8` 的 `binary?` 可留可删）。未削弱安全/覆盖：被删的只是对一个空操作标志的断言；契约附条件 4/6 无关 |
| 6 | `cortico-world-virtual-screen/src/world.ts:606-611` | 删 `doWindows` 开头多余的 `await this.refreshDisplays()`（连同注释与 try/catch，共 6 行）：紧接着的 `{op:'windows'}` 回执已带 `displays`（`:614`、`:618-621` 用它重写 `displaysCache` 并重算 `ordered`），首次结果除写缓存外被完全丢弃，[FACT] 每次 `display_windows` 多 1 次 IPC | ~6 行 + 每次少 1 次引擎请求 | **中**。行为变化仅两点：① 引擎故障时错误前缀由「读取显示器列表失败」变为「读取窗口列表失败」（仍 `failed:true`，契约附条件 6 仍满足）；② `tests/world.test.ts:1267` 的 `expect(engine.of('displays').length).toBe(1)` 需改为 `0`（该用例其余断言不变）。若不想动测试断言，本条可放弃 |
| 7 | `cortico-world-virtual-screen/src/engine-win32.ts:386-388`（对照 `:364-369`） | `windows()` 内联的 `GetWindowTextW + n<=0 + String.fromCharCode(...)` 与 `titleOf(hwnd, buf?)` 重复；改为 `const title = titleOf(hwnd, buf); if (!title) return true;`，同时让 `titleOf` 的第二个可选参数 `buf` 真正被用上（当前唯一调用 `:850` 未传，[FACT]） | ~2 行 | **低**。`titleOf` 在 `n<=0` 时返回 `''`，跳过条件与原文 `n<=0` 等价；`engine-win32` 无自动化用例（仅实机烟测），语义等价无风险 |
| 8 | 死参数/死分支微项合批：`cortico-world-virtual-screen/src/world.ts:243`、`:371`、`:754`；`cortico-world-virtual-screen/src/keys.ts:95`、`:98`；`cortico-world-android/src/world.ts:261` | ① `:243` `if (!created) throw new Error('引擎工厂没有返回引擎实例')`：`createEngine` 类型为 `() => EngineLike`，按类型不可能返回空；删后若真被 JS 乱传也在 `tools()` try/catch 内转 failed 回执。② `:371` `finishAction(tool, …)` 的 `tool` 形参在函数体内 0 次使用（`finishPost`/`finishSend` 各自用 `tool`），删形参并同步 4 个调用点（`:403`、`:423`、`:768`、`:914`）。③ `:754` `...(args.maximize === false ? { maximize: false } : {})`：此处必为 `maximize=false` 分支，而引擎 `if (req.maximize)` 对 `false` 与缺省等价，是空操作展开。④ `keys.ts:95` `if (!chord.length)` 与 `:98` `if (!chords.length)`：`split('+')`/`split(',')` 至少 1 元素且循环内每条路径都已 return 或 push，[FACT] 不可达。⑤ android `world.ts:261` `if (!res.ok \|\| (res.code !== 0 && res.code !== null))`：此前已处理 aborted/timedOut/error，此时 `!res.ok ⟺ code !== 0`，第二个合取式恒为多余 → 简化为 `if (!res.ok)` | ~8 行 | **低**（仅 ③ 需同步测试）。③ 需删 `tests/world.test.ts:1400` 的 `maximize: false,` 一行（`toMatchObject` 不再匹配该键；引擎侧 `false`/缺省等价，行为不变）。其余 4 项零测试改动、零行为变化；文案/安全语义均不动 |

---

## 3. 看过但**不**建议改动（避免下轮重复评估）

- 两包 `index.ts` 的命名/类型再导出（`ANDROID_WORLD`、`VsConfigSection` 等）：属包入口惯例，删了只省 2 行且与 manifest 干装载习惯不一致，[VALUE JUDGMENT] 保留。
- `display.ts` 的 `FitResult`/`PointMapping`/`TargetResolution`、`engine-win32.ts` 的 `RcRect`/`CaptureDisplayResult`/`MoveWindowRequest`、`keys.ts` 的 `KeySpecResult` 等「只在定义文件内使用却带 `export`」：去掉 `export` 省 0 行，属风格非删冗余，按要求不列。
- `sleep`/`defaultSleep` 在三处（`world.ts:61`、`engine-send.ts:49`、`engine-win32.ts:200`）各写一行：抽公共模块会引入新文件与新导入面，违反「宁可三行相似代码也不过早抽象」，保留。
- `BUTTON_MSGS[req.button] ?? BUTTON_MSGS.left`、`BUTTON_FLAGS[b] ?? BUTTON_FLAGS.left`（`engine-win32.ts:553,762,766`）、`shotPointToGlobal` 的 `view.scale > 0 ? … : 1`（`display.ts:158`）等：都是零行收益的防御性写法，删了不改善可读性，保留。
- `adb.ts`/`text.ts`/`keycodes.ts` 里对导出纯函数的 `typeof x !== 'string'` 守卫：调用方（`world.ts`）已先校验，但函数本身是导出的纯函数，保留守卫是合理 API 防御，[VALUE JUDGMENT] 保留。
- 各工具 handler 里 `resolveDevice` / `readOnlyGate` 的重复前导：每处校验顺序与错误文案不同，强合并会改变回调顺序与文案，收益 < 风险，保留。
- 文档/ENV_PROMPT/README/describe.json：本轮全部未看删改（按任务要求不碰文档诚实性与契约文本）。

---

## 4. 验证方式（给后续实施者）

- 任一改动后：两包各跑 `pnpm typecheck` + `pnpm test`（基线 185 / 194 passed）。
- 改动清单 5、6、8-③ 时同步改对应测试断言（见上表），其余条目应保持 185 / 194 全绿且 0 断言改动。
- 无需 `pnpm describe:extension`（未改 tools/ENV_PROMPT）；若实施中顺手改了 `tools.ts` 描述，则必须重跑并提交 `describe.json`（契约附条件 9）。
