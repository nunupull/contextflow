// ============================================================
// ContextFlow AI 网页精翻 — 右侧贴边可拖拽「译」悬浮球 DOM 构造器
// 100% 纯 DOM API 构造（零 innerHTML / 零直接 fetch()）
// ============================================================

export function isDocumentFullscreen(doc: Document = document): boolean {
  const docAny = doc as Document & { webkitFullscreenElement?: Element | null };
  return Boolean(doc.fullscreenElement || docAny.webkitFullscreenElement);
}

export interface FloatingBallDomCallbacks {
  host: HTMLDivElement;
  onMouseEnter: () => void;
  onMouseLeave: () => void;
  onHideGlobally: () => void;
  onToggleClick: () => void;
}

export function createFloatingBallDockDom(cb: FloatingBallDomCallbacks): {
  dockEl: HTMLDivElement;
  ballEl: HTMLButtonElement;
} {
  const dockEl = document.createElement('div');
  dockEl.className = 'cf-web-float-dock notranslate';
  dockEl.setAttribute('data-cf-host', '1');
  dockEl.setAttribute('data-testid', 'cf-web-float-dock');

  const ballEl = document.createElement('button');
  ballEl.type = 'button';
  ballEl.className = 'cf-web-float-ball notranslate';
  ballEl.setAttribute('data-cf-host', '1');
  ballEl.setAttribute('data-testid', 'cf-web-float-ball');
  ballEl.setAttribute('title', '翻译或还原当前网页 (Alt+A)');
  ballEl.textContent = '译';

  const hideBtn = document.createElement('button');
  hideBtn.type = 'button';
  hideBtn.className = 'cf-web-float-hide notranslate';
  hideBtn.setAttribute('data-cf-host', '1');
  hideBtn.setAttribute('data-testid', 'cf-web-float-hide');
  hideBtn.setAttribute('title', '隐藏悬浮球（可在扩展弹窗底部重新开启）');
  hideBtn.setAttribute('aria-label', '隐藏悬浮球');
  hideBtn.textContent = '×';
  hideBtn.addEventListener('pointerdown', (ev) => ev.stopPropagation());
  hideBtn.addEventListener('click', (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    cb.onHideGlobally();
  });

  let dragging = false;
  let moved = false;
  let startX = 0;
  let startY = 0;
  let startTop = 0;

  dockEl.addEventListener('mouseenter', cb.onMouseEnter);
  dockEl.addEventListener('mouseleave', cb.onMouseLeave);
  ballEl.addEventListener('mouseenter', cb.onMouseEnter);
  ballEl.addEventListener('mouseleave', cb.onMouseLeave);

  ballEl.addEventListener('mousedown', (e) => {
    // 保持焦点留在页面原有评论抽屉/弹窗内部，防止焦点移出触发 focus-trap 自动收起抽屉
    e.preventDefault();
    e.stopPropagation();
  });

  ballEl.addEventListener('pointerdown', (e) => {
    e.stopPropagation();
    if (e.button !== 0) return;
    dragging = true;
    moved = false;
    startX = e.clientX;
    startY = e.clientY;
    startTop = dockEl.getBoundingClientRect().top;
    dockEl.setAttribute('data-dragging', '1');
    try {
      ballEl.setPointerCapture(e.pointerId);
    } catch {
      // ignore synthetic pointer events in headless tests
    }
  });

  ballEl.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    const dy = e.clientY - startY;
    const dx = e.clientX - startX;
    if (Math.abs(dy) > 5 || Math.abs(dx) > 8) {
      moved = true;
    }
    if (Math.abs(dy) > 5) {
      const clampedTop = Math.max(48, Math.min(window.innerHeight - 64, startTop + dy));
      dockEl.style.top = `${clampedTop}px`;
    }
  });

  ballEl.addEventListener('pointerup', (e) => {
    if (!dragging) return;
    dragging = false;
    dockEl.removeAttribute('data-dragging');
    const dx = e.clientX - startX;
    const dy = e.clientY - startY;
    try {
      ballEl.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    // 向右拖拽推入屏幕边缘同样可快捷隐藏
    if (dx > 20 && Math.abs(dy) < 28) {
      moved = false;
      cb.onHideGlobally();
    }
  });

  ballEl.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (moved) {
      moved = false;
      return;
    }
    cb.onToggleClick();
  });

  dockEl.appendChild(ballEl);
  dockEl.appendChild(hideBtn);
  cb.host.appendChild(dockEl);
  return { dockEl, ballEl };
}
