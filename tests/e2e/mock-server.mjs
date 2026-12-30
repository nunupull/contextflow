// ============================================================
// ContextFlow AI 网页精翻 — Local HTTP + BYOK LLM E2E Mock Server
// Listens on 127.0.0.1:0 (random ephemeral port) and serves:
//   - /simple-article       : Clean editorial article (Check 7, 10, 11, 14, 15, 16)
//   - /noema-essay          : NOEMA Magazine humanities essay w/ ambient <video autoplay loop muted playsinline>,
//                             dropcap <span class="dropcap">W</span>hen, <em>, <a>, <blockquote>, 10 paragraphs (2 batches) (Check 8)
//   - /tech-docs            : Technical engineering doc served with REAL HTTP CSP header:
//                             `Content-Security-Policy: require-trusted-types-for 'script'; trusted-types 'none'`
//                             + <a href="#spec"> + inline <code>useOptimistic()</code> + .katex (E = mc^2) + <pre><code> (Check 9)
//   - /article-fr-ja        : Multilingual French accented + Japanese source article (Check 12, incl. RTL Arabic target)
//   - /custom-expert-doc    : Biophotonic quantum article for Custom AI Expert URL wildcard routing (Check 13)
//   - /media/ambient.wav    : Valid in-memory silent WAV media so ambient <video> loads 200 OK with 0 console errors
//   - /v1/chat/completions  : Deterministic OpenAI-compatible / DeepSeek BYOK stub supporting:
//                             * 401 auth rejection on `sk-bad` / `sk-invalid` / empty key
//                             * HealthCheck ("Reply with OK.")
//                             * Pre-Flight SemanticDigest JSON (`ContextFlow Pre-Flight Semantic Analyzer`)
//                             * Batch Paragraph JSON (`<translate_json>...</translate_json>`) w/ 100% <xN> & <vN/> preservation
//                               and byte-exact Prefix Prompt Cache tracking (`prompt_cache_hit_tokens`)
//                             * Selection Quick-Translate JSON (`ContextFlow 网页划词语境精翻助手`)
// ============================================================

import http from 'node:http';

/** Create a minimal valid 16kHz 0.25s silent PCM WAV buffer so <video> loads cleanly without 404/media errors. */
function createSilentWavBuffer(durationSec = 0.25, sampleRate = 16000) {
  const numSamples = Math.max(1, Math.floor(durationSec * sampleRate));
  const dataBytes = numSamples * 2;
  const buf = Buffer.alloc(44 + dataBytes);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + dataBytes, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20); // PCM
  buf.writeUInt16LE(1, 22); // Mono
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(dataBytes, 40);
  return buf;
}

const SILENT_WAV = createSilentWavBuffer();

/**
 * Create a spec-compliant MPEG-1 Audio Layer III (MP3) 128kbps 44.1kHz Mono silent buffer
 * (417 bytes/frame × 4 frames = 1668 bytes) so `data:audio/mpeg;base64,...` decodes cleanly in Chromium.
 */
function createSilentMp3Buffer(frameCount = 4) {
  const frameSize = 417;
  const buf = Buffer.alloc(frameSize * frameCount, 0);
  for (let f = 0; f < frameCount; f++) {
    const base = f * frameSize;
    buf[base] = 0xff;
    buf[base + 1] = 0xfb; // MPEG-1 Layer III, no CRC
    buf[base + 2] = 0x90; // 128 kbps, 44100 Hz, no padding
    buf[base + 3] = 0xc4; // Mono (Single Channel), original=1
  }
  return buf;
}

const SILENT_MP3 = createSilentMp3Buffer();

const NOEMA_HERO_POSTER_SVG = encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1100 320">
    <defs>
      <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="#171614"/>
        <stop offset="52%" stop-color="#26231e"/>
        <stop offset="100%" stop-color="#111820"/>
      </linearGradient>
      <radialGradient id="orb" cx="68%" cy="46%" r="44%">
        <stop offset="0%" stop-color="#d97706" stop-opacity="0.48"/>
        <stop offset="55%" stop-color="#0ea5e9" stop-opacity="0.22"/>
        <stop offset="100%" stop-color="#111820" stop-opacity="0"/>
      </radialGradient>
    </defs>
    <rect width="1100" height="320" fill="url(#bg)"/>
    <rect width="1100" height="320" fill="url(#orb)"/>
    <circle cx="745" cy="152" r="106" fill="none" stroke="#e7dfd3" stroke-opacity="0.32" stroke-width="1.5"/>
    <circle cx="745" cy="152" r="68" fill="none" stroke="#38bdf8" stroke-opacity="0.38" stroke-width="1.2" stroke-dasharray="5 5"/>
    <line x1="90" y1="258" x2="1010" y2="258" stroke="#e7dfd3" stroke-opacity="0.18" stroke-width="1"/>
    <text x="90" y="138" fill="#d6cbb9" font-family="Georgia, serif" font-size="15" letter-spacing="4">NOEMA AMBIENT VISUAL ESSAY</text>
    <text x="90" y="182" fill="#f8f5ef" font-family="Georgia, serif" font-size="28">Planetary Technosphere &amp; Distributed Agency</text>
  </svg>`,
);

// ============================================================
// HTML Page Fixtures
// ============================================================

function renderSimpleArticleHtml(variant = '', holdIdleMs = 0) {
  const slowImgHtml =
    holdIdleMs > 0
      ? `<img src="/media/hold-idle.svg?ms=${holdIdleMs}" alt="" width="1" height="1" style="opacity:0.01;position:absolute;pointer-events:none;" />`
      : '';
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Contextual AI Reading Architecture${variant ? ` (${variant})` : ''}</title>
  <meta name="description" content="How full-page semantic digests transform bilingual reading on the open web." />
  <style>
    body { margin: 0; font-family: system-ui, -apple-system, sans-serif; background: #f8fafc; color: #0f172a; line-height: 1.7; }
    header[role="banner"] { background: #0f172a; color: #f8fafc; padding: 14px 32px; display: flex; justify-content: space-between; }
    nav a { color: #cbd5e1; margin-right: 18px; text-decoration: none; font-size: 14px; }
    main { max-width: 780px; margin: 36px auto; padding: 0 24px 64px; }
    article { background: #ffffff; border: 1px solid #e2e8f0; border-radius: 14px; padding: 36px 42px; box-shadow: 0 4px 20px rgba(15,23,42,0.04); }
    h1 { font-size: 30px; line-height: 1.3; margin: 0 0 20px; color: #0f172a; }
    p { font-size: 17px; margin: 18px 0; color: #1e293b; }
    footer { text-align: center; padding: 24px; color: #64748b; font-size: 13px; border-top: 1px solid #e2e8f0; }
  </style>
</head>
<body>
  <header role="banner">
    <strong>OPEN WEB REVIEW</strong>
    <nav aria-label="Primary">
      <a href="/archive" id="nav-archive-link">Archive</a>
      <a href="/topics" id="nav-topics-link">Topics</a>
      <a href="/about" id="nav-about-link">About</a>
    </nav>
  </header>
  <main>
    <article id="simple-article">
      <h1 id="simple-h1">Contextual Intelligence for Bilingual Web Reading</h1>
      <p id="simple-p1">Traditional sentence-by-sentence machine translation loses document coherence because isolated sentences lack global domain grounding and shared terminology.</p>
      <p id="simple-p2">By extracting a semantic digest before translating paragraphs, <a id="simple-link" href="#architecture">context-aware neural workflows</a> preserve authorial voice and <strong id="simple-strong">terminological precision</strong> across the entire page.</p>
      <p id="simple-p3">Readers can seamlessly compare original prose with publication-grade translations or restore the clean document structure with a single keyboard shortcut.</p>
    </article>
  </main>
  <footer id="site-footer">Copyright 2026 Open Web Review. All rights reserved.</footer>
  ${slowImgHtml}
</body>
</html>`;
}

function renderNoemaEssayHtml() {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>NOEMA | The Planetary Ontology of Distributed Agency</title>
  <meta name="description" content="A Noema Magazine philosophical essay on ontology, distributed agency, and governance across the planetary technosphere." />
  <style>
    body { margin: 0; background: #f6f3ec; color: #191816; font-family: Georgia, 'Times New Roman', serif; line-height: 1.78; }
    header.masthead { background: #141311; color: #f6f3ec; padding: 16px 40px; display: flex; align-items: center; justify-content: space-between; border-bottom: 1px solid #2c2924; }
    .brand { font-family: system-ui, sans-serif; font-weight: 800; letter-spacing: 5px; font-size: 20px; }
    header.masthead nav a { color: #d6cfc2; text-decoration: none; margin-left: 24px; font-family: system-ui, sans-serif; font-size: 13px; letter-spacing: 1.2px; text-transform: uppercase; }
    .hero-wrap { max-width: 1080px; margin: 26px auto 0; padding: 0 24px; }
    .hero-video-frame { border-radius: 12px; overflow: hidden; border: 1px solid #ded7c8; background: #171614; position: relative; }
    .hero-video-frame video { display: block; width: 100%; height: 270px; object-fit: cover; }
    main { max-width: 780px; margin: 28px auto 72px; padding: 0 24px; }
    .kicker { font-family: system-ui, sans-serif; font-size: 12px; font-weight: 700; letter-spacing: 2.5px; color: #9a5b13; text-transform: uppercase; margin-bottom: 10px; }
    h1 { font-size: 38px; line-height: 1.2; margin: 0 0 14px; font-weight: 700; color: #121110; }
    .deck { font-size: 20px; line-height: 1.55; color: #4a453d; margin: 0 0 26px; font-style: italic; }
    .dropcap { float: left; font-size: 54px; line-height: 0.86; padding-right: 10px; padding-top: 4px; font-weight: 700; color: #121110; }
    p { font-size: 18px; margin: 20px 0; color: #211f1c; }
    p a { color: #0f5f73; text-decoration: underline; text-underline-offset: 3px; }
    blockquote { margin: 28px 0; padding: 14px 24px; border-left: 3px solid #9a5b13; background: #efeae0; font-size: 19px; font-style: italic; color: #2a2620; }
    footer { text-align: center; padding: 28px; font-family: system-ui, sans-serif; font-size: 12px; color: #787166; border-top: 1px solid #e2dacb; }
  </style>
</head>
<body>
  <header class="masthead" role="banner">
    <span class="brand">NOEMA</span>
    <nav aria-label="Magazine Sections">
      <a href="/essays">Essays</a>
      <a href="/conversations">Conversations</a>
      <a href="/philosophy">Philosophy</a>
    </nav>
  </header>
  <div class="hero-wrap">
    <div class="hero-video-frame">
      <video
        id="noema-hero-video"
        autoplay
        loop
        muted
        playsinline
        width="1100"
        height="270"
        poster="data:image/svg+xml;utf8,${NOEMA_HERO_POSTER_SVG}"
        src="/media/ambient.wav"
      ></video>
    </div>
  </div>
  <main>
    <article id="noema-article">
      <div class="kicker" translate="no">NOEMA MAGAZINE · PHILOSOPHY &amp; GOVERNANCE</div>
      <h1 id="noema-h1">The Planetary Ontology of Distributed Agency</h1>
      <p id="noema-deck" class="deck">In the Anthropocene, human subjectivity and machine intelligence co-evolve within a planetary technosphere beyond classical social contract theory.</p>
      <p id="noema-p1"><span class="dropcap">W</span>hen contemporary philosophers speak of <em id="noema-em-agency">distributed agency</em> in the planetary technosphere, they are not describing a commercial advertising agency, but the ontological capacity of living and technical ensembles to reshape the <a id="noema-link-commons" href="#commons-note">planetary commons</a>.</p>
      <blockquote id="noema-quote">“True philosophical governance begins where human subjectivity recognizes its deep entanglement with non-human emergence and collective agency.”</blockquote>
      <p id="noema-p2">Modernity inherited an epistemological split that treated nature as passive matter while reserving moral agency exclusively for autonomous individual citizens.</p>
      <p id="noema-p3">Yet planetary feedback loops across climate, biosphere, and algorithmic infrastructure reveal how technical artifacts actively mediate political epistemology.</p>
      <p id="noema-p4">Understanding this ontological shift requires intellectual humility rather than technocratic hubris across global governance institutions.</p>
      <p id="noema-p5">Philosophical hermeneutics allows thinkers to reinterpret how collective institutions steward shared ecological and informational thresholds.</p>
      <p id="noema-p6">Across centuries of intellectual history, transformations in media infrastructure have repeatedly reorganized civic consciousness and public deliberation.</p>
      <p id="noema-p7">Even in later chapters of planetary governance, <em id="noema-em-batch2">distributed agency</em> within the <a id="noema-link-batch2" href="#technosphere">planetary technosphere</a> demands coherent philosophical stewardship across generations.</p>
      <p id="noema-p8">Ultimately, reclaiming agency in an interconnected civilization means aligning technological emergence with the flourishing of the planetary commons.</p>
    </article>
  </main>
  <footer>NOEMA Magazine · Berggruen Institute Cultural &amp; Philosophical Review</footer>
</body>
</html>`;
}

function renderTechDocsHtml() {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Engineering Spec: Concurrent UI with useOptimistic() and Strict Trusted Types</title>
  <meta name="description" content="Production TypeScript guide for React useOptimistic(), Shadow DOM isolation, and W3C Trusted Types CSP compliance." />
  <script type="application/ld+json">
    {"@context":"https://schema.org","@type":"TechArticle","headline":"Concurrent UI with useOptimistic() and Strict Trusted Types"}
  </script>
  <style>
    body { margin: 0; background: #0b1120; color: #e2e8f0; font-family: Inter, system-ui, -apple-system, sans-serif; line-height: 1.72; }
    header[role="banner"] { background: #0f172a; border-bottom: 1px solid #1e293b; padding: 14px 36px; display: flex; justify-content: space-between; align-items: center; }
    header[role="banner"] nav a { color: #94a3b8; text-decoration: none; margin-left: 20px; font-size: 13px; }
    main { max-width: 840px; margin: 32px auto 72px; padding: 0 24px; }
    article { background: #111827; border: 1px solid #1f2937; border-radius: 14px; padding: 34px 40px; box-shadow: 0 12px 32px rgba(0,0,0,0.32); }
    .badge-csp { display: inline-block; padding: 3px 10px; border-radius: 999px; background: rgba(14,165,233,0.15); border: 1px solid rgba(56,189,248,0.35); color: #38bdf8; font-size: 12px; font-family: ui-monospace, monospace; margin-bottom: 14px; }
    h1 { font-size: 28px; line-height: 1.32; color: #f8fafc; margin: 0 0 18px; }
    p, li { font-size: 16px; color: #cbd5e1; margin: 16px 0; }
    a { color: #38bdf8; text-decoration: underline; text-underline-offset: 3px; }
    code { font-family: 'JetBrains Mono', ui-monospace, monospace; font-size: 14px; background: #1e293b; color: #7dd3fc; padding: 2px 7px; border-radius: 5px; border: 1px solid #334155; }
    pre { background: #090d16; border: 1px solid #1e293b; border-radius: 10px; padding: 18px 20px; overflow-x: auto; margin: 22px 0; }
    pre code { background: transparent; border: none; padding: 0; color: #a5f3fc; font-size: 13px; line-height: 1.6; }
    .katex { font-family: 'Times New Roman', Georgia, serif; font-style: italic; background: rgba(99,102,241,0.14); border: 1px solid rgba(129,140,248,0.35); color: #e0e7ff; padding: 1px 8px; border-radius: 5px; }
  </style>
</head>
<body>
  <header role="banner">
    <strong style="color:#38bdf8;font-family:monospace;">WEB-RUNTIME // DOCS</strong>
    <nav aria-label="Docs Nav">
      <a href="#api">API Reference</a>
      <a href="#csp">Security CSP</a>
    </nav>
  </header>
  <main>
    <article id="tech-article">
      <div class="badge-csp" translate="no">CSP: require-trusted-types-for 'script'</div>
      <h1 id="tech-h1">Concurrent UI Architecture with <code>useOptimistic()</code> and Strict Trusted Types</h1>
      <p id="tech-p1">Modern browser extensions must comply with the <a id="tech-spec-link" href="#spec">W3C Trusted Types Specification</a> while orchestrating optimistic state transitions via <code id="tech-inline-code">useOptimistic()</code> and preserving mathematical invariants such as <span class="katex" id="tech-katex"><span class="katex-html">E = mc<sup>2</sup></span></span> without raw HTML injection.</p>
      <pre id="tech-code-block"><code>const [optimisticState, addOptimistic] = useOptimistic(state, reducer);
export function verifyZeroInnerHtml(node: Element): boolean {
  return node.childNodes.length >= 0;
}</code></pre>
      <p id="tech-p2">When enforcing <code id="tech-csp-token">require-trusted-types-for</code> in production TypeScript runtimes, every reconstructed translation block preserves <a id="tech-hydration-link" href="#hydration">concurrent hydration</a> and interactive anchors with zero DOM sink violations.</p>
      <ul id="tech-list">
        <li id="tech-li1">Clone-and-graft DOM serialization isolates <code id="tech-li-code">ShadowRoot</code> styles from host document stylesheets.</li>
        <li id="tech-li2">Prefix prompt caching aligns system instructions across concurrent translation batches for deterministic low latency.</li>
      </ul>
    </article>
  </main>
</body>
</html>`;
}

function renderMultilingualFrJaHtml() {
  return `<!doctype html>
<html lang="fr">
<head>
  <meta charset="utf-8" />
  <title>L’esthétique de la traduction contextuelle multilingue</title>
  <style>
    body { margin: 0; font-family: Georgia, serif; background: #faf8f5; color: #1f2937; line-height: 1.75; }
    main { max-width: 760px; margin: 40px auto; padding: 0 24px; }
    article { background: #fff; border: 1px solid #e5e7eb; border-radius: 12px; padding: 34px 40px; }
    h1 { font-size: 28px; color: #111827; margin-top: 0; }
    p { font-size: 18px; margin: 18px 0; }
  </style>
</head>
<body>
  <main>
    <article id="fr-ja-article">
      <h1 id="fr-h1">L’esthétique de la traduction neuronale à l’ère de l’intelligence contextuelle</h1>
      <p id="fr-p1">Au-delà des dictionnaires statiques, la compréhension sémantique globale restitue les nuances littéraires, l’élégance syntaxique et la cohérence terminologique d’un essai français.</p>
      <p id="ja-p1" lang="ja">文脈を深く理解するAI翻訳エンジンは、専門用語の一貫性と自然な表現のニュアンスを同時に実現します。</p>
    </article>
  </main>
</body>
</html>`;
}

function renderSlowStreamArticleHtml() {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Slow Streaming Latency Benchmark Essay</title>
  <meta name="description" content="Testing parallel first-screen viewport sprint and incremental SSE JSON slot rendering." />
  <style>
    body { margin: 0; font-family: system-ui, -apple-system, sans-serif; background: #f8fafc; color: #0f172a; line-height: 1.72; }
    main { max-width: 760px; margin: 36px auto; padding: 0 24px 64px; }
    article { background: #fff; border: 1px solid #e2e8f0; border-radius: 14px; padding: 32px 38px; }
    h1 { font-size: 28px; margin: 0 0 18px; }
    p { font-size: 17px; margin: 18px 0; }
  </style>
</head>
<body>
  <main>
    <article id="slow-stream-article">
      <h1 id="stream-h1">Streaming First-Screen Translation Under High Network Latency</h1>
      <p id="stream-p1">Incremental JSON slot streaming allows readers to see the opening paragraph immediately instead of waiting for the entire batch response.</p>
      <p id="stream-p2">Running the first-screen viewport sprint in parallel with full-page semantic pre-flight removes several seconds of blank waiting time.</p>
      <p id="stream-p3">Subsequent paragraphs reuse the warm TLS tunnel and byte-identical static system prefix for maximum prefix cache efficiency.</p>
      <p id="stream-p4">Once translation finishes, conflict-free sprint segments are backfilled into IndexedDB so reloading the page costs zero API calls.</p>
      <p id="stream-p5">Clean architecture ensures high-latency cross-border links still feel responsive on every article.</p>
    </article>
  </main>
</body>
</html>`;
}

function renderCustomExpertHtml() {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Biophotonic Lattice Quantum Interconnects</title>
  <style>
    body { margin: 0; font-family: system-ui, sans-serif; background: #f8fafc; color: #0f172a; line-height: 1.7; }
    main { max-width: 760px; margin: 40px auto; padding: 0 24px; }
    article { background: #fff; border: 1px solid #e2e8f0; border-radius: 12px; padding: 32px 38px; }
  </style>
</head>
<body>
  <main>
    <article id="custom-article">
      <h1 id="custom-h1">Biophotonic Lattice Quantum Interconnects</h1>
      <p id="custom-p1">Coherent biophotonic waveguides stabilize entangled photon pairs across crystalline resonators with minimal decoherence.</p>
      <p id="custom-p2">Custom domain routing ensures specialized laboratory terminology follows the user-defined expert persona consistently.</p>
    </article>
  </main>
</body>
</html>`;
}

function renderFtCoralPageHtml() {
  const longRepeatA =
    'Financial markets and sovereign debt architectures increasingly depend on distributed agency across cross-border clearing institutions, central bank liquidity backstops, and transparent regulatory disclosure regimes that prevent systemic contagion during geopolitical shocks.';
  const longRepeatB =
    'Institutional asset managers evaluating multi-decade capital allocation horizons must distinguish cyclical interest-rate volatility from structural transformations in energy supply chains, semiconductor manufacturing capacity, and demographic labor dynamics across major economies.';
  const longRepeatC =
    'When bond market participants reassess fiscal sustainability under higher real yields, term-premium repricing propagates rapidly through corporate credit spreads, mortgage refinancing channels, and emerging-market currency funding markets around the globe.';
  const longRepeatD =
    'Coherent macroeconomic stewardship therefore requires independent statistical agencies, credible medium-term fiscal anchors, and resilient market microstructure rules capable of absorbing sudden liquidity drawdowns without disorderly forced deleveraging.';

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>FT Editorial Briefing: Global Markets, Teasers &amp; Reader Comments</title>
  <style>
    body { margin: 0; background: #fff1e5; color: #33302e; font-family: Georgia, serif; line-height: 1.65; }
    .ft-grid { max-width: 1240px; margin: 20px auto; padding: 0 20px; display: grid; grid-template-columns: 280px 1fr 280px; gap: 24px; }
    .o-teaser-collection__heading { font-family: system-ui, sans-serif; font-size: 16px; font-weight: 700; margin: 0 0 12px; border-bottom: 2px solid #33302e; padding-bottom: 4px; }
    .most-read-list { list-style: none; margin: 0; padding: 0; }
    .most-read-item { padding: 10px 0; border-bottom: 1px solid #e6d9ce; }
    .o-teaser__heading {
      font-size: 17px;
      line-height: 1.32;
      font-weight: 600;
      display: -webkit-box;
      -webkit-line-clamp: 2;
      -webkit-box-orient: vertical;
      overflow: hidden;
    }
    .o-teaser__heading a { color: #33302e; text-decoration: none; }
    .o-teaser__meta { font-family: system-ui, sans-serif; font-size: 12px; font-weight: 700; color: #990f3d; margin-bottom: 6px; }
    .hero-teaser { background: #f2dfce; padding: 20px; border-radius: 4px; text-align: center; }
    .opinion-card { padding: 10px 0; border-bottom: 1px solid #e6d9ce; }
    .opinion-card__headline { display: block; font-size: 17px; font-weight: 600; color: #33302e; text-decoration: none; line-height: 1.32; }
    .opinion-card__headline svg { width: 14px; height: 14px; vertical-align: baseline; margin-right: 4px; fill: #0d7680; }
    .byline { font-family: system-ui, sans-serif; font-size: 13px; color: #66605c; margin-top: 6px; }
    .article-column { max-width: 620px; margin: 36px auto; padding: 0 12px; }
    .article-column p { font-size: 18px; margin: 18px 0; color: #1d1b1a; }
    #coral-section { max-width: 620px; margin: 420px auto 120px; padding: 20px 12px; border-top: 2px solid #ccc1b7; }
  </style>
</head>
<body>
  <div class="ft-grid">
    <section id="ft-most-read">
      <h2 class="o-teaser-collection__heading">Most read</h2>
      <ol class="most-read-list">
        <li class="most-read-item">
          <div class="o-teaser"><div class="o-teaser__content">
            <div class="o-teaser__heading" id="ft-mr-3"><a href="#quiz">The big cultural quiz of 2026</a></div>
          </div></div>
        </li>
        <li class="most-read-item">
          <div class="o-teaser"><div class="o-teaser__content">
            <div class="o-teaser__heading" id="ft-mr-4"><a href="#films">The 12 best films of 2026</a></div>
          </div></div>
        </li>
      </ol>
    </section>

    <article class="o-teaser hero-teaser" id="ft-visual-hero">
      <div class="o-teaser__content">
        <div class="o-teaser__meta" id="ft-hero-kicker">Visual investigation</div>
        <div class="o-teaser__heading" id="ft-hero-heading"><a href="#iran">How Iran fought back</a></div>
      </div>
    </article>

    <section id="ft-editors-picks">
      <h2 class="o-teaser-collection__heading">Editor’s picks</h2>
      <div class="opinion-card">
        <a class="opinion-card__headline" id="ft-pick-1" href="#pdoom"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2 8h5v6H2zM9 8h5v6H9z"/></svg>Year in a word: P(doom)</a>
        <div class="byline" id="ft-byline-1">Tim Bradshaw</div>
      </div>
      <div class="opinion-card">
        <a class="opinion-card__headline" id="ft-pick-2" href="#gratitude"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2 8h5v6H2zM9 8h5v6H9z"/></svg>Gratitude doesn’t have to be a platitude</a>
        <div class="byline" id="ft-byline-2">Jemima Kelly</div>
      </div>
    </section>
  </div>

  <main class="article-column" id="ft-article-main">
    <p id="ft-p1">${longRepeatA} ${longRepeatA}</p>
    <p id="ft-p2">${longRepeatB} ${longRepeatB}</p>
    <p id="ft-p3">${longRepeatC} ${longRepeatC}</p>
    <p id="ft-p4">${longRepeatD} ${longRepeatD}</p>
  </main>

  <section id="coral-section">
    <div id="coral_thread"></div>
  </section>

  <script>
    (function () {
      var mounted = false;
      function maybeMountCoralShadow() {
        if (mounted || window.scrollY < 160) return;
        var host = document.getElementById('coral_thread');
        if (!host || host.shadowRoot) return;
        mounted = true;
        var sr = host.attachShadow({ mode: 'open' });
        var wrap = document.createElement('div');
        wrap.className = 'coral-stream';

        var c1 = document.createElement('div');
        c1.className = 'coral-comment-body';
        c1.id = 'coral-c1';
        var p1 = document.createElement('p');
        p1.id = 'coral-p1';
        p1.textContent = 'Higher term premiums are already reshaping European sovereign bond auctions this quarter.';
        c1.appendChild(p1);

        var c2 = document.createElement('div');
        c2.className = 'coral-comment-body';
        c2.id = 'coral-c2';
        c2.textContent = 'Brilliant macroeconomic breakdown!';

        wrap.appendChild(c1);
        wrap.appendChild(c2);
        sr.appendChild(wrap);
      }
      window.addEventListener('scroll', maybeMountCoralShadow, { passive: true });
    })();
  </script>
</body>
</html>`;
}

function renderFtCommentsDrawerPageHtml() {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>FT Markets — Gilt Auctions and Comments Drawer</title>
  <style>
    body { margin: 0; padding: 36px; font-family: Georgia, serif; background: #fff1e5; color: #33302e; }
    .article-col { max-width: 660px; margin: 0 auto; }
    #ft-open-comments-btn {
      display: inline-block; margin-top: 18px; padding: 8px 16px; border-radius: 6px;
      background: #262a33; color: #ffffff; text-decoration: none; font-family: sans-serif; font-size: 14px;
    }
    #ft-comments-drawer {
      display: none; position: fixed; top: 0; right: 0; width: 460px; height: 100vh;
      background: #ffffff; box-shadow: -8px 0 28px rgba(0, 0, 0, 0.22); padding: 20px;
      box-sizing: border-box; overflow-y: auto; z-index: 9000;
    }
    #ft-comments-drawer[data-open="1"] { display: block; }
  </style>
</head>
<body>
  <main class="article-col">
    <h1 id="ft-drawer-h1">Contextual Intelligence for Bilingual Web Reading</h1>
    <p id="ft-drawer-p1">Traditional sentence-by-sentence machine translation loses document coherence because isolated lines lack domain grounding and unified terminology.</p>
    <a id="ft-open-comments-btn" href="#comments">View comments (3)</a>
  </main>

  <aside id="ft-comments-drawer" data-open="0" tabindex="-1" role="dialog" aria-label="Comments">
    <h3>Reader Comments</h3>
    <div id="coral_thread">
      <div id="coral-shadow-container"></div>
    </div>
    <iframe id="coral-portal-iframe" src="about:blank" style="width:100%;height:110px;border:none;"></iframe>
  </aside>

  <script>
    (function () {
      var drawer = document.getElementById('ft-comments-drawer');
      var openBtn = document.getElementById('ft-open-comments-btn');
      var coralMounted = false;

      function closeDrawer() {
        drawer.setAttribute('data-open', '0');
      }

      // Realistic outside-click & focusout dismissal (collapses drawer if any pointer/mouse/focus leaks from floating extension UI!)
      document.addEventListener('pointerdown', function (e) {
        if (drawer.getAttribute('data-open') !== '1') return;
        if (e.target === openBtn || openBtn.contains(e.target)) return;
        if (!drawer.contains(e.target)) closeDrawer();
      });
      document.addEventListener('mousedown', function (e) {
        if (drawer.getAttribute('data-open') !== '1') return;
        if (e.target === openBtn || openBtn.contains(e.target)) return;
        if (!drawer.contains(e.target)) closeDrawer();
      });
      drawer.addEventListener('focusout', function (e) {
        if (drawer.getAttribute('data-open') !== '1') return;
        if (e.relatedTarget && !drawer.contains(e.relatedTarget)) {
          closeDrawer();
        }
      });

      openBtn.addEventListener('click', function () {
        drawer.setAttribute('data-open', '1');
        drawer.focus();
        if (coralMounted) return;
        coralMounted = true;

        // 1) Mount Coral v7/v8 open ShadowRoot starting in 1x1 pre-CSS hideStyle, expanding 260ms later
        var host = document.getElementById('coral-shadow-container');
        var sr = host.attachShadow({ mode: 'open' });
        var rootBox = document.createElement('div');
        rootBox.id = 'coral-precss-box';
        rootBox.setAttribute('style', 'position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0, 0, 0, 0);');
        rootBox.innerHTML =
          '<div class="coral-indent">' +
            '<div class="Flex-root">' +
              '<button aria-label="Hide comment by MacroReader and its replies" class="coral-collapse-toggle" aria-expanded="true">-</button>' +
              '<div class="Comment-root">' +
                '<div class="Flex-root coral-comment-topBar">' +
                  '<div class="Comment-username">MacroReader</div>' +
                  '<span>Top commenter — One of their comments has been featured in the last 10 days</span>' +
                '</div>' +
                '<div class="HTMLContent-root coral-comment-content">' +
                  '<div id="drawer-c1">Higher term premiums are already reshaping European sovereign bond auctions this quarter.</div>' +
                  '<div id="drawer-c2">Brilliant macroeconomic breakdown!</div>' +
                '</div>' +
              '</div>' +
            '</div>' +
          '</div>';
        sr.appendChild(rootBox);

        // 2) Populate same-origin about:blank portal iframe (Coral IframeEncapsulation)
        var portalFrame = document.getElementById('coral-portal-iframe');
        if (portalFrame && portalFrame.contentDocument && portalFrame.contentDocument.body) {
          portalFrame.contentDocument.body.innerHTML =
            '<div class="HTMLContent-root"><p id="portal-c1">Coherent macroeconomic stewardship therefore requires independent statistical agencies, credible medium-term fiscal anchors, and resilient market microstructure rules.</p></div>';
        }

        setTimeout(function () {
          rootBox.removeAttribute('style');
        }, 260);
      });
    })();
  </script>
</body>
</html>`;
}

function renderFigmaToolsPanelHtml() {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Reading Studio — Design System &amp; Prototyping Tools</title>
  <style>
    * { box-sizing: border-box; }
    body { margin: 0; font-family: system-ui, -apple-system, sans-serif; background: #1e1e1e; color: #f5f5f5; font-size: 12px; }
    .figma-shell { display: flex; flex-direction: column; height: 100vh; }
    .topbar { height: 44px; padding: 0 12px; display: flex; align-items: center; justify-content: space-between; background: #2c2c2c; border-bottom: 1px solid #3f3f3f; }
    .title-group { display: flex; align-items: center; gap: 8px; }
    .plan-badge { display: inline-flex; align-items: center; padding: 2px 6px; border-radius: 4px; background: rgba(56, 189, 248, 0.22); color: #93c5fd; font-size: 11px; }
    .btn-create { display: inline-flex; align-items: center; gap: 5px; height: 28px; padding: 0 10px; border-radius: 6px; border: 1px solid #4b5563; background: #383838; color: #fff; font-size: 12px; cursor: pointer; }
    .workspace-body { display: flex; flex: 1; min-height: 0; }
    .left-rail { width: 56px; background: #2c2c2c; border-right: 1px solid #3f3f3f; padding: 10px 2px; display: flex; flex-direction: column; gap: 8px; align-items: center; }
    .rail-tab { width: 52px; padding: 6px 2px; border: none; border-radius: 6px; background: transparent; color: #d4d4d8; display: flex; flex-direction: column; align-items: center; gap: 4px; font-size: 11px; cursor: pointer; }
    .rail-tab[aria-selected="true"] { background: rgba(56, 189, 248, 0.2); color: #fff; }
    .tools-drawer { width: 320px; background: #2c2c2c; border-right: 1px solid #3f3f3f; padding: 12px; overflow-y: auto; }
    .search-wrap { display: flex; align-items: center; gap: 6px; padding: 6px 8px; border: 1px solid #38bdf8; border-radius: 6px; background: #1e1e1e; margin-bottom: 10px; }
    .search-wrap input { flex: 1; border: none; outline: none; background: transparent; color: #f5f5f5; font-size: 12px; }
    .filter-bar { display: flex; align-items: center; gap: 6px; margin-bottom: 12px; flex-wrap: wrap; }
    .filter-btn { display: inline-flex; align-items: center; gap: 4px; height: 28px; padding: 0 8px; border-radius: 6px; border: 1px solid #444; background: #383838; color: #e5e7eb; font-size: 12px; cursor: pointer; }
    .section-heading { font-size: 12px; font-weight: 600; color: #a1a1aa; margin: 4px 0 8px; }
    .tools-list { display: flex; flex-direction: column; gap: 6px; }
    .tool-row { display: flex; align-items: center; gap: 10px; height: 52px; padding: 4px 6px; border-radius: 8px; cursor: pointer; }
    .tool-thumb { width: 40px; height: 40px; border-radius: 8px; background: #4c1d95; flex-shrink: 0; display: flex; align-items: center; justify-content: center; }
    .tool-body { min-width: 0; flex: 1; display: flex; flex-direction: column; gap: 2px; }
    .tool-title { font-size: 13px; font-weight: 600; color: #fafafa; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .tool-meta { display: flex; align-items: center; gap: 4px; font-size: 11px; color: #a1a1aa; }
    .canvas-stage { flex: 1; background: #18181b; display: flex; align-items: center; justify-content: center; }
  </style>
</head>
<body>
  <div class="figma-shell" role="application">
    <header class="topbar" role="toolbar">
      <div class="title-group">
        <span id="drafts-zh">草稿</span>
        <span class="plan-badge" id="badge-free">Free</span>
      </div>
      <button type="button" class="btn-create" id="btn-create">Create<svg class="chevron" width="12" height="12" viewBox="0 0 12 12"><path d="M2 4l4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.5" /></svg></button>
    </header>
    <div class="workspace-body">
      <nav class="left-rail" role="tablist" aria-label="Sidebar tabs">
        <button type="button" role="tab" class="rail-tab" id="tab-file"><svg width="16" height="16" viewBox="0 0 16 16"><rect x="3" y="2" width="10" height="12" fill="none" stroke="currentColor" /></svg><span>File</span></button>
        <button type="button" role="tab" class="rail-tab" id="tab-agents"><svg width="16" height="16" viewBox="0 0 16 16"><circle cx="8" cy="8" r="5" fill="none" stroke="currentColor" /></svg><span>Agents</span></button>
        <button type="button" role="tab" class="rail-tab" id="tab-assets"><svg width="16" height="16" viewBox="0 0 16 16"><circle cx="8" cy="8" r="5" fill="none" stroke="currentColor" /></svg><span>Assets</span></button>
        <button type="button" role="tab" class="rail-tab" id="tab-tools" aria-selected="true"><svg width="16" height="16" viewBox="0 0 16 16"><rect x="2" y="4" width="12" height="9" fill="none" stroke="currentColor" /></svg><span>Tools</span></button>
        <button type="button" role="tab" class="rail-tab" id="tab-variables"><svg width="16" height="16" viewBox="0 0 16 16"><polygon points="8,2 14,5 14,11 8,14 2,11 2,5" fill="none" stroke="currentColor" /></svg><span>Variables</span></button>
      </nav>
      <aside class="tools-drawer">
        <div class="search-wrap" role="search">
          <svg width="14" height="14" viewBox="0 0 16 16"><circle cx="7" cy="7" r="5" fill="none" stroke="currentColor" /></svg>
          <input id="search-tools" type="search" placeholder="Search all tools" />
          <span id="chip-shortcut">⌘K</span>
        </div>
        <div class="filter-bar">
          <button type="button" class="filter-btn" id="filter-source" role="combobox"><svg width="12" height="12" viewBox="0 0 12 12"><circle cx="6" cy="6" r="4" fill="none" stroke="currentColor" /></svg><span>Source</span><svg class="chevron" width="10" height="10" viewBox="0 0 12 12"><path d="M2 4l4 4 4-4" fill="none" stroke="currentColor" /></svg></button>
          <button type="button" class="filter-btn" id="filter-category" role="combobox"><svg width="12" height="12" viewBox="0 0 12 12"><rect x="2" y="2" width="8" height="8" fill="none" stroke="currentColor" /></svg><span>Category</span><svg class="chevron" width="10" height="10" viewBox="0 0 12 12"><path d="M2 4l4 4 4-4" fill="none" stroke="currentColor" /></svg></button>
          <span id="chip-svg">SVG</span>
        </div>
        <div class="section-heading" id="heading-rec">推荐</div>
        <div class="tools-list" role="listbox">
          <div class="tool-row" role="option" id="row-chart"><div class="tool-thumb"><svg width="18" height="18"><rect width="18" height="18" fill="#c084fc"/></svg></div><div class="tool-body"><div class="tool-title">Chart builder</div><div class="tool-meta"><svg width="10" height="10"><circle cx="5" cy="5" r="4" fill="currentColor"/></svg><span class="by-figma">By Figma</span></div></div></div>
          <div class="tool-row" role="option" id="row-airbrush"><div class="tool-thumb"><svg width="18" height="18"><rect width="18" height="18" fill="#fb7185"/></svg></div><div class="tool-body"><div class="tool-title">Grainy airbrush</div><div class="tool-meta"><svg width="10" height="10"><circle cx="5" cy="5" r="4" fill="currentColor"/></svg><span class="by-figma">By Figma</span></div></div></div>
          <div class="tool-row" role="option" id="row-mockup"><div class="tool-thumb"><svg width="18" height="18"><rect width="18" height="18" fill="#38bdf8"/></svg></div><div class="tool-body"><div class="tool-title">Screen Mockup</div><div class="tool-meta"><svg width="10" height="10"><circle cx="5" cy="5" r="4" fill="currentColor"/></svg><span id="count-mockup">1.1k</span></div></div></div>
          <div class="tool-row" role="option" id="row-sticker"><div class="tool-thumb"><svg width="18" height="18"><rect width="18" height="18" fill="#f472b6"/></svg></div><div class="tool-body"><div class="tool-title">Sticker pack</div><div class="tool-meta"><svg width="10" height="10"><circle cx="5" cy="5" r="4" fill="currentColor"/></svg><span class="by-figma">By Figma</span></div></div></div>
          <div class="tool-row" role="option" id="row-bokeh"><div class="tool-thumb"><svg width="18" height="18"><rect width="18" height="18" fill="#94a3b8"/></svg></div><div class="tool-body"><div class="tool-title">Bokeh blur</div><div class="tool-meta"><svg width="10" height="10"><circle cx="5" cy="5" r="4" fill="currentColor"/></svg><span class="by-figma">By Figma</span></div></div></div>
          <div class="tool-row" role="option" id="row-ascii"><div class="tool-thumb"><svg width="18" height="18"><rect width="18" height="18" fill="#64748b"/></svg></div><div class="tool-body"><div class="tool-title">ASCII art generator</div><div class="tool-meta"><svg width="10" height="10"><circle cx="5" cy="5" r="4" fill="currentColor"/></svg><span class="by-figma">By Figma</span></div></div></div>
          <div class="tool-row" role="option" id="row-pixel"><div class="tool-thumb"><svg width="18" height="18"><rect width="18" height="18" fill="#a3e635"/></svg></div><div class="tool-body"><div class="tool-title">Pixel stretch</div><div class="tool-meta"><svg width="10" height="10"><circle cx="5" cy="5" r="4" fill="currentColor"/></svg><span class="by-figma">By Figma</span></div></div></div>
          <div class="tool-row" role="option" id="row-pattern"><div class="tool-thumb"><svg width="18" height="18"><rect width="18" height="18" fill="#2dd4bf"/></svg></div><div class="tool-body"><div class="tool-title">Pattern grid</div><div class="tool-meta"><svg width="10" height="10"><circle cx="5" cy="5" r="4" fill="currentColor"/></svg><span class="by-figma">By Figma</span></div></div></div>
          <div class="tool-row" role="option" id="row-zh-plugin"><div class="tool-thumb"><svg width="18" height="18"><rect width="18" height="18" fill="#475569"/></svg></div><div class="tool-body"><div class="tool-title">移动应用/手机样机</div><div class="tool-meta"><svg width="10" height="10"><circle cx="5" cy="5" r="4" fill="currentColor"/></svg><span>6.5k</span></div></div></div>
          <div class="tool-row" role="option" id="row-glyphs"><div class="tool-thumb"><svg width="18" height="18"><rect width="18" height="18" fill="#22c55e"/></svg></div><div class="tool-body"><div class="tool-title">Glyphs</div><div class="tool-meta"><svg width="10" height="10"><circle cx="5" cy="5" r="4" fill="currentColor"/></svg><span class="by-figma">By Figma</span></div></div></div>
        </div>
      </aside>
      <div class="canvas-stage">
        <canvas id="figma-canvas" width="760" height="600"></canvas>
      </div>
    </div>
  </div>
</body>
</html>`;
}

// ============================================================
// Tag-Preserving Deterministic Translation Helpers
// ============================================================

function extractWrappersAndVoids(maskedText) {
  const wrappers = [];
  const wrapperRe = /<x(\d+)>([\s\S]*?)<\/x\1>/g;
  let m;
  while ((m = wrapperRe.exec(maskedText)) !== null) {
    wrappers.push({ id: m[1], inner: m[2] });
  }
  const voids = [];
  const voidRe = /<v(\d+)\/>/g;
  while ((m = voidRe.exec(maskedText)) !== null) {
    voids.push(m[1]);
  }
  return { wrappers, voids };
}

function translateInlinePhraseZh(inner, agencyTerm) {
  const lower = inner.trim().toLowerCase();
  if (lower === 'distributed agency') return `分布式${agencyTerm}`;
  if (lower === 'planetary commons') return '行星公共域';
  if (lower === 'planetary technosphere') return '行星技术圈';
  if (lower === 'w3c trusted types specification') return 'W3C Trusted Types 安全规范';
  if (lower === 'concurrent hydration') return '并发水合（Concurrent Hydration）';
  if (lower === 'context-aware neural workflows') return '语境感知神经翻译工作流';
  if (lower === 'terminological precision') return '术语精确性';
  if (lower === 'the big cultural quiz of 2026') return '2026年度文化大测验';
  if (lower === 'the 12 best films of 2026') return '2026年十二佳电影';
  if (lower === 'how iran fought back') return '伊朗如何展开反击';
  return `${inner}（精译）`;
}

function translateInlinePhraseAr(inner) {
  const lower = inner.trim().toLowerCase();
  if (lower.includes('trusted types')) return 'مواصفات الأنواع الموثوقة W3C';
  if (lower.includes('distributed agency')) return 'الفاعلية الموزعة';
  return `ترجمة ${inner}`;
}

function translateMaskedParagraph(maskedText, { targetLang = 'zh-CN', systemPrompt = '' }) {
  const plain = maskedText
    .replace(/<x\d+>([\s\S]*?)<\/x\d+>/g, '$1')
    .replace(/<v\d+\/>/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  const { wrappers, voids } = extractWrappersAndVoids(maskedText);
  const isArabic = /^ar\b/i.test(targetLang) || /阿拉伯语|\[ar\]/i.test(systemPrompt);
  const hasPhilosophicalAgencyLock =
    /主体能动性/.test(systemPrompt) || /人文社科/.test(systemPrompt);
  const agencyTerm = hasPhilosophicalAgencyLock ? '主体能动性' : '代理机构';
  const customExpertMarker = /量子生物光子学派|【量子光子精译】|biophotonic-custom/i.test(systemPrompt)
    ? '【光子专家精译】'
    : '';

  if (isArabic) {
    // RTL Arabic deterministic output preserving all <xN>...</xN> and <vN/> tags
    let arBase = 'تستعيد الترجمة العصبية السياقية الدقة الدلالية والاتساق الاصطلاحي والأسلوب الأدبي الرفيع عبر اللغات المتعددة.';
    if (/文脈を深く理解する|日本語/.test(plain)) {
      arBase = 'يحقق محرك الترجمة بالذكاء الاصطناعي الفهم العميق للسياق واتساق المصطلحات المتخصصة بسلاسة طبيعية.';
    } else if (/esthétique de la traduction/i.test(plain)) {
      arBase = 'جماليات الترجمة العصبية في عصر الذكاء السياقي المتقدم';
    }
    const wParts = wrappers.map((w) => `<x${w.id}>${translateInlinePhraseAr(w.inner)}</x${w.id}>`);
    const vParts = voids.map((id) => `<v${id}/>`);
    return [...wParts, arBase, ...vParts].join(' ').trim();
  }

  // Known fixture paragraphs -> ultra-natural publication-grade Chinese with exact <xN> & <vN/> conservation!
  // 1. Simple article
  if (/Contextual Intelligence for Bilingual Web Reading/i.test(plain)) {
    return '面向双语网页阅读的语境智能架构';
  }
  if (/Traditional sentence-by-sentence machine translation loses document coherence/i.test(plain)) {
    return '传统的逐句孤立机器翻译往往会丧失篇章连贯性，因为脱离上下文的单句缺乏全局领域锚定与统一术语约束。';
  }
  if (/By extracting a semantic digest before translating paragraphs/i.test(plain)) {
    const x1 = wrappers[0] ? `<x${wrappers[0].id}>${translateInlinePhraseZh(wrappers[0].inner, agencyTerm)}</x${wrappers[0].id}>` : '语境感知神经翻译工作流';
    const x2 = wrappers[1] ? `<x${wrappers[1].id}>${translateInlinePhraseZh(wrappers[1].inner, agencyTerm)}</x${wrappers[1].id}>` : '术语精确性';
    return `通过在段落翻译前预先提取全文语义摘要，${x1}能够在整篇网页中完整保留作者笔调与${x2}。`;
  }
  if (/Readers can seamlessly compare original prose with publication-grade translations/i.test(plain)) {
    return '读者可以无缝对照原文与出版级译文进行沉浸式阅读，或通过单一快捷键瞬间还原纯净的原始网页结构。';
  }

  // 2. NOEMA Magazine Humanities Essay
  if (/The Planetary Ontology of Distributed Agency/i.test(plain)) {
    return `分布式${agencyTerm}的行星本体论`;
  }
  if (/human subjectivity and machine intelligence co-evolve within a planetary technosphere/i.test(plain)) {
    return '在人类世时代，人类主体性与机器智能正在超越古典社会契约论的行星技术圈中协同演化。';
  }
  if (/contemporary philosophers speak of/i.test(plain) && /commercial advertising agency/i.test(plain)) {
    const x1 = wrappers[0]
      ? `<x${wrappers[0].id}>分布式${agencyTerm}</x${wrappers[0].id}>`
      : `分布式${agencyTerm}`;
    const x2 = wrappers[1]
      ? `<x${wrappers[1].id}>行星公共域</x${wrappers[1].id}>`
      : '行星公共域';
    return `当代哲学家探讨行星技术圈中的${x1}时，绝非在指涉某种商业广告代理机构，而是指生命与技术共同体塑造${x2}的本体论力量。`;
  }
  if (/True philosophical governance begins where human subjectivity/i.test(plain)) {
    return `“真正的哲学治理始于人类主体性深刻认识到自身与非人涌现及集体${agencyTerm}的共生纠缠。”`;
  }
  if (/Modernity inherited an epistemological split/i.test(plain)) {
    return `现代性继承了一种认识论割裂：将自然视作被动客体，却把道德${agencyTerm}唯独保留给孤立的个体公民。`;
  }
  if (/planetary feedback loops across climate, biosphere, and algorithmic infrastructure/i.test(plain)) {
    return '然而横跨气候、生物圈与算法基础设施的行星反馈回路表明，技术造物正在积极中介着政治认识论。';
  }
  if (/Understanding this ontological shift requires intellectual humility/i.test(plain)) {
    return '理解这一本体论转向需要全球治理机构秉持思想谦逊，而非技术官僚式的傲慢。';
  }
  if (/Philosophical hermeneutics allows thinkers to reinterpret/i.test(plain)) {
    return '哲学诠释学使思想者得以重新阐释集体制度如何守护共享的生态与信息阈值。';
  }
  if (/Across centuries of intellectual history, transformations in media infrastructure/i.test(plain)) {
    return '纵观数百年思想史，媒介基础设施的历次变革一再重塑了公民意识与公共思辨空间。';
  }
  if (/Even in later chapters of planetary governance/i.test(plain)) {
    const x1 = wrappers[0]
      ? `<x${wrappers[0].id}>分布式${agencyTerm}</x${wrappers[0].id}>`
      : `分布式${agencyTerm}`;
    const x2 = wrappers[1]
      ? `<x${wrappers[1].id}>行星技术圈</x${wrappers[1].id}>`
      : '行星技术圈';
    return `即便在行星治理的后续篇章中，${x2}内部的${x1}依然呼唤跨越代际的连贯哲学守护。`;
  }
  if (/Ultimately, reclaiming agency in an interconnected civilization/i.test(plain)) {
    return `归根结底，在互联文明中重塑${agencyTerm}，意味着让技术涌现与行星公共域的繁荣共生对齐。`;
  }

  // 3. Tech Docs under Strict CSP Trusted Types
  if (/Concurrent UI Architecture with/i.test(plain)) {
    const v1 = voids[0] ? ` <v${voids[0]}/> ` : ' useOptimistic() ';
    return `基于${v1}与严格 Trusted Types 策略的并发 UI 架构`;
  }
  if (/Modern browser extensions must comply with the/i.test(plain)) {
    const x1 = wrappers[0]
      ? `<x${wrappers[0].id}>W3C Trusted Types 安全规范</x${wrappers[0].id}>`
      : 'W3C Trusted Types 安全规范';
    const v1 = voids[0] ? `<v${voids[0]}/>` : 'useOptimistic()';
    const v2 = voids[1] ? `<v${voids[1]}/>` : 'E = mc²';
    return `现代浏览器扩展在通过 ${v1} 编排乐观状态跃迁并守护如 ${v2} 等数学不变量时，必须严格符合 ${x1}，彻底杜绝原生 HTML 字符串注入。`;
  }
  if (/in production TypeScript runtimes, every reconstructed translation block/i.test(plain)) {
    const v1 = voids[0] ? `<v${voids[0]}/>` : 'require-trusted-types-for';
    const x1 = wrappers[0]
      ? `<x${wrappers[0].id}>并发水合（Concurrent Hydration）</x${wrappers[0].id}>`
      : '并发水合';
    return `在生产级 TypeScript 运行时强制启用 ${v1} 策略时，每一个重建的双语译文块均能无损保留 ${x1} 与交互锚点，实现零 DOM 注入违规。`;
  }
  if (/Clone-and-graft DOM serialization isolates/i.test(plain)) {
    const v1 = voids[0] ? `<v${voids[0]}/>` : 'ShadowRoot';
    return `无损克隆嫁接 DOM 序列化引擎可将 ${v1} 组件样式与宿主网页样式表彻底隔离。`;
  }
  if (/Prefix prompt caching aligns system instructions across concurrent translation batches/i.test(plain)) {
    return '静态前缀提示词缓存在高并发翻译批次间严格对齐系统指令，实现确定性的超低延迟响应。';
  }

  // 4. French & Japanese Multilingual Article
  if (/esthétique de la traduction neuronale/i.test(plain)) {
    return '语境智能时代的神经网络翻译美学';
  }
  if (/Au-delà des dictionnaires statiques, la compréhension sémantique globale/i.test(plain)) {
    return '超越静态词典的局限，全局语义理解能够精准还原法语随笔的文学微妙意蕴、句法优雅度与术语一致性。';
  }
  if (/文脈を深く理解するAI翻訳エンジンは/.test(plain)) {
    return '深度理解上下文脉络的 AI 精翻引擎，能够同时兼顾专业术语的前后统一与自然流畅的母语韵味。';
  }

  // 5. Custom AI Expert Article
  if (/Biophotonic Lattice Quantum Interconnects/i.test(plain)) {
    return `${customExpertMarker}生物光子晶格量子互连协议`;
  }
  if (/Coherent biophotonic waveguides stabilize entangled photon pairs/i.test(plain)) {
    return `${customExpertMarker}相干生物光子波导可在晶体谐振腔内稳定纠缠光子对，将退相干损耗降至最低。`;
  }
  if (/Custom domain routing ensures specialized laboratory terminology/i.test(plain)) {
    return `${customExpertMarker}自定义领域路由规则确保专业实验室术语严格遵循用户定制的专家人设规范。`;
  }

  // 6. FT Teaser Headlines, Editorial Long Paragraphs & Coral Shadow DOM Comments
  if (/The big cultural quiz of 2026/i.test(plain)) {
    return '2026年度文化大测验';
  }
  if (/The 12 best films of 2026/i.test(plain)) {
    return '2026年十二佳电影';
  }
  if (/How Iran fought back/i.test(plain)) {
    return '伊朗如何展开反击';
  }
  if (/^Visual investigation$/i.test(plain)) {
    return '视觉深度调查';
  }
  if (/Year in a word:\s*P\(doom\)/i.test(plain)) {
    const v1 = voids[0] ? `<v${voids[0]}/>` : '';
    return `${v1}年度一词：P(doom)`;
  }
  if (/Gratitude doesn[’']t have to be a platitude/i.test(plain)) {
    const v1 = voids[0] ? `<v${voids[0]}/>` : '';
    return `${v1}感恩不必沦为陈词滥调`;
  }
  if (/Higher term premiums are already reshaping European sovereign bond auctions/i.test(plain)) {
    return '更高的期限溢价本季度已经在重塑欧洲主权债券拍卖格局。';
  }
  if (/Brilliant macroeconomic breakdown/i.test(plain)) {
    return '非常精彩的宏观经济剖析！';
  }
  if (/Financial markets and sovereign debt architectures increasingly depend/i.test(plain)) {
    return '金融市场与主权债务架构日益依赖跨境清算机构间的分布式主体能动性、央行流动性托底机制以及透明的监管披露制度。';
  }
  if (/Institutional asset managers evaluating multi-decade capital allocation/i.test(plain)) {
    return '评估数十年资本配置周期的机构资产管理人必须区分周期性利率波动与能源供应链及半导体产能的结构性转型。';
  }
  if (/When bond market participants reassess fiscal sustainability/i.test(plain)) {
    return '当债券市场参与者在高实际收益率下重新评估财政可持续性时，期限溢价重定价会迅速传导至企业信用利差。';
  }
  if (/Coherent macroeconomic stewardship therefore requires independent statistical agencies/i.test(plain)) {
    return '连贯的宏观经济治理需要独立的统计机构、可信的中期财政锚点以及具备韧性的市场微观结构规则。';
  }

  // 7. Figma Web App UI Micro-Labels, Catalog Rows & Search Placeholder
  const figmaLabelMap = {
    free: '免费',
    create: '创建',
    file: '文件',
    agents: '智能体',
    assets: '资源',
    tools: '工具',
    variables: '变量',
    source: '来源',
    category: '分类',
    'search all tools': '搜索全部工具',
    'by figma': 'Figma 出品',
    'chart builder': '图表生成器',
    'grainy airbrush': '颗粒喷枪',
    'screen mockup': '屏幕样机',
    'sticker pack': '贴纸包',
    'curved text: arc, circle & wave': '弧形文字：圆弧、圆形与波浪',
    'bokeh blur': '散景模糊',
    'ascii art generator': 'ASCII 字符画生成器',
    'coolicons | 2,000+ free icons': 'coolicons | 2,000+ 免费图标',
    'pixel stretch': '像素拉伸',
    'pattern grid': '图案网格',
    glyphs: '字形',
  };
  const plainKey = plain.toLowerCase();
  if (figmaLabelMap[plainKey]) {
    if (voids.length > 0) {
      return `${figmaLabelMap[plainKey]}${voids.map((id) => `<v${id}/>`).join('')}`;
    }
    return figmaLabelMap[plainKey];
  }

  // Generic fallback preserving 100% of <xN>...</xN> and <vN/> tokens
  let out = maskedText;
  for (const w of wrappers) {
    out = out.replace(
      new RegExp(`<x${w.id}>[\\s\\S]*?<\\/x${w.id}>`),
      `<x${w.id}>${translateInlinePhraseZh(w.inner, agencyTerm)}</x${w.id}>`,
    );
  }
  return `${customExpertMarker}【AI 精翻】${out}`;
}

function buildPreflightJsonForPrompt(userPrompt) {
  if (/noema-essay|Planetary Ontology|distributed agency/i.test(userPrompt)) {
    return {
      expertId: 'humanities-essay',
      domainBadge: '人文社科',
      confidence: 0.96,
      globalSummary:
        '本文系思想哲学评论随笔，深入剖析人类世背景下“分布式主体能动性（distributed agency）”在行星技术圈与行星公共域中的本体论重构及治理意义。',
      styleRegister: '深邃典雅的知识分子哲学随笔语域',
      detectedSourceLang: 'en',
      glossary: [
        { source: 'agency', target: '主体能动性', keepOriginal: false },
        { source: 'distributed agency', target: '分布式主体能动性', keepOriginal: false },
        { source: 'technosphere', target: '技术圈', keepOriginal: false },
        { source: 'planetary commons', target: '行星公共域', keepOriginal: false },
      ],
    };
  }

  if (/tech-docs|useOptimistic|Trusted Types/i.test(userPrompt)) {
    return {
      expertId: 'tech-code',
      domainBadge: '编程技术',
      confidence: 0.97,
      globalSummary:
        '探讨现代浏览器扩展在严格 W3C Trusted Types CSP 安全策略下结合 React useOptimistic() 与无损 DOM 克隆嫁接的工程架构实践。',
      styleRegister: '严谨干练的系统架构与前端安全技术文档',
      detectedSourceLang: 'en',
      glossary: [
        { source: 'Trusted Types', target: 'Trusted Types', keepOriginal: true },
        { source: 'useOptimistic()', target: 'useOptimistic()', keepOriginal: true },
        { source: 'concurrent hydration', target: '并发水合（Concurrent Hydration）', keepOriginal: false },
      ],
    };
  }

  if (/article-fr-ja|esthétique de la traduction/i.test(userPrompt)) {
    return {
      expertId: 'humanities-essay',
      domainBadge: '人文社科',
      confidence: 0.92,
      globalSummary: '论述语境感知神经网络翻译在法语与日语多语种文本中的文学美感与术语一致性。',
      styleRegister: '优雅精准的多语种人文评论语体',
      detectedSourceLang: 'fr',
      glossary: [
        { source: 'compréhension sémantique', target: '语义理解', keepOriginal: false },
      ],
    };
  }

  return {
    expertId: 'general',
    domainBadge: '通用',
    confidence: 0.89,
    globalSummary: '阐述全文语境语义摘要如何提升双语网页沉浸式阅读的篇章连贯性与术语准确度。',
    styleRegister: '自然流畅的出版级现代书面语',
    detectedSourceLang: 'en',
    glossary: [
      { source: 'semantic digest', target: '语义摘要', keepOriginal: false },
      { source: 'terminological precision', target: '术语精确性', keepOriginal: false },
    ],
  };
}

function parseSlotMapFromUserPrompt(userPrompt) {
  const tagMatch = /<translate_json>\s*([\s\S]*?)\s*<\/translate_json>/i.exec(userPrompt);
  const rawJson = tagMatch ? tagMatch[1] : userPrompt;
  const firstBrace = rawJson.indexOf('{');
  const lastBrace = rawJson.lastIndexOf('}');
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    try {
      const parsed = JSON.parse(rawJson.slice(firstBrace, lastBrace + 1));
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed;
      }
    } catch {
      // fall through
    }
  }
  return null;
}

// ============================================================
// Deterministic Authoritative Dictionary (Youdao/Collins + FreeDict) & AI Context Fixtures
// ============================================================

const MOCK_LEXICON = {
  agency: {
    lemma: 'agency',
    ukphone: 'ˈeɪdʒənsi',
    usphone: 'ˈeɪdʒənsi',
    star: 4,
    exam_type: ['CET4', 'CET6', '考研', 'IELTS', 'TOEFL'],
    trs: [
      'n. 主体能动性，自主行动能力；代理，中介；（政府的）专门机构',
    ],
    wfs: [{ name: '复数', value: 'agencies' }],
    collinsPos: 'N-UNCOUNT',
    collinsPosTips: '不可数名词',
    collinsTran:
      'If someone or something has <b>agency</b>, they have the capacity to act independently, exert power, and shape outcomes. 主体能动性；自主作用力',
    collinsExamples: [
      {
        eng: 'Distributed <b>agency</b> across living and technical systems reshapes planetary governance.',
        chn: '跨越生命与技术系统的分布式主体能动性正在重塑行星治理。',
      },
      {
        eng: 'Moral <b>agency</b> requires both autonomy and collective responsibility.',
        chn: '道德能动性既需要自主性，也离不开集体责任。',
      },
    ],
    blngExample: {
      eng: 'Human <b>agency</b> remains central in algorithmic institutions.',
      chn: '在算法制度中，人类的主体能动性依然处于核心地位。',
      source: '<i>Noema Review</i>',
    },
    etym: '源自拉丁语 agere（行动、驱动、施为），在哲学与社会理论中指行动主体自主干预世界的能力。',
    synonyms: ['autonomy', 'capacity', 'organization'],
    contextualPos: 'n.',
    contextualGloss: '主体能动性',
    contextualMeaning:
      '在本文人文社科语境中指「主体能动性 / 自主行动权」，即跨越人类与技术系统的行动主体能力，而非普通商业语境中的「代理机构」。',
  },
  distributed: {
    lemma: 'distributed',
    ukphone: 'dɪˈstrɪbjuːtɪd',
    usphone: 'dɪˈstrɪbjuːtɪd',
    star: 3,
    exam_type: ['CET6', '考研', 'IELTS', 'TOEFL'],
    trs: [
      'adj. 分布式的；分散协同的',
      'v. 分配，分发（distribute 的过去式和过去分词）',
    ],
    wfs: [
      { name: '原型', value: 'distribute' },
      { name: '名词', value: 'distribution' },
    ],
    collinsPos: 'ADJ',
    collinsPosTips: '形容词',
    collinsTran:
      'A <b>distributed</b> system or capacity is spread across multiple autonomous actors rather than centralized. 分布式的；分散协同的',
    collinsExamples: [
      {
        eng: '<b>Distributed</b> intelligence emerges from networked ecological and technical actors.',
        chn: '分布式智能涌现自网络化的生态与技术行动者。',
      },
    ],
    blngExample: {
      eng: '<b>Distributed</b> governance coordinates planetary-scale commons.',
      chn: '分布式治理协调行星尺度的公共域。',
      source: '<i>Noema Magazine</i>',
    },
    etym: '源自拉丁语 distribuere（dis- 分开 + tribuere 分配）。',
    synonyms: ['decentralized', 'dispersed', 'networked'],
    contextualPos: 'adj.',
    contextualGloss: '分布式的',
    contextualMeaning:
      '在本文中指「分布式协同的」，即能动性分散共生于人类、生物圈与算法共同体之中，而非集中于单一主体。',
  },
  planetary: {
    lemma: 'planetary',
    ukphone: 'ˈplænɪtəri',
    usphone: 'ˈplænəteri',
    star: 3,
    exam_type: ['CET6', 'IELTS', 'TOEFL', 'GRE'],
    trs: ['adj. 行星尺度的；地球全局生态的；行星的'],
    wfs: [{ name: '名词', value: 'planet' }],
    collinsPos: 'ADJ',
    collinsPosTips: '形容词',
    collinsTran:
      '<b>Planetary</b> means relating to the entire planet Earth as an interconnected biosphere and technosphere. 行星尺度的；全球生态整体的',
    collinsExamples: [
      {
        eng: 'Climate stewardship operates at a truly <b>planetary</b> scale.',
        chn: '气候守护运行在真正的行星全局尺度之上。',
      },
    ],
    blngExample: {
      eng: 'The <b>planetary</b> technosphere entangles human institutions with earth systems.',
      chn: '行星技术圈将人类制度与地球系统深度交织在一起。',
      source: '<i>Berggruen Review</i>',
    },
    etym: '源自希腊语 planētēs（漫游者、行星），当代哲学用于指代超越国界的地球整体系统尺度。',
    synonyms: ['global', 'earth-scale', 'worldwide'],
    contextualPos: 'adj.',
    contextualGloss: '行星的',
    contextualMeaning:
      '在本文哲学语境中指「行星全局尺度的」，强调横跨地球生物圈、气候与技术圈的整体共生层级。',
  },
  epistemological: {
    lemma: 'epistemological',
    ukphone: 'ɪˌpɪstəməˈlɒdʒɪkl',
    usphone: 'ɪˌpɪstəməˈlɑːdʒɪkl',
    star: 2,
    exam_type: ['IELTS', 'TOEFL', 'GRE'],
    trs: ['adj. 认识论的；知识哲学的'],
    wfs: [
      { name: '名词', value: 'epistemology' },
      { name: '副词', value: 'epistemologically' },
    ],
    collinsPos: 'ADJ',
    collinsPosTips: '形容词',
    collinsTran:
      '<b>Epistemological</b> relates to the philosophical theory of knowledge, its methods, validity, and scope. 认识论的；知识论的',
    collinsExamples: [
      {
        eng: 'Modernity inherited a deep <b>epistemological</b> split between human subjects and nature.',
        chn: '现代性继承了人类主体与自然之间深刻的认识论割裂。',
      },
    ],
    blngExample: {
      eng: 'Algorithmic sensing triggers an <b>epistemological</b> transformation in science.',
      chn: '算法感知正在引发科学领域的认识论变革。',
      source: '<i>Philosophy Today</i>',
    },
    etym: '源自希腊语 epistēmē（知识、科学）+ logos（理论、学说）。',
    synonyms: ['cognitive', 'philosophical'],
    contextualPos: 'adj.',
    contextualGloss: '认识论的',
    contextualMeaning:
      '在本文哲学语境中指「认识论层面的」，剖析现代性将自然视作被动客体、唯独赋予人类主体地位的知识前提。',
  },
  governance: {
    lemma: 'governance',
    ukphone: 'ˈɡʌvənəns',
    usphone: 'ˈɡʌvərnəns',
    star: 3,
    exam_type: ['CET6', '考研', 'IELTS', 'TOEFL'],
    trs: ['n. 治理；管治；统筹治理机制'],
    wfs: [{ name: '动词', value: 'govern' }],
    collinsPos: 'N-UNCOUNT',
    collinsPosTips: '不可数名词',
    collinsTran:
      '<b>Governance</b> is the process, institutions, and norms by which a society or system is steered and stewarded. 治理；统筹治理机制',
    collinsExamples: [
      {
        eng: 'Global technological <b>governance</b> demands humility and philosophical foresight.',
        chn: '全球技术治理需要谦逊态度与哲学远见。',
      },
    ],
    blngExample: {
      eng: 'Planetary <b>governance</b> must account for non-human ecological feedback.',
      chn: '行星治理必须纳入非人生态反馈回路。',
      source: '<i>Noema Essay</i>',
    },
    etym: '源自古法语 gouvernance，追溯至希腊语 kybernan（掌舵、领航）。',
    synonyms: ['stewardship', 'administration', 'regulation'],
    contextualPos: 'n.',
    contextualGloss: '治理',
    contextualMeaning:
      '在本文中指「跨人类与非人技术生态的协同哲学治理」，超越传统单一国家的行政监管范畴。',
  },
  architecture: {
    lemma: 'architecture',
    ukphone: 'ˈɑːkɪtektʃə(r)',
    usphone: 'ˈɑːrkɪtektʃər',
    star: 4,
    exam_type: ['CET4', 'CET6', '考研', 'IELTS', 'TOEFL'],
    trs: ['n. （计算机或工程系统的）架构，体系结构；建筑设计；建筑学'],
    wfs: [
      { name: '复数', value: 'architectures' },
      { name: '形容词', value: 'architectural' },
    ],
    collinsPos: 'N-VAR',
    collinsPosTips: '可变名词',
    collinsTran:
      'In computing and software engineering, the <b>architecture</b> of a system is its fundamental structural design and security boundaries. （软件或系统的）架构，体系结构',
    collinsExamples: [
      {
        eng: 'Concurrent UI <b>architecture</b> isolates DOM rendering under strict Trusted Types CSP.',
        chn: '并发 UI 架构在严格的 Trusted Types 安全策略下隔离 DOM 渲染边界。',
      },
    ],
    blngExample: {
      eng: 'Clean extension <b>architecture</b> separates background providers from content scripts.',
      chn: '清晰的扩展架构将后台服务适配器与网页内容脚本彻底解耦。',
      source: '<i>Web Runtime Spec</i>',
    },
    etym: '源自希腊语 arkhitektōn（arkhi- 首席 + tektōn 建造者）。',
    synonyms: ['structure', 'framework', 'design'],
    contextualPos: 'n.',
    contextualGloss: '系统架构',
    contextualMeaning:
      '在本文前端安全工程语境中指「并发 UI 运行时系统架构」，兼顾乐观状态跃迁与严格 W3C Trusted Types 安全隔离。',
  },
  optimistic: {
    lemma: 'optimistic',
    ukphone: 'ˌɒptɪˈmɪstɪk',
    usphone: 'ˌɑːptɪˈmɪstɪk',
    star: 3,
    exam_type: ['CET4', 'CET6', '考研', 'IELTS'],
    trs: ['adj. （前端与并发编程）乐观更新的，乐观预测的；乐观的，抱有希望的'],
    wfs: [
      { name: '名词', value: 'optimism' },
      { name: '副词', value: 'optimistically' },
    ],
    collinsPos: 'ADJ-GRADED',
    collinsPosTips: '能级形容词',
    collinsTran:
      'In UI engineering, <b>optimistic</b> state transitions render expected updates immediately before async confirmation; generally, hopeful about the future. （并发 UI）乐观状态更新的；乐观的',
    collinsExamples: [
      {
        eng: '<b>Optimistic</b> state transitions keep concurrent interfaces responsive under latency.',
        chn: '乐观状态跃迁让并发界面在网络延迟下依然保持丝滑响应。',
      },
    ],
    blngExample: {
      eng: 'React orchestrates <b>optimistic</b> UI updates without raw HTML injection.',
      chn: 'React 在不引入原生 HTML 注入的前提下编排乐观 UI 更新。',
      source: '<i>Engineering Docs</i>',
    },
    etym: '源自拉丁语 optimus（最好的）。',
    synonyms: ['non-blocking', 'speculative', 'hopeful'],
    contextualPos: 'adj.',
    contextualGloss: '乐观更新的',
    contextualMeaning:
      '在本文 React 并发工程语境中指「乐观状态更新的（Optimistic UI）」，即在异步请求确认前先行即时投射预期界面状态。',
  },
};

const LEXICON_ALIASES = {
  agencies: 'agency',
  architectures: 'architecture',
  planets: 'planetary',
  governed: 'governance',
};

function resolveMockLexiconSpec(rawWord) {
  const cleaned = String(rawWord || '')
    .trim()
    .toLowerCase();
  const key = LEXICON_ALIASES[cleaned] || cleaned;
  if (MOCK_LEXICON[key]) {
    return MOCK_LEXICON[key];
  }
  const safeWord = cleaned || 'term';
  return {
    lemma: safeWord,
    ukphone: 'ˈkɒntekst',
    usphone: 'ˈkɑːntekst',
    star: 3,
    exam_type: ['CET6', 'IELTS'],
    trs: [`n. ${safeWord}（核心学术与工程词汇释义）；语境概念`],
    wfs: [{ name: '复数', value: `${safeWord}s` }],
    collinsPos: 'N-VAR',
    collinsPosTips: '核心词汇',
    collinsTran: `In academic and technical discourse, <b>${safeWord}</b> denotes a key structural or conceptual element within context. ${safeWord}（特定语境核心概念）`,
    collinsExamples: [
      {
        eng: `Understanding <b>${safeWord}</b> requires global document context and precision.`,
        chn: `理解 ${safeWord} 需要结合全局篇章语境与术语精确性。`,
      },
    ],
    blngExample: {
      eng: `Contextual analysis clarifies how <b>${safeWord}</b> functions in this passage.`,
      chn: `语境分析阐明了 ${safeWord} 在本段中的确切含义。`,
      source: '<i>ContextFlow Corpus</i>',
    },
    etym: `学术与现代书面语高频词条（${safeWord}）。`,
    synonyms: ['concept', 'element'],
    contextualPos: 'n.',
    contextualGloss: '核心概念',
    contextualMeaning: `在本文当前原句语境中指「${safeWord}（契合全文主题的精准语境义项）」。`,
  };
}

function buildMockYoudaoJson(rawWord) {
  const spec = resolveMockLexiconSpec(rawWord);
  return {
    ec: {
      exam_type: spec.exam_type,
      word: [
        {
          ukphone: spec.ukphone,
          usphone: spec.usphone,
          ukspeech: `${spec.lemma}&type=1`,
          usspeech: `${spec.lemma}&type=2`,
          'return-phrase': { l: { i: spec.lemma } },
          trs: spec.trs.map((line) => ({
            tr: [{ l: { i: [line] } }],
          })),
          wfs: spec.wfs.map((wf) => ({ wf })),
        },
      ],
    },
    collins: {
      collins_entries: [
        {
          star: String(spec.star),
          headword: spec.lemma,
          entries: {
            entry: [
              {
                tran_entry: [
                  {
                    pos_entry: {
                      pos: spec.collinsPos,
                      pos_tips: spec.collinsPosTips,
                    },
                    tran: spec.collinsTran,
                    exam_sents: {
                      sent: spec.collinsExamples.map((ex) => ({
                        eng_sent: ex.eng,
                        chn_sent: ex.chn,
                      })),
                    },
                  },
                ],
              },
            ],
          },
        },
      ],
    },
    blng_sents_part: {
      'sentence-pair': [
        {
          'sentence-eng': spec.blngExample.eng,
          'sentence-translation': spec.blngExample.chn,
          source: spec.blngExample.source,
        },
      ],
    },
    etym: {
      etyms: {
        zh: [{ value: spec.etym }],
      },
    },
    syno: {
      synos: [
        {
          syno: {
            pos: spec.contextualPos,
            ws: spec.synonyms.map((w) => ({ w })),
          },
        },
      ],
    },
  };
}

function buildMockFreeDictJson(rawWord, origin) {
  const spec = resolveMockLexiconSpec(rawWord);
  const cleanEn = spec.collinsTran.replace(/<\/?[^>]+>/g, '');
  return [
    {
      word: spec.lemma,
      phonetic: `/${spec.usphone}/`,
      phonetics: [
        {
          text: `/${spec.ukphone}/`,
          audio: `${origin}/dict/audio?audio=${encodeURIComponent(spec.lemma)}&type=1&variant=uk`,
        },
        {
          text: `/${spec.usphone}/`,
          audio: `${origin}/dict/audio?audio=${encodeURIComponent(spec.lemma)}&type=2&variant=us`,
        },
      ],
      meanings: [
        {
          partOfSpeech: spec.contextualPos === 'adj.' ? 'adjective' : 'noun',
          definitions: [
            {
              definition: cleanEn,
              example: spec.collinsExamples[0]?.eng.replace(/<\/?[^>]+>/g, '') || '',
            },
          ],
          synonyms: spec.synonyms,
        },
      ],
    },
  ];
}

function buildWordContextJsonForPrompt(userPrompt) {
  const wordMatch = /待解析单词：\s*([^\r\n]+)/.exec(userPrompt);
  const queriedWord = (wordMatch ? wordMatch[1] : 'agency').trim();
  const spec = resolveMockLexiconSpec(queriedWord);
  return {
    lemma: spec.lemma,
    contextualPos: spec.contextualPos,
    contextualGloss: spec.contextualGloss,
    contextualMeaning: spec.contextualMeaning,
    ukPhonetic: spec.ukphone,
    usPhonetic: spec.usphone,
    meanings: [
      {
        pos: spec.contextualPos,
        defZh: spec.trs[0]?.replace(/^[a-z.]+\s+/i, '') || spec.contextualMeaning,
        defEn: spec.collinsTran.replace(/<\/?[^>]+>/g, ''),
      },
    ],
    examples: spec.collinsExamples.map((ex) => ({
      sourceText: ex.eng.replace(/<\/?[^>]+>/g, ''),
      targetText: ex.chn,
      origin: 'AI 语境例句',
    })),
    etymology: spec.etym,
  };
}

// ============================================================
// Start / Control Mock Server
// ============================================================

export async function startMockServer() {
  const seenSystemPrefixes = new Set();

  const stats = {
    totalLlmRequests: 0,
    healthCheckRequests: 0,
    prewarmRequests: 0,
    preflightRequests: 0,
    batchTranslateRequests: 0,
    selectionTranslateRequests: 0,
    dictContextRequests: 0,
    dictLookupRequests: 0,
    dictAudioRequests: 0,
    llmAuthErrors: 0,
    prefixCacheHits: 0,
    pageHits: {},
    requestsLog: [],
  };

  function resetStats() {
    stats.totalLlmRequests = 0;
    stats.healthCheckRequests = 0;
    stats.prewarmRequests = 0;
    stats.preflightRequests = 0;
    stats.batchTranslateRequests = 0;
    stats.selectionTranslateRequests = 0;
    stats.dictContextRequests = 0;
    stats.dictLookupRequests = 0;
    stats.dictAudioRequests = 0;
    stats.llmAuthErrors = 0;
    stats.prefixCacheHits = 0;
    stats.pageHits = {};
    stats.requestsLog = [];
    seenSystemPrefixes.clear();
  }

  const server = http.createServer((req, res) => {
    const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
    const pathname = reqUrl.pathname;

    // CORS headers for extension service worker & pages
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');

    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    if (pathname === '/__stats') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(stats));
      return;
    }

    if (pathname === '/media/hold-idle.svg') {
      const delayMs = Math.min(5000, Math.max(100, Number(reqUrl.searchParams.get('ms') || 1800)));
      setTimeout(() => {
        res.writeHead(200, {
          'Content-Type': 'image/svg+xml; charset=utf-8',
          'Cache-Control': 'no-store',
        });
        res.end('<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"></svg>');
      }, delayMs);
      return;
    }

    if (pathname === '/favicon.ico') {
      res.writeHead(204, { 'Cache-Control': 'public, max-age=86400' });
      res.end();
      return;
    }

    if (pathname === '/media/ambient.wav') {
      res.writeHead(200, {
        'Content-Type': 'audio/wav',
        'Content-Length': String(SILENT_WAV.length),
        'Cache-Control': 'public, max-age=3600',
      });
      res.end(SILENT_WAV);
      return;
    }

    // Webpage HTML routes
    if (req.method === 'GET') {
      stats.pageHits[pathname] = (stats.pageHits[pathname] || 0) + 1;

      if (pathname === '/' || pathname === '/simple-article' || pathname.startsWith('/simple-article')) {
        const variant = reqUrl.searchParams.get('v') || '';
        const holdIdleMs = Number(reqUrl.searchParams.get('holdIdle') || 0);
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(renderSimpleArticleHtml(variant, holdIdleMs));
        return;
      }

      if (pathname === '/noema-essay') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(renderNoemaEssayHtml());
        return;
      }

      if (pathname === '/tech-docs') {
        // Real C++ Blink Trusted Types enforcement via HTTP CSP response header!
        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Content-Security-Policy':
            "require-trusted-types-for 'script'; trusted-types 'none'; default-src 'self' 'unsafe-inline' data:;",
        });
        res.end(renderTechDocsHtml());
        return;
      }

      if (pathname === '/article-fr-ja') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(renderMultilingualFrJaHtml());
        return;
      }

      if (pathname === '/custom-expert-doc') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(renderCustomExpertHtml());
        return;
      }

      if (pathname === '/slow-stream-article') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(renderSlowStreamArticleHtml());
        return;
      }

      if (pathname === '/ft-coral-page') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(renderFtCoralPageHtml());
        return;
      }

      if (pathname === '/ft-comments-drawer') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(renderFtCommentsDrawerPageHtml());
        return;
      }

      if (pathname === '/figma-tools-panel') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(renderFigmaToolsPanelHtml());
        return;
      }

      // Authoritative Dictionary Mock Endpoints (/dict/youdao, /dict/dictapi/:word, /dict/audio)
      if (pathname === '/dict/youdao') {
        stats.dictLookupRequests += 1;
        const q = reqUrl.searchParams.get('q') || '';
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(buildMockYoudaoJson(q)));
        return;
      }

      if (pathname.startsWith('/dict/dictapi/')) {
        stats.dictLookupRequests += 1;
        const rawWord = decodeURIComponent(pathname.slice('/dict/dictapi/'.length));
        const hostOrigin = `http://127.0.0.1:${server.address()?.port || 80}`;
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(buildMockFreeDictJson(rawWord, hostOrigin)));
        return;
      }

      if (pathname === '/dict/audio') {
        stats.dictAudioRequests += 1;
        res.writeHead(200, {
          'Content-Type': 'audio/mpeg',
          'Content-Length': String(SILENT_MP3.length),
          'Cache-Control': 'public, max-age=3600',
        });
        res.end(SILENT_MP3);
        return;
      }

      if (/\/models(?:\/[^/]+)?$/.test(pathname)) {
        stats.prewarmRequests += 1;
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(
          JSON.stringify({
            object: 'list',
            data: [{ id: 'gpt-6-luna' }, { id: 'gpt-6.3-astra' }, { id: 'deepseek-flash' }],
          }),
        );
        return;
      }
    }

    // OpenAI-compatible BYOK Chat Completions Endpoint (`/v1/chat/completions` or `/chat/completions`)
    if (req.method === 'POST' && pathname.endsWith('/chat/completions')) {
      const chunks = [];
      req.on('data', (chunk) => chunks.push(chunk));
      req.on('end', () => {
        stats.totalLlmRequests += 1;
        const authHeader = String(req.headers.authorization || '').trim();
        const token = authHeader.replace(/^Bearer\s+/i, '').trim();

        // Simulate 401 Unauthorized on invalid / bad key
        if (!token || /sk-bad|sk-invalid|invalid-key|bad-key/i.test(token)) {
          stats.llmAuthErrors += 1;
          res.writeHead(401, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(
            JSON.stringify({
              error: {
                message: 'Authentication Fails: Your API key (sk-bad) is invalid or expired.',
                type: 'authentication_error',
                code: 'invalid_api_key',
              },
            }),
          );
          return;
        }

        let body = {};
        try {
          body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        } catch {
          res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ error: { message: 'Malformed JSON body' } }));
          return;
        }

        const messages = Array.isArray(body.messages) ? body.messages : [];
        const sysMsg = messages.find((m) => m.role === 'system')?.content || '';
        const userMsg =
          [...messages].reverse().find((m) => m.role === 'user')?.content || '';
        const model = body.model || 'deepseek-flash';

        // Strict OpenAI GPT-6 / reasoning parameter validation endpoint for E2E Check 25
        const isStrictOpenAi =
          pathname.includes('/strict-openai/') ||
          reqUrl.searchParams.get('strictOpenAi') === '1';
        if (isStrictOpenAi) {
          if ('max_tokens' in body) {
            res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(
              JSON.stringify({
                error: {
                  message:
                    "Unsupported parameter: 'max_tokens' is not supported with this model. Use 'max_completion_tokens' instead.",
                  type: 'invalid_request_error',
                  param: 'max_tokens',
                },
              }),
            );
            return;
          }
          if (body.temperature !== undefined && body.temperature !== 1) {
            res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(
              JSON.stringify({
                error: {
                  message: `Unsupported value: 'temperature' does not support ${String(body.temperature)} with this model. Only the default (1) value is supported.`,
                  type: 'invalid_request_error',
                  param: 'temperature',
                },
              }),
            );
            return;
          }
          if (typeof body.max_completion_tokens !== 'number' || body.max_completion_tokens < 16) {
            res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(
              JSON.stringify({
                error: {
                  message:
                    "Invalid 'max_completion_tokens': integer below minimum value. Expected a value >= 16.",
                  type: 'invalid_request_error',
                  param: 'max_completion_tokens',
                },
              }),
            );
            return;
          }
          if (
            body.reasoning_effort === 'none' &&
            /gpt-6\.[1-9]|^o[1-9]/i.test(String(model))
          ) {
            res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(
              JSON.stringify({
                error: {
                  message:
                    "Unsupported value: 'reasoning_effort' does not support 'none' with this model.",
                  type: 'invalid_request_error',
                  param: 'reasoning_effort',
                },
              }),
            );
            return;
          }
        }

        let kind = 'unknown';
        let responseContent = '';
        let cachedTokens = 0;

        if (/Reply with OK/i.test(userMsg) && !sysMsg) {
          kind = 'healthcheck';
          stats.healthCheckRequests += 1;
          responseContent = 'OK';
        } else if (/ContextFlow Pre-Flight Semantic Analyzer/i.test(sysMsg)) {
          kind = 'preflight';
          stats.preflightRequests += 1;
          responseContent = JSON.stringify(buildPreflightJsonForPrompt(userMsg));
        } else if (/词典与学术语境训诂专家/i.test(sysMsg) || /待解析单词：/.test(userMsg)) {
          kind = 'dict-context';
          stats.dictContextRequests += 1;
          responseContent = JSON.stringify(buildWordContextJsonForPrompt(userMsg));
        } else if (/网页划词语境精翻助手/i.test(sysMsg) || /待精翻划词文本/.test(userMsg)) {
          kind = 'selection';
          stats.selectionTranslateRequests += 1;
          const selMatch = /待精翻划词文本：\s*([\s\S]+)$/.exec(userMsg);
          const selectedRaw = (selMatch ? selMatch[1] : userMsg).trim();
          const hasPhilLock = /主体能动性|人文社科/.test(sysMsg);
          let translatedSel = `【划词精翻】${selectedRaw}`;
          let note = '结合当前网页全文语境精准消歧';
          if (/^distributed agency$/i.test(selectedRaw)) {
            translatedSel = hasPhilLock ? '分布式主体能动性' : '分布式代理';
            note = '在本文人类世与技术圈哲学语境下指“主体能动性”，而非商业代理机构。';
          } else if (/^terminological precision$/i.test(selectedRaw)) {
            translatedSel = '术语精确性';
            note = '指跨段落保持核心领域专有名词译法高度一致。';
          } else if (selectedRaw.includes('\n\n')) {
            const paras = selectedRaw
              .split(/\n{2,}/)
              .map((p) => p.trim())
              .filter(Boolean);
            translatedSel = paras
              .map((p) =>
                translateMaskedParagraph(p, {
                  targetLang: 'zh-CN',
                  systemPrompt: sysMsg,
                }),
              )
              .join('\n\n');
            note = '';
          } else {
            translatedSel = translateMaskedParagraph(selectedRaw, {
              targetLang: 'zh-CN',
              systemPrompt: sysMsg,
            });
          }
          responseContent = JSON.stringify({
            translation: translatedSel,
            note,
          });
        } else {
          kind = 'batch';
          stats.batchTranslateRequests += 1;
          if (sysMsg) {
            if (seenSystemPrefixes.has(sysMsg)) {
              stats.prefixCacheHits += 1;
              cachedTokens = 640;
            } else {
              seenSystemPrefixes.add(sysMsg);
            }
          }

          const langBracket = /\[([a-zA-Z]{2,3}(?:-[a-zA-Z]{2,4})?)\]/.exec(sysMsg);
          const targetLang = langBracket ? langBracket[1] : 'zh-CN';
          const slotMap = parseSlotMapFromUserPrompt(userMsg);
          if (slotMap) {
            const outMap = {};
            for (const [slotKey, srcVal] of Object.entries(slotMap)) {
              outMap[slotKey] = translateMaskedParagraph(String(srcVal), {
                targetLang,
                systemPrompt: sysMsg,
              });
            }
            responseContent = JSON.stringify(outMap);
          } else {
            responseContent = JSON.stringify({
              '1': translateMaskedParagraph(userMsg, { targetLang, systemPrompt: sysMsg }),
            });
          }
        }

        stats.requestsLog.push({
          kind,
          model,
          maxTokens: body.max_tokens ?? body.max_completion_tokens ?? 0,
          reasoningEffort: body.reasoning_effort,
          stream: Boolean(body.stream),
          cachedTokens,
          systemPrefixPreview: sysMsg.slice(0, 220),
          systemPrompt: sysMsg,
          userPreview: userMsg.slice(0, 220),
          userPrompt: userMsg,
          timestamp: Date.now(),
        });

        const isSlowStream =
          /slow-stream-article|Slow Streaming Latency Benchmark/i.test(userMsg) ||
          /Slow Streaming Latency Benchmark/i.test(sysMsg);

        if (kind === 'healthcheck' && body.stream === true) {
          res.writeHead(200, {
            'Content-Type': 'text/event-stream; charset=utf-8',
            'Cache-Control': 'no-cache',
            Connection: 'keep-alive',
          });
          res.write(
            `data: ${JSON.stringify({
              id: `chatcmpl-stream-${stats.totalLlmRequests}`,
              object: 'chat.completion.chunk',
              model,
              choices: [{ index: 0, delta: { role: 'assistant', content: 'OK' } }],
            })}\n\n`,
          );
          const tailTimer = setTimeout(() => {
            if (!res.writableEnded) {
              res.write('data: [DONE]\n\n');
              res.end();
            }
          }, 350);
          res.on('close', () => clearTimeout(tailTimer));
          return;
        }

        if (kind === 'preflight' && isSlowStream) {
          setTimeout(() => {
            if (res.writableEnded) return;
            res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(
              JSON.stringify({
                id: `chatcmpl-cf-${stats.totalLlmRequests}`,
                object: 'chat.completion',
                created: Math.floor(Date.now() / 1000),
                model,
                choices: [{ index: 0, message: { role: 'assistant', content: responseContent }, finish_reason: 'stop' }],
                usage: { prompt_tokens: 420, completion_tokens: 90, total_tokens: 510 },
              }),
            );
          }, 480);
          return;
        }

        if (kind === 'batch' && body.stream === true) {
          res.writeHead(200, {
            'Content-Type': 'text/event-stream; charset=utf-8',
            'Cache-Control': 'no-cache',
            Connection: 'keep-alive',
          });
          let parsedOut = null;
          try {
            parsedOut = JSON.parse(responseContent);
          } catch {
            parsedOut = null;
          }
          const entries = parsedOut && typeof parsedOut === 'object' ? Object.entries(parsedOut) : [];
          const writeDelta = (text) => {
            if (res.writableEnded) return;
            res.write(
              `data: ${JSON.stringify({
                id: `chatcmpl-cf-${stats.totalLlmRequests}`,
                object: 'chat.completion.chunk',
                model,
                choices: [{ index: 0, delta: { content: text } }],
              })}\n\n`,
            );
          };
          const finishStream = () => {
            if (res.writableEnded) return;
            res.write(
              `data: ${JSON.stringify({
                id: `chatcmpl-cf-${stats.totalLlmRequests}`,
                object: 'chat.completion.chunk',
                model,
                choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
                usage: {
                  prompt_tokens: 760,
                  completion_tokens: 210,
                  total_tokens: 970,
                  prompt_cache_hit_tokens: cachedTokens,
                  prompt_tokens_details: { cached_tokens: cachedTokens },
                },
              })}\n\n`,
            );
            res.write('data: [DONE]\n\n');
            res.end();
          };

          if (isSlowStream && entries.length > 0) {
            const timers = [];
            entries.forEach(([k, v], idx) => {
              const prefix = idx === 0 ? '{' : ',';
              const suffix = idx === entries.length - 1 ? '}' : '';
              const piece = `${prefix}${JSON.stringify(k)}:${JSON.stringify(v)}${suffix}`;
              const delayMs = idx === 0 ? 15 : 15 + idx * 140;
              timers.push(
                setTimeout(() => {
                  writeDelta(piece);
                  if (idx === entries.length - 1) finishStream();
                }, delayMs),
              );
            });
            res.on('close', () => timers.forEach((t) => clearTimeout(t)));
            return;
          }

          if (entries.length > 1) {
            const mid = Math.ceil(entries.length / 2);
            const firstHalf =
              '{' +
              entries
                .slice(0, mid)
                .map(([k, v]) => `${JSON.stringify(k)}:${JSON.stringify(v)}`)
                .join(',') +
              ',';
            const secondHalf =
              entries
                .slice(mid)
                .map(([k, v]) => `${JSON.stringify(k)}:${JSON.stringify(v)}`)
                .join(',') + '}';
            writeDelta(firstHalf);
            writeDelta(secondHalf);
          } else {
            writeDelta(responseContent);
          }
          finishStream();
          return;
        }

        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(
          JSON.stringify({
            id: `chatcmpl-cf-${stats.totalLlmRequests}`,
            object: 'chat.completion',
            created: Math.floor(Date.now() / 1000),
            model,
            choices: [
              {
                index: 0,
                message: {
                  role: 'assistant',
                  content: responseContent,
                },
                finish_reason: 'stop',
              },
            ],
            usage: {
              prompt_tokens: 760,
              completion_tokens: 210,
              total_tokens: 970,
              prompt_cache_hit_tokens: cachedTokens,
              prompt_tokens_details: {
                cached_tokens: cachedTokens,
              },
            },
          }),
        );
      });
      return;
    }

    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end(`Not Found: ${pathname}`);
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });

  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  const origin = `http://127.0.0.1:${port}`;

  return {
    port,
    origin,
    llmBaseUrl: `${origin}/v1`,
    stats,
    resetStats,
    close: () =>
      new Promise((resolve) => {
        server.close(() => resolve());
      }),
  };
}
