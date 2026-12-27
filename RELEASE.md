# RELEASE.md — ContextFlow 发版检查与两周迭代流程

## 1. 两周迭代窗口节奏

| 时间 | 工作内容 | 负责人 |
| --- | --- | --- |
| 第 1 天 | 回顾过去两周日常使用记录、GitHub Issues 与测试结果，只选定 1 个最值得解决的目标放入 `BACKLOG.md` 的「进行中」 | 维护者 + AI |
| 第 2～7 天 | 先写能重现失败的回归测试，再完成最小代码修复并通过本地检查 | AI |
| 第 8～10 天 | 在日常真实外文阅读中连续使用候选版，记录卡顿、漏翻或交互别扭之处 | 维护者 |
| 第 11～12 天 | 针对实测暴露的问题补测试与微调，复查性能与生词本数据兼容性 | AI |
| 第 13 天 | 更新 `CHANGELOG.md` 与 `BACKLOG.md`，核对版本号并构建候选安装包 | AI |
| 第 14 天 | 人工验收新装与覆盖升级；若改动不值得用户升级或验收未过，直接跳过本次发布窗口 | 维护者 |

## 2. 发版前必须通过的检查清单

在干净工作区（Node.js 24 LTS）依次执行：

```bash
npm ci
npm run typecheck
npm test
npm run build
node tests/e2e/verify.mjs
npm run verify:release
```

人工核验两项（约 10 分钟）：

1. **全新安装验证**：将候选 `contextflow-vX.Y.Z-chrome-mv3.zip` 解压到空目录，在浏览器中加载，打开一篇英文长文测试 `Alt+A` 翻译、单击查词留痕与打开生词本。
2. **旧版覆盖升级验证**：在已有生词本与接口配置的浏览器扩展目录上直接覆盖新版文件并刷新扩展，确认原有 API Key、自定义词条与生词本记录完整保留。

## 3. 发布说明与标签推送规范

1. 确认 `package.json` 版本号与 `CHANGELOG.md` 顶部版本一致（`wxt.config.ts` 会自动读取 `package.json`）。
2. 推送代码与版本标签（推送 `v*` 标签后 `docs/workflows/release.yml` 会自动复跑校验并上传 ZIP 与 `.sha256`）：
   ```bash
   git tag vX.Y.Z
   git push origin main --tags
   ```
3. **三句话发布说明原则**：每次 GitHub Release 说明用简明文字写清三件事——**谁会受益、怎样升级、还有什么已知限制**（如涉及缓存或存储变化，注明已有生词本/配置的保留情况及回退到上一版 ZIP 的方式）。

## 4. 每轮发布结束留存四行记录

- **本轮版本与发布链接**：`v1.0.6`（`https://github.com/nunupull/contextflow/releases/tag/v1.0.6`）
- **这次解决了哪一个实际问题**：消除 `v1.0.5` 在 200ms 代理环境下连接 OpenAI 耗时超 `2,000 ms` 的三大非物理开销（冷 TLS 握手、`gpt-6-luna` / `gpt-5.4-mini` 误启用 `reasoning_effort: 'low'` 隐藏推理、非流式尾包等待与 MV3 休眠丢弃能力缓存），将连接探测压至接近单次 RTT 物理下限并同步提速实际翻译响应。
- **哪项验证已通过，哪项尚未验证**：53 项单元测试、200ms 代理链路比例基准对比（`bench-harness.mjs` P50 `6.03x` / P99 `5.90x`）、25 项真实 Chromium Playwright E2E（含预热 `GET /models` 与 SSE 首包提前退出）、`verify:release`、收紧后的单文件棘轮与工作区健康/分发审计全绿；实际公网延迟仍受用户代理节点到海外计算集群的物理单程往返时间制约。
- **下一轮日常使用要观察的一个现象**：观察开启悬停预热与 `reasoning_effort: 'none'` 后，用户实际在长文外刊上按下 `Alt+A` 时的首屏出字等待时间，评估是否推进 Pre-Flight 预热与段落流式逐槽渲染。
