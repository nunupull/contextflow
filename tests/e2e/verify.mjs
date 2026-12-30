// ============================================================
// ContextFlow AI 网页精翻 v1.2 — Independent 21-Check Static Security, Purity, Micro-HUD, Dictionary, Wordbook & Reading Traces E2E Suite
// Usage: node tests/e2e/verify.mjs [--audit-only] [--headed]
// Exit code: 0 if all 21 checks pass, 1 if any check fails.
// ============================================================

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { startMockServer } from './mock-server.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, '..', '..');
const DIST_DIR = path.join(PROJECT_ROOT, '.output', 'chrome-mv3');
const SCREENSHOT_DIR =
  process.env.CONTEXTFLOW_SCREENSHOT_DIR ||
  path.join(os.tmpdir(), 'contextflow-e2e-screenshots');

const ARGS = new Set(process.argv.slice(2));
const AUDIT_ONLY = ARGS.has('--audit-only');
const HEADED = ARGS.has('--headed') || process.env.HEADLESS === '0';

const EXPECTED_TOOLTIP_TEXT =
  '开启后，翻译时 AI 会自动关联上下文，深度理解当前语境，翻译质量更优。';

const results = [];
const screenshots = [];

function log(msg) {
  console.log(`[e2e] ${msg}`);
}

function assert(cond, msg) {
  if (!cond) {
    throw new Error(msg || 'Assertion failed');
  }
}

function recordResult(name, passed, detail = '') {
  results.push({ name, passed: Boolean(passed), detail });
  const tag = passed ? 'PASS' : 'FAIL';
  console.log(`  [${tag}] ${name}${detail ? ` — ${detail}` : ''}`);
}

async function runCheck(name, fn) {
  try {
    const detail = await fn();
    recordResult(name, true, typeof detail === 'string' ? detail : '');
    return true;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    recordResult(name, false, msg);
    return false;
  }
}

async function saveShot(page, filename, caption, options = {}) {
  fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
  const fullPath = path.join(SCREENSHOT_DIR, filename);
  await page.screenshot({ path: fullPath, ...options });
  screenshots.push({ path: fullPath, caption });
  log(`Screenshot saved: ${fullPath}`);
  return fullPath;
}

// ============================================================
// Part 1: Static Security & 100% Webpage Purity Audit (Checks 1–4)
// ============================================================

function walkFiles(dir, exts, { includeOutput = false } = {}) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (
      entry.name === 'node_modules' ||
      entry.name === '.git' ||
      entry.name === '.wxt' ||
      (!includeOutput && entry.name === '.output')
    ) {
      continue;
    }
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...walkFiles(full, exts, { includeOutput }));
    } else if (!exts || exts.has(path.extname(entry.name).toLowerCase())) {
      out.push(full);
    }
  }
  return out;
}

/** Strip JS/TS/CSS comments while preserving string literals (including https://). */
function stripCommentsPreservingStrings(code) {
  let out = '';
  let i = 0;
  const n = code.length;
  let quote = null;
  while (i < n) {
    const ch = code[i];
    const next = code[i + 1];
    if (quote) {
      out += ch;
      if (ch === '\\' && i + 1 < n) {
        out += next;
        i += 2;
        continue;
      }
      if (ch === quote) quote = null;
      i++;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      quote = ch;
      out += ch;
      i++;
      continue;
    }
    if (ch === '/' && next === '/') {
      while (i < n && code[i] !== '\n') i++;
      continue;
    }
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < n && !(code[i] === '*' && code[i + 1] === '/')) {
        if (code[i] === '\n') out += '\n';
        i++;
      }
      i += 2;
      continue;
    }
    out += ch;
    i++;
  }
  return out;
}

function findMatchesInFile(filePath, patterns, { stripComments = true } = {}) {
  const raw = fs.readFileSync(filePath, 'utf8');
  const ext = path.extname(filePath).toLowerCase();
  const text = !stripComments
    ? raw
    : ext === '.html'
      ? raw.replace(/<!--[\s\S]*?-->/g, '')
      : stripCommentsPreservingStrings(raw);
  const lines = text.split(/\r?\n/);
  const hits = [];
  for (let li = 0; li < lines.length; li++) {
    const line = lines[li];
    for (const { label, re } of patterns) {
      re.lastIndex = 0;
      if (re.test(line)) {
        hits.push(
          `${path.relative(PROJECT_ROOT, filePath)}:${li + 1} [${label}] ${line.trim().slice(0, 110)}`,
        );
      }
    }
  }
  return hits;
}

async function runStaticAudit() {
  log('=== Part 1: Static Security & 100% Webpage Purity Audit (Checks 1–4) ===');
  const codeExts = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.html', '.json']);

  await runCheck('Check 1: 0 hardcoded sk- / real API keys in source & dist', async () => {
    const srcFiles = walkFiles(path.join(PROJECT_ROOT, 'src'), codeExts);
    const epFiles = walkFiles(path.join(PROJECT_ROOT, 'entrypoints'), codeExts);
    const distFiles = walkFiles(DIST_DIR, new Set(['.js', '.json', '.html']), {
      includeOutput: true,
    });
    assert(srcFiles.length > 0 && epFiles.length > 0, 'Missing src/ or entrypoints/ files');
    assert(distFiles.length > 0, `Missing built files in ${DIST_DIR} (run npm run build first)`);

    const keyPatterns = [
      { label: 'sk-* API key', re: /\bsk-[A-Za-z0-9_-]{12,}\b/ },
      { label: 'Google AIza key', re: /\bAIza[0-9A-Za-z_-]{20,}\b/ },
      { label: 'Groq gsk_ key', re: /\bgsk_[0-9A-Za-z]{20,}\b/ },
      { label: 'Anthropic sk-ant key', re: /\bsk-ant-[0-9A-Za-z_-]{12,}\b/ },
    ];

    const allScanned = [...srcFiles, ...epFiles, ...distFiles];
    const hits = allScanned.flatMap((f) => findMatchesInFile(f, keyPatterns, { stripComments: false }));

    const constantsPath = path.join(PROJECT_ROOT, 'src', 'shared', 'constants.ts');
    const nonEmptyPresetHits = findMatchesInFile(constantsPath, [
      { label: 'non-empty preset apiKey', re: /\bapiKey\s*:\s*['"`][^'"`]+['"`]/ },
    ]);
    hits.push(...nonEmptyPresetHits);

    assert(hits.length === 0, `Found hardcoded API key(s):\n    ${hits.join('\n    ')}`);
    return `scanned ${allScanned.length} source+dist files, 0 hardcoded API keys`;
  });

  await runCheck('Check 2: 0 unsafe DOM sinks (innerHTML/outerHTML/insertAdjacentHTML/eval/Function)', async () => {
    const prodExts = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.html']);
    const files = [
      ...walkFiles(path.join(PROJECT_ROOT, 'src'), prodExts),
      ...walkFiles(path.join(PROJECT_ROOT, 'entrypoints'), prodExts),
    ];
    assert(files.length > 0, 'No production source files found');

    const sinkPatterns = [
      { label: 'innerHTML', re: /\binnerHTML\b/ },
      { label: 'outerHTML', re: /\bouterHTML\b/ },
      { label: 'insertAdjacentHTML', re: /\binsertAdjacentHTML\b/ },
      { label: 'dangerouslySetInnerHTML', re: /\bdangerouslySetInnerHTML\b/ },
      { label: 'eval(', re: /\beval\s*\(/ },
      { label: 'new Function', re: /\bnew\s+Function\b/ },
    ];

    const hits = files.flatMap((f) => findMatchesInFile(f, sinkPatterns));
    assert(hits.length === 0, `Found unsafe DOM sink(s):\n    ${hits.join('\n    ')}`);
    return `scanned ${files.length} production files, 0 unsafe DOM sinks`;
  });

  await runCheck('Check 3: 0 rem units in built CSS bundles & 0 UI direct external fetch()', async () => {
    const cssFiles = walkFiles(DIST_DIR, new Set(['.css']), { includeOutput: true });
    assert(
      cssFiles.length >= 2,
      `Expected >= 2 built CSS bundles (content-scripts + assets), found ${cssFiles.length}`,
    );

    const remIssues = [];
    let totalCssBytes = 0;
    for (const file of cssFiles) {
      const css = fs.readFileSync(file, 'utf8');
      totalCssBytes += css.length;
      const matches = [...css.matchAll(/(?<![a-zA-Z0-9_-])\d*\.?\d+rem\b/g)];
      if (matches.length > 0) {
        remIssues.push(
          `${path.relative(DIST_DIR, file)}: ${matches.length} rem (${matches
            .slice(0, 5)
            .map((m) => m[0])
            .join(', ')})`,
        );
      }
    }
    assert(remIssues.length === 0, `Found rem units in built CSS:\n    ${remIssues.join('\n    ')}`);

    const uiDirs = [
      path.join(PROJECT_ROOT, 'src', 'components'),
      path.join(PROJECT_ROOT, 'entrypoints', 'popup'),
      path.join(PROJECT_ROOT, 'entrypoints', 'options'),
      path.join(PROJECT_ROOT, 'entrypoints', 'webpage.content'),
    ];
    const uiFiles = uiDirs.flatMap((d) =>
      walkFiles(d, new Set(['.ts', '.tsx', '.js', '.jsx'])),
    );
    assert(uiFiles.length > 0, 'No UI/content files found');

    const fetchHits = uiFiles.flatMap((f) =>
      findMatchesInFile(f, [{ label: 'direct UI fetch()', re: /\bfetch\s*\(/ }]),
    );
    assert(
      fetchHits.length === 0,
      `Found direct fetch() in UI/content layer:\n    ${fetchHits.join('\n    ')}`,
    );

    return `${cssFiles.length} built CSS files (${totalCssBytes}B, 0 rem), ${uiFiles.length} UI files (0 direct fetch)`;
  });

  await runCheck('Check 4: 100% Webpage Purity Check (0 video subtitle / ASR / tabCapture / offscreen bloat)', async () => {
    const manifestPath = path.join(DIST_DIR, 'manifest.json');
    assert(fs.existsSync(manifestPath), `Missing manifest.json at ${manifestPath}`);
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));

    assert(
      manifest.name === 'ContextFlow AI 网页精翻',
      `Unexpected manifest.name: ${manifest.name}`,
    );

    const allPerms = [
      ...(manifest.permissions || []),
      ...(manifest.optional_permissions || []),
    ];
    const forbiddenPerms = ['tabCapture', 'offscreen', 'desktopCapture', 'pageCapture'];
    for (const fp of forbiddenPerms) {
      assert(!allPerms.includes(fp), `Forbidden bloat permission "${fp}" present in manifest.json!`);
    }

    const forbiddenDistArtifacts = [
      'offscreen.html',
      'studio.html',
      path.join('content-scripts', 'player.js'),
      path.join('content-scripts', 'player.css'),
    ];
    for (const rel of forbiddenDistArtifacts) {
      assert(
        !fs.existsSync(path.join(DIST_DIR, rel)),
        `Forbidden video artifact found in dist: ${rel}`,
      );
    }

    const surfaceFiles = [
      ...walkFiles(path.join(PROJECT_ROOT, 'src'), new Set(['.ts', '.tsx'])),
      ...walkFiles(path.join(PROJECT_ROOT, 'entrypoints'), new Set(['.ts', '.tsx', '.html'])),
    ];
    const bloatPatterns = [
      { label: 'tabCapture', re: /\btabCapture\b/ },
      { label: 'chrome.offscreen', re: /\boffscreen\b/i },
      { label: '视频字幕 bloat', re: /视频字幕|字幕工作台|本地视频工作台/ },
      { label: 'ASR / 语音识别 bloat', re: /\bASR\b|语音识别|开启实时识别|Deepgram|ElevenLabs|AssemblyAI/ },
    ];
    const bloatHits = surfaceFiles.flatMap((f) => findMatchesInFile(f, bloatPatterns));
    assert(
      bloatHits.length === 0,
      `Found video/ASR bloat in webpage extension:\n    ${bloatHits.join('\n    ')}`,
    );

    return `manifest perms=[${allPerms.join(',')}], 0 video/ASR/tabCapture/offscreen bloat across ${surfaceFiles.length} files`;
  });
}

// ============================================================
// Part 2: Playwright Browser Helpers
// ============================================================

function makeAsciiTempDir(prefix) {
  const base = os.tmpdir();
  const isAscii = /^[\x00-\x7F]+$/.test(base);
  const parent = isAscii ? base : 'C:\\Windows\\Temp';
  return fs.mkdtempSync(path.join(parent, prefix));
}

async function waitForExtensionId(context, timeoutMs = 15000) {
  const findId = () => {
    for (const sw of context.serviceWorkers()) {
      const m = /^chrome-extension:\/\/([a-z]{32})\//.exec(sw.url());
      if (m) return m[1];
    }
    return null;
  };
  const existing = findId();
  if (existing) return existing;

  const sw = await context.waitForEvent('serviceworker', { timeout: timeoutMs });
  const m = /^chrome-extension:\/\/([a-z]{32})\//.exec(sw.url());
  assert(m, `Could not parse extensionId from SW URL: ${sw.url()}`);
  return m[1];
}

async function waitForCondition(
  fn,
  { timeoutMs = 15000, intervalMs = 120, label = 'condition' } = {},
) {
  const start = Date.now();
  let lastErr;
  while (Date.now() - start < timeoutMs) {
    try {
      const val = await fn();
      if (val) return val;
    } catch (err) {
      lastErr = err;
    }
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  throw new Error(
    `Timed out waiting for ${label} after ${timeoutMs}ms${lastErr ? ` (last error: ${lastErr.message})` : ''}`,
  );
}

function attachErrorCollector(page) {
  const pageErrors = [];
  const consoleErrors = [];
  const trustedTypeErrors = [];
  const portClosedErrors = [];

  page.on('pageerror', (err) => {
    const text = err?.stack || err?.message || String(err);
    pageErrors.push(text);
    if (/trusted\s*(html|script|type)/i.test(text)) {
      trustedTypeErrors.push(text);
    }
    if (/message port closed before a response was received/i.test(text)) {
      portClosedErrors.push(text);
    }
  });

  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      const text = msg.text();
      consoleErrors.push(text);
      if (/trusted\s*(html|script|type)/i.test(text)) {
        trustedTypeErrors.push(text);
      }
      if (/message port closed before a response was received/i.test(text)) {
        portClosedErrors.push(text);
      }
    }
  });

  return { pageErrors, consoleErrors, trustedTypeErrors, portClosedErrors };
}

async function sendBgMessage(extPage, message) {
  return extPage.evaluate(async (msg) => {
    return new Promise((resolve, reject) => {
      try {
        chrome.runtime.sendMessage(msg, (resp) => {
          const err = chrome.runtime.lastError;
          if (err) reject(new Error(err.message));
          else resolve(resp);
        });
      } catch (e) {
        reject(e);
      }
    });
  }, message);
}

async function findChromeTabIdByUrl(extPage, targetUrl) {
  return extPage.evaluate(async (urlToFind) => {
    const tabs = await chrome.tabs.query({});
    const exact = tabs.find((t) => t.url === urlToFind);
    if (exact && typeof exact.id === 'number') return exact.id;
    const prefix = tabs.find((t) => t.url && t.url.startsWith(urlToFind));
    return prefix?.id ?? null;
  }, targetUrl);
}

/**
 * Locate the exact glyph bounding box of `targetWord` inside `containerSelector`
 * via DOM TreeWalker + Range.getBoundingClientRect(), skipping injected translation blocks,
 * links, inline code, pre blocks, and extension UI hosts.
 */
async function locateWordBoundingBox(
  page,
  containerSelector,
  targetWord,
  { scrollIfNeeded = false } = {},
) {
  if (scrollIfNeeded) {
    await page.evaluate((sel) => {
      const el = document.querySelector(sel);
      if (el) {
        el.scrollIntoView({ block: 'center', behavior: 'instant' });
      }
    }, containerSelector);
    await page.waitForTimeout(80);
  }

  const box = await page.evaluate(
    ({ sel, word }) => {
      const root = document.querySelector(sel);
      if (!root) return null;
      const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const re = new RegExp(`\\b${escaped}\\b`, 'i');
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      let cur = walker.nextNode();
      while (cur) {
        const parent = cur.parentElement;
        if (
          parent &&
          !parent.closest(
            '[data-cf-injected], [data-cf-host], [data-cf-gloss], a[href], button, code, pre, nav, script, style',
          )
        ) {
          const text = cur.nodeValue || '';
          const m = re.exec(text);
          if (m) {
            const range = document.createRange();
            range.setStart(cur, m.index);
            range.setEnd(cur, m.index + m[0].length);
            const rect = range.getBoundingClientRect();
            if (rect.width > 0 && rect.height > 0) {
              return {
                matched: m[0],
                left: rect.left,
                top: rect.top,
                right: rect.right,
                bottom: rect.bottom,
                width: rect.width,
                height: rect.height,
                cx: rect.left + rect.width / 2,
                cy: rect.top + rect.height / 2,
              };
            }
          }
        }
        cur = walker.nextNode();
      }
      return null;
    },
    { sel: containerSelector, word: targetWord },
  );

  assert(
    box && box.width > 0 && box.height > 0,
    `Could not locate word "${targetWord}" bounding box inside "${containerSelector}"`,
  );
  return box;
}

// ============================================================
// Part 3: Real Chromium Playwright E2E Matrix (Checks 5–21)
// ============================================================

function resolveChromiumLaunchOptions() {
  const defaultExe = chromium.executablePath();
  if (defaultExe && fs.existsSync(defaultExe)) {
    return { channel: 'chromium' };
  }

  const candidateRoots = [
    process.env.PLAYWRIGHT_BROWSERS_PATH,
    'D:\\Cache\\ms-playwright',
    path.join(process.env.LOCALAPPDATA || '', 'ms-playwright'),
  ].filter(Boolean);

  for (const root of candidateRoots) {
    if (!fs.existsSync(root)) continue;
    const dirs = fs
      .readdirSync(root, { withFileTypes: true })
      .filter((d) => d.isDirectory() && /^chromium-\d+$/i.test(d.name))
      .sort((a, b) => b.name.localeCompare(a.name, undefined, { numeric: true }));
    for (const dir of dirs) {
      for (const sub of ['chrome-win64', 'chrome-win']) {
        const exe = path.join(root, dir.name, sub, 'chrome.exe');
        if (fs.existsSync(exe)) {
          return { executablePath: exe };
        }
      }
    }
  }

  return { channel: 'chromium' };
}

async function runBrowserE2E() {
  log('=== Part 2: Real Chromium Playwright E2E Matrix (Checks 5–21) ===');
  assert(
    fs.existsSync(path.join(DIST_DIR, 'manifest.json')),
    `Built extension not found at ${DIST_DIR}. Run npm run build first.`,
  );

  const mock = await startMockServer();
  log(`Mock server listening at ${mock.origin} (LLM: ${mock.llmBaseUrl})`);

  const userDataDir = makeAsciiTempDir('cf-web-e2e-profile-');
  const extCopyDir = makeAsciiTempDir('cf-web-e2e-ext-');
  fs.cpSync(DIST_DIR, extCopyDir, { recursive: true });
  log(`Loaded extension from ASCII copy: ${extCopyDir}`);

  let context;
  let helperExtPage;

  try {
    const launchTarget = resolveChromiumLaunchOptions();
    context = await chromium.launchPersistentContext(userDataDir, {
      ...launchTarget,
      headless: !HEADED,
      acceptDownloads: true,
      viewport: { width: 1360, height: 880 },
      colorScheme: 'dark',
      args: [
        '--headless=new',
        `--disable-extensions-except=${extCopyDir}`,
        `--load-extension=${extCopyDir}`,
        '--no-first-run',
        '--no-default-browser-check',
        '--autoplay-policy=no-user-gesture-required',
        '--disable-gpu-sandbox',
      ].filter((arg) => !(HEADED && arg === '--headless=new')),
    });

    const extensionId = await waitForExtensionId(context);
    log(`Extension ID: ${extensionId}`);

    helperExtPage = await context.newPage();
    await helperExtPage.goto(`chrome-extension://${extensionId}/options.html`, {
      waitUntil: 'domcontentloaded',
    });
    await helperExtPage.waitForSelector('[data-testid="cf-tab-byok"]', { timeout: 10000 });

    // Point dictionary provider & audio endpoint to deterministic local mock server (/dict/*)
    const dictCfgRes = await sendBgMessage(helperExtPage, {
      type: 'UPDATE_SETTINGS',
      patch: {
        dictionary: {
          enabled: true,
          triggerMode: 'click',
          autoSaveToWordbook: true,
          aiContextEnrich: true,
          apiBaseUrlOverride: `${mock.origin}/dict`,
        },
      },
    });
    assert(dictCfgRes?.ok, `Failed to configure deterministic dictionary mock URL: ${JSON.stringify(dictCfgRes)}`);

    // --------------------------------------------------------
    // Check 5: Inline Popup API Key Quick-Setup & Options Connection Test
    // --------------------------------------------------------
    await runCheck(
      'Check 5: Inline Popup API Key Quick-Setup & Options 测试连接',
      async () => {
        const popupPage = await context.newPage();
        const popErrors = attachErrorCollector(popupPage);
        try {
          await popupPage.setViewportSize({ width: 348, height: 520 });
          await popupPage.goto(`chrome-extension://${extensionId}/popup.html`, {
            waitUntil: 'domcontentloaded',
          });
          await popupPage.waitForSelector('[data-testid="cf-popup-root"]', { timeout: 10000 });

          // Fresh state: inline API key setup banner MUST be visible, and ZERO ASR/video cards exist
          const inlineCard = popupPage.locator('[data-testid="cf-inline-apikey-card"]');
          const inlineInput = popupPage.locator('[data-testid="cf-inline-apikey-input"]');
          const inlineSave = popupPage.locator('[data-testid="cf-inline-apikey-save"]');
          await inlineInput.waitFor({ state: 'visible', timeout: 6000 });

          const popupFullText = await popupPage.locator('body').innerText();
          assert(
            !/ASR|开启实时识别|语音识别|视频字幕|工作台/i.test(popupFullText),
            `Popup contains unexpected video/ASR text: ${popupFullText}`,
          );

          // Paste mock DeepSeek API key and click save
          await inlineInput.fill('mock-deepseek-e2e-token-2026');
          await inlineSave.click();

          // Assert inline setup banner vanishes cleanly!
          await inlineCard.waitFor({ state: 'detached', timeout: 6000 });

          // Now verify in Options page: point DeepSeek Base URL to local mock LLM & click 测试连接
          const optPage = await context.newPage();
          const optErrors = attachErrorCollector(optPage);
          try {
            await optPage.setViewportSize({ width: 1280, height: 860 });
            await optPage.goto(`chrome-extension://${extensionId}/options.html`, {
              waitUntil: 'domcontentloaded',
            });
            await optPage.waitForSelector('[data-testid="cf-options-baseurl-input"]', {
              timeout: 10000,
            });

            const keyVal = await optPage
              .locator('[data-testid="cf-options-apikey-input"]')
              .inputValue();
            assert(
              keyVal === 'mock-deepseek-e2e-token-2026',
              `Expected saved inline API key in Options, got "${keyVal}"`,
            );

            const baseUrlInput = optPage.locator('[data-testid="cf-options-baseurl-input"]');
            await baseUrlInput.fill(mock.llmBaseUrl);
            await optPage.locator('[data-testid="cf-save-provider-btn"]').click();
            await optPage.waitForTimeout(150);

            const hcBefore = mock.stats.healthCheckRequests;
            await optPage.locator('[data-testid="cf-test-llm-btn"]').click();

            const resultBadge = optPage.locator('[data-testid="cf-test-llm-result"]');
            await resultBadge.waitFor({ state: 'visible', timeout: 10000 });
            const resultText = await resultBadge.innerText();
            assert(
              /连接成功/.test(resultText) && /\d+\s*ms/i.test(resultText),
              `Expected "连接成功 · XX ms", got "${resultText}"`,
            );
            assert(
              mock.stats.healthCheckRequests > hcBefore,
              'Expected TEST_LLM healthCheck request to hit mock LLM server',
            );
            assert(
              popErrors.pageErrors.length === 0 && optErrors.pageErrors.length === 0,
              `Page errors during Check 5: ${[...popErrors.pageErrors, ...optErrors.pageErrors].join(' | ')}`,
            );

            return `inline banner vanished on save, Options 测试连接 -> "${resultText.trim()}"`;
          } finally {
            await optPage.close().catch(() => {});
          }
        } finally {
          await popupPage.close().catch(() => {});
        }
      },
    );

    // --------------------------------------------------------
    // Check 6: Pixel & Tooltip Verification of 3-Row AI 专家 + 启用 AI 精翻 Pro Card
    // --------------------------------------------------------
    await runCheck(
      'Check 6: 348px Popup 3-Row AI 专家 + 启用 AI 精翻 Pro Card, Languages, Experts & Tooltip',
      async () => {
        // Open /noema-essay background tab first so Popup showcases live auto-routed domain badge!
        const previewTab = await context.newPage();
        const popupPage = await context.newPage();
        const popErrors = attachErrorCollector(popupPage);
        try {
          await previewTab.goto(`${mock.origin}/noema-essay`, {
            waitUntil: 'domcontentloaded',
          });
          await previewTab.waitForTimeout(250);
          const targetTabId = await findChromeTabIdByUrl(
            helperExtPage,
            `${mock.origin}/noema-essay`,
          );
          assert(typeof targetTabId === 'number', 'Could not resolve /noema-essay tabId');

          await popupPage.setViewportSize({ width: 348, height: 420 });
          await popupPage.goto(
            `chrome-extension://${extensionId}/popup.html?tabId=${targetTabId}`,
            { waitUntil: 'domcontentloaded' },
          );
          await popupPage.waitForSelector('[data-testid="cf-refine-card"]', { timeout: 10000 });
          await popupPage.waitForTimeout(250);

          // Resize viewport height to match Popup natural intrinsic height (exact Chrome toolbar popup behavior)
          const naturalHeight = await popupPage.evaluate(() => {
            const root = document.querySelector('[data-testid="cf-popup-root"]');
            return Math.ceil(root ? root.getBoundingClientRect().height : document.body.scrollHeight);
          });
          assert(
            naturalHeight >= 300 && naturalHeight <= 590,
            `Popup intrinsic height (${naturalHeight}px) out of Chrome 600px popup bounds`,
          );
          await popupPage.setViewportSize({ width: 348, height: naturalHeight });
          await popupPage.waitForTimeout(120);

          // Verify language & expert matrix counts
          const counts = await popupPage.evaluate(() => {
            const srcOpts = document.querySelectorAll('[data-testid="cf-source-lang"] option');
            const tgtOpts = document.querySelectorAll('[data-testid="cf-target-lang"] option');
            const expOpts = document.querySelectorAll('[data-testid="cf-expert-select"] option');
            const autoLabel =
              document.querySelector('[data-testid="cf-expert-select"] option[value="auto"]')
                ?.textContent || '';
            const proEl = document.querySelector('[data-testid="cf-pro-badge"]');
            const proBg = proEl ? getComputedStyle(proEl).backgroundImage : '';
            return {
              sourceCount: srcOpts.length,
              targetCount: tgtOpts.length,
              expertCount: expOpts.length,
              autoLabel: autoLabel.trim(),
              proText: proEl?.textContent?.trim() || '',
              proBg,
            };
          });

          assert(
            counts.sourceCount === 35,
            `Expected 35 source languages (auto + 34), got ${counts.sourceCount}`,
          );
          assert(
            counts.targetCount === 34,
            `Expected 34 target languages, got ${counts.targetCount}`,
          );
          assert(
            counts.expertCount >= 19,
            `Expected >= 19 expert options (auto + 18 domain/style experts), got ${counts.expertCount}`,
          );
          assert(
            counts.autoLabel === '智能选择 (人文社科)',
            `Expected live routed option "智能选择 (人文社科)", got "${counts.autoLabel}"`,
          );
          assert(
            counts.proText === 'Pro' && /gradient/i.test(counts.proBg),
            `Expected gradient Pro badge, got text="${counts.proText}", bg="${counts.proBg}"`,
          );

          // Hover (?) help trigger to reveal floating dark tooltip
          const helpBtn = popupPage.locator('[data-testid="cf-refine-help"]');
          await helpBtn.hover();
          const tooltip = popupPage.locator('[data-testid="cf-refine-tooltip"]');
          await tooltip.waitFor({ state: 'visible', timeout: 4000 });

          const layoutAudit = await popupPage.evaluate((expectedTooltip) => {
            const docEl = document.documentElement;
            const root = document.querySelector('[data-testid="cf-popup-root"]');
            const tip = document.querySelector('[data-testid="cf-refine-tooltip"]');
            const tipRect = tip.getBoundingClientRect();
            const rootRect = root.getBoundingClientRect();
            return {
              tooltipText: (tip.textContent || '').trim(),
              matchesExactText: (tip.textContent || '').trim() === expectedTooltip,
              scrollWidth: docEl.scrollWidth,
              clientWidth: docEl.clientWidth,
              scrollHeight: docEl.scrollHeight,
              clientHeight: docEl.clientHeight,
              rootWidth: Math.round(rootRect.width),
              tipLeft: Math.round(tipRect.left),
              tipRight: Math.round(tipRect.right),
              tipTop: Math.round(tipRect.top),
              tipBottom: Math.round(tipRect.bottom),
            };
          }, EXPECTED_TOOLTIP_TEXT);

          assert(
            layoutAudit.matchesExactText,
            `Tooltip text mismatch: "${layoutAudit.tooltipText}"`,
          );
          assert(
            layoutAudit.scrollWidth <= 348 && layoutAudit.rootWidth === 348,
            `Horizontal overflow in 348px Popup: ${JSON.stringify(layoutAudit)}`,
          );
          assert(
            layoutAudit.scrollHeight <= layoutAudit.clientHeight + 1,
            `Vertical overflow in Popup: ${JSON.stringify(layoutAudit)}`,
          );
          assert(
            layoutAudit.tipLeft >= 4 &&
              layoutAudit.tipRight <= 344 &&
              layoutAudit.tipTop >= 4 &&
              layoutAudit.tipBottom <= layoutAudit.clientHeight - 4,
            `Tooltip clipped or overflowing Popup bounds: ${JSON.stringify(layoutAudit)}`,
          );
          assert(popErrors.pageErrors.length === 0, `Popup pageErrors: ${popErrors.pageErrors.join(' | ')}`);

          return `348x${naturalHeight}px zero overflow, langs=${counts.sourceCount}->${counts.targetCount}, experts=${counts.expertCount}, "${counts.autoLabel}", tooltip verified`;
        } finally {
          await popupPage.close().catch(() => {});
          await previewTab.close().catch(() => {});
        }
      },
    );

    // --------------------------------------------------------
    // Check 7: Pre-Existing Un-Refreshed Tab Self-Healing Injection (Zero "message port closed"!)
    // --------------------------------------------------------
    await runCheck(
      'Check 7: Pre-existing un-injected tab self-healing chrome.scripting injection (0 port closed error)',
      async () => {
        const uninjectedTab = await context.newPage();
        const popupPage = await context.newPage();
        const tabErrors = attachErrorCollector(uninjectedTab);
        const popErrors = attachErrorCollector(popupPage);

        try {
          // Hold window.onload / document_idle open for 2200ms via /media/hold-idle.svg?ms=2200
          // so at domcontentloaded Chrome has NOT declaratively injected content-scripts/webpage.js yet!
          const targetUrl = `${mock.origin}/simple-article?v=preexisting&holdIdle=2200`;
          await uninjectedTab.goto(targetUrl, { waitUntil: 'domcontentloaded' });

          const tabId = await waitForCondition(
            () => findChromeTabIdByUrl(helperExtPage, targetUrl),
            { timeoutMs: 5000, intervalMs: 40, label: 'resolve un-injected tabId' },
          );

          // Prove content script is genuinely NOT listening yet before self-healing triggers
          const prePing = await helperExtPage.evaluate(async (tid) => {
            try {
              const ack = await chrome.tabs.sendMessage(tid, { type: 'PING_CONTENT_SCRIPT' });
              return { injectedAlready: Boolean(ack?.ok) };
            } catch (err) {
              return {
                injectedAlready: false,
                rawError: err instanceof Error ? err.message : String(err),
              };
            }
          }, tabId);

          // Trigger TOGGLE_TAB_TRANSLATE immediately (exercising sendCommandToTabWithSelfHealing!)
          const toggleRes = await sendBgMessage(helperExtPage, {
            type: 'TOGGLE_TAB_TRANSLATE',
            tabId,
            forceAction: 'start',
          });

          assert(
            toggleRes?.ok === true && toggleRes?.data?.ok === true,
            `Expected TOGGLE_TAB_TRANSLATE self-healing ok:true, got ${JSON.stringify(toggleRes)}`,
          );

          // Wait for bilingual translations to render AND let the 2200ms document_idle fire afterwards
          // to verify window.__CONTEXTFLOW_WEB_MOUNTED__ prevents duplicate UI mounting!
          await waitForCondition(
            async () => {
              const cnt = await uninjectedTab
                .locator('font.cf-web-trans[data-cf-injected="1"]')
                .count();
              return cnt >= 4 ? cnt : false;
            },
            { timeoutMs: 12000, label: 'self-healed bilingual blocks >= 4' },
          );

          await uninjectedTab.waitForTimeout(1600);

          const domHealth = await uninjectedTab.evaluate(() => {
            return {
              transCount: document.querySelectorAll('font.cf-web-trans[data-cf-injected="1"]').length,
              pillCount: document.querySelectorAll('[data-testid="cf-web-status-pill"]').length,
              floatBallCount: document.querySelectorAll('[data-testid="cf-web-float-ball"]').length,
              navTransCount: document.querySelectorAll('nav .cf-web-trans, footer .cf-web-trans').length,
            };
          });

          assert(
            domHealth.pillCount === 1 && domHealth.floatBallCount === 1,
            `Idempotency guard failed after document_idle! ${JSON.stringify(domHealth)}`,
          );
          assert(
            domHealth.navTransCount === 0,
            `Expected 0 translations inside <nav>/<footer>, got ${domHealth.navTransCount}`,
          );
          assert(
            tabErrors.portClosedErrors.length === 0 &&
              popErrors.portClosedErrors.length === 0 &&
              tabErrors.pageErrors.length === 0,
            `Port/page errors: ${[
              ...tabErrors.portClosedErrors,
              ...popErrors.portClosedErrors,
              ...tabErrors.pageErrors,
            ].join(' | ')}`,
          );

          return `preInjected=${prePing.injectedAlready}, self-healed ok=true, blocks=${domHealth.transCount}, duplicateHosts=0, portErrors=0`;
        } finally {
          await popupPage.close().catch(() => {});
          await uninjectedTab.close().catch(() => {});
        }
      },
    );

    // --------------------------------------------------------
    // Check 8: NOEMA Magazine Humanities Essay (/noema-essay) w/ Ambient <video> Hero + Dropcap + Quotes + 2-Batch Terminology Lock
    // --------------------------------------------------------
    await runCheck(
      'Check 8: NOEMA Magazine Humanities Essay (/noema-essay) w/ Ambient <video>, Dropcap, Pre-Flight Terminology Lock & Prefix Cache',
      async () => {
        mock.resetStats();
        await sendBgMessage(helperExtPage, { type: 'CLEAR_CACHE' });

        const noemaPage = await context.newPage();
        const popupPage = await context.newPage();
        const noemaErrors = attachErrorCollector(noemaPage);

        try {
          await noemaPage.setViewportSize({ width: 1280, height: 920 });
          await noemaPage.goto(`${mock.origin}/noema-essay`, {
            waitUntil: 'domcontentloaded',
          });
          await noemaPage.waitForSelector('#noema-hero-video', { timeout: 10000 });
          await noemaPage.waitForTimeout(350);

          const tabId = await findChromeTabIdByUrl(
            helperExtPage,
            `${mock.origin}/noema-essay`,
          );
          assert(typeof tabId === 'number', 'Failed to locate /noema-essay tabId');

          // Open Popup for /noema-essay and trigger translation
          await popupPage.setViewportSize({ width: 348, height: 520 });
          await popupPage.goto(
            `chrome-extension://${extensionId}/popup.html?tabId=${tabId}`,
            { waitUntil: 'domcontentloaded' },
          );
          await popupPage.waitForSelector('[data-testid="cf-translate-btn"]', { timeout: 10000 });

          const autoExpertText = await popupPage
            .locator('[data-testid="cf-expert-select"] option[value="auto"]')
            .innerText();
          assert(
            autoExpertText.trim() === '智能选择 (人文社科)',
            `Expected Noema auto-route "智能选择 (人文社科)", got "${autoExpertText}"`,
          );

          await popupPage.locator('[data-testid="cf-translate-btn"]').click();

          // Wait for full 11-block (h1 + deck + p1 + quote + p2..p8 = 11 blocks -> 2 batches!) completion
          await waitForCondition(
            async () => {
              const pill = noemaPage.locator('[data-testid="cf-web-status-pill"]');
              const phase = await pill.getAttribute('data-phase').catch(() => '');
              return phase === 'ready';
            },
            { timeoutMs: 15000, label: 'Noema essay translation phase=ready' },
          );

          const noemaAudit = await noemaPage.evaluate(() => {
            const heroVideo = document.getElementById('noema-hero-video');
            const pillExpert =
              document.querySelector('[data-testid="cf-web-pill-expert"]')?.textContent || '';
            const pillStatus =
              document.querySelector('[data-testid="cf-web-pill-status"]')?.textContent || '';
            const p1Trans = document.querySelector('#noema-p1 > font.cf-web-trans');
            const quoteTrans = document.querySelector('#noema-quote > font.cf-web-trans');
            const p7Batch2Trans = document.querySelector('#noema-p7 > font.cf-web-trans');
            const p8Batch2Trans = document.querySelector('#noema-p8 > font.cf-web-trans');

            const p1Em = p1Trans?.querySelector('em');
            const p1Link = p1Trans?.querySelector('a[href="#commons-note"]');
            const anyVideoUi = document.querySelectorAll(
              '[data-testid^="sf-"], subflow-player-overlay, [class*="subtitle"]',
            ).length;

            return {
              videoIntact:
                Boolean(heroVideo) &&
                heroVideo.tagName === 'VIDEO' &&
                heroVideo.loop &&
                heroVideo.muted &&
                !heroVideo.controls &&
                heroVideo.querySelectorAll('.cf-web-trans').length === 0,
              pillExpert: pillExpert.trim(),
              pillStatus: pillStatus.trim(),
              totalTransBlocks: document.querySelectorAll('font.cf-web-trans[data-cf-injected="1"]')
                .length,
              p1Text: p1Trans?.textContent?.trim() || '',
              p1EmText: p1Em?.textContent?.trim() || '',
              p1LinkText: p1Link?.textContent?.trim() || '',
              quoteText: quoteTrans?.textContent?.trim() || '',
              p7Batch2Text: p7Batch2Trans?.textContent?.trim() || '',
              p8Batch2Text: p8Batch2Trans?.textContent?.trim() || '',
              rawMaskLeaks: /<\/?(?:x|v)\d+\s*\/?>/i.test(document.body.innerText),
              anyVideoUi,
            };
          });

          assert(noemaAudit.videoIntact, 'Ambient hero <video> was altered or missing!');
          assert(noemaAudit.anyVideoUi === 0, 'Found unexpected video/subtitle UI on Noema page!');
          assert(
            noemaAudit.pillExpert === 'AI 精翻 · 人文社科',
            `Expected status pill "AI 精翻 · 人文社科", got "${noemaAudit.pillExpert}"`,
          );
          assert(
            noemaAudit.totalTransBlocks >= 10,
            `Expected >= 10 translated blocks on Noema essay, got ${noemaAudit.totalTransBlocks}`,
          );
          assert(
            noemaAudit.p1EmText === '分布式主体能动性' &&
              noemaAudit.p1LinkText === '行星公共域',
            `Expected live <em>分布式主体能动性</em> & <a>行星公共域</a> in dropcap paragraph, got em="${noemaAudit.p1EmText}", a="${noemaAudit.p1LinkText}"`,
          );
          assert(
            noemaAudit.p7Batch2Text.includes('分布式主体能动性') &&
              noemaAudit.p8Batch2Text.includes('主体能动性'),
            `Expected Batch 2 paragraphs to lock "agency -> 主体能动性" consistently! p7="${noemaAudit.p7Batch2Text}", p8="${noemaAudit.p8Batch2Text}"`,
          );
          assert(!noemaAudit.rawMaskLeaks, 'Detected raw <xN>/<vN/> tag leak on Noema page!');
          assert(
            mock.stats.preflightRequests >= 1 && mock.stats.prefixCacheHits >= 1,
            `Expected >=1 preflight & >=1 Batch-2 prefix cache hit, got preflight=${mock.stats.preflightRequests}, prefixHits=${mock.stats.prefixCacheHits}`,
          );

          // Also verify Popup SemanticDigest expandable chip shows locked glossary!
          await waitForCondition(
            async () =>
              (await popupPage.locator('[data-testid="cf-digest-chip"]').count()) > 0,
            { timeoutMs: 5000, label: 'Popup SemanticDigest chip visible' },
          );
          await popupPage.locator('[data-testid="cf-digest-chip"]').click();
          const digestPanelText = await popupPage
            .locator('[data-testid="cf-digest-panel"]')
            .innerText();
          assert(
            digestPanelText.includes('agency → 主体能动性'),
            `Expected locked glossary in Popup digest panel, got "${digestPanelText}"`,
          );
          assert(
            noemaErrors.pageErrors.length === 0,
            `Noema pageErrors: ${noemaErrors.pageErrors.join(' | ')}`,
          );

          return `blocks=${noemaAudit.totalTransBlocks}, expert="${noemaAudit.pillExpert}", preflight=1, prefixCacheHits=${mock.stats.prefixCacheHits}, ambientVideo=untouched`;
        } finally {
          await popupPage.close().catch(() => {});
          await noemaPage.close().catch(() => {});
        }
      },
    );

    // --------------------------------------------------------
    // Check 9: Technical Engineering Article (/tech-docs) under Strict HTTP CSP Trusted Types
    // --------------------------------------------------------
    await runCheck(
      'Check 9: Tech Docs (/tech-docs) under Strict CSP require-trusted-types-for \'script\' (live <a>, <code>, .katex, untouched <pre>)',
      async () => {
        const techPage = await context.newPage();
        const techErrors = attachErrorCollector(techPage);

        try {
          await techPage.setViewportSize({ width: 1280, height: 900 });
          await techPage.goto(`${mock.origin}/tech-docs`, {
            waitUntil: 'domcontentloaded',
          });
          await techPage.waitForSelector('#tech-article', { timeout: 10000 });
          await techPage.waitForTimeout(250);

          // Prove Chromium's Blink engine is genuinely enforcing require-trusted-types-for 'script'!
          const cspEnforced = await techPage.evaluate(() => {
            try {
              const probe = document.createElement('div');
              probe.innerHTML = '<span>blocked</span>';
              return false;
            } catch (err) {
              return /TrustedHTML/i.test(String(err));
            }
          });
          assert(
            cspEnforced,
            'Expected HTTP Content-Security-Policy require-trusted-types-for \'script\' to block raw innerHTML!',
          );
          // Clear the intentional probe's console report so any subsequent TrustedHTML violation from extension code is caught!
          techErrors.trustedTypeErrors.length = 0;
          techErrors.consoleErrors.length = 0;
          techErrors.pageErrors.length = 0;

          const tabId = await findChromeTabIdByUrl(helperExtPage, `${mock.origin}/tech-docs`);
          assert(typeof tabId === 'number', 'Could not resolve /tech-docs tabId');

          const startRes = await sendBgMessage(helperExtPage, {
            type: 'TOGGLE_TAB_TRANSLATE',
            tabId,
            forceAction: 'start',
          });
          assert(startRes?.ok, `TOGGLE_TAB_TRANSLATE failed on /tech-docs: ${JSON.stringify(startRes)}`);

          await waitForCondition(
            async () => {
              const phase = await techPage
                .locator('[data-testid="cf-web-status-pill"]')
                .getAttribute('data-phase')
                .catch(() => '');
              return phase === 'ready';
            },
            { timeoutMs: 15000, label: 'Tech docs translation phase=ready' },
          );

          const techAudit = await techPage.evaluate(() => {
            const pillExpert =
              document.querySelector('[data-testid="cf-web-pill-expert"]')?.textContent?.trim() || '';
            const p1Trans = document.querySelector('#tech-p1 > font.cf-web-trans');
            const liveAnchor = p1Trans?.querySelector('a[href="#spec"]');
            const liveCode = p1Trans?.querySelector('code');
            const liveKatex = p1Trans?.querySelector('.katex');

            const preBlock = document.getElementById('tech-code-block');
            const preTransCount = preBlock ? preBlock.querySelectorAll('.cf-web-trans').length : -1;
            const preText = preBlock?.textContent || '';

            const bodyText = document.body.innerText;
            const rawTagLeaks = bodyText.match(/<\/?(?:x|v)\d+\s*\/?>/gi) || [];

            return {
              pillExpert,
              hasLiveAnchor: Boolean(liveAnchor),
              anchorHref: liveAnchor?.getAttribute('href') || '',
              anchorText: liveAnchor?.textContent?.trim() || '',
              hasLiveCode: Boolean(liveCode),
              codeText: liveCode?.textContent?.trim() || '',
              hasLiveKatex: Boolean(liveKatex),
              katexText: liveKatex?.textContent?.replace(/\s+/g, '') || '',
              preTransCount,
              preUntouched:
                preTransCount === 0 &&
                preText.includes('const [optimisticState, addOptimistic] = useOptimistic'),
              rawTagLeaks,
            };
          });

          assert(
            techAudit.pillExpert === 'AI 精翻 · 编程技术',
            `Expected auto-route "AI 精翻 · 编程技术", got "${techAudit.pillExpert}"`,
          );
          assert(
            techAudit.hasLiveAnchor &&
              techAudit.anchorHref === '#spec' &&
              techAudit.anchorText.includes('W3C Trusted Types'),
            `Live <a href="#spec"> lost in translated block: ${JSON.stringify(techAudit)}`,
          );
          assert(
            techAudit.hasLiveCode && techAudit.codeText === 'useOptimistic()',
            `Live inline <code>useOptimistic()</code> lost: ${JSON.stringify(techAudit)}`,
          );
          assert(
            techAudit.hasLiveKatex && techAudit.katexText.includes('E=mc2'),
            `Live .katex formula island lost: ${JSON.stringify(techAudit)}`,
          );
          assert(
            techAudit.preUntouched,
            `<pre><code> block was unexpectedly modified! ${JSON.stringify(techAudit)}`,
          );
          assert(
            techAudit.rawTagLeaks.length === 0,
            `Raw <xN>/<vN/> tag leaks found: ${techAudit.rawTagLeaks.join(', ')}`,
          );
          assert(
            techErrors.trustedTypeErrors.length === 0 && techErrors.pageErrors.length === 0,
            `Trusted Types / page errors on /tech-docs: ${[
              ...techErrors.trustedTypeErrors,
              ...techErrors.pageErrors,
            ].join(' | ')}`,
          );

          return `CSP TrustedHTML enforced=true, expert="${techAudit.pillExpert}", live <a>+<code>+.katex intact, <pre> untouched, TT errors=0`;
        } finally {
          await techPage.close().catch(() => {});
        }
      },
    );

    // --------------------------------------------------------
    // Check 10: Display Modes & 4 Visual Themes + Alt+A Clean DOM Restoration
    // --------------------------------------------------------
    await runCheck(
      'Check 10: Display Modes (双语对照 <-> 仅看译文), 4 Visual Themes & Alt+A 100% Clean DOM Restoration',
      async () => {
        const page = await context.newPage();
        const popupPage = await context.newPage();
        const errors = attachErrorCollector(page);

        try {
          const url = `${mock.origin}/simple-article?v=modes`;
          await page.goto(url, { waitUntil: 'domcontentloaded' });
          await page.waitForSelector('#simple-article', { timeout: 10000 });
          await page.waitForTimeout(250);

          const originalSnapshot = await page.evaluate(() => {
            return {
              p1Html: document.getElementById('simple-p1')?.innerHTML || '',
              p2Html: document.getElementById('simple-p2')?.innerHTML || '',
              p3Html: document.getElementById('simple-p3')?.innerHTML || '',
            };
          });

          const tabId = await findChromeTabIdByUrl(helperExtPage, url);
          await popupPage.setViewportSize({ width: 348, height: 520 });
          await popupPage.goto(
            `chrome-extension://${extensionId}/popup.html?tabId=${tabId}`,
            { waitUntil: 'domcontentloaded' },
          );
          await popupPage.waitForSelector('[data-testid="cf-translate-btn"]', { timeout: 10000 });
          await popupPage.locator('[data-testid="cf-translate-btn"]').click();

          await waitForCondition(
            async () =>
              (await page
                .locator('[data-testid="cf-web-status-pill"]')
                .getAttribute('data-phase')
                .catch(() => '')) === 'ready',
            { timeoutMs: 12000, label: 'modes article phase=ready' },
          );

          // Verify all 4 themes apply distinct computed styles to font.cf-web-trans
          const checkThemeStyle = async (themeId) => {
            await popupPage.locator(`[data-testid="cf-theme-${themeId}"]`).click();
            await page.waitForTimeout(120);
            return page.evaluate(() => {
              const trans = document.querySelector('#simple-p1 > font.cf-web-trans');
              const cs = getComputedStyle(trans);
              return {
                attr: document.documentElement.getAttribute('data-cf-theme'),
                borderLeftWidth: cs.borderLeftWidth,
                borderBottomStyle: cs.borderBottomStyle,
                filter: cs.filter,
              };
            });
          };

          const cleanStyle = await checkThemeStyle('immersive-clean');
          assert(
            cleanStyle.attr === 'immersive-clean' && cleanStyle.borderLeftWidth === '0px',
            `immersive-clean theme mismatch: ${JSON.stringify(cleanStyle)}`,
          );

          const dashedStyle = await checkThemeStyle('dashed-underline');
          assert(
            dashedStyle.attr === 'dashed-underline' && dashedStyle.borderBottomStyle === 'dashed',
            `dashed-underline theme mismatch: ${JSON.stringify(dashedStyle)}`,
          );

          const blurStyle = await checkThemeStyle('learning-blur');
          assert(
            blurStyle.attr === 'learning-blur' && /blur\(/i.test(blurStyle.filter),
            `learning-blur theme mismatch: ${JSON.stringify(blurStyle)}`,
          );

          const classicStyle = await checkThemeStyle('classic-line');
          assert(
            classicStyle.attr === 'classic-line' && classicStyle.borderLeftWidth === '3px',
            `classic-line theme mismatch: ${JSON.stringify(classicStyle)}`,
          );

          // Switch to 仅看译文 (translation-only)
          await popupPage.locator('[data-testid="cf-mode-trans-only"]').click();
          await page.waitForTimeout(120);
          const transOnlyStyle = await page.evaluate(() => {
            const p1 = document.getElementById('simple-p1');
            const trans = p1.querySelector('font.cf-web-trans');
            return {
              modeAttr: document.documentElement.getAttribute('data-cf-mode'),
              hostFontSize: getComputedStyle(p1).fontSize,
              transFontSize: getComputedStyle(trans).fontSize,
            };
          });
          assert(
            transOnlyStyle.modeAttr === 'translation-only' &&
              transOnlyStyle.hostFontSize === '0px' &&
              Number.parseFloat(transOnlyStyle.transFontSize) >= 15,
            `translation-only mode CSS failed: ${JSON.stringify(transOnlyStyle)}`,
          );

          // Switch back to 双语对照
          await popupPage.locator('[data-testid="cf-mode-bilingual"]').click();
          await page.waitForTimeout(100);

          // Press Alt+A on the webpage to restore 100% original DOM!
          await page.bringToFront();
          await page.keyboard.press('Alt+KeyA');

          const restored = await waitForCondition(
            async () => {
              return page.evaluate(() => {
                const injected = document.querySelectorAll('[data-cf-injected]').length;
                const marked = document.querySelectorAll('[data-cf-translated]').length;
                if (injected !== 0 || marked !== 0) return null;
                return {
                  modeAttr: document.documentElement.getAttribute('data-cf-mode'),
                  themeAttr: document.documentElement.getAttribute('data-cf-theme'),
                  p1Html: document.getElementById('simple-p1')?.innerHTML || '',
                  p2Html: document.getElementById('simple-p2')?.innerHTML || '',
                  p3Html: document.getElementById('simple-p3')?.innerHTML || '',
                };
              });
            },
            { timeoutMs: 5000, label: 'Alt+A clean DOM restoration' },
          );

          assert(
            restored.modeAttr === null &&
              restored.themeAttr === null &&
              restored.p1Html === originalSnapshot.p1Html &&
              restored.p2Html === originalSnapshot.p2Html &&
              restored.p3Html === originalSnapshot.p3Html,
            'Original paragraph DOM was not 100% restored identically after Alt+A!',
          );
          assert(errors.pageErrors.length === 0, `Page errors: ${errors.pageErrors.join(' | ')}`);

          return '4 visual themes + 双语/仅译文 verified, Alt+A restored 100% byte-identical DOM';
        } finally {
          await popupPage.close().catch(() => {});
          await page.close().catch(() => {});
        }
      },
    );

    // --------------------------------------------------------
    // Check 11: Persistent IndexedDB Paragraph Cache Instant Hit (0 LLM calls on reload + re-translate!)
    // --------------------------------------------------------
    await runCheck(
      'Check 11: Persistent IndexedDB Paragraph & Digest Cache Hit (0 LLM calls on page reload + re-translate)',
      async () => {
        const cachePage = await context.newPage();
        try {
          const url = `${mock.origin}/simple-article?v=modes`;
          await cachePage.goto(url, { waitUntil: 'domcontentloaded' });
          await cachePage.waitForSelector('#simple-article', { timeout: 10000 });
          await cachePage.waitForTimeout(250);

          // Reload page to wipe content-script in-memory Map, forcing IndexedDB lookup in background!
          await cachePage.reload({ waitUntil: 'domcontentloaded' });
          await cachePage.waitForSelector('#simple-article', { timeout: 10000 });
          await cachePage.waitForTimeout(250);

          const tabId = await findChromeTabIdByUrl(helperExtPage, url);
          const llmBefore = mock.stats.totalLlmRequests;
          const startedAt = Date.now();

          const res = await sendBgMessage(helperExtPage, {
            type: 'TOGGLE_TAB_TRANSLATE',
            tabId,
            forceAction: 'start',
          });
          assert(res?.ok, `TOGGLE_TAB_TRANSLATE failed: ${JSON.stringify(res)}`);

          await waitForCondition(
            async () =>
              (await cachePage
                .locator('[data-testid="cf-web-status-pill"]')
                .getAttribute('data-phase')
                .catch(() => '')) === 'ready',
            { timeoutMs: 8000, intervalMs: 40, label: 'cached re-translate ready' },
          );

          const elapsedMs = Date.now() - startedAt;
          const llmAfter = mock.stats.totalLlmRequests;
          const blockCount = await cachePage
            .locator('font.cf-web-trans[data-cf-injected="1"]')
            .count();
          const cacheStatsRes = await sendBgMessage(helperExtPage, { type: 'GET_CACHE_STATS' });

          assert(blockCount >= 4, `Expected >= 4 cached translated blocks, got ${blockCount}`);
          assert(
            llmAfter === llmBefore,
            `Expected 0 LLM API calls on IndexedDB cache hit, but made ${llmAfter - llmBefore} request(s)!`,
          );
          assert(
            cacheStatsRes?.ok && cacheStatsRes.data.entryCount >= 4 && cacheStatsRes.data.hitCount >= 4,
            `Expected IndexedDB CacheStats hitCount >= 4, got ${JSON.stringify(cacheStatsRes)}`,
          );

          return `0 LLM calls (${elapsedMs}ms), blocks=${blockCount}, IDB entries=${cacheStatsRes.data.entryCount}, hits=${cacheStatsRes.data.hitCount}`;
        } finally {
          await cachePage.close().catch(() => {});
        }
      },
    );

    // --------------------------------------------------------
    // Check 12: Multilingual Non-English Source (/article-fr-ja French + Japanese + RTL Arabic dir="auto")
    // --------------------------------------------------------
    await runCheck(
      'Check 12: Multilingual Non-English Source (/article-fr-ja French accented + Japanese -> zh-CN & RTL Arabic dir="auto")',
      async () => {
        const mlPage = await context.newPage();
        try {
          const url = `${mock.origin}/article-fr-ja`;
          await mlPage.goto(url, { waitUntil: 'domcontentloaded' });
          await mlPage.waitForSelector('#fr-ja-article', { timeout: 10000 });
          await mlPage.waitForTimeout(250);

          const tabId = await findChromeTabIdByUrl(helperExtPage, url);

          // Step A: French + Japanese -> Simplified Chinese (zh-CN)
          await sendBgMessage(helperExtPage, {
            type: 'TOGGLE_TAB_TRANSLATE',
            tabId,
            forceAction: 'start',
          });
          await waitForCondition(
            async () =>
              (await mlPage
                .locator('[data-testid="cf-web-status-pill"]')
                .getAttribute('data-phase')
                .catch(() => '')) === 'ready',
            { timeoutMs: 12000, label: 'FR+JA -> zh-CN ready' },
          );

          const zhResult = await mlPage.evaluate(() => ({
            frTrans: document.querySelector('#fr-p1 > font.cf-web-trans')?.textContent?.trim() || '',
            jaTrans: document.querySelector('#ja-p1 > font.cf-web-trans')?.textContent?.trim() || '',
          }));
          assert(
            zhResult.frTrans.includes('全局语义理解') && zhResult.jaTrans.includes('AI 精翻引擎'),
            `FR/JA -> zh-CN translation unexpected: ${JSON.stringify(zhResult)}`,
          );

          // Step B: Switch targetLang to RTL Arabic ('ar') and re-translate!
          await sendBgMessage(helperExtPage, {
            type: 'TOGGLE_TAB_TRANSLATE',
            tabId,
            forceAction: 'restore',
          });
          await sendBgMessage(helperExtPage, {
            type: 'UPDATE_SETTINGS',
            patch: { translation: { targetLang: 'ar' } },
          });

          await sendBgMessage(helperExtPage, {
            type: 'TOGGLE_TAB_TRANSLATE',
            tabId,
            forceAction: 'start',
          });
          await waitForCondition(
            async () =>
              (await mlPage
                .locator('[data-testid="cf-web-status-pill"]')
                .getAttribute('data-phase')
                .catch(() => '')) === 'ready',
            { timeoutMs: 12000, label: 'FR+JA -> RTL Arabic ready' },
          );

          const arAudit = await mlPage.evaluate(() => {
            const frAr = document.querySelector('#fr-p1 > font.cf-web-trans');
            const cs = frAr ? getComputedStyle(frAr) : null;
            return {
              text: frAr?.textContent?.trim() || '',
              dir: frAr?.getAttribute('dir') || '',
              rtlFlag: frAr?.getAttribute('data-cf-rtl') || '',
              textAlign: cs?.textAlign || '',
              borderRightWidth: cs?.borderRightWidth || '',
            };
          });

          assert(
            /[\u0600-\u06FF]/.test(arAudit.text) &&
              arAudit.dir === 'auto' &&
              arAudit.rtlFlag === '1' &&
              arAudit.textAlign === 'right' &&
              arAudit.borderRightWidth === '3px',
            `RTL Arabic rendering failed: ${JSON.stringify(arAudit)}`,
          );

          return `FR+JA->zh-CN OK, FR+JA->Arabic RTL (dir="${arAudit.dir}", data-cf-rtl="1", textAlign="${arAudit.textAlign}", borderRight="${arAudit.borderRightWidth}")`;
        } finally {
          await sendBgMessage(helperExtPage, {
            type: 'UPDATE_SETTINGS',
            patch: { translation: { targetLang: 'zh-CN' } },
          }).catch(() => {});
          await mlPage.close().catch(() => {});
        }
      },
    );

    // --------------------------------------------------------
    // Check 13: Custom AI Expert Creation in Options (options.html) & URL Wildcard Auto-Routing
    // --------------------------------------------------------
    await runCheck(
      'Check 13: Custom AI Expert Creation in options.html & URL Wildcard Auto-Routing (/custom-expert-doc*)',
      async () => {
        const optPage = await context.newPage();
        const customDocPage = await context.newPage();

        try {
          await optPage.setViewportSize({ width: 1280, height: 900 });
          await optPage.goto(`chrome-extension://${extensionId}/options.html?tab=experts`, {
            waitUntil: 'domcontentloaded',
          });
          await optPage.waitForSelector('[data-testid="cf-custom-expert-name"]', {
            timeout: 10000,
          });

          await optPage
            .locator('[data-testid="cf-custom-expert-name"]')
            .fill('量子生物光子专家');
          await optPage
            .locator('[data-testid="cf-custom-expert-badge"]')
            .fill('量子光子');
          await optPage
            .locator('[data-testid="cf-custom-expert-urls"]')
            .fill('/custom-expert-doc*');
          await optPage
            .locator('[data-testid="cf-custom-expert-prompt"]')
            .fill(
              '你是量子生物光子学派首席译者（biophotonic-custom），请严格遵循量子光学学术术语规范。',
            );
          await optPage.locator('[data-testid="cf-save-custom-expert-btn"]').click();
          await optPage.waitForTimeout(200);

          const updatedSettings = await sendBgMessage(helperExtPage, { type: 'GET_SETTINGS' });
          assert(
            updatedSettings?.ok &&
              updatedSettings.data.refine.expertId === 'auto' &&
              updatedSettings.data.refine.customExperts.some((c) => c.badge === '量子光子'),
            `Custom expert was not saved in settings: ${JSON.stringify(updatedSettings?.data?.refine)}`,
          );

          // Navigate to /custom-expert-doc and verify automatic routing under expertId='auto'
          const docUrl = `${mock.origin}/custom-expert-doc`;
          await customDocPage.goto(docUrl, { waitUntil: 'domcontentloaded' });
          await customDocPage.waitForSelector('#custom-article', { timeout: 10000 });
          await customDocPage.waitForTimeout(250);

          const tabId = await findChromeTabIdByUrl(helperExtPage, docUrl);
          await sendBgMessage(helperExtPage, {
            type: 'TOGGLE_TAB_TRANSLATE',
            tabId,
            forceAction: 'start',
          });

          await waitForCondition(
            async () =>
              (await customDocPage
                .locator('[data-testid="cf-web-status-pill"]')
                .getAttribute('data-phase')
                .catch(() => '')) === 'ready',
            { timeoutMs: 12000, label: 'custom expert doc phase=ready' },
          );

          const customAudit = await customDocPage.evaluate(() => ({
            pillExpert:
              document.querySelector('[data-testid="cf-web-pill-expert"]')?.textContent?.trim() || '',
            p1Trans:
              document.querySelector('#custom-p1 > font.cf-web-trans')?.textContent?.trim() || '',
          }));

          assert(
            customAudit.pillExpert === 'AI 精翻 · 量子光子',
            `Expected URL wildcard auto-route to "AI 精翻 · 量子光子", got "${customAudit.pillExpert}"`,
          );
          assert(
            customAudit.p1Trans.includes('【光子专家精译】'),
            `Expected custom expert systemPrompt to govern LLM translation, got "${customAudit.p1Trans}"`,
          );

          return `saved custom expert "量子生物光子专家" (/custom-expert-doc*), auto-routed -> "${customAudit.pillExpert}"`;
        } finally {
          await customDocPage.close().catch(() => {});
          await optPage.close().catch(() => {});
        }
      },
    );

    // --------------------------------------------------------
    // Check 14: Right-Edge Floating Ball (译) & Mouse Selection Quick-Translate Popover
    // --------------------------------------------------------
    await runCheck(
      'Check 14: Right-Edge Floating Ball (译) Toggle & Mouse Selection Contextual Quick-Translate Popover',
      async () => {
        const selPage = await context.newPage();
        const errors = attachErrorCollector(selPage);
        try {
          await selPage.setViewportSize({ width: 1280, height: 860 });
          const url = `${mock.origin}/simple-article?v=float-select`;
          await selPage.goto(url, { waitUntil: 'domcontentloaded' });
          await selPage.waitForSelector('[data-testid="cf-web-float-ball"]', { timeout: 10000 });

          // 1. Verify Floating Ball position near right viewport edge
          const ballGeo = await selPage.evaluate(() => {
            const ball = document.querySelector('[data-testid="cf-web-float-ball"]');
            const r = ball.getBoundingClientRect();
            return {
              text: ball.textContent?.trim() || '',
              rightGap: window.innerWidth - r.right,
              width: Math.round(r.width),
              height: Math.round(r.height),
            };
          });
          assert(
            ballGeo.text === '译' && ballGeo.rightGap >= 0 && ballGeo.rightGap <= 36,
            `Floating ball geometry unexpected: ${JSON.stringify(ballGeo)}`,
          );

          // 2. Programmatically select "terminological precision" inside #simple-p2 and fire mouseup
          await selPage.evaluate(() => {
            const strong = document.getElementById('simple-strong');
            const range = document.createRange();
            range.selectNodeContents(strong);
            const sel = window.getSelection();
            sel.removeAllRanges();
            sel.addRange(range);
            const rect = strong.getBoundingClientRect();
            strong.dispatchEvent(
              new MouseEvent('mouseup', {
                bubbles: true,
                clientX: rect.right,
                clientY: rect.bottom,
              }),
            );
          });

          const triggerBtn = selPage.locator('[data-testid="cf-web-selection-trigger"]');
          await triggerBtn.waitFor({ state: 'visible', timeout: 5000 });
          await triggerBtn.click();

          const popResult = selPage.locator('[data-testid="cf-web-selection-result"]');
          await popResult.waitFor({ state: 'visible', timeout: 6000 });
          const translatedSelection = await waitForCondition(
            async () => {
              const txt = (await popResult.innerText()).trim();
              return txt && !txt.includes('正在结合全文语境') ? txt : null;
            },
            { timeoutMs: 8000, label: 'selection translation text' },
          );
          assert(
            translatedSelection.includes('术语精确性'),
            `Expected contextual selection translation "术语精确性", got "${translatedSelection}"`,
          );

          // 3. Click Right-Edge Floating Ball (译) to toggle full-page translation ON, then click × on status pill to restore
          await selPage.locator('[data-testid="cf-web-float-ball"]').click();
          await waitForCondition(
            async () =>
              (await selPage
                .locator('[data-testid="cf-web-status-pill"]')
                .getAttribute('data-phase')
                .catch(() => '')) === 'ready',
            { timeoutMs: 12000, label: 'floating ball triggered translation ready' },
          );
          const activeAttr = await selPage
            .locator('[data-testid="cf-web-float-ball"]')
            .getAttribute('data-active');
          assert(activeAttr === '1', `Expected floating ball data-active="1", got "${activeAttr}"`);

          await selPage.locator('[data-testid="cf-web-pill-restore"]').click();
          await waitForCondition(
            async () =>
              (await selPage.locator('font.cf-web-trans[data-cf-injected="1"]').count()) === 0,
            { timeoutMs: 5000, label: 'status pill 还原 button restores DOM' },
          );
          assert(errors.pageErrors.length === 0, `Page errors: ${errors.pageErrors.join(' | ')}`);

          return `floatBall="译" (rightGap=${Math.round(ballGeo.rightGap)}px), selectionPopover="${translatedSelection}", pill [还原] restored DOM`;
        } finally {
          await selPage.close().catch(() => {});
        }
      },
    );

    // --------------------------------------------------------
    // Check 15: Domain Auto-Translate Whitelist (在此网站自动精翻)
    // --------------------------------------------------------
    await runCheck(
      'Check 15: Domain Auto-Translate Whitelist (在此网站自动精翻) auto-translates newly opened pages',
      async () => {
        const seedTab = await context.newPage();
        const popupPage = await context.newPage();
        let autoTab = null;

        try {
          const seedUrl = `${mock.origin}/simple-article?v=seed-domain`;
          await seedTab.goto(seedUrl, { waitUntil: 'domcontentloaded' });
          await seedTab.waitForTimeout(250);
          const seedTabId = await findChromeTabIdByUrl(helperExtPage, seedUrl);

          await popupPage.setViewportSize({ width: 348, height: 520 });
          await popupPage.goto(
            `chrome-extension://${extensionId}/popup.html?tabId=${seedTabId}`,
            { waitUntil: 'domcontentloaded' },
          );
          await popupPage.waitForSelector('[data-testid="cf-auto-domain-toggle"]', {
            timeout: 10000,
          });

          // Toggle 在此网站自动精翻 ON
          await popupPage.locator('[data-testid="cf-auto-domain-toggle"]').click();
          await popupPage.waitForTimeout(200);

          const checkSettings = await sendBgMessage(helperExtPage, { type: 'GET_SETTINGS' });
          assert(
            checkSettings?.ok &&
              checkSettings.data.translation.autoTranslateDomains.includes('127.0.0.1'),
            `Expected 127.0.0.1 in autoTranslateDomains, got ${JSON.stringify(checkSettings?.data?.translation?.autoTranslateDomains)}`,
          );

          // Open a brand-new tab on 127.0.0.1 WITHOUT clicking translate — it must auto-translate!
          autoTab = await context.newPage();
          await autoTab.goto(`${mock.origin}/simple-article?v=auto-triggered`, {
            waitUntil: 'domcontentloaded',
          });

          await waitForCondition(
            async () => {
              const phase = await autoTab
                .locator('[data-testid="cf-web-status-pill"]')
                .getAttribute('data-phase')
                .catch(() => '');
              const cnt = await autoTab
                .locator('font.cf-web-trans[data-cf-injected="1"]')
                .count();
              return phase === 'ready' && cnt >= 4 ? cnt : false;
            },
            { timeoutMs: 12000, label: 'whitelisted domain auto-translation ready' },
          );

          // Turn whitelist OFF cleanly for Check 16
          await popupPage.locator('[data-testid="cf-auto-domain-toggle"]').click();
          await popupPage.waitForTimeout(150);

          return '127.0.0.1 whitelisted via Popup -> new tab auto-translated to phase=ready (4 blocks)';
        } finally {
          if (autoTab) await autoTab.close().catch(() => {});
          await popupPage.close().catch(() => {});
          await seedTab.close().catch(() => {});
          await sendBgMessage(helperExtPage, {
            type: 'UPDATE_SETTINGS',
            patch: { translation: { autoTranslateDomains: [] } },
          }).catch(() => {});
        }
      },
    );

    // --------------------------------------------------------
    // Check 16: Friendly Error Feedback When API Key Invalid (401 -> clear Chinese message in status pill & Popup, 0 uncaught rejection)
    // --------------------------------------------------------
    await runCheck(
      'Check 16: Friendly 401 Invalid API Key Error Feedback in Status Pill & Popup (0 uncaught pageerror)',
      async () => {
        await sendBgMessage(helperExtPage, { type: 'CLEAR_CACHE' });
        const cur = await sendBgMessage(helperExtPage, { type: 'GET_SETTINGS' });
        assert(cur?.ok, 'GET_SETTINGS failed');
        const badProfiles = cur.data.llm.profiles.map((p) =>
          p.id === cur.data.llm.activeProfileId ? { ...p, apiKey: 'sk-bad' } : p,
        );
        await sendBgMessage(helperExtPage, {
          type: 'UPDATE_SETTINGS',
          patch: { llm: { profiles: badProfiles } },
        });

        const errPage = await context.newPage();
        const popupPage = await context.newPage();
        const pageCollector = attachErrorCollector(errPage);
        const popupCollector = attachErrorCollector(popupPage);
        const authBefore = mock.stats.llmAuthErrors;

        try {
          const url = `${mock.origin}/simple-article?v=err401`;
          await errPage.goto(url, { waitUntil: 'domcontentloaded' });
          await errPage.waitForSelector('#simple-article', { timeout: 10000 });
          await errPage.waitForTimeout(250);

          const tabId = await findChromeTabIdByUrl(helperExtPage, url);
          await popupPage.setViewportSize({ width: 348, height: 520 });
          await popupPage.goto(
            `chrome-extension://${extensionId}/popup.html?tabId=${tabId}`,
            { waitUntil: 'domcontentloaded' },
          );
          await popupPage.waitForSelector('[data-testid="cf-translate-btn"]', { timeout: 10000 });
          await popupPage.locator('[data-testid="cf-translate-btn"]').click();

          await waitForCondition(() => mock.stats.llmAuthErrors > authBefore, {
            timeoutMs: 10000,
            label: 'mock LLM 401 auth error',
          });

          // Verify webpage status pill switches to data-phase="error" with clear Chinese error message
          const pillErrorText = await waitForCondition(
            async () => {
              const pill = errPage.locator('[data-testid="cf-web-status-pill"]');
              const phase = await pill.getAttribute('data-phase').catch(() => '');
              if (phase !== 'error') return null;
              return (
                await errPage.locator('[data-testid="cf-web-pill-status"]').innerText()
              ).trim();
            },
            { timeoutMs: 10000, label: 'status pill error state' },
          );

          // Verify Popup also renders friendly Chinese error alert ([data-testid="cf-popup-error"])
          const popupErrorText = await waitForCondition(
            async () => {
              const alertEl = popupPage.locator('[data-testid="cf-popup-error"]');
              if (!(await alertEl.isVisible().catch(() => false))) return null;
              return (await alertEl.innerText()).trim();
            },
            { timeoutMs: 10000, label: 'Popup cf-popup-error alert' },
          );

          assert(
            /[\u4e00-\u9fff]{3,}/.test(pillErrorText) &&
              /密钥|API\s*Key|认证|无效|过期|权限|401/i.test(pillErrorText),
            `Status pill 401 message unclear: "${pillErrorText}"`,
          );
          assert(
            /[\u4e00-\u9fff]{3,}/.test(popupErrorText) &&
              /密钥|API\s*Key|认证|无效|过期|权限|401/i.test(popupErrorText),
            `Popup 401 message unclear: "${popupErrorText}"`,
          );
          assert(
            pageCollector.pageErrors.length === 0 && popupCollector.pageErrors.length === 0,
            `Uncaught pageerror during 401 error flow: ${[
              ...pageCollector.pageErrors,
              ...popupCollector.pageErrors,
            ].join(' | ')}`,
          );

          return `401s=+${mock.stats.llmAuthErrors - authBefore}, pill="${pillErrorText.slice(0, 38)}", popup="${popupErrorText.slice(0, 38)}", pageErrors=0`;
        } finally {
          await popupPage.close().catch(() => {});
          await errPage.close().catch(() => {});
          // Restore valid mock BYOK API key & deterministic dictionary override for Checks 17–20
          await sendBgMessage(helperExtPage, {
            type: 'UPDATE_SETTINGS',
            patch: {
              llm: { profiles: cur.data.llm.profiles },
              dictionary: {
                enabled: true,
                triggerMode: 'click',
                autoSaveToWordbook: true,
                aiContextEnrich: true,
                apiBaseUrlOverride: `${mock.origin}/dict`,
              },
            },
          }).catch(() => {});
        }
      },
    );

    // --------------------------------------------------------
    // Check 17: Zero-Occlusion Bottom-Right Auto-Collapsing Micro-HUD
    // --------------------------------------------------------
    await runCheck(
      'Check 17: Zero-Occlusion Bottom-Right Auto-Collapsing Micro-HUD (bottom-right geometry, ~2.0s auto-collapse, float-ball peek, × keeps DOM intact)',
      async () => {
        const hudPage = await context.newPage();
        const hudErrors = attachErrorCollector(hudPage);
        try {
          await hudPage.setViewportSize({ width: 1280, height: 860 });
          const url = `${mock.origin}/simple-article?v=micro-hud`;
          await hudPage.goto(url, { waitUntil: 'domcontentloaded' });
          await hudPage.waitForSelector('#simple-article', { timeout: 10000 });
          await hudPage.waitForTimeout(200);

          const tabId = await findChromeTabIdByUrl(helperExtPage, url);
          assert(typeof tabId === 'number', 'Could not resolve /simple-article?v=micro-hud tabId');

          const toggleRes = await sendBgMessage(helperExtPage, {
            type: 'TOGGLE_TAB_TRANSLATE',
            tabId,
            forceAction: 'start',
          });
          assert(toggleRes?.ok, `TOGGLE_TAB_TRANSLATE failed: ${JSON.stringify(toggleRes)}`);

          await waitForCondition(
            async () =>
              (await hudPage
                .locator('[data-testid="cf-web-status-pill"]')
                .getAttribute('data-phase')
                .catch(() => '')) === 'ready',
            { timeoutMs: 12000, intervalMs: 50, label: 'micro-hud phase=ready' },
          );

          // 1. Verify status pill sits at bottom-right (NOT top-right header!)
          const pillGeo = await hudPage.evaluate(() => {
            const pill = document.querySelector('[data-testid="cf-web-status-pill"]');
            const rect = pill.getBoundingClientRect();
            return {
              top: Math.round(rect.top),
              bottom: Math.round(rect.bottom),
              left: Math.round(rect.left),
              right: Math.round(rect.right),
              vw: window.innerWidth,
              vh: window.innerHeight,
              transCount: document.querySelectorAll('font.cf-web-trans[data-cf-injected="1"]').length,
            };
          });
          assert(
            pillGeo.bottom >= pillGeo.vh - 60 &&
              pillGeo.right >= pillGeo.vw - 60 &&
              pillGeo.top > pillGeo.vh - 120,
            `Expected status pill at bottom-right (bottom >= vh-60), got ${JSON.stringify(pillGeo)}`,
          );
          assert(
            pillGeo.transCount >= 4,
            `Expected >= 4 translated blocks before auto-collapse, got ${pillGeo.transCount}`,
          );

          // 2. Verify ~2.0-2.4s after phase="ready", data-collapsed="1" is applied and opacity === '0', pointerEvents === 'none'
          const collapsedState = await waitForCondition(
            async () => {
              return hudPage.evaluate(() => {
                const pill = document.querySelector('[data-testid="cf-web-status-pill"]');
                if (!pill) return null;
                const collapsed = pill.getAttribute('data-collapsed');
                const cs = getComputedStyle(pill);
                if (collapsed === '1' && cs.opacity === '0' && cs.pointerEvents === 'none') {
                  return {
                    collapsed,
                    opacity: cs.opacity,
                    pointerEvents: cs.pointerEvents,
                  };
                }
                return null;
              });
            },
            { timeoutMs: 4200, intervalMs: 80, label: 'status pill auto-collapse opacity=0' },
          );
          assert(
            collapsedState.opacity === '0' && collapsedState.pointerEvents === 'none',
            `Expected collapsed pill opacity=0 & pointerEvents=none, got ${JSON.stringify(collapsedState)}`,
          );

          // 3. Hover [data-testid="cf-web-float-ball"] -> verify pill peeks (data-peek="1" & opacity > 0)
          await hudPage.locator('[data-testid="cf-web-float-ball"]').hover();
          const peekState = await waitForCondition(
            async () => {
              return hudPage.evaluate(() => {
                const pill = document.querySelector('[data-testid="cf-web-status-pill"]');
                if (!pill) return null;
                const cs = getComputedStyle(pill);
                const op = Number.parseFloat(cs.opacity);
                if (pill.getAttribute('data-peek') === '1' && op > 0.8) {
                  return {
                    peek: pill.getAttribute('data-peek'),
                    opacity: op,
                    pointerEvents: cs.pointerEvents,
                  };
                }
                return null;
              });
            },
            { timeoutMs: 2500, intervalMs: 60, label: 'float ball hover peek opacity > 0.8' },
          );
          assert(peekState.opacity > 0.8, `Expected peek opacity > 0.8, got ${JSON.stringify(peekState)}`);

          // 4. Click × ([data-testid="cf-web-pill-close"]) -> bubble collapses while translated blocks remain 100% intact!
          await hudPage.locator('[data-testid="cf-web-pill-close"]').click();
          // Move cursor away from pill/floatBall so mouseenter does not re-peek
          await hudPage.mouse.move(120, 120);

          const afterClose = await waitForCondition(
            async () => {
              return hudPage.evaluate(() => {
                const pill = document.querySelector('[data-testid="cf-web-status-pill"]');
                if (!pill) return null;
                const cs = getComputedStyle(pill);
                if (pill.getAttribute('data-collapsed') === '1' && cs.opacity === '0') {
                  return {
                    collapsed: pill.getAttribute('data-collapsed'),
                    opacity: cs.opacity,
                    transCount: document.querySelectorAll('font.cf-web-trans[data-cf-injected="1"]')
                      .length,
                  };
                }
                return null;
              });
            },
            { timeoutMs: 2500, intervalMs: 60, label: 'pill × dismiss collapses bubble' },
          );

          assert(
            afterClose.transCount === pillGeo.transCount && afterClose.transCount >= 4,
            `Clicking × on status pill wiped translations! expected ${pillGeo.transCount}, got ${afterClose.transCount}`,
          );
          assert(hudErrors.pageErrors.length === 0, `HUD pageErrors: ${hudErrors.pageErrors.join(' | ')}`);

          return `bottom=${pillGeo.bottom}/${pillGeo.vh}px, auto-collapsed opacity=0, floatBall peek opacity=${peekState.opacity}, × kept ${afterClose.transCount}/${pillGeo.transCount} translated blocks intact`;
        } finally {
          await hudPage.close().catch(() => {});
        }
      },
    );

    // --------------------------------------------------------
    // Check 18: Surgical Single-Click Word Lookup & Trusted Types Safety
    // --------------------------------------------------------
    await runCheck(
      'Check 18: Surgical Single-Click Word Lookup (±4px hit-box, skips margin & <a href>, IPA+Collins+AI context) & Strict CSP Trusted Types Safety',
      async () => {
        await sendBgMessage(helperExtPage, { type: 'WORDBOOK_CLEAR' });
        await sendBgMessage(helperExtPage, { type: 'CLEAR_CACHE' });

        const noemaPage = await context.newPage();
        const techPage = await context.newPage();
        const noemaErrors = attachErrorCollector(noemaPage);
        const techErrors = attachErrorCollector(techPage);

        try {
          // Part A: /noema-essay with bilingual translation active
          await noemaPage.setViewportSize({ width: 1280, height: 1220 });
          await noemaPage.goto(`${mock.origin}/noema-essay`, { waitUntil: 'domcontentloaded' });
          await noemaPage.waitForSelector('#noema-p1', { timeout: 10000 });
          await noemaPage.waitForTimeout(250);

          const noemaTabId = await findChromeTabIdByUrl(
            helperExtPage,
            `${mock.origin}/noema-essay`,
          );
          assert(typeof noemaTabId === 'number', 'Failed to resolve /noema-essay tabId in Check 18');

          const startNoema = await sendBgMessage(helperExtPage, {
            type: 'TOGGLE_TAB_TRANSLATE',
            tabId: noemaTabId,
            forceAction: 'start',
          });
          assert(startNoema?.ok, `Failed to start Noema translation: ${JSON.stringify(startNoema)}`);

          await waitForCondition(
            async () =>
              (await noemaPage
                .locator('[data-testid="cf-web-status-pill"]')
                .getAttribute('data-phase')
                .catch(() => '')) === 'ready',
            { timeoutMs: 15000, label: 'Check 18 Noema translation ready' },
          );

          // 1) Clicking blank left margin whitespace (x = 8, y = 300) MUST NOT open dictionary card
          await noemaPage.mouse.click(8, 300);
          await noemaPage.waitForTimeout(150);
          assert(
            (await noemaPage.locator('[data-testid="cf-web-dict-card"]').count()) === 0,
            'Clicking blank left margin whitespace (8, 300) unexpectedly opened dictionary card!',
          );

          // 2) Clicking an <a href="#commons-note"> link MUST NOT open dictionary card
          await noemaPage.locator('#noema-link-commons').click();
          await noemaPage.waitForTimeout(150);
          assert(
            (await noemaPage.locator('[data-testid="cf-web-dict-card"]').count()) === 0,
            'Clicking <a href="#commons-note"> link unexpectedly opened dictionary card!',
          );

          // Wait for bottom-right status pill to auto-collapse so screenshot shows 100% zero-occlusion reading canvas
          await waitForCondition(
            async () =>
              noemaPage.evaluate(() => {
                const pill = document.querySelector('[data-testid="cf-web-status-pill"]');
                return pill && getComputedStyle(pill).opacity === '0';
              }),
            { timeoutMs: 4200, intervalMs: 80, label: 'Noema status pill auto-collapsed' },
          );

          // Keep scroll at top (y=0) so NOEMA header masthead + hero + bilingual prose + floating card are all visible
          await noemaPage.evaluate(() => window.scrollTo(0, 0));
          await noemaPage.waitForTimeout(80);

          // 3) Locate exact glyph bounding box of "agency" inside #noema-p1 and single-click its center
          const agencyBox = await locateWordBoundingBox(noemaPage, '#noema-p1', 'agency');
          await noemaPage.mouse.click(agencyBox.cx, agencyBox.cy);

          await noemaPage.waitForSelector('[data-testid="cf-web-dict-card"]', { timeout: 6000 });

          // Wait for both authoritative dictionary senses AND Stage 2 AI contextual meaning ("主体能动性")
          const cardAudit = await waitForCondition(
            async () => {
              return noemaPage.evaluate(() => {
                const card = document.querySelector('[data-testid="cf-web-dict-card"]');
                if (!card) return null;
                const aiEl = card.querySelector('[data-testid="cf-dict-ai-context"]');
                if (!aiEl || aiEl.hasAttribute('data-loading')) return null;
                const aiText = (aiEl.textContent || '').trim();
                if (!aiText.includes('主体能动性')) return null;

                const wordText =
                  card.querySelector('[data-testid="cf-dict-word"]')?.textContent?.trim() || '';
                const ukText =
                  card.querySelector('[data-testid="cf-dict-audio-uk"]')?.textContent?.trim() || '';
                const usText =
                  card.querySelector('[data-testid="cf-dict-audio-us"]')?.textContent?.trim() || '';
                const meaningsText =
                  card.querySelector('[data-testid="cf-dict-meanings"]')?.textContent?.trim() || '';
                const examplesText =
                  card.querySelector('[data-testid="cf-dict-examples"]')?.textContent?.trim() || '';
                const wbBtn = card.querySelector('[data-testid="cf-dict-wordbook-btn"]');
                const starsText = card.querySelector('.cf-dict-stars')?.textContent?.trim() || '';

                return {
                  wordText,
                  ukText,
                  usText,
                  aiText,
                  meaningsText,
                  examplesText,
                  boldCount: card.querySelectorAll('[data-testid="cf-dict-examples"] strong').length,
                  starsText,
                  wbSaved: wbBtn?.getAttribute('data-saved') || '',
                  wbText: wbBtn?.textContent?.trim() || '',
                };
              });
            },
            { timeoutMs: 10000, intervalMs: 80, label: 'Noema agency dictionary card full fast+AI render' },
          );

          assert(cardAudit.wordText === 'agency', `Expected headword "agency", got "${cardAudit.wordText}"`);
          assert(
            cardAudit.ukText.includes('ˈeɪdʒənsi') && cardAudit.usText.includes('ˈeɪdʒənsi'),
            `Expected UK/US IPA /ˈeɪdʒənsi/, got uk="${cardAudit.ukText}", us="${cardAudit.usText}"`,
          );
          assert(
            cardAudit.starsText === '★★★★' &&
              cardAudit.meaningsText.includes('If someone or something has agency') &&
              cardAudit.examplesText.includes('planetary governance') &&
              cardAudit.boldCount >= 1,
            `Expected Collins 4-star bilingual senses & bolded examples, got ${JSON.stringify(cardAudit)}`,
          );
          assert(
            cardAudit.aiText.includes('✦') && cardAudit.aiText.includes('主体能动性'),
            `Expected AI contextual banner with "主体能动性", got "${cardAudit.aiText}"`,
          );
          assert(
            cardAudit.wbSaved === '1' && cardAudit.wbText.includes('★ 已入单词本'),
            `Expected saved wordbook badge on card, got "${cardAudit.wbText}"`,
          );

          // Exercise FETCH_WORD_AUDIO MP3 playback on US audio button
          const audioReqBefore = mock.stats.dictAudioRequests;
          await noemaPage.locator('[data-testid="cf-dict-audio-us"]').click();
          await waitForCondition(() => mock.stats.dictAudioRequests > audioReqBefore, {
            timeoutMs: 4000,
            label: 'FETCH_WORD_AUDIO hit /dict/audio MP3 endpoint',
          });
          await noemaPage.waitForTimeout(220);

          // Part B: /tech-docs under strict HTTP Content-Security-Policy: require-trusted-types-for 'script'
          await techPage.setViewportSize({ width: 1280, height: 900 });
          await techPage.goto(`${mock.origin}/tech-docs`, { waitUntil: 'domcontentloaded' });
          await techPage.waitForSelector('#tech-p1', { timeout: 10000 });
          await techPage.waitForTimeout(250);

          // Clicking inline <code>useOptimistic()</code> MUST NOT open dictionary card
          await techPage.locator('#tech-inline-code').click();
          await techPage.waitForTimeout(140);
          assert(
            (await techPage.locator('[data-testid="cf-web-dict-card"]').count()) === 0,
            'Clicking inline <code> element unexpectedly opened dictionary card!',
          );

          // Single-clicking plain prose word "optimistic" inside #tech-p1 opens dictionary card with 0 TrustedHTML errors!
          const optWordBox = await locateWordBoundingBox(techPage, '#tech-p1', 'optimistic');
          await techPage.mouse.click(optWordBox.cx, optWordBox.cy);

          const techCardWord = await waitForCondition(
            async () => {
              return techPage.evaluate(() => {
                const card = document.querySelector('[data-testid="cf-web-dict-card"]');
                if (!card) return null;
                const aiEl = card.querySelector('[data-testid="cf-dict-ai-context"]');
                if (!aiEl || aiEl.hasAttribute('data-loading')) return null;
                return {
                  word: card.querySelector('[data-testid="cf-dict-word"]')?.textContent?.trim() || '',
                  ai: (aiEl.textContent || '').trim(),
                };
              });
            },
            { timeoutMs: 8000, intervalMs: 80, label: 'Tech docs strict CSP dictionary card' },
          );

          assert(
            techCardWord.word === 'optimistic' && techCardWord.ai.includes('乐观状态更新'),
            `Unexpected /tech-docs dictionary card content: ${JSON.stringify(techCardWord)}`,
          );
          assert(
            noemaErrors.pageErrors.length === 0 &&
              noemaErrors.consoleErrors.length === 0 &&
              techErrors.trustedTypeErrors.length === 0 &&
              techErrors.consoleErrors.length === 0 &&
              techErrors.pageErrors.length === 0,
            `Trusted Types or console errors during Check 18: ${JSON.stringify({
              noemaPageErrors: noemaErrors.pageErrors,
              noemaConsoleErrors: noemaErrors.consoleErrors,
              techTrustedTypes: techErrors.trustedTypeErrors,
              techConsoleErrors: techErrors.consoleErrors,
              techPageErrors: techErrors.pageErrors,
            })}`,
          );

          return `margin/<a>/<code> skipped, Noema "agency" IPA+Collins 4★+AI("主体能动性")+MP3 audio OK, /tech-docs strict CSP TT errors=0`;
        } finally {
          await techPage.close().catch(() => {});
          await noemaPage.close().catch(() => {});
        }
      },
    );

    // --------------------------------------------------------
    // Check 19: Auto-Record to Wordbook, Single-Increment Deduplication & Live Popup Sync
    // --------------------------------------------------------
    await runCheck(
      'Check 19: Auto-Record to Wordbook, Single-Increment Deduplication, Multi-Sentence Provenance, Card Toggle & CLEAR_CACHE Safety',
      async () => {
        await sendBgMessage(helperExtPage, { type: 'WORDBOOK_CLEAR' });

        const noemaPage = await context.newPage();
        const popupPage = await context.newPage();
        const noemaErrors = attachErrorCollector(noemaPage);
        const popErrors = attachErrorCollector(popupPage);

        try {
          await noemaPage.setViewportSize({ width: 1280, height: 960 });
          await noemaPage.goto(`${mock.origin}/noema-essay`, { waitUntil: 'domcontentloaded' });
          await noemaPage.waitForSelector('#noema-p1', { timeout: 10000 });
          await noemaPage.waitForTimeout(250);

          const noemaTabId = await findChromeTabIdByUrl(
            helperExtPage,
            `${mock.origin}/noema-essay`,
          );
          assert(typeof noemaTabId === 'number', 'Could not resolve /noema-essay tabId in Check 19');

          await sendBgMessage(helperExtPage, {
            type: 'TOGGLE_TAB_TRANSLATE',
            tabId: noemaTabId,
            forceAction: 'start',
          });
          await waitForCondition(
            async () =>
              (await noemaPage
                .locator('[data-testid="cf-web-status-pill"]')
                .getAttribute('data-phase')
                .catch(() => '')) === 'ready',
            { timeoutMs: 15000, label: 'Check 19 Noema bilingual ready' },
          );

          // 1) Click "agency" in #noema-p1 once -> wait for Stage 2 AI enrichment -> verify lookupCount === 1 (NOT double-incremented!)
          const p1Agency = await locateWordBoundingBox(noemaPage, '#noema-p1', 'agency', {
            scrollIfNeeded: true,
          });
          await noemaPage.mouse.click(p1Agency.cx, p1Agency.cy);

          await waitForCondition(
            async () =>
              noemaPage.evaluate(() => {
                const ai = document.querySelector('[data-testid="cf-dict-ai-context"]');
                return ai && !ai.hasAttribute('data-loading') && (ai.textContent || '').includes('主体能动性');
              }),
            { timeoutMs: 8000, label: 'agency #noema-p1 stage-2 AI complete' },
          );

          const listAfterFirst = await sendBgMessage(helperExtPage, { type: 'WORDBOOK_LIST' });
          assert(listAfterFirst?.ok, 'WORDBOOK_LIST failed after first click');
          const agencyFirst = listAfterFirst.data.entries.find((e) => e.id === 'agency');
          assert(
            agencyFirst &&
              agencyFirst.lookupCount === 1 &&
              agencyFirst.contexts.length === 1 &&
              Boolean(agencyFirst.contextualMeaning?.includes('主体能动性')),
            `Expected lookupCount===1 & contexts.length===1 after single click (fast + ai-context), got ${JSON.stringify(agencyFirst)}`,
          );

          // 2) Dismiss card & click "agency" in #noema-p7 (second distinct sentence) -> verify lookupCount === 2 & contexts.length === 2!
          await noemaPage.keyboard.press('Escape');
          await noemaPage.waitForTimeout(100);

          const p7Agency = await locateWordBoundingBox(noemaPage, '#noema-p7', 'agency', {
            scrollIfNeeded: true,
          });
          await noemaPage.mouse.click(p7Agency.cx, p7Agency.cy);

          await waitForCondition(
            async () =>
              noemaPage.evaluate(() => {
                const btn = document.querySelector('[data-testid="cf-dict-wordbook-btn"]');
                const ai = document.querySelector('[data-testid="cf-dict-ai-context"]');
                return (
                  btn &&
                  (btn.textContent || '').includes('2次') &&
                  ai &&
                  !ai.hasAttribute('data-loading')
                );
              }),
            { timeoutMs: 8000, label: 'agency #noema-p7 lookupCount=2' },
          );

          const listAfterSecond = await sendBgMessage(helperExtPage, { type: 'WORDBOOK_LIST' });
          const agencySecond = listAfterSecond?.data?.entries?.find((e) => e.id === 'agency');
          assert(
            agencySecond &&
              agencySecond.lookupCount === 2 &&
              agencySecond.contexts.length === 2,
            `Expected lookupCount===2 & contexts.length===2 across #noema-p1 + #noema-p7, got ${JSON.stringify(agencySecond)}`,
          );

          // 3) Click a second distinct word ("planetary" in #noema-p3) -> verify totalCount === 2, frequentCount === 1
          await noemaPage.keyboard.press('Escape');
          await noemaPage.waitForTimeout(100);

          const p3Planetary = await locateWordBoundingBox(noemaPage, '#noema-p3', 'planetary', {
            scrollIfNeeded: true,
          });
          await noemaPage.mouse.click(p3Planetary.cx, p3Planetary.cy);

          await waitForCondition(
            async () =>
              noemaPage.evaluate(() => {
                const card = document.querySelector('[data-testid="cf-web-dict-card"]');
                const ai = card?.querySelector('[data-testid="cf-dict-ai-context"]');
                return (
                  card?.getAttribute('data-word') === 'planetary' &&
                  ai &&
                  !ai.hasAttribute('data-loading') &&
                  (ai.textContent || '').includes('行星全局尺度')
                );
              }),
            { timeoutMs: 8000, label: 'planetary #noema-p3 stage-2 AI complete' },
          );

          const wbStats = await sendBgMessage(helperExtPage, { type: 'WORDBOOK_STATS' });
          assert(
            wbStats?.ok &&
              wbStats.data.totalCount === 2 &&
              wbStats.data.frequentCount === 1,
            `Expected WORDBOOK_STATS totalCount=2, frequentCount=1, got ${JSON.stringify(wbStats)}`,
          );

          // 4) Open 348px Popup and verify [data-testid="cf-popup-wordbook-bar"] + [data-testid="cf-open-wordbook-btn"] ("单词本 (2)") + 0 overflow
          await popupPage.setViewportSize({ width: 348, height: 500 });
          await popupPage.goto(
            `chrome-extension://${extensionId}/popup.html?tabId=${noemaTabId}`,
            { waitUntil: 'domcontentloaded' },
          );
          await popupPage.waitForSelector('[data-testid="cf-popup-wordbook-bar"]', {
            timeout: 10000,
          });

          const popupWbText = await waitForCondition(
            async () => {
              const txt = (
                await popupPage.locator('[data-testid="cf-open-wordbook-btn"]').innerText()
              ).trim();
              return txt.includes('(2)') ? txt : null;
            },
            { timeoutMs: 5000, label: 'Popup cf-open-wordbook-btn shows (2)' },
          );

          const naturalPopupHeight = await popupPage.evaluate(() => {
            const root = document.querySelector('[data-testid="cf-popup-root"]');
            return Math.ceil(
              root ? root.getBoundingClientRect().height : document.body.scrollHeight,
            );
          });
          await popupPage.setViewportSize({ width: 348, height: naturalPopupHeight });
          await popupPage.waitForTimeout(120);

          const popupOverflow = await popupPage.evaluate(() => {
            const docEl = document.documentElement;
            const root = document.querySelector('[data-testid="cf-popup-root"]');
            return {
              scrollWidth: docEl.scrollWidth,
              clientWidth: docEl.clientWidth,
              scrollHeight: docEl.scrollHeight,
              clientHeight: docEl.clientHeight,
              rootWidth: Math.round(root.getBoundingClientRect().width),
              hasTriggerClick: Boolean(document.querySelector('[data-testid="cf-dict-trigger-click"]')),
              hasTriggerDblclick: Boolean(document.querySelector('[data-testid="cf-dict-trigger-dblclick"]')),
              hasTriggerOff: Boolean(document.querySelector('[data-testid="cf-dict-trigger-off"]')),
            };
          });
          assert(
            popupOverflow.scrollWidth <= 348 &&
              popupOverflow.rootWidth === 348 &&
              popupOverflow.scrollHeight <= popupOverflow.clientHeight + 1 &&
              popupOverflow.hasTriggerClick &&
              popupOverflow.hasTriggerDblclick &&
              popupOverflow.hasTriggerOff,
            `348px Popup wordbook bar layout/overflow check failed: ${JSON.stringify(popupOverflow)}`,
          );

          // 5) Test toggling [data-testid="cf-dict-wordbook-btn"] on floating card removes & re-adds cleanly + live syncs Popup!
          await noemaPage.locator('[data-testid="cf-dict-wordbook-btn"]').click();
          await waitForCondition(
            async () => {
              const saved = await noemaPage
                .locator('[data-testid="cf-dict-wordbook-btn"]')
                .getAttribute('data-saved');
              const popTxt = await popupPage
                .locator('[data-testid="cf-open-wordbook-btn"]')
                .innerText();
              return saved === '0' && popTxt.includes('(1)');
            },
            { timeoutMs: 5000, label: 'card toggle remove -> saved=0 & Popup live sync (1)' },
          );

          await noemaPage.locator('[data-testid="cf-dict-wordbook-btn"]').click();
          await waitForCondition(
            async () => {
              const saved = await noemaPage
                .locator('[data-testid="cf-dict-wordbook-btn"]')
                .getAttribute('data-saved');
              const popTxt = await popupPage
                .locator('[data-testid="cf-open-wordbook-btn"]')
                .innerText();
              return saved === '1' && popTxt.includes('(2)');
            },
            { timeoutMs: 5000, label: 'card toggle re-add -> saved=1 & Popup live sync (2)' },
          );

          // 6) Verify CLEAR_CACHE wipes translation/dictionary caches but NEVER deletes wordbook entries!
          const clearRes = await sendBgMessage(helperExtPage, { type: 'CLEAR_CACHE' });
          assert(
            clearRes?.ok && clearRes.data.stats.entryCount === 0,
            `CLEAR_CACHE failed: ${JSON.stringify(clearRes)}`,
          );
          const statsAfterClear = await sendBgMessage(helperExtPage, { type: 'WORDBOOK_STATS' });
          assert(
            statsAfterClear?.ok &&
              statsAfterClear.data.totalCount === 2 &&
              statsAfterClear.data.frequentCount === 1,
            `CLEAR_CACHE must NOT delete wordbook! got ${JSON.stringify(statsAfterClear)}`,
          );
          assert(
            noemaErrors.pageErrors.length === 0 && popErrors.pageErrors.length === 0,
            `Check 19 pageErrors: ${[...noemaErrors.pageErrors, ...popErrors.pageErrors].join(' | ')}`,
          );

          return `agency lookupCount=1->2 (2 contexts), planetary=1, Popup "${popupWbText}" (348x${naturalPopupHeight}px 0 overflow), card toggle 2->1->2, CLEAR_CACHE kept 2 words`;
        } finally {
          await popupPage.close().catch(() => {});
          await noemaPage.close().catch(() => {});
        }
      },
    );

    // --------------------------------------------------------
    // Check 20: Options `📒 我的单词本` Full Study, Flashcard Review & Export Suite
    // --------------------------------------------------------
    await runCheck(
      'Check 20: Options 📒 我的单词本 Full Study Workspace, Search/Star/Note Persistence, Flashcard Review & Anki/Markdown Exports',
      async () => {
        const optPage = await context.newPage();
        const optErrors = attachErrorCollector(optPage);

        try {
          await optPage.setViewportSize({ width: 1280, height: 1440 });
          await optPage.goto(`chrome-extension://${extensionId}/options.html?tab=wordbook`, {
            waitUntil: 'domcontentloaded',
          });
          await optPage.waitForSelector('[data-testid="cf-panel-wordbook"]', { timeout: 10000 });
          await waitForCondition(
            async () => (await optPage.locator('[data-testid="cf-wordbook-card"]').count()) === 2,
            { timeoutMs: 8000, label: '2 saved wordbook cards rendered' },
          );

          // 1) Verify both saved words render captured NOEMA context sentences, phonetics & AI contextual meanings
          const panelSnapshot = await optPage.evaluate(() => {
            const total =
              document.querySelector('[data-testid="cf-wordbook-stat-total"]')?.textContent?.trim() ||
              '';
            const frequent =
              document
                .querySelector('[data-testid="cf-wordbook-stat-frequent"]')
                ?.textContent?.trim() || '';
            const agencyCard = document.querySelector(
              '[data-testid="cf-wordbook-card"][data-word="agency"]',
            );
            const planetaryCard = document.querySelector(
              '[data-testid="cf-wordbook-card"][data-word="planetary"]',
            );
            return {
              total,
              frequent,
              agencyText: agencyCard?.textContent || '',
              planetaryText: planetaryCard?.textContent || '',
            };
          });

          assert(
            panelSnapshot.total === '2' && panelSnapshot.frequent === '1',
            `Unexpected wordbook metric cards: total="${panelSnapshot.total}", frequent="${panelSnapshot.frequent}"`,
          );
          assert(
            panelSnapshot.agencyText.includes('查过 2 次') &&
              panelSnapshot.agencyText.includes('ˈeɪdʒənsi') &&
              panelSnapshot.agencyText.includes('主体能动性') &&
              panelSnapshot.agencyText.includes('planetary commons') &&
              panelSnapshot.agencyText.includes('真实阅读原句溯源 (2)'),
            `agency card missing expected NOEMA provenance / IPA / AI meaning: ${panelSnapshot.agencyText.slice(0, 260)}`,
          );
          assert(
            panelSnapshot.planetaryText.includes('ˈplænɪtəri') &&
              panelSnapshot.planetaryText.includes('行星全局尺度') &&
              panelSnapshot.planetaryText.includes('planetary feedback loops'),
            `planetary card missing expected NOEMA provenance / IPA / AI meaning: ${panelSnapshot.planetaryText.slice(0, 260)}`,
          );

          // 2) Test search filter (cf-wordbook-search)
          const searchInput = optPage.locator('[data-testid="cf-wordbook-search"]');
          await searchInput.fill('主体能动性');
          await waitForCondition(
            async () => (await optPage.locator('[data-testid="cf-wordbook-card"]').count()) === 1,
            { timeoutMs: 4000, label: 'search filter narrows to 1 card' },
          );
          const filteredWord = await optPage
            .locator('[data-testid="cf-wordbook-card"]')
            .first()
            .getAttribute('data-word');
          assert(filteredWord === 'agency', `Expected filtered card "agency", got "${filteredWord}"`);

          await searchInput.fill('');
          await waitForCondition(
            async () => (await optPage.locator('[data-testid="cf-wordbook-card"]').count()) === 2,
            { timeoutMs: 4000, label: 'clearing search restores 2 cards' },
          );

          // 3) Star "agency" (cf-wordbook-star-btn) and save personal note (cf-wordbook-note-input), then reload & verify persistence!
          const noteContent = 'NOEMA 哲学高频词：区分「主体能动性」与商业代理机构';
          const agencyCard = optPage.locator('[data-testid="cf-wordbook-card"][data-word="agency"]');
          await agencyCard.locator('[data-testid="cf-wordbook-star-btn"]').click();
          await waitForCondition(
            async () =>
              (
                await optPage.locator('[data-testid="cf-wordbook-stat-starred"]').innerText()
              ).trim() === '1',
            { timeoutMs: 4000, label: 'starred stat increments to 1' },
          );

          const noteInput = agencyCard.locator('[data-testid="cf-wordbook-note-input"]');
          await noteInput.fill(noteContent);
          await noteInput.press('Enter');
          await optPage.waitForTimeout(220);

          // Reload page and confirm both star and personal note persist in IndexedDB!
          await optPage.reload({ waitUntil: 'domcontentloaded' });
          await optPage.waitForSelector('[data-testid="cf-wordbook-card"][data-word="agency"]', {
            timeout: 10000,
          });

          // Sort by frequent so "agency (查过 2 次)" leads the study workspace
          await optPage.locator('[data-testid="cf-wordbook-sort"]').selectOption('frequent');
          await optPage.waitForTimeout(120);

          const reloadedAgency = optPage.locator(
            '[data-testid="cf-wordbook-card"][data-word="agency"]',
          );
          const persistedStarred = await reloadedAgency
            .locator('[data-testid="cf-wordbook-star-btn"]')
            .getAttribute('aria-pressed');
          const persistedNote = await reloadedAgency
            .locator('[data-testid="cf-wordbook-note-input"]')
            .inputValue();
          assert(
            persistedStarred === 'true' && persistedNote === noteContent,
            `Expected star & note to persist after reload! starred="${persistedStarred}", note="${persistedNote}"`,
          );

          // 4) Toggle 闪卡复习 (cf-wordbook-flashcard-toggle) -> flip flashcard (cf-flashcard-flip) -> click 已掌握 ✓ (cf-flashcard-master)
          await optPage.locator('[data-testid="cf-wordbook-flashcard-toggle"]').click();
          await optPage.waitForSelector('[data-testid="cf-flashcard-card"]', { timeout: 5000 });

          const firstFlashWord = await optPage
            .locator('[data-testid="cf-flashcard-card"]')
            .getAttribute('data-word');
          assert(
            firstFlashWord === 'agency',
            `Expected top frequent flashcard to be "agency", got "${firstFlashWord}"`,
          );

          await optPage.locator('[data-testid="cf-flashcard-flip"]').click();
          await optPage.waitForSelector('[data-testid="cf-flashcard-back"]', { timeout: 4000 });
          const flashBackText = await optPage
            .locator('[data-testid="cf-flashcard-back"]')
            .innerText();
          assert(
            flashBackText.includes('主体能动性') && flashBackText.includes(noteContent),
            `Flashcard back side missing AI context or personal note: "${flashBackText}"`,
          );

          await optPage.locator('[data-testid="cf-flashcard-master"]').click();
          await waitForCondition(
            async () =>
              (
                await optPage.locator('[data-testid="cf-wordbook-stat-mastered"]').innerText()
              ).trim() === '1',
            { timeoutMs: 5000, label: 'masteredCount increments to 1' },
          );

          const statsAfterMaster = await sendBgMessage(helperExtPage, { type: 'WORDBOOK_STATS' });
          assert(
            statsAfterMaster?.ok && statsAfterMaster.data.masteredCount >= 1,
            `Expected masteredCount >= 1, got ${JSON.stringify(statsAfterMaster)}`,
          );

          // 5) Trigger real Chromium downloads for Anki (.tsv) and Markdown (.md) & verify contents!
          const [ankiDownload] = await Promise.all([
            optPage.waitForEvent('download', { timeout: 8000 }),
            optPage.locator('[data-testid="cf-wordbook-export-anki"]').click(),
          ]);
          const ankiFilePath = await ankiDownload.path();
          assert(ankiFilePath && fs.existsSync(ankiFilePath), 'Anki TSV download file missing');
          const ankiContent = fs.readFileSync(ankiFilePath, 'utf8');
          assert(
            ankiContent.includes('#separator:tab') &&
              ankiContent.includes('agency\t') &&
              ankiContent.includes('主体能动性') &&
              ankiContent.includes(noteContent),
            `Anki TSV export content incomplete: ${ankiContent.slice(0, 300)}`,
          );

          const [mdDownload] = await Promise.all([
            optPage.waitForEvent('download', { timeout: 8000 }),
            optPage.locator('[data-testid="cf-wordbook-export-md"]').click(),
          ]);
          const mdFilePath = await mdDownload.path();
          assert(mdFilePath && fs.existsSync(mdFilePath), 'Markdown download file missing');
          const mdContent = fs.readFileSync(mdFilePath, 'utf8');
          assert(
            mdContent.includes('## agency ★ [已掌握 ✓]') &&
              mdContent.includes('主体能动性') &&
              mdContent.includes('planetary commons') &&
              mdContent.includes(noteContent),
            `Markdown export content incomplete: ${mdContent.slice(0, 300)}`,
          );

          assert(
            optErrors.pageErrors.length === 0,
            `Wordbook Options pageErrors: ${optErrors.pageErrors.join(' | ')}`,
          );

          return `2 words w/ NOEMA provenance, search+star+note persisted on reload, flashcard flipped & mastered=1, Anki(${ankiDownload.suggestedFilename()}) + MD(${mdDownload.suggestedFilename()}) verified`;
        } finally {
          await optPage.close().catch(() => {});
        }
      },
    );

    // --------------------------------------------------------
    // Check 21: In-Page Word-Meaning Reading Traces (查词原位词义留痕)
    // --------------------------------------------------------
    await runCheck(
      'Check 21: In-Page Word-Meaning Reading Traces (查词原位词义留痕: persist on dismiss, 0 nested traces, 0 LLM gloss pollution, survive Alt+A, ruby-above live switch, Wordbook unsave unwrap & Strict CSP)',
      async () => {
        await sendBgMessage(helperExtPage, { type: 'WORDBOOK_CLEAR' });
        await sendBgMessage(helperExtPage, { type: 'CLEAR_CACHE' });
        const resetCfg = await sendBgMessage(helperExtPage, {
          type: 'UPDATE_SETTINGS',
          patch: {
            dictionary: {
              enabled: true,
              triggerMode: 'click',
              autoSaveToWordbook: true,
              aiContextEnrich: true,
              wordTrace: true,
              traceStyle: 'inline-pill',
              autoTraceWordbook: false,
              apiBaseUrlOverride: `${mock.origin}/dict`,
            },
            display: {
              mode: 'bilingual',
              theme: 'classic-line',
            },
          },
        });
        assert(resetCfg?.ok, `Failed to reset trace settings for Check 21: ${JSON.stringify(resetCfg)}`);

        const tracePage = await context.newPage();
        const popupPage = await context.newPage();
        const techPage = await context.newPage();
        const traceErrors = attachErrorCollector(tracePage);
        const popErrors = attachErrorCollector(popupPage);
        const techErrors = attachErrorCollector(techPage);

        try {
          // Open fresh /noema-essay?v=traces tab BEFORE full-page translation
          const traceUrl = `${mock.origin}/noema-essay?v=traces`;
          await tracePage.bringToFront();
          await tracePage.setViewportSize({ width: 1280, height: 1260 });
          await tracePage.goto(traceUrl, { waitUntil: 'domcontentloaded' });
          await tracePage.waitForSelector('#noema-p2', { timeout: 10000 });
          await tracePage.waitForTimeout(260);

          const traceTabId = await findChromeTabIdByUrl(helperExtPage, traceUrl);
          assert(typeof traceTabId === 'number', 'Could not resolve /noema-essay?v=traces tabId');

          // Helper to click a word and wait for its Stage-2 contextualGloss trace
          const clickAndAwaitTrace = async (containerSel, targetWord, expectedGloss) => {
            const box = await locateWordBoundingBox(tracePage, containerSel, targetWord);
            await tracePage.mouse.click(box.cx, box.cy);
            await waitForCondition(
              async () =>
                tracePage.evaluate(
                  ({ w, gloss }) => {
                    const card = document.querySelector('[data-testid="cf-web-dict-card"]');
                    const aiEl = card?.querySelector('[data-testid="cf-dict-ai-context"]');
                    if (!card || card.getAttribute('data-word') !== w) return false;
                    if (!aiEl || aiEl.hasAttribute('data-loading')) return false;

                    const traceEl = document.querySelector(
                      `[data-testid="cf-word-trace"][data-cf-word="${w}"]`,
                    );
                    const glossEl = traceEl?.querySelector('[data-testid="cf-word-gloss"]');
                    return (
                      Boolean(traceEl) &&
                      traceEl.getAttribute('data-cf-contextual') === '1' &&
                      (glossEl?.textContent || '').trim() === gloss
                    );
                  },
                  { w: targetWord, gloss: expectedGloss },
                ),
              {
                timeoutMs: 10000,
                intervalMs: 70,
                label: `trace "${targetWord}" -> "${expectedGloss}"`,
              },
            );
          };

          // 1) Click agency, planetary, and epistemological BEFORE full-page translation, then dismiss card
          // Note: agency -> planetary tests direct word-to-word switching while card is open;
          // then press Escape before epistemological because planetary's floating card sits directly over #noema-p2!
          await clickAndAwaitTrace('#noema-p1', 'agency', '主体能动性');
          await clickAndAwaitTrace('#noema-p1', 'planetary', '行星的');
          await tracePage.keyboard.press('Escape');
          await waitForCondition(
            async () => (await tracePage.locator('[data-testid="cf-web-dict-card"]').count()) === 0,
            { timeoutMs: 3000, label: 'dismiss planetary card covering #noema-p2' },
          );
          await clickAndAwaitTrace('#noema-p2', 'epistemological', '认识论的');

          // Verify [data-testid="cf-dict-trace-btn"] is active in card footer before closing
          const traceFooterBtnState = await tracePage.evaluate(() => {
            const btn = document.querySelector('[data-testid="cf-dict-trace-btn"]');
            return {
              exists: Boolean(btn),
              active: btn?.getAttribute('data-active') || '',
              text: btn?.textContent?.trim() || '',
            };
          });
          assert(
            traceFooterBtnState.exists &&
              traceFooterBtnState.active === '1' &&
              traceFooterBtnState.text.includes('留痕'),
            `Expected active cf-dict-trace-btn in card footer, got ${JSON.stringify(traceFooterBtnState)}`,
          );

          // Dismiss Dictionary Card via [data-testid="cf-dict-close"]
          await tracePage.locator('[data-testid="cf-dict-close"]').click();
          await waitForCondition(
            async () => (await tracePage.locator('[data-testid="cf-web-dict-card"]').count()) === 0,
            { timeoutMs: 3000, label: 'dictionary card dismissed' },
          );

          const step1Audit = await tracePage.evaluate(() => {
            const traces = Array.from(document.querySelectorAll('[data-testid="cf-word-trace"]'));
            return traces.map((t) => {
              const g = t.querySelector('[data-testid="cf-word-gloss"]');
              const gStyle = g ? getComputedStyle(g) : null;
              return {
                word: t.getAttribute('data-cf-word') || '',
                surface: t.getAttribute('data-cf-surface') || '',
                style: t.getAttribute('data-cf-trace-style') || '',
                hasInjectedAttr: t.hasAttribute('data-cf-injected'),
                gloss: (g?.textContent || '').trim(),
                glossTranslateAttr: g?.getAttribute('translate') || '',
                userSelect: gStyle?.userSelect || '',
                visible: t.getBoundingClientRect().width > 0 && (g?.getBoundingClientRect().width || 0) > 0,
              };
            });
          });

          assert(
            step1Audit.length === 3,
            `Expected 3 persistent inline word traces after closing card, got ${JSON.stringify(step1Audit)}`,
          );
          const expectedPairs = [
            ['agency', '主体能动性'],
            ['planetary', '行星的'],
            ['epistemological', '认识论的'],
          ];
          for (const [w, g] of expectedPairs) {
            const hit = step1Audit.find((x) => x.word === w);
            assert(
              hit &&
                hit.gloss === g &&
                hit.surface === 'light' &&
                hit.style === 'inline-pill' &&
                !hit.hasInjectedAttr &&
                hit.glossTranslateAttr === 'no' &&
                hit.userSelect === 'none' &&
                hit.visible,
              `Trace audit failed for "${w}": ${JSON.stringify(hit)}`,
            );
          }

          // 2) Click existing [data-testid="cf-word-gloss"] on agency -> card re-opens cleanly with 0 nested traces!
          await tracePage
            .locator('[data-testid="cf-word-trace"][data-cf-word="agency"] [data-testid="cf-word-gloss"]')
            .click();
          await waitForCondition(
            async () =>
              tracePage.evaluate(() => {
                const card = document.querySelector('[data-testid="cf-web-dict-card"]');
                const ai = card?.querySelector('[data-testid="cf-dict-ai-context"]');
                return (
                  card?.getAttribute('data-word') === 'agency' &&
                  ai &&
                  !ai.hasAttribute('data-loading')
                );
              }),
            { timeoutMs: 6000, label: 're-open agency card by clicking gloss' },
          );

          const nestedAudit = await tracePage.evaluate(() => ({
            totalTraces: document.querySelectorAll('[data-cf-trace]').length,
            nestedTraces: document.querySelectorAll('[data-cf-trace] [data-cf-trace]').length,
            agencyGlosses: document.querySelectorAll(
              '[data-cf-trace="1"][data-cf-word="agency"] [data-cf-gloss="1"]',
            ).length,
          }));
          assert(
            nestedAudit.totalTraces === 3 &&
              nestedAudit.nestedTraces === 0 &&
              nestedAudit.agencyGlosses === 1,
            `Double-wrapping / nested trace bug detected! ${JSON.stringify(nestedAudit)}`,
          );

          // Close card again via Escape
          await tracePage.keyboard.press('Escape');
          await waitForCondition(
            async () => (await tracePage.locator('[data-testid="cf-web-dict-card"]').count()) === 0,
            { timeoutMs: 3000, label: 'agency card closed via Escape' },
          );

          // 3) Trigger TOGGLE_TAB_TRANSLATE ('start') while the 3 traces are inside English paragraphs
          const reqLogStartIdx = mock.stats.requestsLog.length;
          const startTransRes = await sendBgMessage(helperExtPage, {
            type: 'TOGGLE_TAB_TRANSLATE',
            tabId: traceTabId,
            forceAction: 'start',
          });
          assert(
            startTransRes?.ok,
            `TOGGLE_TAB_TRANSLATE start failed on /noema-essay?v=traces: ${JSON.stringify(startTransRes)}`,
          );

          await waitForCondition(
            async () =>
              (await tracePage
                .locator('[data-testid="cf-web-status-pill"]')
                .getAttribute('data-phase')
                .catch(() => '')) === 'ready',
            { timeoutMs: 15000, label: 'Noema traces tab translation phase=ready' },
          );

          // Verify 0 Chinese gloss leaked into mock LLM preflight or batch source prompts!
          const translationReqs = mock.stats.requestsLog
            .slice(reqLogStartIdx)
            .filter((r) => r.kind === 'preflight' || r.kind === 'batch');
          const batchReqs = translationReqs.filter((r) => r.kind === 'batch');
          assert(
            batchReqs.length >= 1,
            `Expected >= 1 batch LLM translation request, got ${batchReqs.length}`,
          );
          for (const req of translationReqs) {
            const promptBody = req.userPrompt || req.userPreview || '';
            for (const glossToken of ['主体能动性', '行星的', '认识论的']) {
              assert(
                !promptBody.includes(glossToken),
                `Chinese reading gloss "${glossToken}" leaked into ${req.kind} LLM source prompt! Prompt: ${promptBody.slice(0, 400)}`,
              );
            }
          }

          const step3DomAudit = await tracePage.evaluate(() => {
            const transBlocks = document.querySelectorAll('font.cf-web-trans[data-cf-injected="1"]').length;
            const p1Trans = document.querySelector('#noema-p1 > font.cf-web-trans')?.textContent?.trim() || '';
            const p2Trans = document.querySelector('#noema-p2 > font.cf-web-trans')?.textContent?.trim() || '';
            const rawMaskLeaks = /<\/?(?:x|v)\d+\s*\/?>/i.test(document.body.innerText);
            const traces = Array.from(document.querySelectorAll('[data-testid="cf-word-trace"]')).map(
              (t) => ({
                word: t.getAttribute('data-cf-word') || '',
                gloss: (t.querySelector('[data-testid="cf-word-gloss"]')?.textContent || '').trim(),
              }),
            );
            const nestedTraces = document.querySelectorAll('[data-cf-trace] [data-cf-trace]').length;
            return { transBlocks, p1Trans, p2Trans, rawMaskLeaks, traces, nestedTraces };
          });

          assert(
            step3DomAudit.transBlocks >= 10 &&
              step3DomAudit.p1Trans.includes('分布式主体能动性') &&
              step3DomAudit.p2Trans.includes('认识论割裂') &&
              !step3DomAudit.rawMaskLeaks &&
              step3DomAudit.traces.length === 3 &&
              step3DomAudit.nestedTraces === 0,
            `Bilingual translation with existing word traces failed: ${JSON.stringify(step3DomAudit)}`,
          );

          // Wait for bottom-right status pill to auto-collapse so Screenshot 01 has 0 occlusion
          await waitForCondition(
            async () =>
              tracePage.evaluate(() => {
                const pill = document.querySelector('[data-testid="cf-web-status-pill"]');
                return pill && getComputedStyle(pill).opacity === '0';
              }),
            { timeoutMs: 4200, intervalMs: 80, label: 'status pill auto-collapsed before Screenshot 01' },
          );
          await tracePage.evaluate(() => window.scrollTo(0, 0));
          await tracePage.waitForTimeout(120);

          // Screenshot 01: /noema-essay (Dictionary Card closed!) showing clean bilingual prose + 3 inline reading traces
          await saveShot(
            tracePage,
            '01-noema-inline-word-traces.png',
            'Inline word-meaning pill traces on bilingual NOEMA essay prose',
          );

          // 4) Press Alt+A to restore full-page translation -> font.cf-web-trans removed while 3 personal traces survive!
          await tracePage.bringToFront();
          await tracePage.keyboard.press('Alt+KeyA');

          const afterAltA = await waitForCondition(
            async () =>
              tracePage.evaluate(() => {
                const transCount = document.querySelectorAll('font.cf-web-trans').length;
                const markedCount = document.querySelectorAll('[data-cf-translated]').length;
                if (transCount !== 0 || markedCount !== 0) return null;
                const traces = Array.from(document.querySelectorAll('[data-testid="cf-word-trace"]')).map(
                  (t) => ({
                    word: t.getAttribute('data-cf-word') || '',
                    gloss: (t.querySelector('[data-testid="cf-word-gloss"]')?.textContent || '').trim(),
                  }),
                );
                return { transCount, markedCount, traces };
              }),
            { timeoutMs: 5000, label: 'Alt+A removes font.cf-web-trans while keeping 3 reading traces' },
          );
          assert(
            afterAltA.traces.length === 3,
            `Expected all 3 personal reading traces to survive Alt+A restore, got ${JSON.stringify(afterAltA)}`,
          );

          // 5) Switch dictionary: { traceStyle: 'ruby-above' } via UPDATE_SETTINGS -> verify live column-reverse update
          const rubyRes = await sendBgMessage(helperExtPage, {
            type: 'UPDATE_SETTINGS',
            patch: { dictionary: { traceStyle: 'ruby-above' } },
          });
          assert(rubyRes?.ok, `UPDATE_SETTINGS ruby-above failed: ${JSON.stringify(rubyRes)}`);

          const rubyAudit = await waitForCondition(
            async () =>
              tracePage.evaluate(() => {
                const traces = Array.from(document.querySelectorAll('[data-testid="cf-word-trace"]'));
                if (traces.length !== 3) return null;
                const allRuby = traces.every((t) => {
                  const cs = getComputedStyle(t);
                  return (
                    t.getAttribute('data-cf-trace-style') === 'ruby-above' &&
                    cs.flexDirection === 'column-reverse' &&
                    cs.display === 'inline-flex'
                  );
                });
                if (!allRuby) return null;
                return traces.map((t) => ({
                  word: t.getAttribute('data-cf-word'),
                  styleAttr: t.getAttribute('data-cf-trace-style'),
                  display: getComputedStyle(t).display,
                  flexDirection: getComputedStyle(t).flexDirection,
                }));
              }),
            { timeoutMs: 4000, label: 'live switch to traceStyle=ruby-above' },
          );
          assert(rubyAudit.length === 3, `Expected 3 ruby-above traces, got ${JSON.stringify(rubyAudit)}`);

          await tracePage.evaluate(() => window.scrollTo(0, 0));
          await tracePage.waitForTimeout(120);

          // Screenshot 02: /noema-essay showcasing ruby-above Kindle Word Wise style superscript traces above words
          await saveShot(
            tracePage,
            '02-noema-ruby-word-traces.png',
            'Kindle-style ruby-above superscript word traces surviving Alt+A restore',
          );

          // Verify 348px Popup zero overflow with [data-testid="cf-popup-trace-toggle"] chip & capture Screenshot 03
          await popupPage.bringToFront();
          await popupPage.setViewportSize({ width: 348, height: 500 });
          await popupPage.goto(
            `chrome-extension://${extensionId}/popup.html?tabId=${traceTabId}`,
            { waitUntil: 'domcontentloaded' },
          );
          await popupPage.waitForSelector('[data-testid="cf-popup-trace-toggle"]', {
            timeout: 10000,
          });
          await waitForCondition(
            async () =>
              (await popupPage.locator('[data-testid="cf-open-wordbook-btn"]').innerText()).includes(
                '(3)',
              ),
            { timeoutMs: 5000, label: 'Popup wordbook counter shows (3)' },
          );

          const popupNaturalH = await popupPage.evaluate(() => {
            const root = document.querySelector('[data-testid="cf-popup-root"]');
            return Math.ceil(root ? root.getBoundingClientRect().height : document.body.scrollHeight);
          });
          await popupPage.setViewportSize({ width: 348, height: popupNaturalH });
          await popupPage.waitForTimeout(120);

          const popupTraceAudit = await popupPage.evaluate(() => {
            const docEl = document.documentElement;
            const root = document.querySelector('[data-testid="cf-popup-root"]');
            const chip = document.querySelector('[data-testid="cf-popup-trace-toggle"]');
            const bar = document.querySelector('[data-testid="cf-popup-wordbook-bar"]');
            return {
              scrollWidth: docEl.scrollWidth,
              clientWidth: docEl.clientWidth,
              scrollHeight: docEl.scrollHeight,
              clientHeight: docEl.clientHeight,
              rootWidth: Math.round(root.getBoundingClientRect().width),
              barScrollWidth: bar ? bar.scrollWidth : 0,
              barClientWidth: bar ? bar.clientWidth : 0,
              chipText: (chip?.textContent || '').trim(),
              chipPressed: chip?.getAttribute('aria-pressed') || '',
            };
          });
          assert(
            popupTraceAudit.scrollWidth <= 348 &&
              popupTraceAudit.rootWidth === 348 &&
              popupTraceAudit.scrollHeight <= popupTraceAudit.clientHeight + 1 &&
              popupTraceAudit.barScrollWidth <= popupTraceAudit.barClientWidth + 1 &&
              popupTraceAudit.chipPressed === 'true' &&
              popupTraceAudit.chipText === '✓ 留痕',
            `348px Popup trace toggle bar overflow/state failed: ${JSON.stringify(popupTraceAudit)}`,
          );

          await saveShot(
            popupPage,
            '03-popup-trace-toggle.png',
            '348px zero-overflow Popup featuring inline reading trace toggle chip',
          );

          // Switch back to inline-pill
          await tracePage.bringToFront();
          const pillRes = await sendBgMessage(helperExtPage, {
            type: 'UPDATE_SETTINGS',
            patch: { dictionary: { traceStyle: 'inline-pill' } },
          });
          assert(pillRes?.ok, `UPDATE_SETTINGS inline-pill failed: ${JSON.stringify(pillRes)}`);

          await waitForCondition(
            async () =>
              tracePage.evaluate(() => {
                const traces = Array.from(document.querySelectorAll('[data-testid="cf-word-trace"]'));
                return (
                  traces.length === 3 &&
                  traces.every(
                    (t) =>
                      t.getAttribute('data-cf-trace-style') === 'inline-pill' &&
                      getComputedStyle(t).display === 'inline',
                  )
                );
              }),
            { timeoutMs: 4000, label: 'live revert to traceStyle=inline-pill' },
          );

          // 6) Click epistemological trace -> click [data-testid="cf-dict-wordbook-btn"] to unsave -> trace unwraps cleanly!
          await tracePage
            .locator('[data-testid="cf-word-trace"][data-cf-word="epistemological"]')
            .click();
          await waitForCondition(
            async () =>
              tracePage.evaluate(() => {
                const card = document.querySelector('[data-testid="cf-web-dict-card"]');
                const wbBtn = card?.querySelector('[data-testid="cf-dict-wordbook-btn"]');
                const ai = card?.querySelector('[data-testid="cf-dict-ai-context"]');
                return (
                  card?.getAttribute('data-word') === 'epistemological' &&
                  wbBtn?.getAttribute('data-saved') === '1' &&
                  ai &&
                  !ai.hasAttribute('data-loading')
                );
              }),
            { timeoutMs: 6000, label: 'epistemological dictionary card open & saved=1' },
          );

          await tracePage.locator('[data-testid="cf-dict-wordbook-btn"]').click();
          const unwrapAudit = await waitForCondition(
            async () =>
              tracePage.evaluate(() => {
                const epistCount = document.querySelectorAll(
                  '[data-cf-trace="1"][data-cf-word="epistemological"]',
                ).length;
                const savedAttr = document
                  .querySelector('[data-testid="cf-dict-wordbook-btn"]')
                  ?.getAttribute('data-saved');
                if (epistCount !== 0 || savedAttr !== '0') return null;
                const p2 = document.getElementById('noema-p2');
                return {
                  epistCount,
                  remainingTraces: document.querySelectorAll('[data-cf-trace="1"]').length,
                  p2Text: (p2?.textContent || '').trim(),
                  p2ChildNodeCount: p2 ? p2.childNodes.length : -1,
                };
              }),
            { timeoutMs: 5000, label: 'epistemological trace cleanly unwrapped on Wordbook unsave' },
          );

          assert(
            unwrapAudit.epistCount === 0 &&
              unwrapAudit.remainingTraces === 2 &&
              unwrapAudit.p2Text.includes(
                'Modernity inherited an epistemological split that treated nature as passive matter',
              ) &&
              unwrapAudit.p2ChildNodeCount === 1,
            `Wordbook unsave unwrap + parent.normalize() failed: ${JSON.stringify(unwrapAudit)}`,
          );

          // 7) Verify on /tech-docs under strict HTTP CSP require-trusted-types-for 'script'
          await techPage.bringToFront();
          await techPage.setViewportSize({ width: 1280, height: 900 });
          await techPage.goto(`${mock.origin}/tech-docs?v=traces`, {
            waitUntil: 'domcontentloaded',
          });
          await techPage.waitForSelector('#tech-p1', { timeout: 10000 });
          await techPage.waitForTimeout(250);

          const optBox = await locateWordBoundingBox(techPage, '#tech-p1', 'optimistic');
          await techPage.mouse.click(optBox.cx, optBox.cy);

          await waitForCondition(
            async () =>
              techPage.evaluate(() => {
                const traceEl = document.querySelector(
                  '[data-testid="cf-word-trace"][data-cf-word="optimistic"]',
                );
                const glossEl = traceEl?.querySelector('[data-testid="cf-word-gloss"]');
                return (
                  traceEl &&
                  traceEl.getAttribute('data-cf-contextual') === '1' &&
                  (glossEl?.textContent || '').trim() === '乐观更新的'
                );
              }),
            { timeoutMs: 8000, label: '/tech-docs strict CSP optimistic trace' },
          );

          await techPage.keyboard.press('Escape');
          const techTraceAudit = await techPage.evaluate(() => {
            const traceEl = document.querySelector(
              '[data-testid="cf-word-trace"][data-cf-word="optimistic"]',
            );
            const glossEl = traceEl?.querySelector('[data-testid="cf-word-gloss"]');
            return {
              exists: Boolean(traceEl),
              surface: traceEl?.getAttribute('data-cf-surface') || '',
              gloss: (glossEl?.textContent || '').trim(),
              cardClosed: document.querySelectorAll('[data-testid="cf-web-dict-card"]').length === 0,
            };
          });

          assert(
            techTraceAudit.exists &&
              techTraceAudit.surface === 'dark' &&
              techTraceAudit.gloss === '乐观更新的' &&
              techTraceAudit.cardClosed,
            `Strict CSP /tech-docs reading trace check failed: ${JSON.stringify(techTraceAudit)}`,
          );
          assert(
            traceErrors.pageErrors.length === 0 &&
              traceErrors.consoleErrors.length === 0 &&
              popErrors.pageErrors.length === 0 &&
              techErrors.trustedTypeErrors.length === 0 &&
              techErrors.consoleErrors.length === 0 &&
              techErrors.pageErrors.length === 0,
            `Errors in Check 21: ${JSON.stringify({
              tracePageErrors: traceErrors.pageErrors,
              traceConsoleErrors: traceErrors.consoleErrors,
              popPageErrors: popErrors.pageErrors,
              techTrustedTypes: techErrors.trustedTypeErrors,
              techConsoleErrors: techErrors.consoleErrors,
              techPageErrors: techErrors.pageErrors,
            })}`,
          );

          return `3 inline traces ("主体能动性"/"行星的"/"认识论的", userSelect=none, 0 nested), 0 LLM gloss leak, survived Alt+A, ruby-above<->inline-pill live switch, Wordbook unsave normalized DOM, /tech-docs dark-surface strict CSP TT errors=0`;
        } finally {
          await techPage.close().catch(() => {});
          await popupPage.close().catch(() => {});
          await tracePage.close().catch(() => {});
        }
      },
    );

    // --------------------------------------------------------
    // Check 22: FT Teaser Headlines, Lazy Coral Open Shadow DOM Comments, Non-Occluding Dict Card & Multi-Paragraph Long Selection
    // --------------------------------------------------------
    await runCheck(
      'Check 22: FT Teaser Headlines, Lazy Coral Open Shadow DOM Comments, Side-Docked Dict Card & >2,000-Char Multi-Paragraph Selection',
      async () => {
        const ftPage = await context.newPage();
        const ftErrors = attachErrorCollector(ftPage);
        try {
          await ftPage.setViewportSize({ width: 1360, height: 900 });
          await ftPage.goto(`${mock.origin}/ft-coral-page`, { waitUntil: 'domcontentloaded' });
          await ftPage.waitForSelector('#ft-p1', { timeout: 10000 });
          await ftPage.waitForTimeout(300);

          // 1) Trigger full-page translation via Alt+A and verify all 6 FT teaser/opinion headlines translate while 2-word bylines stay untouched
          await ftPage.keyboard.press('Alt+KeyA');
          const teaserAudit = await waitForCondition(
            async () =>
              ftPage.evaluate(() => {
                const ids = [
                  'ft-mr-3',
                  'ft-mr-4',
                  'ft-hero-kicker',
                  'ft-hero-heading',
                  'ft-pick-1',
                  'ft-pick-2',
                  'ft-p1',
                  'ft-p4',
                ];
                for (const id of ids) {
                  const el = document.getElementById(id);
                  const tr = el?.querySelector('font.cf-web-trans[data-cf-injected="1"]');
                  if (!tr || !(tr.textContent || '').trim()) return null;
                }
                const mr3Tr = document
                  .querySelector('#ft-mr-3 font.cf-web-trans')
                  ?.getBoundingClientRect();
                return {
                  mr3: document.querySelector('#ft-mr-3 font.cf-web-trans')?.textContent?.trim() || '',
                  mr3Height: mr3Tr ? mr3Tr.height : 0,
                  mr4: document.querySelector('#ft-mr-4 font.cf-web-trans')?.textContent?.trim() || '',
                  kicker:
                    document.querySelector('#ft-hero-kicker font.cf-web-trans')?.textContent?.trim() ||
                    '',
                  hero:
                    document
                      .querySelector('#ft-hero-heading font.cf-web-trans')
                      ?.textContent?.trim() || '',
                  pick1:
                    document.querySelector('#ft-pick-1 font.cf-web-trans')?.textContent?.trim() || '',
                  pick2:
                    document.querySelector('#ft-pick-2 font.cf-web-trans')?.textContent?.trim() || '',
                  byline1Trans: document.querySelectorAll('#ft-byline-1 font.cf-web-trans').length,
                  byline2Trans: document.querySelectorAll('#ft-byline-2 font.cf-web-trans').length,
                  coralHasShadowBeforeScroll: Boolean(
                    document.getElementById('coral_thread')?.shadowRoot,
                  ),
                };
              }),
            { timeoutMs: 12000, intervalMs: 90, label: 'FT teaser & opinion headlines translated' },
          );

          assert(
            teaserAudit.mr3.includes('2026年度文化大测验') &&
              teaserAudit.mr3Height > 12 &&
              teaserAudit.mr4.includes('2026年十二佳电影') &&
              teaserAudit.kicker.includes('视觉深度调查') &&
              teaserAudit.hero.includes('伊朗如何展开反击') &&
              teaserAudit.pick1.includes('年度一词') &&
              teaserAudit.pick2.includes('感恩不必沦为陈词滥调') &&
              teaserAudit.byline1Trans === 0 &&
              teaserAudit.byline2Trans === 0 &&
              teaserAudit.coralHasShadowBeforeScroll === false,
            `FT teaser headline audit mismatch: ${JSON.stringify(teaserAudit)}`,
          );

          // 2) Scroll down to #coral_thread so Coral Talk lazily calls attachShadow({ mode: 'open' }) (0 outer body mutations!)
          await ftPage.evaluate(() => window.scrollTo(0, 1100));
          const coralAudit = await waitForCondition(
            async () =>
              ftPage.evaluate(() => {
                const sr = document.getElementById('coral_thread')?.shadowRoot;
                if (!sr) return null;
                const p1Tr = sr.querySelector('#coral-p1 font.cf-web-trans[data-cf-injected="1"]');
                const c2Tr = sr.querySelector('#coral-c2 font.cf-web-trans[data-cf-injected="1"]');
                if (!p1Tr || !c2Tr) return null;
                const cs = window.getComputedStyle(p1Tr);
                return {
                  hasShadowStyle: Boolean(sr.querySelector('style[data-cf-shadow-style="1"]')),
                  p1Trans: (p1Tr.textContent || '').trim(),
                  c2Trans: (c2Tr.textContent || '').trim(),
                  borderLeftWidth: cs.borderLeftWidth,
                };
              }),
            { timeoutMs: 10000, intervalMs: 100, label: 'Lazy Coral open Shadow DOM comments translated' },
          );

          assert(
            coralAudit.hasShadowStyle &&
              coralAudit.p1Trans.includes('欧洲主权债券拍卖') &&
              coralAudit.c2Trans.includes('宏观经济剖析') &&
              coralAudit.borderLeftWidth === '3px',
            `Coral Shadow DOM translation failed: ${JSON.stringify(coralAudit)}`,
          );

          // 3) Scroll back to centered article column (#ft-p1) and click "agency" -> verify compact side-margin docking with 0px prose overlap!
          await ftPage.evaluate(() => window.scrollTo(0, 260));
          await ftPage.waitForTimeout(220);

          const ftWordBox = await locateWordBoundingBox(ftPage, '#ft-p1', 'agency');
          await ftPage.mouse.click(ftWordBox.cx, ftWordBox.cy);
          await ftPage.waitForSelector('[data-testid="cf-web-dict-card"]', { timeout: 6000 });

          const dockAudit = await waitForCondition(
            async () =>
              ftPage.evaluate(() => {
                const card = document.querySelector('[data-testid="cf-web-dict-card"]');
                const p1 = document.getElementById('ft-p1');
                if (!card || !p1) return null;
                const aiEl = card.querySelector('[data-testid="cf-dict-ai-context"]');
                if (aiEl && aiEl.hasAttribute('data-loading')) return null;
                const cardRect = card.getBoundingClientRect();
                const p1Rect = p1.getBoundingClientRect();
                const exEl = card.querySelector('[data-testid="cf-dict-examples"]');
                const exRect = exEl ? exEl.getBoundingClientRect() : { height: -1 };
                const horizontalOverlap =
                  Math.min(cardRect.right, p1Rect.right) - Math.max(cardRect.left, p1Rect.left);
                return {
                  placement: card.getAttribute('data-placement') || '',
                  expanded: card.getAttribute('data-expanded') || '',
                  cardWidth: Math.round(cardRect.width),
                  cardHeight: Math.round(cardRect.height),
                  horizontalOverlap: Math.round(horizontalOverlap),
                  examplesCollapsedHeight: Math.round(exRect.height),
                };
              }),
            { timeoutMs: 8000, intervalMs: 80, label: 'Side-docked compact dictionary card' },
          );

          assert(
            (dockAudit.placement === 'right-margin' || dockAudit.placement === 'left-margin') &&
              dockAudit.expanded === '0' &&
              dockAudit.cardWidth <= 306 &&
              dockAudit.horizontalOverlap <= 0 &&
              dockAudit.examplesCollapsedHeight === 0,
            `Expected non-occluding side-docked compact card, got ${JSON.stringify(dockAudit)}`,
          );

          // Click [展开英解与例句 ▾] to verify on-demand expansion
          await ftPage.locator('[data-testid="cf-dict-expand-btn"]').click();
          const expandedHeight = await ftPage.evaluate(() => {
            const exEl = document.querySelector('[data-testid="cf-dict-examples"]');
            return exEl ? Math.round(exEl.getBoundingClientRect().height) : 0;
          });
          assert(expandedHeight > 20, `Expected expanded examples height > 20px, got ${expandedHeight}`);
          await ftPage.keyboard.press('Escape');

          // 4) Select across all 4 already-translated bilingual paragraphs (> 2,000 English chars + injected Chinese + word trace)
          const selReqBefore = mock.stats.selectionTranslateRequests;
          const selectedLen = await ftPage.evaluate(() => {
            const p1 = document.getElementById('ft-p1');
            const p4 = document.getElementById('ft-p4');
            const range = document.createRange();
            range.setStartBefore(p1);
            range.setEndAfter(p4);
            const sel = window.getSelection();
            sel.removeAllRanges();
            sel.addRange(range);
            const p4Rect = p4.getBoundingClientRect();
            p4.dispatchEvent(
              new MouseEvent('mouseup', {
                bubbles: true,
                clientX: Math.min(window.innerWidth - 40, Math.max(80, p4Rect.right - 20)),
                clientY: Math.min(window.innerHeight - 50, Math.max(60, p4Rect.bottom - 10)),
              }),
            );
            return sel.toString().length;
          });

          assert(selectedLen > 2000, `Expected multi-paragraph selection > 2000 chars, got ${selectedLen}`);

          const selTrigger = ftPage.locator('[data-testid="cf-web-selection-trigger"]');
          await selTrigger.waitFor({ state: 'visible', timeout: 5000 });
          await selTrigger.click();

          const longSelResult = await waitForCondition(
            async () =>
              ftPage.evaluate(() => {
                const pop = document.querySelector('[data-testid="cf-web-selection-popover"]');
                const res = document.querySelector('[data-testid="cf-web-selection-result"]');
                if (!pop || !res) return null;
                const txt = (res.textContent || '').trim();
                if (!txt || txt.includes('正在结合全文语境')) return null;
                return {
                  isLongAttr: pop.getAttribute('data-long') || '',
                  text: txt,
                };
              }),
            { timeoutMs: 10000, intervalMs: 80, label: 'Multi-paragraph long selection translation' },
          );

          const latestSelLog = [...mock.stats.requestsLog]
            .reverse()
            .find((r) => r.kind === 'selection');

          assert(
            mock.stats.selectionTranslateRequests > selReqBefore &&
              longSelResult.isLongAttr === '1' &&
              longSelResult.text.includes('跨境清算机构') &&
              longSelResult.text.includes('宏观经济治理') &&
              longSelResult.text.includes('\n\n') &&
              latestSelLog &&
              latestSelLog.maxTokens > 2000 &&
              !latestSelLog.userPrompt.includes('跨境清算机构'),
            `Long multi-paragraph selection check failed: ${JSON.stringify({
              longSelResult,
              maxTokens: latestSelLog?.maxTokens,
            })}`,
          );

          // 5) Press Escape to close selection popover, then Alt+A to restore both Light DOM and Coral Shadow DOM cleanly
          await ftPage.keyboard.press('Escape');
          await ftPage.keyboard.press('Alt+KeyA');

          const restoredAudit = await waitForCondition(
            async () =>
              ftPage.evaluate(() => {
                const sr = document.getElementById('coral_thread')?.shadowRoot;
                const lightInjected = document.querySelectorAll('[data-cf-injected="1"]').length;
                const shadowInjected = sr ? sr.querySelectorAll('[data-cf-injected="1"]').length : -1;
                const shadowStyle = sr
                  ? sr.querySelectorAll('style[data-cf-shadow-style="1"]').length
                  : -1;
                return lightInjected === 0 && shadowInjected === 0 && shadowStyle === 0
                  ? { lightInjected, shadowInjected, shadowStyle }
                  : null;
              }),
            { timeoutMs: 6000, label: 'Clean Alt+A restore across Light DOM & Coral Shadow DOM' },
          );

          assert(
            restoredAudit.lightInjected === 0 &&
              restoredAudit.shadowInjected === 0 &&
              restoredAudit.shadowStyle === 0 &&
              ftErrors.pageErrors.length === 0 &&
              ftErrors.consoleErrors.length === 0,
            `Restore or console error audit failed: ${JSON.stringify({ restoredAudit, ftErrors })}`,
          );

          return `6 FT teaser/opinion headlines translated (0 byline false-positives), lazy Coral ShadowRoot comments pierced & styled, side-docked dict card (${dockAudit.placement}, overlap=${dockAudit.horizontalOverlap}px), ${selectedLen}-char 4-para selection translated (maxTokens=${latestSelLog.maxTokens}), clean Light+Shadow Alt+A restore`;
        } finally {
          await ftPage.close().catch(() => {});
        }
      },
    );

    // --------------------------------------------------------
    // Check 23: FT Slide-Out Comments Drawer Non-Collapse, Pre-CSS Coral ShadowRoot + about:blank Portal Iframe & Official DeepSeek Whale SVG
    // --------------------------------------------------------
    await runCheck(
      'Check 23: FT Slide-Out Comments Drawer Event/Focus Isolation, Pre-CSS Coral ShadowRoot + about:blank Portal Iframe & Official Brand SVGs',
      async () => {
        const drawerPage = await context.newPage();
        const popupCheckPage = await context.newPage();
        const drawerErrors = attachErrorCollector(drawerPage);
        try {
          await drawerPage.setViewportSize({ width: 1360, height: 900 });
          await drawerPage.goto(`${mock.origin}/ft-comments-drawer`, {
            waitUntil: 'domcontentloaded',
          });
          await drawerPage.waitForSelector('#ft-drawer-p1', { timeout: 10000 });
          await drawerPage.waitForTimeout(250);

          // 1) Verify official DeepSeek whale vector path in Popup UI
          await popupCheckPage.goto(`chrome-extension://${extensionId}/popup.html`, {
            waitUntil: 'domcontentloaded',
          });
          await popupCheckPage.waitForSelector('[data-testid="cf-refine-card"]', { timeout: 8000 });
          const iconCheck = await popupCheckPage.evaluate(() => {
            const pathD =
              document
                .querySelector('[data-testid="cf-refine-card"] svg path')
                ?.getAttribute('d') || '';
            return {
              hasOfficialWhalePath: pathD.startsWith('M23.748 4.482'),
            };
          });
          assert(
            iconCheck.hasOfficialWhalePath,
            `Expected authentic official DeepSeek whale SVG path in Popup, got ${JSON.stringify(iconCheck)}`,
          );

          // Bring drawerPage back to foreground so Chromium does not background-throttle timers/animations
          await popupCheckPage.close().catch(() => {});
          await drawerPage.bringToFront();

          // 2) Start article translation first, then click "View comments (3)" (<a href="#comments">) to open FT Comments Drawer
          await drawerPage.keyboard.press('Alt+KeyA');
          await waitForCondition(
            async () =>
              drawerPage.evaluate(() =>
                Boolean(document.querySelector('#ft-drawer-p1 font.cf-web-trans')),
              ),
            { timeoutMs: 10000, label: 'FT drawer main article translated' },
          );

          await drawerPage.locator('#ft-open-comments-btn').click();

          // Wait for Coral 1x1 pre-CSS box to clear (260ms) and auto-translate BOTH ShadowRoot comments and about:blank portal iframe comment
          const autoCommentAudit = await waitForCondition(
            async () =>
              drawerPage.evaluate(() => {
                const drawer = document.getElementById('ft-comments-drawer');
                const sr = document.getElementById('coral-shadow-container')?.shadowRoot;
                const portalDoc = (
                  document.getElementById('coral-portal-iframe')
                )?.contentDocument;
                if (!drawer || !sr || !portalDoc) return null;
                const c1Tr = sr.querySelector('#drawer-c1 font.cf-web-trans[data-cf-injected="1"]');
                const c2Tr = sr.querySelector('#drawer-c2 font.cf-web-trans[data-cf-injected="1"]');
                const portalTr = portalDoc.querySelector(
                  '#portal-c1 font.cf-web-trans[data-cf-injected="1"]',
                );
                if (!c1Tr || !c2Tr || !portalTr) return null;
                return {
                  drawerOpen: drawer.getAttribute('data-open'),
                  shadowProseGroups: sr.querySelectorAll('[data-cf-prose-group]').length,
                  c1Text: (c1Tr.textContent || '').trim(),
                  c2Text: (c2Tr.textContent || '').trim(),
                  portalText: (portalTr.textContent || '').trim(),
                  hash: window.location.hash,
                };
              }),
            {
              timeoutMs: 10000,
              intervalMs: 90,
              label: 'FT drawer Coral ShadowRoot + about:blank portal iframe auto-translated',
            },
          );

          assert(
            autoCommentAudit.drawerOpen === '1' &&
              autoCommentAudit.shadowProseGroups === 0 &&
              autoCommentAudit.hash === '#comments' &&
              autoCommentAudit.c1Text.includes('欧洲主权债券拍卖') &&
              autoCommentAudit.c2Text.includes('宏观经济剖析') &&
              autoCommentAudit.portalText.includes('宏观经济治理'),
            `FT drawer auto-translation audit failed: ${JSON.stringify(autoCommentAudit)}`,
          );

          // 3) Append a brand-new untranslated comment into the open drawer, then click ContextFlow's floating "译" ball:
          //    Drawer MUST stay open (data-open="1"), main article translation MUST stay intact, and the new comment MUST translate!
          await drawerPage.evaluate(() => {
            const sr = document.getElementById('coral-shadow-container')?.shadowRoot;
            const list = sr?.querySelector('.coral-comment-content');
            const c3 = document.createElement('div');
            c3.id = 'drawer-c3';
            c3.textContent =
              'Readers can seamlessly compare original prose with publication-grade translations.';
            list?.appendChild(c3);
          });

          const floatDock = drawerPage.locator('[data-testid="cf-web-float-dock"]');
          await floatDock.hover();
          await drawerPage.locator('[data-testid="cf-web-float-ball"]').click();

          const afterFloatClick = await waitForCondition(
            async () =>
              drawerPage.evaluate(() => {
                const drawer = document.getElementById('ft-comments-drawer');
                const sr = document.getElementById('coral-shadow-container')?.shadowRoot;
                const c3Tr = sr?.querySelector('#drawer-c3 font.cf-web-trans[data-cf-injected="1"]');
                const mainTr = document.querySelector('#ft-drawer-p1 font.cf-web-trans');
                if (!c3Tr) return null;
                return {
                  drawerOpen: drawer?.getAttribute('data-open') || '0',
                  mainStillTranslated: Boolean(mainTr),
                  c3Text: (c3Tr.textContent || '').trim(),
                };
              }),
            { timeoutMs: 8000, label: 'Catch-up comment translation on float ball click without drawer collapse' },
          );

          assert(
            afterFloatClick.drawerOpen === '1' &&
              afterFloatClick.mainStillTranslated &&
              afterFloatClick.c3Text.includes('无缝对照原文'),
            `Float ball click collapsed FT drawer or wiped article! ${JSON.stringify(afterFloatClick)}`,
          );

          // 4) Select text inside the drawer and click "✦ 精翻" -> Drawer MUST still stay open (data-open="1")!
          await drawerPage.evaluate(() => {
            const h3 = document.querySelector('#ft-comments-drawer h3');
            if (!h3) return;
            const range = document.createRange();
            range.selectNodeContents(h3);
            const sel = window.getSelection();
            sel?.removeAllRanges();
            sel?.addRange(range);
            const r = h3.getBoundingClientRect();
            h3.dispatchEvent(
              new MouseEvent('mouseup', {
                bubbles: true,
                clientX: r.left + 20,
                clientY: r.bottom - 2,
              }),
            );
          });

          const selBtn = drawerPage.locator('[data-testid="cf-web-selection-trigger"]');
          await selBtn.waitFor({ state: 'visible', timeout: 5000 });
          await selBtn.click();
          await drawerPage.waitForSelector('[data-testid="cf-web-selection-popover"]', {
            timeout: 5000,
          });

          const drawerStillOpenAfterSel = await drawerPage.evaluate(() =>
            document.getElementById('ft-comments-drawer')?.getAttribute('data-open'),
          );
          assert(
            drawerStillOpenAfterSel === '1' && drawerErrors.pageErrors.length === 0,
            `Selection translate trigger collapsed FT comments drawer! open=${drawerStillOpenAfterSel}, errors=${drawerErrors.pageErrors.join(' | ')}`,
          );

          return 'FT Comments Drawer stayed open across #comments, float-ball catch-up & selection translate; pre-CSS Coral ShadowRoot + about:blank portal iframe translated; official DeepSeek whale SVG verified';
        } finally {
          await popupCheckPage.close().catch(() => {});
          await drawerPage.close().catch(() => {});
        }
      },
    );

    // --------------------------------------------------------
    // Check 24: App Workspace Micro-Labels, Catalog Rows, Singleflight Dedup, Placeholder & [小标签] Toggle (/figma-tools-panel)
    // --------------------------------------------------------
    await runCheck(
      'Check 24: Figma Tools Panel Auto UI Micro-Labels, Catalog Rows, Singleflight Dedup, Input Placeholder & [小标签] Toggle',
      async () => {
        const figmaPage = await context.newPage();
        const figmaErrors = attachErrorCollector(figmaPage);
        try {
          await figmaPage.setViewportSize({ width: 1280, height: 860 });
          mock.resetStats();

          await figmaPage.goto(`${mock.origin}/figma-tools-panel`, {
            waitUntil: 'domcontentloaded',
          });
          await figmaPage.waitForSelector('#row-chart', { timeout: 10000 });
          await figmaPage.waitForTimeout(250);

          // 1) Press Alt+A on Figma workspace -> auto-enables UI micro-labels & routes to 设计产品 with 0 wasted Pre-Flight RTT
          await figmaPage.keyboard.press('Alt+KeyA');
          await waitForCondition(
            async () =>
              (await figmaPage
                .locator('[data-testid="cf-web-status-pill"]')
                .getAttribute('data-phase')
                .catch(() => '')) === 'ready',
            { timeoutMs: 12000, label: 'Figma tools panel phase=ready' },
          );

          const bilingualAudit = await figmaPage.evaluate(() => {
            const getTr = (sel) =>
              document.querySelector(`${sel} font.cf-web-trans[data-cf-injected="1"]`)?.textContent?.trim() || '';
            const createSvgsVisible = Array.from(document.querySelectorAll('#btn-create svg')).filter(
              (s) => getComputedStyle(s).display !== 'none',
            ).length;
            const byFigmaTrCount = Array.from(document.querySelectorAll('.by-figma')).filter((el) =>
              (el.querySelector('font.cf-web-trans')?.textContent || '').includes('Figma 出品'),
            ).length;
            const r1 = document.getElementById('row-chart')?.getBoundingClientRect();
            const r2 = document.getElementById('row-airbrush')?.getBoundingClientRect();
            const microFonts = Array.from(
              document.querySelectorAll('font.cf-web-trans[data-cf-injected="1"]'),
            ).map((el) => Number.parseFloat(getComputedStyle(el).fontSize) || 0);
            const minFontSize = microFonts.length > 0 ? Math.min(...microFonts) : 0;

            return {
              pillExpert:
                document.querySelector('[data-testid="cf-web-pill-expert"]')?.textContent?.trim() || '',
              pillUiActive:
                document.querySelector('[data-testid="cf-web-pill-uilabels"]')?.getAttribute('data-active') || '',
              badgeFree: getTr('#badge-free'),
              btnCreate: getTr('#btn-create'),
              tabFile: getTr('#tab-file'),
              tabTools: getTr('#tab-tools'),
              tabVariables: getTr('#tab-variables'),
              filterSource: getTr('#filter-source'),
              filterCategory: getTr('#filter-category'),
              rowChart: getTr('#row-chart .tool-title'),
              rowAirbrush: getTr('#row-airbrush .tool-title'),
              rowMockup: getTr('#row-mockup .tool-title'),
              rowGlyphs: getTr('#row-glyphs .tool-title'),
              byFigmaTrCount,
              searchPlaceholder: document.getElementById('search-tools')?.getAttribute('placeholder') || '',
              skippedNoiseTranslated: [
                '#drafts-zh',
                '#heading-rec',
                '#row-zh-plugin .tool-title',
                '#count-mockup',
                '#chip-shortcut',
                '#chip-svg',
              ].some((sel) => Boolean(document.querySelector(`${sel} font.cf-web-trans`))),
              createSvgsVisible,
              rowsNonOverlapping: Boolean(r1 && r2 && r1.bottom <= r2.top + 1),
              minFontSize,
            };
          });

          // Verify Singleflight deduplication: "By Figma" (8 rows in DOM) sent at most ONCE to LLM!
          const byFigmaSentCount = mock.stats.requestsLog
            .filter((r) => r.kind === 'batch')
            .reduce((sum, r) => sum + (r.userPrompt.match(/"By Figma"/g) || []).length, 0);

          assert(
            bilingualAudit.pillExpert.includes('产品设计') &&
              bilingualAudit.pillUiActive === '1' &&
              mock.stats.preflightRequests === 0 &&
              byFigmaSentCount <= 1,
            `Figma workspace routing/fast-path/dedup failed: ${JSON.stringify({ bilingualAudit, preflight: mock.stats.preflightRequests, byFigmaSentCount })}`,
          );
          assert(
            bilingualAudit.badgeFree === '免费' &&
              bilingualAudit.btnCreate.includes('创建') &&
              bilingualAudit.tabFile === '文件' &&
              bilingualAudit.tabTools === '工具' &&
              bilingualAudit.tabVariables === '变量' &&
              bilingualAudit.filterSource === '来源' &&
              bilingualAudit.filterCategory === '分类' &&
              bilingualAudit.rowChart === '图表生成器' &&
              bilingualAudit.rowAirbrush === '颗粒喷枪' &&
              bilingualAudit.rowMockup === '屏幕样机' &&
              bilingualAudit.rowGlyphs === '字形' &&
              bilingualAudit.byFigmaTrCount === 8 &&
              bilingualAudit.searchPlaceholder === 'Search all tools · 搜索全部工具',
            `Missing expected Figma micro-label or catalog translations: ${JSON.stringify(bilingualAudit)}`,
          );
          assert(
            !bilingualAudit.skippedNoiseTranslated &&
              bilingualAudit.createSvgsVisible === 1 &&
              bilingualAudit.rowsNonOverlapping &&
              bilingualAudit.minFontSize >= 12,
            `Layout/optical/noise invariants failed: ${JSON.stringify(bilingualAudit)}`,
          );

          // 2) Switch to 仅译文 -> placeholder switches to pure Chinese, Create button keeps 1 visible chevron SVG
          await figmaPage.locator('[data-testid="cf-web-float-dock"]').hover();
          await figmaPage.locator('[data-testid="cf-web-pill-mode"]').click();
          await figmaPage.waitForTimeout(120);

          const transOnlyAudit = await figmaPage.evaluate(() => ({
            mode: document.documentElement.getAttribute('data-cf-mode'),
            placeholder: document.getElementById('search-tools')?.getAttribute('placeholder') || '',
            createSvgsVisible: Array.from(document.querySelectorAll('#btn-create svg')).filter(
              (s) => getComputedStyle(s).display !== 'none',
            ).length,
          }));
          assert(
            transOnlyAudit.mode === 'translation-only' &&
              transOnlyAudit.placeholder === '搜索全部工具' &&
              transOnlyAudit.createSvgsVisible === 1,
            `Translation-only mode failed on Figma micro-labels: ${JSON.stringify(transOnlyAudit)}`,
          );

          // Switch back to 双语, then toggle [小标签] OFF -> UI labels & placeholder restore cleanly while catalog rows remain translated!
          await figmaPage.locator('[data-testid="cf-web-float-dock"]').hover();
          await figmaPage.locator('[data-testid="cf-web-pill-mode"]').click();
          await figmaPage.locator('[data-testid="cf-web-float-dock"]').hover();
          await figmaPage.locator('[data-testid="cf-web-pill-uilabels"]').click();
          await figmaPage.waitForTimeout(150);

          const uiOffAudit = await figmaPage.evaluate(() => ({
            pillUiActive:
              document.querySelector('[data-testid="cf-web-pill-uilabels"]')?.getAttribute('data-active') || '',
            badgeFreeHasTr: Boolean(document.querySelector('#badge-free font.cf-web-trans')),
            tabToolsHasTr: Boolean(document.querySelector('#tab-tools font.cf-web-trans')),
            placeholder: document.getElementById('search-tools')?.getAttribute('placeholder') || '',
            rowChartStillTr: Boolean(document.querySelector('#row-chart .tool-title font.cf-web-trans')),
          }));
          assert(
            uiOffAudit.pillUiActive === '0' &&
              !uiOffAudit.badgeFreeHasTr &&
              !uiOffAudit.tabToolsHasTr &&
              uiOffAudit.placeholder === 'Search all tools' &&
              uiOffAudit.rowChartStillTr,
            `Toggling [小标签] OFF did not cleanly isolate UI labels from catalog rows: ${JSON.stringify(uiOffAudit)}`,
          );

          // 3) Toggle [小标签] back ON -> UI labels & placeholder re-translate smoothly from memory cache
          await figmaPage.locator('[data-testid="cf-web-float-dock"]').hover();
          await figmaPage.locator('[data-testid="cf-web-pill-uilabels"]').click();
          await waitForCondition(
            async () =>
              figmaPage.evaluate(
                () =>
                  Boolean(document.querySelector('#tab-tools font.cf-web-trans')) &&
                  document.getElementById('search-tools')?.getAttribute('placeholder') ===
                    'Search all tools · 搜索全部工具',
              ),
            { timeoutMs: 8000, label: 'Re-enabling [小标签] translates tabs & placeholder' },
          );

          // 4) Press Alt+A -> 100% lossless full DOM & placeholder restoration with 0 page errors
          await figmaPage.keyboard.press('Alt+KeyA');
          await waitForCondition(
            async () =>
              figmaPage.evaluate(
                () =>
                  document.querySelectorAll('[data-cf-injected="1"]').length === 0 &&
                  document.getElementById('search-tools')?.getAttribute('placeholder') === 'Search all tools',
              ),
            { timeoutMs: 8000, label: 'Alt+A lossless restore on Figma panel' },
          );
          assert(
            figmaErrors.pageErrors.length === 0 && figmaErrors.consoleErrors.length === 0,
            `Unexpected console/page errors on Figma panel: ${JSON.stringify(figmaErrors)}`,
          );

          return `Auto UI labels + 8x Singleflight dedup ("By Figma" sent ${byFigmaSentCount}x), 0 Pre-Flight RTT, minFont=${bilingualAudit.minFontSize}px, 0 row overlap, placeholder + [小标签] toggle + Alt+A restore OK`;
        } finally {
          await figmaPage.close().catch(() => {});
        }
      },
    );

    // --------------------------------------------------------
    // Check 25: Strict OpenAI GPT-6 max_completion_tokens HealthCheck, Custom Alias 400 Negotiation & Dec-2026 Preset Model Chips
    // --------------------------------------------------------
    await runCheck(
      'Check 25: Strict OpenAI GPT-6 max_completion_tokens HealthCheck, Custom Alias 400 Self-Healing & Updated Preset Model Lists',
      async () => {
        const optPage = await context.newPage();
        const optErrors = attachErrorCollector(optPage);
        try {
          await optPage.setViewportSize({ width: 1280, height: 860 });
          await optPage.goto(`chrome-extension://${extensionId}/options.html`, {
            waitUntil: 'domcontentloaded',
          });
          await optPage.waitForSelector('[data-testid="cf-provider-item-openai"]', {
            timeout: 10000,
          });

          // 1) Switch to OpenAI provider card & verify updated Dec-2026 GPT-6 preset chips (0 gpt-4 chips!)
          await optPage.locator('[data-testid="cf-provider-item-openai"]').click();
          await optPage.waitForTimeout(120);

          const openAiDefaultModel = await optPage
            .locator('[data-testid="cf-options-model-input"]')
            .inputValue();
          const openAiPageText = await optPage.evaluate(() => document.body.innerText);
          assert(
            openAiDefaultModel === 'gpt-6-luna' &&
              openAiPageText.includes('gpt-6.1-terra') &&
              openAiPageText.includes('gpt-6.2-sol') &&
              openAiPageText.includes('gpt-6.3-astra') &&
              !openAiPageText.includes('gpt-4.1-mini') &&
              !openAiPageText.includes('gpt-4o-mini'),
            `Expected updated OpenAI GPT-6 preset chips without gpt-4 legacy entries, got model="${openAiDefaultModel}"`,
          );

          // Test OpenAI against strict /strict-openai/v1 endpoint that enforces max_completion_tokens >= 16,
          // reasoning_effort:'none' on gpt-6-luna, 'low' on gpt-6.3-astra, and SSE TTFT early-exit (< 350ms delayed tail)
          const prewarmBefore = mock.stats.prewarmRequests;
          await optPage
            .locator('[data-testid="cf-options-apikey-input"]')
            .fill('mock-openai-e2e-token-2026');
          await optPage
            .locator('[data-testid="cf-options-baseurl-input"]')
            .fill(`${mock.origin}/strict-openai/v1`);
          await optPage.locator('[data-testid="cf-test-llm-btn"]').hover();
          await optPage.waitForTimeout(300);

          const tOpenAiClick = Date.now();
          await optPage.locator('[data-testid="cf-test-llm-btn"]').click();

          const resultBadge = optPage.locator('[data-testid="cf-test-llm-result"]');
          await resultBadge.waitFor({ state: 'visible', timeout: 10000 });
          const openAiElapsedMs = Date.now() - tOpenAiClick;
          const openAiResultText = (await resultBadge.innerText()).trim();
          const lastLunaLog = [...mock.stats.requestsLog]
            .reverse()
            .find((r) => r.kind === 'healthcheck' && r.model === 'gpt-6-luna');
          assert(
            /连接成功/.test(openAiResultText),
            `Expected OpenAI gpt-6-luna strict healthCheck success, got "${openAiResultText}"`,
          );
          assert(
            mock.stats.prewarmRequests > prewarmBefore,
            `Expected speculative PREWARM_LLM GET /models call before click, got delta=${mock.stats.prewarmRequests - prewarmBefore}`,
          );
          assert(
            lastLunaLog &&
              lastLunaLog.reasoningEffort === 'none' &&
              lastLunaLog.maxTokens === 16 &&
              lastLunaLog.stream === true,
            `Expected gpt-6-luna SSE TTFT probe with reasoning_effort=none & maxTokens=16, got ${JSON.stringify(lastLunaLog)}`,
          );
          assert(
            openAiElapsedMs < 320,
            `Expected SSE first-chunk early exit before 350ms delayed tail, took ${openAiElapsedMs}ms`,
          );

          // Spot-check strict reasoning model gpt-6.3-astra sends reasoning_effort:'low' and passes on Attempt 1
          await optPage.getByRole('button', { name: 'gpt-6.3-astra' }).click();
          await optPage.waitForTimeout(100);
          await optPage.locator('[data-testid="cf-test-llm-btn"]').click();
          await resultBadge.waitFor({ state: 'visible', timeout: 10000 });
          const astraResultText = (await resultBadge.innerText()).trim();
          const lastAstraLog = [...mock.stats.requestsLog]
            .reverse()
            .find((r) => r.kind === 'healthcheck' && r.model === 'gpt-6.3-astra');
          assert(
            /连接成功/.test(astraResultText) && lastAstraLog?.reasoningEffort === 'low',
            `Expected gpt-6.3-astra reasoning_effort=low success, got text="${astraResultText}", log=${JSON.stringify(lastAstraLog)}`,
          );

          // 2) Switch to custom-llm with unprefixed alias against the same strict endpoint -> self-heals max_tokens & temperature 400s!
          await optPage.locator('[data-testid="cf-provider-item-custom-llm"]').click();
          await optPage.waitForTimeout(120);
          await optPage
            .locator('[data-testid="cf-options-apikey-input"]')
            .fill('mock-custom-alias-token-2026');
          await optPage
            .locator('[data-testid="cf-options-baseurl-input"]')
            .fill(`${mock.origin}/strict-openai/v1`);
          await optPage
            .locator('[data-testid="cf-options-model-input"]')
            .fill('corp-default-translator');
          await optPage.locator('[data-testid="cf-test-llm-btn"]').click();

          await resultBadge.waitFor({ state: 'visible', timeout: 10000 });
          const customResultText = (await resultBadge.innerText()).trim();
          assert(
            /连接成功/.test(customResultText),
            `Expected custom alias strict OpenAI 400 self-healing success, got "${customResultText}"`,
          );

          // 3) Spot-check Gemini, Claude, DeepSeek, SiliconFlow, Groq, Ollama preset models in sidebar
          const sidebarAudit = await optPage.evaluate(() => {
            const getItemText = (id) =>
              document.querySelector(`[data-testid="cf-provider-item-${id}"]`)?.textContent || '';
            return {
              deepseek: getItemText('deepseek'),
              gemini: getItemText('gemini'),
              claude: getItemText('anthropic-claude'),
              siliconflow: getItemText('siliconflow'),
              groq: getItemText('groq-llm'),
              ollama: getItemText('ollama'),
            };
          });
          assert(
            sidebarAudit.deepseek.includes('deepseek-flash') &&
              sidebarAudit.gemini.includes('gemini-helium') &&
              sidebarAudit.claude.includes('claude-haiku-5-5') &&
              sidebarAudit.siliconflow.includes('DeepSeek-V4.1-Flash') &&
              sidebarAudit.groq.includes('openai/gpt-oss-120b') &&
              sidebarAudit.ollama.includes('qwen3.5:9b'),
            `Updated preset sidebar defaults mismatch: ${JSON.stringify(sidebarAudit)}`,
          );
          assert(
            optErrors.pageErrors.length === 0,
            `Unexpected pageErrors in Check 25: ${optErrors.pageErrors.join(' | ')}`,
          );

          return `OpenAI gpt-6-luna="${openAiResultText}", custom alias 400 self-heal="${customResultText}", all 7 presets updated (0 gpt-4 legacy chips)`;
        } finally {
          await optPage.close().catch(() => {});
        }
      },
    );

    // --------------------------------------------------------
    // Check 26: Live SSE Slot Streaming + Parallel Viewport Sprint (< 420ms First Paragraph Before 480ms Pre-Flight) + Heavy-Model Speed Hint
    // --------------------------------------------------------
    await runCheck(
      'Check 26: Parallel First-Screen Sprint & Live SSE Slot Streaming (< 420ms First Paragraph Before 480ms Pre-Flight) + Backfill Cache + Heavy-Model Tip',
      async () => {
        const streamPage = await context.newPage();
        const optPage = await context.newPage();
        const streamErrors = attachErrorCollector(streamPage);
        try {
          // Ensure active profile points back to standard mock /v1 endpoint & clean cache
          const curSettings = await sendBgMessage(helperExtPage, { type: 'GET_SETTINGS' });
          assert(curSettings?.ok, 'GET_SETTINGS failed in Check 26');
          const restoredProfiles = curSettings.data.llm.profiles.map((p) =>
            p.id === 'deepseek'
              ? { ...p, baseUrl: mock.llmBaseUrl, apiKey: 'mock-deepseek-e2e-token', model: 'deepseek-flash' }
              : p,
          );
          await sendBgMessage(helperExtPage, {
            type: 'UPDATE_SETTINGS',
            patch: { llm: { activeProfileId: 'deepseek', profiles: restoredProfiles } },
          });
          await sendBgMessage(helperExtPage, { type: 'CLEAR_CACHE' });
          mock.resetStats();

          await streamPage.setViewportSize({ width: 1280, height: 860 });
          const url = `${mock.origin}/slow-stream-article`;
          await streamPage.goto(url, { waitUntil: 'domcontentloaded' });
          await streamPage.waitForSelector('#stream-h1', { timeout: 10000 });
          await streamPage.waitForTimeout(250);

          const tStart = Date.now();
          await streamPage.keyboard.press('Alt+KeyA');

          // First paragraph (#stream-h1) MUST render live BEFORE the 480ms delayed Pre-Flight finishes!
          await waitForCondition(
            async () =>
              streamPage.evaluate(() =>
                Boolean(document.querySelector('#stream-h1 > font.cf-web-trans[data-cf-injected="1"]')),
              ),
            { timeoutMs: 4000, intervalMs: 15, label: 'first streamed paragraph render' },
          );
          const firstParaMs = Date.now() - tStart;
          assert(
            firstParaMs < 420,
            `Expected first paragraph to stream live in < 420ms (before 480ms Pre-Flight finishes), took ${firstParaMs}ms`,
          );

          await waitForCondition(
            async () =>
              (await streamPage
                .locator('[data-testid="cf-web-status-pill"]')
                .getAttribute('data-phase')
                .catch(() => '')) === 'ready',
            { timeoutMs: 12000, label: 'slow-stream-article phase=ready' },
          );

          const streamAudit = await streamPage.evaluate(() => {
            const blocks = ['#stream-h1', '#stream-p1', '#stream-p2', '#stream-p3', '#stream-p4', '#stream-p5'];
            const perBlockCounts = blocks.map(
              (sel) => document.querySelectorAll(`${sel} > font.cf-web-trans[data-cf-injected="1"]`).length,
            );
            return {
              perBlockCounts,
              allExactlyOnce: perBlockCounts.every((c) => c === 1),
              rawLeaks: /<\/?(?:x|v)\d+\s*\/?>/i.test(document.body.innerText),
            };
          });
          assert(
            streamAudit.allExactlyOnce && !streamAudit.rawLeaks,
            `Streamed article DOM audit failed: ${JSON.stringify(streamAudit)}`,
          );
          assert(
            mock.stats.requestsLog.some((r) => r.kind === 'batch' && r.stream === true),
            'Expected batch requests to use stream: true SSE transport!',
          );

          // Wait briefly for fire-and-forget BACKFILL_SEGMENT_CACHE to commit, then reload -> 0 LLM calls!
          await streamPage.waitForTimeout(220);
          await streamPage.reload({ waitUntil: 'domcontentloaded' });
          await streamPage.waitForSelector('#stream-h1', { timeout: 10000 });
          await streamPage.waitForTimeout(220);
          const llmBeforeReload = mock.stats.totalLlmRequests;
          await streamPage.keyboard.press('Alt+KeyA');
          await waitForCondition(
            async () =>
              (await streamPage
                .locator('[data-testid="cf-web-status-pill"]')
                .getAttribute('data-phase')
                .catch(() => '')) === 'ready',
            { timeoutMs: 8000, intervalMs: 30, label: 'slow-stream reload cache hit ready' },
          );
          assert(
            mock.stats.totalLlmRequests === llmBeforeReload,
            `Expected 0 LLM calls after sprint backfill + reload, got +${mock.stats.totalLlmRequests - llmBeforeReload}`,
          );

          // Verify non-intrusive heavy-reasoning model speed tip + 1-click fast model switch in Options UI
          await optPage.setViewportSize({ width: 1280, height: 860 });
          await optPage.goto(`chrome-extension://${extensionId}/options.html`, {
            waitUntil: 'domcontentloaded',
          });
          await optPage.locator('[data-testid="cf-provider-item-openai"]').click();
          await optPage.getByRole('button', { name: 'gpt-6.3-astra', exact: true }).click();
          const heavyTip = optPage.locator('[data-testid="cf-heavy-model-tip"]');
          await heavyTip.waitFor({ state: 'visible', timeout: 5000 });
          await optPage.locator('[data-testid="cf-switch-fast-model-btn"]').click();
          await optPage.waitForTimeout(150);
          const switchedModel = await optPage
            .locator('[data-testid="cf-options-model-input"]')
            .inputValue();
          assert(
            switchedModel === 'gpt-6-luna' && (await heavyTip.count()) === 0,
            `Expected 1-click switch to gpt-6-luna & tip hidden, got model="${switchedModel}"`,
          );
          assert(
            streamErrors.pageErrors.length === 0,
            `Unexpected pageErrors in Check 26: ${streamErrors.pageErrors.join(' | ')}`,
          );

          return `firstParaMs=${firstParaMs}ms (<420ms before 480ms Pre-Flight), 6/6 blocks once, reload=0 LLM calls, heavy-model tip -> gpt-6-luna OK`;
        } finally {
          await optPage.close().catch(() => {});
          await streamPage.close().catch(() => {});
        }
      },
    );

    // --------------------------------------------------------
    // Check 27: Popup [还原网页原文 (Alt+A)] Click & Floating Ball Mid-Translation Cancel/Restore (/slow-stream-article)
    // --------------------------------------------------------
    await runCheck(
      'Check 27: Mid-Translation Popup [还原网页原文 (Alt+A)] & Floating Ball Cancel/Restore (0 ghost re-injections across 650ms poll)',
      async () => {
        const page = await context.newPage();
        const popupPage = await context.newPage();
        const errors = attachErrorCollector(page);
        try {
          await sendBgMessage(helperExtPage, { type: 'CLEAR_CACHE' });
          mock.resetStats();

          await page.setViewportSize({ width: 1280, height: 860 });
          const url = `${mock.origin}/slow-stream-article?v=mid-restore`;
          await page.goto(url, { waitUntil: 'domcontentloaded' });
          await page.waitForSelector('#stream-h1', { timeout: 10000 });
          await page.waitForTimeout(250);

          const tabId = await findChromeTabIdByUrl(helperExtPage, url);
          assert(typeof tabId === 'number', 'Could not resolve /slow-stream-article tabId');

          await popupPage.setViewportSize({ width: 348, height: 540 });
          await popupPage.goto(
            `chrome-extension://${extensionId}/popup.html?tabId=${tabId}`,
            { waitUntil: 'domcontentloaded' },
          );
          await popupPage.waitForSelector('[data-testid="cf-translate-btn"]', { timeout: 10000 });

          // 1) Click Translate in Popup -> wait until actively mid-translation (translating + >=1 streamed block)
          await popupPage.locator('[data-testid="cf-translate-btn"]').click();
          await waitForCondition(
            async () => {
              const info = await page.evaluate(() => ({
                phase:
                  document.querySelector('[data-testid="cf-web-status-pill"]')?.getAttribute('data-phase') || '',
                injected: document.querySelectorAll('font.cf-web-trans[data-cf-injected="1"]').length,
              }));
              const btnText = (await popupPage.locator('[data-testid="cf-translate-btn"]').innerText()).trim();
              return info.phase === 'translating' && info.injected >= 1 && btnText.includes('还原网页原文')
                ? info
                : false;
            },
            { timeoutMs: 5000, intervalMs: 20, label: 'mid-translation state with Popup restore button visible' },
          );

          // 2) Click [还原网页原文 (Alt+A)] inside Popup MID-TRANSLATION!
          await popupPage.locator('[data-testid="cf-translate-btn"]').click();

          await waitForCondition(
            async () => {
              const btnText = (await popupPage.locator('[data-testid="cf-translate-btn"]').innerText()).trim();
              const injected = await page.locator('[data-cf-injected="1"]').count();
              return btnText.includes('翻译当前网页') && injected === 0;
            },
            { timeoutMs: 3000, intervalMs: 25, label: 'Popup mid-translation restore immediate effect' },
          );

          // Wait 900ms across remaining slow SSE timers + Popup 650ms poll interval -> must stay 100% restored (0 ghost nodes)!
          await page.waitForTimeout(900);
          const afterWaitAudit = await page.evaluate(() => ({
            injected: document.querySelectorAll('[data-cf-injected="1"]').length,
            marked: document.querySelectorAll('[data-cf-translated]').length,
            modeAttr: document.documentElement.getAttribute('data-cf-mode'),
            pillExists: Boolean(document.querySelector('[data-testid="cf-web-status-pill"]')),
          }));
          const btnTextAfterWait = (
            await popupPage.locator('[data-testid="cf-translate-btn"]').innerText()
          ).trim();

          assert(
            afterWaitAudit.injected === 0 &&
              afterWaitAudit.marked === 0 &&
              afterWaitAudit.modeAttr === null &&
              !afterWaitAudit.pillExists &&
              btnTextAfterWait.includes('翻译当前网页'),
            `Mid-translation Popup restore leaked ghost nodes or reverted UI: ${JSON.stringify({ afterWaitAudit, btnTextAfterWait })}`,
          );

          // 3) Start again and click the in-page floating "译" ball MID-TRANSLATION -> must restore immediately!
          await sendBgMessage(helperExtPage, { type: 'CLEAR_CACHE' });
          await page.bringToFront();
          await page.locator('[data-testid="cf-web-float-ball"]').click();
          await waitForCondition(
            async () =>
              page.evaluate(() => {
                const phase =
                  document.querySelector('[data-testid="cf-web-status-pill"]')?.getAttribute('data-phase') || '';
                const injected = document.querySelectorAll('font.cf-web-trans[data-cf-injected="1"]').length;
                return phase === 'translating' && injected >= 1;
              }),
            { timeoutMs: 5000, intervalMs: 20, label: 'second mid-translation run for float-ball restore' },
          );

          await page.locator('[data-testid="cf-web-float-ball"]').click();
          await waitForCondition(
            async () =>
              page.evaluate(
                () =>
                  document.querySelectorAll('[data-cf-injected="1"]').length === 0 &&
                  !document.querySelector('[data-testid="cf-web-status-pill"]'),
              ),
            { timeoutMs: 3000, intervalMs: 25, label: 'float-ball mid-translation restore' },
          );
          await page.waitForTimeout(500);
          const ghostAfterFloatRestore = await page.locator('[data-cf-injected="1"]').count();
          assert(
            ghostAfterFloatRestore === 0 && errors.pageErrors.length === 0,
            `Float-ball mid-translation restore left ghost nodes or errors: ghost=${ghostAfterFloatRestore}, errors=${errors.pageErrors.join(' | ')}`,
          );

          return 'Popup [还原网页原文] & float-ball mid-translation cancel/restore verified (0 ghost nodes across 900ms SSE+poll window)';
        } finally {
          await popupPage.close().catch(() => {});
          await page.close().catch(() => {});
        }
      },
    );
  } finally {
    if (context) {
      await context.close().catch(() => {});
    }
    await mock.close().catch(() => {});
    for (const dir of [userDataDir, extCopyDir]) {
      try {
        fs.rmSync(dir, { recursive: true, force: true });
      } catch {
        // ignore transient Windows file lock on Chromium profile cleanup
      }
    }
  }
}

// ============================================================
// Main Entrypoint
// ============================================================

async function main() {
  const started = Date.now();
  await runStaticAudit();
  if (!AUDIT_ONLY) {
    await runBrowserE2E();
  }

  const passed = results.filter((r) => r.passed).length;
  const failed = results.filter((r) => !r.passed).length;
  const elapsedSec = ((Date.now() - started) / 1000).toFixed(1);

  console.log('\n================ CONTEXTFLOW WEB E2E SUMMARY ================');
  console.log(`Total: ${results.length} | PASS: ${passed} | FAIL: ${failed} | Time: ${elapsedSec}s`);
  for (const r of results) {
    console.log(`- [${r.passed ? 'PASS' : 'FAIL'}] ${r.name}${r.detail ? `: ${r.detail}` : ''}`);
  }
  if (screenshots.length > 0) {
    console.log('\nScreenshots:');
    for (const s of screenshots) {
      console.log(`Screenshot: ${s.path} | ${s.caption}`);
    }
  }
  console.log('=============================================================\n');

  process.exit(failed > 0 ? 1 : 0);
}

main().catch((err) => {
  console.error('[e2e] FATAL:', err);
  process.exit(1);
});
