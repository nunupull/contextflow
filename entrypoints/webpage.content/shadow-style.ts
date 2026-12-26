// ============================================================
// ContextFlow AI 网页精翻 — ShadowRoot / 同源门户子文档隔离样式表挂载器
// 严格遵守 100% px / em 单位（零 r-e-m）与纯 textContent 挂载（零不安全 DOM 写入）
// ============================================================

export const SHADOW_ROOT_BILINGUAL_CSS = `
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
font.cf-web-trans[data-cf-injected="1"][data-cf-layout="compact-item"],
font.cf-web-trans[data-cf-injected="1"][data-cf-layout="micro-ui"] {
  display: inline;
  margin: 0px 0px 0px 5px;
  padding: 0px !important;
  border: none !important;
  font-size: max(12px, calc(0.9em * var(--cf-font-scale, 1)));
  line-height: 1.3;
  font-weight: normal;
  opacity: 0.86;
}
font.cf-web-trans[data-cf-injected="1"][data-cf-rail="1"] {
  display: block;
  margin: 1px 0px 0px 0px;
  padding: 0px !important;
  border: none !important;
  font-size: 12px;
  line-height: 1.2;
  text-align: center;
}
[data-cf-translated="1"][data-cf-rail-host="1"] {
  height: auto !important;
  overflow: visible !important;
}
[data-cf-translated="1"]:not([data-cf-block-mode="translation-only"]) > font.cf-web-trans[data-cf-injected="1"][data-cf-layout="micro-ui"] svg,
[data-cf-translated="1"]:not([data-cf-block-mode="translation-only"]) > font.cf-web-trans[data-cf-injected="1"][data-cf-layout="compact-item"] svg,
[data-cf-translated="1"]:not([data-cf-block-mode="translation-only"]) > font.cf-web-trans[data-cf-injected="1"][data-cf-layout="micro-ui"] img,
[data-cf-translated="1"]:not([data-cf-block-mode="translation-only"]) > font.cf-web-trans[data-cf-injected="1"][data-cf-layout="compact-item"] img {
  display: none !important;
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
  margin-left: 0px !important;
  border: none !important;
  padding-left: 0px !important;
  filter: none !important;
  opacity: 1 !important;
}
[data-cf-translated="1"][data-cf-block-mode="translation-only"][data-cf-layout="micro-ui"] > font.cf-web-trans[data-cf-injected="1"] {
  display: inline-flex;
  flex-direction: inherit;
  align-items: inherit;
  justify-content: inherit;
  gap: inherit;
  font-size: max(12px, calc(var(--cf-host-fs, 12px) * var(--cf-font-scale, 1))) !important;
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

export function ensureShadowRootBilingualStyle(nodeInTree: Node): void {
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
