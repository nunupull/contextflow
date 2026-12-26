import { performance } from 'node:perf_hooks';
import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';
import {
  isNonTranslatableMicroToken,
  scanTranslatableBlocks,
  scanTranslatablePlaceholders,
  shouldAutoEnableUiLabels,
} from '../../src/core';

/**
 * Tier 1 (Worst): 真实复现 Figma Web 左侧 Tools 面板 DOM 结构（含纵向导航栏、徽标、筛选下拉芯片、
 * 搜索框 placeholder、12 个插件目录行、中文既有标签、数字统计、快捷键与 <canvas> 设计画布）
 */
const REAL_FIGMA_TOOLS_WORKSPACE_HTML = `<!doctype html>
<html lang="en">
  <head>
    <title>Reading Studio — Figma</title>
  </head>
  <body>
    <div class="figma-shell" role="application">
      <header class="topbar" role="toolbar">
        <div class="file-title">
          <span class="drafts-zh">草稿</span>
          <span class="plan-badge" id="badge-free">Free</span>
        </div>
        <button type="button" id="btn-create">
          <span class="btn-label">Create</span>
          <svg viewBox="0 0 12 12"><path d="M2 4l4 4 4-4" /></svg>
        </button>
      </header>

      <div class="workspace-body">
        <nav class="left-rail" role="tablist" aria-label="Sidebar tabs">
          <button type="button" role="tab" id="tab-file" style="display:flex;flex-direction:column;align-items:center;">
            <svg viewBox="0 0 16 16"></svg>
            <span>File</span>
          </button>
          <button type="button" role="tab" id="tab-agents" style="display:flex;flex-direction:column;align-items:center;">
            <svg viewBox="0 0 16 16"></svg>
            <span>Agents</span>
          </button>
          <button type="button" role="tab" id="tab-assets" style="display:flex;flex-direction:column;align-items:center;">
            <svg viewBox="0 0 16 16"></svg>
            <span>Assets</span>
          </button>
          <button type="button" role="tab" id="tab-tools" aria-selected="true" style="display:flex;flex-direction:column;align-items:center;">
            <svg viewBox="0 0 16 16"></svg>
            <span>Tools</span>
          </button>
          <button type="button" role="tab" id="tab-variables" style="display:flex;flex-direction:column;align-items:center;">
            <svg viewBox="0 0 16 16"></svg>
            <span>Variables</span>
          </button>
        </nav>

        <aside class="tools-drawer">
          <div class="search-wrap" role="search">
            <svg viewBox="0 0 16 16"></svg>
            <input type="search" id="search-tools" placeholder="Search all tools" />
            <span class="shortcut-chip">⌘K</span>
          </div>

          <div class="filter-bar">
            <button type="button" id="filter-source" role="combobox">
              <svg viewBox="0 0 16 16"></svg><span>Source</span><svg viewBox="0 0 12 12"></svg>
            </button>
            <button type="button" id="filter-category" role="combobox">
              <svg viewBox="0 0 16 16"></svg><span>Category</span><svg viewBox="0 0 12 12"></svg>
            </button>
            <span class="zoom-chip">100%</span>
            <span class="format-chip">SVG</span>
            <span class="unit-chip">12px</span>
          </div>

          <div class="section-heading">推荐</div>

          <div class="tools-list" role="listbox">
            <div class="tool-row" role="option" id="row-chart">
              <img src="/icons/chart.png" alt="" />
              <div class="tool-body">
                <div class="tool-title">Chart builder</div>
                <div class="tool-meta"><svg viewBox="0 0 12 12"></svg><span>By Figma</span></div>
              </div>
            </div>
            <div class="tool-row" role="option" id="row-airbrush">
              <img src="/icons/airbrush.png" alt="" />
              <div class="tool-body">
                <div class="tool-title">Grainy airbrush</div>
                <div class="tool-meta"><svg viewBox="0 0 12 12"></svg><span>By Figma</span></div>
              </div>
            </div>
            <div class="tool-row" role="option" id="row-mockup">
              <img src="/icons/mockup.png" alt="" />
              <div class="tool-body">
                <div class="tool-title">Screen Mockup</div>
                <div class="tool-meta"><svg viewBox="0 0 12 12"></svg><span>1.1k</span></div>
              </div>
            </div>
            <div class="tool-row" role="option" id="row-sticker">
              <img src="/icons/sticker.png" alt="" />
              <div class="tool-body">
                <div class="tool-title">Sticker pack</div>
                <div class="tool-meta"><svg viewBox="0 0 12 12"></svg><span>By Figma</span></div>
              </div>
            </div>
            <div class="tool-row" role="option" id="row-curved">
              <img src="/icons/curved.png" alt="" />
              <div class="tool-body">
                <div class="tool-title">Curved Text: Arc, Circle &amp; Wave</div>
                <div class="tool-meta"><svg viewBox="0 0 12 12"></svg><span>701</span></div>
              </div>
            </div>
            <div class="tool-row" role="option" id="row-bokeh">
              <img src="/icons/bokeh.png" alt="" />
              <div class="tool-body">
                <div class="tool-title">Bokeh blur</div>
                <div class="tool-meta"><svg viewBox="0 0 12 12"></svg><span>By Figma</span></div>
              </div>
            </div>
            <div class="tool-row" role="option" id="row-ascii">
              <img src="/icons/ascii.png" alt="" />
              <div class="tool-body">
                <div class="tool-title">ASCII art generator</div>
                <div class="tool-meta"><svg viewBox="0 0 12 12"></svg><span>By Figma</span></div>
              </div>
            </div>
            <div class="tool-row" role="option" id="row-coolicons">
              <img src="/icons/coolicons.png" alt="" />
              <div class="tool-body">
                <div class="tool-title">coolicons | 2,000+ free icons</div>
                <div class="tool-meta"><svg viewBox="0 0 12 12"></svg><span>67</span></div>
              </div>
            </div>
            <div class="tool-row" role="option" id="row-pixel">
              <img src="/icons/pixel.png" alt="" />
              <div class="tool-body">
                <div class="tool-title">Pixel stretch</div>
                <div class="tool-meta"><svg viewBox="0 0 12 12"></svg><span>By Figma</span></div>
              </div>
            </div>
            <div class="tool-row" role="option" id="row-pattern">
              <img src="/icons/pattern.png" alt="" />
              <div class="tool-body">
                <div class="tool-title">Pattern grid</div>
                <div class="tool-meta"><svg viewBox="0 0 12 12"></svg><span>By Figma</span></div>
              </div>
            </div>
            <div class="tool-row" role="option" id="row-zh-plugin">
              <img src="/icons/mobile.png" alt="" />
              <div class="tool-body">
                <div class="tool-title">移动应用/手机样机</div>
                <div class="tool-meta"><svg viewBox="0 0 12 12"></svg><span>6.5k</span></div>
              </div>
            </div>
            <div class="tool-row" role="option" id="row-glyphs">
              <img src="/icons/glyphs.png" alt="" />
              <div class="tool-body">
                <div class="tool-title">Glyphs</div>
                <div class="tool-meta"><svg viewBox="0 0 12 12"></svg><span>By Figma</span></div>
              </div>
            </div>
          </div>
        </aside>

        <canvas id="figma-canvas" width="1200" height="800">Canvas fallback ignored</canvas>
      </div>
    </div>
  </body>
</html>`;

describe('Tier 1 (Worst): Figma Web Tools Sidebar — Auto UI Micro-Labels, Catalog Rows & Search Placeholder', () => {
  it('auto-activates UI labels on Figma workspace and captures 100% of rail tabs, chips, badge, catalog rows & search placeholder with 0 noise or duplicates', () => {
    const dom = new JSDOM(REAL_FIGMA_TOOLS_WORKSPACE_HTML);
    const doc = dom.window.document;

    // 即使不开启 UI 小标签，结构化目录行主标题也已全部识别
    const baseBlocks = scanTranslatableBlocks(doc, { targetLang: 'zh-CN', includeUiLabels: false });
    const baseTexts = baseBlocks.map((b) => b.plainText);
    expect(baseTexts).toContain('Chart builder');
    expect(baseTexts).toContain('Grainy airbrush');
    expect(baseTexts).toContain('Screen Mockup');
    expect(baseTexts).toContain('Glyphs');
    expect(baseTexts).toContain('coolicons | 2,000+ free icons');
    expect(shouldAutoEnableUiLabels(doc, baseBlocks)).toBe(true);

    // uiLabelMode: 'auto' 自动进入工作台 UI 小标签模式
    const blocks = scanTranslatableBlocks(doc, { targetLang: 'zh-CN', uiLabelMode: 'auto' });
    const texts = blocks.map((b) => b.plainText);

    // 1. 左侧纵向选项卡 + 顶部徽标与筛选下拉按钮 100% 命中
    for (const label of [
      'Free',
      'Create',
      'File',
      'Agents',
      'Assets',
      'Tools',
      'Variables',
      'Source',
      'Category',
    ]) {
      expect(texts).toContain(label);
    }

    // 2. 全部 11 个英文插件目录标题与 "By Figma" 均被命中
    for (const pluginTitle of [
      'Chart builder',
      'Grainy airbrush',
      'Screen Mockup',
      'Sticker pack',
      'Curved Text: Arc, Circle & Wave',
      'Bokeh blur',
      'ASCII art generator',
      'coolicons | 2,000+ free icons',
      'Pixel stretch',
      'Pattern grid',
      'Glyphs',
    ]) {
      expect(texts).toContain(pluginTitle);
    }
    expect(texts.filter((t) => t === 'By Figma').length).toBe(8);

    // 3. 窄栏纵向选项卡自动标注 isRailTab=true
    const toolsBlock = blocks.find((b) => b.plainText === 'Tools');
    expect(toolsBlock?.layoutKind).toBe('micro-ui');
    expect(toolsBlock?.isRailTab).toBe(true);

    // 4. 零中文误翻、零数字计数、零快捷键、零技术格式缩写、零 canvas 泄漏
    for (const skipped of [
      '草稿',
      '推荐',
      '移动应用/手机样机',
      '1.1k',
      '701',
      '67',
      '6.5k',
      '⌘K',
      '100%',
      'SVG',
      '12px',
      'Canvas fallback ignored',
    ]) {
      expect(texts).not.toContain(skipped);
    }

    // 5. 严格零父子重复嵌套选中
    for (let i = 0; i < blocks.length; i++) {
      for (let j = 0; j < blocks.length; j++) {
        if (i === j) continue;
        expect(blocks[i].element.contains(blocks[j].element)).toBe(false);
      }
    }

    // 6. 搜索输入框 placeholder 精准扫描
    const placeholders = scanTranslatablePlaceholders(doc, { targetLang: 'zh-CN' });
    expect(placeholders).toHaveLength(1);
    expect(placeholders[0].placeholderText).toBe('Search all tools');
    expect(placeholders[0].element.id).toBe('search-tools');
  });

  it('correctly filters non-translatable micro tokens while preserving Title Case UI labels and multi-word names', () => {
    for (const noise of ['1.1k', '6.5k', '701', '67', '100%', '12px', '⌘K', 'Ctrl+K', 'Esc', 'SVG', 'PNG', 'API', '3D', '#0EA5E9', 'index.tsx', '@figma']) {
      expect(isNonTranslatableMicroToken(noise)).toBe(true);
    }
    for (const valid of ['Free', 'File', 'Tools', 'Create', 'Source', 'Category', 'Glyphs', 'ASCII art generator', 'By Figma', 'Search all tools']) {
      expect(isNonTranslatableMicroToken(valid)).toBe(false);
    }
  });
});

describe('Tier 2 (Medium): Mixed Editorial Article + Sidebar Filter Chips + Catalog List', () => {
  it('keeps UI chrome excluded under auto mode on article pages, preserves catalog rows, and unlocks UI labels on explicit toggle', () => {
    const dom = new JSDOM(`<!doctype html><html lang="en"><body>
      <header role="banner">
        <nav><a href="/docs">Docs</a><a href="/pricing">Pricing</a></nav>
        <button type="button">Sign in</button>
      </header>
      <main>
        <article>
          <h1>Designing Distributed Plugin Systems</h1>
          <p>Modern browser-based design studios combine WebGL rendering canvases with reactive plugin panels that expose concise interactive controls alongside long-form guides.</p>
          <div class="actions"><button type="button">Continue</button><button type="button">Cancel</button></div>
        </article>
        <aside class="sidebar">
          <input type="search" placeholder="Filter plugins" />
          <div class="filters"><button type="button"><span>Source</span></button><button type="button"><span>Category</span></button></div>
          <div class="catalog" role="listbox">
            <div role="option"><img src="/a.png" alt="" /><div><div>Vector cleaner</div><div><span>1.2k</span></div></div></div>
            <div role="option"><img src="/b.png" alt="" /><div><div>Grid generator</div><div><span>840</span></div></div></div>
          </div>
        </aside>
      </main>
    </body></html>`);

    const doc = dom.window.document;
    const autoBlocks = scanTranslatableBlocks(doc, { targetLang: 'zh-CN', uiLabelMode: 'auto' });
    const autoTexts = autoBlocks.map((b) => b.plainText);

    // 文章页 auto 模式下：零导航/操作按钮干扰，正文与结构化目录卡片正常扫描
    expect(autoTexts).toContain('Designing Distributed Plugin Systems');
    expect(autoTexts).toContain('Vector cleaner');
    expect(autoTexts).toContain('Grid generator');
    expect(autoTexts).not.toContain('Docs');
    expect(autoTexts).not.toContain('Sign in');
    expect(autoTexts).not.toContain('Continue');
    expect(autoTexts).not.toContain('Source');

    // 用户点击 [小标签] (includeUiLabels: true) 后，侧栏筛选标签与搜索框占位符全部解锁
    const uiBlocks = scanTranslatableBlocks(doc, { targetLang: 'zh-CN', includeUiLabels: true });
    const uiTexts = uiBlocks.map((b) => b.plainText);
    expect(uiTexts).toContain('Source');
    expect(uiTexts).toContain('Category');
    expect(uiTexts).toContain('Docs');
    expect(uiTexts).toContain('Vector cleaner');

    const placeholders = scanTranslatablePlaceholders(doc, { targetLang: 'zh-CN' });
    expect(placeholders.map((p) => p.placeholderText)).toEqual(['Filter plugins']);
  });
});

describe('Tier 3 (Best) & 10x Scale Performance Benchmark', () => {
  it('scans a ~2,672-node / ~468-label SaaS workspace DOM in true linear O(K * depth) time with parallel-CI-safe latency budget', () => {
    const buildWorkspaceDoc = (rowCount: number, filterCount: number): Document => {
      const rowsHtml: string[] = [];
      for (let i = 0; i < rowCount; i++) {
        rowsHtml.push(`
          <div class="tool-row" role="option">
            <div class="thumb-wrap"><img src="/i/${i}.png" alt="" /></div>
            <div class="info-col">
              <div class="title-line"><span>Plugin tool module ${i}</span></div>
              <div class="meta-line"><svg viewBox="0 0 12 12"></svg><span>${i % 2 === 0 ? 'By Figma' : `${i + 10}k`}</span></div>
            </div>
          </div>`);
      }
      const tabsHtml = ['File', 'Agents', 'Assets', 'Tools', 'Variables', 'Layers', 'Styles', 'Tokens']
        .map((t) => `<button role="tab" style="display:flex;flex-direction:column;"><svg></svg><span>${t}</span></button>`)
        .join('');
      const filtersHtml = Array.from(
        { length: filterCount },
        (_, i) => `<button role="combobox"><span>Filter group ${i}</span><svg></svg></button>`,
      ).join('');
      const dom = new JSDOM(`<!doctype html><html lang="en"><body>
        <div role="application">
          <nav role="tablist">${tabsHtml}</nav>
          <input type="search" placeholder="Search all tools" />
          <div class="filters">${filtersHtml}</div>
          <div role="listbox">${rowsHtml.join('')}</div>
        </div>
      </body></html>`);
      return dom.window.document;
    };

    const doc1x = buildWorkspaceDoc(28, 4);
    const doc10x = buildWorkspaceDoc(280, 40);
    const nodes1x = doc1x.querySelectorAll('*').length;
    const totalElements = doc10x.querySelectorAll('*').length;
    expect(totalElements).toBeGreaterThanOrEqual(2500);

    const runOn = (targetDoc: Document) => {
      const blocks = scanTranslatableBlocks(targetDoc, { targetLang: 'zh-CN', uiLabelMode: 'auto' });
      const phs = scanTranslatablePlaceholders(targetDoc, { targetLang: 'zh-CN' });
      return { blockCount: blocks.length, phCount: phs.length };
    };

    // 2 次预热 + 5 次采样，同时验证 1x -> 10x 无量纲线性缩放比（严抓 O(N^2) 退化）与并行 CI 安全绝对耗时上限
    runOn(doc1x);
    runOn(doc1x);
    const samples1x: number[] = [];
    for (let k = 0; k < 5; k++) {
      const t0 = performance.now();
      runOn(doc1x);
      samples1x.push(performance.now() - t0);
    }
    samples1x.sort((a, b) => a - b);
    const p50_1x = samples1x[Math.floor(samples1x.length * 0.5)];

    const warm = runOn(doc10x);
    runOn(doc10x);
    expect(warm.blockCount).toBeGreaterThanOrEqual(450);
    expect(warm.phCount).toBe(1);

    const heapBefore = process.memoryUsage().heapUsed;
    const samples10x: number[] = [];
    for (let k = 0; k < 5; k++) {
      const t0 = performance.now();
      runOn(doc10x);
      samples10x.push(performance.now() - t0);
    }
    const heapDeltaMb = (process.memoryUsage().heapUsed - heapBefore) / (1024 * 1024);
    samples10x.sort((a, b) => a - b);
    const p50 = samples10x[Math.floor(samples10x.length * 0.5)];
    const p99 = samples10x[samples10x.length - 1];
    const scaleRatio = p50 / Math.max(p50_1x, 1);
    console.log(
      `[ui-labels-10x ${nodes1x}->${totalElements}nodes/${warm.blockCount}labels] 1xP50=${p50_1x.toFixed(2)}ms 10xP50=${p50.toFixed(2)}ms 10xP99=${p99.toFixed(2)}ms ratio=${scaleRatio.toFixed(2)}x heapDeltaMb=${heapDeltaMb.toFixed(2)}`,
    );

    expect(scaleRatio).toBeLessThan(18);
    expect(p50).toBeLessThan(180);
    expect(p99).toBeLessThan(250);
  });
});
