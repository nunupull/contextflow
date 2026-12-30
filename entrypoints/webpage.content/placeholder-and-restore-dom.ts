// ============================================================
// ContextFlow AI 网页精翻 — 占位符同步、DOM 译文清理与视口优先排序辅助
// 纯标准 DOM API，零不安全 DOM 写入，零网络调用
// ============================================================

import type { TranslatableBlock } from '../../src/core';
import type { WebpageDisplayMode } from '../../src/shared/types';

export function formatPlaceholderDisplay(
  orig: string,
  trans: string,
  displayMode: WebpageDisplayMode,
): string {
  if (displayMode === 'translation-only') {
    return trans;
  }
  return `${orig} · ${trans}`;
}

export function syncAllTranslatedPlaceholdersInRoots(
  roots: readonly ParentNode[],
  displayMode: WebpageDisplayMode,
): void {
  for (const root of roots) {
    const inputs = root.querySelectorAll('[data-cf-placeholder-translated="1"]');
    for (let i = 0; i < inputs.length; i++) {
      const el = inputs[i];
      const orig = el.getAttribute('data-cf-orig-placeholder');
      const trans = el.getAttribute('data-cf-placeholder-trans');
      if (orig && trans) {
        el.setAttribute('placeholder', formatPlaceholderDisplay(orig, trans, displayMode));
      }
    }
  }
}

export function restoreTranslatedPlaceholdersInRoots(roots: readonly ParentNode[]): number {
  let restored = 0;
  for (const root of roots) {
    const inputs = root.querySelectorAll('[data-cf-placeholder-translated="1"]');
    for (let i = 0; i < inputs.length; i++) {
      const el = inputs[i];
      const orig = el.getAttribute('data-cf-orig-placeholder');
      if (orig !== null) {
        el.setAttribute('placeholder', orig);
      }
      el.removeAttribute('data-cf-orig-placeholder');
      el.removeAttribute('data-cf-placeholder-trans');
      el.removeAttribute('data-cf-placeholder-translated');
      restored += 1;
    }
  }
  return restored;
}

export function removeUiLabelBlocksInRoots(
  roots: readonly ParentNode[],
  translatedElements: WeakSet<HTMLElement>,
): number {
  let removed = 0;
  for (const root of roots) {
    const uiBlocks = root.querySelectorAll('[data-cf-ui-label="1"]');
    for (let i = 0; i < uiBlocks.length; i++) {
      const el = uiBlocks[i] as HTMLElement;
      const injected = el.querySelectorAll('font.cf-web-trans[data-cf-injected="1"]');
      for (let k = 0; k < injected.length; k++) {
        injected[k].remove();
      }
      el.removeAttribute('data-cf-translated');
      el.removeAttribute('data-cf-block-id');
      el.removeAttribute('data-cf-block-mode');
      el.removeAttribute('data-cf-layout');
      el.removeAttribute('data-cf-ui-label');
      el.removeAttribute('data-cf-rail-host');
      if (el.dataset) {
        delete el.dataset.cfOrigFs;
        delete el.dataset.cfOrigLh;
        delete el.dataset.cfOrigColor;
      }
      translatedElements.delete(el);
      removed += 1;
    }
  }
  return removed;
}

export function clearTranslatedDomNodesInRoots(
  roots: readonly ParentNode[],
  rootDoc: Document,
): void {
  for (const root of roots) {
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
      mb.removeAttribute('data-cf-layout');
      mb.removeAttribute('data-cf-ui-label');
      mb.removeAttribute('data-cf-rail-host');
      if (mb.dataset) {
        delete mb.dataset.cfOrigFs;
        delete mb.dataset.cfOrigLh;
        delete mb.dataset.cfOrigColor;
      }
    }

    if (root !== rootDoc) {
      const shadowStyles = root.querySelectorAll('style[data-cf-shadow-style="1"]');
      for (let i = 0; i < shadowStyles.length; i++) {
        shadowStyles[i].remove();
      }
    }
  }
}

export function prioritizeViewportBlocks(blocks: TranslatableBlock[]): TranslatableBlock[] {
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
