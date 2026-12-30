// ============================================================
// ContextFlow AI 网页精翻 — 弹窗目标标签页解析与设置页导航工具函数
// ============================================================

import { normalizeHostname } from './constants';

export type OptionsTabId = 'byok' | 'experts' | 'wordbook' | 'display' | 'telemetry';

export const VALID_OPTIONS_TABS = new Set<OptionsTabId>([
  'byok',
  'experts',
  'wordbook',
  'display',
  'telemetry',
]);

export const OPTIONS_TABS: readonly {
  id: OptionsTabId;
  label: string;
}[] = [
  { id: 'byok', label: '翻译服务' },
  { id: 'experts', label: '领域术语' },
  { id: 'wordbook', label: '单词本' },
  { id: 'display', label: '排版与交互' },
  { id: 'telemetry', label: '缓存与用量' },
];

export function parseInitialTab(): OptionsTabId {
  if (typeof window === 'undefined') return 'byok';
  const queryRaw = new URLSearchParams(window.location.search).get('tab')?.trim();
  if (queryRaw && VALID_OPTIONS_TABS.has(queryRaw as OptionsTabId)) {
    return queryRaw as OptionsTabId;
  }
  const hashRaw = window.location.hash.replace(/^#/, '').trim();
  if (hashRaw && VALID_OPTIONS_TABS.has(hashRaw as OptionsTabId)) {
    return hashRaw as OptionsTabId;
  }
  return 'byok';
}

export function parseUrlPatternList(raw: string): string[] {
  return raw
    .split(/[\n,，;；]+/)
    .map((item) => item.trim())
    .filter(Boolean);
}

export interface TargetTabInfo {
  id?: number;
  url: string;
  title: string;
  hostname: string;
}

export function isTranslatableWebUrl(url?: string): boolean {
  if (!url) return false;
  return /^(https?|file):\/\//i.test(url.trim());
}

export function resolveToggleCommandAction(
  forceAction: 'toggle' | 'start' | 'restore' | undefined,
  isActive: boolean,
): 'start' | 'restore' {
  if (forceAction === 'restore') return 'restore';
  if (forceAction === 'start') return 'start';
  return isActive ? 'restore' : 'start';
}

/**
 * 智能解析当前关联的网页标签页：
 * 1) 支持 `?tabId=` 显式指定（方便自动化测试与外部唤起）；
 * 2) 真实工具栏弹窗：取当前窗口 active http(s)/file 标签页；
 * 3) 独立标签页打开 popup.html 时：自动回溯同窗口/全局最近访问的 http(s)/file 网页标签页。
 */
export async function resolveTargetWebTab(): Promise<TargetTabInfo> {
  if (typeof chrome === 'undefined' || !chrome.tabs) {
    return { url: '', title: '', hostname: '' };
  }

  try {
    const params = new URLSearchParams(window.location.search);
    const explicitId = Number(params.get('tabId'));
    if (Number.isInteger(explicitId) && explicitId > 0 && chrome.tabs.get) {
      const explicitTab = await chrome.tabs.get(explicitId).catch(() => null);
      if (explicitTab) {
        const url = explicitTab.url || '';
        return {
          id: explicitTab.id,
          url,
          title: explicitTab.title || '',
          hostname: normalizeHostname(url),
        };
      }
    }

    const activeTabs = await chrome.tabs.query({
      active: true,
      currentWindow: true,
    });
    const active = activeTabs[0];
    if (active && isTranslatableWebUrl(active.url)) {
      const url = active.url || '';
      return {
        id: active.id,
        url,
        title: active.title || '',
        hostname: normalizeHostname(url),
      };
    }

    // 若当前聚焦页面是 chrome-extension://.../popup.html，查找窗口内最近的真实网页标签页
    const windowTabs = await chrome.tabs.query({ currentWindow: true });
    const webCandidates = windowTabs.filter((t) => isTranslatableWebUrl(t.url));
    if (webCandidates.length > 0) {
      webCandidates.sort((a, b) => (b.lastAccessed ?? b.index) - (a.lastAccessed ?? a.index));
      const picked = webCandidates[0];
      const url = picked.url || '';
      return {
        id: picked.id,
        url,
        title: picked.title || '',
        hostname: normalizeHostname(url),
      };
    }

    if (active) {
      const url = active.url || '';
      return {
        id: active.id,
        url,
        title: active.title || '',
        hostname: normalizeHostname(url),
      };
    }
  } catch {
    // 忽略受限标签查询异常
  }

  return { url: '', title: '', hostname: '' };
}
