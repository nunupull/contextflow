# ADR-0009: 统一切换还原指令解析与翻译中途流式请求即时中止

- **状态**：已实施（`v1.0.8`）
- **日期**：2026-12-30

## 背景与根因

用户实测在 Financial Times 等长页翻译进行到一半（如 `已精翻 100/212 段 47%`）时，点击弹窗「还原网页原文 (Alt+A)」按钮、按下浏览器快捷键 `Alt+A` 或点击页面悬浮「译」球均无法还原原文。排查确认由三条独立缺陷叠加所致：

1. **`forceAction: 'toggle'` 被空值合并误判为启动**：弹窗点击、浏览器 `chrome.commands` 快捷键与右键菜单经由 `background.ts` 下发 `{ type: 'WEBPAGE_TOGGLE_COMMAND', forceAction: 'toggle' }`；而 `entrypoints/webpage.content/index.ts` 使用了 `const action = rawMsg.forceAction ?? (state.active ? 'restore' : 'start')`。由于 `'toggle'` 非空，`action` 恒为 `'toggle'`，绕过 `if (action === 'restore')` 直接落入 `activateStartCommand()`，后者看到 `state.active === true` 后直接原样返回，导致所有走 `'toggle'` 路径的还原操作全部失效。
2. **首轮翻译中途误触评论区补翻拦截**：`handleUserToggleTrigger` 在首轮整页翻译尚未结束（`phase === 'translating'`）时就调用了原本仅为评论抽屉设计的 `triggerCatchUpForFreshViewportBlocks`，由于首屏未译段落都在 `inFlightElements` 队列中，`notYetQueued.length === 0` 返回 `true`，导致页内 `Alt+A` 与悬浮「译」球也被静默吞掉。
3. **后台在途 SSE 未中止与弹窗轮询竞态**：内容脚本调用 `restoreOriginalDom()` 不会中止 Service Worker 中已发出的 `fetch()` 流式批次；同时弹窗的 650ms 轮询在并发还原时可能将旧 `translating` 状态回写覆盖刚完成的 `idle` 状态；另外向所有子框架广播模糊 `'toggle'` 存在与主框架状态反向错位的风险。

## 决策

1. **纯函数收敛切换判定与子框架保护**：
   - 在 `src/shared/navigation-utils.ts` 新增 `resolveToggleCommandAction(forceAction, isActive)`，显式把 `'toggle'` 与 `undefined` 统一映射为 `isActive ? 'restore' : 'start'`。
   - 在 `entrypoints/webpage.content/index.ts` 接入该函数，并在 `isSubframe` 下忽略模糊 `'toggle'`（子框架仅响应后台明确下发的 `'start'` / `'restore'`）。
2. **首轮完成标志隔离评论补翻与强制还原**：
   - 在内容脚本新增 `initialPassCompleted` 状态标志，仅在整页首轮翻译进入 `ready` 后置 `true`，重新启动或还原时归 `false`。
   - `handleUserToggleTrigger` 仅当 `source === 'float-ball' && initialPassCompleted` 时尝试视口新评论补翻；快捷键 `Alt+A` 与首轮翻译中途点击悬浮球一律立即还原原文。
3. **后台按标签页中止在途 SSE 与弹窗显式还原守卫**：
   - 在 `src/providers/tab-bridge.ts` 维护 `tabBatchAbortControllers`（`getOrCreateTabBatchSignal` / `abortTabTranslationBatches`），在 `handleToggleTabTranslate` 执行还原、`TAB_STATE_REPORT` 报告非激活及标签页关闭时立即中止后台全部在途批次流，且不将用户主动取消记入接口错误统计。
   - 弹窗点击按钮时根据 `isTranslateActive` 显式发送 `forceAction: 'restore' | 'start'`，还原时不再受 API Key 校验阻塞，并用 `toggleSeqRef` 拦截过期的 650ms 轮询回写。

## 守护测试

- 单元测试：`tests/unit/restore-and-midstream-abort.test.ts`（覆盖 `resolveToggleCommandAction`、`forceAction: 'toggle'` 还原、中途 `Alt+A` / 悬浮球还原、后台 `AbortSignal` 实时中止、滞后流式增量丢弃与无密钥还原）。
- 端到端测试：`tests/e2e/verify.mjs` 的 `Check 23`（FT 评论抽屉完成后补翻不倒退）与新增 `Check 27`（慢流式翻译中途点击弹窗「还原网页原文」与页内悬浮「译」球，跨 900ms 残余 SSE 与 650ms 轮询零幽灵回写）。
