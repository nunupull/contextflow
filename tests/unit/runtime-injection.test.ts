import { JSDOM } from 'jsdom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Stub WXT global macros before importing entrypoints in unit tests
(globalThis as Record<string, unknown>).defineBackground = (fn: () => void) => fn;
(globalThis as Record<string, unknown>).defineContentScript = (cfg: unknown) => cfg;

describe('Zero-Port-Error Self-Healing Runtime Injection & Idempotent Content Script', () => {
  const originalChrome = (globalThis as Record<string, unknown>).chrome;
  const originalWindow = (globalThis as Record<string, unknown>).window;
  const originalDocument = (globalThis as Record<string, unknown>).document;

  beforeEach(() => {
    vi.resetModules();
  });

  afterEach(() => {
    (globalThis as Record<string, unknown>).chrome = originalChrome;
    (globalThis as Record<string, unknown>).window = originalWindow;
    (globalThis as Record<string, unknown>).document = originalDocument;
  });

  it('returns friendly LLM_NOT_CONFIGURED error immediately when active cloud provider has no API key', async () => {
    const storageMap: Record<string, unknown> = {};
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
          url: 'https://www.noemamag.com/the-future-of-agency/',
          title: 'Noema Essay',
        })),
        sendMessage: vi.fn(),
      },
      scripting: {
        executeScript: vi.fn(),
        insertCSS: vi.fn(),
      },
    };

    const { handleToggleTabTranslate } = await import('../../entrypoints/background');
    const res = await handleToggleTabTranslate({ tabId: 42, forceAction: 'start' });

    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error.code).toBe('LLM_NOT_CONFIGURED');
      expect(res.error.message).toContain('API Key');
    }
  });

  it('self-heals pre-existing un-refreshed tabs via chrome.scripting.executeScript with zero port-closed error', async () => {
    const storageMap: Record<string, unknown> = {};
    let scriptInjected = false;

    const sendMessageMock = vi.fn(async (_tabId: number, _msg: unknown) => {
      if (!scriptInjected) {
        throw new Error('Could not establish connection. Receiving end does not exist.');
      }
      return {
        ok: true,
        state: {
          active: true,
          phase: 'analyzing',
          translatedBlocks: 0,
          totalBlocks: 12,
          resolvedExpertId: 'humanities-essay',
          resolvedExpertBadge: '人文社科',
          displayMode: 'bilingual',
          url: 'https://www.noemamag.com/essay/',
        },
      };
    });

    const insertCssMock = vi.fn(async () => undefined);
    const executeScriptMock = vi.fn(async () => {
      scriptInjected = true;
      return [];
    });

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
          url: 'https://www.noemamag.com/essay/',
          title: 'Noema Essay',
        })),
        query: vi.fn(async () => []),
        sendMessage: sendMessageMock,
      },
      scripting: {
        insertCSS: insertCssMock,
        executeScript: executeScriptMock,
      },
      action: {
        setBadgeText: vi.fn(),
        setBadgeBackgroundColor: vi.fn(),
      },
      runtime: {
        sendMessage: vi.fn(async () => undefined),
      },
    };

    const { updateSettings } = await import('../../src/storage/settings');
    await updateSettings({
      llm: {
        activeProfileId: 'deepseek',
        profiles: [
          {
            id: 'deepseek',
            apiKey: 'mock-valid-deepseek-token',
            baseUrl: 'https://api.deepseek.com/v1',
            model: 'deepseek-chat',
            name: 'DeepSeek',
            kind: 'openai-compatible',
          },
        ],
      },
    });

    const { handleToggleTabTranslate } = await import('../../entrypoints/background');
    const res = await handleToggleTabTranslate({ tabId: 77, forceAction: 'start' });

    expect(insertCssMock).toHaveBeenCalledTimes(1);
    expect(executeScriptMock).toHaveBeenCalledWith({
      target: { tabId: 77 },
      files: ['content-scripts/webpage.js'],
    });
    expect(sendMessageMock).toHaveBeenCalledTimes(2);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.data.state.active).toBe(true);
      expect(res.data.state.resolvedExpertBadge).toBe('人文社科');
    }
  });

  it('guards against duplicate content-script mounting and responds synchronously (< 1ms, return false)', async () => {
    const dom = new JSDOM(`<!DOCTYPE html><html><body><p>Philosophical reflection on planetary agency.</p></body></html>`, {
      url: 'https://www.noemamag.com/essay',
    });
    (globalThis as Record<string, unknown>).window = dom.window;
    (globalThis as Record<string, unknown>).document = dom.window.document;

    type ListenerFn = (
      msg: unknown,
      sender: unknown,
      sendResponse: (resp: unknown) => void,
    ) => boolean;
    const listeners: ListenerFn[] = [];

    (globalThis as Record<string, unknown>).chrome = {
      runtime: {
        onMessage: {
          addListener: (fn: ListenerFn) => listeners.push(fn),
        },
        sendMessage: vi.fn(async (msg: { type: string }) => {
          if (msg.type === 'GET_SETTINGS') {
            return {
              ok: false,
              error: { code: 'UNKNOWN', message: 'offline', retryable: false },
            };
          }
          return { ok: true, data: { ok: true } };
        }),
      },
    };

    const { mountContextFlowWebpageEngine } = await import(
      '../../entrypoints/webpage.content/index'
    );

    // Call twice to simulate auto-injection + manual executeScript retry
    mountContextFlowWebpageEngine();
    mountContextFlowWebpageEngine();

    expect(listeners.length).toBe(1);

    let syncReply: unknown = null;
    const keptChannelOpen = listeners[0](
      { type: 'WEBPAGE_TOGGLE_COMMAND', forceAction: 'start' },
      {},
      (resp) => {
        syncReply = resp;
      },
    );

    // Must return false (synchronous ack) and populate syncReply immediately on the same tick!
    expect(keptChannelOpen).toBe(false);
    expect(syncReply).toMatchObject({
      ok: true,
      state: {
        active: true,
        phase: 'analyzing',
        resolvedExpertId: 'humanities-essay',
      },
    });
  });
});
