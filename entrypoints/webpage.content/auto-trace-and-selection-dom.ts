// ============================================================
// ContextFlow AI 网页精翻 — 生词本自动页内留痕与划词精翻浮层 DOM 构造器
// 100% 纯 DOM API 构造（零 innerHTML / 零直接 fetch()）
// ============================================================

import {
  extractConciseWordGloss,
  normalizeLookupWord,
  scanTranslatableBlocks,
} from '../../src/core';
import { sendRuntimeMessage } from '../../src/shared/messages';
import type { SemanticDigest, WebRefineSettings } from '../../src/shared/types';
import { IGNORED_CLICK_ANCESTOR_SELECTOR, applyOrUpdateWordTrace } from './word-trace-dom';

export async function runAutoTraceWordbookOnDocument(params: {
  getSettings: () => WebRefineSettings;
}): Promise<void> {
  const s0 = params.getSettings();
  if (!s0.dictionary.enabled || !s0.dictionary.wordTrace || !s0.dictionary.autoTraceWordbook) {
    return;
  }
  const res = await sendRuntimeMessage({ type: 'WORDBOOK_LIST' });
  const s1 = params.getSettings();
  if (
    !res.ok ||
    !s1.dictionary.enabled ||
    !s1.dictionary.wordTrace ||
    !s1.dictionary.autoTraceWordbook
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
    targetLang: s1.translation.targetLang,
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
          traceStyle: s1.dictionary.traceStyle,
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

export function mountSelectionTranslatePopover(params: {
  host: HTMLDivElement;
  selectedText: string;
  contextText: string;
  anchorX: number;
  anchorY: number;
  expertBadge: string;
  sourceLang: string;
  targetLang: string;
  digest?: SemanticDigest;
  onDismiss: () => void;
  isCurrentPopover: (pop: HTMLDivElement) => boolean;
}): HTMLDivElement {
  const { selectedText, contextText, anchorX, anchorY } = params;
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
  titleSpan.textContent = `✦ AI 语境精翻 · ${params.expertBadge || '通用'}`;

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
    params.onDismiss();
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
  params.host.appendChild(pop);

  void sendRuntimeMessage({
    type: 'TRANSLATE_SELECTION',
    text: selectedText,
    contextText,
    url: window.location.href,
    title: document.title,
    sourceLang: params.sourceLang,
    targetLang: params.targetLang,
    digest: params.digest,
  }).then((res) => {
    if (!params.isCurrentPopover(pop) || !pop.isConnected) return;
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

  return pop;
}
