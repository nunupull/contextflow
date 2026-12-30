// ============================================================
// ContextFlow AI 网页精翻 — Chrome 标签页广播、徽标与自愈热注入桥接模块
// ============================================================

import type {
  BackgroundToClientMessage,
  ContentCommandAck,
} from '../shared/messages';
import type { WebRefineSettings, WordbookStats } from '../shared/types';
import { ProviderError } from './errors';

export const CONTENT_SCRIPT_JS_FILE = 'content-scripts/webpage.js';
export const CONTENT_SCRIPT_CSS_FILE = 'content-scripts/webpage.css';

const tabBatchAbortControllers = new Map<number, AbortController>();

export function getOrCreateTabBatchSignal(tabId?: number): AbortSignal | undefined {
  if (typeof tabId !== 'number') return undefined;
  let ctrl = tabBatchAbortControllers.get(tabId);
  if (!ctrl || ctrl.signal.aborted) {
    ctrl = new AbortController();
    tabBatchAbortControllers.set(tabId, ctrl);
  }
  return ctrl.signal;
}

export function abortTabTranslationBatches(tabId?: number): void {
  if (typeof tabId !== 'number') return;
  const ctrl = tabBatchAbortControllers.get(tabId);
  if (ctrl) {
    tabBatchAbortControllers.delete(tabId);
    ctrl.abort();
  }
}

export function isInjectableWebUrl(url?: string): boolean {
  if (!url) return false;
  return /^https?:\/\//i.test(url.trim());
}

export function stripUrlHash(url?: string): string {
  if (!url) return '';
  const hashIdx = url.indexOf('#');
  return hashIdx >= 0 ? url.slice(0, hashIdx) : url;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function updateExtensionBadge(tabId: number | undefined, active: boolean): void {
  if (typeof tabId !== 'number' || typeof chrome === 'undefined' || !chrome.action) return;
  try {
    void chrome.action.setBadgeText({ tabId, text: active ? '译' : '' });
    if (active) {
      void chrome.action.setBadgeBackgroundColor({ tabId, color: '#0EA5E9' });
    }
  } catch {
    // ignore badge errors on closed tabs
  }
}

export function broadcastToExtensionViews(msg: BackgroundToClientMessage): void {
  if (typeof chrome === 'undefined' || !chrome.runtime?.sendMessage) return;
  try {
    void chrome.runtime.sendMessage(msg).catch(() => {
      // No open popup/options view listening — completely normal
    });
  } catch {
    // ignore
  }
}

export async function broadcastSettingsToAllTabs(settings: WebRefineSettings): Promise<void> {
  broadcastToExtensionViews({ type: 'SETTINGS_UPDATED', settings });
  if (typeof chrome === 'undefined' || !chrome.tabs?.query) return;
  try {
    const tabs = await chrome.tabs.query({});
    for (const tab of tabs) {
      if (typeof tab.id === 'number' && isInjectableWebUrl(tab.url)) {
        void chrome.tabs
          .sendMessage(tab.id, {
            type: 'SETTINGS_UPDATED',
            settings,
          } satisfies BackgroundToClientMessage)
          .catch(() => {
            // Content script not mounted on passive tab yet — harmless
          });
      }
    }
  } catch {
    // ignore
  }
}

export async function broadcastWordbookUpdated(stats: WordbookStats): Promise<void> {
  const payload: BackgroundToClientMessage = { type: 'WORDBOOK_UPDATED', stats };
  broadcastToExtensionViews(payload);
  if (typeof chrome === 'undefined' || !chrome.tabs?.query) return;
  try {
    const tabs = await chrome.tabs.query({});
    for (const tab of tabs) {
      if (typeof tab.id === 'number' && isInjectableWebUrl(tab.url)) {
        void chrome.tabs.sendMessage(tab.id, payload).catch(() => {
          // Content script not mounted on passive tab yet — harmless
        });
      }
    }
  } catch {
    // ignore
  }
}

/**
 * 向目标标签页发送指令；若目标标签页在安装/刷新扩展前已打开（无 Content Script 监听），
 * 自动调用 `chrome.scripting.insertCSS` + `chrome.scripting.executeScript` 完成自愈热注入后重发！
 */
export async function sendCommandToTabWithSelfHealing(
  tabId: number,
  command: Extract<BackgroundToClientMessage, { type: 'WEBPAGE_TOGGLE_COMMAND' }>,
): Promise<ContentCommandAck> {
  const trySend = async (): Promise<ContentCommandAck | null> => {
    try {
      const ack = (await chrome.tabs.sendMessage(tabId, command)) as ContentCommandAck | undefined;
      if (ack && typeof ack === 'object' && typeof ack.ok === 'boolean' && ack.state) {
        return ack;
      }
      return null;
    } catch {
      return null;
    }
  };

  const firstAttempt = await trySend();
  if (firstAttempt) {
    return firstAttempt;
  }

  // 自愈热注入：针对未刷新旧标签页注入 CSS 与 Content Script
  if (typeof chrome !== 'undefined' && chrome.scripting?.executeScript) {
    try {
      if (chrome.scripting.insertCSS) {
        await chrome.scripting
          .insertCSS({
            target: { tabId },
            files: [CONTENT_SCRIPT_CSS_FILE],
          })
          .catch(() => {
            // CSS may be bundled inside JS during dev mode — ignore
          });
      }
      await chrome.scripting.executeScript({
        target: { tabId },
        files: [CONTENT_SCRIPT_JS_FILE],
      });
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      throw new ProviderError({
        code: 'CONTENT_INJECTION_FAILED',
        message: '无法在当前页面注入网页精翻引擎（该页面可能受浏览器安全策略保护），请刷新网页后重试。',
        detail,
        retryable: false,
      });
    }

    await sleep(60);
    const secondAttempt = await trySend();
    if (secondAttempt) {
      return secondAttempt;
    }

    await sleep(90);
    const thirdAttempt = await trySend();
    if (thirdAttempt) {
      return thirdAttempt;
    }
  }

  throw new ProviderError({
    code: 'CONTENT_INJECTION_FAILED',
    message: '页面脚本尚未就绪，请刷新当前网页后再试。',
    retryable: true,
  });
}

export async function resolveTargetTab(explicitTabId?: number): Promise<chrome.tabs.Tab | null> {
  if (typeof chrome === 'undefined' || !chrome.tabs) return null;
  if (typeof explicitTabId === 'number') {
    try {
      return await chrome.tabs.get(explicitTabId);
    } catch {
      return null;
    }
  }
  try {
    const activeTabs = await chrome.tabs.query({ active: true, currentWindow: true });
    return activeTabs[0] ?? null;
  } catch {
    return null;
  }
}
