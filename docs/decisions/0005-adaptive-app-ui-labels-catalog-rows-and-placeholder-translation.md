# 0005 — Web 应用工作台界面小标签、目录卡片行与输入框占位符自适应翻译

- **日期**：2026-12-26
- **状态**：已采纳（v1.0.4）

## 背景与真实问题

在 `v1.0.3` 中，为了保证新闻外刊与长文博客不被导航栏和短操作按钮干扰，扫描器默认跳过 `<nav>`、`<header>`、`[role="toolbar"]`、`<button>`、`[role="tab"]`、`[role="combobox"]`、`[role="option"]` 以及长度不足 `36` 字符的短 `<div>` / `<span>`，也不扫描 `<input placeholder>`。

这一策略在长文阅读场景下表现良好，但在 Figma Web 等现代 Web 应用工作台中，几乎所有有信息量的界面元素都落在上述被过滤的节点里：

1. 左侧窄栏纵向选项卡（`File`、`Agents`、`Assets`、`Tools`、`Variables`）位于 `<nav role="tablist">` 下的 `<button role="tab">` 内；
2. 顶部与筛选区小徽标和下拉芯片（`Free`、`Create v`、`Source v`、`Category v`）属于短 `<button>` / `<span>`，尾部带有展开箭头 `<svg>`；
3. 插件/工具目录列表（`Chart builder`、`Grainy airbrush`、`Screen Mockup`、`By Figma` 等）位于 `role="listbox"` / `role="option"` 内且单条名称通常不足 20 个字符；
4. 搜索输入框提示文案（`Search all tools`）保存在 `<input placeholder>` 属性中，不在 DOM 文本节点里。

如果简单放宽全局最小字数或放开 `<nav>` / `<button>`，又会破坏既有长文外刊页的零干扰边界。

## 决策内容

1. **长文阅读与 Web 应用工作台分层自适应（`translateUiLabels: 'auto'`）**：
   - 新增独立识别模块 `src/core/ui-label-classifier.ts` 与 `BlockLayoutKind`（`'prose' | 'compact-item' | 'micro-ui'`）。
   - **结构化目录卡片行默认支持**：包含图标/缩略图且具备至少 2 个独立文本槽位、在同级列表中重复出现的多槽位卡片行（如插件/工具条目），即使在关闭界面小标签时也能被精准识别，同时过滤纯数字计数（`1.1k`、`701`、`6.5k`）、快捷键（`⌘K`）、尺寸百分比（`100%`、`12px`）、纯大写格式缩写（`SVG`、`PNG`）及已为目标语种的标签（`草稿`、`推荐`）。
   - **零配置工作台感知**：当页面不含 `<article>`、不含数学公式且不存在长正文段落时，`auto` 模式自动激活界面小标签与搜索框占位符扫描，同时跳过无意义的全文预分析请求并直接路由至产品设计领域提示词；而在有正文章节的外刊/文档页保持长文导航与按钮零侵入，并在右下角状态胶囊提供一键 `[小标签]` 开关按需切换。
2. **紧凑不撑高排版与占位符无损还原**：
   - `micro-ui` 与 `compact-item` 译文采用紧凑行内徽标排版（最小字号严格不低于 `12px`，全样式表零 `rem`），窄栏纵向选项卡自动双行堆叠；带尾部 `<svg>` 下拉箭头的按钮优先在箭头前插入译文，保持原生点击区域与图标完整；双语模式下隐藏译文克隆中的重复图标，仅译文模式下保持 Flex 布局不塌陷。
   - 扫描可见 `<input placeholder>` 与 `<textarea placeholder>`，在 `data-cf-orig-placeholder` 备份原值，双语模式拼接 `原文 · 译文`，仅译文模式展示纯译文，关闭 `[小标签]` 或按 `Alt+A` 时 100% 无损恢复原占位符。
3. **同批重复微标签 Singleflight 去重与单遍线性扫描**：
   - 工具列表中高频重复项（如连续 8 条 `By Figma`）在同一批次内按掩码指纹合并为 1 条模型请求槽位，返回后一并回填至全部匹配节点，同时将短微标签单批打包上限提升至 20 条以减少往返次数。
   - 重构扫描器为单遍统一扫描，结合 `getAttributeNames()` / `className` 快速属性检查、子树文本复用缓存与 `O(K * depth)` 线性叶节点去重，将 10x 规模工作台 DOM（约 2,672 节点 / 468 标签）的扫描耗时从最初的十余秒压降至几十毫秒，呈严格线性扩展。

## 影响与验证

- 新增三层外部结构单测与 10x 线性性能基准 `tests/unit/ui-labels-and-catalog.test.ts`（4 项测试全绿，9.03 倍节点数实测耗时缩放比 `7.78x`～`9.07x`）。
- 新增真实 Chromium Playwright 端到端测试 `Check 24`（`/figma-tools-panel`），全套 24 项 E2E 与 42 项单元测试零回归通过。
- 顺带将 `src/core/selection-and-layout.ts`、`entrypoints/webpage.content/shadow-style.ts` 与 `entrypoints/webpage.content/word-trace-dom.ts` 独立拆出，`entrypoints/webpage.content/index.ts`（`3755 -> 3517` 行）与 `src/core/block-scanner.ts`（`1535 -> 1497` 行）棘轮水位均已单向下调。
