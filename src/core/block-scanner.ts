// ============================================================
// ContextFlow AI 网页精翻 — 杂志级正文语义块扫描器 (Magazine-Grade Block Scanner)
// 完整支持 Noema / Aeon / Medium / Substack / ArXiv HTML / GitHub / HN / Reddit / X：
// - 支持首字下沉 span、行内富文本 p/blockquote/li/h1-h6/figcaption 及 >= 40 字符的叶子正文 div
// - 严密跳过 <nav>、顶部菜单 <header>、<footer>、<pre>、<code>、<svg>、<video>、<math>、.katex、.notranslate 与表单控件
// ============================================================

import { shortHashSync } from './hash';
import { isCjkDominant } from './text';
import {
  getFastAttrNames,
  getFastClassName,
  hasClassName,
  isAtomicInlineElement,
  isContextFlowOwnElement,
} from './dom-masker';
import {
  collectAccessibleSubroots,
  collectDomScanInventory,
  collectOpenShadowRoots,
  COMMENT_BODY_MARKER_RE,
  COMPACT_METADATA_NOISE_RE,
  computeTargetScriptDensity,
  detectDocumentHasLayout,
  getBoundedProseInfo,
  getParentOrShadowHost,
  hasBoundedChildCount,
  hasBylineClassAncestor,
  isLikelyAuthorOrUserLabel,
  isNonProseNoise,
  parseInlineStyleProp,
  UI_ACTION_NOISE_RE,
  unwrapOrphanInlineProseRuns,
  type BoundedProseInfo,
} from './selection-and-layout';
import {
  classifyUiLabelLeafSpan,
  createCatalogScanMemo,
  detectIsNarrowVerticalRail,
  hasMicroUiControlAncestor,
  hasProseLeafAncestor,
  isCatalogInteractiveRowContainer,
  isCompactUiLabelCandidate,
  isElementVisible,
  isStructuredCatalogItemBlock,
  scanTranslatablePlaceholdersWithHelpers,
  shouldAutoEnableUiLabels,
  type BlockLayoutKind,
  type CatalogScanMemo,
  type TranslatablePlaceholder,
  type UiLabelTranslateMode,
} from './ui-label-classifier';

const ELEMENT_NODE = 1;
const TEXT_NODE = 3;

export const CANDIDATE_BLOCK_SELECTOR = [
  'p',
  'li',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'blockquote',
  'dd',
  'dt',
  'figcaption',
  'td',
  'th',
  'summary',
  'div',
  'span',
  'a',
  'label',
  'button',
  '[data-testid="tweetText"]',
].join(', ');

const HARD_EXCLUDED_ANCESTOR_TAGS = new Set([
  'pre',
  'code',
  'script',
  'style',
  'noscript',
  'svg',
  'math',
  'mjx-container',
  'video',
  'audio',
  'picture',
  'textarea',
  'input',
  'select',
  'template',
  'canvas',
  'iframe',
  'head',
  'contextflow-web-ui',
]);

const CHROME_EXCLUDED_ANCESTOR_TAGS = new Set(['nav', 'footer']);

const EXCLUDED_ARIA_ROLES = new Set([
  'navigation',
  'menubar',
  'toolbar',
  'search',
]);

const INTERACTIVE_ITEM_ROLES = new Set([
  'button',
  'option',
  'radio',
  'menuitem',
  'tab',
  'combobox',
  'switch',
]);

const EXCLUDED_CLASS_NAMES = [
  'notranslate',
  'katex',
  'katex-display',
  'MathJax',
  'MathJax_Display',
  'MathJax_Preview',
  'MathJax_SVG',
  'MathJax_SVG_Display',
  'MathJax_CHTML',
  'mjx-chtml',
  'mjx-container',
  'cf-web-trans',
  'monaco-editor',
  'cm-editor',
  'hljs',
  'prism-code',
  'coral-collapse-toggle',
  'coral-comment-topBar',
  'coral-comment-actionBar',
  'coral-comment-username',
];

const EXCLUDED_CLASS_RE = new RegExp(
  `(?:^|\\s)(?:${EXCLUDED_CLASS_NAMES.join('|')})(?:\\s|$)`,
);

const NESTED_BLOCK_TAGS = new Set([
  'p',
  'div',
  'ul',
  'ol',
  'li',
  'table',
  'thead',
  'tbody',
  'tr',
  'td',
  'th',
  'pre',
  'dl',
  'dd',
  'dt',
  'blockquote',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'section',
  'article',
  'aside',
  'nav',
  'header',
  'footer',
  'figure',
  'figcaption',
  'form',
  'fieldset',
  'details',
  'video',
  'audio',
]);

const MAIN_REGION_TAGS = new Set(['article', 'main']);
const SECONDARY_REGION_TAGS = new Set(['aside']);

export interface ScanBlocksOptions {
  targetLang?: string;
  root?: ParentNode;
  includeUiLabels?: boolean;
  uiLabelMode?: UiLabelTranslateMode;
}

export interface TranslatableBlock {
  id: string;
  element: HTMLElement;
  tagName: string;
  region: 'main' | 'secondary';
  plainText: string;
  hash: string;
  layoutKind?: BlockLayoutKind;
  isRailTab?: boolean;
}

/**
 * 智能识别站点顶部导航栏 `<header>` vs 文章标题区 `<article><header>`：
 * - 若 `<header>` 带有 `role="banner"`，或包含 `<nav>`，或位于 `<article>/<main>` 外部且包含多个导航链接/按钮，则视为导航菜单跳过；
 * - 若 `<header>` 位于 `<article>` 内部（承载文章大标题 `<h1>` 与导语 `<p>`），则予以保留翻译！
 */
function isNavigationHeaderElement(headerEl: Element): boolean {
  const role = headerEl.getAttribute?.('role')?.trim().toLowerCase();
  if (role === 'banner') return true;
  if (headerEl.querySelector?.('nav, [role="navigation"], [role="menubar"]')) {
    return true;
  }
  if (headerEl.closest?.('article, dialog, [role="dialog"], [aria-modal="true"]')) {
    return false;
  }
  const navControls = headerEl.querySelectorAll?.('a, button');
  const controlCount = navControls ? navControls.length : 0;
  const insideMain = Boolean(headerEl.closest?.('main, [role="main"]'));
  if (!insideMain) {
    return controlCount >= 3;
  }
  return controlCount >= 4;
}

const BLOCK_LIKE_DISPLAY_VALUES = new Set([
  'block',
  'flex',
  'grid',
  'list-item',
  'table',
  'table-cell',
  '-webkit-box',
]);

const BLOCK_DISPLAY_CLASS_RE =
  /(?:^|\s)(?:block|flex|grid|line-clamp-\d+)(?:\s|$)/;

function isBlockRenderedSpan(
  spanEl: Element,
  doc: Document,
  hasStylesheets = true,
  precomputedText?: string,
  catalogMemo?: CatalogScanMemo,
): boolean {
  // 语义段落/标题（<p>, <h1>..<h6>, <figcaption>）内部的 <span>（如 float:left 首字下沉 <span class="dropcap">W</span> 或行内徽标）永远属于所属段落本身，不能拆成独立块
  if (hasProseLeafAncestor(spanEl, catalogMemo)) {
    return false;
  }
  const textSample = precomputedText ?? (spanEl.textContent ?? '').trim();
  if (textSample.length <= 2) {
    return false;
  }

  if (typeof spanEl.hasAttributes !== 'function' || spanEl.hasAttributes()) {
    const styleAttr = spanEl.getAttribute?.('style') ?? '';
    if (styleAttr) {
      const lowStyle = styleAttr.toLowerCase();
      if (lowStyle.includes('float')) {
        const inlineFloat = parseInlineStyleProp(lowStyle, 'float');
        if (inlineFloat === 'left' || inlineFloat === 'right') {
          return false;
        }
      }
      if (lowStyle.includes('display')) {
        const inlineDisplay = parseInlineStyleProp(lowStyle, 'display');
        if (inlineDisplay && BLOCK_LIKE_DISPLAY_VALUES.has(inlineDisplay)) {
          return true;
        }
      }
    }

    const cls = spanEl.getAttribute?.('class') ?? '';
    if (cls && BLOCK_DISPLAY_CLASS_RE.test(cls)) {
      return true;
    }
  }

  const view = hasStylesheets ? doc.defaultView : null;
  if (view && typeof view.getComputedStyle === 'function') {
    try {
      const cs = view.getComputedStyle(spanEl);
      if (cs?.float === 'left' || cs?.float === 'right') {
        return false;
      }
      if (cs?.display && BLOCK_LIKE_DISPLAY_VALUES.has(cs.display)) {
        return true;
      }
    } catch {
      // ignore detached element query
    }
  }

  // 在无样式表的无头 DOM 环境中，若 <span> 是富文本选择卡片（<button> / <label> / [role=radio|option]）的直接子块，允许作为独立行块参与识别
  const parent = spanEl.parentElement;
  if (parent) {
    const pTag = parent.tagName?.toLowerCase() ?? '';
    const pRole =
      typeof parent.hasAttributes !== 'function' || parent.hasAttributes()
        ? (parent.getAttribute?.('role')?.trim().toLowerCase() ?? '')
        : '';
    if (
      pTag === 'button' ||
      pTag === 'label' ||
      pRole === 'radio' ||
      pRole === 'option' ||
      pRole === 'button'
    ) {
      let validChildren = 0;
      for (let ch = parent.firstElementChild; ch; ch = ch.nextElementSibling) {
        const ct = ch.tagName?.toLowerCase() ?? '';
        if (!HARD_EXCLUDED_ANCESTOR_TAGS.has(ct) && !CHROME_EXCLUDED_ANCESTOR_TAGS.has(ct)) {
          validChildren += 1;
          if (validChildren >= 2) return true;
        }
      }
    }
  }

  return false;
}

/**
 * 区分紧凑动作按钮（如 Continue / Back / Save / 菜单项）与富内容交互选择卡片（如 SaaS 引导页带图标、标题与多行介绍的可点击卡片）：
 * - 紧凑动作控件：总可读文本较短且不含段落语义子块，跳过不翻译，避免撑破固定高度按钮；
 * - 富内容交互卡片：包含完整介绍句（>= 36 字符，或 CJK >= 18 字）或内含 <p>/<h1-h6> 描述，允许对其内部文本块正常生成译文。
 */
const SEMANTIC_PROSE_CHILD_TAGS = new Set([
  'p',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'blockquote',
  'li',
]);

function hasSemanticProseDescendant(el: Element, depth = 0): boolean {
  if (depth > 4 || el.firstElementChild === null) return false;
  for (let ch: Element | null = el.firstElementChild; ch; ch = ch.nextElementSibling) {
    if (SEMANTIC_PROSE_CHILD_TAGS.has(ch.tagName?.toLowerCase() ?? '')) return true;
    if (depth < 4 && ch.firstElementChild && hasSemanticProseDescendant(ch, depth + 1)) return true;
  }
  return false;
}

function isRichInteractiveCard(
  el: Element,
  richInteractiveMemo: WeakMap<Element, boolean>,
  anyCfOwnInDoc = true,
  atomicMemo?: WeakMap<Element, boolean>,
): boolean {
  const cached = richInteractiveMemo.get(el);
  if (cached !== undefined) return cached;

  const prose = extractTranslatableProseText(el, anyCfOwnInDoc, atomicMemo);
  const minLen = isCjkDominant(prose) ? 18 : 36;
  let isRich = prose.length >= minLen;

  if (!isRich && prose.length >= 22 && hasSemanticProseDescendant(el)) {
    isRich = true;
  }

  richInteractiveMemo.set(el, isRich);
  return isRich;
}

function isHardNodeSelfExcluded(
  curr: Element,
  isTarget: boolean,
  anyCfOwnInDoc = true,
): boolean {
  const tag = curr.tagName?.toLowerCase() ?? '';
  if (HARD_EXCLUDED_ANCESTOR_TAGS.has(tag)) {
    if (tag === 'iframe' && !isTarget) return false;
    return true;
  }
  if (tag === 'option') {
    let p = curr.parentElement;
    while (p) {
      const pt = p.tagName?.toLowerCase() ?? '';
      if (pt === 'select' || pt === 'datalist') return true;
      p = p.parentElement;
    }
  }
  const names = getFastAttrNames(curr);
  if (names.length === 0) return false;
  if (anyCfOwnInDoc && isContextFlowOwnElement(curr)) return true;

  for (let i = 0; i < names.length; i++) {
    const n = names[i];
    if (n === 'class') {
      const cls = getFastClassName(curr);
      if (cls && EXCLUDED_CLASS_RE.test(cls)) return true;
    } else if (n === 'data-no-translate') {
      return true;
    } else if (n === 'translate') {
      if (curr.getAttribute?.('translate')?.trim().toLowerCase() === 'no') return true;
    } else if (n === 'contenteditable') {
      const ce = curr.getAttribute?.('contenteditable')?.trim().toLowerCase();
      if (ce === 'true' || ce === '') return true;
    } else if (n === 'aria-label') {
      const ariaLabel = curr.getAttribute?.('aria-label');
      if (ariaLabel) {
        const lowAria = ariaLabel.toLowerCase();
        if (
          lowAria.includes('hide comment') ||
          lowAria.includes('expand comment') ||
          lowAria.includes('collapse comment')
        ) {
          return true;
        }
      }
    }
  }
  return false;
}

function isChromeNodeSelfExcluded(
  curr: Element,
  richInteractiveMemo: WeakMap<Element, boolean>,
  catalogMemo?: CatalogScanMemo,
  anyCfOwnInDoc = true,
  atomicMemo?: WeakMap<Element, boolean>,
): boolean {
  const tag = curr.tagName?.toLowerCase() ?? '';
  if (CHROME_EXCLUDED_ANCESTOR_TAGS.has(tag)) {
    return true;
  }
  if (tag === 'header' && isNavigationHeaderElement(curr)) {
    return true;
  }
  const hasAttrs = typeof curr.hasAttributes !== 'function' || curr.hasAttributes();
  const role = hasAttrs ? (curr.getAttribute?.('role')?.trim().toLowerCase() ?? '') : '';
  if (role && EXCLUDED_ARIA_ROLES.has(role)) {
    return true;
  }
  if (
    tag === 'button' ||
    tag === 'option' ||
    (role && INTERACTIVE_ITEM_ROLES.has(role))
  ) {
    if (
      !isCatalogInteractiveRowContainer(curr, catalogMemo) &&
      !isRichInteractiveCard(curr, richInteractiveMemo, anyCfOwnInDoc, atomicMemo)
    ) {
      return true;
    }
  }
  return false;
}

function isHardExcludedSelfOrAncestor(
  el: Element,
  hardExcludedMemo?: WeakMap<Element, boolean>,
  anyCfOwnInDoc = true,
): boolean {
  if (el.tagName?.toLowerCase() === 'iframe') return true;
  const cached = hardExcludedMemo?.get(el);
  if (cached !== undefined) return cached;

  const checkChain = (node: Element | null): boolean => {
    if (!node || node.nodeType !== ELEMENT_NODE) return false;
    const hit = hardExcludedMemo?.get(node);
    if (hit !== undefined) return hit;
    if (isHardNodeSelfExcluded(node, false, anyCfOwnInDoc)) {
      hardExcludedMemo?.set(node, true);
      return true;
    }
    const excluded = checkChain(getParentOrShadowHost(node));
    hardExcludedMemo?.set(node, excluded);
    return excluded;
  };

  return checkChain(el);
}

function isChromeExcludedSelfOrAncestor(
  el: Element,
  richInteractiveMemo: WeakMap<Element, boolean>,
  catalogMemo?: CatalogScanMemo,
  chromeExcludedMemo?: WeakMap<Element, boolean>,
  anyCfOwnInDoc = true,
  atomicMemo?: WeakMap<Element, boolean>,
): boolean {
  const checkChain = (node: Element | null): boolean => {
    if (!node || node.nodeType !== ELEMENT_NODE) return false;
    const hit = chromeExcludedMemo?.get(node);
    if (hit !== undefined) return hit;
    if (isChromeNodeSelfExcluded(node, richInteractiveMemo, catalogMemo, anyCfOwnInDoc, atomicMemo)) {
      chromeExcludedMemo?.set(node, true);
      return true;
    }
    const excluded = checkChain(getParentOrShadowHost(node));
    chromeExcludedMemo?.set(node, excluded);
    return excluded;
  };

  return checkChain(el);
}

function isExcludedSelfOrAncestor(
  el: Element,
  richInteractiveMemo: WeakMap<Element, boolean>,
): boolean {
  return (
    isHardExcludedSelfOrAncestor(el) ||
    isChromeExcludedSelfOrAncestor(el, richInteractiveMemo)
  );
}

function detectBlockRegion(
  el: Element,
  regionMemo?: WeakMap<Element, 'main' | 'secondary'>,
): 'main' | 'secondary' {
  const check = (curr: Element | null): 'main' | 'secondary' => {
    if (!curr || curr.nodeType !== ELEMENT_NODE) return 'main';
    const hit = regionMemo?.get(curr);
    if (hit !== undefined) return hit;
    const tag = curr.tagName?.toLowerCase() ?? '';
    let res: 'main' | 'secondary';
    if (SECONDARY_REGION_TAGS.has(tag)) {
      res = 'secondary';
    } else if (
      MAIN_REGION_TAGS.has(tag) ||
      ((typeof curr.hasAttributes !== 'function' || curr.hasAttributes()) &&
        curr.getAttribute?.('role')?.toLowerCase() === 'main')
    ) {
      res = 'main';
    } else {
      res = check(getParentOrShadowHost(curr));
    }
    regionMemo?.set(curr, res);
    return res;
  };
  return check(getParentOrShadowHost(el));
}

function hasDisqualifyingNestedBlocks(
  blockEl: Element,
  doc: Document,
  hasStylesheets = true,
  anyCfOwnInDoc = true,
  atomicMemo?: WeakMap<Element, boolean>,
): boolean {
  if (blockEl.firstElementChild === null) return false;
  const isTweetLeaf =
    (typeof blockEl.hasAttributes !== 'function' || blockEl.hasAttributes()) &&
    blockEl.getAttribute?.('data-testid') === 'tweetText';

  const walk = (parent: Element): boolean => {
    for (let childEl = parent.firstElementChild; childEl; childEl = childEl.nextElementSibling) {
      if ((anyCfOwnInDoc && isContextFlowOwnElement(childEl)) || isAtomicInlineElement(childEl, atomicMemo)) {
        continue;
      }
      const tag = childEl.tagName?.toLowerCase() ?? '';
      if (NESTED_BLOCK_TAGS.has(tag)) {
        if (
          isTweetLeaf &&
          tag === 'div' &&
          !childEl.querySelector?.('p, ul, ol, table, pre, blockquote')
        ) {
          if (walk(childEl)) return true;
          continue;
        }
        return true;
      }
      if (tag === 'span' && isBlockRenderedSpan(childEl, doc, hasStylesheets)) {
        return true;
      }
      if (
        (typeof childEl.hasAttributes !== 'function' || childEl.hasAttributes()) &&
        childEl.getAttribute?.('data-testid') === 'tweetText'
      ) {
        return true;
      }
      if (childEl.firstElementChild && walk(childEl)) {
        return true;
      }
    }
    return false;
  };

  return walk(blockEl);
}

export function extractTranslatableProseText(
  blockEl: Element,
  anyCfOwnInDoc = true,
  atomicMemo?: WeakMap<Element, boolean>,
): string {
  if (blockEl.firstElementChild === null) {
    return (blockEl.textContent ?? '').replace(/\s+/g, ' ').trim();
  }
  const parts: string[] = [];

  const walk = (node: Node): void => {
    for (let child = node.firstChild; child; child = child.nextSibling) {
      if (child.nodeType === TEXT_NODE) {
        const val = child.nodeValue ?? '';
        if (val) parts.push(val);
        continue;
      }
      if (child.nodeType !== ELEMENT_NODE) continue;
      const childEl = child as Element;
      if (anyCfOwnInDoc && isContextFlowOwnElement(childEl)) continue;
      const tag = childEl.tagName?.toLowerCase() ?? '';
      if (tag === 'script' || tag === 'style' || tag === 'noscript' || tag === 'template') {
        continue;
      }
      if (tag === 'br') {
        parts.push(' ');
        continue;
      }
      if (isAtomicInlineElement(childEl, atomicMemo)) {
        continue;
      }
      walk(childEl);
    }
  };

  walk(blockEl);
  return parts.join('').replace(/\s+/g, ' ').trim();
}

const MATH_DESCENDANT_SELECTOR = [
  'math',
  'mjx-container',
  '.katex',
  '.katex-display',
  '.MathJax',
  '.MathJax_Display',
  '.MathJax_SVG',
  '.MathJax_SVG_Display',
  '.MathJax_CHTML',
  '.mjx-chtml',
  'script[type^="math/"]',
].join(', ');

function hasMathFormulaDescendant(el: Element, docMayHaveMath = true): boolean {
  if (!docMayHaveMath || el.firstElementChild === null) return false;
  if (typeof el.querySelector !== 'function') return false;
  return Boolean(el.querySelector(MATH_DESCENDANT_SELECTOR));
}

function hasFormInputDescendant(el: Element, docMayHaveForms = true): boolean {
  if (!docMayHaveForms || el.firstElementChild === null) return false;
  for (let ch: Element | null = el.firstElementChild; ch; ch = ch.nextElementSibling) {
    const t = ch.tagName?.toLowerCase() ?? '';
    if (t === 'input' || t === 'textarea' || t === 'select') return true;
    if (ch.firstElementChild && hasFormInputDescendant(ch, true)) return true;
  }
  return false;
}

/**
 * 识别数学/理科题干短句与完整指令短句（如 Math Academy / Brilliant / LeetCode 中的题干）：
 * 1) 含行内/块级数学公式的句子（如 `Find the velocity of the particle at t = -π/3.` 仅 38 字符，或 `Evaluate ∫... dx.` 仅 10 字符）：
 *    只要不含表单输入框 `<input>`（避免误翻 `v(-π/3) = [输入框] m/s` 答题行），且含至少 2 个双字母以上自然词（或 1 个 `>= 4` 字母的指令动词如 `Evaluate` / `Simplify` / `Solve`），即判定为可译题干；
 * 2) 不含公式但以句末标点（`. ? ! : 。 ？ ！ ：`）结尾、至少包含 2 个自然词且 `>= 10` 字符的完整短句（如 `Give an exact answer.`）。
 */
function isMathStemOrCompleteShortSentence(
  el: Element,
  prose: string,
  docMayHaveMath = true,
  docMayHaveForms = true,
): boolean {
  if (hasFormInputDescendant(el, docMayHaveForms)) return false;
  const trimmed = prose.trim();
  if (!trimmed || COMPACT_METADATA_NOISE_RE.test(trimmed)) return false;

  const words = trimmed.match(/[\p{L}]{2,}/gu) ?? [];

  if (hasMathFormulaDescendant(el, docMayHaveMath)) {
    if (words.length >= 2) {
      return true;
    }
    if (words.length === 1 && (words[0].length >= 4 || /[.?!:。？！：]/.test(trimmed))) {
      return true;
    }
    if (isCjkDominant(trimmed) && trimmed.length >= 2) {
      return true;
    }
  }

  if (/[.?!:。？！：]["'”’)]*$/.test(trimmed)) {
    if (words.length >= 2 && trimmed.length >= 10) {
      return true;
    }
    if (isCjkDominant(trimmed) && trimmed.length >= 5) {
      return true;
    }
  }

  return false;
}

const MIXED_CONTAINER_CANDIDATE_SELECTOR =
  'div, td, li, section, article, aside, blockquote, form';

/**
 * 处理「图文/公式混排容器」（例如同一个 `<div class="questionBody">` 内直接放置了裸文本+公式题干 `Find the velocity...`，
 * 紧接着又嵌套了子块 `<div class="answerRow">v(-π/3) = <input/> m/s</div>`）：
 * 将直接裸露在父容器中的连续行内题干节点包裹为 `<div class="cf-inline-prose-group" data-cf-prose-group="1">`，
 * 使其既能在答题框上方精准插入译文，又能在按 `Alt+A` 还原原文时无损拆封（`parent.normalize()`）。
 */
export function wrapOrphanInlineProseRuns(
  doc: Document,
  root?: ParentNode | null,
): HTMLElement[] {
  const searchRoot = root ?? doc.body ?? doc.documentElement;
  if (!searchRoot || typeof searchRoot.querySelectorAll !== 'function') return [];
  // 严禁在第三方开放 ShadowRoot（如 Coral Talk React 评论流）内部执行子节点重挂载，防止破坏 React Virtual DOM 引用导致 removeChild 崩溃
  if (typeof (searchRoot as ShadowRoot).host !== 'undefined') return [];

  const containers = Array.from(searchRoot.querySelectorAll(MIXED_CONTAINER_CANDIDATE_SELECTOR));
  const richMemo = new WeakMap<Element, boolean>();
  const createdGroups: HTMLElement[] = [];

  const isInlineRunNode = (node: Node): boolean => {
    if (node.nodeType === TEXT_NODE) return true;
    if (node.nodeType !== ELEMENT_NODE) return false;
    const el = node as Element;
    if (isContextFlowOwnElement(el) || el.hasAttribute?.('data-cf-prose-group')) return false;
    const tag = el.tagName?.toLowerCase() ?? '';
    if (tag === 'script') {
      const scriptType = (el.getAttribute?.('type') ?? '').toLowerCase();
      return scriptType.startsWith('math/');
    }
    if (tag === 'style' || tag === 'noscript' || tag === 'template') return false;
    if (tag === 'a' && isStandaloneBlockAnchor(el, doc)) return false;
    if (isAtomicInlineElement(el)) return true;
    if (tag === 'span' && isBlockRenderedSpan(el, doc)) return false;
    return !NESTED_BLOCK_TAGS.has(tag);
  };

  for (const container of containers) {
    if (container.hasAttribute?.('data-cf-prose-group')) continue;
    if (
      container.closest?.(
        '#coral_thread, #coral-shadow-container, [id*="coral"], [class*="coral-"], [class*="o-comments"]',
      )
    ) {
      continue;
    }
    if (isExcludedSelfOrAncestor(container, richMemo)) continue;
    if (!hasDisqualifyingNestedBlocks(container, doc)) continue;
    // 仅在真正包含数学公式或答题输入框的图文/题干混排容器中包裹裸露文本，避免改写普通 React 组件 Flex 顶栏结构
    if (!hasMathFormulaDescendant(container) && !hasFormInputDescendant(container)) continue;

    const children = Array.from(container.childNodes);
    let idx = 0;
    while (idx < children.length) {
      if (!isInlineRunNode(children[idx])) {
        idx += 1;
        continue;
      }
      const runStart = idx;
      while (idx < children.length && isInlineRunNode(children[idx])) {
        idx += 1;
      }
      const runNodes = children.slice(runStart, idx);

      // 快速预检该连续行内片段是否包含有意义的字母，避免对纯空白换行创建节点
      let rawText = '';
      let runHasMath = false;
      let runHasInput = false;
      for (const n of runNodes) {
        if (n.nodeType === TEXT_NODE) {
          rawText += n.nodeValue ?? '';
        } else if (n.nodeType === ELEMENT_NODE) {
          const el = n as Element;
          const tag = el.tagName?.toLowerCase() ?? '';
          if (tag === 'input' || tag === 'textarea' || tag === 'select') {
            runHasInput = true;
          }
          if (
            tag === 'math' ||
            tag === 'mjx-container' ||
            (tag === 'script' && (el.getAttribute?.('type') ?? '').toLowerCase().startsWith('math/')) ||
            hasClassName(el, 'MathJax') ||
            hasClassName(el, 'MathJax_Display') ||
            hasClassName(el, 'MathJax_SVG') ||
            hasClassName(el, 'MathJax_CHTML') ||
            hasClassName(el, 'mjx-chtml') ||
            hasClassName(el, 'katex') ||
            hasClassName(el, 'katex-display') ||
            hasMathFormulaDescendant(el)
          ) {
            runHasMath = true;
          } else if (!isAtomicInlineElement(el)) {
            rawText += el.textContent ?? '';
          }
        }
      }

      if (runHasInput) continue;
      const cleanProse = rawText.replace(/\s+/g, ' ').trim();
      if (!cleanProse || isNonProseNoise(cleanProse)) continue;

      const words = cleanProse.match(/[\p{L}]{2,}/gu) ?? [];
      const minPlainLen = isCjkDominant(cleanProse) ? 16 : 32;
      const qualifies =
        cleanProse.length >= minPlainLen ||
        (runHasMath &&
          (words.length >= 2 ||
            (words.length === 1 && (words[0].length >= 4 || /[.?!:。？！：]/.test(cleanProse))))) ||
        (/[.?!:。？！：]["'”’)]*$/.test(cleanProse) && words.length >= 2 && cleanProse.length >= 10);

      if (!qualifies) continue;

      const wrapper = doc.createElement('div');
      wrapper.className = 'cf-inline-prose-group';
      wrapper.setAttribute('data-cf-prose-group', '1');
      container.insertBefore(wrapper, runNodes[0]);
      for (const n of runNodes) {
        wrapper.appendChild(n);
      }
      createdGroups.push(wrapper);
    }
  }

  return createdGroups;
}

/**
 * 判断 `<a>` 是否为卡片/列表中的独立标题块链接（如 FT `Editor's picks` 中的 `<a class="opinion-heading-link" href="/content/...">...</a>`），
 * 而非嵌在段落句子内部的普通行内超链接（如 `<p>reshape the <a href="...">planetary commons</a>.</p>`）。
 */
function isStandaloneBlockAnchor(
  aEl: Element,
  doc: Document,
  hasStylesheets = true,
): boolean {
  if (hasProseLeafAncestor(aEl)) {
    return false;
  }
  const href = (aEl.getAttribute?.('href') ?? '').trim();
  if (!href || href === '#' || /^javascript:/i.test(href)) {
    return false;
  }

  const parent = aEl.parentElement;
  if (parent) {
    // 若父元素内除该 <a> 外还有其他裸露自然语言文本节点（如 `<div>By <a>Author</a> in London</div>`），则 <a> 仅是句内行内元素
    for (let sib = parent.firstChild; sib; sib = sib.nextSibling) {
      if (sib === aEl) continue;
      if (sib.nodeType === TEXT_NODE && /[\p{L}\p{N}]/u.test(sib.nodeValue ?? '')) {
        return false;
      }
    }
  }

  const styleAttr = aEl.getAttribute?.('style') ?? '';
  if (styleAttr) {
    const inlineDisplay = parseInlineStyleProp(styleAttr, 'display');
    if (inlineDisplay && BLOCK_LIKE_DISPLAY_VALUES.has(inlineDisplay)) {
      return true;
    }
  }

  const cls = aEl.getAttribute?.('class') ?? '';
  if (cls && BLOCK_DISPLAY_CLASS_RE.test(cls)) {
    return true;
  }

  const view = hasStylesheets ? doc.defaultView : null;
  if (view && typeof view.getComputedStyle === 'function') {
    try {
      const cs = view.getComputedStyle(aEl);
      if (cs?.display && BLOCK_LIKE_DISPLAY_VALUES.has(cs.display)) {
        return true;
      }
    } catch {
      // ignore
    }
  }

  // 在无布局样式的容器（或卡片 `<div>/<article>/<li>/<aside>`）中，若该 <a> 是兄弟块级元素（如 `<div class="byline">`）旁边的独立标题链接，也视为独立块
  if (parent) {
    const pTag = parent.tagName?.toLowerCase() ?? '';
    if (
      pTag === 'div' ||
      pTag === 'article' ||
      pTag === 'li' ||
      pTag === 'aside' ||
      pTag === 'section'
    ) {
      let hasBlockSibling = false;
      let childCount = 0;
      for (let ch = parent.firstElementChild; ch; ch = ch.nextElementSibling) {
        childCount += 1;
        if (ch === aEl) continue;
        const cTag = ch.tagName?.toLowerCase() ?? '';
        if (NESTED_BLOCK_TAGS.has(cTag)) {
          hasBlockSibling = true;
          break;
        }
      }
      if (hasBlockSibling || childCount === 1) {
        return true;
      }
    }
  }

  return false;
}

/**
 * 识别外刊新闻列表短标题链接与评论区短评块：
 * 1) 独立新闻标题块（如 FT `Most read` 中 25~29 字符的 `<div class="o-teaser__heading"><a href="/content/...">The 12 best films of 2026</a></div>`
 *    以及 `Editor's picks` 中 `<a href="/content/...">Year in a word: P(doom)</a>`）：
 *    包含有效文章链接、非作者署名/非导航操作按钮、且具备 `>= 3` 个词元（其中至少 2 个双字母以上自然词）及 `>= 14` 字符；
 * 2) 评论区正文短句（如 Coral 评论流 `.coral-comment-body` 中不带句号的简短读者评论）。
 */
function isEditorialHeadlineOrCommentBlock(
  el: Element,
  prose: string,
  docMayHaveForms = true,
  anyLinkInDoc = true,
  anyCommentInDoc = true,
  authorSelfMemo?: WeakMap<Element, boolean>,
): boolean {
  if (hasFormInputDescendant(el, docMayHaveForms)) return false;
  const trimmed = prose.trim();
  if (!trimmed) return false;
  const selfTag = el.tagName?.toLowerCase() ?? '';
  if (!anyCommentInDoc && (!anyLinkInDoc || (selfTag !== 'a' && el.firstElementChild === null))) {
    return false;
  }
  if (COMPACT_METADATA_NOISE_RE.test(trimmed) || UI_ACTION_NOISE_RE.test(trimmed)) {
    return false;
  }
  if (isLikelyAuthorOrUserLabel(el, trimmed, authorSelfMemo)) {
    return false;
  }

  if (anyCommentInDoc) {
    let insideCoralBar = false;
    let insideCommentBody = false;
    let curr: Element | null = el;
    for (let depth = 0; depth < 6 && curr; depth++) {
      const cls = curr.getAttribute?.('class') ?? '';
      if (cls.includes('coral-comment-topBar') || cls.includes('coral-comment-actionBar')) {
        insideCoralBar = true;
        break;
      }
      if (!insideCommentBody && depth < 5) {
        const id = curr.getAttribute?.('id') ?? '';
        const testId = curr.getAttribute?.('data-testid') ?? '';
        if (
          COMMENT_BODY_MARKER_RE.test(cls) ||
          COMMENT_BODY_MARKER_RE.test(id) ||
          COMMENT_BODY_MARKER_RE.test(testId)
        ) {
          insideCommentBody = true;
        }
      }
      curr = getParentOrShadowHost(curr);
    }
    if (insideCommentBody && !insideCoralBar) {
      const alphaWords = trimmed.match(/[\p{L}]{2,}/gu) ?? [];
      if (alphaWords.length >= 2 && trimmed.length >= 8) return true;
      if (isCjkDominant(trimmed) && trimmed.length >= 4) return true;
    }
  }

  if (!anyLinkInDoc) return false;

  // 检查是否为独立文章标题链接块（自身为 <a> 或主干由单个 <a href> 承载，零 querySelectorAll 解析）
  let primaryAnchor: Element | null = selfTag === 'a' ? el : null;
  if (!primaryAnchor && el.firstElementChild !== null) {
    let foundAnchor: Element | null = null;
    let anchorCount = 0;
    const findAnchors = (node: Element): void => {
      for (let ch = node.firstElementChild; ch; ch = ch.nextElementSibling) {
        if (ch.tagName?.toLowerCase() === 'a' && ch.hasAttribute?.('href')) {
          anchorCount += 1;
          if (anchorCount === 1) foundAnchor = ch;
          else return;
        }
        if (ch.firstElementChild) {
          findAnchors(ch);
          if (anchorCount > 1) return;
        }
      }
    };
    findAnchors(el);
    if (anchorCount === 1 && foundAnchor) {
      const aProse = extractTranslatableProseText(foundAnchor);
      if (aProse.length >= trimmed.length * 0.75) {
        primaryAnchor = foundAnchor;
      }
    }
  }

  if (primaryAnchor) {
    const href = (primaryAnchor.getAttribute?.('href') ?? '').trim();
    if (href && href !== '#' && !/^javascript:/i.test(href)) {
      if (isLikelyAuthorOrUserLabel(primaryAnchor, trimmed, authorSelfMemo)) {
        return false;
      }
      const tokens = trimmed.match(/[\p{L}\p{N}]+/gu) ?? [];
      const alphaWords = trimmed.match(/[\p{L}]{2,}/gu) ?? [];
      if (tokens.length >= 3 && alphaWords.length >= 2 && trimmed.length >= 14) {
        return true;
      }
      if (isCjkDominant(trimmed) && trimmed.length >= 6) {
        return true;
      }
    }
  }

  return false;
}

const CARD_NON_CONTAINER_TAGS = new Set([
  'body',
  'html',
  'main',
  'table',
  'tbody',
  'thead',
  'tr',
  'ul',
  'ol',
]);

const CARD_NON_CONTAINER_ROLES = new Set([
  'application',
  'main',
  'listbox',
  'list',
  'grid',
  'tablist',
]);

/**
 * 识别有界卡片/专题模块内的短标题与栏目导语（例如 `<div>Speech-to-text</div>`、FT `<div class="o-teaser__meta">Visual investigation</div>`、`Editor's picks`）：
 * 当它的父容器是包含 `2..8` 个子元素的有界卡片或侧栏模块（总文本 `<= 750` 字符），且容器内存在配套标题或描述文本时，
 * 允许该栏目名/短标题一并翻译，同时严格排除作者署名、`5 min read`、`NEW`、`Sign in` 等元信息与操作按钮。
 */
function isBoundedCardHeadingSibling(
  el: Element,
  prose: string,
  cardBoxMemo?: WeakMap<Element, BoundedProseInfo>,
  authorSelfMemo?: WeakMap<Element, boolean>,
  anyCfOwnInDoc = true,
  atomicMemo?: WeakMap<Element, boolean>,
): boolean {
  const trimmed = prose.trim();
  if (trimmed.length < 4 || trimmed.length > 40) return false;
  if (COMPACT_METADATA_NOISE_RE.test(trimmed) || UI_ACTION_NOISE_RE.test(trimmed)) return false;
  if (!/^[\p{L}]/u.test(trimmed)) return false;
  if (isLikelyAuthorOrUserLabel(el, trimmed, authorSelfMemo)) return false;

  // 过滤无链接、无卡片标题特征的纯双词人名（避免误翻未标注 author class 的两词署名）
  const plainTokens = trimmed.split(/\s+/);
  if (
    plainTokens.length === 2 &&
    /^[A-Z][a-z]+$/.test(plainTokens[0]) &&
    /^[A-Z][a-z]+$/.test(plainTokens[1]) &&
    hasBylineClassAncestor(el)
  ) {
    return false;
  }

  let cardBox: Element | null = getParentOrShadowHost(el);
  for (let depth = 0; depth < 3 && cardBox; depth++) {
    const boxTag = cardBox.tagName?.toLowerCase() ?? '';
    if (CARD_NON_CONTAINER_TAGS.has(boxTag)) {
      return false;
    }
    const boxRole =
      typeof cardBox.hasAttributes !== 'function' || cardBox.hasAttributes()
        ? (cardBox.getAttribute?.('role')?.trim().toLowerCase() ?? '')
        : '';
    if (boxRole && CARD_NON_CONTAINER_ROLES.has(boxRole)) {
      return false;
    }
    if (hasBoundedChildCount(cardBox, 2, 8)) {
      const boxInfo = getBoundedProseInfo(cardBox, cardBoxMemo, 760, anyCfOwnInDoc, atomicMemo);
      const minDescLen = boxInfo.cjk ? 14 : 24;
      if (boxInfo.len >= minDescLen && boxInfo.len <= 750) {
        if (boxInfo.len - trimmed.length >= (boxInfo.cjk ? 8 : 14)) {
          return true;
        }
      }
    }
    cardBox = getParentOrShadowHost(cardBox);
  }

  return false;
}

interface SharedScanContext {
  rawNodes: Element[];
  hasLayoutEngine: boolean;
  hasStylesheets: boolean;
  anyMathInDoc: boolean;
  anyFormInputInDoc: boolean;
  anyArticleInDoc: boolean;
  anyLinkInDoc: boolean;
  anyCommentInDoc: boolean;
  anyCfOwnInDoc: boolean;
  richInteractiveMemo: WeakMap<Element, boolean>;
  ancestorVisMemo: WeakMap<Element, boolean>;
  cardBoxMemo: WeakMap<Element, BoundedProseInfo>;
  authorSelfMemo: WeakMap<Element, boolean>;
  atomicMemo: WeakMap<Element, boolean>;
  regionMemo: WeakMap<Element, 'main' | 'secondary'>;
  catalogMemo: CatalogScanMemo;
}

function createSharedScanContext(doc: Document, searchRoot: ParentNode): SharedScanContext {
  const inv = collectDomScanInventory(doc, searchRoot);
  return {
    rawNodes: inv.rawNodes,
    hasLayoutEngine: detectDocumentHasLayout(doc, inv.rawNodes),
    hasStylesheets: inv.hasStylesheets,
    anyMathInDoc: inv.anyMathInDoc,
    anyFormInputInDoc: inv.anyFormInputInDoc,
    anyArticleInDoc: inv.anyArticleInDoc,
    anyLinkInDoc: inv.anyLinkInDoc,
    anyCommentInDoc: inv.anyCommentInDoc,
    anyCfOwnInDoc: inv.anyCfOwnInDoc,
    richInteractiveMemo: new WeakMap<Element, boolean>(),
    ancestorVisMemo: new WeakMap<Element, boolean>(),
    cardBoxMemo: new WeakMap<Element, BoundedProseInfo>(),
    authorSelfMemo: new WeakMap<Element, boolean>(),
    atomicMemo: new WeakMap<Element, boolean>(),
    regionMemo: new WeakMap<Element, 'main' | 'secondary'>(),
    catalogMemo: createCatalogScanMemo(inv.anyCfOwnInDoc),
  };
}

type UnifiedScanMode = 'base' | 'ui' | 'auto';

interface RawUnifiedCandidate {
  element: HTMLElement;
  tagName: string;
  region: 'main' | 'secondary';
  plainText: string;
  hash: string;
  inBase: boolean;
  inUi: boolean;
  baseLayoutKind: BlockLayoutKind;
  uiLayoutKind: BlockLayoutKind;
}

function scanBlocksUnified(
  doc: Document,
  ctx: SharedScanContext,
  targetLang: string,
  mode: UnifiedScanMode,
  searchRoot: ParentNode,
): TranslatableBlock[] {
  const {
    rawNodes,
    hasLayoutEngine,
    hasStylesheets,
    anyMathInDoc,
    anyFormInputInDoc,
    anyLinkInDoc,
    anyCommentInDoc,
    anyCfOwnInDoc,
    richInteractiveMemo,
    ancestorVisMemo,
    cardBoxMemo,
    authorSelfMemo,
    atomicMemo,
    regionMemo,
    catalogMemo,
  } = ctx;
  if (rawNodes.length === 0) return [];

  const catalogGuards = {
    isUiActionNoise: (trimmed: string) => UI_ACTION_NOISE_RE.test(trimmed),
    isCompactMetadataNoise: (trimmed: string) => COMPACT_METADATA_NOISE_RE.test(trimmed),
    isLikelyAuthorOrUser: (el: Element, trimmed: string) =>
      isLikelyAuthorOrUserLabel(el, trimmed, authorSelfMemo),
  };

  const candidates: RawUnifiedCandidate[] = [];
  const hardExcludedMemo = new WeakMap<Element, boolean>();
  const chromeExcludedMemo = new WeakMap<Element, boolean>();
  const seenElements = new Set<Element>();

  for (let i = 0; i < rawNodes.length; i++) {
    const node = rawNodes[i];
    if (!node || node.nodeType !== ELEMENT_NODE || seenElements.has(node)) continue;
    seenElements.add(node);

    const el = node as HTMLElement;
    const tagName = el.tagName?.toLowerCase() ?? 'p';
    const isChildless = el.firstElementChild === null;
    let cachedLeafText: string | undefined;
    const getLeafText = (): string =>
      (cachedLeafText ??= (el.textContent ?? '').replace(/\s+/g, ' ').trim());

    let inBase = mode !== 'ui';
    let inUi = mode !== 'base';

    if (tagName === 'span') {
      const preText = isChildless ? getLeafText() : undefined;
      if (!isBlockRenderedSpan(el, doc, hasStylesheets, preText, catalogMemo)) {
        const spanClass = classifyUiLabelLeafSpan(el, catalogMemo, preText);
        if (spanClass === 0) continue;
        if (spanClass === 1) {
          if (mode === 'base') continue;
          inBase = false;
        }
      }
    } else if (tagName === 'a') {
      if (!isStandaloneBlockAnchor(el, doc, hasStylesheets)) {
        inBase = false;
        if (inUi && hasProseLeafAncestor(el, catalogMemo)) {
          inUi = false;
        }
      }
    }
    if (!inBase && !inUi) continue;

    if (!isChildless && hasDisqualifyingNestedBlocks(el, doc, hasStylesheets, anyCfOwnInDoc, atomicMemo)) continue;
    if (isHardExcludedSelfOrAncestor(el, hardExcludedMemo, anyCfOwnInDoc)) continue;
    if (
      inBase &&
      isChromeExcludedSelfOrAncestor(
        el,
        richInteractiveMemo,
        catalogMemo,
        chromeExcludedMemo,
        anyCfOwnInDoc,
        atomicMemo,
      )
    ) {
      inBase = false;
    }
    if (!inBase && !inUi) continue;

    if (!isElementVisible(el, doc, hasLayoutEngine, ancestorVisMemo, hasStylesheets)) continue;

    const prose = isChildless ? getLeafText() : extractTranslatableProseText(el, anyCfOwnInDoc, atomicMemo);
    if (isNonProseNoise(prose)) continue;

    const requiresMinProseGate =
      (tagName === 'div' && el.getAttribute?.('data-testid') !== 'tweetText') ||
      tagName === 'span' ||
      tagName === 'a' ||
      tagName === 'label' ||
      tagName === 'button';

    let baseLayoutKind: BlockLayoutKind = 'prose';
    let uiLayoutKind: BlockLayoutKind = 'prose';
    if (requiresMinProseGate) {
      const trimmed = prose.trim();
      const minDivProseLen = isCjkDominant(prose) ? 18 : 36;
      const isLongEnough = prose.length >= minDivProseLen;
      const isActionNoise = UI_ACTION_NOISE_RE.test(trimmed);
      const isMetaNoise = !isActionNoise && COMPACT_METADATA_NOISE_RE.test(trimmed);
      const isStandardShortProse =
        !isLongEnough &&
        !isActionNoise &&
        !isMetaNoise &&
        (isEditorialHeadlineOrCommentBlock(
          el,
          prose,
          anyFormInputInDoc,
          anyLinkInDoc,
          anyCommentInDoc,
          authorSelfMemo,
        ) ||
          isBoundedCardHeadingSibling(
            el,
            prose,
            cardBoxMemo,
            authorSelfMemo,
            anyCfOwnInDoc,
            atomicMemo,
          ) ||
          isMathStemOrCompleteShortSentence(el, prose, anyMathInDoc, anyFormInputInDoc));
      const isCatalogItem =
        !isLongEnough &&
        !isStandardShortProse &&
        !isActionNoise &&
        !isMetaNoise &&
        isStructuredCatalogItemBlock(
          el,
          prose,
          {
            isUiActionNoise: () => isActionNoise,
            isCompactMetadataNoise: () => isMetaNoise,
            isLikelyAuthorOrUser: catalogGuards.isLikelyAuthorOrUser,
          },
          catalogMemo,
        );

      if (isLongEnough) {
        if (
          inBase &&
          (isActionNoise || isLikelyAuthorOrUserLabel(el, trimmed, authorSelfMemo))
        ) {
          inBase = false;
        }
      } else if (isCatalogItem) {
        baseLayoutKind = 'compact-item';
        uiLayoutKind = 'compact-item';
      } else if (!isStandardShortProse) {
        inBase = false;
        if (inUi && isCompactUiLabelCandidate(prose)) {
          uiLayoutKind = 'micro-ui';
        } else {
          inUi = false;
        }
      }
    }
    if (!inBase && !inUi) continue;

    if (
      inUi &&
      uiLayoutKind === 'prose' &&
      prose.length <= 42 &&
      (tagName === 'button' ||
        tagName === 'a' ||
        tagName === 'span' ||
        tagName === 'label' ||
        hasMicroUiControlAncestor(el))
    ) {
      uiLayoutKind = 'micro-ui';
    }

    const targetDensity = computeTargetScriptDensity(prose, targetLang);
    if (targetDensity > 0.72) continue;

    const region = detectBlockRegion(el, regionMemo);
    const fullVisible = isChildless ? prose : (el.textContent ?? prose).replace(/\s+/g, ' ').trim();
    const hash = shortHashSync(`${tagName}:${fullVisible}`, 14);

    candidates.push({
      element: el,
      tagName,
      region,
      plainText: prose,
      hash,
      inBase,
      inUi,
      baseLayoutKind,
      uiLayoutKind,
    });
  }

  // O(K * depth) 严格叶节点去重：若外层容器与内层子块同时入围，仅保留最内层子块，杜绝重复双份译文
  const finalizeLeafBlocks = (
    subset: RawUnifiedCandidate[],
    useUiKind: boolean,
  ): TranslatableBlock[] => {
    const candidateSet = new Set<Element>();
    for (let i = 0; i < subset.length; i++) {
      candidateSet.add(subset[i].element);
    }
    const nonLeafAncestors = new Set<Element>();
    for (let i = 0; i < subset.length; i++) {
      let anc = subset[i].element.parentElement;
      while (anc) {
        if (candidateSet.has(anc)) {
          nonLeafAncestors.add(anc);
        }
        anc = anc.parentElement;
      }
    }

    const blocks: TranslatableBlock[] = [];
    for (let i = 0; i < subset.length; i++) {
      const item = subset[i];
      if (nonLeafAncestors.has(item.element)) continue;
      const layoutKind = useUiKind ? item.uiLayoutKind : item.baseLayoutKind;
      const isRailTab =
        layoutKind === 'micro-ui'
          ? detectIsNarrowVerticalRail(
              item.element,
              doc,
              hasLayoutEngine,
              item.plainText.length,
              hasStylesheets,
            )
          : false;
      blocks.push({
        id: `b${blocks.length}`,
        element: item.element,
        tagName: item.tagName,
        region: item.region,
        plainText: item.plainText,
        hash: item.hash,
        layoutKind,
        ...(isRailTab ? { isRailTab: true } : {}),
      });
    }
    return blocks;
  };

  if (mode === 'ui') {
    return finalizeLeafBlocks(candidates, true);
  }
  if (mode === 'base') {
    return finalizeLeafBlocks(candidates, false);
  }

  const baseSubset: RawUnifiedCandidate[] = [];
  for (let i = 0; i < candidates.length; i++) {
    if (candidates[i].inBase) baseSubset.push(candidates[i]);
  }
  const baseBlocks = finalizeLeafBlocks(baseSubset, false);
  if (
    shouldAutoEnableUiLabels(doc, baseBlocks, searchRoot, {
      anyArticleInDoc: ctx.anyArticleInDoc,
      anyMathInDoc: ctx.anyMathInDoc,
    })
  ) {
    const uiSubset: RawUnifiedCandidate[] = [];
    for (let i = 0; i < candidates.length; i++) {
      if (candidates[i].inUi) uiSubset.push(candidates[i]);
    }
    return finalizeLeafBlocks(uiSubset, true);
  }
  return baseBlocks;
}

/**
 * 扫描文档中的全部叶子语义可译段落（保持严格 DOM 前序顺序）。
 * - 默认模式扫描正文、短公式题干、新闻卡片标题、评论区及多槽位目录卡片行（如插件列表），继续跳过导航与短操作按钮；
 * - 当 `includeUiLabels: true` 或 `uiLabelMode: 'auto'` 命中 Web 应用工作台时，一并扫描侧栏选项卡、筛选标签、徽标与按钮微标签。
 */
export function scanTranslatableBlocks(
  doc: Document,
  options?: ScanBlocksOptions | string,
): TranslatableBlock[] {
  const resolvedOpts: ScanBlocksOptions =
    typeof options === 'string' ? { targetLang: options } : (options ?? {});
  const targetLang = resolvedOpts.targetLang ?? 'zh-CN';
  const searchRoot: ParentNode | null =
    resolvedOpts.root ?? doc.body ?? doc.documentElement ?? null;

  if (!searchRoot || typeof searchRoot.querySelectorAll !== 'function') {
    return [];
  }

  const ctx = createSharedScanContext(doc, searchRoot);
  if (ctx.rawNodes.length === 0) return [];

  let mode: UnifiedScanMode = 'base';
  if (resolvedOpts.includeUiLabels !== undefined) {
    mode = resolvedOpts.includeUiLabels ? 'ui' : 'base';
  } else if (resolvedOpts.uiLabelMode === 'always') {
    mode = 'ui';
  } else if (resolvedOpts.uiLabelMode === 'auto') {
    mode = ctx.anyArticleInDoc || ctx.anyMathInDoc ? 'base' : 'auto';
  }

  return scanBlocksUnified(doc, ctx, targetLang, mode, searchRoot);
}

/** 扫描可见 `<input placeholder>` 与 `<textarea placeholder>` 提示文案 */
export function scanTranslatablePlaceholders(
  doc: Document,
  options?: { targetLang?: string; root?: ParentNode | null },
): TranslatablePlaceholder[] {
  const hasStylesheets = Boolean(doc.styleSheets && doc.styleSheets.length > 0);
  const ancestorVisMemo = new WeakMap<Element, boolean>();
  return scanTranslatablePlaceholdersWithHelpers(doc, {
    targetLang: options?.targetLang,
    root: options?.root,
    collectSubroots: collectAccessibleSubroots,
    computeTargetDensity: computeTargetScriptDensity,
    isVisible: (el, d, hasLayout) =>
      isElementVisible(el, d, hasLayout, ancestorVisMemo, hasStylesheets),
    detectHasLayout: detectDocumentHasLayout,
  });
}

export {
  collectAccessibleSubroots,
  collectOpenShadowRoots,
  computeNonOccludingDictCardPosition,
  computeTargetScriptDensity,
  extractCleanSelectionText,
  unwrapOrphanInlineProseRuns,
  type DictCardPositionResult,
  type RectBoxLike,
} from './selection-and-layout';
