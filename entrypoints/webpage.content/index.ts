// ============================================================
// ContextFlow AI 网页精翻 — 网页双语 DOM 注入引擎、零遮挡微胶囊、点词权威词典与划词精翻
// 铁律：
// 1. < 1ms 同步 sendResponse({ ok: true, state }) + return false，彻底根除 message port closed！
// 2. window.__CONTEXTFLOW_WEB_MOUNTED__ 幂等重入守卫，支持未刷新旧标签页热注入零副作用！
// 3. 100% 纯 DOM API 构造，零不安全 DOM 注入点，100% 通过严格 CSP require-trusted-types-for 'script'！
// ============================================================

import './style.css';
import {
  buildWordLookupPayload,
  collectAccessibleSubroots,
  collectOpenShadowRoots,
  computeNonOccludingDictCardPosition,
  createHoverPrewarmController,
  extractCleanSelectionText,
  extractConciseWordGloss,
  extractPageSemanticSkeleton,
  extractSurroundingSentence,
  extractWordAtOffset,
  normalizeLookupWord,
  reconstructTranslatedDom,
  routeExpertHeuristic,
  scanTranslatableBlocks,
  serializeParagraphWithMasks,
  unwrapOrphanInlineProseRuns,
  wrapOrphanInlineProseRuns,
  type TranslatableBlock,
} from '../../src/core';
import {
  createDefaultSettings,
  getActiveLlmProfile,
  isDomainInList,
  isLlmProfileConfigured,
  isRtlLanguage,
  normalizeHostname,
  normalizeLanguageCode,
} from '../../src/shared/constants';
import {
  isBackgroundToClientMessage,
  sendRuntimeMessage,
  type ContentCommandAck,
} from '../../src/shared/messages';
import type {
  DictionaryEntry,
  DictionaryTriggerMode,
  SemanticDigest,
  WebpageDisplayMode,
  WebpageThemePreset,
  WebpageTranslatePhase,
  WebpageTranslateState,
  WebRefineSettings,
  WordTraceStyle,
  WordbookContextSnapshot,
  WordbookEntry,
} from '../../src/shared/types';

declare global {
  interface Window {
    __CONTEXTFLOW_WEB_MOUNTED__?: boolean;
  }
}

const IGNORED_CLICK_ANCESTOR_SELECTOR =
  'a[href], button, input, textarea, select, option, label, summary, [role="button"], [role="link"], [role="tab"], [role="menuitem"], [contenteditable="true"], pre, code, kbd, samp, video, audio, img, svg, canvas, nav';

/**
 * 注入到开放 ShadowRoot（如 FT Coral 评论区 #coral_thread.shadowRoot）内部的轻量隔离样式表。
 * 严格遵守 100% px / em 单位（零 r-e-m）与纯 textContent 挂载（零不安全 DOM 写入）。
 */
const SHADOW_ROOT_BILINGUAL_CSS = `
[data-cf-translated="1"] {
  -webkit-line-clamp: unset !important;
  line-clamp: unset !important;
}
font.cf-web-trans[data-cf-injected="1"] {
  display: block;
  box-sizing: border-box;
  margin-top: 6px;
  margin-bottom: 2px;
  font-size: calc(0.96em * var(--cf-font-scale, 1));
  line-height: 1.68;
  font-weight: normal;
  letter-spacing: 0.01em;
  color: inherit;
  opacity: 0.92;
  word-break: break-word;
  overflow-wrap: break-word;
  unicode-bidi: plaintext;
}
font.cf-web-trans[data-cf-injected="1"][data-cf-block-theme="classic-line"],
font.cf-web-trans[data-cf-injected="1"]:not([data-cf-block-theme]) {
  border-left: 3px solid rgba(14, 165, 233, 0.72);
  padding-left: 10px;
}
font.cf-web-trans[data-cf-injected="1"][data-cf-block-theme="immersive-clean"] {
  border: none;
  padding-left: 0px;
}
font.cf-web-trans[data-cf-injected="1"][data-cf-block-theme="dashed-underline"] {
  border-left: none;
  padding-left: 0px;
  padding-bottom: 3px;
  border-bottom: 1px dashed rgba(14, 165, 233, 0.48);
}
font.cf-web-trans[data-cf-injected="1"][data-cf-block-theme="learning-blur"] {
  border-left: 3px solid rgba(20, 184, 166, 0.55);
  padding-left: 10px;
  filter: blur(5px);
  opacity: 0.72;
  cursor: pointer;
}
font.cf-web-trans[data-cf-injected="1"][data-cf-block-theme="learning-blur"]:hover {
  filter: blur(0px);
  opacity: 0.96;
}
[data-cf-translated="1"][data-cf-block-mode="translation-only"] {
  font-size: 0px !important;
  line-height: 0 !important;
  color: transparent !important;
}
[data-cf-translated="1"][data-cf-block-mode="translation-only"] > :not(.cf-web-trans),
[data-cf-translated="1"][data-cf-block-mode="translation-only"] .cf-word-trace[data-cf-trace="1"] {
  display: none !important;
}
[data-cf-translated="1"][data-cf-block-mode="translation-only"] > font.cf-web-trans[data-cf-injected="1"] {
  font-size: calc(var(--cf-host-fs, 16px) * var(--cf-font-scale, 1)) !important;
  line-height: var(--cf-host-lh, 1.68) !important;
  color: var(--cf-host-color, #1e293b) !important;
  margin-top: 0px !important;
  border: none !important;
  padding-left: 0px !important;
  filter: none !important;
  opacity: 1 !important;
}
font.cf-web-trans[data-cf-injected="1"] a {
  color: #0284c7;
  text-decoration: underline;
}
.cf-word-trace[data-cf-trace="1"] {
  display: inline;
  border-bottom: 1.5px dashed rgba(14, 165, 233, 0.65);
  padding-bottom: 1px;
  border-radius: 2px;
  cursor: pointer;
}
.cf-word-gloss[data-cf-gloss="1"] {
  display: inline-block;
  box-sizing: border-box;
  margin: 0px 2px 0px 3px;
  padding: 1px 5px;
  border-radius: 4px;
  font-size: 0.76em;
  line-height: 1.3;
  font-weight: 500;
  font-style: normal;
  user-select: none;
  -webkit-user-select: none;
  white-space: nowrap;
  color: #0369a1;
  background: rgba(14, 165, 233, 0.12);
  border: 1px solid rgba(14, 165, 233, 0.28);
}
.cf-word-trace[data-cf-trace="1"][data-cf-surface="dark"] > .cf-word-gloss[data-cf-gloss="1"] {
  color: #7dd3fc;
  background: rgba(56, 189, 248, 0.16);
  border: 1px solid rgba(56, 189, 248, 0.34);
}
`;

function ensureShadowRootBilingualStyle(nodeInTree: Node): void {
  const root = nodeInTree.getRootNode?.();
  if (!root || root === document) {
    return;
  }
  const ownerDoc = nodeInTree.ownerDocument ?? document;
  if (typeof (root as ShadowRoot).host !== 'undefined') {
    const sr = root as ShadowRoot;
    if (sr.querySelector('style[data-cf-shadow-style="1"]')) {
      return;
    }
    const styleEl = ownerDoc.createElement('style');
    styleEl.setAttribute('data-cf-shadow-style', '1');
    styleEl.textContent = SHADOW_ROOT_BILINGUAL_CSS;
    sr.appendChild(styleEl);
    return;
  }
  if (root.nodeType === 9 && root !== document) {
    const subDoc = root as Document;
    if (subDoc.querySelector('style[data-cf-shadow-style="1"]')) {
      return;
    }
    const styleEl = subDoc.createElement('style');
    styleEl.setAttribute('data-cf-shadow-style', '1');
    styleEl.textContent = SHADOW_ROOT_BILINGUAL_CSS;
    (subDoc.head ?? subDoc.body ?? subDoc.documentElement)?.appendChild(styleEl);
  }
}

function getComposedEventElement(e: Event): Element | null {
  const path = typeof e.composedPath === 'function' ? e.composedPath() : [];
  for (const item of path) {
    if (item && typeof (item as Node).nodeType === 'number') {
      if ((item as Node).nodeType === 1) {
        return item as Element;
      }
      if ((item as Node).parentElement) {
        return (item as Node).parentElement;
      }
    }
  }
  const raw = e.target as Node | null;
  if (!raw) return null;
  return raw.nodeType === 1 ? (raw as Element) : raw.parentElement;
}

interface CaretPointHit {
  textNode: Text;
  offset: number;
}

interface WordClickHitResult {
  word: string;
  rawWord: string;
  wordRange: Range;
  wordRect: DOMRect;
  existingTraceEl?: HTMLElement | null;
  sentence: string;
  sentenceTranslation?: string;
}

function detectHostSurfaceFromTextColor(hostEl: Element | null): 'light' | 'dark' {
  if (typeof window === 'undefined' || typeof window.getComputedStyle !== 'function') {
    return 'light';
  }
  let curr: Element | null = hostEl;
  while (curr && curr.nodeType === 1) {
    try {
      const colorStr = window.getComputedStyle(curr).color || '';
      const rgbMatch =
        /rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})(?:\s*,\s*([0-9.]+))?\s*\)/i.exec(
          colorStr,
        );
      if (rgbMatch) {
        const alpha = rgbMatch[4] !== undefined ? Number.parseFloat(rgbMatch[4]) : 1;
        if (alpha > 0.05) {
          const r = Number.parseInt(rgbMatch[1], 10);
          const g = Number.parseInt(rgbMatch[2], 10);
          const b = Number.parseInt(rgbMatch[3], 10);
          const luminance = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
          return luminance > 0.58 ? 'dark' : 'light';
        }
      }
    } catch {
      // ignore detached node computed style errors
    }
    curr = curr.parentElement;
  }
  return 'light';
}

function findPrimaryWordTextNodeInTrace(traceEl: Element): Text | null {
  for (let i = 0; i < traceEl.childNodes.length; i++) {
    const child = traceEl.childNodes[i];
    if (child.nodeType === 3 && (child.nodeValue ?? '').length > 0) {
      return child as Text;
    }
  }
  for (let i = 0; i < traceEl.childNodes.length; i++) {
    const child = traceEl.childNodes[i];
    if (child.nodeType === 1 && !(child as Element).hasAttribute('data-cf-gloss')) {
      const nested = findPrimaryWordTextNodeInTrace(child as Element);
      if (nested) return nested;
    }
  }
  return null;
}

function applyOrUpdateWordTrace(params: {
  word: string;
  range: Range;
  existingTrace?: HTMLElement | null;
  gloss: string;
  traceStyle: WordTraceStyle;
  isContextual?: boolean;
}): HTMLElement | null {
  const trimmedGloss = params.gloss.trim();
  if (!trimmedGloss) return params.existingTrace ?? null;

  let targetTrace: HTMLElement | null =
    params.existingTrace && params.existingTrace.isConnected ? params.existingTrace : null;

  if (!targetTrace && params.range.startContainer.nodeType === 3) {
    const parentTrace = (params.range.startContainer as Text).parentElement?.closest?.(
      '[data-cf-trace="1"]',
    ) as HTMLElement | null;
    if (parentTrace && parentTrace.isConnected) {
      targetTrace = parentTrace;
    }
  }

  if (targetTrace) {
    targetTrace.setAttribute('data-cf-word', params.word);
    targetTrace.setAttribute('data-cf-trace-style', params.traceStyle);
    targetTrace.setAttribute(
      'data-cf-surface',
      detectHostSurfaceFromTextColor(targetTrace.parentElement),
    );
    if (params.isContextual) {
      targetTrace.setAttribute('data-cf-contextual', '1');
    }

    let glossEl = targetTrace.querySelector('[data-cf-gloss="1"]') as HTMLSpanElement | null;
    if (!glossEl) {
      glossEl = document.createElement('span');
      glossEl.className = 'cf-word-gloss notranslate';
      glossEl.setAttribute('data-cf-gloss', '1');
      glossEl.setAttribute('data-testid', 'cf-word-gloss');
      glossEl.setAttribute('translate', 'no');
      targetTrace.appendChild(glossEl);
    }
    glossEl.textContent = trimmedGloss;

    const wordTextNode = findPrimaryWordTextNodeInTrace(targetTrace);
    if (wordTextNode) {
      params.range.setStart(wordTextNode, 0);
      params.range.setEnd(wordTextNode, wordTextNode.data.length);
    }
    return targetTrace;
  }

  if (
    params.range.startContainer !== params.range.endContainer ||
    params.range.startContainer.nodeType !== 3
  ) {
    return null;
  }

  const textNode = params.range.startContainer as Text;
  if (!textNode.isConnected || !textNode.parentNode) return null;

  const hostParentEl = textNode.parentElement;
  if (
    hostParentEl?.closest?.('[data-cf-injected="1"], [data-cf-host], [data-cf-gloss="1"]') ||
    hostParentEl?.closest?.(IGNORED_CLICK_ANCESTOR_SELECTOR)
  ) {
    return null;
  }

  const startOffset = params.range.startOffset;
  const endOffset = params.range.endOffset;
  if (startOffset < 0 || endOffset > textNode.data.length || endOffset <= startOffset) {
    return null;
  }

  const surface = detectHostSurfaceFromTextColor(hostParentEl);
  const wordLen = endOffset - startOffset;
  const wordTextNode = startOffset > 0 ? textNode.splitText(startOffset) : textNode;
  if (wordTextNode.data.length > wordLen) {
    wordTextNode.splitText(wordLen);
  }

  const traceEl = document.createElement('span');
  traceEl.className = 'cf-word-trace';
  traceEl.setAttribute('data-cf-trace', '1');
  traceEl.setAttribute('data-testid', 'cf-word-trace');
  traceEl.setAttribute('data-cf-word', params.word);
  traceEl.setAttribute('data-cf-surface', surface);
  traceEl.setAttribute('data-cf-trace-style', params.traceStyle);
  if (params.isContextual) {
    traceEl.setAttribute('data-cf-contextual', '1');
  }

  const glossEl = document.createElement('span');
  glossEl.className = 'cf-word-gloss notranslate';
  glossEl.setAttribute('data-cf-gloss', '1');
  glossEl.setAttribute('data-testid', 'cf-word-gloss');
  glossEl.setAttribute('translate', 'no');
  glossEl.textContent = trimmedGloss;

  wordTextNode.parentNode?.insertBefore(traceEl, wordTextNode);
  traceEl.appendChild(wordTextNode);
  traceEl.appendChild(glossEl);
  ensureShadowRootBilingualStyle(traceEl);

  params.range.setStart(wordTextNode, 0);
  params.range.setEnd(wordTextNode, wordTextNode.data.length);
  return traceEl;
}

function unwrapWordTrace(traceEl: Element | null, rangeToRestore?: Range | null): boolean {
  if (!traceEl || !traceEl.parentNode) return false;
  const parent = traceEl.parentNode;

  let originalWord = '';
  for (let i = 0; i < traceEl.childNodes.length; i++) {
    const ch = traceEl.childNodes[i];
    if (ch.nodeType === 3) {
      originalWord += ch.nodeValue ?? '';
    } else if (ch.nodeType === 1 && !(ch as Element).hasAttribute('data-cf-gloss')) {
      originalWord += ch.textContent ?? '';
    }
  }

  const restoredText = document.createTextNode(originalWord);
  parent.replaceChild(restoredText, traceEl);

  let firstRunText: Text = restoredText;
  let prefixOffset = 0;
  let prev = restoredText.previousSibling;
  while (prev && prev.nodeType === 3) {
    firstRunText = prev as Text;
    prefixOffset += firstRunText.data.length;
    prev = prev.previousSibling;
  }

  parent.normalize();

  if (
    rangeToRestore &&
    firstRunText.isConnected &&
    prefixOffset + originalWord.length <= firstRunText.data.length
  ) {
    rangeToRestore.setStart(firstRunText, prefixOffset);
    rangeToRestore.setEnd(firstRunText, prefixOffset + originalWord.length);
  }
  return true;
}

function extractCleanBlockProseWithoutGloss(blockEl: Element): string {
  const chunks: string[] = [];
  const walk = (n: Node): void => {
    if (n.nodeType === 3) {
      chunks.push((n as Text).data);
      return;
    }
    if (n.nodeType !== 1) return;
    const el = n as Element;
    if (
      el.hasAttribute('data-cf-injected') ||
      el.hasAttribute('data-cf-host') ||
      el.hasAttribute('data-cf-gloss') ||
      el.tagName === 'SCRIPT' ||
      el.tagName === 'STYLE'
    ) {
      return;
    }
    for (let i = 0; i < el.childNodes.length; i++) {
      walk(el.childNodes[i]);
    }
  };
  walk(blockEl);
  return chunks.join('').replace(/\s+/g, ' ').trim();
}

function escapeRegExp(raw: string): string {
  return raw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function setNonDestructiveWordHighlight(range: Range | null): void {
  try {
    const g = globalThis as unknown as {
      CSS?: { highlights?: Map<string, unknown> };
      Highlight?: new (...ranges: Range[]) => unknown;
    };
    if (!g.CSS?.highlights) return;
    if (!range || !g.Highlight) {
      g.CSS.highlights.delete('cf-dict-word');
      return;
    }
    g.CSS.highlights.set('cf-dict-word', new g.Highlight(range));
  } catch {
    // Environments without CSS Custom Highlight API safely skip highlight
  }
}

function resolveCaretAtPoint(
  clientX: number,
  clientY: number,
  preferredRoot?: Document | ShadowRoot,
): CaretPointHit | null {
  type CaretLookupRoot = {
    caretPositionFromPoint?: (
      x: number,
      y: number,
    ) => { offsetNode: Node | null; offset: number } | null;
    caretRangeFromPoint?: (x: number, y: number) => Range | null;
  };

  const tryLookupOnRoot = (root: CaretLookupRoot): { node: Node | null; offset: number } => {
    let node: Node | null = null;
    let offset = 0;

    if (typeof root.caretPositionFromPoint === 'function') {
      const pos = root.caretPositionFromPoint(clientX, clientY);
      if (pos?.offsetNode) {
        node = pos.offsetNode;
        offset = pos.offset;
      }
    }

    if (!node && typeof root.caretRangeFromPoint === 'function') {
      const range = root.caretRangeFromPoint(clientX, clientY);
      if (range?.startContainer) {
        node = range.startContainer;
        offset = range.startOffset;
      }
    }

    return { node, offset };
  };

  let { node, offset } =
    preferredRoot && preferredRoot !== document
      ? tryLookupOnRoot(preferredRoot as unknown as CaretLookupRoot)
      : { node: null, offset: 0 };

  if (!node) {
    const docHit = tryLookupOnRoot(document as unknown as CaretLookupRoot);
    node = docHit.node;
    offset = docHit.offset;
  }

  // 若外层 document 命中了挂载开放 ShadowRoot 的宿主节点，继续穿透到其内部定位真实文本节点
  if (node && node.nodeType === 1 && (node as Element).shadowRoot) {
    const innerHit = tryLookupOnRoot((node as Element).shadowRoot as unknown as CaretLookupRoot);
    if (innerHit.node) {
      node = innerHit.node;
      offset = innerHit.offset;
    }
  }

  if (!node) return null;

  if (node.nodeType === 3) {
    return { textNode: node as Text, offset };
  }

  if (node.nodeType === 1) {
    const el = node as Element;
    const direct = el.childNodes[offset];
    if (direct && direct.nodeType === 3) {
      return { textNode: direct as Text, offset: 0 };
    }
    const prev = offset > 0 ? el.childNodes[offset - 1] : null;
    if (prev && prev.nodeType === 3) {
      const txt = prev as Text;
      return { textNode: txt, offset: txt.data.length };
    }
  }

  return null;
}

function extractCleanSourceParagraphContext(
  textNode: Text,
  charIndexInNode: number,
): { sentence: string; sentenceTranslation?: string; hasJapaneseKana: boolean } {
  const hostBlock = textNode.parentElement?.closest(
    'p, li, blockquote, h1, h2, h3, h4, h5, h6, dd, td, article, div',
  );
  if (!hostBlock) {
    const fallbackText = textNode.data || '';
    return {
      sentence: extractSurroundingSentence(fallbackText, charIndexInNode),
      hasJapaneseKana: /[\u3040-\u30ff]/.test(fallbackText),
    };
  }

  let sentenceTranslation: string | undefined;
  const directTrans =
    hostBlock.querySelector(':scope > font.cf-web-trans[data-cf-injected="1"]') ??
    hostBlock.querySelector('font.cf-web-trans[data-cf-injected="1"]');
  if (directTrans) {
    const trText = (directTrans.textContent ?? '').replace(/\s+/g, ' ').trim();
    if (trText) {
      sentenceTranslation = trText.slice(0, 360);
    }
  }

  // 遍历宿主段落的所有原始文本节点（排除已注入译文与扩展 UI 节点），拼接纯净原文并定位准确字符偏移
  const chunks: string[] = [];
  let totalLen = 0;
  let globalOffset = -1;

  const walk = (n: Node): void => {
    if (n.nodeType === 3) {
      const t = n as Text;
      if (t === textNode) {
        globalOffset = totalLen + charIndexInNode;
      }
      chunks.push(t.data);
      totalLen += t.data.length;
      return;
    }
    if (n.nodeType !== 1) return;
    const el = n as Element;
    if (
      el.hasAttribute('data-cf-injected') ||
      el.hasAttribute('data-cf-host') ||
      el.hasAttribute('data-cf-gloss') ||
      el.tagName === 'SCRIPT' ||
      el.tagName === 'STYLE'
    ) {
      return;
    }
    for (let i = 0; i < el.childNodes.length; i++) {
      walk(el.childNodes[i]);
    }
  };

  walk(hostBlock);
  const fullSourceText = chunks.join('');
  const effectiveOffset = globalOffset >= 0 ? globalOffset : 0;

  return {
    sentence: extractSurroundingSentence(fullSourceText, effectiveOffset),
    ...(sentenceTranslation ? { sentenceTranslation } : {}),
    hasJapaneseKana: /[\u3040-\u30ff]/.test(fullSourceText),
  };
}

function appendBoldHighlightedExample(
  container: HTMLElement,
  sourceText: string,
  candidates: readonly string[],
): void {
  const uniqueTokens = Array.from(
    new Set(
      candidates
        .map((w) => w.trim())
        .filter((w) => w.length >= 2)
        .sort((a, b) => b.length - a.length),
    ),
  );

  if (uniqueTokens.length === 0) {
    container.appendChild(document.createTextNode(sourceText));
    return;
  }

  const pattern = uniqueTokens.map((t) => escapeRegExp(t)).join('|');
  const isLatin = /^[A-Za-z\u00C0-\u024F'-]+$/.test(uniqueTokens[0]);
  const regex = isLatin
    ? new RegExp(`\\b(${pattern}[a-z]{0,4})\\b`, 'gi')
    : new RegExp(`(${pattern})`, 'gi');

  let lastIdx = 0;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(sourceText)) !== null) {
    if (match.index > lastIdx) {
      container.appendChild(document.createTextNode(sourceText.slice(lastIdx, match.index)));
    }
    const strong = document.createElement('strong');
    strong.textContent = match[0];
    container.appendChild(strong);
    lastIdx = match.index + match[0].length;
    if (match[0].length === 0) {
      regex.lastIndex += 1;
    }
  }

  if (lastIdx < sourceText.length) {
    container.appendChild(document.createTextNode(sourceText.slice(lastIdx)));
  }
}

export function mountContextFlowWebpageEngine(): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  if (window.__CONTEXTFLOW_WEB_MOUNTED__) {
    return;
  }
  window.__CONTEXTFLOW_WEB_MOUNTED__ = true;

  const isSubframe = (() => {
    try {
      return Boolean(window.top && window.self !== window.top);
    } catch {
      return true;
    }
  })();

  let settings: WebRefineSettings = createDefaultSettings();
  let runEpoch = 0;
  let activeAbortController: AbortController | null = null;
  let mutationObserver: MutationObserver | null = null;
  let mutationTimer: ReturnType<typeof setTimeout> | null = null;
  let cleanupDynamicScrollListener: (() => void) | null = null;
  let lastIncrementalDynamicTranslateAt = 0;

  let translatedElements = new WeakSet<HTMLElement>();
  let translatedElementCount = 0;
  const inFlightElements = new WeakSet<HTMLElement>();
  const memoryBlockTranslations = new Map<string, string>();

  const initialRoute = routeExpertHeuristic({
    url: window.location.href,
    title: document.title,
    configuredExpertId: settings.refine.expertId,
    customExperts: settings.refine.customExperts,
  });

  const state: WebpageTranslateState = {
    url: window.location.href,
    hostname: window.location.hostname,
    active: false,
    phase: 'idle',
    translatedBlocks: 0,
    totalBlocks: 0,
    cachedBlocks: 0,
    resolvedExpertId: initialRoute.expertId,
    resolvedExpertBadge: initialRoute.badge,
    termCount: 0,
    displayMode: settings.display.mode,
    theme: settings.display.theme,
    updatedAt: Date.now(),
  };

  // UI 宿主根节点（全部标记 data-cf-host="1" + translate="no" 防止被扫描器采集）
  let uiHost: HTMLDivElement | null = null;
  let statusPillEl: HTMLDivElement | null = null;
  let pillExpertEl: HTMLSpanElement | null = null;
  let pillStatusEl: HTMLSpanElement | null = null;
  let pillModeBtn: HTMLButtonElement | null = null;
  let pillRestoreBtn: HTMLButtonElement | null = null;
  let pillAutoHideTimer: ReturnType<typeof setTimeout> | null = null;
  let pillPeekHideTimer: ReturnType<typeof setTimeout> | null = null;
  let lastRenderedPhase: WebpageTranslatePhase = 'idle';

  let floatDockEl: HTMLDivElement | null = null;
  let floatBallEl: HTMLButtonElement | null = null;
  let selectionTriggerEl: HTMLButtonElement | null = null;
  let selectionPopoverEl: HTMLDivElement | null = null;

  // 点词权威词典悬浮卡与页内留痕同步状态
  let dictCardEl: HTMLDivElement | null = null;
  let dictOpenWbBtnEl: HTMLButtonElement | null = null;
  let dictTraceBtnEl: HTMLButtonElement | null = null;
  let activeCardTraceRef: { el: HTMLElement | null; range: Range | null } | null = null;
  let dictLookupSeq = 0;
  let activeAudioEl: HTMLAudioElement | null = null;
  let latestWordbookTotal = 0;

  function getAllSearchRoots(): Array<Document | ShadowRoot> {
    return [document, ...collectAccessibleSubroots(document)];
  }

  function unwrapAllWordTraces(
    activeRef?: { el: HTMLElement | null; range: Range | null } | null,
  ): void {
    if (activeRef?.el && activeRef.el.isConnected) {
      unwrapWordTrace(activeRef.el, activeRef.range);
      activeRef.el = null;
    }
    for (const root of getAllSearchRoots()) {
      const allTraces = root.querySelectorAll('[data-cf-trace="1"]');
      for (let i = 0; i < allTraces.length; i++) {
        unwrapWordTrace(allTraces[i]);
      }
    }
  }

  function syncAllWordTraceStyles(nextStyle: WordTraceStyle): void {
    for (const root of getAllSearchRoots()) {
      const allTraces = root.querySelectorAll('[data-cf-trace="1"]');
      for (let i = 0; i < allTraces.length; i++) {
        allTraces[i].setAttribute('data-cf-trace-style', nextStyle);
      }
    }
  }

  async function runAutoTraceWordbookOnPage(): Promise<void> {
    if (
      !settings.dictionary.enabled ||
      !settings.dictionary.wordTrace ||
      !settings.dictionary.autoTraceWordbook
    ) {
      return;
    }
    const res = await sendRuntimeMessage({ type: 'WORDBOOK_LIST' });
    if (
      !res.ok ||
      !settings.dictionary.enabled ||
      !settings.dictionary.wordTrace ||
      !settings.dictionary.autoTraceWordbook
    ) {
      return;
    }

    const learningEntries = (res.data.entries ?? []).filter((e) => e.status === 'learning');
    if (learningEntries.length === 0) return;

    const glossMap = new Map<
      string,
      { canonicalWord: string; gloss: string; isContextual: boolean }
    >();
    for (const item of learningEntries) {
      const gloss = extractConciseWordGloss(item);
      if (!gloss) continue;
      const norm = normalizeLookupWord(item.word);
      const isContextual = Boolean(item.contextualGloss || item.contextualMeaning);
      if (norm) {
        glossMap.set(norm, { canonicalWord: norm, gloss, isContextual });
      }
      if (item.rawQueriedWord) {
        const rawNorm = normalizeLookupWord(item.rawQueriedWord);
        if (rawNorm && !glossMap.has(rawNorm)) {
          glossMap.set(rawNorm, {
            canonicalWord: norm || rawNorm,
            gloss,
            isContextual,
          });
        }
      }
    }
    if (glossMap.size === 0) return;

    const blocks = scanTranslatableBlocks(document, {
      targetLang: settings.translation.targetLang,
    });
    let totalAnnotated = 0;
    const MAX_AUTO_TRACES_PER_PAGE = 64;
    const MAX_AUTO_TRACES_PER_BLOCK = 2;

    for (const block of blocks) {
      if (totalAnnotated >= MAX_AUTO_TRACES_PER_PAGE) break;
      const blockEl = block.element;
      if (!blockEl || !blockEl.isConnected) continue;

      const existingWordsInBlock = new Set<string>();
      const existingTraces = blockEl.querySelectorAll('[data-cf-trace="1"]');
      let blockTraceCount = existingTraces.length;
      for (let i = 0; i < existingTraces.length; i++) {
        const w = existingTraces[i].getAttribute('data-cf-word');
        if (w) existingWordsInBlock.add(w.toLowerCase());
      }
      if (blockTraceCount >= MAX_AUTO_TRACES_PER_BLOCK) continue;

      const textNodes: Text[] = [];
      const collectText = (n: Node): void => {
        if (n.nodeType === 3) {
          const t = n as Text;
          if (t.data && t.data.trim().length >= 2) {
            textNodes.push(t);
          }
          return;
        }
        if (n.nodeType !== 1) return;
        const el = n as Element;
        if (
          el.hasAttribute('data-cf-injected') ||
          el.hasAttribute('data-cf-host') ||
          el.hasAttribute('data-cf-trace') ||
          el.hasAttribute('data-cf-gloss') ||
          el.matches?.(IGNORED_CLICK_ANCESTOR_SELECTOR)
        ) {
          return;
        }
        for (let i = 0; i < el.childNodes.length; i++) {
          collectText(el.childNodes[i]);
        }
      };
      collectText(blockEl);

      for (const initialTextNode of textNodes) {
        if (
          blockTraceCount >= MAX_AUTO_TRACES_PER_BLOCK ||
          totalAnnotated >= MAX_AUTO_TRACES_PER_PAGE
        ) {
          break;
        }
        let workingNode: Text | null = initialTextNode;
        while (
          workingNode &&
          workingNode.isConnected &&
          blockTraceCount < MAX_AUTO_TRACES_PER_BLOCK &&
          totalAnnotated < MAX_AUTO_TRACES_PER_PAGE
        ) {
          const content = workingNode.data;
          const tokenRe =
            /[A-Za-z\u00C0-\u024F\u0400-\u04FF\u30A0-\u30FF][A-Za-z\u00C0-\u024F\u0400-\u04FF\u30A0-\u30FF\u30FC'-]{1,47}/g;
          let matchedHit: {
            start: number;
            end: number;
            info: { canonicalWord: string; gloss: string; isContextual: boolean };
          } | null = null;
          let m: RegExpExecArray | null;
          while ((m = tokenRe.exec(content)) !== null) {
            const normToken = normalizeLookupWord(m[0]);
            if (!normToken || existingWordsInBlock.has(normToken)) continue;
            const hitInfo = glossMap.get(normToken);
            if (hitInfo && !existingWordsInBlock.has(hitInfo.canonicalWord)) {
              matchedHit = {
                start: m.index,
                end: m.index + m[0].length,
                info: hitInfo,
              };
              break;
            }
          }
          if (!matchedHit) break;

          const r = document.createRange();
          r.setStart(workingNode, matchedHit.start);
          r.setEnd(workingNode, matchedHit.end);
          const created = applyOrUpdateWordTrace({
            word: matchedHit.info.canonicalWord,
            range: r,
            gloss: matchedHit.info.gloss,
            traceStyle: settings.dictionary.traceStyle,
            isContextual: matchedHit.info.isContextual,
          });
          if (!created) break;

          existingWordsInBlock.add(matchedHit.info.canonicalWord);
          blockTraceCount += 1;
          totalAnnotated += 1;

          const nextSib = created.nextSibling;
          workingNode = nextSib && nextSib.nodeType === 3 ? (nextSib as Text) : null;
        }
      }
    }
  }

  // 指针按压轨迹，用于区分精确单击与拖拽选词
  let lastPointerDownX = 0;
  let lastPointerDownY = 0;
  let lastPointerDownAt = 0;

  function ensureUiHost(): HTMLDivElement {
    if (uiHost && uiHost.isConnected) return uiHost;
    uiHost = document.createElement('div');
    uiHost.setAttribute('data-cf-host', '1');
    uiHost.setAttribute('data-contextflow-web', '1');
    uiHost.setAttribute('translate', 'no');
    uiHost.className = 'notranslate';
    // 阻断所有交互与焦点事件向宿主页面冒泡，防止点击「译」悬浮球或「✦ 精翻」关闭 FT 等站点的滑出式评论抽屉
    const isolatedEvents = [
      'pointerdown',
      'mousedown',
      'pointerup',
      'mouseup',
      'click',
      'dblclick',
      'contextmenu',
      'touchstart',
      'touchend',
      'focusin',
    ] as const;
    for (const evtName of isolatedEvents) {
      uiHost.addEventListener(evtName, (ev) => {
        ev.stopPropagation();
      });
    }
    (document.body ?? document.documentElement).appendChild(uiHost);
    return uiHost;
  }

  function getStateSnapshot(): WebpageTranslateState {
    return {
      ...state,
      url: window.location.href,
      hostname: window.location.hostname,
      updatedAt: Date.now(),
    };
  }

  function reportStateToBackground(): void {
    if (isSubframe) return;
    void sendRuntimeMessage({
      type: 'TAB_STATE_REPORT',
      state: getStateSnapshot(),
    });
  }

  function applyDocumentThemeAttributes(): void {
    const root = document.documentElement;
    if (!root) return;
    const effectiveTheme = state.theme ?? settings.display.theme;
    const fontScaleStr = String((settings.display.fontScalePercent || 100) / 100);
    if (state.active) {
      root.setAttribute('data-cf-mode', state.displayMode);
      root.setAttribute('data-cf-theme', effectiveTheme);
    } else {
      root.removeAttribute('data-cf-mode');
      root.removeAttribute('data-cf-theme');
    }
    root.style.setProperty('--cf-font-scale', fontScaleStr);

    // 同步开放 ShadowRoot 与同源门户 iframe（如 FT Coral 评论区）内部的模式与主题属性
    for (const sr of collectAccessibleSubroots(document)) {
      if (typeof (sr as ShadowRoot).host !== 'undefined' && (sr as ShadowRoot).host instanceof HTMLElement) {
        ((sr as ShadowRoot).host as HTMLElement).style.setProperty('--cf-font-scale', fontScaleStr);
      } else if ((sr as Document).documentElement) {
        (sr as Document).documentElement.style.setProperty('--cf-font-scale', fontScaleStr);
      }
      const shadowBlocks = sr.querySelectorAll('[data-cf-translated="1"]');
      for (let i = 0; i < shadowBlocks.length; i++) {
        if (state.active) {
          shadowBlocks[i].setAttribute('data-cf-block-mode', state.displayMode);
        } else {
          shadowBlocks[i].removeAttribute('data-cf-block-mode');
        }
      }
      const shadowTrans = sr.querySelectorAll('font.cf-web-trans[data-cf-injected="1"]');
      for (let i = 0; i < shadowTrans.length; i++) {
        shadowTrans[i].setAttribute('data-cf-block-theme', effectiveTheme);
      }
    }
  }

  function clearStatusPillTimers(): void {
    if (pillAutoHideTimer !== null) {
      clearTimeout(pillAutoHideTimer);
      pillAutoHideTimer = null;
    }
    if (pillPeekHideTimer !== null) {
      clearTimeout(pillPeekHideTimer);
      pillPeekHideTimer = null;
    }
  }

  function scheduleStatusPillAutoCollapse(delayMs = 2000): void {
    if (pillAutoHideTimer !== null) {
      clearTimeout(pillAutoHideTimer);
    }
    pillAutoHideTimer = setTimeout(() => {
      pillAutoHideTimer = null;
      if (statusPillEl && state.phase === 'ready') {
        statusPillEl.setAttribute('data-collapsed', '1');
      }
    }, delayMs);
  }

  function renderStatusPill(): void {
    if (isSubframe) return;
    if (!state.active && state.phase !== 'error') {
      clearStatusPillTimers();
      lastRenderedPhase = 'idle';
      if (statusPillEl) {
        statusPillEl.remove();
        statusPillEl = null;
      }
      return;
    }

    const host = ensureUiHost();
    if (!statusPillEl || !statusPillEl.isConnected) {
      statusPillEl = document.createElement('div');
      statusPillEl.className = 'cf-web-status-pill notranslate';
      statusPillEl.setAttribute('data-cf-host', '1');
      statusPillEl.setAttribute('data-testid', 'cf-web-status-pill');
      statusPillEl.addEventListener('mousedown', (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
      });

      const dot = document.createElement('span');
      dot.className = 'cf-web-pill-dot';

      pillExpertEl = document.createElement('span');
      pillExpertEl.className = 'cf-web-pill-expert';
      pillExpertEl.setAttribute('data-testid', 'cf-web-pill-expert');

      pillStatusEl = document.createElement('span');
      pillStatusEl.className = 'cf-web-pill-status';
      pillStatusEl.setAttribute('data-testid', 'cf-web-pill-status');

      pillModeBtn = document.createElement('button');
      pillModeBtn.type = 'button';
      pillModeBtn.className = 'cf-web-pill-btn';
      pillModeBtn.setAttribute('data-testid', 'cf-web-pill-mode');
      pillModeBtn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        state.displayMode = state.displayMode === 'bilingual' ? 'translation-only' : 'bilingual';
        settings.display.mode = state.displayMode;
        applyDocumentThemeAttributes();
        renderStatusPill();
        reportStateToBackground();
        void sendRuntimeMessage({
          type: 'UPDATE_SETTINGS',
          patch: { display: { mode: state.displayMode } },
        });
      });

      pillRestoreBtn = document.createElement('button');
      pillRestoreBtn.type = 'button';
      pillRestoreBtn.className = 'cf-web-pill-btn cf-web-pill-btn-restore';
      pillRestoreBtn.setAttribute('data-testid', 'cf-web-pill-restore');
      pillRestoreBtn.setAttribute('title', '还原网页原文 (Alt+A)');
      pillRestoreBtn.textContent = '还原';
      pillRestoreBtn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        restoreOriginalDom();
        reportStateToBackground();
      });

      const closeBtn = document.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'cf-web-pill-close';
      closeBtn.setAttribute('data-testid', 'cf-web-pill-close');
      closeBtn.setAttribute('title', '收起状态气泡（保持当前翻译）');
      closeBtn.textContent = '×';
      closeBtn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        if (pillAutoHideTimer !== null) {
          clearTimeout(pillAutoHideTimer);
          pillAutoHideTimer = null;
        }
        statusPillEl?.removeAttribute('data-peek');
        statusPillEl?.setAttribute('data-collapsed', '1');
      });

      statusPillEl.addEventListener('mouseenter', () => {
        if (pillPeekHideTimer !== null) {
          clearTimeout(pillPeekHideTimer);
          pillPeekHideTimer = null;
        }
        if (pillAutoHideTimer !== null) {
          clearTimeout(pillAutoHideTimer);
          pillAutoHideTimer = null;
        }
        statusPillEl?.setAttribute('data-peek', '1');
      });

      statusPillEl.addEventListener('mouseleave', () => {
        if (pillPeekHideTimer !== null) clearTimeout(pillPeekHideTimer);
        pillPeekHideTimer = setTimeout(() => {
          pillPeekHideTimer = null;
          statusPillEl?.removeAttribute('data-peek');
          if (state.phase === 'ready' && settings.display.statusToastMode !== 'minimal') {
            scheduleStatusPillAutoCollapse(900);
          }
        }, 450);
      });

      statusPillEl.appendChild(dot);
      statusPillEl.appendChild(pillExpertEl);
      statusPillEl.appendChild(pillStatusEl);
      statusPillEl.appendChild(pillModeBtn);
      statusPillEl.appendChild(pillRestoreBtn);
      statusPillEl.appendChild(closeBtn);
      host.appendChild(statusPillEl);
    }

    const prevPhase = lastRenderedPhase;
    lastRenderedPhase = state.phase;

    statusPillEl.setAttribute('data-phase', state.phase);
    if (pillExpertEl) {
      const badge = state.resolvedExpertBadge || '通用';
      pillExpertEl.textContent = settings.refine.enabled
        ? `AI 精翻 · ${badge}`
        : `标准译 · ${badge}`;
    }
    if (pillStatusEl) {
      if (state.phase === 'error') {
        pillStatusEl.textContent = state.error || '翻译服务暂时不可用，请检查 API Key 配置。';
      } else if (state.phase === 'analyzing') {
        pillStatusEl.textContent = settings.refine.enabled
          ? '正在理解全文语境...'
          : '正在扫描网页段落...';
      } else if (state.phase === 'translating') {
        pillStatusEl.textContent = `已精翻 ${state.translatedBlocks}/${Math.max(state.totalBlocks, state.translatedBlocks)} 段`;
      } else if (state.phase === 'ready') {
        const termSuffix =
          state.termCount && state.termCount > 0 ? ` · 锁词 ${state.termCount}` : '';
        pillStatusEl.textContent = `双语就绪 (${state.translatedBlocks} 段${termSuffix})`;
      } else {
        pillStatusEl.textContent = '待命';
      }
    }
    if (pillModeBtn) {
      pillModeBtn.style.display = state.phase === 'error' ? 'none' : 'inline-flex';
      pillModeBtn.textContent = state.displayMode === 'bilingual' ? '双语' : '仅译文';
    }
    if (pillRestoreBtn) {
      pillRestoreBtn.style.display = state.phase === 'error' ? 'none' : 'inline-flex';
    }

    // 零视野遮挡自动淡出控制
    if (state.phase === 'error') {
      if (pillAutoHideTimer !== null) {
        clearTimeout(pillAutoHideTimer);
        pillAutoHideTimer = null;
      }
      statusPillEl.removeAttribute('data-collapsed');
    } else if (settings.display.statusToastMode === 'minimal') {
      if (pillAutoHideTimer !== null) {
        clearTimeout(pillAutoHideTimer);
        pillAutoHideTimer = null;
      }
      statusPillEl.setAttribute('data-collapsed', '1');
    } else if (state.phase === 'analyzing' || state.phase === 'translating') {
      if (pillAutoHideTimer !== null) {
        clearTimeout(pillAutoHideTimer);
        pillAutoHideTimer = null;
      }
      if (prevPhase === 'idle' || prevPhase === 'ready' || prevPhase === 'error') {
        statusPillEl.removeAttribute('data-collapsed');
      }
    } else if (state.phase === 'ready') {
      if (prevPhase !== 'ready') {
        statusPillEl.removeAttribute('data-collapsed');
        scheduleStatusPillAutoCollapse(2000);
      } else if (
        !statusPillEl.hasAttribute('data-collapsed') &&
        pillAutoHideTimer === null
      ) {
        scheduleStatusPillAutoCollapse(2000);
      }
    }
  }

  function isDocumentFullscreen(): boolean {
    const docAny = document as Document & { webkitFullscreenElement?: Element | null };
    return Boolean(document.fullscreenElement || docAny.webkitFullscreenElement);
  }

  function hideFloatingBallGlobally(): void {
    settings.display.floatingBall = false;
    if (floatDockEl) {
      floatDockEl.remove();
      floatDockEl = null;
    }
    floatBallEl = null;
    void sendRuntimeMessage({
      type: 'UPDATE_SETTINGS',
      patch: { display: { floatingBall: false } },
    });
  }

  function renderFloatingBall(): void {
    if (isSubframe) return;
    if (!settings.display.floatingBall) {
      if (floatDockEl) {
        floatDockEl.remove();
        floatDockEl = null;
      }
      if (floatBallEl) {
        floatBallEl.remove();
        floatBallEl = null;
      }
      return;
    }

    const host = ensureUiHost();
    if (!floatDockEl || !floatDockEl.isConnected || !floatBallEl || !floatBallEl.isConnected) {
      if (floatDockEl) floatDockEl.remove();

      floatDockEl = document.createElement('div');
      floatDockEl.className = 'cf-web-float-dock notranslate';
      floatDockEl.setAttribute('data-cf-host', '1');
      floatDockEl.setAttribute('data-testid', 'cf-web-float-dock');

      floatBallEl = document.createElement('button');
      floatBallEl.type = 'button';
      floatBallEl.className = 'cf-web-float-ball notranslate';
      floatBallEl.setAttribute('data-cf-host', '1');
      floatBallEl.setAttribute('data-testid', 'cf-web-float-ball');
      floatBallEl.setAttribute('title', '翻译或还原当前网页 (Alt+A)');
      floatBallEl.textContent = '译';

      const hideBtn = document.createElement('button');
      hideBtn.type = 'button';
      hideBtn.className = 'cf-web-float-hide notranslate';
      hideBtn.setAttribute('data-cf-host', '1');
      hideBtn.setAttribute('data-testid', 'cf-web-float-hide');
      hideBtn.setAttribute('title', '隐藏悬浮球（可在扩展弹窗底部重新开启）');
      hideBtn.setAttribute('aria-label', '隐藏悬浮球');
      hideBtn.textContent = '×';
      hideBtn.addEventListener('pointerdown', (ev) => {
        ev.stopPropagation();
      });
      hideBtn.addEventListener('click', (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        hideFloatingBallGlobally();
      });

      let dragging = false;
      let moved = false;
      let startX = 0;
      let startY = 0;
      let startTop = 0;

      const handleFloatMouseEnter = () => {
        if (pillPeekHideTimer !== null) {
          clearTimeout(pillPeekHideTimer);
          pillPeekHideTimer = null;
        }
        if (state.active && statusPillEl) {
          statusPillEl.setAttribute('data-peek', '1');
        }
      };

      const handleFloatMouseLeave = () => {
        if (pillPeekHideTimer !== null) clearTimeout(pillPeekHideTimer);
        pillPeekHideTimer = setTimeout(() => {
          pillPeekHideTimer = null;
          statusPillEl?.removeAttribute('data-peek');
        }, 600);
      };

      floatDockEl.addEventListener('mouseenter', handleFloatMouseEnter);
      floatDockEl.addEventListener('mouseleave', handleFloatMouseLeave);
      floatBallEl.addEventListener('mouseenter', handleFloatMouseEnter);
      floatBallEl.addEventListener('mouseleave', handleFloatMouseLeave);

      floatBallEl.addEventListener('mousedown', (e) => {
        // 保持焦点留在页面原有评论抽屉/弹窗内部，防止焦点移出触发 focus-trap 自动收起抽屉
        e.preventDefault();
        e.stopPropagation();
      });

      floatBallEl.addEventListener('pointerdown', (e) => {
        e.stopPropagation();
        if (!floatDockEl || !floatBallEl || e.button !== 0) return;
        dragging = true;
        moved = false;
        startX = e.clientX;
        startY = e.clientY;
        startTop = floatDockEl.getBoundingClientRect().top;
        floatDockEl.setAttribute('data-dragging', '1');
        try {
          floatBallEl.setPointerCapture(e.pointerId);
        } catch {
          // ignore synthetic pointer events in headless tests
        }
      });

      floatBallEl.addEventListener('pointermove', (e) => {
        if (!dragging || !floatDockEl) return;
        const dy = e.clientY - startY;
        const dx = e.clientX - startX;
        if (Math.abs(dy) > 5 || Math.abs(dx) > 8) {
          moved = true;
        }
        if (Math.abs(dy) > 5) {
          const clampedTop = Math.max(48, Math.min(window.innerHeight - 64, startTop + dy));
          floatDockEl.style.top = `${clampedTop}px`;
        }
      });

      floatBallEl.addEventListener('pointerup', (e) => {
        if (!dragging) return;
        dragging = false;
        floatDockEl?.removeAttribute('data-dragging');
        const dx = e.clientX - startX;
        const dy = e.clientY - startY;
        try {
          floatBallEl?.releasePointerCapture(e.pointerId);
        } catch {
          // ignore
        }
        // 向右拖拽推入屏幕边缘同样可快捷隐藏
        if (dx > 20 && Math.abs(dy) < 28) {
          moved = false;
          hideFloatingBallGlobally();
        }
      });

      floatBallEl.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (moved) {
          moved = false;
          return;
        }
        handleUserToggleTrigger('float-ball');
      });

      floatDockEl.appendChild(floatBallEl);
      floatDockEl.appendChild(hideBtn);
      host.appendChild(floatDockEl);
    }

    if (isDocumentFullscreen()) {
      floatDockEl.setAttribute('data-fullscreen-hidden', '1');
    } else {
      floatDockEl.removeAttribute('data-fullscreen-hidden');
    }
    floatBallEl.setAttribute('data-active', state.active ? '1' : '0');
  }

  function dismissSelectionUi(): void {
    if (selectionTriggerEl) {
      selectionTriggerEl.remove();
      selectionTriggerEl = null;
    }
    if (selectionPopoverEl) {
      selectionPopoverEl.remove();
      selectionPopoverEl = null;
    }
  }

  function stopActiveDictionaryAudio(): void {
    if (activeAudioEl) {
      try {
        activeAudioEl.pause();
      } catch {
        // ignore
      }
      activeAudioEl = null;
    }
    try {
      window.speechSynthesis?.cancel?.();
    } catch {
      // ignore
    }
  }

  function dismissDictionaryCard(): void {
    dictLookupSeq += 1;
    stopActiveDictionaryAudio();
    setNonDestructiveWordHighlight(null);
    dictOpenWbBtnEl = null;
    dictTraceBtnEl = null;
    activeCardTraceRef = null;
    if (dictCardEl) {
      const cleanupScroll = (dictCardEl as HTMLDivElement & { __cfCleanupScroll?: () => void })
        .__cfCleanupScroll;
      if (typeof cleanupScroll === 'function') {
        cleanupScroll();
      }
      dictCardEl.remove();
      dictCardEl = null;
    }
  }

  function injectBlockTranslation(block: TranslatableBlock, translatedMaskedText: string): void {
    const el = block.element;
    if (!el || !el.isConnected) return;

    const hostDoc = el.ownerDocument ?? document;
    const hostWin = hostDoc.defaultView ?? window;

    // 移除同一段落可能存在的旧译文块，避免重复追加
    const existing = el.querySelectorAll('font.cf-web-trans[data-cf-injected="1"]');
    for (let i = 0; i < existing.length; i++) {
      existing[i].remove();
    }

    const serialized = serializeParagraphWithMasks(el);
    const fragment = reconstructTranslatedDom(hostDoc, translatedMaskedText, serialized.registry, {
      recoverDroppedVoids: true,
    });

    const transEl = hostDoc.createElement('font');
    transEl.className = 'notranslate cf-web-trans';
    transEl.setAttribute('translate', 'no');
    transEl.setAttribute('data-cf-injected', '1');
    transEl.setAttribute('data-testid', 'cf-web-trans-block');
    transEl.setAttribute('dir', 'auto');
    if (isRtlLanguage(settings.translation.targetLang)) {
      transEl.setAttribute('data-cf-rtl', '1');
    }

    // 在首次写入 data-cf-translated 之前保存宿主段落原本的字号、行高与颜色，避免仅译文模式下二次刷新读到 0px/transparent
    if (typeof hostWin.getComputedStyle === 'function') {
      try {
        if (!el.dataset.cfOrigFs && !el.hasAttribute('data-cf-translated')) {
          const cs = hostWin.getComputedStyle(el);
          if (cs.fontSize && cs.fontSize !== '0px') {
            el.dataset.cfOrigFs = cs.fontSize;
          }
          if (cs.lineHeight && cs.lineHeight !== '0px' && cs.lineHeight !== '0') {
            el.dataset.cfOrigLh = cs.lineHeight;
          }
          if (
            cs.color &&
            cs.color !== 'rgba(0, 0, 0, 0)' &&
            cs.color !== 'transparent' &&
            !/\/\s*0\s*\)$/.test(cs.color)
          ) {
            el.dataset.cfOrigColor = cs.color;
          }
        }
        if (el.dataset.cfOrigFs) {
          transEl.style.setProperty('--cf-host-fs', el.dataset.cfOrigFs);
        }
        if (el.dataset.cfOrigLh) {
          transEl.style.setProperty('--cf-host-lh', el.dataset.cfOrigLh);
        }
        if (el.dataset.cfOrigColor) {
          transEl.style.setProperty('--cf-host-color', el.dataset.cfOrigColor);
        }
      } catch {
        // ignore detached style query
      }
    }

    transEl.appendChild(fragment);
    const effectiveTheme = state.theme ?? settings.display.theme;
    transEl.setAttribute('data-cf-block-theme', effectiveTheme);
    el.setAttribute('data-cf-translated', '1');
    el.setAttribute('data-cf-block-id', block.id);
    if (el.getRootNode?.() !== document) {
      ensureShadowRootBilingualStyle(el);
      el.setAttribute('data-cf-block-mode', state.displayMode);
    }
    el.appendChild(transEl);
    if (!translatedElements.has(el)) {
      translatedElements.add(el);
      translatedElementCount += 1;
    }
  }

  function stopMutationWatcher(): void {
    if (mutationTimer !== null) {
      clearTimeout(mutationTimer);
      mutationTimer = null;
    }
    if (mutationObserver) {
      mutationObserver.disconnect();
      mutationObserver = null;
    }
    if (cleanupDynamicScrollListener) {
      cleanupDynamicScrollListener();
      cleanupDynamicScrollListener = null;
    }
  }

  function restoreOriginalDom(): void {
    runEpoch += 1;
    if (activeAbortController) {
      activeAbortController.abort();
      activeAbortController = null;
    }
    stopMutationWatcher();

    for (const root of getAllSearchRoots()) {
      const injectedNodes = root.querySelectorAll('[data-cf-injected="1"]');
      for (let i = 0; i < injectedNodes.length; i++) {
        injectedNodes[i].remove();
      }

      const markedBlocks = root.querySelectorAll('[data-cf-translated]');
      for (let i = 0; i < markedBlocks.length; i++) {
        const mb = markedBlocks[i] as HTMLElement;
        mb.removeAttribute('data-cf-translated');
        mb.removeAttribute('data-cf-block-id');
        mb.removeAttribute('data-cf-block-mode');
        if (mb.dataset) {
          delete mb.dataset.cfOrigFs;
          delete mb.dataset.cfOrigLh;
          delete mb.dataset.cfOrigColor;
        }
      }

      if (root !== document) {
        const shadowStyles = root.querySelectorAll('style[data-cf-shadow-style="1"]');
        for (let i = 0; i < shadowStyles.length; i++) {
          shadowStyles[i].remove();
        }
      }
    }
    unwrapOrphanInlineProseRuns(document);
    translatedElements = new WeakSet<HTMLElement>();
    translatedElementCount = 0;
    lastIncrementalDynamicTranslateAt = 0;

    state.active = false;
    state.phase = 'idle';
    state.error = undefined;
    state.errorCode = undefined;
    state.translatedBlocks = 0;
    state.totalBlocks = 0;
    state.cachedBlocks = 0;

    applyDocumentThemeAttributes();
    renderStatusPill();
    renderFloatingBall();
  }

  function prioritizeViewportBlocks(blocks: TranslatableBlock[]): TranslatableBlock[] {
    const vh = window.innerHeight || 800;
    const inView: TranslatableBlock[] = [];
    const rest: TranslatableBlock[] = [];

    for (const block of blocks) {
      try {
        const rect = block.element.getBoundingClientRect();
        if (rect.bottom >= -120 && rect.top <= vh + 520) {
          inView.push(block);
        } else {
          rest.push(block);
        }
      } catch {
        inView.push(block);
      }
    }
    return [...inView, ...rest];
  }

  async function translateBlockQueue(
    blocksToProcess: TranslatableBlock[],
    epoch: number,
    digest: SemanticDigest | undefined,
    signal: AbortSignal,
  ): Promise<void> {
    if (blocksToProcess.length === 0 || epoch !== runEpoch || signal.aborted) return;

    const prepared: Array<{
      block: TranslatableBlock;
      maskedText: string;
      memKey: string;
    }> = [];

    const targetLang = settings.translation.targetLang;
    for (const block of blocksToProcess) {
      if (block.element.hasAttribute('data-cf-translated') || inFlightElements.has(block.element)) {
        continue;
      }
      const serialized = serializeParagraphWithMasks(block.element);
      if (!serialized.maskedText.trim()) continue;
      const memKey = `${targetLang}|${state.resolvedExpertId || 'auto'}|${serialized.maskedText}`;
      const memHit = settings.cache.enabled ? memoryBlockTranslations.get(memKey) : undefined;
      if (memHit) {
        injectBlockTranslation(block, memHit);
        state.translatedBlocks += 1;
        state.cachedBlocks = (state.cachedBlocks ?? 0) + 1;
      } else {
        inFlightElements.add(block.element);
        prepared.push({
          block,
          maskedText: serialized.maskedText,
          memKey,
        });
      }
    }

    renderStatusPill();
    if (prepared.length === 0) return;

    const batchSize = Math.max(2, Math.min(16, settings.translation.batchSize || 8));
    const concurrency = Math.max(1, Math.min(6, settings.translation.concurrency || 3));

    const batches: Array<typeof prepared> = [];
    for (let i = 0; i < prepared.length; i += batchSize) {
      batches.push(prepared.slice(i, i + batchSize));
    }

    const batchContextByIndex: Array<Array<{ source: string; translation: string }>> = new Array(
      batches.length,
    );
    const batchErrors: string[] = [];
    let nextBatchIdx = 0;

    const getDocumentOrderPreceding = (beforeIdx: number): Array<{ source: string; translation: string }> => {
      const collected: Array<{ source: string; translation: string }> = [];
      for (let idx = beforeIdx - 1; idx >= 0 && collected.length < 3; idx--) {
        const prevItems = batchContextByIndex[idx];
        if (!prevItems || prevItems.length === 0) continue;
        for (let k = prevItems.length - 1; k >= 0 && collected.length < 3; k--) {
          collected.unshift(prevItems[k]);
        }
      }
      return collected;
    };

    const worker = async (): Promise<void> => {
      while (nextBatchIdx < batches.length) {
        if (epoch !== runEpoch || signal.aborted) return;
        const currentIdx = nextBatchIdx++;
        const batch = batches[currentIdx];
        if (!batch || batch.length === 0) continue;

        const nextBatch = batches[currentIdx + 1];
        const lookahead = nextBatch ? nextBatch.slice(0, 2).map((b) => b.block.plainText) : [];
        const preceding = getDocumentOrderPreceding(currentIdx);

        try {
          const res = await sendRuntimeMessage({
            type: 'WEBPAGE_TRANSLATE_BATCH',
            url: window.location.href,
            title: document.title,
            sourceLang: settings.translation.sourceLang,
            targetLang: settings.translation.targetLang,
            digest,
            precedingContext: preceding,
            items: batch.map((item) => ({ id: item.block.id, text: item.maskedText })),
            lookaheadContext: lookahead,
          });

          if (epoch !== runEpoch || signal.aborted) return;

          if (!res.ok) {
            batchErrors.push(res.error.message || '批次翻译失败');
            continue;
          }

          if (res.data.resolvedExpertId) {
            state.resolvedExpertId = res.data.resolvedExpertId;
          }
          if (res.data.resolvedExpertBadge) {
            state.resolvedExpertBadge = res.data.resolvedExpertBadge;
          }
          state.cachedBlocks = (state.cachedBlocks ?? 0) + (res.data.cachedParagraphHits || 0);

          const doneEntries: Array<{ source: string; translation: string }> = [];
          for (const item of batch) {
            const translated = res.data.translations[item.block.id];
            if (translated) {
              memoryBlockTranslations.set(item.memKey, translated);
              injectBlockTranslation(item.block, translated);
              state.translatedBlocks += 1;
              doneEntries.push({
                source: item.block.plainText,
                translation: translated,
              });
            }
          }
          batchContextByIndex[currentIdx] = doneEntries;
        } catch (err) {
          batchErrors.push(err instanceof Error ? err.message : String(err));
        } finally {
          for (const item of batch) {
            inFlightElements.delete(item.block.element);
          }
        }

        renderStatusPill();
        reportStateToBackground();
      }
    };

    const workers = Array.from({ length: Math.min(concurrency, batches.length) }, () => worker());
    await Promise.all(workers);

    if (batchErrors.length > 0 && state.translatedBlocks === 0) {
      throw new Error(batchErrors[0]);
    }
    if (batchErrors.length > 0) {
      state.error = `有 ${batchErrors.length} 个段落批次翻译失败（${batchErrors[0]}），其余段落已完成`;
      renderStatusPill();
      reportStateToBackground();
    }
  }

  function startDynamicDomMutationWatcher(epoch: number, digest: SemanticDigest | undefined): void {
    stopMutationWatcher();
    if (!document.body || typeof MutationObserver === 'undefined') return;

    const observedSubroots = new WeakSet<ParentNode>();
    const observedCommentBoxes = new WeakSet<Element>();
    const observeOptions: MutationObserverInit = {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['style', 'class', 'hidden', 'open', 'aria-expanded'],
    };

    let commentResizeObserver: ResizeObserver | null = null;
    const attachCommentResizeTargets = (): void => {
      if (typeof ResizeObserver === 'undefined') return;
      if (!commentResizeObserver) {
        commentResizeObserver = new ResizeObserver(() => {
          if (!state.active || epoch !== runEpoch) return;
          scheduleIncrementalRescan(90);
        });
      }
      const selector =
        '#comments, #coral_thread, #coral-shadow-container, [id*="coral"], [class*="o-comments"], [class*="coral-stream"], iframe';
      for (const r of [document, ...collectAccessibleSubroots(document)]) {
        const boxes = r.querySelectorAll(selector);
        for (let i = 0; i < boxes.length; i++) {
          const box = boxes[i];
          if (!observedCommentBoxes.has(box)) {
            observedCommentBoxes.add(box);
            commentResizeObserver.observe(box);
          }
        }
      }
    };

    const attachNewShadowRoots = (): boolean => {
      if (!mutationObserver) return false;
      let attachedNew = false;
      for (const sr of collectAccessibleSubroots(document)) {
        if (!observedSubroots.has(sr)) {
          observedSubroots.add(sr);
          const targetNode =
            typeof (sr as Document).body === 'object' && (sr as Document).body
              ? (sr as Document).body
              : sr;
          mutationObserver.observe(targetNode, observeOptions);
          attachedNew = true;
        }
      }
      attachCommentResizeTargets();
      return attachedNew;
    };

    const scheduleIncrementalRescan = (delayMs = 160): void => {
      if (mutationTimer !== null) clearTimeout(mutationTimer);
      mutationTimer = setTimeout(() => {
        mutationTimer = null;
        if (!state.active || epoch !== runEpoch || !activeAbortController) return;
        attachNewShadowRoots();
        wrapOrphanInlineProseRuns(document);
        const freshBlocks = scanTranslatableBlocks(document, {
          targetLang: settings.translation.targetLang,
        }).filter((b) => !b.element.hasAttribute('data-cf-translated'));
        if (freshBlocks.length === 0) return;
        const orderedFresh = prioritizeViewportBlocks(freshBlocks);
        lastIncrementalDynamicTranslateAt = Date.now();
        state.totalBlocks += orderedFresh.length;
        state.phase = 'translating';
        renderStatusPill();
        void translateBlockQueue(orderedFresh, epoch, digest, activeAbortController.signal)
          .then(() => {
            if (epoch === runEpoch && state.active) {
              lastIncrementalDynamicTranslateAt = Date.now();
              state.phase = 'ready';
              renderStatusPill();
              reportStateToBackground();
            }
          })
          .catch(() => {
            // keep already-translated blocks intact on incremental scroll error
          });
      }, delayMs);
    };

    mutationObserver = new MutationObserver((mutations) => {
      if (!state.active || epoch !== runEpoch) return;
      let hasExternalAddition = false;
      for (const m of mutations) {
        const targetNode = m.target.nodeType === 1 ? (m.target as Element) : m.target.parentElement;
        if (
          targetNode?.closest?.(
            '[data-cf-host], [data-cf-injected], [data-cf-trace], [data-cf-gloss], [data-cf-prose-group]',
          )
        ) {
          continue;
        }
        if (m.type === 'attributes') {
          if (targetNode && !targetNode.hasAttribute?.('data-cf-translated')) {
            hasExternalAddition = true;
            break;
          }
          continue;
        }
        for (let i = 0; i < m.addedNodes.length; i++) {
          const node = m.addedNodes[i];
          if (node.nodeType !== 1) continue;
          const el = node as Element;
          if (
            el.hasAttribute?.('data-cf-injected') ||
            el.hasAttribute?.('data-cf-host') ||
            el.hasAttribute?.('data-cf-trace') ||
            el.hasAttribute?.('data-cf-gloss') ||
            el.hasAttribute?.('data-cf-prose-group') ||
            el.hasAttribute?.('data-cf-shadow-style') ||
            el.closest?.(
              '[data-cf-host], [data-cf-injected], [data-cf-trace], [data-cf-gloss], [data-cf-prose-group]',
            )
          ) {
            continue;
          }
          hasExternalAddition = true;
          break;
        }
        if (hasExternalAddition) break;
      }

      if (!hasExternalAddition) return;
      scheduleIncrementalRescan(160);
    });

    mutationObserver.observe(document.body, observeOptions);
    attachNewShadowRoots();

    // 针对滚动到底部或点击「View comments」才异步加载脚本与 GraphQL 评论流的组件（如 FT Coral Talk），设置多阶段跟进扫描
    let scrollThrottleTimer: ReturnType<typeof setTimeout> | null = null;
    const stagedClickTimers = new Set<ReturnType<typeof setTimeout>>();

    const onScrollExpand = (): void => {
      if (!state.active || epoch !== runEpoch) return;
      if (scrollThrottleTimer !== null) return;
      scrollThrottleTimer = setTimeout(() => {
        scrollThrottleTimer = null;
        if (!state.active || epoch !== runEpoch) return;
        if (attachNewShadowRoots()) {
          scheduleIncrementalRescan(80);
        } else {
          scheduleIncrementalRescan(220);
        }
      }, 240);
    };

    const onPageClickExpand = (ev: MouseEvent): void => {
      if (!state.active || epoch !== runEpoch) return;
      const target = getComposedEventElement(ev);
      if (target?.closest?.('[data-cf-host]')) return;
      for (const delay of [180, 750, 1800, 3200]) {
        const tid = setTimeout(() => {
          stagedClickTimers.delete(tid);
          if (!state.active || epoch !== runEpoch) return;
          attachNewShadowRoots();
          scheduleIncrementalRescan(60);
        }, delay);
        stagedClickTimers.add(tid);
      }
    };

    window.addEventListener('scroll', onScrollExpand, { passive: true });
    document.addEventListener('click', onPageClickExpand, { passive: true });
    cleanupDynamicScrollListener = () => {
      if (scrollThrottleTimer !== null) {
        clearTimeout(scrollThrottleTimer);
        scrollThrottleTimer = null;
      }
      for (const tid of stagedClickTimers) {
        clearTimeout(tid);
      }
      stagedClickTimers.clear();
      if (commentResizeObserver) {
        commentResizeObserver.disconnect();
        commentResizeObserver = null;
      }
      window.removeEventListener('scroll', onScrollExpand);
      document.removeEventListener('click', onPageClickExpand);
    };
  }

  async function startWebpageTranslation(epoch: number): Promise<void> {
    if (activeAbortController) {
      activeAbortController.abort();
    }
    const controller = new AbortController();
    activeAbortController = controller;
    lastIncrementalDynamicTranslateAt = 0;

    try {
      // 同步最新配置
      const settingsRes = await sendRuntimeMessage({ type: 'GET_SETTINGS' });
      if (epoch !== runEpoch || controller.signal.aborted) return;
      if (settingsRes.ok) {
        settings = settingsRes.data;
      }

      const activeProfile = getActiveLlmProfile(settings);
      if (!isLlmProfileConfigured(activeProfile)) {
        state.active = false;
        state.phase = 'error';
        state.errorCode = 'LLM_NOT_CONFIGURED';
        state.error = `请先在弹窗填写 ${activeProfile.name || 'DeepSeek'} API Key`;
        applyDocumentThemeAttributes();
        renderStatusPill();
        renderFloatingBall();
        reportStateToBackground();
        return;
      }

      applyDocumentThemeAttributes();
      renderFloatingBall();

      wrapOrphanInlineProseRuns(document);
      const allBlocks = scanTranslatableBlocks(document, {
        targetLang: settings.translation.targetLang,
      });

      if (allBlocks.length === 0) {
        state.phase = 'ready';
        state.totalBlocks = 0;
        state.translatedBlocks = 0;
        renderStatusPill();
        reportStateToBackground();
        startDynamicDomMutationWatcher(epoch, undefined);
        return;
      }

      const orderedBlocks = prioritizeViewportBlocks(allBlocks);
      state.totalBlocks = orderedBlocks.length;
      state.translatedBlocks = 0;
      state.cachedBlocks = 0;

      const skeleton = extractPageSemanticSkeleton(document, window.location.href, {
        blocks: allBlocks,
        targetLang: settings.translation.targetLang,
      });

      const fastRoute = routeExpertHeuristic({
        url: skeleton.url,
        title: skeleton.title,
        metaDescription: skeleton.metaDescription,
        jsonLdTypes: skeleton.jsonLdTypes,
        headings: skeleton.headings,
        sampleText: skeleton.sampleText,
        codeDensity: skeleton.codeDensity,
        hasMath: skeleton.hasMath,
        configuredExpertId: settings.refine.expertId,
        customExperts: settings.refine.customExperts,
      });
      state.resolvedExpertId = fastRoute.expertId;
      state.resolvedExpertBadge = fastRoute.badge;
      renderStatusPill();
      reportStateToBackground();

      let digest: SemanticDigest | undefined;
      if (settings.refine.enabled) {
        const preflightRes = await sendRuntimeMessage({
          type: 'WEBPAGE_PREFLIGHT',
          url: skeleton.url,
          title: skeleton.title,
          htmlLang: skeleton.htmlLang,
          metaDescription: skeleton.metaDescription,
          jsonLdTypes: skeleton.jsonLdTypes,
          headings: skeleton.headings,
          sampleText: skeleton.sampleText,
          candidateTerms: skeleton.candidateTerms,
          codeDensity: skeleton.codeDensity,
          hasMath: skeleton.hasMath,
          sourceLang: settings.translation.sourceLang,
          targetLang: settings.translation.targetLang,
        });

        if (epoch !== runEpoch || controller.signal.aborted) return;

        if (!preflightRes.ok) {
          state.active = false;
          state.phase = 'error';
          state.errorCode = preflightRes.error.code;
          state.error = preflightRes.error.message;
          applyDocumentThemeAttributes();
          renderStatusPill();
          renderFloatingBall();
          reportStateToBackground();
          return;
        }

        digest = preflightRes.data;
        state.digest = digest;
        state.resolvedExpertId = digest.expertId;
        state.resolvedExpertBadge = digest.domainBadge;
        state.termCount = digest.glossary?.length ?? 0;
      } else {
        state.digest = undefined;
        state.termCount = settings.translation.customGlossary.length;
      }

      state.phase = 'translating';
      renderStatusPill();
      reportStateToBackground();

      await translateBlockQueue(orderedBlocks, epoch, digest, controller.signal);

      if (epoch !== runEpoch || controller.signal.aborted) return;

      state.phase = 'ready';
      renderStatusPill();
      renderFloatingBall();
      reportStateToBackground();
      startDynamicDomMutationWatcher(epoch, digest);
    } catch (err) {
      if (epoch !== runEpoch || controller.signal.aborted) return;
      state.active = false;
      state.phase = 'error';
      state.error =
        err instanceof Error ? err.message : '翻译请求失败，请检查模型配置或稍后重试。';
      applyDocumentThemeAttributes();
      renderStatusPill();
      renderFloatingBall();
      reportStateToBackground();
    }
  }

  function activateStartCommand(
    displayMode?: WebpageDisplayMode,
    theme?: WebpageThemePreset,
  ): WebpageTranslateState {
    const prevMode = state.displayMode;
    const prevTheme = state.theme;
    if (displayMode) {
      state.displayMode = displayMode;
      settings.display.mode = displayMode;
    }
    if (theme) {
      state.theme = theme;
      settings.display.theme = theme;
    }

    // 若当前已在分析、翻译中或已完成，且只是切换模式/主题或收到后台广播同步，则毫秒级无感刷新样式即可！
    if (
      state.active &&
      (state.phase === 'analyzing' || state.phase === 'translating' || state.phase === 'ready')
    ) {
      applyDocumentThemeAttributes();
      renderStatusPill();
      renderFloatingBall();
      if (state.displayMode !== prevMode || state.theme !== prevTheme) {
        reportStateToBackground();
      }
      return getStateSnapshot();
    }

    runEpoch += 1;
    const currentEpoch = runEpoch;
    const preview = routeExpertHeuristic({
      url: window.location.href,
      title: document.title,
      configuredExpertId: settings.refine.expertId,
      customExperts: settings.refine.customExperts,
    });

    state.active = true;
    state.phase = 'analyzing';
    state.error = undefined;
    state.errorCode = undefined;
    state.resolvedExpertId = preview.expertId;
    state.resolvedExpertBadge = preview.badge;

    applyDocumentThemeAttributes();
    renderStatusPill();
    renderFloatingBall();
    reportStateToBackground();

    void startWebpageTranslation(currentEpoch);
    return getStateSnapshot();
  }

  function triggerCatchUpForFreshViewportBlocks(
    source: 'float-ball' | 'shortcut' = 'float-ball',
  ): boolean {
    if (
      !state.active ||
      (state.phase !== 'ready' && state.phase !== 'translating') ||
      !activeAbortController ||
      translatedElementCount === 0
    ) {
      return false;
    }
    wrapOrphanInlineProseRuns(document);
    const freshBlocks = scanTranslatableBlocks(document, {
      targetLang: settings.translation.targetLang,
    }).filter((b) => !b.element.hasAttribute('data-cf-translated'));
    if (freshBlocks.length === 0) {
      // 若用户刚打开评论抽屉且动态观察器在过去 1.8 秒内已自动完成新评论翻译，此时首次点击悬浮「译」按钮唤醒进度胶囊确认即可，避免误将整页清空还原
      if (
        source === 'float-ball' &&
        lastIncrementalDynamicTranslateAt > 0 &&
        Date.now() - lastIncrementalDynamicTranslateAt < 1800
      ) {
        lastIncrementalDynamicTranslateAt = 0;
        renderStatusPill();
        statusPillEl?.removeAttribute('data-collapsed');
        scheduleStatusPillAutoCollapse(2000);
        return true;
      }
      return false;
    }

    const vh = window.innerHeight || 800;
    const visibleFresh = freshBlocks.filter((b) => {
      try {
        const r = b.element.getBoundingClientRect();
        return r.bottom > 0 && r.top < vh;
      } catch {
        return false;
      }
    });
    if (visibleFresh.length === 0) return false;

    const notYetQueued = freshBlocks.filter((b) => !inFlightElements.has(b.element));
    if (notYetQueued.length === 0) {
      // 新展开的评论块已由 MutationObserver 送入后台翻译队列中，保持任务继续并唤醒状态胶囊提示进度，绝不误触发整页还原
      renderStatusPill();
      statusPillEl?.removeAttribute('data-collapsed');
      return true;
    }

    const epoch = runEpoch;
    const ordered = prioritizeViewportBlocks(notYetQueued);
    state.totalBlocks += ordered.length;
    state.phase = 'translating';
    renderStatusPill();
    reportStateToBackground();
    void translateBlockQueue(ordered, epoch, state.digest, activeAbortController.signal)
      .then(() => {
        if (epoch === runEpoch && state.active) {
          state.phase = 'ready';
          renderStatusPill();
          reportStateToBackground();
        }
      })
      .catch(() => {
        for (const b of ordered) {
          inFlightElements.delete(b.element);
        }
        if (epoch === runEpoch && state.active) {
          state.phase = 'ready';
          renderStatusPill();
        }
      });
    return true;
  }

  function handleUserToggleTrigger(source: 'float-ball' | 'shortcut' = 'shortcut'): void {
    if (state.active) {
      // 若页面已完成首轮精翻，但用户刚展开评论抽屉（当前视口内出现全新的未翻译评论块）后点击了「译」，优先补翻新展开内容而非整页清空还原
      if (triggerCatchUpForFreshViewportBlocks(source)) {
        return;
      }
      restoreOriginalDom();
      reportStateToBackground();
    } else {
      activateStartCommand();
    }
  }

  // ============================================================
  // 点词权威双语词典（外科手术级单字符边界命中检测 + 渐进式双阶段悬浮卡）
  // ============================================================

  function hitTestWordAtPoint(
    clientX: number,
    clientY: number,
    targetEl: Element | null,
  ): WordClickHitResult | null {
    if (!targetEl) return null;
    if (targetEl.closest?.('[data-cf-host]')) return null;
    if (
      targetEl.closest?.(IGNORED_CLICK_ANCESTOR_SELECTOR) ||
      (targetEl as HTMLElement).isContentEditable
    ) {
      return null;
    }

    const buildHitFromExistingTrace = (traceEl: HTMLElement): WordClickHitResult | null => {
      const wordTextNode = findPrimaryWordTextNodeInTrace(traceEl);
      if (!wordTextNode) return null;
      const rawWord = wordTextNode.data;
      const word = traceEl.getAttribute('data-cf-word') || normalizeLookupWord(rawWord);
      if (!word) return null;

      const wordRange = document.createRange();
      wordRange.setStart(wordTextNode, 0);
      wordRange.setEnd(wordTextNode, wordTextNode.data.length);
      const traceRect = traceEl.getBoundingClientRect();
      const wordRect =
        traceRect.width > 0 || traceRect.height > 0 ? traceRect : wordRange.getBoundingClientRect();
      const ctxInfo = extractCleanSourceParagraphContext(wordTextNode, 0);

      return {
        word,
        rawWord,
        wordRange,
        wordRect,
        existingTraceEl: traceEl,
        sentence: ctxInfo.sentence,
        ...(ctxInfo.sentenceTranslation
          ? { sentenceTranslation: ctxInfo.sentenceTranslation }
          : {}),
      };
    };

    const clickedTraceEl = targetEl.closest?.('[data-cf-trace="1"]') as HTMLElement | null;
    if (clickedTraceEl) {
      return buildHitFromExistingTrace(clickedTraceEl);
    }

    const insideInjectedTrans = Boolean(
      targetEl.closest?.('font.cf-web-trans[data-cf-injected="1"]'),
    );

    const targetRoot = targetEl.getRootNode?.();
    const preferredRoot =
      targetRoot && (targetRoot === document || typeof (targetRoot as ShadowRoot).host !== 'undefined')
        ? (targetRoot as Document | ShadowRoot)
        : undefined;

    const caret = resolveCaretAtPoint(clientX, clientY, preferredRoot);
    if (!caret) return null;

    const { textNode, offset } = caret;
    const parentEl = textNode.parentElement;
    if (!parentEl) return null;
    if (
      parentEl.closest?.('[data-cf-host]') ||
      parentEl.closest?.(IGNORED_CLICK_ANCESTOR_SELECTOR) ||
      parentEl.isContentEditable
    ) {
      return null;
    }

    const caretTraceEl = parentEl.closest?.('[data-cf-trace="1"]') as HTMLElement | null;
    if (caretTraceEl) {
      const traceRect = caretTraceEl.getBoundingClientRect();
      if (
        (traceRect.width === 0 && traceRect.height === 0) ||
        (clientX >= traceRect.left - 4 &&
          clientX <= traceRect.right + 4 &&
          clientY >= traceRect.top - 4 &&
          clientY <= traceRect.bottom + 4)
      ) {
        return buildHitFromExistingTrace(caretTraceEl);
      }
      return null;
    }

    const text = textNode.data;
    if (!text || !text.trim()) return null;

    const candidateIndices: number[] = [];
    if (offset >= 0 && offset < text.length) candidateIndices.push(offset);
    if (offset - 1 >= 0 && offset - 1 < text.length) candidateIndices.push(offset - 1);

    let matchedIdx = -1;
    for (const idx of candidateIndices) {
      const probeToken = extractWordAtOffset(text, idx);
      if (!probeToken) continue;

      const charRange = document.createRange();
      charRange.setStart(textNode, idx);
      charRange.setEnd(textNode, idx + 1);
      const charRect = charRange.getBoundingClientRect();

      if (
        (charRect.width > 0 || charRect.height > 0) &&
        clientX >= charRect.left - 4 &&
        clientX <= charRect.right + 4 &&
        clientY >= charRect.top - 4 &&
        clientY <= charRect.bottom + 4
      ) {
        matchedIdx = idx;
        break;
      }
    }

    if (matchedIdx < 0) return null;

    const extracted = extractWordAtOffset(text, matchedIdx);
    if (!extracted) return null;

    const targetNorm = normalizeLanguageCode(settings.translation.targetLang);

    // 若点击位置位于已注入的目标语言译文块内，仅允许查询内嵌拉丁外语术语，跳过中文译文自身
    if (insideInjectedTrans) {
      const isEmbeddedLatin = /^[A-Za-z\u00C0-\u024F][A-Za-z\u00C0-\u024F'-]{1,47}$/.test(
        extracted.rawWord,
      );
      if (!isEmbeddedLatin || targetNorm === 'en') {
        return null;
      }
    }

    const ctxInfo = extractCleanSourceParagraphContext(textNode, extracted.startOffset);

    // 当目标语言为中文时，过滤非日语上下文中的纯汉字点击，避免在中文页面误弹词典
    if (targetNorm.startsWith('zh') && /^[\u4e00-\u9fff]+$/.test(extracted.word)) {
      const isJapaneseLangAttr = Boolean(parentEl.closest?.('[lang^="ja"], [lang^="JA"]'));
      if (!ctxInfo.hasJapaneseKana && !isJapaneseLangAttr) {
        return null;
      }
    }

    const wordRange = document.createRange();
    wordRange.setStart(textNode, extracted.startOffset);
    wordRange.setEnd(textNode, extracted.endOffset);
    const wordRect = wordRange.getBoundingClientRect();

    return {
      word: extracted.word,
      rawWord: extracted.rawWord,
      wordRange,
      wordRect,
      sentence: ctxInfo.sentence,
      ...(ctxInfo.sentenceTranslation
        ? { sentenceTranslation: ctxInfo.sentenceTranslation }
        : {}),
    };
  }

  function clampDictionaryCardPosition(
    card: HTMLDivElement,
    wordRect: DOMRect,
    proseColumnRect?: DOMRect | null,
  ): void {
    const vw = window.innerWidth || 1280;
    const vh = window.innerHeight || 800;
    const cardWidth = Math.min(304, vw - 24);
    const measuredHeight = card.getBoundingClientRect().height || 205;

    const pos = computeNonOccludingDictCardPosition({
      wordRect,
      proseColumnRect: proseColumnRect ?? null,
      cardWidth,
      cardHeight: measuredHeight,
      viewportWidth: vw,
      viewportHeight: vh,
    });

    card.style.left = `${pos.left}px`;
    card.style.top = `${pos.top}px`;
    card.setAttribute('data-placement', pos.placement);
  }

  async function playDictionaryAudio(
    entry: DictionaryEntry,
    accent: 'uk' | 'us',
    btnEl?: HTMLButtonElement | null,
  ): Promise<void> {
    stopActiveDictionaryAudio();
    if (btnEl) {
      btnEl.setAttribute('data-playing', '1');
    }

    const clearPlaying = () => {
      btnEl?.removeAttribute('data-playing');
    };

    const speakWithBrowserFallback = (lang: string) => {
      try {
        if (typeof window.speechSynthesis !== 'undefined' && typeof SpeechSynthesisUtterance !== 'undefined') {
          const utter = new SpeechSynthesisUtterance(entry.word);
          utter.lang = lang;
          utter.rate = 0.96;
          utter.onend = clearPlaying;
          utter.onerror = clearPlaying;
          window.speechSynthesis.speak(utter);
          return;
        }
      } catch {
        // ignore speech synthesis restrictions
      }
      clearPlaying();
    };

    const res = await sendRuntimeMessage({
      type: 'FETCH_WORD_AUDIO',
      word: entry.word,
      accent,
      audioQuery: accent === 'uk' ? entry.ukAudioQuery : entry.usAudioQuery,
      audioUrl: accent === 'uk' ? entry.ukAudioUrl : entry.usAudioUrl,
    });

    if (!res.ok) {
      speakWithBrowserFallback(accent === 'uk' ? 'en-GB' : 'en-US');
      return;
    }

    if (res.data.dataUrl && typeof Audio !== 'undefined') {
      try {
        const audio = new Audio(res.data.dataUrl);
        activeAudioEl = audio;
        audio.addEventListener('ended', clearPlaying, { once: true });
        audio.addEventListener(
          'error',
          () => {
            speakWithBrowserFallback(res.data.fallbackLang);
          },
          { once: true },
        );
        await audio.play();
        return;
      } catch {
        speakWithBrowserFallback(res.data.fallbackLang);
        return;
      }
    }

    speakWithBrowserFallback(res.data.fallbackLang);
  }

  function openDictionaryCardForHit(hit: WordClickHitResult): void {
    dismissSelectionUi();
    dismissDictionaryCard();

    const seq = ++dictLookupSeq;
    const traceRef: { el: HTMLElement | null; range: Range | null } = {
      el: hit.existingTraceEl ?? null,
      range: hit.wordRange,
    };
    activeCardTraceRef = traceRef;
    setNonDestructiveWordHighlight(hit.wordRange);

    const syncTraceForEntry = (entry: DictionaryEntry, isContextualStage: boolean) => {
      if (!settings.dictionary.wordTrace || !settings.dictionary.enabled) {
        return;
      }
      const gloss = extractConciseWordGloss(entry);
      if (!gloss) return;
      const isContextual = Boolean(
        isContextualStage || entry.contextualGloss || entry.contextualMeaning,
      );
      traceRef.el = applyOrUpdateWordTrace({
        word: entry.word || hit.word,
        range: hit.wordRange,
        existingTrace: traceRef.el,
        gloss,
        traceStyle: settings.dictionary.traceStyle,
        isContextual,
      });
      if (traceRef.el) {
        setNonDestructiveWordHighlight(hit.wordRange);
        const updatedRect = traceRef.el.getBoundingClientRect();
        if (updatedRect.width > 0 || updatedRect.height > 0) {
          hit.wordRect = updatedRect;
        }
      }
    };

    const host = ensureUiHost();
    const card = document.createElement('div');
    card.className = 'cf-web-dict-card notranslate';
    card.setAttribute('data-cf-host', '1');
    card.setAttribute('data-testid', 'cf-web-dict-card');
    card.setAttribute('data-word', hit.word);
    card.setAttribute('data-expanded', '0');

    let cardUserDragged = false;
    const getProseColumnRect = (): DOMRect | null => {
      const startNode = hit.wordRange.startContainer;
      const baseEl =
        startNode.nodeType === 1 ? (startNode as Element) : startNode.parentElement;
      const proseBlock = baseEl?.closest?.(
        'p, li, blockquote, h1, h2, h3, h4, h5, h6, dd, td, .coral-comment-body',
      );
      if (!proseBlock) return null;
      const rect = proseBlock.getBoundingClientRect();
      return rect.width > 0 || rect.height > 0 ? rect : null;
    };
    const repositionCardIfAuto = (): void => {
      if (!cardUserDragged) {
        clampDictionaryCardPosition(card, hit.wordRect, getProseColumnRect());
      }
    };

    const openedScrollY = window.scrollY || 0;
    const onWindowScrollDismiss = (): void => {
      if (Math.abs((window.scrollY || 0) - openedScrollY) > 84) {
        dismissDictionaryCard();
      }
    };
    window.addEventListener('scroll', onWindowScrollDismiss, { passive: true });
    (card as HTMLDivElement & { __cfCleanupScroll?: () => void }).__cfCleanupScroll = () => {
      window.removeEventListener('scroll', onWindowScrollDismiss);
    };

    let currentEntry: DictionaryEntry = {
      word: hit.word,
      meanings: [],
      examples: [],
      providerSource: 'authoritative',
      fetchedAt: Date.now(),
    };
    let currentWbEntry: WordbookEntry | undefined;
    let isSavedInWordbook = false;
    let wbBusy = false;

    const currentContextSnapshot: WordbookContextSnapshot = {
      sentence: hit.sentence,
      ...(hit.sentenceTranslation ? { sentenceTranslation: hit.sentenceTranslation } : {}),
      pageTitle: document.title || normalizeHostname(window.location.href) || '网页阅读',
      pageUrl: window.location.href,
      hostname: normalizeHostname(window.location.href),
      capturedAt: Date.now(),
    };

    // 1. Header
    const header = document.createElement('div');
    header.className = 'cf-dict-header';

    const headWrap = document.createElement('div');
    headWrap.className = 'cf-dict-headword-wrap';

    const headRow = document.createElement('div');
    headRow.className = 'cf-dict-headword-row';

    const headwordEl = document.createElement('span');
    headwordEl.className = 'cf-dict-headword';
    headwordEl.setAttribute('data-testid', 'cf-dict-word');
    headwordEl.textContent = hit.word;

    const lemmaBadgeEl = document.createElement('span');
    lemmaBadgeEl.className = 'cf-dict-lemma-badge';
    lemmaBadgeEl.style.display = 'none';

    headRow.appendChild(headwordEl);
    headRow.appendChild(lemmaBadgeEl);

    const tagsRow = document.createElement('div');
    tagsRow.className = 'cf-dict-tags-row';
    tagsRow.style.display = 'none';

    headWrap.appendChild(headRow);
    headWrap.appendChild(tagsRow);

    const headerActions = document.createElement('div');
    headerActions.className = 'cf-dict-header-actions';

    const wbBtn = document.createElement('button');
    wbBtn.type = 'button';
    wbBtn.className = 'cf-dict-wordbook-btn';
    wbBtn.setAttribute('data-testid', 'cf-dict-wordbook-btn');
    wbBtn.setAttribute('data-saved', '0');
    wbBtn.textContent = '☆ 加入单词本';

    const updateWbButtonDom = () => {
      if (isSavedInWordbook) {
        const cnt = currentWbEntry?.lookupCount ?? 1;
        wbBtn.setAttribute('data-saved', '1');
        wbBtn.textContent = `★ 已入单词本 · ${cnt}次`;
      } else {
        wbBtn.setAttribute('data-saved', '0');
        wbBtn.textContent = '☆ 加入单词本';
      }
      if (dictOpenWbBtnEl) {
        dictOpenWbBtnEl.textContent = `📒 打开单词本 (${latestWordbookTotal}) ↗`;
      }
    };

    wbBtn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      if (wbBusy) return;
      wbBusy = true;

      if (isSavedInWordbook) {
        const targetId =
          currentWbEntry?.id ||
          (currentEntry.lemma || currentEntry.word).trim().toLowerCase();
        void sendRuntimeMessage({
          type: 'WORDBOOK_DELETE',
          id: targetId,
        }).then((res) => {
          wbBusy = false;
          if (seq !== dictLookupSeq || !card.isConnected) return;
          if (res.ok) {
            isSavedInWordbook = false;
            currentWbEntry = undefined;
            latestWordbookTotal = res.data.stats.totalCount;
            if (traceRef.el && traceRef.el.isConnected) {
              unwrapWordTrace(traceRef.el, hit.wordRange);
              traceRef.el = null;
              setNonDestructiveWordHighlight(hit.wordRange);
            }
            updateWbButtonDom();
          }
        });
      } else {
        void sendRuntimeMessage({
          type: 'WORDBOOK_UPSERT',
          entry: currentEntry,
          context: {
            ...currentContextSnapshot,
            ...(currentEntry.contextualMeaning
              ? { contextualMeaning: currentEntry.contextualMeaning }
              : {}),
          },
        }).then((res) => {
          wbBusy = false;
          if (seq !== dictLookupSeq || !card.isConnected) return;
          if (res.ok) {
            isSavedInWordbook = true;
            currentWbEntry = res.data.entry;
            latestWordbookTotal = res.data.stats.totalCount;
            syncTraceForEntry(
              currentEntry,
              Boolean(currentEntry.contextualGloss || currentEntry.contextualMeaning),
            );
            updateWbButtonDom();
          }
        });
      }
    });

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'cf-web-pill-close';
    closeBtn.setAttribute('data-testid', 'cf-dict-close');
    closeBtn.setAttribute('title', '关闭词典卡片 (Esc)');
    closeBtn.textContent = '×';
    closeBtn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      dismissDictionaryCard();
    });

    headerActions.appendChild(wbBtn);
    headerActions.appendChild(closeBtn);
    header.appendChild(headWrap);
    header.appendChild(headerActions);

    // 允许读者按住词典标题栏自由拖拽到任意不挡视线的位置
    let headerDragging = false;
    let dragStartX = 0;
    let dragStartY = 0;
    let dragStartLeft = 0;
    let dragStartTop = 0;
    header.addEventListener('pointerdown', (ev) => {
      if (ev.button !== 0) return;
      const evtEl = ev.target as Element | null;
      if (evtEl?.closest?.('button')) return;
      headerDragging = true;
      dragStartX = ev.clientX;
      dragStartY = ev.clientY;
      const rect = card.getBoundingClientRect();
      dragStartLeft = rect.left;
      dragStartTop = rect.top;
      card.setAttribute('data-dragging', '1');
      try {
        header.setPointerCapture(ev.pointerId);
      } catch {
        // ignore synthetic events
      }
    });
    header.addEventListener('pointermove', (ev) => {
      if (!headerDragging) return;
      const dx = ev.clientX - dragStartX;
      const dy = ev.clientY - dragStartY;
      if (Math.abs(dx) > 3 || Math.abs(dy) > 3) {
        cardUserDragged = true;
      }
      const rect = card.getBoundingClientRect();
      const vw = window.innerWidth || 1280;
      const vh = window.innerHeight || 800;
      const nextLeft = Math.max(8, Math.min(vw - rect.width - 8, Math.round(dragStartLeft + dx)));
      const nextTop = Math.max(8, Math.min(vh - Math.min(rect.height, 80) - 8, Math.round(dragStartTop + dy)));
      card.style.left = `${nextLeft}px`;
      card.style.top = `${nextTop}px`;
    });
    header.addEventListener('pointerup', (ev) => {
      if (!headerDragging) return;
      headerDragging = false;
      card.removeAttribute('data-dragging');
      try {
        header.releasePointerCapture(ev.pointerId);
      } catch {
        // ignore
      }
    });

    // 2. Phonetics & Audio Row
    const phoneticsRow = document.createElement('div');
    phoneticsRow.className = 'cf-dict-phonetics-row';

    const ukAudioBtn = document.createElement('button');
    ukAudioBtn.type = 'button';
    ukAudioBtn.className = 'cf-dict-audio-btn';
    ukAudioBtn.setAttribute('data-testid', 'cf-dict-audio-uk');
    ukAudioBtn.textContent = '🇬🇧 英 🔊';
    ukAudioBtn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      void playDictionaryAudio(currentEntry, 'uk', ukAudioBtn);
    });

    const usAudioBtn = document.createElement('button');
    usAudioBtn.type = 'button';
    usAudioBtn.className = 'cf-dict-audio-btn';
    usAudioBtn.setAttribute('data-testid', 'cf-dict-audio-us');
    usAudioBtn.textContent = '🇺🇸 美 🔊';
    usAudioBtn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      void playDictionaryAudio(currentEntry, 'us', usAudioBtn);
    });

    phoneticsRow.appendChild(ukAudioBtn);
    phoneticsRow.appendChild(usAudioBtn);

    // 3. Scrollable Body (AI Context + Authoritative Meanings + Examples)
    const body = document.createElement('div');
    body.className = 'cf-dict-body';

    const aiBannerEl = document.createElement('div');
    aiBannerEl.className = 'cf-dict-ai-banner';
    aiBannerEl.setAttribute('data-testid', 'cf-dict-ai-context');
    const aiLabelEl = document.createElement('div');
    aiLabelEl.className = 'cf-dict-ai-label';
    aiLabelEl.textContent = '✦ 本文语境';
    const aiMeaningEl = document.createElement('div');
    aiMeaningEl.className = 'cf-dict-ai-meaning';
    aiBannerEl.appendChild(aiLabelEl);
    aiBannerEl.appendChild(aiMeaningEl);

    if (settings.dictionary.aiContextEnrich) {
      aiBannerEl.setAttribute('data-loading', '1');
      aiMeaningEl.textContent = 'AI 正在结合当前原句精准定意...';
    } else {
      aiBannerEl.style.display = 'none';
    }

    const meaningsContainer = document.createElement('div');
    meaningsContainer.className = 'cf-dict-meanings-list';
    meaningsContainer.setAttribute('data-testid', 'cf-dict-meanings');
    const initialHint = document.createElement('div');
    initialHint.className = 'cf-dict-empty-hint';
    initialHint.textContent = '正在检索权威双解词典...';
    meaningsContainer.appendChild(initialHint);

    const examplesContainer = document.createElement('div');
    examplesContainer.className = 'cf-dict-examples-section';
    examplesContainer.setAttribute('data-testid', 'cf-dict-examples');
    examplesContainer.setAttribute('data-has-examples', '0');

    const expandBtn = document.createElement('button');
    expandBtn.type = 'button';
    expandBtn.className = 'cf-dict-expand-btn';
    expandBtn.setAttribute('data-testid', 'cf-dict-expand-btn');
    expandBtn.setAttribute('data-has-extra', '0');
    expandBtn.textContent = '展开英解与例句 ▾';
    expandBtn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      const nextExpanded = card.getAttribute('data-expanded') === '1' ? '0' : '1';
      card.setAttribute('data-expanded', nextExpanded);
      expandBtn.textContent = nextExpanded === '1' ? '收起详释 ▴' : '展开英解与例句 ▾';
      repositionCardIfAuto();
    });

    body.appendChild(aiBannerEl);
    body.appendChild(meaningsContainer);
    body.appendChild(expandBtn);
    body.appendChild(examplesContainer);

    // 4. Footer
    const footer = document.createElement('div');
    footer.className = 'cf-dict-footer';

    const openWbBtn = document.createElement('button');
    openWbBtn.type = 'button';
    openWbBtn.className = 'cf-dict-open-wb-btn';
    openWbBtn.setAttribute('data-testid', 'cf-dict-open-wordbook');
    openWbBtn.textContent = `📒 打开单词本 (${latestWordbookTotal}) ↗`;
    openWbBtn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      void sendRuntimeMessage({ type: 'OPEN_OPTIONS', tab: 'wordbook' });
    });
    dictOpenWbBtnEl = openWbBtn;

    const triggerSwitch = document.createElement('div');
    triggerSwitch.className = 'cf-dict-trigger-switch';

    const triggerDefs: Array<{ label: string; mode: DictionaryTriggerMode; enabled: boolean }> = [
      { label: '单击', mode: 'click', enabled: true },
      { label: '双击', mode: 'dblclick', enabled: true },
      { label: '暂停', mode: 'off', enabled: false },
    ];

    const triggerBtns: HTMLButtonElement[] = [];
    const syncTriggerButtons = () => {
      const activeKey = !settings.dictionary.enabled
        ? 'off'
        : settings.dictionary.triggerMode;
      triggerDefs.forEach((def, idx) => {
        const b = triggerBtns[idx];
        if (b) {
          b.setAttribute('data-active', activeKey === def.mode ? '1' : '0');
        }
      });
    };

    for (const def of triggerDefs) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'cf-dict-trigger-opt';
      b.textContent = def.label;
      b.addEventListener('click', (ev) => {
        ev.stopPropagation();
        settings.dictionary.enabled = def.enabled;
        settings.dictionary.triggerMode = def.mode;
        syncTriggerButtons();
        void sendRuntimeMessage({
          type: 'UPDATE_SETTINGS',
          patch: {
            dictionary: {
              enabled: def.enabled,
              triggerMode: def.mode,
            },
          },
        });
        if (!def.enabled || def.mode === 'off') {
          if (!def.enabled) {
            unwrapAllWordTraces(traceRef);
          }
          dismissDictionaryCard();
        }
      });
      triggerBtns.push(b);
      triggerSwitch.appendChild(b);
    }
    syncTriggerButtons();

    const footerControls = document.createElement('div');
    footerControls.className = 'cf-dict-footer-controls';

    const traceBtn = document.createElement('button');
    traceBtn.type = 'button';
    traceBtn.className = 'cf-dict-trace-btn';
    traceBtn.setAttribute('data-testid', 'cf-dict-trace-btn');
    traceBtn.setAttribute('title', '查词后在单词原位保留词义留痕');
    const syncTraceBtnUi = () => {
      const traceOn = Boolean(settings.dictionary.wordTrace);
      traceBtn.setAttribute('data-active', traceOn ? '1' : '0');
      traceBtn.textContent = traceOn ? '✓ 留痕' : '留痕';
    };
    syncTraceBtnUi();
    traceBtn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      const nextTrace = !settings.dictionary.wordTrace;
      settings.dictionary.wordTrace = nextTrace;
      syncTraceBtnUi();
      if (!nextTrace) {
        unwrapAllWordTraces(traceRef);
        setNonDestructiveWordHighlight(hit.wordRange);
      } else {
        syncTraceForEntry(
          currentEntry,
          Boolean(currentEntry.contextualGloss || currentEntry.contextualMeaning),
        );
      }
      void sendRuntimeMessage({
        type: 'UPDATE_SETTINGS',
        patch: {
          dictionary: {
            wordTrace: nextTrace,
          },
        },
      });
    });
    dictTraceBtnEl = traceBtn;

    footerControls.appendChild(traceBtn);
    footerControls.appendChild(triggerSwitch);

    footer.appendChild(openWbBtn);
    footer.appendChild(footerControls);

    card.appendChild(header);
    card.appendChild(phoneticsRow);
    card.appendChild(body);
    card.appendChild(footer);
    host.appendChild(card);
    dictCardEl = card;
    repositionCardIfAuto();

    const renderEntryIntoCard = (entry: DictionaryEntry, isFinalStage: boolean) => {
      currentEntry = entry;
      headwordEl.textContent = entry.word || hit.word;

      if (entry.lemma && entry.lemma.toLowerCase() !== (entry.word || hit.word).toLowerCase()) {
        lemmaBadgeEl.textContent = `原型 ${entry.lemma}`;
        lemmaBadgeEl.style.display = 'inline-flex';
      } else {
        lemmaBadgeEl.style.display = 'none';
      }

      // 柯林斯星级与考试标签
      while (tagsRow.firstChild) tagsRow.removeChild(tagsRow.firstChild);
      if (entry.collinsStar && entry.collinsStar > 0) {
        const starSpan = document.createElement('span');
        starSpan.className = 'cf-dict-stars';
        starSpan.textContent = '★'.repeat(Math.min(5, entry.collinsStar));
        starSpan.setAttribute('title', `柯林斯 ${entry.collinsStar} 星高频核心词`);
        tagsRow.appendChild(starSpan);
      }
      if (entry.examTags && entry.examTags.length > 0) {
        for (const tag of entry.examTags.slice(0, 5)) {
          const tagEl = document.createElement('span');
          tagEl.className = 'cf-dict-exam-tag';
          tagEl.textContent = tag;
          tagsRow.appendChild(tagEl);
        }
      }
      tagsRow.style.display = tagsRow.childNodes.length > 0 ? 'flex' : 'none';

      // 英美音标
      const cleanUk = entry.ukPhonetic ? entry.ukPhonetic.replace(/^\/+|\/+$/g, '') : '';
      const cleanUs = entry.usPhonetic ? entry.usPhonetic.replace(/^\/+|\/+$/g, '') : '';
      ukAudioBtn.textContent = cleanUk ? `🇬🇧 英 /${cleanUk}/ 🔊` : '🇬🇧 英 🔊';
      usAudioBtn.textContent = cleanUs ? `🇺🇸 美 /${cleanUs}/ 🔊` : '🇺🇸 美 🔊';

      // AI 本文语境横幅
      if (entry.contextualMeaning) {
        aiBannerEl.style.display = 'flex';
        aiBannerEl.removeAttribute('data-loading');
        aiLabelEl.textContent = entry.contextualPos
          ? `✦ 本文语境 · ${entry.contextualPos}`
          : '✦ 本文语境';
        aiMeaningEl.textContent = entry.contextualMeaning;
      } else if (isFinalStage || !settings.dictionary.aiContextEnrich) {
        aiBannerEl.style.display = 'none';
        aiBannerEl.removeAttribute('data-loading');
      }

      // 权威词性双解释义 + 词形变化 + 词源
      while (meaningsContainer.firstChild) {
        meaningsContainer.removeChild(meaningsContainer.firstChild);
      }

      if (entry.meanings.length > 0) {
        for (const m of entry.meanings.slice(0, 5)) {
          const row = document.createElement('div');
          row.className = 'cf-dict-meaning-item';

          if (m.pos) {
            const posEl = document.createElement('span');
            posEl.className = 'cf-dict-pos-badge';
            posEl.textContent = m.pos;
            if (m.posLabel) posEl.setAttribute('title', m.posLabel);
            row.appendChild(posEl);
          }

          const defGroup = document.createElement('div');
          defGroup.className = 'cf-dict-def-group';

          const zhEl = document.createElement('div');
          zhEl.className = 'cf-dict-def-zh';
          zhEl.textContent = m.defZh;
          defGroup.appendChild(zhEl);

          if (m.defEn && m.defEn !== m.defZh) {
            const enEl = document.createElement('div');
            enEl.className = 'cf-dict-def-en';
            enEl.textContent = m.defEn;
            defGroup.appendChild(enEl);
          }

          row.appendChild(defGroup);
          meaningsContainer.appendChild(row);
        }

        if (entry.wordForms && entry.wordForms.length > 0) {
          const formsRow = document.createElement('div');
          formsRow.className = 'cf-dict-forms-row';
          for (const wf of entry.wordForms.slice(0, 5)) {
            const chip = document.createElement('span');
            chip.className = 'cf-dict-form-chip';
            chip.textContent = `${wf.label} ${wf.value}`;
            formsRow.appendChild(chip);
          }
          meaningsContainer.appendChild(formsRow);
        }

        if (entry.etymology) {
          const etymEl = document.createElement('div');
          etymEl.className = 'cf-dict-etymology';
          etymEl.textContent = `词源 · ${entry.etymology}`;
          meaningsContainer.appendChild(etymEl);
        }
      } else if (isFinalStage) {
        const emptyEl = document.createElement('div');
        emptyEl.className = 'cf-dict-empty-hint';
        emptyEl.textContent = entry.contextualMeaning
          ? '已通过 AI 结合上下文解析当前词汇义项。'
          : '暂未检索到该词条，配置大模型 API Key 后即可解锁多语种词汇与语境释义。';
        meaningsContainer.appendChild(emptyEl);
      } else {
        const loadingEl = document.createElement('div');
        loadingEl.className = 'cf-dict-empty-hint';
        loadingEl.textContent = '正在结合上下文解析多语种词条...';
        meaningsContainer.appendChild(loadingEl);
      }

      // 权威双语例句（纯 DOM <strong> 高亮目标词）
      while (examplesContainer.firstChild) {
        examplesContainer.removeChild(examplesContainer.firstChild);
      }

      if (entry.examples && entry.examples.length > 0) {
        examplesContainer.setAttribute('data-has-examples', '1');
        const secTitle = document.createElement('div');
        secTitle.className = 'cf-dict-section-title';
        secTitle.textContent = '权威双语例句';
        examplesContainer.appendChild(secTitle);

        const boldTargets = [
          entry.word,
          hit.rawWord,
          ...(entry.lemma ? [entry.lemma] : []),
        ];

        for (const ex of entry.examples.slice(0, 3)) {
          const exItem = document.createElement('div');
          exItem.className = 'cf-dict-example-item';

          const srcLine = document.createElement('div');
          srcLine.className = 'cf-dict-example-src';
          appendBoldHighlightedExample(srcLine, ex.sourceText, boldTargets);

          if (ex.origin) {
            const originBadge = document.createElement('span');
            originBadge.className = 'cf-dict-example-origin';
            originBadge.textContent = ex.origin.replace(/英汉双解大词典/g, '');
            srcLine.appendChild(originBadge);
          }

          exItem.appendChild(srcLine);

          if (ex.targetText) {
            const tgtLine = document.createElement('div');
            tgtLine.className = 'cf-dict-example-tgt';
            tgtLine.textContent = ex.targetText;
            exItem.appendChild(tgtLine);
          }

          examplesContainer.appendChild(exItem);
        }
      } else {
        examplesContainer.setAttribute('data-has-examples', '0');
      }

      const hasExtraDetails =
        entry.meanings.length > 2 ||
        entry.meanings.some((m) => Boolean(m.defEn && m.defEn !== m.defZh)) ||
        Boolean(entry.wordForms && entry.wordForms.length > 0) ||
        Boolean(entry.etymology) ||
        Boolean(entry.examples && entry.examples.length > 0);
      expandBtn.setAttribute('data-has-extra', hasExtraDetails ? '1' : '0');

      repositionCardIfAuto();
    };

    const lookupBase = {
      word: hit.word,
      sentence: hit.sentence,
      sentenceTranslation: hit.sentenceTranslation,
      pageUrl: window.location.href,
      pageTitle: document.title,
      sourceLang: settings.translation.sourceLang,
      targetLang: settings.translation.targetLang,
      digest: state.digest,
    };
    // Stage 1: 'fast' (< 100ms 出本地缓存或权威双解，支持悬停预热瞬时命中)
    void sendRuntimeMessage(buildWordLookupPayload({ ...lookupBase, stage: 'fast' })).then((fastRes) => {
      if (seq !== dictLookupSeq || !card.isConnected) return;

      const needAiStage =
        settings.dictionary.aiContextEnrich ||
        !fastRes.ok ||
        fastRes.data.entry.meanings.length === 0;

      if (fastRes.ok) {
        currentWbEntry = fastRes.data.wordbookEntry;
        isSavedInWordbook = fastRes.data.savedInWordbook;
        latestWordbookTotal = fastRes.data.wordbookTotal;
        syncTraceForEntry(
          fastRes.data.entry,
          Boolean(fastRes.data.entry.contextualGloss || fastRes.data.entry.contextualMeaning),
        );
        updateWbButtonDom();
        renderEntryIntoCard(
          fastRes.data.entry,
          !needAiStage || Boolean(fastRes.data.entry.contextualMeaning),
        );

        if (settings.dictionary.autoPronounce) {
          const accent = settings.dictionary.pronunciationAccent === 'uk' ? 'uk' : 'us';
          void playDictionaryAudio(
            fastRes.data.entry,
            accent,
            accent === 'uk' ? ukAudioBtn : usAudioBtn,
          );
        }
      }

      if (!needAiStage || (fastRes.ok && fastRes.data.entry.contextualMeaning)) {
        aiBannerEl.removeAttribute('data-loading');
        if (!fastRes.ok || !fastRes.data.entry.contextualMeaning) {
          aiBannerEl.style.display = 'none';
        }
        return;
      }

      // Stage 2: 'ai-context' (渐进填充本文语境定意或多语种释义)
      void sendRuntimeMessage(buildWordLookupPayload({ ...lookupBase, stage: 'ai-context' })).then((aiRes) => {
        if (seq !== dictLookupSeq || !card.isConnected) {
          // 若用户已连续点击下一个词关闭旧浮卡，但旧词的页内留痕仍存活，后台静默就地升级为 AI 精准语境微注
          if (
            aiRes.ok &&
            traceRef.el &&
            traceRef.el.isConnected &&
            settings.dictionary.enabled &&
            settings.dictionary.wordTrace
          ) {
            const upgradedGloss = extractConciseWordGloss(aiRes.data.entry);
            if (upgradedGloss) {
              applyOrUpdateWordTrace({
                word: aiRes.data.entry.word || hit.word,
                range: hit.wordRange,
                existingTrace: traceRef.el,
                gloss: upgradedGloss,
                traceStyle: settings.dictionary.traceStyle,
                isContextual: Boolean(
                  aiRes.data.entry.contextualGloss || aiRes.data.entry.contextualMeaning,
                ),
              });
            }
          }
          return;
        }
        if (!aiRes.ok) {
          aiBannerEl.style.display = 'none';
          aiBannerEl.removeAttribute('data-loading');
          return;
        }
        currentWbEntry = aiRes.data.wordbookEntry ?? currentWbEntry;
        isSavedInWordbook = aiRes.data.savedInWordbook;
        latestWordbookTotal = aiRes.data.wordbookTotal;
        syncTraceForEntry(
          aiRes.data.entry,
          Boolean(aiRes.data.entry.contextualGloss || aiRes.data.entry.contextualMeaning),
        );
        updateWbButtonDom();
        renderEntryIntoCard(aiRes.data.entry, true);
      });
    });
  }

  // 1. 零延迟同步消息监听（100% return false，永不挂起消息端口！）
  if (typeof chrome !== 'undefined' && chrome.runtime?.onMessage) {
    chrome.runtime.onMessage.addListener((rawMsg, _sender, sendResponse) => {
      if (!isBackgroundToClientMessage(rawMsg)) {
        return false;
      }

      if (rawMsg.type === 'PING_CONTENT_SCRIPT') {
        if (isSubframe) {
          return false;
        }
        const ack: ContentCommandAck = { ok: true, state: getStateSnapshot() };
        sendResponse(ack);
        return false;
      }

      if (rawMsg.type === 'WEBPAGE_TOGGLE_COMMAND') {
        const action = rawMsg.forceAction ?? (state.active ? 'restore' : 'start');
        if (action === 'restore') {
          if (state.active) {
            restoreOriginalDom();
            reportStateToBackground();
          }
          if (!isSubframe) {
            sendResponse({ ok: true, state: getStateSnapshot() } satisfies ContentCommandAck);
          }
          return false;
        }
        const nextSnap = activateStartCommand(rawMsg.displayMode, rawMsg.theme);
        if (!isSubframe) {
          sendResponse({ ok: true, state: nextSnap } satisfies ContentCommandAck);
        }
        return false;
      }

      if (rawMsg.type === 'SETTINGS_UPDATED') {
        const wasAutoTracing =
          settings.dictionary.enabled &&
          settings.dictionary.wordTrace &&
          settings.dictionary.autoTraceWordbook;
        settings = rawMsg.settings;
        state.displayMode = settings.display.mode;
        state.theme = settings.display.theme;
        if (!state.active) {
          const preview = routeExpertHeuristic({
            url: window.location.href,
            title: document.title,
            configuredExpertId: settings.refine.expertId,
            customExperts: settings.refine.customExperts,
          });
          state.resolvedExpertId = preview.expertId;
          state.resolvedExpertBadge = preview.badge;
        }
        applyDocumentThemeAttributes();
        renderStatusPill();
        renderFloatingBall();
        if (!settings.display.selectionPopup) {
          dismissSelectionUi();
        }
        if (!settings.dictionary.enabled || !settings.dictionary.wordTrace) {
          unwrapAllWordTraces(activeCardTraceRef);
        } else {
          syncAllWordTraceStyles(settings.dictionary.traceStyle);
          if (!wasAutoTracing && settings.dictionary.autoTraceWordbook) {
            void runAutoTraceWordbookOnPage();
          }
        }
        if (dictTraceBtnEl && dictTraceBtnEl.isConnected) {
          const traceOn = Boolean(settings.dictionary.wordTrace);
          dictTraceBtnEl.setAttribute('data-active', traceOn ? '1' : '0');
          dictTraceBtnEl.textContent = traceOn ? '✓ 留痕' : '留痕';
        }
        if (!settings.dictionary.enabled || settings.dictionary.triggerMode === 'off') {
          dismissDictionaryCard();
        }
        sendResponse({ ok: true, state: getStateSnapshot() } satisfies ContentCommandAck);
        return false;
      }

      if (rawMsg.type === 'WORDBOOK_UPDATED') {
        latestWordbookTotal = rawMsg.stats.totalCount;
        if (dictOpenWbBtnEl) {
          dictOpenWbBtnEl.textContent = `📒 打开单词本 (${latestWordbookTotal}) ↗`;
        }
        sendResponse({ ok: true, state: getStateSnapshot() } satisfies ContentCommandAck);
        return false;
      }

      return false;
    });
  }

  // 2. 页内快捷键 Alt+A 切换翻译 & Esc 关闭词典浮卡
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (dictCardEl) {
        dismissDictionaryCard();
      }
      if (selectionPopoverEl || selectionTriggerEl) {
        dismissSelectionUi();
      }
      return;
    }

    if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    if (e.code !== 'KeyA' && e.key?.toLowerCase() !== 'a') return;

    const target = e.target as HTMLElement | null;
    if (target) {
      const tag = target.tagName?.toLowerCase();
      if (
        tag === 'input' ||
        tag === 'textarea' ||
        tag === 'select' ||
        target.isContentEditable
      ) {
        return;
      }
    }

    e.preventDefault();
    handleUserToggleTrigger('shortcut');
  });

  // 3. 鼠标悬停静默预热（115ms 减速停顿预查词典、skipAutoSave 零生词本污染）与点词查词监听
  const hoverPrewarm = createHoverPrewarmController({
    resolveHit: (x, y, target) => hitTestWordAtPoint(x, y, target),
    onPrewarm: (hit) => {
      void sendRuntimeMessage(buildWordLookupPayload({ word: hit.word, sentence: hit.sentence, sentenceTranslation: hit.sentenceTranslation, pageUrl: window.location.href, pageTitle: document.title, sourceLang: settings.translation.sourceLang, targetLang: settings.translation.targetLang, digest: state.digest, stage: 'fast', skipAutoSave: true }));
    },
  });
  document.addEventListener('pointermove', (e) => {
    if (document.hidden || e.buttons !== 0 || dictCardEl || !settings.dictionary.enabled || settings.dictionary.triggerMode === 'off') return;
    const target = getComposedEventElement(e);
    if (target?.closest?.('[data-cf-host]')) { hoverPrewarm.cancel(); return; }
    hoverPrewarm.onPointerMove(e.clientX, e.clientY, target);
  }, { passive: true });
  document.addEventListener('pointerdown', (e) => {
    hoverPrewarm.cancel();
    if (e.button !== 0) return;
    lastPointerDownX = e.clientX;
    lastPointerDownY = e.clientY;
    lastPointerDownAt = Date.now();
  }, true);

  document.addEventListener('click', (e) => {
    const target = getComposedEventElement(e);
    if (target?.closest?.('[data-cf-host]')) return;

    const dictEnabled =
      settings.dictionary.enabled && settings.dictionary.triggerMode !== 'off';
    const mode = settings.dictionary.triggerMode;

    if (!dictEnabled || (mode !== 'click' && mode !== 'alt-click')) {
      if (dictCardEl) dismissDictionaryCard();
      return;
    }

    if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey) {
      if (dictCardEl) dismissDictionaryCard();
      return;
    }

    if (mode === 'click' && e.altKey) return;
    if (mode === 'alt-click' && !e.altKey) {
      if (dictCardEl) dismissDictionaryCard();
      return;
    }

    // 检查指针位移 < 5px，过滤拖拽选区操作
    if (lastPointerDownAt > 0 && Date.now() - lastPointerDownAt < 1500) {
      const dist = Math.hypot(e.clientX - lastPointerDownX, e.clientY - lastPointerDownY);
      if (dist >= 5) {
        return;
      }
    }

    // 若当前已有包含空格的多词选区，交由划词精翻处理
    const selText = window.getSelection?.()?.toString().trim() ?? '';
    if (selText.length > 0 && (/\s/.test(selText) || selText.length > 48)) {
      if (dictCardEl) dismissDictionaryCard();
      return;
    }

    const hit = hitTestWordAtPoint(e.clientX, e.clientY, target);
    if (!hit) {
      if (dictCardEl) dismissDictionaryCard();
      return;
    }

    if (mode === 'alt-click') {
      e.preventDefault();
    }
    openDictionaryCardForHit(hit);
  });

  document.addEventListener('dblclick', (e) => {
    const target = getComposedEventElement(e);
    if (target?.closest?.('[data-cf-host]')) return;

    if (!settings.dictionary.enabled || settings.dictionary.triggerMode !== 'dblclick') {
      return;
    }
    if (e.button !== 0 || e.ctrlKey || e.metaKey) return;

    const hit = hitTestWordAtPoint(e.clientX, e.clientY, target);
    if (!hit) {
      if (dictCardEl) dismissDictionaryCard();
      return;
    }

    openDictionaryCardForHit(hit);
  });

  // 4. 鼠标划词上下文快速精翻浮层（支持超长多段划线、已翻双语页纯净原文剥离、滚动预览与一键复制）
  function openSelectionTranslatePopover(
    selectedText: string,
    contextText: string,
    anchorX: number,
    anchorY: number,
  ): void {
    dismissDictionaryCard();
    dismissSelectionUi();
    const host = ensureUiHost();

    const isLongPassage = selectedText.length > 220 || selectedText.includes('\n');
    const popWidth = isLongPassage ? 440 : 336;
    const vw = window.innerWidth || 1280;
    const vh = window.innerHeight || 800;

    const pop = document.createElement('div');
    pop.className = 'cf-web-selection-popover notranslate';
    pop.setAttribute('data-cf-host', '1');
    pop.setAttribute('data-testid', 'cf-web-selection-popover');
    if (isLongPassage) {
      pop.setAttribute('data-long', '1');
    }

    const estHeight = isLongPassage ? 340 : 180;
    const left = Math.max(12, Math.min(vw - Math.min(popWidth, vw - 24) - 12, Math.round(anchorX)));
    let top = Math.round(anchorY + 10);
    if (top + estHeight > vh - 12 && anchorY - estHeight - 10 >= 12) {
      top = Math.round(anchorY - estHeight - 10);
    } else {
      top = Math.max(12, Math.min(vh - Math.min(estHeight, vh - 24) - 12, top));
    }
    pop.style.left = `${left}px`;
    pop.style.top = `${top}px`;

    const header = document.createElement('div');
    header.className = 'cf-web-selection-header';
    const titleSpan = document.createElement('span');
    titleSpan.textContent = `✦ AI 语境精翻 · ${state.resolvedExpertBadge || '通用'}`;

    const headerActions = document.createElement('div');
    headerActions.className = 'cf-web-selection-actions';

    let latestTranslationText = '';
    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'cf-web-selection-copy';
    copyBtn.setAttribute('data-testid', 'cf-web-selection-copy');
    copyBtn.textContent = '复制';
    copyBtn.style.display = 'none';
    copyBtn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      if (!latestTranslationText) return;
      void navigator.clipboard?.writeText?.(latestTranslationText).then(
        () => {
          copyBtn.textContent = '已复制';
          setTimeout(() => {
            if (copyBtn.isConnected) copyBtn.textContent = '复制';
          }, 1400);
        },
        () => {
          // ignore clipboard permission restrictions
        },
      );
    });

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'cf-web-pill-close';
    closeBtn.textContent = '×';
    closeBtn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      dismissSelectionUi();
    });

    headerActions.appendChild(copyBtn);
    headerActions.appendChild(closeBtn);
    header.appendChild(titleSpan);
    header.appendChild(headerActions);

    let popDragging = false;
    let popStartX = 0;
    let popStartY = 0;
    let popStartLeft = 0;
    let popStartTop = 0;
    header.addEventListener('pointerdown', (ev) => {
      if (ev.button !== 0 || (ev.target as Element | null)?.closest?.('button')) return;
      popDragging = true;
      popStartX = ev.clientX;
      popStartY = ev.clientY;
      const r = pop.getBoundingClientRect();
      popStartLeft = r.left;
      popStartTop = r.top;
      pop.setAttribute('data-dragging', '1');
      try {
        header.setPointerCapture(ev.pointerId);
      } catch {
        // ignore
      }
    });
    header.addEventListener('pointermove', (ev) => {
      if (!popDragging) return;
      const r = pop.getBoundingClientRect();
      const curVw = window.innerWidth || 1280;
      const curVh = window.innerHeight || 800;
      pop.style.left = `${Math.max(8, Math.min(curVw - r.width - 8, Math.round(popStartLeft + ev.clientX - popStartX)))}px`;
      pop.style.top = `${Math.max(8, Math.min(curVh - Math.min(r.height, 80) - 8, Math.round(popStartTop + ev.clientY - popStartY)))}px`;
    });
    header.addEventListener('pointerup', (ev) => {
      if (!popDragging) return;
      popDragging = false;
      pop.removeAttribute('data-dragging');
      try {
        header.releasePointerCapture(ev.pointerId);
      } catch {
        // ignore
      }
    });

    const body = document.createElement('div');
    body.className = 'cf-web-selection-result';
    body.setAttribute('data-testid', 'cf-web-selection-result');
    body.textContent = '正在结合全文语境精翻...';

    pop.appendChild(header);
    pop.appendChild(body);
    host.appendChild(pop);
    selectionPopoverEl = pop;

    void sendRuntimeMessage({
      type: 'TRANSLATE_SELECTION',
      text: selectedText,
      contextText,
      url: window.location.href,
      title: document.title,
      sourceLang: settings.translation.sourceLang,
      targetLang: settings.translation.targetLang,
      digest: state.digest,
    }).then((res) => {
      if (selectionPopoverEl !== pop || !pop.isConnected) return;
      if (!res.ok) {
        body.textContent = res.error.message;
        return;
      }
      latestTranslationText = res.data.translation;
      copyBtn.style.display = 'inline-flex';
      titleSpan.textContent = `✦ AI 语境精翻 · ${res.data.resolvedExpertBadge || '通用'}`;
      body.textContent = res.data.translation;
      if (res.data.note) {
        const noteEl = document.createElement('div');
        noteEl.className = 'cf-web-selection-note';
        noteEl.textContent = res.data.note;
        pop.appendChild(noteEl);
      }
    });
  }

  document.addEventListener('mouseup', (e) => {
    if (!settings.display.selectionPopup) return;
    const target = getComposedEventElement(e);
    if (target?.closest?.('[data-cf-host]')) return;
    if (
      target &&
      (target.tagName?.toLowerCase() === 'input' ||
        target.tagName?.toLowerCase() === 'textarea' ||
        (target as HTMLElement).isContentEditable)
    ) {
      return;
    }

    const releaseX = e.clientX;
    const releaseY = e.clientY;

    setTimeout(() => {
      const sel = window.getSelection?.();
      const rawText = extractCleanSelectionText(sel);
      if (rawText.length < 4 || rawText.length > 16000) {
        if (!target?.closest?.('[data-cf-host]')) {
          dismissSelectionUi();
        }
        return;
      }

      // 若处于双击查词模式且仅选中单个单词，则由双击词典卡接管，避免两个浮层重叠
      if (
        settings.dictionary.enabled &&
        settings.dictionary.triggerMode === 'dblclick' &&
        !/\s/.test(rawText) &&
        dictCardEl
      ) {
        dismissSelectionUi();
        return;
      }

      let rect: DOMRect | null = null;
      let contextText = '';
      try {
        if (sel && sel.rangeCount > 0) {
          const range = sel.getRangeAt(0);
          rect = range.getBoundingClientRect();
          const containerEl =
            range.commonAncestorContainer.nodeType === 1
              ? (range.commonAncestorContainer as Element)
              : range.commonAncestorContainer.parentElement;
          const blockParent = containerEl?.closest?.('p, li, blockquote, div, article');
          if (blockParent && rawText.length <= 600) {
            contextText = extractCleanBlockProseWithoutGloss(blockParent).slice(0, 460);
          }
        }
      } catch {
        rect = null;
      }

      const vw = window.innerWidth || 1280;
      const vh = window.innerHeight || 800;
      const hasPointerCoords = releaseX > 0 || releaseY > 0;
      const anchorX = hasPointerCoords
        ? releaseX - 16
        : rect && (rect.width > 0 || rect.left > 0)
          ? rect.right - 20
          : vw / 2;
      const anchorY = hasPointerCoords
        ? releaseY + 8
        : rect && (rect.height > 0 || rect.bottom > 0)
          ? rect.bottom + 6
          : vh / 2;

      const clampedBtnX = Math.max(8, Math.min(vw - 88, Math.round(anchorX)));
      const clampedBtnY = Math.max(8, Math.min(vh - 40, Math.round(anchorY)));

      dismissSelectionUi();
      const host = ensureUiHost();
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'cf-web-selection-trigger notranslate';
      btn.setAttribute('data-cf-host', '1');
      btn.setAttribute('data-testid', 'cf-web-selection-trigger');
      btn.textContent = '✦ 精翻';
      btn.style.left = `${clampedBtnX}px`;
      btn.style.top = `${clampedBtnY}px`;

      btn.addEventListener('pointerdown', (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
      });
      btn.addEventListener('mousedown', (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
      });
      btn.addEventListener('click', (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        openSelectionTranslatePopover(rawText, contextText, clampedBtnX - 60, clampedBtnY);
      });

      host.appendChild(btn);
      selectionTriggerEl = btn;
    }, 16);
  });

  document.addEventListener('mousedown', (e) => {
    const target = getComposedEventElement(e);
    if (!target?.closest?.('[data-cf-host]')) {
      dismissSelectionUi();
    }
  });

  const syncFullscreenFloatVisibility = (): void => {
    if (!floatDockEl) return;
    if (isDocumentFullscreen()) {
      floatDockEl.setAttribute('data-fullscreen-hidden', '1');
    } else {
      floatDockEl.removeAttribute('data-fullscreen-hidden');
    }
  };
  document.addEventListener('fullscreenchange', syncFullscreenFloatVisibility);
  document.addEventListener('webkitfullscreenchange', syncFullscreenFloatVisibility);

  // 5. 初始化读取配置、生词本计数、挂载右侧悬浮球、并检查域名白名单自动精翻
  void sendRuntimeMessage({ type: 'GET_SETTINGS' }).then((res) => {
    if (res.ok) {
      settings = res.data;
      state.displayMode = settings.display.mode;
      state.theme = settings.display.theme;
      const preview = routeExpertHeuristic({
        url: window.location.href,
        title: document.title,
        configuredExpertId: settings.refine.expertId,
        customExperts: settings.refine.customExperts,
      });
      state.resolvedExpertId = preview.expertId;
      state.resolvedExpertBadge = preview.badge;
    }

    renderFloatingBall();
    void runAutoTraceWordbookOnPage();

    const href = window.location.href;
    if (isSubframe) {
      // 若父标签页已开启网页双语精翻，晚加载的评论区 iframe 子框架挂载后自动对齐翻译状态
      void sendRuntimeMessage({ type: 'GET_TAB_TRANSLATE_STATE' }).then((tabRes) => {
        if (tabRes.ok && tabRes.data.active && !state.active) {
          activateStartCommand(tabRes.data.displayMode, tabRes.data.theme);
        }
      });
    } else if (
      !state.active &&
      isDomainInList(href, settings.translation.autoTranslateDomains) &&
      !isDomainInList(href, settings.translation.excludedDomains) &&
      isLlmProfileConfigured(getActiveLlmProfile(settings))
    ) {
      activateStartCommand();
    }
  });

  void sendRuntimeMessage({ type: 'WORDBOOK_STATS' }).then((res) => {
    if (res.ok) {
      latestWordbookTotal = res.data.totalCount;
    }
  });
}

export default defineContentScript({
  matches: ['https://*/*', 'http://*/*'],
  allFrames: true,
  matchAboutBlank: true,
  runAt: 'document_idle',
  main() {
    mountContextFlowWebpageEngine();
  },
});
