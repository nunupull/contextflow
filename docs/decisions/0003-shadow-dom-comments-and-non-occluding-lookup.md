# 0003. 外刊卡片短标题、开放 Shadow DOM 评论区穿透、跨段纯净划词与侧栏低遮挡词典卡

- **日期**：2026-12-21
- **状态**：已采纳

## 背景

在 Financial Times（`ft.com`）等现代多栏外刊的日常实测中暴露了四个高频阅读痛点：

1. **多栏新闻卡片短标题漏翻**：FT 的 Origami（`o-teaser`）组件将标题包裹在 `<div class="o-teaser__heading"><a href="...">...</a></div>` 或评论精选栏独立的块级 `<a href="...">` 中，外层使用 `<article class="o-teaser">` 且常见 `-webkit-line-clamp: 2`。原先 `div` 最小字数阈值为 36 字符、`CANDIDATE_BLOCK_SELECTOR` 未包含独立块级 `a`，且卡片标题探针排除了 `article` 容器，导致 20～30 字符的新闻标题（如 `The 12 best films of 2026`、`How Iran fought back`）被跳过。
2. **评论区无法翻译**：FT 评论区采用 Coral Talk（`#coral_thread`），在读者滚动至文末时懒调用 `el.attachShadow({ mode: 'open' })` 将评论流挂载到开放 `ShadowRoot` 内（旧版或部分站点则采用 `<iframe>`）。标准 `document.querySelectorAll` 与外层页面 CSS 均无法越过 Shadow DOM 边界，且 `attachShadow` 本身不会触发 `document.body` 的 `MutationObserver`。
3. **大段文字划线翻译失效**：原先划词监听器硬编码了 `1200` 字符上限与 `maxTokens: 800`；且在已开启全文双语的页面上跨段划选时，`Selection.toString()` 会混入已注入的中文译文块（`<font class="cf-web-trans">`），既污染输入又使字符数翻倍。
4. **单击查词卡片遮挡正文**：原先 `356px` 宽的词典卡固定居中悬停在被点击单词正下方 `8px` 处，并默认展开全部英文释义与双语例句，正好盖住正在往下读的句子及其中文译文。

## 决策

1. **精准识别新闻卡片标题与独立块级链接**：在 `src/core/block-scanner.ts` 中加入 `isStandaloneBlockAnchor` 与 `isEditorialHeadlineOrCommentBlock`，允许 `<article>` / `<section>` 有界摘要卡片（`<= 750` 字符）内的栏目导语与标题对、以及含至少 3 个词的故事链接标题进入翻译队列，同时显式排除双词首字母大写作者署名（如 `Tim Bradshaw`）与短操作按钮（`Sign in`、`Subscribe`、`5 min read`）；在 CSS 中对 `[data-cf-translated="1"]` 解除 `-webkit-line-clamp`。
2. **开放 Shadow DOM 穿透与子框架协同**：新增 `collectOpenShadowRoots` 与 `getParentOrShadowHost` 穿透开放 `ShadowRoot`（跳过扩展自身 `[data-cf-host]`），向注入了译文或词义留痕的 `ShadowRoot` 挂载纯 `px`/`em` 的隔离样式表 `style[data-cf-shadow-style="1"]` 并在 `Alt+A` 还原时一并清理；在激活状态下结合滚动/点击节流探针发现懒挂载的 `ShadowRoot` 并动态附加 `MutationObserver`；同时启用 `allFrames: true`（子框架内抑制悬浮球与状态条，仅同步主框架翻译与还原状态，且在主框架处于 `error` 态时不误发还原广播）。
3. **纯净原文跨段提取与动态 Token 预算**：新增 `extractCleanSelectionText` 通过克隆选区 DOM 片段剥离 `[data-cf-injected]`、`.cf-web-trans` 与 `[data-cf-gloss]`，按块级节点还原 `\n\n` 段落分隔；将划词上限提升至 `16,000` 字符，按选区长度动态扩展 `maxTokens` 至最高 `4096`，触发按钮跟随鼠标释放位置并配备可滚动、可拖拽、带复制按钮的宽幅浮层。
4. **桌面侧栏零遮挡停靠与默认紧凑折叠**：新增 `computeNonOccludingDictCardPosition`，当桌面视口正文栏左右页边距足以容纳 `304px` 词典卡时直接停靠在侧边空白栏（对正文与译文水平重叠为 `0px`），窄视口下优先置于点击词上方已读区或整段译文下方；词典卡默认以 `data-expanded="0"` 折叠英文释义与例句（保持 DOM 节点挂载，点击「展开英解与例句」即可原地展开），支持按住标题栏拖拽与滚动超 `84px` 自动收起。

## 影响与守护测试

- 守护单元测试：`tests/unit/ft-comments-selection-dict.test.ts`
- 守护浏览器端到端测试：`tests/e2e/verify.mjs`（Check 16 守护 401 错误胶囊不被子框架广播误清，Check 18 守护完整柯林斯双解与例句数据读取，Check 22 端到端验证 FT 标题、懒加载 Coral `ShadowRoot` 评论区、侧栏停靠零遮挡词典卡与 `>2000` 字符跨段划线精翻）。
