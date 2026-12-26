// ============================================================
// ContextFlow AI 网页精翻 — 纯净跨段选区提取与低遮挡词典浮卡定位纯函数
// ============================================================

import {
  getFastAttrNames,
  getFastClassName,
  isAtomicInlineElement,
  isContextFlowOwnElement,
} from './dom-masker';
import { isCjkDominant } from './text';

const ELEMENT_NODE = 1;
const TEXT_NODE = 3;

export interface BoundedProseInfo {
  len: number;
  cjk: boolean;
  text: string;
}

export function getBoundedProseInfo(
  el: Element,
  memo?: WeakMap<Element, BoundedProseInfo>,
  limit = 760,
  anyCfOwnInDoc = true,
  atomicMemo?: WeakMap<Element, boolean>,
): BoundedProseInfo {
  const cached = memo?.get(el);
  if (cached) return cached;

  const parts: string[] = [];
  let accLen = 0;

  const walk = (node: Node): void => {
    if (accLen > limit) return;
    for (let child = node.firstChild; child; child = child.nextSibling) {
      if (accLen > limit) return;
      if (child.nodeType === TEXT_NODE) {
        const val = (child.nodeValue ?? '').replace(/\s+/g, ' ');
        if (val) {
          parts.push(val);
          accLen += val.length;
        }
        continue;
      }
      if (child.nodeType !== ELEMENT_NODE) continue;
      const childEl = child as Element;
      const sub = memo?.get(childEl);
      if (sub) {
        if (sub.text) {
          parts.push(' ', sub.text);
          accLen += sub.text.length + 1;
        }
        continue;
      }
      if (anyCfOwnInDoc && isContextFlowOwnElement(childEl)) continue;
      const tag = childEl.tagName?.toLowerCase() ?? '';
      if (tag === 'script' || tag === 'style' || tag === 'noscript' || tag === 'template') continue;
      if (tag === 'br') {
        parts.push(' ');
        accLen += 1;
        continue;
      }
      if (isAtomicInlineElement(childEl, atomicMemo)) continue;
      walk(childEl);
    }
  };

  walk(el);
  const text = parts.join('').replace(/\s+/g, ' ').trim();
  const info: BoundedProseInfo = { len: text.length, cjk: isCjkDominant(text), text };
  memo?.set(el, info);
  return info;
}

export function parseInlineStyleProp(styleAttr: string, propName: string): string {
  if (!styleAttr) return '';
  const re = new RegExp(`(?:^|;)\\s*${propName}\\s*:\\s*([^;]+)`, 'i');
  const m = re.exec(styleAttr);
  return m ? m[1].trim().toLowerCase() : '';
}

export function isZeroPxValue(val: string): boolean {
  const cleaned = val.replace(/!important/gi, '').trim();
  return cleaned === '0' || cleaned === '0px';
}

export function detectDocumentHasLayout(doc: Document, candidates: ReadonlyArray<Element>): boolean {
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

export function isTinyClippedPreCssBox(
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

export function hasBoundedChildCount(el: Element, min: number, max: number): boolean {
  let count = 0;
  for (let ch = el.firstElementChild; ch; ch = ch.nextElementSibling) {
    count += 1;
    if (count > max) return false;
  }
  return count >= min;
}

export const COMPACT_METADATA_NOISE_RE =
  /^(?:\d+(?:[.,]\d+)?\s*[KMB]?\s*(?:views?|likes?|comments?|followers?|stars?|replies|points?)?|\d+\s*(?:min|mins|minute|minutes|sec|secs|hr|hrs|hour|hours|day|days|d|w|mo|yr|yrs)\b.*|.*\b(?:min\s+read|ago)\b|[vV]?\d+\.\d+(?:\.\d+)?|\$\s*\d+.*|new|live|exclusive|premium|sponsored|advertisement|ad)$/i;

export const UI_ACTION_NOISE_RE =
  /^(?:sign\s*in|sign\s*up|log\s*in|log\s*out|sign\s*out|subscribe(?:\s+now)?|register|continue|submit|cancel|close|back|next|previous|skip(?:,\s*create\s+an?\s+api\s+key)?|check\s+answer|read\s+more|learn\s+more|show\s+more|load\s+more|view\s+all|see\s+all|share|save|copy\s+link|reply|report|respect|like|follow|permalink|manage\s+cookies|cookie\s+preferences|privacy(?:\s+policy)?|terms(?:\s*(?:&|and)\s*conditions)?)$/i;

export const AUTHOR_OR_USER_MARKER_RE =
  /\b(?:author|byline|contributor|username|user[-_]?name|comment[-_]?author|coral-username|Comment-username|avatar)\b/i;

export const COMMENT_BODY_MARKER_RE =
  /\b(?:comment[-_]?(?:body|content|text)|coral-comment-(?:content|body)|HTMLContent[-_]root|discussion[-_]?(?:body|content|text)|o-comments)\b/i;

export function isLikelyAuthorOrUserLabel(
  el: Element,
  trimmed: string,
  selfAuthorMemo?: WeakMap<Element, boolean>,
): boolean {
  let curr: Element | null = el;
  for (let depth = 0; depth < 3 && curr; depth++) {
    let selfMatch = selfAuthorMemo?.get(curr);
    if (selfMatch === undefined) {
      selfMatch = false;
      const names = getFastAttrNames(curr);
      for (let i = 0; i < names.length; i++) {
        const n = names[i];
        if (n === 'class') {
          const cls = getFastClassName(curr);
          if (cls && AUTHOR_OR_USER_MARKER_RE.test(cls)) {
            selfMatch = true;
            break;
          }
        } else if (n === 'rel') {
          if ((curr.getAttribute?.('rel') ?? '').toLowerCase() === 'author') {
            selfMatch = true;
            break;
          }
        } else if (n === 'id' || n === 'data-testid') {
          const v = curr.getAttribute?.(n);
          if (v && AUTHOR_OR_USER_MARKER_RE.test(v)) {
            selfMatch = true;
            break;
          }
        }
      }
      selfAuthorMemo?.set(curr, selfMatch);
    }
    if (selfMatch) return true;
    if (trimmed.length <= 36 && curr.tagName?.toLowerCase() === 'a') {
      const href = curr.getAttribute?.('href') ?? '';
      if (/\/(?:author|byline|profile|user|people|stream)s?\//i.test(href)) return true;
    }
    curr = getParentOrShadowHost(curr);
  }
  return false;
}

export function hasBylineClassAncestor(el: Element): boolean {
  let curr: Element | null = el;
  for (let depth = 0; depth < 4 && curr; depth++) {
    const cls = (curr.getAttribute?.('class') ?? '').toLowerCase();
    if (cls.includes('byline') || cls.includes('author') || cls.includes('profile')) {
      return true;
    }
    curr = getParentOrShadowHost(curr);
  }
  return false;
}

export function getParentOrShadowHost(el: Element | null): Element | null {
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
  if (!root || typeof (root as Element).children === 'undefined') return [];
  const found: Array<ShadowRoot | Document> = [];
  const seen = new Set<ParentNode>();

  const walk = (parent: ParentNode): void => {
    let el = (parent as Element).firstElementChild;
    while (el) {
      if (!isContextFlowOwnElement(el)) {
        const sr = (el as HTMLElement).shadowRoot;
        if (sr && !seen.has(sr)) {
          seen.add(sr);
          found.push(sr);
          walk(sr);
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
              walk(subDoc);
            }
          } catch {
            // Cross-origin iframe is handled by its own content-script instance
          }
        }
        if (el.firstElementChild) {
          walk(el);
        }
      }
      el = el.nextElementSibling;
    }
  };

  if (
    typeof (root as ShadowRoot).host === 'object' &&
    (root as ShadowRoot).host !== null &&
    !isContextFlowOwnElement((root as ShadowRoot).host)
  ) {
    seen.add(root as ShadowRoot);
  }
  walk(root);
  return found;
}

const SINGLE_PASS_CANDIDATE_TAGS = new Set([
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
]);

const SINGLE_PASS_MATH_CLASS_RE =
  /(?:^|\s)(?:katex|katex-display|MathJax|MathJax_Display|MathJax_SVG|MathJax_SVG_Display|MathJax_CHTML|mjx-chtml|mjx-container)(?:\s|$)/;

export interface SinglePassDomInventory {
  rawNodes: Element[];
  hasStylesheets: boolean;
  anyMathInDoc: boolean;
  anyFormInputInDoc: boolean;
  anyArticleInDoc: boolean;
  anyLinkInDoc: boolean;
  anyCommentInDoc: boolean;
  anyCfOwnInDoc: boolean;
}

/**
 * 单次纯 DOM `firstElementChild/nextElementSibling` 前序遍历（零 CSS 选择器解析）：
 * 同步穿透开放 ShadowRoot 与同源门户 iframe，一次性收集全部候选块节点、样式表存在性、数学公式、表单控件、链接、评论容器与 `<article>` 标志。
 */
export function collectDomScanInventory(
  doc: Document,
  searchRoot: ParentNode,
): SinglePassDomInventory {
  const rawNodes: Element[] = [];
  let hasStylesheets = Boolean(doc.styleSheets && doc.styleSheets.length > 0);
  let anyMathInDoc = false;
  let anyFormInputInDoc = false;
  let anyArticleInDoc = false;
  let anyLinkInDoc = false;
  let anyCommentInDoc = false;
  let anyCfOwnInDoc = false;
  const seenRoots = new Set<ParentNode>([searchRoot]);

  const walk = (parent: ParentNode): void => {
    let el = (parent as Element).firstElementChild;
    while (el) {
      const rawTag = el.tagName;
      const names = getFastAttrNames(el);
      let isOwn = rawTag === 'CONTEXTFLOW-WEB-UI' || rawTag === 'contextflow-web-ui';
      let hasClass = false;
      let hasTestId = false;
      let hasId = false;
      let hasHref = false;
      let hasRel = false;
      let hasType = false;
      if (!isOwn && names.length > 0) {
        for (let i = 0; i < names.length; i++) {
          const n = names[i];
          if (n === 'class') hasClass = true;
          else if (n === 'data-testid') hasTestId = true;
          else if (n === 'id') hasId = true;
          else if (n === 'href') hasHref = true;
          else if (n === 'rel') hasRel = true;
          else if (n === 'type') hasType = true;
          else if (
            n === 'data-cf-injected' ||
            n === 'data-cf-host' ||
            n === 'data-contextflow-web' ||
            n === 'data-cf-gloss'
          ) {
            isOwn = true;
            break;
          }
        }
      }
      const cls = !isOwn && hasClass ? getFastClassName(el) : '';
      if (!isOwn && cls && /(?:^|\s)(?:cf-web-trans|cf-word-gloss)(?:\s|$)/.test(cls)) isOwn = true;
      const testId = !isOwn && hasTestId ? (el.getAttribute?.('data-testid') ?? '') : '';
      if (!isOwn && testId && testId.startsWith('cf-web-')) isOwn = true;

      if (isOwn) {
        anyCfOwnInDoc = true;
      } else {
        const tag = rawTag?.toLowerCase() ?? '';
        if (SINGLE_PASS_CANDIDATE_TAGS.has(tag) || testId === 'tweetText') rawNodes.push(el);
        if (!anyArticleInDoc && tag === 'article') anyArticleInDoc = true;
        if (!anyFormInputInDoc && (tag === 'input' || tag === 'textarea' || tag === 'select')) {
          anyFormInputInDoc = true;
        }
        if (!anyLinkInDoc && tag === 'a' && hasHref) anyLinkInDoc = true;
        if (!hasStylesheets) {
          if (tag === 'style' || (tag === 'link' && hasRel && el.getAttribute?.('rel')?.toLowerCase() === 'stylesheet')) {
            hasStylesheets = true;
          }
        }
        if (!anyMathInDoc) {
          if (
            tag === 'math' ||
            tag === 'mjx-container' ||
            (tag === 'script' && hasType && (el.getAttribute?.('type') ?? '').toLowerCase().startsWith('math/')) ||
            (cls && SINGLE_PASS_MATH_CLASS_RE.test(cls))
          ) {
            anyMathInDoc = true;
          }
        }
        if (!anyCommentInDoc) {
          if (
            (cls && COMMENT_BODY_MARKER_RE.test(cls)) ||
            (testId && COMMENT_BODY_MARKER_RE.test(testId)) ||
            (hasId && COMMENT_BODY_MARKER_RE.test(el.getAttribute?.('id') ?? ''))
          ) {
            anyCommentInDoc = true;
          }
        }

        const sr = (el as HTMLElement).shadowRoot;
        if (sr && !seenRoots.has(sr)) {
          seenRoots.add(sr);
          walk(sr);
        }
        if (tag === 'iframe') {
          try {
            const iframeEl = el as HTMLIFrameElement;
            const subWin = iframeEl.contentWindow as
              | (Window & { __CONTEXTFLOW_WEB_MOUNTED__?: boolean })
              | null;
            const subDoc = iframeEl.contentDocument;
            if (subDoc?.body && !seenRoots.has(subDoc) && !subWin?.__CONTEXTFLOW_WEB_MOUNTED__) {
              seenRoots.add(subDoc);
              walk(subDoc);
            }
          } catch {
            // Cross-origin iframe is handled by its own content-script instance
          }
        }

        if (el.firstElementChild) {
          walk(el);
        }
      }
      el = el.nextElementSibling;
    }
  };

  walk(searchRoot);
  return {
    rawNodes,
    hasStylesheets,
    anyMathInDoc,
    anyFormInputInDoc,
    anyArticleInDoc,
    anyLinkInDoc,
    anyCommentInDoc,
    anyCfOwnInDoc,
  };
}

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

export function isNonProseNoise(prose: string): boolean {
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
