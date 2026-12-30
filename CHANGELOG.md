# CHANGELOG.md

本项目遵循语义化版本规范：兼容问题修复递增修订号（如 `1.0.3`），向后兼容的体验或功能增强递增次版本号（如 `1.1.0`），涉及不兼容数据结构的调整递增主版本号（如 `2.0.0`）。

## [1.0.8] - 2026-12-30

### 修复
- **修复弹窗「还原网页原文 (Alt+A)」、浏览器快捷键与右键菜单点不动的问题**：修复内容脚本中 `rawMsg.forceAction ?? (...)` 将后台下发的 `forceAction: 'toggle'` 误判为继续启动而非还原的缺陷；同时为弹窗按钮补齐显式 `forceAction: 'restore' | 'start'` 与防 650ms 轮询回写覆盖的代次守卫，并在未填写 API Key 时也允许正常还原已译页面。
- **修复整页翻译中途按 `Alt+A` 或点右侧悬浮「译」球无法立即取消还原的问题**：引入 `initialPassCompleted` 区分首轮翻译与完成后增量评论补翻；现在在翻译进行到一半（如 `100/212 段`）时按 `Alt+A` 或点悬浮球都会立刻中止并还原原文，同时完整保留整页翻译完成后在评论抽屉点击悬浮球原地补翻新评论的能力。
- **后台按标签页即时中止在途 SSE 流与子框架同步防错位**：在后台为每个标签页维护独立 `AbortController`，点击还原或关闭标签页时立即中断 Service Worker 中仍在流式传输的大模型 HTTP 请求（节省 Token 且不误记为接口报错），并阻止滞后流式增量向已还原页面回写幽灵译文，子框架仅响应明确的 `start` / `restore` 指令避免与主框架反向错位。

### 工程与验证
- 先行完成纯结构拆分（提取 `src/components/PopupQuickControls.tsx`、`src/providers/selection-and-wordbook-handlers.ts` 与 `entrypoints/webpage.content/floating-ball-dom.ts`），三份存量大文件棘轮水位同步下调：`entrypoints/popup/App.tsx`（`979 -> 815` 行）、`entrypoints/background.ts`（`952 -> 828` 行）、`entrypoints/webpage.content/index.ts`（`3389 -> 3302` 行）。
- 新增三层回归测试 `tests/unit/restore-and-midstream-abort.test.ts` 与真实 Chromium 端到端测试 `Check 27`，62 项单元测试与 27 项 E2E 全绿通过。从 `1.0.0`～`1.0.7` 覆盖升级后全部配置、缓存与生词本原样保留。

## [1.0.7] - 2026-12-30

### 实时翻译速度与流式首屏优化
- **端到端 SSE 流式逐段即时上屏**：为 OpenAI 兼容、Google Gemini（`:streamGenerateContent?alt=sse`）与 Anthropic Claude 补齐真流式 `chatStream()`，新增单遍 `O(N)` 增量 JSON 槽位扫描器（`src/core/json-stream-slots.ts`）。每个段落译文在模型流式吐出闭合引号的瞬间即通过后台增量消息（`WEBPAGE_BATCH_STREAM_DELTA`）实时渲染到网页中，不再等待整批 8 段全部生成完毕。
- **消除全文预分析串行白屏（后台 Singleflight + 40ms 缓存窗口首屏并行冲刺）**：在打开弹窗或悬停页内「译」按钮 160ms 时对长文静默预跑全文语义分析（后台按缓存键并发去重，不重复计费）；正式点击翻译时，若预分析未在 40ms 内命中本地缓存，则立即并行启动首屏前 3 段的流式冲刺，预分析完成后仅对命中新增锁定术语或切换领域专家的段落原地修正，未冲突段落自动回填 IndexedDB 缓存，刷新页面继续保持 0 次 API 调用。同时将预分析输出上限收敛为更精炼的摘要与最多 10 条核心术语（`maxTokens: 1200`），并提高点词 AI 语境补全的输出上限（`768 / 900`）防止推理模型截断 JSON。
- **Google Gemini 思考配置分级退避与 MV3 持久化缓存**：修复部分 Gemini 模型拒绝 `thinkingLevel: 'minimal'` 或 `thinkingBudget: 0` 返回 `HTTP 400` 时直接删除 `thinkingConfig` 导致回落默认 `HIGH` 深度思考的问题。现改为 `'minimal' -> 'low' -> 省略`（Gemini 3/4/Helium）与 `0 -> 128 -> 省略`（Gemini 2.5，其中 `gemini-2.5-pro` 直接从 `128` 起步）分级退避，并将生效档位持久化至 `chrome.storage.local`（`cf_learned_gemini_caps_v1`，零 API Key 与查询参数泄漏），重启扩展后首请求直通。
- **自适应分批、轻量预热与深度推理模型速度提示**：正文批次改为 `3 -> 5 -> 8` 阶梯扩容并将默认并发提升至 `4`，压缩 `<translate_json>` 请求体空白；TLS 连接预热改用单模型轻量接口 `/models/{model}`，`UPDATE_SETTINGS` 改为非阻塞后台标签页广播；设置页在选中高延迟深度推理模型（如 `gpt-6.3-astra`、`gemini-4-carbon`、`gemini-2.5-pro`）时显示不遮挡界面的速度提示条与一键切换快速模型按钮。

### 工程与验证
- 先行完成纯结构拆分（提取 `src/components/TelemetryCacheTab.tsx`、`src/providers/tab-bridge.ts`、`entrypoints/webpage.content/placeholder-and-restore-dom.ts` 与 `entrypoints/webpage.content/auto-trace-and-selection-dom.ts`），三个历史大文件净行数全部下降并收紧棘轮水位：`entrypoints/background.ts`（`1000 -> 952` 行）、`entrypoints/options/App.tsx`（`2669 -> 2468` 行）、`entrypoints/webpage.content/index.ts`（`3517 -> 3389` 行）。
- 新增三层单元测试 `tests/unit/streaming-sprint-and-gemini-caps.test.ts`（含 200ms 代理链路 `>= 6x` 首段上屏提速基准与 Gemini 400 分级退避/UTF-8 跨包流式故障注入）及真实 Chromium 端到端测试 `Check 26`（验证 480ms 慢预分析下首段 159ms 即流式上屏、刷新 0 请求回填缓存及重推理模型一键切换），59 项单元测试与 26 项 E2E 全绿通过。从 `1.0.0`～`1.0.6` 覆盖升级后全部配置、缓存与生词本原样保留。

## [1.0.6] - 2026-12-28

### 延迟优化与连接提速
- **GPT-6 Luna 与 GPT-5.4 Mini 无思考快通道（`reasoning_effort: 'none'`）**：为支持关闭隐藏思考链的 `gpt-6-luna` 与 `gpt-5.1+ / 5.2+ / 5.4+`（不含 `pro` / `codex` / `thinking`）默认关闭额外内部思考推理，同时保留 `gpt-6.1-terra`、`gpt-6.2-sol`、`gpt-6.3-astra` 与 `o1–o9` 的 `'low'` 档位。遇到中转站映射别名拒绝 `'none'` 时自动按 `'none' -> 'low' -> 省略` 协商并将结果持久化至 `chrome.storage.local`（剔除密钥与查询参数），避免 MV3 后台休眠重启后重复触发 `400` 往返。
- **投机式零 Token TCP / TLS 连接预热**：在打开设置页、切换已配置的服务商、悬停「测试连接」、打开弹窗或悬停页内右侧「译」悬浮球时，于后台静默预建立并池化目标接口的 HTTP/2 TLS 连接（自带 25 秒冷却与并发去重，未填写密钥不发请求、零 Token 消耗），消除首次点击时约 3.5 次往返的冷握手延迟。
- **流式首包（TTFT）连通性探测**：OpenAI 兼容、Google Gemini 与 Anthropic Claude 的「测试连接」改用流式接口并在校验首个合法生成事件（同时拦截 HTTP 200 内嵌错误）后立即结束等待，既严格核验密钥、余额、模型与参数兼容性，又省去尾包生成与统计延迟；OpenAI 与 Gemini 探测输出上限收敛至满足最小要求的 `16`（Anthropic 为 `4`），并自动兼容不支持 `stream` 参数的旧网关。

### 工程与结构收敛
- 将查词编排与弹窗/设置页导航辅助分别拆出至 `src/providers/lookup-orchestrator.ts` 与 `src/shared/navigation-utils.ts`，`entrypoints/background.ts`（`1273 -> 1000` 行）、`entrypoints/options/App.tsx`（`2688 -> 2669` 行）与 `entrypoints/popup/App.tsx`（`1053 -> 979` 行）单文件体积棘轮全部单向下调。
- 新增 6 项延迟与故障注入测试（`tests/unit/llm-latency-and-prewarm.test.ts`）并扩展真实 Chromium 端到端测试 `Check 25`，53 项单元测试与 25 项 E2E 全绿通过。从 `1.0.0`～`1.0.5` 覆盖升级后全部配置与生词本原样保留。

## [1.0.5] - 2026-12-27

### 修复与兼容升级
- **OpenAI 兼容接口 `max_completion_tokens` 与参数自适应协商**：修复在设置页连接新版 OpenAI 模型（如 `gpt-6-*`、`gpt-5.4-*`、`o*` 或中转别名）时因发送旧参数 `max_tokens` 或非默认 `temperature` 而返回 `HTTP 400` 的问题。现在会对官方 OpenAI 端点与新一代推理模型默认使用 `max_completion_tokens` 并省略不兼容采样参数；当遇到任意未知模型名或第三方中转站返回参数拒收 `HTTP 400` 时，自动按报错信息执行最多 2 轮双向参数协商（`max_tokens <-> max_completion_tokens`、`temperature`、`reasoning_effort`、`thinking` / `enable_thinking`、`response_format`）并按 `(baseUrl, model)` 缓存已学到的兼容策略，后续请求零多余往返。同时将 OpenAI 兼容、Gemini 与 Anthropic 的连接测试输出预算提高至 `64`，并在 Gemini 适配器中支持 Gemini 3 / 4 / Helium 的 `thinkingLevel` 配置。
- **全部 7 项预设连接服务模型目录更新至 2026 年底现行版本**：核对各家官方文档，全面替换旧的 GPT-4 / DeepSeek V3 / Gemini 2.5 / Claude 4 时代推荐列表：
  - **OpenAI**：`gpt-6-luna`、`gpt-6.1-terra`、`gpt-6.2-sol`、`gpt-6.3-astra`、`gpt-5.4-mini`
  - **DeepSeek**：`deepseek-flash`、`deepseek-v4-pro`（默认关闭混合思考以保持翻译低延迟）
  - **Google Gemini**：`gemini-helium`、`gemini-4-neon`、`gemini-4-carbon`、`gemini-3.5-flash-lite`
  - **Anthropic Claude**：`claude-haiku-5-5`、`claude-sonnet-5-6`、`claude-opus-5-6`
  - **SiliconFlow**：`deepseek-ai/DeepSeek-V4.1-Flash`、`deepseek-ai/DeepSeek-V4-Pro`、`Qwen/Qwen3.8-27B`、`zai-org/GLM-5.3-Flash`
  - **Groq**：`openai/gpt-oss-120b`、`openai/gpt-oss-20b`、`qwen/qwen3.8-27b`、`llama-3.3-70b-versatile`
  - **Ollama（本地）**：`qwen3.5:9b`、`qwen3.8:27b`、`qwen4:35b-a3b`、`gemma3:12b`
- **存量配置无感升级（`schemaVersion 1 -> 2`）**：旧版本覆盖升级后，所有内置预设服务的推荐模型列表会自动刷新至最新版，未改过的旧版默认模型名自动迁移至新版默认模型；已保存的 API Key、自定义接口地址、用户手动指定的模型名、自定义 AI 专家、术语表与本地生词本均原样保留。

### 工程与验证
- 新增单元测试 `tests/unit/provider-models-and-compat.test.ts`（覆盖正向请求、400 双向自愈与缓存复用、Gemini `thinkingLevel`、7 项预设清单与 `v1 -> v2` 配置迁移）与真实 Chromium 端到端测试 `Check 25`，47 项单元测试与 25 项 E2E 全绿通过。

## [1.0.4] - 2026-12-26

### 新增与体验改进
- **Web 应用工作台界面小标签、目录行与搜索框占位符自适应翻译**：在 Figma Web 等设计或协作工作台页面上，自动识别并翻译左侧窄栏纵向选项卡（如 `File` / `Agents` / `Assets` / `Tools` / `Variables`）、顶部徽标与带下拉箭头的筛选按钮（`Free`、`Create`、`Source`、`Category`）、多槽位插件/工具目录卡片行（如 `Chart builder`、`Screen Mockup`、`By Figma` 等）以及可见 `<input>` / `<textarea>` 搜索框 `placeholder`（如 `Search all tools`）。自动跳过已为目标语种的标签（`草稿`、`推荐`）、纯数字计数（`1.1k`、`701`）、快捷键（`⌘K`）及纯大写技术格式缩写（`SVG`、`12px`），同时在长文外刊与博客页面继续保持导航栏与普通按钮零干扰。
- **状态胶囊一键「小标签」开关与紧凑防错位排版**：右下角状态胶囊新增「小标签」切换按钮，可在任意页面按需开关界面微标签与占位符翻译；微标签译文采用不撑破虚拟列表行高与窄侧栏的紧凑排版（字号下限 `12px`，保留下拉按钮尾部箭头图标），关闭开关或按 `Alt+A` 时连同输入框原占位符一并无损还原。
- **高频重复微标签同批去重与扫描性能优化**：同批次内重复出现的界面微标签（如多行相同的 `By Figma`）合并为单次模型请求后统一回填，且工作台页面自动跳过多余的全文预分析往返并路由至产品设计领域词典；将扫描器收敛为单遍线性扫描并拆薄历史大文件（`block-scanner.ts` 降至 `1497` 行、`webpage.content/index.ts` 降至 `3517` 行）。

### 工程与数据兼容性
- 新增三层结构回归测试与 10x 线性扩展基准（`tests/unit/ui-labels-and-catalog.test.ts`）以及真实 Chromium 端到端测试 `Check 24`（`/figma-tools-panel`），42 项单元测试与 24 项 E2E 全绿通过。
- 从 `1.0.0`～`1.0.3` 覆盖升级后，已保存的 API Key、自定义专家规则、段落缓存与本地生词本数据均完整保留。

## [1.0.3] - 2026-12-22

### 修复与界面打磨
- **评论抽屉防自动收起与多形态评论区自动精翻**：阻断扩展页内悬浮「译」按钮、状态胶囊与划词「✦ 精翻」按钮的指针冒泡及焦点抢占，消除在 Financial Times 等站点展开滑出式评论抽屉后点击翻译导致评论区被误判为外部点击而自动收起消失的问题；禁止在第三方 `ShadowRoot` 与 Coral React 评论树内重挂载行内子节点以防组件树卸载崩溃；支持穿透同源 `about:blank` 门户评论 `<iframe>`、识别 Coral 样式加载前的 `1px × 1px` 预隐藏容器并在尺寸展开后自动补翻，同时忽略 `#comments` 页内锚点跳转造成的标签页状态失配。
- **已译页面展开新评论时的智能补翻**：当正文已完成双语翻译、用户新展开评论区（当前视口出现未翻译评论段落）并点击右侧「译」按钮时，自动原地补翻新展开的评论内容，不再误将整页已译正文清空还原。
- **模型服务商官方矢量徽标重绘**：将弹窗与设置页中的 DeepSeek、OpenAI、Google Gemini、Anthropic Claude、SiliconFlow、Groq 与 Ollama 服务图标全部更换为标准品牌矢量路径，解决原有手绘鲸鱼等图标粗糙失真的问题。

- **服务容错与长页稳定性加固**：为 OpenAI 兼容接口补充 `429/502/503/504` 瞬时限流退避重试（遵循 `Retry-After` 响应头），提升 L2 补修输出预算至 `4096` 并支持过长批次自动二分降级；对页面标题、摘要与术语元数据做注入清洗；将已译节点追踪迁移至 `WeakSet<HTMLElement>` 并实现按文档序的滑动上下文与单批次故障隔离；为弹窗与设置页补齐 React `ErrorBoundary` 兜底。
- **工程门禁与评测夹具**：将持续集成与发布工作流迁移至 `.github/workflows/` 使其在仓库原生生效，新增离线脏网页评测夹具（`tests/unit/dirty-dom-eval-harness.test.ts`）、隐私说明（`PRIVACY.md`）、安全策略（`SECURITY.md`）与贡献指南（`CONTRIBUTING.md`），升级 `scripts/check-release.mjs` 扫描打包产物与常见密钥模式。

### 数据兼容性
- 从 `1.0.0`～`1.0.2` 覆盖升级后，已保存的 API Key、自定义专家规则、段落缓存与本地生词本数据均完整保留。

## [1.0.2] - 2026-12-21

### 修复与阅读体验优化
- **外刊首页与排行卡片短标题漏翻修复**：支持扫描独立块级标题超链接（如评论精选卡片中的独立 `<a>` 标题）以及 `<article>` / `<section>` 摘要卡片内的栏目导语与短标题（20～35 字符），并解除已翻译节点上的 `-webkit-line-clamp` 行数裁切，同时继续过滤作者署名、时间戳与导航按钮。
- **开放 Shadow DOM 与子框架评论区翻译支持**：段落扫描器与孤立文本包裹逻辑现可穿透开放 `ShadowRoot`（如 Financial Times 使用的 Coral Talk `#coral_thread` 评论区），自动向影子根节点注入隔离双语样式表并在滚动懒挂载时增量触发翻译；同时支持内嵌评论 `<iframe>` 子框架自动跟随主标签页翻译状态与 `Alt+A` 还原。
- **大段多自然段划线翻译**：放宽划词精翻单次长度上限至 16,000 字符，在已开启双语对照的页面上划选跨段长文时自动剔除已注入的译文与词义留痕节点以提取纯净原文，动态扩展输出 Token 上限（最高 4096）保留多段换行，并支持浮层内滚动阅读、拖拽移动与一键复制。
- **低遮挡侧栏停靠点词卡片**：在桌面宽屏阅读居中正文时，词典悬浮卡优先停靠在正文栏右侧或左侧空白页边距（对正文零遮挡），窄屏下优先避开点击词下方的未读行；卡片宽度收敛至 `304px`，默认折叠英文释义与双语例句（可按需点击展开），支持按住标题栏拖拽及继续大幅滚动页面时自动收起。

### 工程与数据兼容性
- **文档编码守卫**：修复 `CHANGELOG.md` 与 `RELEASE.md` 历史编码损坏问题，并在 `scripts/check-release.mjs` 中加入 UTF-8 乱码与 BOM 自动化门禁检查。
- **数据兼容性**：从 `1.0.0` 或 `1.0.1` 覆盖升级后，已保存的 API Key、自定义专家规则、段落缓存（`p2:` / `d2:`）与本地生词本数据均完整保留。

## [1.0.1] - 2026-12-19

### 修复
- **跨文章语境缓存隔离**：段落与词典缓存键现已纳入源语言、精翻开关、实际生效的领域/自定义提示词指纹及文档语境指纹（全文摘要与规范化术语表），并将缓存键前缀升级至 `p2:` / `d2:`。阅读不同主题文章时同一英文句子会按各自语境重新翻译，重复打开同一篇文章仍可正常命中本地缓存。

### 工程与发布
- **单源版本号与发版门禁**：`wxt.config.ts` 与设置页改为直接读取 `package.json` 版本号，新增 `npm run verify:release` 自动核对 `package.json`、`package-lock.json`、构建产物 `manifest.json`、`CHANGELOG.md` 与 Git 标签的一致性。
- **构建环境说明修正与自动化工作流**：修正源码构建环境要求为 Node.js `>=22.12.0`（推荐 Node.js 24 LTS）；新增 GitHub Actions 持续集成（`.github/workflows/ci.yml`）与标签自动打包发布工作流（`.github/workflows/release.yml`），并在 Releases 页面提供免构建的 `contextflow-v1.0.1-chrome-mv3.zip` 与 SHA-256 校验文件。
- **数据兼容性**：从 `1.0.0` 覆盖升级后，已保存的 API Key、自定义专家规则与本地生词本数据均原样保留，无需手动迁移。

## [1.0.0] - 2026-12-18

### 初始公开版本
- 支持结合全文主题与专有名词表的网页双语对照翻译，固定系统提示词前缀以复用各家模型接口缓存。
- 保留段落内超链接、行内代码、首字下沉与数学公式，兼容可点击选项卡片、短数学公式题干及严格 CSP / Trusted Types 页面。
- 内置正文单击查词（柯林斯/有道双解 + 当前句意解析）、已查单词原位词义标注以及带双语原句出处的本地 IndexedDB 生词本（支持闪卡复习与 Anki / Markdown / CSV / JSON 导出）。
- 采用自动收起的底部微状态提示条与右侧贴边可隐藏「译」按钮，剥离所有视频与语音识别冗余权限。
