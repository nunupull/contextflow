# 贡献指南 / Contributing

感谢您对 ContextFlow 的关注与贡献。在提交 Issue 或 Pull Request 之前，请先阅读仓库根目录的 [AGENTS.md](./AGENTS.md) 与 [BACKLOG.md](./BACKLOG.md)，了解项目边界与当前迭代重点。

## 范围约束

ContextFlow 专注于外文网页全文语境双语翻译、公式与排版保留、单击查词与本地生词本。请勿向本仓库合入视频字幕或实时语音识别模块。

## 本地开发环境

- Node.js `>=22.12.0`（推荐 Node.js 24 LTS）
- 安装依赖：`npm ci`

## 提交前必跑检查

所有代码变更都应包含对应的单元测试或回归夹具，并在本地通过以下全部命令：

```bash
npm run typecheck
npm test
npm run build
npm run verify:release
```

如涉及真实网页交互、Shadow DOM、评论区或划词卡片行为变更，还需运行无头 Chromium 端到端验证：

```bash
node tests/e2e/verify.mjs
```

## 提交规范

- 保持单次 PR 聚焦一个明确的缺陷修复或需求，避免无关重构。
- 严禁在代码、测试或文档中提交真实 API Key 或个人本机路径。
- 面向用户的说明与界面文案请保持平实准确，不使用表情符号或夸大宣传词。
