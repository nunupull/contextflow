// ============================================================
// ContextFlow AI 网页精翻 — 现代 Web 应用界面小标签、目录卡片行与输入框占位符识别器
// 严格分离「长文阅读页（零导航/按钮干扰）」与「Web 应用工作台（Figma/Linear/Notion 等界面小标签）」
// ============================================================

import { getFastAttrNames, isContextFlowOwnElement } from './dom-masker';
import { shortHashSync } from './hash';
import {
  getParentOrShadowHost,
  isTinyClippedPreCssBox,
  isZeroPxValue,
  parseInlineStyleProp,
} from './selection-and-layout';
import { isCjkDominant } from './text';

const ELEMENT_NODE = 1;
const TEXT_NODE = 3;

export type BlockLayoutKind = 'prose' | 'compact-item' | 'micro-ui';
export type UiLabelTranslateMode = 'auto' | 'always' | 'off';

export interface TranslatablePlaceholder {
  id: string;
  element: HTMLInputElement | HTMLTextAreaElement;
  placeholderText: string;
  hash: string;
}

const UNICODE_LETTER_RE = /\p{L}/u;

/** 仅由纯数字、缩写计数、尺寸/百分比/单位、货币或版本号构成的不可译微元 */
const PURE_METRIC_OR_VERSION_RE =
  /^(?:\d+(?:[.,]\d+)?\s*[KMBkmb%x×]?|\d+(?:[.,]\d+)?\s*(?:px|em|rem|vw|vh|pt|ms|s|sec|secs|min|mins|hr|hrs|fps|hz|khz|kb|mb|gb|tb|dpi|ppi)|(?:\d+(?:[.,]\d+)?\s*[x×:]\s*\d+(?:[.,]\d+)?)|[vV]?\d+\.\d+(?:\.\d+)?(?:-[\w.]+)?|[$€£¥₩₹]\s*\d+[\d.,/a-z]*)$/i;

/** 相对时间或阅读时长元信息（如 `5 min read`、`2 hours ago`、`12:30 PM`） */
const TIME_META_RE =
  /^(?:\d+\s*(?:min|mins|minute|minutes|sec|secs|hr|hrs|hour|hours|day|days|d|w|mo|yr|yrs)\b.*|.*\b(?:min\s+read|ago)\b|\d{1,2}:\d{2}(?:\s*[AP]M)?)$/i;

/** 快捷键组合（如 `⌘K`、`Ctrl+K`、`Alt+A`、`Shift+Enter`、`Esc`、`F1`） */
const KEYBOARD_SHORTCUT_RE =
  /^(?:(?:(?:ctrl|cmd|command|alt|opt|option|shift|meta|win|super|[⌘⌥⇧⌃⊞])\s*[+\-]?\s*)+[\p{L}\p{N}↵⏎⌫⇥↑↓←→/\\.,;[\]-]+|esc|pgup|pgdn|f(?:[1-9]|1[0-2]))$/iu;

/** 纯大写技术格式、协议与单位缩写（区分大小写：保留 Title Case 如 `Free`、`File` 与多词标题 `ASCII art generator`） */
const ALL_CAPS_TECH_ACRONYM_RE =
  /^(?:SVG|PNG|JPG|JPEG|WEBP|GIF|AVIF|ICO|PDF|JSON|YAML|TOML|XML|HTML|CSS|SCSS|SASS|LESS|JS|TS|JSX|TSX|WASM|SQL|API|SDK|CLI|GUI|URL|URI|URN|SSH|SSL|TLS|TCP|UDP|DNS|HTTP|HTTPS|CORS|CSP|JWT|OAUTH|RGB|RGBA|HSL|HSLA|HEX|CMYK|SRGB|P3|FPS|BPM|HZ|KHZ|MHZ|GHZ|KB|MB|GB|TB|MS|PX|EM|REM|VW|VH|DPI|PPI|GPU|CPU|NPU|RAM|VRAM|SSD|DOM|SSR|CSR|SPA|PWA|SEO|ASO|GEO|UI|UX|AI|ML|LLM|OCR|IDE|PR|CI|CD|WIP|FAQ|ID|UUID|UTF-?8|ASCII|2D|3D|4K|8K|HD|HDR|OK)$/;

const FILE_OR_COLOR_OR_HANDLE_RE =
  /^(?:#[0-9a-f]{3,8}|@[A-Za-z0-9._-]+|[\w.-]+\.(?:tsx?|jsx?|mjs|cjs|css|scss|html|json|md|svg|png|jpe?g|webp|gif|pdf|zip|py|go|rs|sh)|https?:\/\/\S+|www\.\S+|mailto:\S+|\S+@\S+\.\S+|\/[\w./-]+)$/i;

/** 判断短文本是否为纯计数、尺寸、快捷键、颜色码或纯大写格式缩写等不可译微元 */
export function isNonTranslatableMicroToken(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return true;
  if (!UNICODE_LETTER_RE.test(trimmed)) return true;
  if (trimmed.length < 2 && /^[\x00-\x7F]+$/.test(trimmed)) return true;
  if (PURE_METRIC_OR_VERSION_RE.test(trimmed)) return true;
  if (TIME_META_RE.test(trimmed)) return true;
  if (KEYBOARD_SHORTCUT_RE.test(trimmed)) return true;
  if (ALL_CAPS_TECH_ACRONYM_RE.test(trimmed)) return true;
  if (FILE_OR_COLOR_OR_HANDLE_RE.test(trimmed)) return true;
  return false;
}

const CATALOG_MEDIA_TAGS = new Set(['img', 'svg', 'picture', 'canvas']);
const MEDIA_OR_SKIP_TAGS = new Set([
  'svg',
  'img',
  'picture',
  'canvas',
  'video',
  'audio',
  'script',
  'style',
  'noscript',
  'template',
]);

export interface CatalogScanMemo {
  rowResult: WeakMap<Element, boolean>;
  listResult: WeakMap<Element, boolean>;
  proseLeafAnc: WeakMap<Element, boolean>;
  proseAncNoLink: WeakMap<Element, boolean>;
  proseAncWithLink: WeakMap<Element, boolean>;
  anyCfOwnInDoc: boolean;
}

export function createCatalogScanMemo(anyCfOwnInDoc = true): CatalogScanMemo {
  return {
    rowResult: new WeakMap<Element, boolean>(),
    listResult: new WeakMap<Element, boolean>(),
    proseLeafAnc: new WeakMap<Element, boolean>(),
    proseAncNoLink: new WeakMap<Element, boolean>(),
    proseAncWithLink: new WeakMap<Element, boolean>(),
    anyCfOwnInDoc,
  };
}

/** 单次浅遍历同时统计媒体槽位、文本槽位数与总字符长度（零 querySelector 开销） */
function inspectCatalogRow(container: Element, anyCfOwnInDoc = true): {
  hasMedia: boolean;
  textSlots: number;
  proseLen: number;
} {
  let hasMedia = false;
  let textSlots = 0;
  let proseLen = 0;

  const walk = (el: Element, depth: number): void => {
    if (proseLen > 245 || depth > 6) return;
    if (anyCfOwnInDoc && isContextFlowOwnElement(el)) return;
    const tag = el.tagName?.toLowerCase() ?? '';
    if (CATALOG_MEDIA_TAGS.has(tag)) {
      hasMedia = true;
      return;
    }
    if (
      !hasMedia &&
      (typeof el.hasAttributes !== 'function' || el.hasAttributes()) &&
      el.getAttribute?.('role')?.toLowerCase() === 'img'
    ) {
      hasMedia = true;
      return;
    }
    if (MEDIA_OR_SKIP_TAGS.has(tag)) return;

    let directText = false;
    for (let n = el.firstChild; n; n = n.nextSibling) {
      if (n.nodeType === TEXT_NODE) {
        const val = (n.nodeValue ?? '').trim();
        if (val) {
          proseLen += val.length + 1;
          if (/[\p{L}\p{N}]/u.test(val)) {
            directText = true;
          }
        }
      }
    }
    if (directText && textSlots < 3) {
      textSlots += 1;
    }

    for (let ch = el.firstElementChild; ch; ch = ch.nextElementSibling) {
      walk(ch, depth + 1);
      if (proseLen > 245) return;
    }
  };

  walk(container, 0);
  return { hasMedia, textSlots, proseLen };
}

/**
 * 判断交互容器（如 `role="option"`、`role="menuitem"`、`<button>`、`<li>`）是否为多槽位目录/插件卡片行
 * （含图标/缩略图 + 至少 2 个独立文本槽位，如 `Chart builder` + `By Figma` 或 `Screen Mockup` + `1.1k`），
 * 从而将其与紧凑单文本操作按钮（如 `Back`、`Continue`、`Tools` 选项卡）严格区分。
 */
export function isCatalogInteractiveRowContainer(
  el: Element,
  memo?: CatalogScanMemo,
): boolean {
  if (!el) return false;
  if (memo) {
    const cached = memo.rowResult.get(el);
    if (cached !== undefined) return cached;
  }
  const info = inspectCatalogRow(el, memo ? memo.anyCfOwnInDoc : true);
  const res = info.hasMedia && info.textSlots >= 2 && info.proseLen >= 6 && info.proseLen <= 240;
  memo?.rowResult.set(el, res);
  return res;
}

const CATALOG_LIST_PARENT_TAGS = new Set([
  'ul',
  'ol',
  'div',
  'section',
  'aside',
  'main',
]);

const CATALOG_LIST_ROLES = new Set(['list', 'listbox', 'grid', 'menu', 'tabpanel', 'group']);

function isCatalogListContainer(listEl: Element, rowEl: Element, memo?: CatalogScanMemo): boolean {
  if (memo) {
    const cached = memo.listResult.get(listEl);
    if (cached !== undefined) return cached;
  }
  const listTag = listEl.tagName?.toLowerCase() ?? '';
  const listRole = listEl.getAttribute?.('role')?.trim().toLowerCase() ?? '';
  if (!CATALOG_LIST_PARENT_TAGS.has(listTag) && !CATALOG_LIST_ROLES.has(listRole)) {
    memo?.listResult.set(listEl, false);
    return false;
  }
  const rowTag = rowEl.tagName;
  const rowRole = rowEl.getAttribute?.('role') ?? '';
  let matchingRows = 0;
  let scanned = 0;
  for (let sib = listEl.firstElementChild; sib && scanned < 24; sib = sib.nextElementSibling) {
    scanned += 1;
    if (sib.tagName !== rowTag) continue;
    if (rowRole && (sib.getAttribute?.('role') ?? '') !== rowRole) continue;
    if (isCatalogInteractiveRowContainer(sib, memo)) {
      matchingRows += 1;
      if (matchingRows >= 2) {
        memo?.listResult.set(listEl, true);
        return true;
      }
    }
  }
  memo?.listResult.set(listEl, false);
  return false;
}

/**
 * 识别插件/工具/模板目录列表中的主条目名称（即使在关闭 UI 小标签的默认模式下也予以翻译）：
 * 如 Figma 工具列表中的 `Chart builder`、`Grainy airbrush`、`Screen Mockup`、`Glyphs` 等。
 */
export function isStructuredCatalogItemBlock(
  el: Element,
  prose: string,
  guards: {
    isUiActionNoise: (trimmed: string) => boolean;
    isCompactMetadataNoise: (trimmed: string) => boolean;
    isLikelyAuthorOrUser: (el: Element, trimmed: string) => boolean;
  },
  memo?: CatalogScanMemo,
): boolean {
  const trimmed = prose.trim();
  if (trimmed.length < 4 || trimmed.length > 80) return false;
  if (isNonTranslatableMicroToken(trimmed)) return false;
  if (guards.isUiActionNoise(trimmed) || guards.isCompactMetadataNoise(trimmed)) return false;
  if (guards.isLikelyAuthorOrUser(el, trimmed)) return false;
  // 默认非 UI 小标签模式下跳过纯 `By <Author>` 署名行，将其留给 UI 小标签模式处理
  if (/^by\s+\S+/i.test(trimmed) && trimmed.length <= 28) return false;

  let rowEl: Element | null = el.parentElement;
  for (let depth = 0; depth < 4 && rowEl; depth++) {
    if (isCatalogInteractiveRowContainer(rowEl, memo)) {
      const listEl = rowEl.parentElement;
      if (listEl && isCatalogListContainer(listEl, rowEl, memo)) {
        return true;
      }
    }
    rowEl = rowEl.parentElement;
  }

  return false;
}

const INLINE_PROSE_LEAF_ANCESTOR_TAGS = new Set([
  'p',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'figcaption',
]);

export function hasProseLeafAncestor(el: Element, memo?: CatalogScanMemo): boolean {
  const cache = memo?.proseLeafAnc;
  const check = (curr: Element | null): boolean => {
    if (!curr) return false;
    const hit = cache?.get(curr);
    if (hit !== undefined) return hit;
    const matched =
      INLINE_PROSE_LEAF_ANCESTOR_TAGS.has(curr.tagName?.toLowerCase() ?? '') ||
      check(curr.parentElement);
    cache?.set(curr, matched);
    return matched;
  };
  return check(el.parentElement);
}

const MICRO_UI_CONTROL_ROLES = new Set([
  'tab',
  'tablist',
  'toolbar',
  'menubar',
  'menuitem',
  'option',
]);

export function hasMicroUiControlAncestor(el: Element): boolean {
  let curr: Element | null = el;
  while (curr) {
    const tag = curr.tagName?.toLowerCase() ?? '';
    if (tag === 'button' || tag === 'nav') return true;
    if (typeof curr.hasAttributes !== 'function' || curr.hasAttributes()) {
      const role = curr.getAttribute?.('role')?.trim().toLowerCase() ?? '';
      if (role && MICRO_UI_CONTROL_ROLES.has(role)) return true;
    }
    curr = curr.parentElement;
  }
  return false;
}

const PROSE_ANCESTOR_FOR_SPAN_TAGS = new Set([
  'p',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'figcaption',
  'blockquote',
]);

function hasProseOrAnchorAncestor(
  el: Element,
  blockLinks: boolean,
  memo?: CatalogScanMemo,
): boolean {
  const cache = memo ? (blockLinks ? memo.proseAncWithLink : memo.proseAncNoLink) : undefined;
  const check = (curr: Element | null): boolean => {
    if (!curr) return false;
    const hit = cache?.get(curr);
    if (hit !== undefined) return hit;
    const tag = curr.tagName?.toLowerCase() ?? '';
    if (PROSE_ANCESTOR_FOR_SPAN_TAGS.has(tag)) {
      cache?.set(curr, true);
      return true;
    }
    if (blockLinks && tag === 'a' && curr.hasAttribute?.('href')) {
      cache?.set(curr, true);
      return true;
    }
    const res = check(curr.parentElement);
    cache?.set(curr, res);
    return res;
  };
  return check(el.parentElement);
}

/** 返回 0=非叶标签, 1=仅 UI 小标签模式命中, 2=默认目录模式与 UI 模式同时命中 */
export function classifyUiLabelLeafSpan(
  spanEl: Element,
  memo?: CatalogScanMemo,
  precomputedText?: string,
): 0 | 1 | 2 {
  if (hasProseOrAnchorAncestor(spanEl, false, memo)) return 0;

  const text = precomputedText ?? (spanEl.textContent ?? '').replace(/\s+/g, ' ').trim();
  if (text.length < 2 || text.length > 80 || !UNICODE_LETTER_RE.test(text)) return 0;

  const parent = spanEl.parentElement;
  if (parent) {
    for (let sib = parent.firstChild; sib; sib = sib.nextSibling) {
      if (sib !== spanEl && sib.nodeType === TEXT_NODE && UNICODE_LETTER_RE.test(sib.nodeValue ?? '')) {
        return 0;
      }
    }
  }

  const anyCfOwn = memo ? memo.anyCfOwnInDoc : true;
  for (let ch = spanEl.firstElementChild; ch; ch = ch.nextElementSibling) {
    const cTag = ch.tagName?.toLowerCase() ?? '';
    if (MEDIA_OR_SKIP_TAGS.has(cTag) || (anyCfOwn && isContextFlowOwnElement(ch))) continue;
    if (UNICODE_LETTER_RE.test(ch.textContent ?? '')) return 0;
  }

  if (!hasProseOrAnchorAncestor(spanEl, true, memo)) {
    let curr: Element | null = parent;
    for (let depth = 0; depth < 4 && curr; depth++) {
      if (isCatalogInteractiveRowContainer(curr, memo)) return 2;
      curr = curr.parentElement;
    }
  }
  return 1;
}

export function isUiLabelLeafSpan(
  spanEl: Element,
  allowUiOrCatalog: boolean,
  includeUiLabels: boolean,
  memo?: CatalogScanMemo,
): boolean {
  if (!allowUiOrCatalog) return false;
  const kind = classifyUiLabelLeafSpan(spanEl, memo);
  return includeUiLabels ? kind >= 1 : kind === 2;
}

/** UI 小标签模式下判断短文本是否为可译的界面导航、选项卡、筛选器、徽标或插件项 */
export function isCompactUiLabelCandidate(prose: string): boolean {
  const trimmed = prose.trim();
  if (trimmed.length < 2 || trimmed.length > 64) return false;
  if (isNonTranslatableMicroToken(trimmed)) return false;

  if (isCjkDominant(trimmed)) {
    return trimmed.length >= 2 && trimmed.length <= 36;
  }

  const words = trimmed.split(/\s+/).filter(Boolean);
  if (words.length < 1 || words.length > 10) return false;
  const alphaWords = trimmed.match(/[\p{L}]{2,}/gu) ?? [];
  return alphaWords.length >= 1;
}

function findClosestRailControl(el: Element): Element {
  let curr: Element | null = el;
  for (let depth = 0; depth < 4 && curr; depth++) {
    const tag = curr.tagName?.toLowerCase() ?? '';
    if (tag === 'button' || tag === 'a') return curr;
    if (curr.getAttribute?.('role')?.trim().toLowerCase() === 'tab') return curr;
    curr = curr.parentElement;
  }
  return el;
}

function hasShallowIconChild(el: Element, depth = 0): boolean {
  if (depth > 2) return false;
  for (let ch = el.firstElementChild; ch; ch = ch.nextElementSibling) {
    const tag = ch.tagName?.toLowerCase() ?? '';
    if (tag === 'svg' || tag === 'img') return true;
    if (depth < 2 && hasShallowIconChild(ch, depth + 1)) return true;
  }
  return false;
}

function hasRailContainerAncestor(el: Element): boolean {
  let curr = el.parentElement;
  for (let depth = 0; depth < 4 && curr; depth++) {
    const tag = curr.tagName?.toLowerCase() ?? '';
    if (tag === 'nav' || tag === 'aside') return true;
    if (curr.getAttribute?.('role')?.trim().toLowerCase() === 'tablist') return true;
    curr = curr.parentElement;
  }
  return false;
}

/** 检测窄幅纵向图标+文字侧边栏选项卡（如 Figma 左侧 52px 的 `File / Agents / Assets / Tools / Variables`） */
export function detectIsNarrowVerticalRail(
  el: Element,
  doc: Document,
  hasLayoutEngine: boolean,
  proseLen: number,
  hasStylesheets = true,
): boolean {
  if (proseLen > 16) return false;

  const ctrl = findClosestRailControl(el);
  if (!hasShallowIconChild(ctrl)) return false;

  const view = doc.defaultView;
  let isColumnFlex = false;
  const styleAttr = (ctrl.getAttribute?.('style') ?? '').toLowerCase();
  if (/flex-direction\s*:\s*column/.test(styleAttr)) {
    isColumnFlex = true;
  } else if (hasStylesheets && view && typeof view.getComputedStyle === 'function') {
    try {
      const cs = view.getComputedStyle(ctrl);
      if (cs?.flexDirection === 'column') {
        isColumnFlex = true;
      }
    } catch {
      // ignore detached element
    }
  }

  if (hasLayoutEngine && typeof ctrl.getBoundingClientRect === 'function') {
    const rect = ctrl.getBoundingClientRect();
    if (rect.width > 0 && rect.width <= 84) {
      return isColumnFlex || rect.height >= 42;
    }
    if (rect.width > 84) {
      return false;
    }
  }

  const role = ctrl.getAttribute?.('role')?.trim().toLowerCase() ?? '';
  return isColumnFlex && (role === 'tab' || hasRailContainerAncestor(ctrl));
}

const MATH_GUARD_SELECTOR =
  'math, mjx-container, .katex, .katex-display, .MathJax, .MathJax_Display, script[type^="math/"]';

const PROSE_PARAGRAPH_TAGS = new Set(['p', 'blockquote', 'dd', 'figcaption', 'li']);

/**
 * 零配置工作台感知（Auto UI-Label Sensing）：
 * 当页面没有 `<article>`、没有数学公式且不存在长正文段落（>= 65 英文 / 32 CJK 字符），
 * 说明当前是 Figma / Linear / Notion 类 Web 应用工作台而非长文阅读页，自动开启界面小标签翻译。
 */
export function shouldAutoEnableUiLabels(
  doc: Document,
  baseBlocks: ReadonlyArray<{ plainText: string; tagName: string; layoutKind?: BlockLayoutKind }>,
  root?: ParentNode | null,
  precomputedFlags?: { anyArticleInDoc?: boolean; anyMathInDoc?: boolean },
): boolean {
  const searchRoot = root ?? doc.body ?? doc.documentElement;
  if (!searchRoot || typeof searchRoot.querySelector !== 'function') {
    return false;
  }

  if (precomputedFlags?.anyArticleInDoc !== undefined) {
    if (precomputedFlags.anyArticleInDoc) return false;
  } else if (searchRoot.querySelector('article')) {
    return false;
  }

  if (precomputedFlags?.anyMathInDoc !== undefined) {
    if (precomputedFlags.anyMathInDoc) return false;
  } else if (searchRoot.querySelector(MATH_GUARD_SELECTOR)) {
    return false;
  }

  let paragraphProseChars = 0;
  for (let i = 0; i < baseBlocks.length; i++) {
    const b = baseBlocks[i];
    if (b.layoutKind === 'compact-item' || b.layoutKind === 'micro-ui') continue;
    const len = b.plainText.length;
    const longThreshold = isCjkDominant(b.plainText) ? 32 : 65;
    if (len >= longThreshold) {
      return false;
    }
    if (PROSE_PARAGRAPH_TAGS.has(b.tagName)) {
      paragraphProseChars += len;
      if (paragraphProseChars >= 140) {
        return false;
      }
    }
  }

  return true;
}

function isNodeSelfVisible(
  curr: HTMLElement,
  isTarget: boolean,
  doc: Document,
  hasStylesheets: boolean,
): boolean {
  const names = getFastAttrNames(curr);
  for (let i = 0; i < names.length; i++) {
    const n = names[i];
    if (n === 'hidden') return false;
    if (isTarget && n === 'aria-hidden') {
      if (curr.getAttribute?.('aria-hidden')?.trim().toLowerCase() === 'true') return false;
    } else if (n === 'style') {
      const styleAttr = curr.getAttribute?.('style') ?? '';
      if (styleAttr) {
        const lowStyle = styleAttr.toLowerCase();
        if (
          lowStyle.includes('none') ||
          lowStyle.includes('hidden') ||
          lowStyle.includes('collapse') ||
          lowStyle.includes('clip') ||
          lowStyle.includes('width') ||
          lowStyle.includes('height')
        ) {
          const inlineDisplay = parseInlineStyleProp(lowStyle, 'display');
          if (inlineDisplay === 'none') return false;
          const inlineVisibility = parseInlineStyleProp(lowStyle, 'visibility');
          if (inlineVisibility === 'hidden' || inlineVisibility === 'collapse') return false;
          const inlineW = parseInlineStyleProp(lowStyle, 'width');
          const inlineH = parseInlineStyleProp(lowStyle, 'height');
          const inlineOverflow = parseInlineStyleProp(lowStyle, 'overflow');
          const inlineClip = parseInlineStyleProp(lowStyle, 'clip');
          if (isTinyClippedPreCssBox(inlineW, inlineH, inlineOverflow, inlineClip)) return false;
          if (isTarget && (isZeroPxValue(inlineW) || isZeroPxValue(inlineH))) return false;
        }
      }
    }
  }

  if (hasStylesheets) {
    const view = curr.ownerDocument?.defaultView ?? doc.defaultView;
    if (view && typeof view.getComputedStyle === 'function') {
      try {
        const cs = view.getComputedStyle(curr);
        if (cs) {
          if (cs.display === 'none' || cs.visibility === 'hidden' || cs.visibility === 'collapse') {
            return false;
          }
          if (isTarget && cs.opacity === '0') {
            return false;
          }
        }
      } catch {
        // ignore detached style query
      }
    }
  }

  return true;
}

export function isElementVisible(
  el: HTMLElement,
  doc: Document,
  hasLayoutEngine: boolean,
  ancestorVisMemo?: WeakMap<Element, boolean>,
  hasStylesheets = true,
): boolean {
  const checkAncestorChain = (node: HTMLElement | null): boolean => {
    if (!node || node.nodeType !== ELEMENT_NODE) return true;
    if (ancestorVisMemo) {
      const cached = ancestorVisMemo.get(node);
      if (cached !== undefined) return cached;
    }
    const selfOk = isNodeSelfVisible(node, false, doc, hasStylesheets);
    if (!selfOk) {
      ancestorVisMemo?.set(node, false);
      return false;
    }
    const parent = getParentOrShadowHost(node) as HTMLElement | null;
    const ok = checkAncestorChain(parent);
    ancestorVisMemo?.set(node, ok);
    return ok;
  };

  if (!isNodeSelfVisible(el, true, doc, hasStylesheets)) {
    return false;
  }
  const parent = getParentOrShadowHost(el) as HTMLElement | null;
  if (!checkAncestorChain(parent)) {
    return false;
  }

  if (hasLayoutEngine && typeof el.getBoundingClientRect === 'function') {
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 && rect.height <= 0) {
      return false;
    }
  }

  return true;
}

const NON_TEXT_INPUT_TYPES = new Set([
  'hidden',
  'password',
  'file',
  'color',
  'range',
  'date',
  'datetime-local',
  'month',
  'week',
  'time',
  'checkbox',
  'radio',
  'submit',
  'reset',
  'button',
  'image',
]);

/**
 * 扫描可见搜索框与输入框的 `placeholder` 提示文案（如 `Search all tools`），
 * 严禁触碰密码框、隐藏域、扩展自身 UI 与已为目标语种的占位符。
 */
export function scanTranslatablePlaceholdersWithHelpers(
  doc: Document,
  options: {
    targetLang?: string;
    root?: ParentNode | null;
    collectSubroots: (root?: ParentNode | null) => Array<ShadowRoot | Document>;
    computeTargetDensity: (text: string, targetLang: string) => number;
    isVisible: (el: HTMLElement, doc: Document, hasLayoutEngine: boolean) => boolean;
    detectHasLayout: (doc: Document, candidates: ReadonlyArray<Element>) => boolean;
  },
): TranslatablePlaceholder[] {
  const targetLang = options.targetLang ?? 'zh-CN';
  const searchRoot = options.root ?? doc.body ?? doc.documentElement;
  if (!searchRoot || typeof (searchRoot as Element).children === 'undefined') {
    return [];
  }

  // 单次纯 DOM 遍历收集所有带 placeholder 的 input/textarea（穿透开放 ShadowRoot 与同源 iframe，零 querySelectorAll）
  const rawInputs: Array<HTMLInputElement | HTMLTextAreaElement> = [];
  const seenRoots = new Set<ParentNode>([searchRoot]);
  const walkInputs = (parent: ParentNode): void => {
    let el = (parent as Element).firstElementChild;
    while (el) {
      const rawTag = el.tagName;
      if (rawTag === 'CONTEXTFLOW-WEB-UI' || rawTag === 'contextflow-web-ui') {
        el = el.nextElementSibling;
        continue;
      }
      const hasAttrs = typeof el.hasAttributes !== 'function' || el.hasAttributes();
      if (hasAttrs && el.hasAttribute?.('data-cf-host')) {
        el = el.nextElementSibling;
        continue;
      }
      const tag = rawTag?.toLowerCase() ?? '';
      if (
        (tag === 'input' || tag === 'textarea') &&
        hasAttrs &&
        (el.hasAttribute('placeholder') || el.hasAttribute('data-cf-orig-placeholder'))
      ) {
        rawInputs.push(el as HTMLInputElement | HTMLTextAreaElement);
      }
      const sr = (el as HTMLElement).shadowRoot;
      if (sr && !seenRoots.has(sr)) {
        seenRoots.add(sr);
        walkInputs(sr);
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
            walkInputs(subDoc);
          }
        } catch {
          // Cross-origin iframe
        }
      }
      if (el.firstElementChild) {
        walkInputs(el);
      }
      el = el.nextElementSibling;
    }
  };
  walkInputs(searchRoot);
  if (rawInputs.length === 0) return [];

  const hasLayoutEngine = options.detectHasLayout(doc, rawInputs);
  const results: TranslatablePlaceholder[] = [];
  const seen = new Set<Element>();

  const hasNoTranslateAncestor = (node: Element): boolean => {
    let curr: Element | null = node;
    while (curr) {
      if (isContextFlowOwnElement(curr)) return true;
      const cls = curr.getAttribute?.('class');
      if (
        curr.hasAttribute?.('data-cf-host') ||
        curr.hasAttribute?.('data-no-translate') ||
        curr.getAttribute?.('translate')?.trim().toLowerCase() === 'no' ||
        (cls && /(?:^|\s)notranslate(?:\s|$)/.test(cls))
      ) {
        return true;
      }
      curr = curr.parentElement;
    }
    return false;
  };

  for (let i = 0; i < rawInputs.length; i++) {
    const el = rawInputs[i];
    if (!el || seen.has(el)) continue;
    seen.add(el);

    if (isContextFlowOwnElement(el) || hasNoTranslateAncestor(el)) {
      continue;
    }
    if (el.tagName?.toLowerCase() === 'input') {
      const inputType = (el.getAttribute('type') ?? 'text').trim().toLowerCase();
      if (NON_TEXT_INPUT_TYPES.has(inputType)) continue;
    }
    if (!options.isVisible(el, doc, hasLayoutEngine)) continue;

    const origPlaceholder = (
      el.getAttribute('data-cf-orig-placeholder') ??
      el.getAttribute('placeholder') ??
      ''
    )
      .replace(/\s+/g, ' ')
      .trim();

    if (origPlaceholder.length < 2 || origPlaceholder.length > 96) continue;
    if (isNonTranslatableMicroToken(origPlaceholder)) continue;
    if (options.computeTargetDensity(origPlaceholder, targetLang) > 0.72) continue;

    results.push({
      id: `ph${results.length}`,
      element: el,
      placeholderText: origPlaceholder,
      hash: shortHashSync(`placeholder:${origPlaceholder}`, 14),
    });
  }

  return results;
}
