# 0004 — 评论抽屉事件/焦点隔离、React Shadow DOM 防崩溃与服务商官方矢量徽标

- **日期**：2026-12-22
- **状态**：已采纳（v1.0.3）

## 背景与真实问题

在 `v1.0.2` 的实际外刊阅读中暴露出两项问题：

1. **展开 FT 等站点评论区并点击翻译时评论原文自动收起消失，或评论流仍未翻译**：
   - 宿主抽屉外部点击与失焦关闭：部分新闻站点的评论区挂载在滑出式抽屉或对话框中，监听 `document` 上的 `pointerdown` / `mousedown` 以及抽屉容器的 `focusout`。当用户点击挂载在 `document.body` 下的 ContextFlow 悬浮「译」按钮或划词「✦ 精翻」按钮时，未阻断的指针事件与焦点转移会使宿主误判为点击抽屉外部而立即收起评论区。
   - React Virtual DOM 子节点重挂载崩溃：`wrapOrphanInlineProseRuns` 此前会进入开放 `ShadowRoot`（如 Coral Talk `#coral-shadow-container.shadowRoot`）包裹混合行内节点，破坏了 Coral React 组件顶栏的直接父子引用，一旦触发状态重渲染即引发 `removeChild` 异常并卸载整棵评论树。
   - 锚点跳转与预加载态时序：点击 `href="#comments"` 会改变标签页 URL 片段导致后台缓存状态精确字符串比对失效；Coral 评论流在样式加载完成前处于 `1px × 1px` 裁剪隐藏态，且存在同源 `about:blank` 门户 `<iframe>` 渲染路径。
2. **弹窗服务商图标绘制粗糙**：`ProviderBadgeIcon` 中手工拼凑的几何图标比例失真，尤其是默认展示的 DeepSeek 鲸鱼徽标辨识度与精致度不足。

## 决策内容

1. **悬浮宿主全事件与焦点隔离**：在 `uiHost` 上统一阻断 `pointerdown`、`mousedown`、`pointerup`、`mouseup`、`click`、`dblclick`、`touchstart`、`touchend` 与 `focusin` 冒泡，并在悬浮球、状态胶囊与划词触发按钮的 `mousedown` 上执行 `preventDefault()`，确保点击翻译控件绝不改变宿主评论抽屉的当前焦点。同时，当页面已开启精翻且当前视口内存在新展开的未翻译段落时，点击悬浮「译」按钮优先补翻新内容而非整页清空还原。
2. **React Shadow DOM 零重挂载与多形态评论穿透**：将 `wrapOrphanInlineProseRuns` 严格限制在真正包含数学公式或表单输入框的普通文档混排题干容器内，绝不改写第三方 `ShadowRoot` 或 Coral 评论流节点结构；支持同源 `about:blank` 门户 `<iframe>` 穿透与样式注入、跳过 Coral `1px × 1px` 样式未就绪容器并通过 `ResizeObserver` 与点击后多阶段跟进扫描自动补翻；后台标签页状态匹配忽略 `#hash` 锚点差异并固定向 `frameId: 0` 查询主框架状态。
3. **采用官方标准矢量品牌徽标**：将弹窗与设置页中的 DeepSeek、OpenAI、Google Gemini、Anthropic Claude、SiliconFlow、Groq 与 Ollama 服务徽标统一替换为开源标准品牌矢量路径，消除粗糙手绘痕迹。

## 影响与验证

- 新增单元测试 `tests/unit/ft-comments-selection-dict.test.ts`（第 5、6 项）与真实 Chromium Playwright E2E `Check 23`，完整覆盖外部点击敏感型评论抽屉、Coral 预隐藏态恢复、`about:blank` 门户子框架及官方矢量图标校验。
