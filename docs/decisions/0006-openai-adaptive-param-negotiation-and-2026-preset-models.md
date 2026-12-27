# 0006 — OpenAI 兼容接口双向参数自愈协商与 2026 预设模型目录升级

- **日期**：2026-12-27
- **状态**：已采纳（v1.0.5）

## 背景与真实问题

用户在设置页配置新版 OpenAI 模型并点击「测试连接」时，接口返回 `HTTP 400`：

> `Unsupported parameter: 'max_tokens' is not supported with this model. Use 'max_completion_tokens' instead.`

同时，扩展内置的 7 个预设连接服务（OpenAI、DeepSeek、Google Gemini、Anthropic Claude、SiliconFlow、Groq、Ollama）的推荐模型列表仍停留在 `gpt-4.1-mini`、`deepseek-chat`、`gemini-2.5-flash`、`claude-haiku-4-5` 等旧代模型，其中部分模型（如 DeepSeek 旧版 `deepseek-chat`）已在服务端退役或退居旧档。

复盘底层原因，问题集中在三点：

1. **硬编码模型前缀列表落后于厂商迭代**：`src/providers/openai-compat.ts` 原先仅对 `o1/o3/o4/gpt-5` 正则发送 `max_completion_tokens`，未覆盖 `gpt-6*`、`codex-*` 及自定义中转站映射名，且原先的 `400` 降级仅支持把 `max_completion_tokens` 退回 `max_tokens`，不支持反向把 `max_tokens` 升级为 `max_completion_tokens`，也不处理 `temperature`、`reasoning_effort` 与混合思考开关的参数拒收。
2. **连接测试的 Token 上限过小**：`healthCheck()` 原本只给 `maxTokens: 16`（Gemini/Anthropic 为 `12`），推理或思考模型容易在内部思考消耗完预算后输出空内容。
3. **旧用户配置合并逻辑会锁死旧推荐列表**：`src/storage/settings.ts` 的 `mergeProfiles()` 此前直接沿用 `chrome.storage.local` 里缓存的 `saved.availableModels`，导致即使代码更新了预设列表，已安装扩展的旧用户在设置页看到的依然是 GPT-4 时代旧芯片。

## 决策内容

1. **前置默认兼容 + HTTP 400 双向自适应协商 + 端点能力缓存**：
   - 在 `src/providers/openai-compat.ts` 中扩展推理/新一代模型识别（覆盖 `o1–o9`、`gpt-5+`、`gpt-6-*`、`codex-*`，同时排除 Groq 托管的 `openai/gpt-oss-*`）以及官方 OpenAI 端点判定，默认发送 `max_completion_tokens` 并在推理模型上省略非 `1` 的自定义 `temperature`；对 `deepseek-flash` / `deepseek-v4*` 混合思考模型显式发送 `thinking: { type: 'disabled' }`，并将 `reasoning_effort` 的稳妥默认值收敛为 `'low'`。
   - 保留 `getEndpoint()` 中的查询参数，且新增最多 2 轮的 HTTP 400 参数双向自愈协商：依据服务端错误正文自动切换 `max_tokens <-> max_completion_tokens`、移除不被接受的 `temperature` / `reasoning_effort` / `thinking` / `enable_thinking` / `response_format`，并将学到的兼容策略写入有界（最多 64 条）的 `(baseUrl, model)` 内存能力缓存，后续同模型请求一次直达，零多余往返。
   - 将 OpenAI 兼容、Gemini 与 Anthropic 的 `healthCheck()` 输出上限统一提升至 `64`，并在 `src/providers/gemini.ts` 中兼容 Gemini 3 / 4 / Helium 的 `thinkingLevel`（同时保留 Gemini 2.5 的 `thinkingBudget`）。
2. **基于官方一手文档刷新全部 7 项预设服务模型目录**：
   - 核对各厂商 2026 年 12 月官方文档后，更新 `src/shared/constants.ts` 中 7 个内置预设服务的默认模型与推荐模型列表：
     - **DeepSeek**：`deepseek-flash`（推荐：`deepseek-flash`、`deepseek-v4-pro`）
     - **OpenAI**：`gpt-6-luna`（推荐：`gpt-6-luna`、`gpt-6.1-terra`、`gpt-6.2-sol`、`gpt-6.3-astra`、`gpt-5.4-mini`）
     - **Google Gemini**：`gemini-helium`（推荐：`gemini-helium`、`gemini-4-neon`、`gemini-4-carbon`、`gemini-3.5-flash-lite`）
     - **Anthropic Claude**：`claude-haiku-5-5`（推荐：`claude-haiku-5-5`、`claude-sonnet-5-6`、`claude-opus-5-6`）
     - **SiliconFlow**：`deepseek-ai/DeepSeek-V4.1-Flash`（推荐：`deepseek-ai/DeepSeek-V4.1-Flash`、`deepseek-ai/DeepSeek-V4-Pro`、`Qwen/Qwen3.8-27B`、`zai-org/GLM-5.3-Flash`）
     - **Groq**：`openai/gpt-oss-120b`（推荐：`openai/gpt-oss-120b`、`openai/gpt-oss-20b`、`qwen/qwen3.8-27b`、`llama-3.3-70b-versatile`）
     - **Ollama**：`qwen3.5:9b`（推荐：`qwen3.5:9b`、`qwen3.8:27b`、`qwen4:35b-a3b`、`gemma3:12b`）
3. **无感存储结构升级（`SCHEMA_VERSION: 1 -> 2`）**：
   - `mergeProfiles()` 对内置预设服务始终以代码内最新的 `availableModels` 刷新快捷推荐列表。
   - 仅当读取到的本地配置属于 `schemaVersion < 2` 时，将仍停留在旧版默认模型（如 `gpt-4.1-mini`、`deepseek-chat`、`gemini-2.5-flash` 等）的内置服务无感切换至新版默认模型；所有已保存的 API Key、自定义中转 `baseUrl`、用户手动改过的模型名、自定义 AI 专家、术语表与生词本均原样保留。

## 影响与验证

- 新增三层结构单元测试 `tests/unit/provider-models-and-compat.test.ts`（5 项测试覆盖正向直通、未知别名 HTTP 400 双向自愈与缓存复用、逆向旧网关降级、Gemini 3/4/Helium `thinkingLevel` 与 2.5 `thinkingBudget` 兼容、全部 7 项预设目录校验以及 `v1 -> v2` 升级保留用户数据），全套 47 项单元测试全绿。
- 新增真实 Chromium Playwright 端到端测试 `Check 25`（校验设置页 OpenAI `gpt-6-luna` 严格 `max_completion_tokens` 连通测试、未知自定义模型别名遭遇 `400` 后自动协商成功，以及 7 项预设服务模型芯片零 GPT-4 遗留），25 项 E2E 全绿通过。
