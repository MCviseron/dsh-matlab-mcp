# 待补发（release-pending）

记录时间：2026-12-14（周检期间发现）

## 0.9.13 —— 未进入 npm registry

- tag `v0.9.13` / 提交 `798f701` 已推送；Actions 的 `publish` 运行 **success**（2026-12-14T08:18Z）。
- 但 `https://registry.npmjs.org/dsh-matlab-mcp/0.9.13` 连续轮询仍 **404**，`dist-tags.latest` 仍是 `0.9.11`。
- 特征与「Trusted Publisher 只授予 publish、未授予 dist-tag」时一致（发布进入暂存/未落 dist-tag）。
- 处理：**不要重复 bump 版本号**。待维护者以下任一方式放行：
  1. 在 npm 包设置里给 Trusted Publisher 勾上 **Allow npm dist-tag**，然后重跑 `Publish`（或在 Actions 里 replay 该 run）；
  2. 本地带 OTP 手动发布并移动标签：
     `npm publish --registry=https://registry.npmjs.org --otp=<码>`（在仓库目录、`0.9.13` 版本下）
     `npm dist-tag add dsh-matlab-mcp@0.9.13 latest --otp=<码>`
- 预计可发时间：维护者确认权限后立即可发。

## 0.9.12 —— 版本已入库，但 `latest` 未移动

- `registry.npmjs.org/dsh-matlab-mcp/0.9.12` → **200**（42 文件，含 SLSA provenance）。
- `dist-tags.latest` 仍为 `0.9.11`。
- 处理：`npm dist-tag add dsh-matlab-mcp@0.9.12 latest --otp=<码>`，或直接随 `0.9.13` 一起修正。

## 备注

- 两个版本的内容差异：`0.9.12` = 检查器读实时版本 + `mount-state.json` 自诊断；`0.9.13` = 内联 DSH 0.3.0 的 `mcp-client`（修复 0.3.0 上「已激活但不挂载」）。**0.9.13 是用户实际需要的修复**。
- 功能不依赖 npm：本机通过 profile junction 直接加载仓库构建产物，**重启 DSH 即生效**；npm 只是分发渠道。
