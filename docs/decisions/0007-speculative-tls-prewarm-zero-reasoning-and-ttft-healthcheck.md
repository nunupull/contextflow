# 0007 — 投机式 TLS 连接预热、无思考快通道与流式首包连接探测

- **日期**：2026-12-28
- **状态**：已采纳（v1.0.6）

## 背景与真实问题

用户在本地到代理节点延迟约 `200 ms` 的网络环境下，点击设置页 OpenAI（默认 `gpt-6-luna`）的「测试连接」，耗时长达 `2,000+ ms`。

拆解完整请求耗时后，发现超过 `1,800 ms` 属于客户端与参数层面的非物理开销：

1. **冷连接代理隧道与 TLS 1.3 握手（约 `800–950 ms`）**：点击「测试连接」前，后台 Service Worker 与 `api.openai.com` 之间尚未建立长连接，单次冷启动需要经历 DNS/代理隧道建立、TCP 三次握手与 TLS 1.3 握手（约 `3.5 × RTT`）。
2. **默认 `gpt-6-luna` / `gpt-5.4-mini` 被强制开启推理思考（约 `900–1,300 ms`）**：`v1.0.5` 对所有 `gpt-5*` / `gpt-6*` 模型统一发送 `reasoning_effort: 'low'`，使原本支持 `'none'` 的 `gpt-6-luna` 与 `gpt-5.4-mini` 在每次连通测试、网页段落翻译与点词释义时都额外生成隐藏推理链。
3. **非流式尾包等待（约 `150–300 ms`）**：`healthCheck()` 以非流式模式等待模型输出完毕、结束符与用量统计落盘，而不是在首个合法生成分片到达（TTFT）时立即确认。
4. **MV3 Service Worker 休眠丢弃能力缓存**：此前学到的自定义网关参数兼容记录仅存于内存 `Map`，后台 30 秒休眠重启后会重新触发一次 `400` 协商往返。

## 决策内容

1. **按模型分层选择 `reasoning_effort` 并支持三阶自愈与持久化**：
   - 在 `src/providers/openai-compat.ts` 中新增 `resolveDefaultOpenAiReasoningEffort()`：对支持零思考直出的 `gpt-6-luna*` 与 `gpt-5.1+ / 5.2+ / 5.4+`（排除 `pro` / `codex` / `thinking`）默认发送 `reasoning_effort: 'none'`；对强制推理模型（`gpt-6.1-terra`、`gpt-6.2-sol`、`gpt-6.3-astra`、`o1–o9`、`gpt-5` 初代及 `pro` / `codex`）保持 `'low'`。
   - 遇到任意中转站或模型别名以 HTTP `400` 拒绝 `reasoning_effort: 'none'` 时，自动在同一次调用内按 `'none' -> 'low' -> 省略` 三阶协商收敛，并将脱敏后的兼容标记（剔除查询参数与 API Key）持久化至 `chrome.storage.local`（`cf_learned_llm_caps_v1`），彻底消除 MV3 后台休眠后的重复 `400` 往返。
2. **零 Token 投机式 TLS 连接预热（`src/providers/connection-prewarm.ts`）**：
   - 新增后台消息 `PREWARM_LLM`：在用户进入设置页服务配置、切换已配密钥的服务商、悬停/聚焦「测试连接」、打开弹窗或悬停页内「译」悬浮球时，于后台静默发起受 `25s` 冷却与 Singleflight 合并保护的轻量认证 `GET`（OpenAI 兼容 `/models`、Gemini `/models?pageSize=1`、Anthropic `/models?limit=1`）并完整排空响应体，让 Chromium 将 HTTP/2 TLS 会话提前池化在 `HttpStreamPool` 中，零 Token 计费、未配置密钥时不发请求。
3. **流式首包（TTFT）连接探测且保持状态诚实（`src/providers/sse-probe.ts`）**：
   - 拒绝用只测 `/models` 伪造“连接成功”（避免余额不足 `429` 或模型名错误 `404` 被掩盖），改为在真实生成接口上以 `stream: true` 发起探测（OpenAI / Gemini 使用满足 `>= 16` 最小约束的 `maxTokens: 16`，Anthropic 使用 `max_tokens: 4`）；收到首个合法 SSE 生成事件且确认不含内嵌 `{"error": ...}` 后立即 `reader.cancel()` 结束等待。若代理忽略流式返回普通 JSON 或返回 `400` 拒绝 `stream`，自动无缝回退至 JSON 模式并记录能力缓存。
4. **先拆薄历史大文件再落逻辑**：
   - 将点词查词编排抽离至 `src/providers/lookup-orchestrator.ts`，将弹窗与设置页导航辅助抽离至 `src/shared/navigation-utils.ts`，使 `entrypoints/background.ts`（`1273 -> 1000` 行）、`entrypoints/options/App.tsx`（`2688 -> 2669` 行）与 `entrypoints/popup/App.tsx`（`1053 -> 979` 行）棘轮水位均单向下调。

## 影响与验证

- 新增三层回归与故障注入测试 `tests/unit/llm-latency-and-prewarm.test.ts`（6 项测试全绿，含跨分片 SSE 解析、HTTP 200 内嵌错误拦截、`'none' -> 'low'` 协商及 MV3 存储重启复用、10 并发悬停 Singleflight 合并），全套 53 项单元测试全绿。
- 200ms 代理链路比例基准对比（`scripts/bench-harness.mjs`）显示 P50 耗时降至原来的约 `1/6`（`6.03x` 提速，P99 `5.90x`），贴近单次 RTT 加单步推理的物理下限。
- 真实 Chromium 端到端测试 `Check 25` 补充校验悬停预热 `GET /models`、`gpt-6-luna` 走 `reasoning_effort: 'none'` 与 SSE 首包提前退出（`< 320 ms` 早于 `350 ms` 尾包）及 `gpt-6.3-astra` 走 `'low'` 一次直通，全套 25 项 E2E 全绿通过。
