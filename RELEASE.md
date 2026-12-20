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

- **本轮版本与发布链接**：`v1.0.2`（`https://github.com/nunupull/contextflow/releases/tag/v1.0.2`）
- **这次解决了哪一个实际问题**：修复 FT 等外刊卡片短标题漏翻、Coral Talk 开放 Shadow DOM 懒加载评论区无法翻译、跨多段长文划线无法精翻，以及点词查词卡片遮挡正文下行的问题。
- **哪项验证已通过，哪项尚未验证**：30 项单元测试与 22 项真实 Chromium Playwright E2E 检查全绿；对采用闭合（`mode: 'closed'`）Shadow Root 的极少数第三方组件仍受浏览器标准隔离限制无法从外部直接扫描。
- **下一轮日常使用要观察的一个现象**：观察其他主流外刊（如 NYT、The Economist、Substack）评论流与长文快速滚动时增量扫描的稳定性，以及模型接口偶发 `429` 时的局部重试需求。
