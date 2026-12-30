# BACKLOG.md — ContextFlow 维护与待办清单

所有问题与改进候选统一在此文件（或关联的 GitHub Issues）登记，仅保留一种单一记录来源。每项任务只使用四个状态之一：`待验证`、`进行中`、`待发布`、`已发布`。每轮迭代只将一项放入 `进行中`。

## 当前任务台账

| 编号 | 状态 | 类别 | 问题描述与目标 | 验收标准 | 关联版本 |
| --- | --- | --- | --- | --- | --- |
| CF-001 | 已发布 | 数据正确性 | 不同文章中相同句子因缓存键未包含文档语境指纹而复用旧译文 | `They approached the bank.` 在金融术语（银行）与河流术语（河岸）两篇文章下生成不同缓存键并分别翻译，重读同篇命中缓存（`tests/unit/segment-cache-context.test.ts`） | [v1.0.1](https://github.com/nunupull/contextflow/releases/tag/v1.0.1) |
| CF-002 | 已发布 | 构建与发布 | 修正 README Node.js 最低版本说明，建立单源版本号校验、GitHub Actions CI 与免构建 Release ZIP | `npm ci` + `typecheck` + `test` + `build` + `verify:release` 在 Node 24 下全绿，产物附 SHA-256 校验 | [v1.0.1](https://github.com/nunupull/contextflow/releases/tag/v1.0.1) |
| CF-004 | 已发布 | 页面兼容与阅读交互 | 外刊卡片短标题漏翻、FT Coral 开放 Shadow DOM 懒加载评论区无法翻译、跨段长文划线无法触发精翻、单击查词卡片遮挡正文 | 补齐独立块级 `<a>` 与卡片短标题扫描、开放 `ShadowRoot` 穿透与隔离样式注入、16,000 字符纯净原文跨段划词精翻及侧栏零遮挡紧凑词典卡（`tests/unit/ft-comments-selection-dict.test.ts` + E2E Check 22） | [v1.0.2](https://github.com/nunupull/contextflow/releases/tag/v1.0.2) |
| CF-006 | 已发布 | 评论区稳定性与视觉细节 | FT 展开评论后点击翻译导致评论区自动收起消失、Coral React 评论流与门户子框架漏翻，以及弹窗 DeepSeek 等服务商图标绘制粗糙 | 隔离 `uiHost` 指针与焦点事件防抽屉收起、禁止改写第三方 Shadow DOM React 子节点、穿透 `about:blank` 门户子框架并忽略 `#comments` 锚点失配、更换全部服务商标准品牌矢量图标（32 项单测 + E2E Check 23） | [v1.0.3](https://github.com/nunupull/contextflow/releases/tag/v1.0.3) |
| CF-007 | 已发布 | Web 应用工作台小标签 | Figma 等现代 Web 应用侧栏选项卡、筛选下拉芯片、徽标、插件目录行与搜索框 `placeholder` 被长文防噪规则跳过导致无法翻译 | 新增零配置工作台自适应感知、结构化多槽位目录行与 `placeholder` 扫描、状态胶囊 `[小标签]` 开关、同批重复标签去重及紧凑防错位排版，长文页继续保持零导航干扰（42 项单测 + 10x 线性基准 + E2E Check 24） | [v1.0.4](https://github.com/nunupull/contextflow/releases/tag/v1.0.4) |
| CF-008 | 已发布 | 模型协议兼容与预设目录 | OpenAI 新一代模型发送旧参数 `max_tokens` 触发 HTTP 400 导致连接测试与翻译失败，且全部 7 项内置预设模型列表停留在 GPT-4 时代 | 实现 `max_completion_tokens` 优先适配、HTTP 400 双向参数自愈协商与端点能力缓存、全部 7 项预设服务 2026 官方模型目录更新及 `schemaVersion 1 -> 2` 无感迁移（47 项单测 + E2E Check 25） | [v1.0.5](https://github.com/nunupull/contextflow/releases/tag/v1.0.5) |
| CF-009 | 已发布 | 连接与推理延迟优化 | 代理链路下 OpenAI 测试连接延迟超过 2,000 ms（冷 TLS 握手、`gpt-6-luna` 被迫走 `reasoning_effort: 'low'` 隐藏推理、非流式尾包等待与 MV3 休眠丢失能力缓存） | 实现 `gpt-6-luna` / `gpt-5.4-mini` 默认 `reasoning_effort: 'none'` 与三阶自愈持久化、零 Token 悬停 TLS 预热及流式首包 TTFT 连接探测，并同步拆薄 `background.ts` / `options` / `popup`（53 项单测 + 200ms-VPN 基准 6x 提速 + E2E Check 25） | [v1.0.6](https://github.com/nunupull/contextflow/releases/tag/v1.0.6) |
| CF-010 | 已发布 | 整页翻译首屏延迟与流式提速 | 接入 Google Gemini 与 OpenAI API 实际翻译网页时首屏等待过久（串行 Pre-Flight 阻塞、整批 8 段非流式干等、Gemini 400 回落默认 `HIGH` 深度思考且无持久化缓存、重推理模型缺少速度提示） | 实现三家适配器 SSE `chatStream` + 增量 JSON 槽位实时上屏、40ms 缓存窗口首屏并行冲刺与冲突修正/缓存回填、Gemini 思考配置分级退避持久化缓存、单模型预热及设置页重推理模型一键切换提示（59 项单测 + 200ms-VPN `>= 6x` 首段提速基准 + E2E Check 26） | [v1.0.7](https://github.com/nunupull/contextflow/releases/tag/v1.0.7) |
| CF-011 | 已发布 | 还原交互与翻译中途取消 | 点击弹窗「还原网页原文 (Alt+A)」、按浏览器 `Alt+A` 快捷键、点右键菜单或在长页翻译中途点悬浮「译」球均无法还原，且后台在途流式请求未被中止 | 修复 `forceAction: 'toggle'` 解析与弹窗显式 `restore` + 轮询代次守卫、限制评论补翻仅在首轮 `ready` 后对悬浮球生效、接入按标签页粒度的后台 SSE `AbortController` 实时中止在途流（62 项单测 + E2E Check 27） | [v1.0.8](https://github.com/nunupull/contextflow/releases/tag/v1.0.8) |
| CF-003 | 待验证 | 异常恢复 | 模型接口返回 `429` 或单批超时时，页面未翻译段落缺乏单独的局部点击重试入口 | 模拟单批请求超时，已成功段落保留译文，失败批次可局部重试而无需整页重翻 | 候选 v1.0.9 |
| CF-005 | 待验证 | 升级保护 | 为本地生词本（`IndexedDB`）补充跨版本覆盖升级的导入导出与字段向后兼容专项测试 | 旧版种子数据库升级后词条数、原句快照、查词次数与词义留痕全部一致 | 候选 v1.0.9 / v1.2.0 |

## 新增用户反馈记录模板

记录新问题时，按以下五项填写（先剔除 API Key、私人文稿等敏感信息）：

- **使用的版本与浏览器**：
- **当时想完成的阅读任务**：
- **卡在哪一步（预期结果 vs 实际结果）**：
- **最小复现网址或 HTML 片段**：
- **修完后如何判断已解决**：
