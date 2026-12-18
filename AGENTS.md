# AGENTS.md — ContextFlow 开发与长期维护规范

本文件供后续接手维护的人类开发者与 AI 编程助手（Codex / Claude / Gemini / Antigravity 等）阅读。开始任何修改或跨代升级前，请先阅读全项目统一规范 **[docs/ENGINEERING_CONSTITUTION.md](./docs/ENGINEERING_CONSTITUTION.md)**，再阅读本文件、`docs/decisions/`、`BACKLOG.md` 与 `RELEASE.md`。

## 1. 产品定位与禁止破坏的边界

ContextFlow 是一个**只解决外文网页阅读与顺手查词记生词**的 Chrome / Edge 扩展。长期迭代必须守住以下边界：

1. **严守单一职责（100% Webpage Only）。** 禁止混入视频字幕、语音识别（ASR）、`tabCapture`、`offscreen`、PDF 阅读器或任何与网页正文阅读无关的模块（视频字幕需求统一放在独立项目 `SubFlow` 中）。`tests/e2e/verify.mjs --audit-only` 会自动拦截上述权限与相关代码。
2. **保护用户本地数据。** 用户的 API Key、自定义领域专家与规则保存在 `chrome.storage.local`；生词本与原句快照保存在 `IndexedDB`（`contextflow-wordbook`）。任何版本升级不得清空或破坏已有生词本与接口配置；翻译缓存结构变更时只能通过升级键前缀（如 `p2:`、`d2:`）平滑过渡。
3. **保持低打扰界面。** 右下角进度条在翻译完成后必须自动收起，点击 `×` 仅关闭提示条而非撤回页面译文；右侧边缘「译」悬浮入口默认贴边半隐，悬停展开后必须保留 `×` 隐藏按钮，全屏状态下自动隐身；原位词义留痕仅出现在用户主动查过的单词旁，且保持 `user-select: none`，不污染复制粘贴文本与段落二次翻译。
4. **排版与交互安全。** 必须完整保留段落内的超链接、数学公式（MathJax / KaTeX / `<math>`）、行内代码与首字下沉，不得破坏交互式选项卡片的点击行为，所有样式表不得使用 `rem`（避免宿主网页修改根字号后布局变形），所有对外网络请求必须经由 `background` Service Worker 发出以兼容严格 CSP / Trusted Types 页面。
5. **平实克制的文档风格。** `README.md`、发布说明与注释一律使用自然、平实的人类开发者中文，不使用表情符号、不造新词、不使用夸张宣传语。

## 2. 核心目录与模块职责

- `src/core/block-scanner.ts`：扫描正文可译段落、短数学公式题干、图文混排孤立行内文本以及富文本交互选项卡片，过滤导航栏、代码块与不可见节点。
- `src/core/dom-masker.ts`：将行内标签、超链接、代码与数学公式掩码为占位符，翻译返回后无损还原回 DOM。
- `src/core/translator.ts`：构造固定前缀的系统提示词（便于命中各家大模型接口的服务端前缀缓存）、提取全文主题摘要与术语表、执行分段并发翻译。
- `src/storage/cache.ts`：段落与词典本地缓存；开启精翻时缓存键必须包含源语言、精翻开关、有效提示词指纹与当前文章语境指纹（摘要 + 术语表）。
- `src/storage/wordbook.ts`：本地生词本存储、查词频次累加、双语原句出处归档以及 Anki / Markdown / CSV / JSON 导出。
- `entrypoints/webpage.content/`：页面双语节点注入、微状态提示条、贴边悬浮开关、单击查词卡片与原位词义留痕。
- `entrypoints/background.ts`：统一代理大模型与词典网络请求、管理缓存读写与快捷键指令。
- `scripts/check-release.mjs`：发版前自动核对 `package.json`、`package-lock.json`、构建后 `manifest.json`、`CHANGELOG.md` 与 Git 标签版本一致性及密钥脱敏。

## 3. 长期迭代原则（防过度修改）

1. **允许“本周不改代码”。** 定期巡检时，如果没有经过验证的真实缺陷或高价值用户反馈，应明确给出“本周无需修改”的结论，不要为了凑发布窗口而编造需求、堆砌开关或做无收益重构。
2. **一轮只聚焦一件事。** 优先处理影响数据正确性（缓存串味、生词本读写）与真实阅读阻塞的问题。
3. **先写失败测试，再做最小修改。** 修复 Bug 前，先在 `tests/unit/` 或 `tests/e2e/` 中写出能复现旧版错误行为的用例，再提交最小必要改动。
4. **每次提交与发版必跑命令**（推荐环境 Node.js 24 LTS）：
   ```bash
   npm ci
   npm run typecheck
   npm test
   npm run build
   node tests/e2e/verify.mjs --audit-only
   npm run verify:release
   ```
   涉及页面 DOM、查词交互或悬浮控件改动时，需额外在配好本地 Chromium 的环境下运行完整 `node tests/e2e/verify.mjs`。

## 4. 可直接复用的每周维护提示词

- **每周巡检指令**：
  > 读取当前仓库的 `AGENTS.md`、`BACKLOG.md`、上次发布后的提交、能访问到的用户反馈及测试结果。区分真实反馈、已复现问题和推测。按用户影响推荐本周最值得解决的一件事，并写出验收标准。若资料不足，列出最小验证方法，允许得出“本周没有开发任务”的结论。不要编造需求或为了发版而添加功能。

- **单任务开发指令**：
  > 本轮只处理我选定的这一项。先复现问题并补回归测试，再完成最小修改，运行类型检查、单元测试、构建与 `npm run verify:release`，核对版本与升级路径。最后给出实际验证结果、未验证风险、候选发布说明和回退办法。保留现有用户数据和无关修改。

## 5. 面向新一代大模型的全面升级着手点

当未来由能力更强的新一代模型接手做系统性升级时，请遵循 `docs/ENGINEERING_CONSTITUTION.md` 第五节的接手协议，优先围绕以下四个高收益切入点演进（切勿推倒已通过 `tests/e2e/verify.mjs` 验证的 DOM 掩码与隔离底座）：

1. **复杂现代网页 DOM 扫描与排版保真基准（`src/core/block-scanner.ts`、`src/core/dom-masker.ts`）**：
   - 着手点：建立涵盖外刊多栏混排、学术公式平台（MathJax / KaTeX 动态解锁节点）、SaaS 交互卡片及 Shadow DOM 文档的离线 HTML 评测集（`tests/fixtures/`），量化改进漏扫率与误扫率，同时确保不破坏 `float: left` 首字下沉、孤立裸文本行与行内词义痕迹的透明性。
2. **流式首屏响应与单批异常局部恢复（`src/core/translator.ts`、`entrypoints/background.ts`、`entrypoints/webpage.content/`）**：
   - 着手点：在保持固定系统提示词前缀以命中服务端 Prefix Cache 的前提下，优化视口内首屏段落的优先流式出字，并为偶发 `429` / `5xx` 超时的单个批次提供原位无感重试与备用模型平滑降级，消除整页重翻开销。
3. **语境生词记忆闭环与词形还原精度（`src/core/nlp.ts`、`src/storage/wordbook.ts`、`entrypoints/options/`）**：
   - 着手点：提升曲折变化词形（不规则变形、短语动词、学术复合词）的词元还原与本文词义对齐准确度；在不改变现有 `IndexedDB` 词条向后兼容性的前提下，完善生词本按阅读来源/熟练度的间隔复习筛选与增量导出能力。
4. **新一代低延迟模型与浏览器端侧推理接入（`src/shared/constants.ts`、`src/core/translator.ts`）**：
   - 着手点：在模型驱动适配层接入更新一代高性价比接口、原生结构化输出协议或浏览器本地推理接口（如 WebGPU / 内置本地翻译模型），对简单导航短句与深度长文采用分层路由以兼顾响应速度与译文质量。
