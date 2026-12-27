# AGENT.md

本文件是 `dsh-matlab-mcp` 的维护约定。**接手新会话请先读本文件**（连同仓库根 `README.md`、`CHANGELOG.md`、`docs/dsh-compat.md`、`docs/release.md` 与 `docs/automation-prompt.md`），避免忘记读文档与发布纪律。具体可参考其他项目做法（如 `../dsh-stm32-toolchain/AGENTS.md`、`../dsh-qq-bridge` 的 `docs/WORKFLOW.md`）。

## 工作流程（固定九步 + 发布纪律）

收到修改指令后按下列九步执行。逐条固定，保留原意与括注，不得删减。

1. 收到修改指令，开始修改。
2. 修改完成后，代码级别检测。
3. 若要求了实机测试则进行实机测试。
4. 根据发布纪律。执行发布分级。（仅分级）
5. 梳理所有文档。发布前自检：同一件事是否已经全部改完（禁止连续发版本）；本机是否为一键安装（看 install.json）；发布后 DSH 启动会自动检查并升级一键安装副本，升级失败时再点设置页「一键配置」手动兜底
6. 根据分级的发布级别。进行发布（推送+tag）或本地暂存。（明确npm发布是随tag的trustpublish）
7. GitHub Release 由 CI 自动补全（publish.yml 在 npm 校验通过后按 CHANGELOG 生成；已存在则跳过）。需要镜像同步时可 npm PUT；断网或补录历史版本时用 gh 兜底。
8. 等待检测npm发布成功。
9. 输出。

## 发布纪律（分级）

- 修复类补丁版（0.1.x）：可直接发布，无需询问。
- 新增功能的大版本（0.2.0 等）：必须先征得用户同意才能发布。
- 禁止连续发版本（用户 2026-12 明确要求）：同一件事要一次做完、验完再报。发现新问题先在工作区改完、攒成一次发布；不许“发 0.6.x → 发现新问题 → 立刻发 0.6.x+1”。
- 发版前先确认本机运行形态：本机现在是标准一键安装（`~/.dsh/profiles/desktop/.dsh/qq-bridge/install.json` 存在），机器人由 DSH 生命周期管理。发布后重启 DSH 会自动检查并升级安装副本（含 venv SDK），失败时再点设置页「一键配置」；不要手工改 profile 的 botDir/pythonPath 或强杀进程。详见 AGENT.md §3.1。

> 说明：`0.1.x` / `0.2.0` 是「补丁」与「新增功能大版本」两档举例，判定按语义走——修复/兼容性对齐/文档/CI 之类补丁改动按分级直接发；凡是引入新功能或改变对外行为的，先征得用户同意。定时自动化任务按其自身 prompt 授权执行，见 `docs/automation-prompt.md`。

### 3.1 本机一键安装与升级形态

- 判定：`~/.dsh/profiles/desktop/.dsh/qq-bridge/install.json` 存在即标准一键安装（含 `botDir`、`pythonPath`、`basePython`、`pythonVersion`、`installedAt`），机器人由 DSH 生命周期管理。
- 发版后：重启 DSH，DSH 自动检查并升级一键安装副本（含 venv SDK）；**只有自动升级失败时**才到设置页点「一键配置」手动兜底。
- 禁止：手工改 profile 的 `botDir` / `pythonPath`，或强杀运行中的进程。

## 配套约定

- npm 发布随 tag 触发（`.github/workflows/publish.yml`，GitHub Actions + npm trusted publishing / OIDC，无 token、无 2FA，带 provenance）。`git tag -a v<版本>` + `git push origin main` + `git push origin v<版本>` 即完成推送与发布；CI 先跑 `pnpm check` 并校验 tag 与 `package.json` 一致，再 `npm publish --provenance`。
- GitHub Release 由 CI 在 npm 校验通过后按 `CHANGELOG.md` 自动补全（已存在则跳过）；本地 `gh` 仅作兜底。需要镜像同步时可 `PUT https://registry.npmmirror.com/-/package/dsh-matlab-mcp/syncs`。
- `lib/` 是提交进仓库的构建产物，只由 `pnpm build` 生成，不手改；CI 校验与全新构建一致。
- 发版前：`pnpm check`（typecheck + 7 套测试 + build）必须全绿；`package.json` 版本 = `CHANGELOG.md` 版本 = git tag `vX.Y.Z`，工作区干净。
- 发布后确认：`npm view dsh-matlab-mcp version --registry=https://registry.npmjs.org` 为新版；Actions publish 运行成功；可选镜像 PUT 返回 201。
- 发布被拒（403 / 冻结 / 2FA / staged）不要反复重试：回退 tag，写 `docs/release-pending.md`，下次周检补发，不要重复 bump 版本号。

## 本仓库的检测与兼容性巡检

```bash
pnpm check                              # typecheck + 7 套测试 + build（代码级检测）
node scripts/check-dsh-version.mjs --json # DSH 版本 + 8 个宿主入口 sha256 契约检查
```

- 契约检查退出码：0 = compatible；2 = widen-ranges（放宽 peer 后补丁发版）；3 = review-required（逐文件复核，判断是否需要改功能代码）；1 = 检查失败。
- 定时自动化任务：`DSH 更新与兼容性周检（自动适配 + 发版）dsh-matlab-mcp`，每周日 09:00（Asia/Shanghai），绑定维护者当前会话；详见 `docs/automation-prompt.md`。
- `lib/` 改动后在本轮结束前调用 `set_session_end_action({action:"restart"})`，让宿主加载新 bundle；`docs/`、`test/`、`scripts/` 改动不需要重启。

## 附：本机推送可能需要代理

直连 GitHub 若 `Connection was reset`，先设代理再执行 `git push` / `npm view` / `gh`：

```bash
export HTTPS_PROXY=http://127.0.0.1:7897 HTTP_PROXY=http://127.0.0.1:7897
```
