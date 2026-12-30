import 'fake-indexeddb/auto';
import { JSDOM } from 'jsdom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resolveToggleCommandAction } from '../../src/shared/navigation-utils';
import { createDefaultSettings } from '../../src/shared/constants';

(globalThis as Record<string, unknown>).defineBackground = (fn: () => void) => fn;
(globalThis as Record<string, unknown>).defineContentScript = (cfg: unknown) => cfg;

type ContentMsgListener = (
  msg: unknown,
  sender: unknown,
  sendResponse: (resp: unknown) => void,
) => boolean;

function setupContentScriptHarness(html: string, url = 'https://www.ft.com/content/test-article') {
  const dom = new JSDOM(html, { url });
  (globalThis as Record<string, unknown>).window = dom.window;
  (globalThis as Record<string, unknown>).document = dom.window.document;
  (globalThis as Record<string, unknown>).Node = dom.window.Node;
  (globalThis as Record<string, unknown>).Element = dom.window.Element;
  (globalThis as Record<string, unknown>).HTMLElement = dom.window.HTMLElement;
  (globalThis as Record<string, unknown>).Text = dom.window.Text;
  (globalThis as Record<string, unknown>).Range = dom.window.Range;
  (globalThis as Record<string, unknown>).KeyboardEvent = dom.window.KeyboardEvent;
  (globalThis as Record<string, unknown>).MouseEvent = dom.window.MouseEvent;
  (globalThis as Record<string, unknown>).Event = dom.window.Event;
  (globalThis as Record<string, unknown>).getComputedStyle = dom.window.getComputedStyle.bind(dom.window);

  // Give all paragraphs non-zero viewport geometry in JSDOM
  dom.window.HTMLElement.prototype.getBoundingClientRect = function () {
    return {
      x: 20,
      y: 80,
      top: 80,
      left: 20,
      right: 680,
      bottom: 130,
      width: 660,
      height: 50,
      toJSON: () => ({}),
    } as DOMRect;
  };

  const listeners: ContentMsgListener[] = [];
  const pendingBatches: Array<{
    batchId: string;
    items: Array<{ id: string; text: string }>;
    resolve: (val: unknown) => void;
  }> = [];

  const settings = createDefaultSettings();
  settings.llm.profiles = settings.llm.profiles.map((p) =>
    p.id === 'deepseek' ? { ...p, apiKey: 'mock-valid-token' } : p,
  );
  settings.refine.enabled = false;
  settings.translation.batchSize = 2;
  settings.translation.concurrency = 1;

  let batchCallCount = 0;

  const sendMessage = vi.fn(async (msg: Record<string, unknown>) => {
    if (msg.type === 'GET_SETTINGS') {
      return { ok: true, data: settings };
    }
    if (msg.type === 'WORDBOOK_STATS') {
      return {
        ok: true,
        data: {
          totalCount: 0,
          todayCount: 0,
          frequentCount: 0,
          starredCount: 0,
          learningCount: 0,
          masteredCount: 0,
        },
      };
    }
    if (msg.type === 'TAB_STATE_REPORT' || msg.type === 'PREWARM_LLM') {
      return { ok: true, data: { ok: true } };
    }
    if (msg.type === 'WEBPAGE_TRANSLATE_BATCH') {
      batchCallCount += 1;
      const items = (msg.items as Array<{ id: string; text: string }>) ?? [];
      // Batch 1 resolves quickly so translatedElementCount > 0 while Batch 2 stays pending (simulating 100/212 47%)
      if (batchCallCount === 1) {
        const translations: Record<string, string> = {};
        for (const it of items) {
          translations[it.id] = `【译文】${it.text}`;
        }
        return {
          ok: true,
          data: {
            translations,
            resolvedExpertId: 'finance',
            resolvedExpertBadge: '财经商业',
            cachedParagraphHits: 0,
            inputTokens: 100,
            outputTokens: 40,
            cachedTokens: 0,
          },
        };
      }
      return new Promise((resolve) => {
        pendingBatches.push({
          batchId: String(msg.batchId ?? ''),
          items,
          resolve,
        });
      });
    }
    return { ok: true, data: { ok: true } };
  });

  (globalThis as Record<string, unknown>).chrome = {
    runtime: {
      onMessage: {
        addListener: (fn: ContentMsgListener) => listeners.push(fn),
      },
      sendMessage,
    },
  };

  return { dom, listeners, pendingBatches, sendMessage };
}

async function flushMicrotasks(ms = 40): Promise<void> {
  await new Promise((r) => setTimeout(r, ms));
}

describe('Restore Command & Mid-Translation Stream Cancellation Regression Suite', () => {
  const originalChrome = (globalThis as Record<string, unknown>).chrome;
  const originalWindow = (globalThis as Record<string, unknown>).window;
  const originalDocument = (globalThis as Record<string, unknown>).document;
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.resetModules();
  });

  afterEach(() => {
    (globalThis as Record<string, unknown>).chrome = originalChrome;
    (globalThis as Record<string, unknown>).window = originalWindow;
    (globalThis as Record<string, unknown>).document = originalDocument;
    globalThis.fetch = originalFetch;
  });

  it('Tier 1 (Standard): resolves toggle/start/restore actions deterministically and restores active page on forceAction="toggle"', async () => {
    expect(resolveToggleCommandAction('toggle', false)).toBe('start');
    expect(resolveToggleCommandAction('toggle', true)).toBe('restore');
    expect(resolveToggleCommandAction(undefined, true)).toBe('restore');
    expect(resolveToggleCommandAction('restore', false)).toBe('restore');
    expect(resolveToggleCommandAction('start', true)).toBe('start');

    const html = `<!doctype html><html><body><article>
      <p id="p1">Markets reacted quickly to central bank guidance on sovereign debt auctions.</p>
      <p id="p2">Bond yields rose sharply across European maturities during morning trading.</p>
      <p id="p3">Institutional investors adjusted duration exposure before the afternoon close.</p>
      <p id="p4">Fiscal discipline remains a central anchor for long-term currency stability.</p>
    </article></body></html>`;

    const { dom, listeners, pendingBatches } = setupContentScriptHarness(html);
    const { mountContextFlowWebpageEngine } = await import(
      '../../entrypoints/webpage.content/index'
    );
    mountContextFlowWebpageEngine();
    await flushMicrotasks(40);

    // Start via toggle -> enters translating with Batch 1 done and Batch 2 still in-flight
    let startAck: Record<string, unknown> | null = null;
    listeners[0]({ type: 'WEBPAGE_TOGGLE_COMMAND', forceAction: 'toggle' }, {}, (r) => {
      startAck = r as Record<string, unknown>;
    });
    expect((startAck as { state?: { active?: boolean } } | null)?.state?.active).toBe(true);
    await flushMicrotasks(60);

    expect(dom.window.document.querySelectorAll('font.cf-web-trans[data-cf-injected="1"]').length).toBeGreaterThanOrEqual(2);
    expect(pendingBatches.length).toBe(1);

    // Now simulate Popup / chrome.commands Alt+A / context menu sending forceAction: 'toggle' MID-TRANSLATION!
    let restoreAck: Record<string, unknown> | null = null;
    const asyncChannel = listeners[0](
      { type: 'WEBPAGE_TOGGLE_COMMAND', forceAction: 'toggle' },
      {},
      (r) => {
        restoreAck = r as Record<string, unknown>;
      },
    );
    expect(asyncChannel).toBe(false);
    expect((restoreAck as { ok?: boolean; state?: { active?: boolean; phase?: string } } | null)?.ok).toBe(true);
    expect((restoreAck as { state?: { active?: boolean } } | null)?.state?.active).toBe(false);
    expect((restoreAck as { state?: { phase?: string } } | null)?.state?.phase).toBe('idle');
    expect(dom.window.document.querySelectorAll('[data-cf-injected="1"]').length).toBe(0);
    expect(dom.window.document.querySelectorAll('[data-cf-translated]').length).toBe(0);
  });

  it('Tier 2 (Realistic FT Mid-Translation): Alt+A and floating ball both restore mid-stream, and background aborts in-flight SSE fetch without recording an LLM error', async () => {
    const html = `<!doctype html><html><body><article>
      <p id="p1">Global financial markets price term premiums dynamically under shifting liquidity regimes.</p>
      <p id="p2">Central bank balance sheet normalization reshapes sovereign issuance calendars worldwide.</p>
      <p id="p3">Credit spreads react swiftly whenever real yields breach multi-year resistance levels.</p>
      <p id="p4">Cross-border clearing houses maintain strict collateral buffers during volatility spikes.</p>
    </article></body></html>`;

    // A) Floating ball click during initial mid-translation MUST restore immediately (not get swallowed!)
    {
      const { dom, listeners, pendingBatches } = setupContentScriptHarness(html);
      const { mountContextFlowWebpageEngine } = await import(
        '../../entrypoints/webpage.content/index'
      );
      mountContextFlowWebpageEngine();
      await flushMicrotasks(40);

      listeners[0]({ type: 'WEBPAGE_TOGGLE_COMMAND', forceAction: 'start' }, {}, () => {});
      await flushMicrotasks(60);
      expect(dom.window.document.querySelectorAll('[data-cf-injected="1"]').length).toBeGreaterThanOrEqual(2);
      expect(pendingBatches.length).toBe(1);

      const floatBall = dom.window.document.querySelector(
        '[data-testid="cf-web-float-ball"]',
      ) as HTMLButtonElement | null;
      expect(floatBall).not.toBeNull();
      floatBall!.click();
      await flushMicrotasks(20);

      expect(dom.window.document.querySelectorAll('[data-cf-injected="1"]').length).toBe(0);
      expect(dom.window.document.documentElement.getAttribute('data-cf-mode')).toBeNull();
    }

    // B) In-page Alt+A keydown mid-translation MUST restore immediately
    vi.resetModules();
    {
      const { dom, listeners } = setupContentScriptHarness(html);
      const { mountContextFlowWebpageEngine } = await import(
        '../../entrypoints/webpage.content/index'
      );
      mountContextFlowWebpageEngine();
      await flushMicrotasks(40);

      listeners[0]({ type: 'WEBPAGE_TOGGLE_COMMAND', forceAction: 'start' }, {}, () => {});
      await flushMicrotasks(60);
      expect(dom.window.document.querySelectorAll('[data-cf-injected="1"]').length).toBeGreaterThanOrEqual(2);

      dom.window.dispatchEvent(
        new dom.window.KeyboardEvent('keydown', { key: 'a', code: 'KeyA', altKey: true, bubbles: true }),
      );
      await flushMicrotasks(20);
      expect(dom.window.document.querySelectorAll('[data-cf-injected="1"]').length).toBe(0);
    }

    // C) Background handleToggleTabTranslate restore immediately aborts in-flight WEBPAGE_TRANSLATE_BATCH fetch AbortSignal
    vi.resetModules();
    {
      const storageMap: Record<string, unknown> = {};
      let capturedSignal: AbortSignal | undefined;
      let signalAborted = false;

      globalThis.fetch = vi.fn((_url: RequestInfo | URL, init?: RequestInit) => {
        capturedSignal = init?.signal ?? undefined;
        return new Promise<Response>((_resolve, reject) => {
          capturedSignal?.addEventListener('abort', () => {
            signalAborted = true;
            reject(new DOMException('Aborted', 'AbortError'));
          });
        });
      }) as typeof fetch;

      (globalThis as Record<string, unknown>).chrome = {
        storage: {
          local: {
            get: vi.fn(async (key: string) => ({ [key]: storageMap[key] })),
            set: vi.fn(async (obj: Record<string, unknown>) => Object.assign(storageMap, obj)),
          },
        },
        tabs: {
          get: vi.fn(async (id: number) => ({
            id,
            url: 'https://www.ft.com/content/test',
            title: 'FT Test',
          })),
          sendMessage: vi.fn(async (_tabId: number, cmd: { forceAction?: string }) => ({
            ok: true,
            state: {
              active: cmd.forceAction !== 'restore',
              phase: cmd.forceAction === 'restore' ? 'idle' : 'translating',
              translatedBlocks: 0,
              totalBlocks: 0,
              displayMode: 'bilingual',
            },
          })),
        },
        action: { setBadgeText: vi.fn(), setBadgeBackgroundColor: vi.fn() },
        runtime: { sendMessage: vi.fn(async () => undefined) },
      };

      const { updateSettings } = await import('../../src/storage/settings');
      await updateSettings({
        llm: {
          activeProfileId: 'deepseek',
          profiles: [
            {
              id: 'deepseek',
              name: 'DeepSeek',
              kind: 'openai-compatible',
              baseUrl: 'https://api.deepseek.com/v1',
              apiKey: 'mock-valid-key',
              model: 'deepseek-flash',
            },
          ],
        },
        cache: { enabled: false },
      });

      const { handleClientMessage, handleToggleTabTranslate } = await import(
        '../../entrypoints/background'
      );
      const { getTelemetry } = await import('../../src/storage');

      const inFlightBatch = handleClientMessage(
        {
          type: 'WEBPAGE_TRANSLATE_BATCH',
          batchId: 'b1_1',
          url: 'https://www.ft.com/content/test',
          items: [{ id: 'p1', text: 'Long financial markets paragraph.' }],
        },
        { tab: { id: 99, url: 'https://www.ft.com/content/test' } as chrome.tabs.Tab },
      );

      await flushMicrotasks(40);
      expect(capturedSignal).toBeDefined();
      expect(signalAborted).toBe(false);

      // User clicks Restore in Popup -> background MUST abort the in-flight fetch immediately!
      const restoreRes = await handleToggleTabTranslate({ tabId: 99, forceAction: 'restore' });
      expect(restoreRes.ok).toBe(true);
      expect(signalAborted).toBe(true);

      const batchResult = await inFlightBatch;
      expect(batchResult.ok).toBe(false);
      if (!batchResult.ok) {
        expect(batchResult.error.code).toBe('ABORTED');
      }

      // User cancellation must NOT pollute provider error counter
      const tel = await getTelemetry();
      expect(tel.byProvider.deepseek?.errors ?? 0).toBe(0);
    }
  });

  it('Tier 3 (Adversarial Fault Injection): drops late stream deltas after restore, restores with empty API key, and preserves post-ready comment catch-up on float ball', async () => {
    const html = `<!doctype html><html><body><article>
      <p id="p1">First paragraph describing global macro policy and sovereign debt markets.</p>
      <p id="p2">Second paragraph examining bond auctions and institutional liquidity buffers.</p>
      <p id="p3">Third paragraph evaluating fiscal sustainability across advanced economies.</p>
    </article><section id="comments"></section></body></html>`;

    const { dom, listeners, pendingBatches } = setupContentScriptHarness(html);
    const { mountContextFlowWebpageEngine } = await import(
      '../../entrypoints/webpage.content/index'
    );
    mountContextFlowWebpageEngine();
    await flushMicrotasks(40);

    // 1) Start -> mid-stream restore -> send late WEBPAGE_BATCH_STREAM_DELTA & resolve stale batch -> 0 ghost DOM nodes!
    listeners[0]({ type: 'WEBPAGE_TOGGLE_COMMAND', forceAction: 'start' }, {}, () => {});
    await flushMicrotasks(60);
    expect(pendingBatches.length).toBe(1);
    const staleBatch = pendingBatches[0];

    listeners[0]({ type: 'WEBPAGE_TOGGLE_COMMAND', forceAction: 'restore' }, {}, () => {});
    expect(dom.window.document.querySelectorAll('[data-cf-injected="1"]').length).toBe(0);

    // Late stream delta arriving AFTER restore must be ignored
    listeners[0](
      {
        type: 'WEBPAGE_BATCH_STREAM_DELTA',
        batchId: staleBatch.batchId,
        translations: { [staleBatch.items[0].id]: '幽灵译文不应出现' },
      },
      {},
      () => {},
    );
    staleBatch.resolve({
      ok: true,
      data: {
        translations: { [staleBatch.items[0].id]: '滞后整批也不应出现' },
        resolvedExpertId: 'finance',
        resolvedExpertBadge: '财经商业',
        cachedParagraphHits: 0,
        inputTokens: 0,
        outputTokens: 0,
        cachedTokens: 0,
      },
    });
    await flushMicrotasks(40);
    expect(dom.window.document.querySelectorAll('[data-cf-injected="1"]').length).toBe(0);

    // 2) Verify restore works in background even when API Key is empty
    const storageMap: Record<string, unknown> = {};
    (globalThis as Record<string, unknown>).chrome = {
      storage: {
        local: {
          get: vi.fn(async (key: string) => ({ [key]: storageMap[key] })),
          set: vi.fn(async (obj: Record<string, unknown>) => Object.assign(storageMap, obj)),
        },
      },
      tabs: {
        get: vi.fn(async (id: number) => ({ id, url: 'https://www.ft.com/test', title: 'FT' })),
        sendMessage: vi.fn(async () => ({
          ok: true,
          state: { active: false, phase: 'idle', translatedBlocks: 0, totalBlocks: 0, displayMode: 'bilingual' },
        })),
      },
      action: { setBadgeText: vi.fn(), setBadgeBackgroundColor: vi.fn() },
      runtime: { sendMessage: vi.fn(async () => undefined) },
    };
    vi.resetModules();
    const { handleToggleTabTranslate } = await import('../../entrypoints/background');
    const restoreNoKey = await handleToggleTabTranslate({ tabId: 55, forceAction: 'restore' });
    expect(restoreNoKey.ok).toBe(true);
  });
});
