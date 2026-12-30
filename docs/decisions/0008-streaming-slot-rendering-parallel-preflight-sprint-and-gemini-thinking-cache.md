# ADR-0008: 流式逐槽位上屏、首屏并行冲刺与 Gemini 思考配置持久化缓存

- **状态**：已实施（`v1.0.7`）
- **日期**：2026-12-30

## 背景与根因

在 `v1.0.6` 将连接探测（`healthCheck`）压至单次 RTT 附近后，实际接入 Google Gemini 与 OpenAI API 执行整页翻译时，用户仍会感受到 7–18 秒的白屏等待，根因集中在五条主路径瓶颈：

1. **串行全文预分析阻塞**：`startWebpageTranslation` 必须完整 `await WEBPAGE_PREFLIGHT`（约 2.5–6 秒）后才发出第一批正文段落请求。
2. **整批非流式等待**：`translateParagraphBatch` 全程使用 `stream: false` 且首批一次性打包 8 个长段落（约 1,500 输出 Token），导致第 1 段必须等第 8 段全部生成完毕后才能上屏。
3. **Gemini 思考配置 400 回落与无缓存**：当某个 Gemini 快照拒绝 `thinkingLevel: 'minimal'` 或 `thinkingBudget: 0` 返回 `HTTP 400` 时，旧适配器直接删除 `thinkingConfig` 并重试，导致模型回落到默认的 `HIGH` 思考档位（每批 10–25 秒），且无持久化缓存导致每次请求重复浪费 400 往返。同时 `preflight.ts`（`maxTokens: 650`）与 `dictionary.ts`（`maxTokens: 520`）对含思考链的模型存在 JSON 截断风险。
4. **重推理模型缺少速度提示**：设置页的模型芯片（如 `gpt-6.3-astra`、`gemini-4-carbon`）未区分实时翻译速度，容易误选高思考延迟模型。
5. **预热载荷与配置广播开销**：`connection-prewarm.ts` 对 OpenAI 发起全量 `GET /v1/models` 列表请求，且 `UPDATE_SETTINGS` 同步等待遍历全部标签页广播完成。

## 决策

1. **单遍 O(N) 增量 JSON 槽位解析与三家适配器真 SSE `chatStream`**：
   - 新增 `src/core/json-stream-slots.ts`（`extractCompletedJsonSlots`），在流式接收中严格等待每个 `"key":"value"` 字符串的闭合未转义双引号后再发射，兼容转义字符、Unicode、`<think>...</think>` 剥离与平铺/嵌套 `translations` 格式。
   - 为 OpenAI 兼容、Google Gemini（`:streamGenerateContent?alt=sse`）与 Anthropic Claude 补齐 `chatStream()`，并在后台 `WEBPAGE_TRANSLATE_BATCH` 中通过 `WEBPAGE_BATCH_STREAM_DELTA` 将已闭合段落实时推送到内容脚本原位注入 DOM（以 `data-cf-translated` 与 `dataset.cfLastTrans` 避免重复计数和重复构建）。
2. **40ms 缓存窗口 + 首屏并行冲刺 + 冲突收敛与缓存回填**：
   - 后台对 `WEBPAGE_PREFLIGHT` 启用 `preflightInFlight` 并发去重（Singleflight），并在弹窗打开或悬浮球悬停停顿 160ms 时对非工作台长文静默预跑一次预分析。
   - 启动翻译时将 `WEBPAGE_PREFLIGHT` 与 40ms 本地缓存窗口竞速：本地命中缓存时 0 额外请求直通（保持刷新页 0 LLM 调用）；未命中时并行发出顶部 3 段的首屏流式冲刺（`skipCacheWrite: true`），待真实 `digest` 返回后由 `src/core/sprint-planner.ts` 精准筛选出受新锁词或专家切换影响的段落原地覆盖，未冲突段落通过 `BACKFILL_SEGMENT_CACHE` 写入 IndexedDB。
   - 正文批次采用 `3 -> 5 -> batchSize` 阶梯扩容，默认并发度提升至 `4`，压缩 `<translate_json>` 与预分析输出上限（摘要 `<= 55` 词、术语上限 `10` 条、`maxTokens: 1200`）。
3. **Gemini 思考配置分级退避与 MV3 持久化缓存**：
   - 在 `src/providers/gemini.ts` 中新增 `cf_learned_gemini_caps_v1`（按净化后的 `origin+pathname::model` 存储，零 API Key 与查询参数），`gemini-2.5-pro` 起步 `thinkingBudget: 128`，遇 HTTP 400 时按 `'minimal' -> 'low' -> 省略` 或 `0 -> 128 -> 省略` 分级退避且仅在后续成功响应后落盘，避免坠入默认 `HIGH` 思考。
4. **轻量单模型预热、非阻塞设置广播与重推理模型提示**：
   - `connection-prewarm.ts` 优先请求单模型元数据路径 `/models/{model}`；`UPDATE_SETTINGS` 改为非阻塞广播；设置页保留纯净模型芯片文案的同时，在选中深度推理模型时显示紧凑 `12px` 提示条与一键切换快速模型按钮。

## 权衡与约束

- 首屏并行冲刺仅针对前 3 段，且冲刺结果在拿到最终 `digest` 之前绝不写入 IndexedDB，防止无语境译文污染缓存。
- `OpenAiCompatLlmProvider.chatStream` 不主动附带 `stream_options`，避免不兼容的第三方中转网关额外产生一次 `HTTP 400` 往返；在流式响应未返回 `usage` 字段时按字符数保守估算 Token 用量。
- 严格遵循复杂度棘轮：同步拆出 `TelemetryCacheTab.tsx`、`tab-bridge.ts`、`placeholder-and-restore-dom.ts` 与 `auto-trace-and-selection-dom.ts`，使三个存量大文件净行数全部明显下降并单向下调棘轮水位。
