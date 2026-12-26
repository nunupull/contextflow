// ============================================================
// ContextFlow AI 网页精翻 — 点词命中、原位词义留痕与例句纯 DOM 辅助模块
// ============================================================

import { extractSurroundingSentence } from '../../src/core';
import type { WordTraceStyle } from '../../src/shared/types';
import { ensureShadowRootBilingualStyle } from './shadow-style';

export const IGNORED_CLICK_ANCESTOR_SELECTOR =
  'a[href], button, input, textarea, select, option, label, summary, [role="button"], [role="link"], [role="tab"], [role="menuitem"], [role="option"], [role="combobox"], [role="switch"], [contenteditable="true"], pre, code, kbd, samp, video, audio, img, svg, canvas, nav';

export interface CaretPointHit {
  textNode: Text;
  offset: number;
}

export interface WordClickHitResult {
  word: string;
  rawWord: string;
  wordRange: Range;
  wordRect: DOMRect;
  existingTraceEl?: HTMLElement | null;
  sentence: string;
  sentenceTranslation?: string;
}

export function getComposedEventElement(e: Event): Element | null {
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

export function detectHostSurfaceFromTextColor(hostEl: Element | null): 'light' | 'dark' {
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

export function findPrimaryWordTextNodeInTrace(traceEl: Element): Text | null {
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

export function applyOrUpdateWordTrace(params: {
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

export function unwrapWordTrace(traceEl: Element | null, rangeToRestore?: Range | null): boolean {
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

export function extractCleanBlockProseWithoutGloss(blockEl: Element): string {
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

export function escapeRegExp(raw: string): string {
  return raw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function setNonDestructiveWordHighlight(range: Range | null): void {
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

export function resolveCaretAtPoint(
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

export function extractCleanSourceParagraphContext(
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

export function appendBoldHighlightedExample(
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
