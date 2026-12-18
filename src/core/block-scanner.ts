// ============================================================
// ContextFlow AI 网页精翻 — 杂志级正文语义块扫描器 (Magazine-Grade Block Scanner)
// 完美支持 Noema / Aeon / Medium / Substack / ArXiv HTML / GitHub / HN / Reddit / X：
// - 支持首字下沉 span、行内富文本 p/blockquote/li/h1-h6/figcaption 及 >= 40 字符的叶子正文 div
// - 严密跳过 <nav>、顶部菜单 <header>、<footer>、<pre>、<code>、<svg>、<video>、<math>、.katex、.notranslate 与表单控件
// ============================================================

import { shortHashSync } from './hash';
import { isCjkDominant } from './text';
import { hasClassName, isAtomicInlineElement, isContextFlowOwnElement } from './dom-masker';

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
  'label',
  'button',
  '[data-testid="tweetText"]',
].join(', ');

const EXCLUDED_ANCESTOR_TAGS = new Set([
  'pre',
  'code',
  'script',
  'style',
  'noscript',
  'svg',
  'math',
  'mjx-container',
  'nav',
  'footer',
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
];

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

const HAN_GLOBAL_RE = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/g;
const KANA_GLOBAL_RE = /[\u3040-\u30ff\uff66-\uff9f]/g;
const HANGUL_GLOBAL_RE = /[\uac00-\ud7af]/g;
const CYRILLIC_GLOBAL_RE = /[\u0400-\u04ff]/g;
const ARABIC_GLOBAL_RE = /[\u0600-\u06ff\u0750-\u077f\u08a0-\u08ff]/g;
const HEBREW_GLOBAL_RE = /[\u0590-\u05ff]/g;
const THAI_GLOBAL_RE = /[\u0e00-\u0e7f]/g;
const GREEK_GLOBAL_RE = /[\u0370-\u03ff]/g;
const DEVANAGARI_GLOBAL_RE = /[\u0900-\u097f]/g;
const UNICODE_LETTER_GLOBAL_RE = /\p{L}/gu;

export interface ScanBlocksOptions {
  targetLang?: string;
  root?: ParentNode;
}

export interface TranslatableBlock {
  id: string;
  element: HTMLElement;
  tagName: string;
  region: 'main' | 'secondary';
  plainText: string;
  hash: string;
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

const INLINE_PROSE_LEAF_ANCESTOR_SELECTOR = 'p, h1, h2, h3, h4, h5, h6, figcaption';

function isBlockRenderedSpan(spanEl: Element, doc: Document): boolean {
  // 语义段落/标题（<p>, <h1>..<h6>, <figcaption>）内部的 <span>（如 float:left 首字下沉 <span class="dropcap">W</span> 或行内徽标）永远属于所属段落本身，不能拆成独立块
  if (spanEl.closest?.(INLINE_PROSE_LEAF_ANCESTOR_SELECTOR)) {
    return false;
  }
  const textSample = (spanEl.textContent ?? '').trim();
  if (textSample.length <= 2) {
    return false;
  }

  const styleAttr = spanEl.getAttribute?.('style') ?? '';
  const inlineFloat =
    (spanEl as HTMLElement).style?.cssFloat?.toLowerCase?.() ||
    parseInlineStyleProp(styleAttr, 'float');
  if (inlineFloat === 'left' || inlineFloat === 'right') {
    return false;
  }

  const inlineDisplay =
    (spanEl as HTMLElement).style?.display?.toLowerCase?.() ||
    parseInlineStyleProp(styleAttr, 'display');
  if (inlineDisplay && BLOCK_LIKE_DISPLAY_VALUES.has(inlineDisplay)) {
    return true;
  }

  const cls = spanEl.getAttribute?.('class') ?? '';
  if (cls && BLOCK_DISPLAY_CLASS_RE.test(cls)) {
    return true;
  }

  const view = doc.defaultView;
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
    const pRole = parent.getAttribute?.('role')?.trim().toLowerCase() ?? '';
    if (
      pTag === 'button' ||
      pTag === 'label' ||
      pRole === 'radio' ||
      pRole === 'option' ||
      pRole === 'button'
    ) {
      const childElements = Array.from(parent.children).filter(
        (c) => !EXCLUDED_ANCESTOR_TAGS.has(c.tagName?.toLowerCase() ?? ''),
      );
      if (childElements.length >= 2) {
        return true;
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
function isRichInteractiveCard(
  el: Element,
  richInteractiveMemo: WeakMap<Element, boolean>,
): boolean {
  const cached = richInteractiveMemo.get(el);
  if (cached !== undefined) return cached;

  const prose = extractTranslatableProseText(el);
  const minLen = isCjkDominant(prose) ? 18 : 36;
  let isRich = prose.length >= minLen;

  if (!isRich && prose.length >= 22) {
    const hasSemanticProseChild = Boolean(
      el.querySelector?.('p, h1, h2, h3, h4, h5, h6, blockquote, li'),
    );
    if (hasSemanticProseChild) {
      isRich = true;
    }
  }

  richInteractiveMemo.set(el, isRich);
  return isRich;
}

function isExcludedSelfOrAncestor(
  el: Element,
  richInteractiveMemo: WeakMap<Element, boolean>,
): boolean {
  let curr: Element | null = el;
  while (curr && curr.nodeType === ELEMENT_NODE) {
    const tag = curr.tagName?.toLowerCase() ?? '';
    if (EXCLUDED_ANCESTOR_TAGS.has(tag)) {
      return true;
    }
    if (tag === 'option' && curr.closest?.('select, datalist')) {
      return true;
    }
    if (tag === 'header' && isNavigationHeaderElement(curr)) {
      return true;
    }
    if (isContextFlowOwnElement(curr)) {
      return true;
    }
    const role = curr.getAttribute?.('role')?.trim().toLowerCase() ?? '';
    if (role && EXCLUDED_ARIA_ROLES.has(role)) {
      return true;
    }
    if (tag === 'button' || tag === 'option' || (role && INTERACTIVE_ITEM_ROLES.has(role))) {
      if (!isRichInteractiveCard(curr, richInteractiveMemo)) {
        return true;
      }
    }
    const translateAttr = curr.getAttribute?.('translate')?.trim().toLowerCase();
    if (translateAttr === 'no' || curr.hasAttribute?.('data-no-translate')) {
      return true;
    }
    const ce = curr.getAttribute?.('contenteditable')?.trim().toLowerCase();
    if (ce === 'true' || ce === '') {
      return true;
    }
    for (const cls of EXCLUDED_CLASS_NAMES) {
      if (hasClassName(curr, cls)) {
        return true;
      }
    }
    curr = curr.parentElement;
  }
  return false;
}

function detectBlockRegion(el: Element): 'main' | 'secondary' {
  let curr: Element | null = el.parentElement;
  while (curr && curr.nodeType === ELEMENT_NODE) {
    const tag = curr.tagName?.toLowerCase() ?? '';
    if (SECONDARY_REGION_TAGS.has(tag)) {
      return 'secondary';
    }
    if (MAIN_REGION_TAGS.has(tag) || curr.getAttribute?.('role')?.toLowerCase() === 'main') {
      return 'main';
    }
    curr = curr.parentElement;
  }
  return 'main';
}

function hasDisqualifyingNestedBlocks(blockEl: Element, doc: Document): boolean {
  const isTweetLeaf = blockEl.getAttribute?.('data-testid') === 'tweetText';

  const walk = (parent: Element): boolean => {
    if (!parent.childNodes) return false;
    for (let i = 0; i < parent.childNodes.length; i++) {
      const child = parent.childNodes[i];
      if (!child || child.nodeType !== ELEMENT_NODE) continue;
      const childEl = child as Element;
      if (isContextFlowOwnElement(childEl) || isAtomicInlineElement(childEl)) {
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
      if (tag === 'span' && isBlockRenderedSpan(childEl, doc)) {
        return true;
      }
      if (childEl.getAttribute?.('data-testid') === 'tweetText') {
        return true;
      }
      if (walk(childEl)) {
        return true;
      }
    }
    return false;
  };

  return walk(blockEl);
}

export function extractTranslatableProseText(blockEl: Element): string {
  const parts: string[] = [];

  const walk = (node: Node): void => {
    if (!node.childNodes) return;
    for (let i = 0; i < node.childNodes.length; i++) {
      const child = node.childNodes[i];
      if (!child) continue;
      if (child.nodeType === TEXT_NODE) {
        const val = child.nodeValue ?? '';
        if (val) parts.push(val);
        continue;
      }
      if (child.nodeType !== ELEMENT_NODE) continue;
      const childEl = child as Element;
      if (isContextFlowOwnElement(childEl)) continue;
      const tag = childEl.tagName?.toLowerCase() ?? '';
      if (tag === 'script' || tag === 'style' || tag === 'noscript' || tag === 'template') {
        continue;
      }
      if (tag === 'br') {
        parts.push(' ');
        continue;
      }
      if (isAtomicInlineElement(childEl)) {
        continue;
      }
      walk(childEl);
    }
  };

  walk(blockEl);
  return parts.join('').replace(/\s+/g, ' ').trim();
}

function parseInlineStyleProp(styleAttr: string, propName: string): string {
  if (!styleAttr) return '';
  const re = new RegExp(`(?:^|;)\\s*${propName}\\s*:\\s*([^;]+)`, 'i');
  const m = re.exec(styleAttr);
  return m ? m[1].trim().toLowerCase() : '';
}

function isZeroPxValue(val: string): boolean {
  const cleaned = val.replace(/!important/gi, '').trim();
  return cleaned === '0' || cleaned === '0px';
}

function detectDocumentHasLayout(doc: Document, candidates: ReadonlyArray<Element>): boolean {
  try {
    const docElRect = doc.documentElement?.getBoundingClientRect?.();
    if (docElRect && (docElRect.width > 0 || docElRect.height > 0)) {
      return true;
    }
    const bodyRect = doc.body?.getBoundingClientRect?.();
    if (bodyRect && (bodyRect.width > 0 || bodyRect.height > 0)) {
      return true;
    }
    const probeLimit = Math.min(candidates.length, 24);
    for (let i = 0; i < probeLimit; i++) {
      const r = candidates[i].getBoundingClientRect?.();
      if (r && (r.width > 0 || r.height > 0)) {
        return true;
      }
    }
  } catch {
    // Headless DOM environment without layout geometry
  }
  return false;
}

function isElementVisible(el: HTMLElement, doc: Document, hasLayoutEngine: boolean): boolean {
  let curr: HTMLElement | null = el;
  const view = doc.defaultView;

  while (curr && curr.nodeType === ELEMENT_NODE) {
    if (curr.hasAttribute?.('hidden')) return false;
    const ariaHidden = curr.getAttribute?.('aria-hidden')?.trim().toLowerCase();
    if (ariaHidden === 'true' && curr === el) {
      return false;
    }

    const styleAttr = curr.getAttribute?.('style') ?? '';
    const inlineDisplay =
      curr.style?.display?.toLowerCase?.() || parseInlineStyleProp(styleAttr, 'display');
    if (inlineDisplay === 'none') return false;
    const inlineVisibility =
      curr.style?.visibility?.toLowerCase?.() || parseInlineStyleProp(styleAttr, 'visibility');
    if (inlineVisibility === 'hidden' || inlineVisibility === 'collapse') return false;

    if (curr === el) {
      const inlineW =
        curr.style?.width?.toLowerCase?.() || parseInlineStyleProp(styleAttr, 'width');
      const inlineH =
        curr.style?.height?.toLowerCase?.() || parseInlineStyleProp(styleAttr, 'height');
      if (isZeroPxValue(inlineW) || isZeroPxValue(inlineH)) {
        return false;
      }
    }

    if (view && typeof view.getComputedStyle === 'function') {
      try {
        const cs = view.getComputedStyle(curr);
        if (cs) {
          if (cs.display === 'none' || cs.visibility === 'hidden' || cs.visibility === 'collapse') {
            return false;
          }
          if (curr === el && cs.opacity === '0') {
            return false;
          }
        }
      } catch {
        // ignore detached style query
      }
    }

    curr = curr.parentElement;
  }

  if (hasLayoutEngine && typeof el.getBoundingClientRect === 'function') {
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 && rect.height <= 0) {
      return false;
    }
  }

  return true;
}

function isNonProseNoise(prose: string): boolean {
  const trimmed = prose.trim();
  if (!trimmed) return true;

  const letters = trimmed.match(UNICODE_LETTER_GLOBAL_RE);
  if (!letters || letters.length === 0) return true;

  if (letters.length < 2 && /^[\x00-\x7F]+$/.test(trimmed)) {
    return true;
  }

  if (
    /^(?:https?:\/\/\S+|www\.\S+|mailto:\S+|\S+@\S+\.\S+|[0-9a-f]{16,}|\/[\w./-]+)$/i.test(
      trimmed,
    )
  ) {
    return true;
  }

  if (
    /^(?:const|let|var|function|export|import|return|class|interface|type)\s+[A-Za-z_$][\w$]*\s*[=({:;]/.test(
      trimmed,
    ) ||
    (/^[{\[]/.test(trimmed) && /[}\]]$/.test(trimmed) && /[:",]/.test(trimmed))
  ) {
    return true;
  }

  const symbolChars = (trimmed.match(/[{}[\]();=<>/\\|*^~`$#@]/g) ?? []).length;
  if (symbolChars >= 4 && symbolChars / trimmed.length > 0.22) {
    return true;
  }

  return false;
}

export function computeTargetScriptDensity(text: string, targetLang: string): number {
  const letters = text.match(UNICODE_LETTER_GLOBAL_RE);
  if (!letters || letters.length === 0) return 0;
  const totalLetters = letters.length;
  const lower = (targetLang || 'zh-CN').toLowerCase();

  if (lower.startsWith('zh') || lower === 'yue') {
    const kanaCount = (text.match(KANA_GLOBAL_RE) ?? []).length;
    if (kanaCount > 0 && kanaCount / totalLetters >= 0.05) {
      return 0;
    }
    const hanCount = (text.match(HAN_GLOBAL_RE) ?? []).length;
    return hanCount / totalLetters;
  }

  if (lower.startsWith('ja')) {
    const kanaCount = (text.match(KANA_GLOBAL_RE) ?? []).length;
    if (kanaCount === 0) return 0;
    const hanCount = (text.match(HAN_GLOBAL_RE) ?? []).length;
    return (kanaCount + hanCount) / totalLetters;
  }

  if (lower.startsWith('ko')) {
    return (text.match(HANGUL_GLOBAL_RE) ?? []).length / totalLetters;
  }

  if (lower.startsWith('ru') || lower.startsWith('uk')) {
    return (text.match(CYRILLIC_GLOBAL_RE) ?? []).length / totalLetters;
  }

  if (lower.startsWith('ar') || lower.startsWith('fa')) {
    return (text.match(ARABIC_GLOBAL_RE) ?? []).length / totalLetters;
  }

  if (lower.startsWith('he') || lower.startsWith('iw')) {
    return (text.match(HEBREW_GLOBAL_RE) ?? []).length / totalLetters;
  }

  if (lower.startsWith('th')) {
    return (text.match(THAI_GLOBAL_RE) ?? []).length / totalLetters;
  }

  if (lower.startsWith('el')) {
    return (text.match(GREEK_GLOBAL_RE) ?? []).length / totalLetters;
  }

  if (lower.startsWith('hi')) {
    return (text.match(DEVANAGARI_GLOBAL_RE) ?? []).length / totalLetters;
  }

  return 0;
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

function hasMathFormulaDescendant(el: Element): boolean {
  if (typeof el.querySelector !== 'function') return false;
  return Boolean(el.querySelector(MATH_DESCENDANT_SELECTOR));
}

function hasFormInputDescendant(el: Element): boolean {
  if (typeof el.querySelector !== 'function') return false;
  return Boolean(el.querySelector('input, textarea, select'));
}

/**
 * 识别数学/理科题干短句与完整指令短句（如 Math Academy / Brilliant / LeetCode 中的题干）：
 * 1) 含行内/块级数学公式的句子（如 `Find the velocity of the particle at t = -π/3.` 仅 38 字符，或 `Evaluate ∫... dx.` 仅 10 字符）：
 *    只要不含表单输入框 `<input>`（避免误翻 `v(-π/3) = [输入框] m/s` 答题行），且含至少 2 个双字母以上自然词（或 1 个 `>= 4` 字母的指令动词如 `Evaluate` / `Simplify` / `Solve`），即判定为可译题干；
 * 2) 不含公式但以句末标点（`. ? ! : 。 ？ ！ ：`）结尾、至少包含 2 个自然词且 `>= 10` 字符的完整短句（如 `Give an exact answer.`）。
 */
function isMathStemOrCompleteShortSentence(el: Element, prose: string): boolean {
  if (hasFormInputDescendant(el)) return false;
  const trimmed = prose.trim();
  if (!trimmed || COMPACT_METADATA_NOISE_RE.test(trimmed)) return false;

  const words = trimmed.match(/[\p{L}]{2,}/gu) ?? [];

  if (hasMathFormulaDescendant(el)) {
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

const MIXED_CONTAINER_CANDIDATE_SELECTOR = 'div, td, li, section, form';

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
    if (isAtomicInlineElement(el)) return true;
    if (tag === 'span' && isBlockRenderedSpan(el, doc)) return false;
    return !NESTED_BLOCK_TAGS.has(tag);
  };

  for (const container of containers) {
    if (container.hasAttribute?.('data-cf-prose-group')) continue;
    if (isExcludedSelfOrAncestor(container, richMemo)) continue;
    if (!hasDisqualifyingNestedBlocks(container, doc)) continue;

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

export function unwrapOrphanInlineProseRuns(root?: ParentNode | null): void {
  if (!root || typeof root.querySelectorAll !== 'function') return;
  const groups = Array.from(root.querySelectorAll('[data-cf-prose-group="1"]'));
  for (const group of groups) {
    const parent = group.parentNode;
    if (!parent) continue;
    while (group.firstChild) {
      parent.insertBefore(group.firstChild, group);
    }
    parent.removeChild(group);
    parent.normalize();
  }
}
const COMPACT_METADATA_NOISE_RE =
  /^(?:\d+(?:[.,]\d+)?\s*[KMB]?\s*(?:views?|likes?|comments?|followers?|stars?)?|\d+\s*(?:min|mins|minute|minutes|sec|secs|hr|hrs|hour|hours|d|w|mo|yr|yrs)\b.*|.*\b(?:min\s+read|ago)\b|[vV]?\d+\.\d+(?:\.\d+)?|\$\s*\d+.*)$/i;

const CARD_NON_CONTAINER_TAGS = new Set([
  'body',
  'html',
  'main',
  'article',
  'section',
  'table',
  'tbody',
  'thead',
  'tr',
  'ul',
  'ol',
]);

/**
 * 识别紧凑卡片内的短标题块（例如 `<div>Speech-to-text</div>` 或 `<span class="block">Voice agent</span>`）：
 * 当它的父容器是包含 `2..6` 个子元素的有界卡片（非 `<article>/<main>/<body>`），且同卡片内存在 `>= 36` 字符的正文介绍块时，
 * 允许该短标题与正文介绍一并翻译，同时排除 `12 min read`、`1M · 5y ago` 等统计元信息。
 */
function isBoundedCardHeadingSibling(el: Element, prose: string): boolean {
  const trimmed = prose.trim();
  if (trimmed.length < 3 || trimmed.length > 40) return false;
  if (COMPACT_METADATA_NOISE_RE.test(trimmed)) return false;
  if (!/^[\p{L}]/u.test(trimmed)) return false;

  // 允许向上查找 1~2 层（例如卡片顶部有 <div class="card-head"><svg/><div class="title">...</div></div>）
  let cardBox: Element | null = el.parentElement;
  for (let depth = 0; depth < 2 && cardBox; depth++) {
    const boxTag = cardBox.tagName?.toLowerCase() ?? '';
    if (CARD_NON_CONTAINER_TAGS.has(boxTag)) {
      return false;
    }
    const childCount = cardBox.children ? cardBox.children.length : 0;
    if (childCount >= 2 && childCount <= 6) {
      const boxProse = extractTranslatableProseText(cardBox);
      const minDescLen = isCjkDominant(boxProse) ? 24 : 48;
      if (boxProse.length >= minDescLen && boxProse.length <= 900) {
        // 确认卡片中确实有另一段比当前标题更长的正文描述
        if (boxProse.length - trimmed.length >= (isCjkDominant(boxProse) ? 16 : 36)) {
          return true;
        }
      }
    }
    cardBox = cardBox.parentElement;
  }

  return false;
}

/**
 * 扫描文档中的全部叶子语义可译段落（保持严格 DOM 前序顺序）。
 * 对普通叶子 `<div>` / 块级 `<span>` 要求 `>= 36` 个正文字符（或 CJK `>= 18` 字）且 0 个嵌套块元素，
 * 同时支持可点击的富内容选择卡片（`<button>` / `[role="radio"]` / `[role="option"]` / `<label>`）及其内部卡片短标题，
 * 并继续跳过 `<nav>`、`<footer>`、代码公式与短动作按钮（如 `Continue` / `Back`）。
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

  const rawNodes = Array.from(searchRoot.querySelectorAll(CANDIDATE_BLOCK_SELECTOR));
  if (rawNodes.length === 0) return [];

  const hasLayoutEngine = detectDocumentHasLayout(doc, rawNodes);
  const richInteractiveMemo = new WeakMap<Element, boolean>();
  const candidates: Array<{
    element: HTMLElement;
    tagName: string;
    region: 'main' | 'secondary';
    plainText: string;
    hash: string;
  }> = [];
  const seenElements = new Set<Element>();

  for (let i = 0; i < rawNodes.length; i++) {
    const node = rawNodes[i];
    if (!node || node.nodeType !== ELEMENT_NODE || seenElements.has(node)) continue;
    seenElements.add(node);

    const el = node as HTMLElement;
    const tagName = el.tagName?.toLowerCase() ?? 'p';

    if (tagName === 'span' && !isBlockRenderedSpan(el, doc)) {
      continue;
    }

    if (isExcludedSelfOrAncestor(el, richInteractiveMemo)) continue;
    if (hasDisqualifyingNestedBlocks(el, doc)) continue;
    if (!isElementVisible(el, doc, hasLayoutEngine)) continue;

    const prose = extractTranslatableProseText(el);
    if (isNonProseNoise(prose)) continue;

    const requiresMinProseGate =
      (tagName === 'div' && el.getAttribute?.('data-testid') !== 'tweetText') ||
      tagName === 'span' ||
      tagName === 'label' ||
      tagName === 'button';

    if (requiresMinProseGate) {
      const minDivProseLen = isCjkDominant(prose) ? 18 : 36;
      if (
        prose.length < minDivProseLen &&
        !isBoundedCardHeadingSibling(el, prose) &&
        !isMathStemOrCompleteShortSentence(el, prose)
      ) {
        continue;
      }
    }

    const targetDensity = computeTargetScriptDensity(prose, targetLang);
    if (targetDensity > 0.72) continue;

    const region = detectBlockRegion(el);
    const fullVisible = (el.textContent ?? prose).replace(/\s+/g, ' ').trim();
    const hash = shortHashSync(`${tagName}:${fullVisible}`, 14);

    candidates.push({
      element: el,
      tagName,
      region,
      plainText: prose,
      hash,
    });
  }

  // 严格叶节点去重：若外层容器与内层子块同时入围，仅保留最内层子块，杜绝重复双份译文
  const candidateSet = new Set<Element>(candidates.map((c) => c.element));
  const blocks: TranslatableBlock[] = [];
  for (const item of candidates) {
    let hasSelectedDescendant = false;
    for (const other of candidateSet) {
      if (other !== item.element && item.element.contains(other)) {
        hasSelectedDescendant = true;
        break;
      }
    }
    if (hasSelectedDescendant) continue;
    blocks.push({
      id: `b${blocks.length}`,
      ...item,
    });
  }

  return blocks;
}
