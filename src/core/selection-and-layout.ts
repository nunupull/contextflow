// ============================================================
// ContextFlow AI 网页精翻 — 纯净跨段选区提取与低遮挡词典浮卡定位纯函数
// ============================================================

import { isContextFlowOwnElement } from './dom-masker';

const ELEMENT_NODE = 1;
const TEXT_NODE = 3;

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
