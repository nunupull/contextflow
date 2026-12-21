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
  'a',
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
  'coral-collapse-toggle',
  'coral-comment-topBar',
  'coral-comment-actionBar',
  'coral-comment-username',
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

function getParentOrShadowHost(el: Element | null): Element | null {
  if (!el) return null;
  if (el.parentElement) return el.parentElement;
  const root = typeof el.getRootNode === 'function' ? el.getRootNode() : null;
  if (root && (root as ShadowRoot).host && (root as ShadowRoot).host.nodeType === ELEMENT_NODE) {
    return (root as ShadowRoot).host;
  }
  const ownerWin = el.ownerDocument?.defaultView;
  try {
    const frameEl = ownerWin?.frameElement;
    if (frameEl && frameEl.nodeType === ELEMENT_NODE) {
      return frameEl;
    }
  } catch {
    // Cross-origin frame boundary — safe to stop ancestor walk here
  }
  return null;
}

/**
 * 递归收集文档内所有开放的第三方 ShadowRoot（如 FT.com Coral v7+ 评论流 `#coral-shadow-container.shadowRoot`），
 * 严格跳过 ContextFlow 自身挂载的 UI 节点。
 */
export function collectOpenShadowRoots(root?: ParentNode | null): ShadowRoot[] {
  if (!root || typeof root.querySelectorAll !== 'function') return [];
  const found: ShadowRoot[] = [];
  const seen = new Set<ShadowRoot>();

  const visitRoot = (parent: ParentNode): void => {
    const allEls = parent.querySelectorAll('*');
    for (let i = 0; i < allEls.length; i++) {
      const el = allEls[i];
      if (isContextFlowOwnElement(el)) continue;
      const sr = (el as HTMLElement).shadowRoot;
      if (sr && !seen.has(sr)) {
        seen.add(sr);
        found.push(sr);
        visitRoot(sr);
      }
      if (el.tagName?.toLowerCase() === 'iframe') {
        try {
          const iframeEl = el as HTMLIFrameElement;
          const subWin = iframeEl.contentWindow as
            | (Window & { __CONTEXTFLOW_WEB_MOUNTED__?: boolean })
            | null;
          const subDoc = iframeEl.contentDocument;
          if (subDoc?.body && !subWin?.__CONTEXTFLOW_WEB_MOUNTED__) {
            visitRoot(subDoc);
          }
        } catch {
          // Cross-origin iframe is handled by its own content-script instance
        }
      }
    }
  };

  if (
    typeof (root as ShadowRoot).host === 'object' &&
    (root as ShadowRoot).host !== null &&
    !isContextFlowOwnElement((root as ShadowRoot).host)
  ) {
    seen.add(root as ShadowRoot);
  }
  visitRoot(root);
  return found;
}

/**
 * 收集开放 ShadowRoot 以及尚未独立挂载内容脚本的同源 / `about:blank` 门户 `<iframe>` 文档（如 Coral `IframeEncapsulation` React Portal）。
 */
export function collectAccessibleSubroots(root?: ParentNode | null): Array<ShadowRoot | Document> {
  if (!root || typeof root.querySelectorAll !== 'function') return [];
  const found: Array<ShadowRoot | Document> = [];
  const seen = new Set<ParentNode>();

  const visitRoot = (parent: ParentNode): void => {
    const allEls = parent.querySelectorAll('*');
    for (let i = 0; i < allEls.length; i++) {
      const el = allEls[i];
      if (isContextFlowOwnElement(el)) continue;
      const sr = (el as HTMLElement).shadowRoot;
      if (sr && !seen.has(sr)) {
        seen.add(sr);
        found.push(sr);
        visitRoot(sr);
      }
      if (el.tagName?.toLowerCase() === 'iframe') {
        try {
          const iframeEl = el as HTMLIFrameElement;
          const subWin = iframeEl.contentWindow as
            | (Window & { __CONTEXTFLOW_WEB_MOUNTED__?: boolean })
            | null;
          const subDoc = iframeEl.contentDocument;
          if (subDoc?.body && !seen.has(subDoc) && !subWin?.__CONTEXTFLOW_WEB_MOUNTED__) {
            seen.add(subDoc);
            found.push(subDoc);
            visitRoot(subDoc);
          }
        } catch {
          // Cross-origin iframe is handled by its own content-script instance
        }
      }
    }
  };

  if (
    typeof (root as ShadowRoot).host === 'object' &&
    (root as ShadowRoot).host !== null &&
    !isContextFlowOwnElement((root as ShadowRoot).host)
  ) {
    seen.add(root as ShadowRoot);
  }
  visitRoot(root);
  return found;
}

function isExcludedSelfOrAncestor(
  el: Element,
  richInteractiveMemo: WeakMap<Element, boolean>,
): boolean {
  let curr: Element | null = el;
  while (curr && curr.nodeType === ELEMENT_NODE) {
    const tag = curr.tagName?.toLowerCase() ?? '';
    if (EXCLUDED_ANCESTOR_TAGS.has(tag)) {
      if (tag === 'iframe' && curr !== el) {
        curr = getParentOrShadowHost(curr);
        continue;
      }
      return true;
    }
    const ariaLabel = (curr.getAttribute?.('aria-label') ?? '').toLowerCase();
    if (
      ariaLabel.includes('hide comment') ||
      ariaLabel.includes('expand comment') ||
      ariaLabel.includes('collapse comment')
    ) {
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
    curr = getParentOrShadowHost(curr);
  }
  return false;
}

function detectBlockRegion(el: Element): 'main' | 'secondary' {
  let curr: Element | null = getParentOrShadowHost(el);
  while (curr && curr.nodeType === ELEMENT_NODE) {
    const tag = curr.tagName?.toLowerCase() ?? '';
    if (SECONDARY_REGION_TAGS.has(tag)) {
      return 'secondary';
    }
    if (MAIN_REGION_TAGS.has(tag) || curr.getAttribute?.('role')?.toLowerCase() === 'main') {
      return 'main';
    }
    curr = getParentOrShadowHost(curr);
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

function isTinyClippedPreCssBox(
  inlineW: string,
  inlineH: string,
  inlineOverflow: string,
  inlineClip: string,
): boolean {
  const isTinyDim = (v: string): boolean => {
    const cleaned = v.replace(/!important/gi, '').trim();
    return cleaned === '0' || cleaned === '0px' || cleaned === '1px';
  };
  if (inlineOverflow === 'hidden' && isTinyDim(inlineW) && isTinyDim(inlineH)) {
    return true;
  }
  if (inlineClip && /rect\(\s*0(?:px)?[\s,]+0(?:px)?[\s,]+0(?:px)?[\s,]+0(?:px)?\s*\)/i.test(inlineClip)) {
    return true;
  }
  return false;
}

function isElementVisible(el: HTMLElement, doc: Document, hasLayoutEngine: boolean): boolean {
  let curr: HTMLElement | null = el;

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

    const inlineW = curr.style?.width?.toLowerCase?.() || parseInlineStyleProp(styleAttr, 'width');
    const inlineH =
      curr.style?.height?.toLowerCase?.() || parseInlineStyleProp(styleAttr, 'height');
    const inlineOverflow =
      curr.style?.overflow?.toLowerCase?.() || parseInlineStyleProp(styleAttr, 'overflow');
    const inlineClip =
      curr.style?.clip?.toLowerCase?.() || parseInlineStyleProp(styleAttr, 'clip');

    if (isTinyClippedPreCssBox(inlineW, inlineH, inlineOverflow, inlineClip)) {
      return false;
    }

    if (curr === el) {
      if (isZeroPxValue(inlineW) || isZeroPxValue(inlineH)) {
        return false;
      }
    }

    const view = curr.ownerDocument?.defaultView ?? doc.defaultView;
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

    curr = getParentOrShadowHost(curr) as HTMLElement | null;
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

export function unwrapOrphanInlineProseRuns(root?: ParentNode | null): void {
  if (!root || typeof root.querySelectorAll !== 'function') return;
  const allRoots: ParentNode[] = [root, ...collectAccessibleSubroots(root)];
  for (const r of allRoots) {
    const groups = Array.from(r.querySelectorAll('[data-cf-prose-group="1"]'));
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
}

const COMPACT_METADATA_NOISE_RE =
  /^(?:\d+(?:[.,]\d+)?\s*[KMB]?\s*(?:views?|likes?|comments?|followers?|stars?|replies|points?)?|\d+\s*(?:min|mins|minute|minutes|sec|secs|hr|hrs|hour|hours|day|days|d|w|mo|yr|yrs)\b.*|.*\b(?:min\s+read|ago)\b|[vV]?\d+\.\d+(?:\.\d+)?|\$\s*\d+.*|new|live|exclusive|premium|sponsored|advertisement|ad)$/i;

const UI_ACTION_NOISE_RE =
  /^(?:sign\s*in|sign\s*up|log\s*in|log\s*out|sign\s*out|subscribe(?:\s+now)?|register|continue|submit|cancel|close|back|next|previous|skip(?:,\s*create\s+an?\s+api\s+key)?|check\s+answer|read\s+more|learn\s+more|show\s+more|load\s+more|view\s+all|see\s+all|share|save|copy\s+link|reply|report|respect|like|follow|permalink|manage\s+cookies|cookie\s+preferences|privacy(?:\s+policy)?|terms(?:\s*(?:&|and)\s*conditions)?)$/i;

const AUTHOR_OR_USER_MARKER_RE =
  /\b(?:author|byline|contributor|username|user[-_]?name|comment[-_]?author|coral-username|Comment-username|avatar)\b/i;

const COMMENT_BODY_MARKER_RE =
  /\b(?:comment[-_]?(?:body|content|text)|coral-comment-(?:content|body)|HTMLContent[-_]root|discussion[-_]?(?:body|content|text)|o-comments)\b/i;

function isLikelyAuthorOrUserLabel(el: Element, trimmed: string): boolean {
  let curr: Element | null = el;
  for (let depth = 0; depth < 3 && curr; depth++) {
    const rel = (curr.getAttribute?.('rel') ?? '').toLowerCase();
    if (rel === 'author') return true;
    const cls = curr.getAttribute?.('class') ?? '';
    const id = curr.getAttribute?.('id') ?? '';
    const testId = curr.getAttribute?.('data-testid') ?? '';
    if (
      AUTHOR_OR_USER_MARKER_RE.test(cls) ||
      AUTHOR_OR_USER_MARKER_RE.test(id) ||
      AUTHOR_OR_USER_MARKER_RE.test(testId)
    ) {
      return true;
    }
    if (curr.tagName?.toLowerCase() === 'a') {
      const href = curr.getAttribute?.('href') ?? '';
      if (/\/(?:author|byline|profile|user|people|stream)s?\//i.test(href) && trimmed.length <= 36) {
        return true;
      }
    }
    curr = getParentOrShadowHost(curr);
  }
  return false;
}

/**
 * 判断 `<a>` 是否为卡片/列表中的独立标题块链接（如 FT `Editor's picks` 中的 `<a class="opinion-heading-link" href="/content/...">...</a>`），
 * 而非嵌在段落句子内部的普通行内超链接（如 `<p>reshape the <a href="...">planetary commons</a>.</p>`）。
 */
function isStandaloneBlockAnchor(aEl: Element, doc: Document): boolean {
  if (aEl.closest?.(INLINE_PROSE_LEAF_ANCESTOR_SELECTOR)) {
    return false;
  }
  const href = (aEl.getAttribute?.('href') ?? '').trim();
  if (!href || href === '#' || /^javascript:/i.test(href)) {
    return false;
  }

  const parent = aEl.parentElement;
  if (parent) {
    // 若父元素内除该 <a> 外还有其他裸露自然语言文本节点（如 `<div>By <a>Author</a> in London</div>`），则 <a> 仅是句内行内元素
    for (let i = 0; i < parent.childNodes.length; i++) {
      const sib = parent.childNodes[i];
      if (sib === aEl) continue;
      if (sib.nodeType === TEXT_NODE && /[\p{L}\p{N}]/u.test(sib.nodeValue ?? '')) {
        return false;
      }
    }
  }

  const styleAttr = aEl.getAttribute?.('style') ?? '';
  const inlineDisplay =
    (aEl as HTMLElement).style?.display?.toLowerCase?.() ||
    parseInlineStyleProp(styleAttr, 'display');
  if (inlineDisplay && BLOCK_LIKE_DISPLAY_VALUES.has(inlineDisplay)) {
    return true;
  }

  const cls = aEl.getAttribute?.('class') ?? '';
  if (cls && BLOCK_DISPLAY_CLASS_RE.test(cls)) {
    return true;
  }

  const view = doc.defaultView;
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
      for (let i = 0; i < parent.children.length; i++) {
        const ch = parent.children[i];
        if (ch === aEl) continue;
        const cTag = ch.tagName?.toLowerCase() ?? '';
        if (NESTED_BLOCK_TAGS.has(cTag)) {
          hasBlockSibling = true;
          break;
        }
      }
      if (hasBlockSibling || parent.children.length === 1) {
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
function isEditorialHeadlineOrCommentBlock(el: Element, prose: string): boolean {
  if (hasFormInputDescendant(el)) return false;
  const trimmed = prose.trim();
  if (!trimmed) return false;
  if (COMPACT_METADATA_NOISE_RE.test(trimmed) || UI_ACTION_NOISE_RE.test(trimmed)) {
    return false;
  }
  if (isLikelyAuthorOrUserLabel(el, trimmed)) {
    return false;
  }

  // 检查是否处于评论正文容器内（同时跳过评论顶栏元数据行）
  if (!el.closest?.('[class*="coral-comment-topBar"], [class*="coral-comment-actionBar"]')) {
    let curr: Element | null = el;
    for (let depth = 0; depth < 5 && curr; depth++) {
      const cls = curr.getAttribute?.('class') ?? '';
      const id = curr.getAttribute?.('id') ?? '';
      const testId = curr.getAttribute?.('data-testid') ?? '';
      if (
        COMMENT_BODY_MARKER_RE.test(cls) ||
        COMMENT_BODY_MARKER_RE.test(id) ||
        COMMENT_BODY_MARKER_RE.test(testId)
      ) {
        const alphaWords = trimmed.match(/[\p{L}]{2,}/gu) ?? [];
        if (alphaWords.length >= 2 && trimmed.length >= 8) return true;
        if (isCjkDominant(trimmed) && trimmed.length >= 4) return true;
        break;
      }
      curr = getParentOrShadowHost(curr);
    }
  }

  // 检查是否为独立文章标题链接块（自身为 <a> 或主干由单个 <a href> 承载）
  const selfTag = el.tagName?.toLowerCase() ?? '';
  let primaryAnchor: Element | null = selfTag === 'a' ? el : null;
  if (!primaryAnchor && typeof el.querySelectorAll === 'function') {
    const anchors = el.querySelectorAll('a[href]');
    if (anchors.length === 1) {
      const aProse = extractTranslatableProseText(anchors[0]);
      if (aProse.length >= trimmed.length * 0.75) {
        primaryAnchor = anchors[0];
      }
    }
  }

  if (primaryAnchor) {
    const href = (primaryAnchor.getAttribute?.('href') ?? '').trim();
    if (href && href !== '#' && !/^javascript:/i.test(href)) {
      if (isLikelyAuthorOrUserLabel(primaryAnchor, trimmed)) {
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

/**
 * 识别有界卡片/专题模块内的短标题与栏目导语（例如 `<div>Speech-to-text</div>`、FT `<div class="o-teaser__meta">Visual investigation</div>`、`Editor's picks`）：
 * 当它的父容器是包含 `2..8` 个子元素的有界卡片或侧栏模块（总文本 `<= 750` 字符），且容器内存在配套标题或描述文本时，
 * 允许该栏目名/短标题一并翻译，同时严格排除作者署名、`5 min read`、`NEW`、`Sign in` 等元信息与操作按钮。
 */
function isBoundedCardHeadingSibling(el: Element, prose: string): boolean {
  const trimmed = prose.trim();
  if (trimmed.length < 4 || trimmed.length > 40) return false;
  if (COMPACT_METADATA_NOISE_RE.test(trimmed) || UI_ACTION_NOISE_RE.test(trimmed)) return false;
  if (!/^[\p{L}]/u.test(trimmed)) return false;
  if (isLikelyAuthorOrUserLabel(el, trimmed)) return false;

  // 过滤无链接、无卡片标题特征的纯双词人名（避免误翻未标注 author class 的两词署名）
  const plainTokens = trimmed.split(/\s+/);
  if (
    plainTokens.length === 2 &&
    /^[A-Z][a-z]+$/.test(plainTokens[0]) &&
    /^[A-Z][a-z]+$/.test(plainTokens[1]) &&
    el.closest?.('[class*="byline"], [class*="author"], [class*="profile"]')
  ) {
    return false;
  }

  let cardBox: Element | null = getParentOrShadowHost(el);
  for (let depth = 0; depth < 3 && cardBox; depth++) {
    const boxTag = cardBox.tagName?.toLowerCase() ?? '';
    if (CARD_NON_CONTAINER_TAGS.has(boxTag)) {
      return false;
    }
    const childCount = cardBox.children ? cardBox.children.length : 0;
    if (childCount >= 2 && childCount <= 8) {
      const boxProse = extractTranslatableProseText(cardBox);
      const minDescLen = isCjkDominant(boxProse) ? 14 : 24;
      if (boxProse.length >= minDescLen && boxProse.length <= 750) {
        if (boxProse.length - trimmed.length >= (isCjkDominant(boxProse) ? 8 : 14)) {
          return true;
        }
      }
    }
    cardBox = getParentOrShadowHost(cardBox);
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

  const allRoots: ParentNode[] = [searchRoot, ...collectAccessibleSubroots(searchRoot)];
  const rawNodes: Element[] = [];
  for (const r of allRoots) {
    rawNodes.push(...Array.from(r.querySelectorAll(CANDIDATE_BLOCK_SELECTOR)));
  }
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
    if (tagName === 'a' && !isStandaloneBlockAnchor(el, doc)) {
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
      tagName === 'a' ||
      tagName === 'label' ||
      tagName === 'button';

    if (requiresMinProseGate) {
      const minDivProseLen = isCjkDominant(prose) ? 18 : 36;
      if (
        prose.length < minDivProseLen &&
        !isEditorialHeadlineOrCommentBlock(el, prose) &&
        !isBoundedCardHeadingSibling(el, prose) &&
        !isMathStemOrCompleteShortSentence(el, prose)
      ) {
        continue;
      }
      if (
        prose.length >= minDivProseLen &&
        (UI_ACTION_NOISE_RE.test(prose.trim()) || isLikelyAuthorOrUserLabel(el, prose.trim()))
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

const SELECTION_PARAGRAPH_BREAK_TAGS = new Set([
  'p',
  'div',
  'li',
  'blockquote',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'article',
  'section',
  'tr',
  'dd',
  'dt',
  'figcaption',
]);

/**
 * 从浏览器 `Selection` 中提取纯净原文（支持跨多段长文划词）：
 * 自动剥离已注入的双语译文块（`[data-cf-injected="1"]` / `.cf-web-trans`）、原位词义微注（`[data-cf-gloss="1"]`）与扩展悬浮层，
 * 避免双语页面划词时长度翻倍突破阈值或把中文译文混入待译原文。
 */
export function extractCleanSelectionText(sel: Selection | null | undefined): string {
  if (!sel || sel.rangeCount === 0) return '';
  const pieces: string[] = [];

  for (let r = 0; r < sel.rangeCount; r++) {
    let frag: DocumentFragment;
    try {
      frag = sel.getRangeAt(r).cloneContents();
    } catch {
      continue;
    }

    const chunks: string[] = [];
    const walk = (node: Node): void => {
      if (node.nodeType === TEXT_NODE) {
        chunks.push(node.nodeValue ?? '');
        return;
      }
      if (node.nodeType !== ELEMENT_NODE) {
        for (let i = 0; i < node.childNodes.length; i++) {
          walk(node.childNodes[i]);
        }
        return;
      }
      const el = node as Element;
      if (isContextFlowOwnElement(el)) return;
      const tag = el.tagName?.toLowerCase() ?? '';
      if (tag === 'script' || tag === 'style' || tag === 'noscript' || tag === 'template') {
        return;
      }
      if (tag === 'br') {
        chunks.push('\n');
        return;
      }
      const isBlock = SELECTION_PARAGRAPH_BREAK_TAGS.has(tag);
      if (isBlock && chunks.length > 0) {
        chunks.push('\n\n');
      }
      for (let i = 0; i < el.childNodes.length; i++) {
        walk(el.childNodes[i]);
      }
      if (isBlock) {
        chunks.push('\n\n');
      }
    };

    walk(frag);
    const rangeText = chunks
      .join('')
      .replace(/[ \t\f\v]+/g, ' ')
      .replace(/ *\n */g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
    if (rangeText) {
      pieces.push(rangeText);
    }
  }

  if (pieces.length > 0) {
    return pieces.join('\n\n');
  }
  return (sel.toString() ?? '').trim();
}

export interface RectBoxLike {
  left: number;
  right: number;
  top: number;
  bottom: number;
  width: number;
  height: number;
}

export interface DictCardPositionResult {
  left: number;
  top: number;
  placement: 'right-margin' | 'left-margin' | 'above' | 'below-paragraph' | 'below-word';
}

/**
 * 计算点词词典卡的低遮挡避让坐标：
 * 1. 桌面宽屏阅读优先停靠在正文栏右侧或左侧空白区（0 字符遮挡正文与译文）；
 * 2. 窄屏/多栏无侧边留白时，优先放置在所点单词上方（覆盖已读行而非下方待读正文及译文），
 *    若单词靠近视口顶部上方放不下，则优先避开当前段落双语译文放到段尾下方。
 */
export function computeNonOccludingDictCardPosition(params: {
  viewportWidth: number;
  viewportHeight: number;
  cardWidth: number;
  cardHeight: number;
  wordRect: RectBoxLike;
  proseColumnRect?: RectBoxLike | null;
}): DictCardPositionResult {
  const vw = Math.max(320, params.viewportWidth || 1280);
  const vh = Math.max(240, params.viewportHeight || 800);
  const cw = Math.min(params.cardWidth, vw - 20);
  const ch = Math.max(80, params.cardHeight || 180);
  const word = params.wordRect;
  const pad = 10;
  const gutterGap = 14;

  const clampY = (y: number): number =>
    Math.round(Math.max(pad, Math.min(Math.max(pad, vh - ch - pad), y)));
  const clampX = (x: number): number =>
    Math.round(Math.max(pad, Math.min(Math.max(pad, vw - cw - pad), x)));

  const col =
    params.proseColumnRect &&
    params.proseColumnRect.width > 40 &&
    params.proseColumnRect.width <= vw * 0.84
      ? params.proseColumnRect
      : null;

  if (col) {
    const rightSpace = vw - col.right;
    if (rightSpace >= cw + gutterGap + pad) {
      return {
        left: clampX(col.right + gutterGap),
        top: clampY(word.top - 6),
        placement: 'right-margin',
      };
    }

    const leftSpace = col.left;
    if (leftSpace >= cw + gutterGap + pad) {
      return {
        left: clampX(col.left - cw - gutterGap),
        top: clampY(word.top - 6),
        placement: 'left-margin',
      };
    }
  }

  const centeredX = clampX(word.left + word.width / 2 - cw / 2);

  // 窄屏优先置于当前行上方（已读区域），不挡下方未读原文与双语译文
  if (word.top - 8 - ch >= pad) {
    return {
      left: centeredX,
      top: Math.round(word.top - 8 - ch),
      placement: 'above',
    };
  }

  // 若上方空间不足，且当前段落底边（含已注入译文）下方放得下，则置于整段下方
  if (col && col.bottom + 8 + ch <= vh - pad && col.bottom - word.bottom <= 220) {
    return {
      left: centeredX,
      top: Math.round(col.bottom + 8),
      placement: 'below-paragraph',
    };
  }

  return {
    left: centeredX,
    top: clampY(word.bottom + 8),
    placement: 'below-word',
  };
}
