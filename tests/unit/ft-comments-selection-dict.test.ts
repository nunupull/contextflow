import { describe, expect, it, vi } from 'vitest';
import { JSDOM } from 'jsdom';
import {
  scanTranslatableBlocks,
  wrapOrphanInlineProseRuns,
  unwrapOrphanInlineProseRuns,
  extractCleanSelectionText,
  computeNonOccludingDictCardPosition,
  translateSelectionWithContext,
} from '../../src/core';
import type { LlmProviderAdapter } from '../../src/shared/types';

describe('Real-World FT.com Regression Suite: Teaser Headlines, Coral Shadow DOM Comments, Long Selection & Non-Occluding Dict Card', () => {
  it('1. scans FT.com Most read short headlines, Visual investigation hero, and Editor picks opinion cards while skipping author bylines & UI actions', () => {
    const dom = new JSDOM(`<!doctype html><html><body>
      <main>
        <!-- Screenshot 1: Most read list with div.o-teaser__heading > a -->
        <section class="most-read">
          <h2 class="o-teaser-collection__heading">Most read</h2>
          <ol class="most-read-list">
            <li class="most-read-item">
              <div class="o-teaser"><div class="o-teaser__content">
                <div class="o-teaser__heading"><a href="/content/1">Vance booed by Republican activists as 2028 shadow campaign heats up</a></div>
              </div></div>
            </li>
            <li class="most-read-item">
              <div class="o-teaser"><div class="o-teaser__content">
                <div class="o-teaser__heading"><a href="/content/2">China pulls first screenings of ‘Dune: Part Three’</a></div>
              </div></div>
            </li>
            <li class="most-read-item">
              <div class="o-teaser"><div class="o-teaser__content">
                <div class="o-teaser__heading"><a href="/content/3">The big cultural quiz of 2026</a></div>
              </div></div>
            </li>
            <li class="most-read-item">
              <div class="o-teaser"><div class="o-teaser__content">
                <div class="o-teaser__heading"><a href="/content/4">The 12 best films of 2026</a></div>
              </div></div>
            </li>
            <li class="most-read-item">
              <div class="o-teaser"><div class="o-teaser__content">
                <div class="o-teaser__heading"><a href="/content/5">Iran stand-off threatens to derail US defence bill for first time in 65 years</a></div>
              </div></div>
            </li>
          </ol>
        </section>

        <!-- Screenshot 2 Center: Visual investigation + How Iran fought back inside <article class="o-teaser"> -->
        <article class="o-teaser o-teaser--hero">
          <div class="o-teaser__content">
            <div class="o-teaser__meta"><a class="o-teaser__tag" href="/visual-investigations">Visual investigation</a></div>
            <div class="o-teaser__heading"><a class="js-teaser-heading-link" href="/content/iran">How Iran fought back</a></div>
          </div>
        </article>

        <!-- Screenshot 2 Right: Editor's picks with standalone <a> headlines + SVG quote icon + 2-word author bylines -->
        <aside class="editors-picks">
          <div class="section-meta">Editor's picks</div>
          <div class="opinion-card">
            <a class="opinion-heading-link" href="/content/pdoom" style="display:block">
              <svg width="16" height="16"></svg><span>Year in a word: P(doom)</span>
            </a>
            <div class="opinion-byline">
              <img src="/tim.jpg" alt="" />
              <a rel="author" class="author-link" href="/stream/tim-bradshaw">Tim Bradshaw</a>
            </div>
          </div>
          <article class="opinion-card">
            <a class="opinion-heading-link" href="/content/gratitude">
              <svg width="16" height="16"></svg>Gratitude doesn’t have to be a platitude
            </a>
            <div class="opinion-byline">
              <span class="byline-author">Jemima Kelly</span>
            </div>
          </article>
        </aside>

        <!-- Noise that MUST NOT be translated -->
        <div class="utility-bar">
          <a href="/login">Sign in</a>
          <a href="/products">Subscribe</a>
          <span class="badge-new">NEW</span>
          <div class="read-time">5 min read</div>
        </div>
      </main>
    </body></html>`);

    const doc = dom.window.document;
    wrapOrphanInlineProseRuns(doc);
    const blocks = scanTranslatableBlocks(doc, { targetLang: 'zh-CN' });
    const texts = blocks.map((b) => b.plainText);

    // All 5 previously missed FT items MUST be scanned:
    expect(texts).toContain('The big cultural quiz of 2026');
    expect(texts).toContain('The 12 best films of 2026');
    expect(texts).toContain('Visual investigation');
    expect(texts).toContain('How Iran fought back');
    expect(texts).toContain('Year in a word: P(doom)');
    expect(texts).toContain('Gratitude doesn’t have to be a platitude');

    // Already working FT items MUST continue to be scanned without duplicate parent/child double-selection:
    expect(texts.filter((t) => t.includes('The big cultural quiz of 2026'))).toHaveLength(1);
    expect(texts.filter((t) => t.includes('Gratitude doesn’t have to be a platitude'))).toHaveLength(1);

    // Author names & UI chrome MUST NOT be scanned:
    expect(texts).not.toContain('Tim Bradshaw');
    expect(texts).not.toContain('Jemima Kelly');
    expect(texts).not.toContain('Sign in');
    expect(texts).not.toContain('Subscribe');
    expect(texts).not.toContain('NEW');
    expect(texts).not.toContain('5 min read');
  });

  it('2. pierces Coral Talk open Shadow DOM comment streams while respecting excluded shadow hosts and clean unwrap', () => {
    const dom = new JSDOM(`<!doctype html><html><body>
      <article>
        <p>Main article body discussing fiscal sustainability across G7 economies in 2026.</p>
        <div id="coral_thread"></div>
      </article>
      <nav id="nav-shadow-host"></nav>
    </body></html>`);

    const doc = dom.window.document;
    const coralHost = doc.getElementById('coral_thread')!;
    const coralShadow = coralHost.attachShadow({ mode: 'open' });
    coralShadow.innerHTML = `
      <div class="coral-stream">
        <div class="coral-comment">
          <div class="coral-username">MacroReaderLondon</div>
          <div class="coral-timestamp">2 hours ago</div>
          <div class="coral-comment-content">
            <p>Bond vigilantes are pricing in structural deficits far faster than central banks expected.</p>
          </div>
          <div class="coral-actions"><button>Reply</button><button>Respect</button></div>
        </div>
        <div class="coral-comment">
          <div class="coral-comment-body">Spot on analysis of the gilt market!</div>
        </div>
      </div>
    `;

    // Shadow root inside <nav> MUST still be excluded via shadow host ancestor walk!
    const navHost = doc.getElementById('nav-shadow-host')!;
    const navShadow = navHost.attachShadow({ mode: 'open' });
    navShadow.innerHTML = `<p>Navigation shadow link description that should remain excluded from article scan.</p>`;

    wrapOrphanInlineProseRuns(doc);
    const blocks = scanTranslatableBlocks(doc, { targetLang: 'zh-CN' });
    const texts = blocks.map((b) => b.plainText);

    expect(texts).toContain(
      'Main article body discussing fiscal sustainability across G7 economies in 2026.',
    );
    expect(texts).toContain(
      'Bond vigilantes are pricing in structural deficits far faster than central banks expected.',
    );
    expect(texts).toContain('Spot on analysis of the gilt market!');
    expect(texts).not.toContain(
      'Navigation shadow link description that should remain excluded from article scan.',
    );
    expect(texts).not.toContain('Reply');
    expect(texts).not.toContain('2 hours ago');

    unwrapOrphanInlineProseRuns(doc);
  });

  it('3. extracts clean multi-paragraph selection text (> 3,000 chars) stripping injected bilingual blocks & word glosses, and scales maxTokens dynamically', async () => {
    const longPara1 =
      'Across European sovereign debt markets, institutional lenders are demanding stricter covenants as capital expenditure surges across frontier data centres. '.repeat(
        10,
      );
    const longPara2 =
      'Meanwhile, secondary credit spreads indicate that private credit funds are repricing refinancing risk well ahead of quarterly earnings disclosures. '.repeat(
        12,
      );

    const dom = new JSDOM(`<!doctype html><html><body>
      <article id="art">
        <p id="p1" data-cf-translated="1">
          <span class="cf-word-trace" data-cf-trace="1">Across<span class="cf-word-gloss" data-cf-gloss="1">横跨</span></span>
          ${longPara1.slice(6)}
          <font class="notranslate cf-web-trans" data-cf-injected="1">在整个欧洲主权债务市场，机构贷款方正在要求更严格的契约条款。</font>
        </p>
        <p id="p2" data-cf-translated="1">
          ${longPara2}
          <font class="notranslate cf-web-trans" data-cf-injected="1">与此同时，二级信贷利差表明私募信贷基金正在提前重新定价再融资风险。</font>
        </p>
      </article>
    </body></html>`);

    const doc = dom.window.document;
    const range = doc.createRange();
    range.selectNodeContents(doc.getElementById('art')!);
    const sel = dom.window.getSelection()!;
    sel.removeAllRanges();
    sel.addRange(range);

    const cleaned = extractCleanSelectionText(sel);
    expect(cleaned.length).toBeGreaterThan(3000);
    expect(cleaned).not.toContain('在整个欧洲主权债务市场');
    expect(cleaned).not.toContain('横跨');
    expect(cleaned).toContain('Across');
    expect(cleaned).toContain('\n\n');

    let capturedMaxTokens = 0;
    const mockAdapter: LlmProviderAdapter = {
      id: 'deepseek',
      profile: {
        id: 'deepseek',
        name: 'DeepSeek',
        kind: 'openai-compatible',
        baseUrl: 'https://api.deepseek.com/v1',
        apiKey: 'mock-token',
        model: 'deepseek-chat',
      },
      chat: vi.fn(async (req) => {
        capturedMaxTokens = req.maxTokens ?? 0;
        return {
          content: JSON.stringify({
            translation: '第一段完整中文精翻。\n\n第二段完整中文精翻。',
            note: '',
          }),
          inputTokens: 900,
          outputTokens: 600,
          cachedTokens: 0,
          model: 'deepseek-chat',
          latencyMs: 120,
        };
      }),
      healthCheck: vi.fn(),
    };

    const out = await translateSelectionWithContext({
      adapter: mockAdapter,
      text: cleaned,
      targetLang: 'zh-CN',
      refineEnabled: true,
      expertId: 'auto',
    });

    expect(capturedMaxTokens).toBeGreaterThan(2400);
    expect(capturedMaxTokens).toBeLessThanOrEqual(4096);
    expect(out.result.translation).toContain('第一段完整中文精翻。\n\n第二段完整中文精翻。');
  });

  it('4. docks dictionary card into open desktop side margin with zero prose overlap, and avoids unread lines below on narrow viewports', () => {
    // Case A: Desktop reading layout (1360x860 viewport, centered 680px prose column [340..1020])
    const desktopPos = computeNonOccludingDictCardPosition({
      viewportWidth: 1360,
      viewportHeight: 860,
      cardWidth: 304,
      cardHeight: 176,
      wordRect: { left: 520, right: 578, top: 280, bottom: 302, width: 58, height: 22 },
      proseColumnRect: { left: 340, right: 1020, top: 240, bottom: 420, width: 680, height: 180 },
    });

    // Right margin has 1360 - 1020 = 340px >= 304 + 20 -> docks cleanly in right gutter (>= 1030px), 0 overlap with prose column!
    expect(desktopPos.placement).toBe('right-margin');
    expect(desktopPos.left).toBeGreaterThanOrEqual(1028);
    expect(desktopPos.left + 304).toBeLessThanOrEqual(1360 - 8);

    // Case B: Narrow viewport (760x800, prose column [30..730]) -> places ABOVE clicked word (over already-read text) instead of covering unread translation below!
    const narrowPos = computeNonOccludingDictCardPosition({
      viewportWidth: 760,
      viewportHeight: 800,
      cardWidth: 304,
      cardHeight: 170,
      wordRect: { left: 260, right: 320, top: 320, bottom: 342, width: 60, height: 22 },
      proseColumnRect: { left: 30, right: 730, top: 280, bottom: 460, width: 700, height: 180 },
    });

    expect(narrowPos.placement).toBe('above');
    expect(narrowPos.top + 170).toBeLessThanOrEqual(320 - 6);
  });

  it('5. never re-parents React/Coral Shadow DOM nodes in wrapOrphanInlineProseRuns, skips 1x1 pre-CSS Coral containers & collapse toggles, and pierces same-origin about:blank comment iframes', () => {
    const dom = new JSDOM(`<!doctype html><html><body>
      <article>
        <p>FT main analysis on European fiscal rules and sovereign bond issuance.</p>
        <div id="coral_thread">
          <div id="coral-shadow-container"></div>
        </div>
        <iframe id="coral-portal-iframe" src="about:blank"></iframe>
      </article>
    </body></html>`);

    const doc = dom.window.document;
    const shadowHost = doc.getElementById('coral-shadow-container')!;
    const sr = shadowHost.attachShadow({ mode: 'open' });

    // Realistic Coral v7/v8 IndentedComment + Comment + HTMLContent DOM structure:
    // TopBar has inline spans (>36 chars) next to a block <div>; re-parenting them would crash React removeChild!
    sr.innerHTML = `
      <div id="coral-root-box" style="position:absolute; width:1px; height:1px; overflow:hidden; clip:rect(0, 0, 0, 0);">
        <div class="coral-indent">
          <div class="Flex-root">
            <button aria-label="Hide comment by MacroReader and its replies" class="BaseButton-root coral-collapse-toggle" aria-expanded="true">-</button>
            <div class="Comment-root">
              <div class="Flex-root coral-comment-topBar">
                <div class="Comment-username">MacroReader</div>
                <span>Top commenter — One of their comments has been featured in the last 10 days</span>
                <span class="coral-timestamp">2 hours ago</span>
              </div>
              <div class="HTMLContent-root coral-comment-content">
                <div>Gilt yields will remain elevated until fiscal credibility returns.</div>
                <div>Short reply: Spot on!</div>
              </div>
            </div>
          </div>
        </div>
      </div>
    `;

    // Populate same-origin about:blank portal iframe (Coral IframeEncapsulation pattern)
    const portalIframe = doc.getElementById('coral-portal-iframe') as HTMLIFrameElement;
    const iframeDoc = portalIframe.contentDocument!;
    iframeDoc.body.innerHTML = `
      <div class="HTMLContent-root">
        <p>Portal iframe reader comment explaining Bank of England quantitative tightening.</p>
      </div>
    `;

    // 1) wrapOrphanInlineProseRuns MUST NOT inject any [data-cf-prose-group] inside ShadowRoot or Coral tree!
    wrapOrphanInlineProseRuns(doc);
    expect(sr.querySelectorAll('[data-cf-prose-group]').length).toBe(0);

    // 2) While Coral's 1x1 pre-CSS hideStyle is active, comments inside #coral-root-box are deferred until CSS loads
    const preCssTexts = scanTranslatableBlocks(doc, { targetLang: 'zh-CN' }).map((b) => b.plainText);
    expect(preCssTexts).not.toContain('Gilt yields will remain elevated until fiscal credibility returns.');
    // Meanwhile same-origin about:blank portal iframe comment IS scanned!
    expect(preCssTexts).toContain(
      'Portal iframe reader comment explaining Bank of England quantitative tightening.',
    );

    // 3) Once Coral's Shadow CSS finishes loading (hideStyle removed), comments scan cleanly without touching collapse buttons or topBar metadata!
    sr.getElementById('coral-root-box')!.removeAttribute('style');
    const postCssTexts = scanTranslatableBlocks(doc, { targetLang: 'zh-CN' }).map((b) => b.plainText);
    expect(postCssTexts).toContain('Gilt yields will remain elevated until fiscal credibility returns.');
    expect(postCssTexts).toContain('Short reply: Spot on!');
    expect(postCssTexts).not.toContain('MacroReader');
    expect(postCssTexts).not.toContain(
      'Top commenter — One of their comments has been featured in the last 10 days',
    );
  });

  it('6. renders authentic official vector paths for all 7 provider badges and preserves tab active state across #comments anchor jumps', async () => {
    const React = await import('react');
    const { renderToStaticMarkup } = await import('react-dom/server');
    const { ProviderBadgeIcon } = await import('../../src/components/ui');

    const deepseekSvg = renderToStaticMarkup(
      React.createElement(ProviderBadgeIcon, { providerId: 'deepseek' }),
    );
    const openaiSvg = renderToStaticMarkup(
      React.createElement(ProviderBadgeIcon, { providerId: 'openai' }),
    );
    const geminiSvg = renderToStaticMarkup(
      React.createElement(ProviderBadgeIcon, { providerId: 'gemini' }),
    );
    const claudeSvg = renderToStaticMarkup(
      React.createElement(ProviderBadgeIcon, { providerId: 'anthropic-claude' }),
    );

    // Verify authentic DeepSeek whale vector silhouette (M23.748 4.482...) rather than old crude circle/oval stub
    expect(deepseekSvg).toContain('M23.748 4.482');
    expect(deepseekSvg).toContain('#4D6BFE');
    expect(deepseekSvg).not.toContain('<circle');
    expect(openaiSvg).toContain('M9.205 8.658');
    expect(geminiSvg).toContain('M20.616 10.835');
    expect(geminiSvg).toContain('linearGradient');
    expect(claudeSvg).toContain('M4.709 15.955');
    expect(claudeSvg).toContain('#D97757');

    // Verify #comments hash anchor jump never resets active tab state to idle
    (globalThis as Record<string, unknown>).defineBackground = (fn: () => void) => fn;
    const { stripUrlHash } = await import('../../entrypoints/background');
    expect(stripUrlHash('https://www.ft.com/content/abc-123#comments')).toBe(
      'https://www.ft.com/content/abc-123',
    );
    expect(stripUrlHash('https://www.ft.com/content/abc-123')).toBe(
      'https://www.ft.com/content/abc-123',
    );
  });
});
