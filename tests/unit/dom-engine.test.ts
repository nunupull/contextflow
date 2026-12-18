import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';
import {
  extractPageSemanticSkeleton,
  reconstructTranslatedDom,
  scanTranslatableBlocks,
  serializeParagraphWithMasks,
  unwrapOrphanInlineProseRuns,
  wrapOrphanInlineProseRuns,
} from '../../src/core';

describe('Magazine-grade block scanner & Clone-and-Graft lossless DOM masker', () => {
  it('scans Noema-style essays (dropcap, article header, leaf prose div) while skipping nav, header menu, video, and pre/code', () => {
    const dom = new JSDOM(`<!DOCTYPE html>
      <html lang="en">
        <head>
          <title>The Planetary Ontology of Agency | Noema</title>
          <meta name="description" content="An inquiry into relational intelligence and emergence." />
          <script type="application/ld+json">{"@type":"Article"}</script>
        </head>
        <body>
          <header role="banner">
            <nav><a href="/topics">Topics</a><a href="/essays">Essays</a></nav>
          </header>
          <div class="hero-media">
            <video autoplay loop muted playsinline src="/hero.mp4">Fallback video text ignored</video>
          </div>
          <article>
            <header>
              <h1>The Planetary Ontology of Agency</h1>
              <p class="dek">Why intelligence emerges from ecological relations rather than isolated silicon.</p>
            </header>
            <p><span class="dropcap">W</span>hen philosophers speak of <em>agency</em>, they often assume an isolated subject.</p>
            <blockquote>“To think is to participate in a wider planetary commons.”</blockquote>
            <div class="short-ui-chip">12 min read</div>
            <div class="callout-prose">This leaf prose div has well over forty characters and zero block children, so it translates cleanly.</div>
            <pre><code>const untouched = () => 42;</code></pre>
          </article>
          <footer><p>Copyright 2026 Berggruen Institute</p></footer>
        </body>
      </html>`);

    const doc = dom.window.document;
    const blocks = scanTranslatableBlocks(doc, { targetLang: 'zh-CN' });
    const texts = blocks.map((b) => b.plainText);

    // Article header H1 & dek, dropcap paragraph, blockquote, and >=40-char leaf div are captured
    expect(texts).toContain('The Planetary Ontology of Agency');
    expect(texts).toContain(
      'Why intelligence emerges from ecological relations rather than isolated silicon.',
    );
    expect(texts).toContain(
      'When philosophers speak of agency, they often assume an isolated subject.',
    );
    expect(texts).toContain('“To think is to participate in a wider planetary commons.”');
    expect(texts).toContain(
      'This leaf prose div has well over forty characters and zero block children, so it translates cleanly.',
    );

    // Nav, banner header, video fallback, short <40-char div, pre/code, and footer are strictly excluded
    expect(texts.some((t) => t.includes('Topics'))).toBe(false);
    expect(texts.some((t) => t.includes('Fallback video'))).toBe(false);
    expect(texts.some((t) => t.includes('12 min read'))).toBe(false);
    expect(texts.some((t) => t.includes('untouched'))).toBe(false);
    expect(texts.some((t) => t.includes('Copyright 2026'))).toBe(false);

    // Dropcap `<span class="dropcap">W</span>hen` unwraps smoothly into "When" without splitting word
    const dropcapPara = doc.querySelector('article > p')!;
    const serialized = serializeParagraphWithMasks(dropcapPara);
    expect(serialized.maskedText).toBe(
      'When philosophers speak of <x1>agency</x1>, they often assume an isolated subject.',
    );

    const skeleton = extractPageSemanticSkeleton(doc, 'https://www.noemamag.com/ontology-agency', {
      blocks,
    });
    expect(skeleton.title).toContain('Planetary Ontology');
    expect(skeleton.headings).toContain('The Planetary Ontology of Agency');
    expect(skeleton.sampleText.length).toBeGreaterThan(80);
  });

  it('preserves live <a>, inline <code>, and .katex nodes via pure DOM APIs with zero XSS or placeholder leaks', () => {
    const dom = new JSDOM(`<!DOCTYPE html><html><body>
      <p id="p1">Read the <a href="#spec" onclick="evil()">W3C Spec</a>, call <code>useOptimistic()</code>, and verify <span class="katex">E = mc^2</span>.</p>
    </body></html>`);
    const doc = dom.window.document;
    const p = doc.getElementById('p1')!;

    const serialized = serializeParagraphWithMasks(p);
    expect(serialized.maskedText).toBe(
      'Read the <x1>W3C Spec</x1>, call <v1/>, and verify <v2/>.',
    );

    // Simulate LLM translation with reordered placeholders, an unclosed <x1>, a dropped <v2/>, and an XSS attempt
    const llmOutput =
      '请阅读 <x1>W3C 规范</x1> 并调用 <v1/> <script>alert(1)</script>';
    const fragment = reconstructTranslatedDom(doc, llmOutput, serialized.registry, {
      recoverDroppedVoids: true,
    });

    const container = doc.createElement('div');
    container.appendChild(fragment);

    // Live <a> preserved with href="#spec" and stripped onclick
    const link = container.querySelector('a');
    expect(link).not.toBeNull();
    expect(link?.getAttribute('href')).toBe('#spec');
    expect(link?.hasAttribute('onclick')).toBe(false);
    expect(link?.textContent).toBe('W3C 规范');

    // Inline <code> and recovered .katex preserved as live DOM elements
    const code = container.querySelector('code');
    expect(code?.textContent).toBe('useOptimistic()');
    const katex = container.querySelector('.katex');
    expect(katex?.textContent).toBe('E = mc^2');

    // Zero <script> execution element created (rendered harmlessly as literal textNode)
    expect(container.querySelector('script')).toBeNull();
    // Zero raw <x1> or <v1/> placeholder leaks
    expect(container.textContent).not.toMatch(/<\/?(?:x|v)\d+/);
  });

  it('accurately distinguishes Japanese Kana+Kanji and French accented prose from Chinese target language', () => {
    const dom = new JSDOM(`<!DOCTYPE html><html><body>
      <p id="fr">L’intelligence artificielle transforme profondément l’épistémologie contemporaine.</p>
      <p id="ja">人工知能の発展は現代社会の知識構造を大きく変革している。</p>
      <p id="zh">这段文字已经是简体中文，因此无需再次翻译。</p>
    </body></html>`);
    const blocks = scanTranslatableBlocks(dom.window.document, { targetLang: 'zh-CN' });
    const ids = blocks.map((b) => b.element.id);
    expect(ids).toContain('fr');
    expect(ids).toContain('ja');
    expect(ids).not.toContain('zh');
  });

  it('captures rich selectable SaaS onboarding cards (<button>, role="radio", role="option", block <span>, card title <div>) while skipping compact action buttons', () => {
    const dom = new JSDOM(`<!DOCTYPE html><html lang="en"><body>
      <div role="dialog" class="onboarding-modal">
        <header>
          <h2>What would you like to explore first?</h2>
        </header>
        <div role="radiogroup" class="grid grid-cols-3">
          <!-- Pattern A: <button role="radio"> containing block <span> title + block <span> description -->
          <button type="button" role="radio" id="card-stt">
            <svg viewBox="0 0 24 24"></svg>
            <span class="block text-lg font-semibold">Speech-to-text</span>
            <span class="block text-sm">Ultra-accurate, low-latency transcription with multilingual support and built-in features for handling turn taking and separating speakers.</span>
          </button>

          <!-- Pattern B: <div role="option"> containing <div> title + <div> description -->
          <div role="option" id="card-tts">
            <div class="icon"><svg viewBox="0 0 24 24"></svg></div>
            <div class="card-title">Text-to-speech</div>
            <div class="card-desc">Low-latency voices with high stability and reliability. Designed for real-time conversational experiences.</div>
          </div>

          <!-- Pattern C: <label> / <button> containing <h3> + <p> -->
          <button type="button" id="card-agent">
            <svg viewBox="0 0 24 24"></svg>
            <h3>Voice agent</h3>
            <p>All-in-one platform for creating real-time voice agents that talk and take action reliably at scale.</p>
          </button>
        </div>
        <div class="modal-actions">
          <button type="button" id="btn-back">Back</button>
          <button type="button" id="btn-skip">Skip, create an API key</button>
          <button type="button" id="btn-continue" disabled>Continue</button>
        </div>
      </div>
    </body></html>`);

    const blocks = scanTranslatableBlocks(dom.window.document, { targetLang: 'zh-CN' });
    const texts = blocks.map((b) => b.plainText);

    // Modal heading + all 3 card titles + all 3 card descriptions are captured!
    expect(texts).toContain('What would you like to explore first?');
    expect(texts).toContain('Speech-to-text');
    expect(texts).toContain(
      'Ultra-accurate, low-latency transcription with multilingual support and built-in features for handling turn taking and separating speakers.',
    );
    expect(texts).toContain('Text-to-speech');
    expect(texts).toContain(
      'Low-latency voices with high stability and reliability. Designed for real-time conversational experiences.',
    );
    expect(texts).toContain('Voice agent');
    expect(texts).toContain(
      'All-in-one platform for creating real-time voice agents that talk and take action reliably at scale.',
    );

    // Compact action buttons at bottom remain untouched
    expect(texts).not.toContain('Back');
    expect(texts).not.toContain('Skip, create an API key');
    expect(texts).not.toContain('Continue');
  });

  it('captures Math Academy short formula stems, mixed inline+input containers, and skips pure equation input rows', () => {
    const dom = new JSDOM(`<!DOCTYPE html><html lang="en"><body>
      <div class="questionFrame" id="q1">
        <div class="questionHeader"><h3>Question 1</h3></div>
        <!-- Case A: Leaf div with 38 chars of prose + MathJax formula -->
        <div class="questionStem" id="stem-a">
          Find the velocity of the particle at <span class="MathJax_Preview"></span><span class="MathJax">t = -π/3</span><script type="math/tex">t = -\\frac{\\pi}{3}</script>.
        </div>
        <!-- Answer equation row with <input> must NOT be translated as prose -->
        <div class="answerRow" id="ans-a">
          <span class="MathJax">v(-π/3) =</span> <input type="text" /> <span class="MathJax">m/s</span>
        </div>
      </div>

      <!-- Case B: Mixed container where raw text + inline math sits directly next to a child <div> answer row -->
      <div class="questionBodyMixed" id="q2-mixed">
        Evaluate <span class="katex">f'(0)</span>:
        <div class="answerRow"><span class="katex">f'(0) =</span> <input type="text" /></div>
      </div>
    </body></html>`);

    const doc = dom.window.document;
    const origMixedHtml = doc.getElementById('q2-mixed')!.innerHTML;

    wrapOrphanInlineProseRuns(doc);
    const blocks = scanTranslatableBlocks(doc, { targetLang: 'zh-CN' });
    const texts = blocks.map((b) => b.plainText);

    expect(texts).toContain('Question 1');
    expect(texts).toContain('Find the velocity of the particle at .');
    expect(texts).toContain('Evaluate :');

    // Empty MathJax_Preview does not emit spurious <v1/> placeholder
    const stemSerialized = serializeParagraphWithMasks(doc.getElementById('stem-a')!);
    expect(stemSerialized.maskedText).toBe('Find the velocity of the particle at <v1/>.');

    // Answer rows with <input> are never captured
    expect(blocks.some((b) => b.element.id === 'ans-a')).toBe(false);

    // Unwrapping restores byte-identical original mixed container HTML
    unwrapOrphanInlineProseRuns(doc);
    expect(doc.getElementById('q2-mixed')!.innerHTML).toBe(origMixedHtml);
  });
});
