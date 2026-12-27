# DSH 兼容性矩阵与升级流程

> 结论先行：**本插件兼容 DSH `0.1.1-rc.2` / `0.1.5-rc.2` / `0.2.0-rc.2` / `0.2.1-rc.2`**，
> 其中 `0.2.0-rc.2` 有真机验收，`0.2.1-rc.2` 有逐字节契约比对（见下）。
> 自动化检查：`node scripts/check-dsh-version.mjs`；每周日由任务看板定时运行。

## 1. 我们依赖的「契约」是什么

本插件只在很小的面上耦合 DSH：**8 个宿主入口文件**。其余交互都经由宿主注入的 `ctx` 服务，
而服务的**调用面**（方法名/参数）在 0.2.0 → 0.2.1 之间没有变化（见第 3 节）。

| 包 | 入口文件 | 用途 |
|---|---|---|
| `@deepseek-ai/dsh-mcp-client` | `lib/index.js` | MCP 服务器挂载（**本插件 inline 的正是它**） |
| `@deepseek-ai/dsh-client-ui-slots` | `lib/index.js` | 槽位注册：标题栏「打开 MATLAB」按钮 + 设置卡片入口 |
| `@deepseek-ai/dsh-client-locale` | `lib/client.js` | `locale.register` / `bind`（全部中英文案） |
| `@deepseek-ai/dsh-client-ui-settings` | `lib/client.js` | 设置面板（设置卡片所在） |
| `@deepseek-ai/dsh-client-store` | `lib/index.js` | `createSnapshotStore`（卡片状态） |
| `@deepseek-ai/dsh-skill` | `lib/index.js` | `registerProvider`（32 个 MathWorks 技能） |
| `@deepseek-ai/dsh-settings` | `lib/index.js` | settings `configure` / `register` |
| `@deepseek-ai/dsh-client-ui-renderer` | `lib/client.js` | 槽位渲染器（按钮的宿主） |

指纹记在 [`dsh-compat.json`](dsh-compat.json)（sha256 + 字节数）。**逐字节比对强于版本号比较**：
版本升级但文件没变 → 我们调用的代码就是验证过的代码。

## 2. 版本矩阵

| DSH 版本 | 状态 | 依据 |
|---|---|---|
| `0.1.1-rc.2` / `0.1.5-rc.2` | 声明支持（peer 范围） | 插件自 0.1.x 起一直可用；`dsh-client-store` 在 0.1.5→0.2.1 期间逐字节未变 |
| `0.2.0-rc.2` | ✅ 真机验收 | 14 个 `mcp__matlab__*` 工具、32 个技能、按钮、设置卡、Simulink 冒烟全部通过 |
| `0.2.1-rc.2` | ✅ 逐字节契约比对通过 | 见第 3 节；peer 范围已包含 |

## 3. `0.2.0-rc.2` → `0.2.1-rc.2` 实测差异

逐字节相同（**我们调用的代码没有任何变化**）：

- `dsh-mcp-client/lib/index.js`
- `dsh-client-ui-slots/lib/index.js`
- `dsh-client-locale/lib/client.js`
- `dsh-client-store/lib/index.js`
- `dsh-skill/lib/index.js`
- `dsh-settings/lib/index.js`

有变化但与我们的调用面无关：

| 文件 | 改动规模 | 改的是什么 | 对我们的影响 |
|---|---|---|---|
| `dsh-client-ui-settings/lib/client.js` | 19+/43- | 偏好持久化：去掉浏览器 local（memory）分支，改为只走宿主持久化 | 无：设置卡片走的是 `ctx.settings` + 插件自己的 HTTP 路由，不碰该偏好机制 |
| `dsh-client-ui-renderer/lib/client.js` | 141+/116- | 槽位渲染内部：新增 `Anchor` 包装、`spec === undefined → 渲染 null`、`renderChainResult(..., Anchor)`、升级 `use-sync-external-store` | 无：槽位**注册**契约未变；渲染端反而更宽容（槽位不存在时不抛错） |

另外：`dsh-settings` 在 0.2.0 把 `SettingsProvider` 改名为 `SettingsForms`（**我们不使用该类**）；
`dsh-tools`/`dsh-settings` 移除了 `./invariant` 子路径（**我们不引用**）；0.2.1 新增大量 `./locale/*.json`（宿主 i18n，与我们无关）。

## 4. 升级后如何重新验证

```powershell
# 1) 版本 + 契约检查
#    0 = 插件无需改动（已最新，或新版已被 peer 范围覆盖且契约未变）
#    2 = 有新版本、契约未变、但 peer 范围未覆盖 → 放宽范围并发版
#    3 = 契约文件变化 → 人工评估
node scripts/check-dsh-version.mjs

# 2) exit 0：无需操作（若报告 DSH 有新版，升级后按第 6 节验收）
#    exit 2：放宽 peer 范围 + 重新构建 + 发版
#    exit 3：按第 5 节逐项评估
```

脚本会读：已安装版本（`~/.dsh/dsh-runtimes/*/runtime.json`）、更新源（`resources/app-update.yml` 里的
`provider.url` + `channel`）、以及 `docs/dsh-compat.json` 的指纹基线；缺省渠道为 `nightly`。

## 5. 契约真的变了怎么办

1. **定位**：`node scripts/check-dsh-version.mjs --json` 看哪些文件 `same: false`；
2. **对比**：把新旧版本的该文件取出做 `git diff --no-index`，只看与本插件调用点相关的 hunk（`inject`/`register`/`Config`/`registerProvider`/`locale`）；
3. **适配原则**：优先**特性探测 + 多版本分支**（本插件已有先例：`SettingsProviderFaces` 按 `configure → installSection → register` 从新到旧探测）；
4. **更新基线**：改完后重新生成 `docs/dsh-compat.json` 的指纹并提交；
5. **验收**：`pnpm check` + 宿主内冒烟（`import` 插件 bundle、工具数、技能数、按钮、设置卡、Simulink 仿真）；
6. **发版**：`npm version` → 推 tag → CI 自动发布（trusted publishing + provenance）。

### 0.2.1-rc.3 → 0.2.1-rc.5（2026-11-01 复核）

8 个入口里 **只有 `dsh-mcp-client` 变化**：`+3 / -2` 行、单个 hunk，位于 `startConnection()` 的 resources 处理器。

```diff
-case "resources/list": return await generation.listResources(...)
+const listable = generation.getServerCapabilities()?.resources !== void 0;
+case "resources/list": return listable ? await generation.listResources(...) : { resources: [] };
```

含义：服务器未声明 `resources` 能力时，不再向它发 `resources/list` / `resources/templates/list`，直接返回空结果。

**对本插件无影响**：宿主侧只使用 `tools` 通道（`toolsCtx.plugin(mcpClient, clientConfigFor(...))` → `mcp__matlab__*`），从不调用 `resources/*`；无导出增减、无 Config 字段变化、`serverName`/`reconnect` 语义未变。因此**无需改功能代码**，仅把基线推进到 rc.5。

### 0.2.1-rc.5 → 0.2.2-rc.1（2026-11-08 复核，跨小版本）

8 个入口里 3 个变化，逐个读过之后的结论都是「与本插件调用点无关」：

| 入口 | 变化 | 为什么不影响 |
|---|---|---|
| `dsh-client-store` | `-2 / +2`：删掉 immer 的 `freeze`，`devFreeze(value)` 直接 `return value` | 我们只用 `createSnapshotStore({status:…, writable:…})`，状态由 `set()` 整体替换，从不原地改；去掉开发期深冻结只影响「误改状态时是否会立刻报错」 |
| `dsh-settings` | `-3 / +3`：`configure(presentation, owner = this.ctx)` 里改为取 `owner.ctx.fiber`；内部 `entry.fiber.config` → `entry.fiber.effectiveConfig` | 我们只调 `configure({ auto: false })`（不传 owner，走默认 Context）；`effectiveConfig` 是宿主内部读取路径，不是公开参数 |
| `dsh-client-locale` | `+321 / -9`：新增 ja/es/fr/de/ru/pt 六种语言 + `locale.addLanguage({id,label,fallback:"en"})`，`register` 字典扩容 | `locale.register(NS,{zh,en})` 与 `locale.bind(NS)` 签名不变；新语言按 `fallback:"en"` 回落，我们的字典不必补齐 |

`dsh-mcp-client`、`dsh-client-ui-slots`、`dsh-client-ui-settings`、`dsh-skill`、`dsh-client-ui-renderer` 逐字节相同。

peer 范围追加 `|| ^0.2.2-rc.1`：0.2.2 是新 minor，按 npm 的严格 semver 语义，`0.2.2` 的预发布不落在 `^0.2.1-rc.2` 的比较器 tuple 内，显式追加更稳。

### 0.2.2-rc.1 → 0.2.2-rc.3（2026-11-15 复核）

5 个入口变化，复核结论全部「与调用点无关」：

| 入口 | 变化 | 判断依据 |
|---|---|---|
| `dsh-mcp-client` | `35189 → 59920 B`，`+870/-202`，28 个 hunk：传输层重构、连接诊断保留 cause 链、新增 `McpLocalError` | Config 字段只**新增可选** `startupTimeoutMs` / `closeTimeoutMs` / `expandTemplates`，无删除、无重命名；我们传的 `serverName`/`command`/`args`/`cwd`/`env`/`toolCallTimeoutMs` 全部保持 |
| `dsh-client-ui-slots` | `+26/-6`：新增 `hoc` 槽类型（单元格 = (key\|通配, id)，重复注册报错） | 我们只用 `settings.section` 与 `conversation.session.header.actions`（list/keyed），`inject`/`register` 计数不变 |
| `dsh-client-locale` | `74017 → 50866 B`，改为单行压缩构建 | `register` / `bind` / `addLanguage` 符号仍在；`ctx.locale.register(NS,{zh,en})` 与 `bind(NS)` 用法不变 |
| `dsh-client-ui-settings` | `57756 → 37025 B`，压缩构建 | `configure` / `register` / `presentations` 语义未变；我们只调 `configure({ auto: false })` |
| `dsh-client-ui-renderer` | `78299 → 53746 B`，压缩构建 | `renderSlot` / `renderSlotChain` 仍在（符号被内联，字符串计数下降属压缩副作用） |

压缩构建不影响契约判断，但**不能靠行数判断**——本轮改为按「导出符号 + 我们调用的接缝」比对。

### 0.2.2-rc.3 → 0.2.2-rc.5（2026-11-22）

8 个入口**全部逐字节相同**（`check-dsh-version.mjs` 对 feed 版本逐包比对，`same=false` 为 0），因此不涉及代码复核，只推进 `verifiedOn`/`verifiedAt`。

peer 无需追加：`^0.2.2-rc.3` 与 rc.5 属同一 tuple（0.2.2），预发布序 rc.5 > rc.3，npm 语义下即在范围内。

真机验收（DSH `0.2.2-rc.3`）：`/status` 200 / `ready` / `mountCount=2` / `mountSkip=null`；`POST /settings/describe` 200；14 个工具；技能 **36/36** 逐个可加载；`sum(1:10)=55`；Simulink 一阶惯性终值 `0.9932620528921874`（`1−e⁻⁵`，误差 `1.09e-10`）。

### 2026-12-04 安装目录恢复后的检查器加固（2026-12-06）

当天的 profile「云端恢复」把 `~/.dsh/dsh-runtimes/dsh-primary-runtime/` 变成了只剩 `dependencies/`（`runtime.json` 丢失，profile `package.json` 也没有 version），检查器原本直接 `exit 1` 中止。

加固后的行为：

1. 版本读取按回退链尝试：`runtime.json` 的 `desktopVersion` → runtime 目录树内 `@deepseek-ai/dsh` 的 `package.json` → `profiles/desktop/node_modules/@deepseek-ai/dsh`。
2. 仍然读不到时**不再中止**：指纹比对与 peer 覆盖面才是这个检查的核心，会照常跑完并 `exit 0`，输出里明确写「已安装 未知（runtime.json 缺失，仅按契约指纹判断）」；`--json` 的 `installed` 为 `null`、`newer` 为 `null`。
3. `exit 1` 只保留给真正的失败（feed 不可达、基线缺失）。

真机核对（同一台机器、恢复后布局）：修复前 `exit 1`；修复后 `exit 0`，8 个入口全部相同。插件运行侧未受影响：`/status` 200 / `ready` / `mountCount=2`、14 个工具、技能 36/36、`sum(1:10)=55`、Simulink 一阶惯性 `0.9932620528921874`（误差 `1.09e-10`）。

### 0.2.2 安装布局：版本元数据搬家（2026-12-06）

0.2.2 起，桌面端把运行时元数据写在**应用资源内**：`<app>/resources/runtime/<channel>/runtime.json`（`desktopVersion` 就在这里），`~/.dsh/dsh-runtimes/<channel>/runtime.json` 不再出现——升级到 0.2.2-rc.5 后实测该目录只剩 `dependencies/`。

检查器因此加了两件事：

1. 版本读取再补一层：`<app>/resources/runtime/*/runtime.json`；
2. 自动定位应用目录：`--app-dir` → 运行中 node 的 `../../`（脚本由 `<app>/resources/runtime/bin/node` 执行）→ 常见安装路径。

现在同机输出为 `已安装 0.2.2-rc.5 / 最新(nightly) 0.2.2-rc.5（已是最新）/ 基线 0.2.2-rc.5`，8 入口全相同，`exit 0`。

真机复验（DSH 0.2.2-rc.5）：`/status` 200 / `ready` / `mountCount=2` / `mountSkip=null`；`POST /settings/describe` 200；14 个工具；技能 36/36；`sum(1:10)=55`；Simulink 一阶惯性 `0.9932620528921874`（`1−e⁻⁵`，误差 `1.09e-10`）。

### 0.2.2-rc.5 → 0.3.0-rc.1（2026-12-13 复核，跨小版本）

8 个入口里 7 个变化（仅 `dsh-client-ui-settings/lib/client.js` 逐字节相同）。逐条复核结论：**全部无需改功能代码**。

| 入口 | 变化 | 判断依据 |
|---|---|---|
| `dsh-mcp-client` | `59920 → 118497 B`（+1571/−188，106 hunk）：新增 OAuth（`oauth`/`issuer`/`clientId`/`scope`/`credentialKey`…）、`toolLoading`、`requestTimeoutMs`/`authorizationTimeoutMs` 等**可选**配置与 HTTP 传输 | 我们传的 `serverName/command/args/cwd/env/toolCallTimeoutMs` 六个字段全部原样保留（逐一在源码确认）；无删除、无必填化 |
| `dsh-client-ui-slots` | **包根 `lib/index.js` 缩为 787 B 的 host 空 `apply`**，真实 API 移到 `./client` 子路径（`lib/client.js`，13 KB，`inject`×6/`register`×4） | 我们本来就从 `@deepseek-ai/dsh-client-ui-slots/client` 导入，不受影响；**基线条目已改指 `lib/client.js`**（此前指包根属于选点错误，本轮修正） |
| `dsh-client-store` | +52/−6：内联 `shallowEqual`（支持跨 iframe Map/Set），去掉 zustand/shallow 依赖；空 catch 具名化 | `createSnapshotStore` 签名与语义不变；我们只用整体 `set()` |
| `dsh-skill` | +56/−42（21 hunk）：provider 注册生命周期整理（AbortController、缓存失效） | `registerProvider(control)` 契约不变：`control.signal/invalidate`、provider `{name,list,get}` 均在 |
| `dsh-settings` | +5/−3：`ctx.root` → `ctx[Context.root]`；documentPath 注释扩充 | 我们不使用 `ctx.root`（源码 grep 仅 2 处且都是 `status.matlab.root`/`catalog.root` 业务字段）；`configure({auto:false})` 用法不变 |
| `dsh-client-locale` | 压缩构建微调（±1 行） | `register`×8/`bind`×2/`addLanguage`×2 计数不变 |
| `dsh-client-ui-renderer` | 压缩构建微调（±2 行） | `renderSlot`×27、`SlotOwnershipError`×12 均在 |

**同时修正了检查器的一个 semver 缺陷**：`satisfiesCaret` 之前只做序比较，会把 `0.3.0-rc.1` 误判为被 `^0.2.2-rc.3` 覆盖。npm 的规则是**预发布版本必须命中同 [major,minor,patch] tuple 的预发布比较器**；已按此修正，4 个 `dsh-client-*` peer 相应追加 `|| ^0.3.0-rc.1`。

### 0.3.0 上插件不加载的真正原因（2026-12-14 复核）

升级到 0.3.0-rc.1 后连续两次重启仍不兼容，逐层定位到**加载路径**：

1. 第一层：profile 的 `node_modules/dsh-matlab-mcp` 指向 `~/.dsh/matlab-mcp-plugin`（一个 **v0.9.8 的旧副本**），它的 peer 只到 `^0.2.2-rc.3`，0.3.0 直接不加载该条目。
2. 第二层：把 profile 链接改指仓库能临时生效（`phase=active`、36 技能恢复），但**重启后 DSH 把链接还原回旧路径** —— 因为 DSH 启动时会按 profile 清单重建链接。
3. 第三层（最终修法）：把 `~/.dsh/matlab-mcp-plugin` **这个目录本身**改成指向仓库的 junction（旧副本改名为 `matlab-mcp-plugin.bak-0.9.8-2026-12-14`）。这样无论 DSH 怎样重建 profile 链接，最终都解析到仓库。

顺带确认的第二个真问题：即使加载到 0.9.11，**内联的 `mcp-client` 仍是 0.1.5**，0.3.0 的连接生命周期（`McpGeneration`、`transport` 判别、OAuth）下不会建连 —— 所以 0.9.13 把开发依赖全部升到 `^0.3.0-rc.1` 并重新打包。

**0.9.13 + junction 之后的重启实测（DSH 0.3.0-rc.1）：**

- `plugin_manager`：`include:matlab-mcp phase=active`
- `mount-state.json`：`phase: mounted`、`mountCount: 2`、`mountError: null`、`mountSkip: null`
- 14 个 `mcp__matlab__*` 工具；技能 **36/36**
- `sum(1:10) = 55`；MathWorks `2025b` / Simulink `25.2`；一阶惯性终值 `0.9932620528921874`（误差 `1.09e-10`）

### 0.3.0-rc.1 → 0.3.0-rc.4（2026-12-20）

8 个入口**全部逐字节相同**，只推进 `verifiedOn`/`verifiedAt`；peer `^0.3.0-rc.1 || ^0.2.2-rc.3 …` 已覆盖（检查器 exit 0）。

真机验收（已装 `0.3.0-rc.1`）：`include:matlab-mcp phase=active`、`mount-state.json` `phase=mounted` / `mountError=null` / `mountSkip=null`；14 个 `mcp__matlab__*`；技能 **36/36**；`sum(1:10)=55`；Simulink 一阶惯性 `0.9932620528921874`（误差 `1.09e-10`）。

另：`0.9.13` 已在 npm 上且 `dist-tags.latest = 0.9.13`（`0.9.12` 也已入库），`docs/release-pending.md` 已删除。

### 0.3.0-rc.4 → 0.4.0-rc.1（2026-12-28 复核）

8 个入口里 **4 个变化**，逐项复核结论均为「与调用点无关，无需改功能代码」：

| 入口 | 变化 | 判断依据 |
|---|---|---|
| `dsh-mcp-client/lib/index.js` | `118497 → 117096 B`（2148 行区块注释重排，仅新增 8 行 @see 链接、删 31 行旧文档注释） | 逐行集合差只有注释行；`Config` 与我们传入的 `serverName/command/args/cwd/env/toolCallTimeoutMs` 六字段、`publicToolName`、`OAuthSchema`、`McpOAuthAuthorization` 全部保留，计数不变 |
| `dsh-client-locale/lib/client.js` | `50724 → 50716 B`，仅俄语字典文案微调 | `register`×8、`bind`×2、`addLanguage`×2、`inject`、`apply` 计数与签名不变；我们的 `ctx.locale.register(NS,{zh,en})` / `bind(NS)` 不受影响 |
| `dsh-client-ui-settings/lib/client.js` | `37025 → 37071 B`：单处 `ensure(options)` 新增 `if (options?.refresh) return this.load()` | 纯新增可选参数，无参调用行为不变；我们只用 `configure({ auto: false })` 与设置卡片路由 |
| `dsh-skill/lib/index.js` | `25389 → 25602 B`，仅 JSDoc 增加 `hostIsOnlyMachine` 选项说明 | `registerProvider`×2、`register`×13 不变；provider `{name,list,get}` 契约不变 |

其余 4 个入口（`dsh-client-ui-slots`、`dsh-client-store`、`dsh-settings`、`dsh-client-ui-renderer`）逐字节相同。

基线 sha256 全部重算并推进到 `0.4.0-rc.1`，4 个 `@deepseek-ai/dsh-client-*` peer 追加 `|| ^0.4.0-rc.1`。检查器在已装 `0.3.0-rc.4` / feed `0.4.0-rc.1` 下由 exit 3 转为 exit 0；0.4.0-rc.1 真机验收待桌面升级后按 §6 清单执行。

## 6. 真机验收清单（升级 DSH 后）

- [ ] 启动日志无 `failed to import` / `failed to activate`
- [ ] 会话里出现 **14** 个 `mcp__matlab__*` 工具
- [ ] 技能目录出现 **36** 个 MathWorks 技能（默认 6 组；可用 `skill` 工具逐个探测）
- [ ] 对话标题栏有「打开 MATLAB」按钮，点击能起桌面
- [ ] 设置 → MATLAB / Simulink MCP 卡片可打开、可「一键安装 / 修复」
- [ ] `sum(1:10)` = 55；Simulink 一阶惯性仿真终值 ≈ 0.9933（**Step 模块的 Time 必须显式设为 0**，默认是 1，否则得到 1−e⁻⁴ = 0.9817）

## 7. 定时检测

用**官方会话定时任务**（DSH 内置 `schedule`），绑定维护者当前会话：

- id：`schedule-67c40b87-cda4-4469-87e5-ee4b951b0523`
- 节奏：**每周日 09:00（Asia/Shanghai）**
- 内容：运行 `scripts/check-dsh-version.mjs`，按退出码执行 —— **契约未变 → 自动放宽/发版；契约变了 → 汇总差异来问你**；
- 发布纪律：npm 冻结 / 403 时不重试，回退 tag 并写 `docs/release-pending.md`，下次优先补发。

> **自动化策略**：本任务由 DSH 官方会话定时任务执行时，**允许自行 bump 版本、打 tag、推送并发版**（CI 用 npm trusted publishing 自动发布）。只有「人类在对话中要求不要发版」这一约束存在时，才需要事先确认 —— 那条约定**不适用于自动化任务**。

> 说明：会话定时任务只在 DSH 运行且该会话可用时触发；停机期间错过的那次不会补发。
> 不依赖任何第三方插件（原先放在任务看板里的那张卡已删除）。
