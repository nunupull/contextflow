import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowLeftRight,
  ArrowRight,
  BookOpen,
  ChevronDown,
  ChevronUp,
  Globe,
  KeyRound,
  RotateCcw,
  Settings,
  Sparkles,
} from 'lucide-react';
import { AiRefineControlCard } from '@/components/AiRefineControlCard';
import { BrandLogo, ThemeModeToggle } from '@/components/BrandLogo';
import { CaretDownSvg, Switch } from '@/components/ui';
import { createEmptyWordbookStats } from '@/components/wordbook/wordbookUtils';
import { routeExpertHeuristic } from '@/core/router';
import {
  APP_NAME,
  SOURCE_LANGUAGES,
  TARGET_LANGUAGES,
  WEBPAGE_THEME_PRESETS,
  createDefaultSettings,
  createEmptyTelemetry,
  createIdleTabTranslateState,
  getActiveLlmProfile,
  isDomainInList,
  isLlmProfileConfigured,
  normalizeHostname,
} from '@/shared/constants';
import {
  isBackgroundToClientMessage,
  sendRuntimeMessage,
} from '@/shared/messages';
import type {
  AiExpertId,
  CacheStats,
  DeepPartial,
  UsageTelemetry,
  WebRefineSettings,
  WebpageDisplayMode,
  WebpageThemePreset,
  WebpageTranslateState,
  WordbookStats,
} from '@/shared/types';
import {
  getSettings as getStoredSettingsFallback,
  updateSettings as updateStoredSettingsFallback,
} from '@/storage/settings';

// ============================================================
// ContextFlow AI 网页精翻 — 348px 零摩擦纯粹弹窗界面
// 100% 专注网页双语 AI 精翻，零高度溢出、零横向滚动
// ============================================================

interface TargetTabInfo {
  id?: number;
  url: string;
  title: string;
  hostname: string;
}

function isTranslatableWebUrl(url?: string): boolean {
  if (!url) return false;
  return /^(https?|file):\/\//i.test(url.trim());
}

/**
 * 智能解析当前关联的网页标签页：
 * 1) 支持 `?tabId=` 显式指定（方便自动化测试与外部唤起）；
 * 2) 真实工具栏弹窗：取当前窗口 active http(s)/file 标签页；
 * 3) 独立标签页打开 popup.html 时：自动回溯同窗口/全局最近访问的 http(s)/file 网页标签页。
 */
async function resolveTargetWebTab(): Promise<TargetTabInfo> {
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
      webCandidates.sort(
        (a, b) => (b.lastAccessed ?? b.index) - (a.lastAccessed ?? a.index),
      );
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

export const App: React.FC = () => {
  const [settings, setSettings] = useState<WebRefineSettings>(() =>
    createDefaultSettings(),
  );
  const [targetTab, setTargetTab] = useState<TargetTabInfo>({
    url: '',
    title: '',
    hostname: '',
  });
  const [tabState, setTabState] = useState<WebpageTranslateState>(() =>
    createIdleTabTranslateState(),
  );
  const [telemetry, setTelemetry] = useState<UsageTelemetry>(() =>
    createEmptyTelemetry(),
  );
  const [cacheStats, setCacheStats] = useState<CacheStats | null>(null);
  const [wordbookStats, setWordbookStats] = useState<WordbookStats>(() =>
    createEmptyWordbookStats(),
  );

  // 2 秒内联 API Key 快捷配置表单状态
  const [inlineKeyInput, setInlineKeyInput] = useState('');
  const [inlineBaseUrlInput, setInlineBaseUrlInput] = useState('');
  const [inlineModelInput, setInlineModelInput] = useState('');
  const [savingInlineKey, setSavingInlineKey] = useState(false);

  // 交互状态
  const [busyToggle, setBusyToggle] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [digestExpanded, setDigestExpanded] = useState(false);

  const activeProfile = useMemo(
    () => getActiveLlmProfile(settings),
    [settings],
  );
  const isProviderReady = useMemo(
    () => isLlmProfileConfigured(activeProfile),
    [activeProfile],
  );

  // 切换预置服务时同步自定义网关的输入草稿
  useEffect(() => {
    setInlineKeyInput('');
    setInlineBaseUrlInput(activeProfile.baseUrl || '');
    setInlineModelInput(activeProfile.model || '');
  }, [activeProfile.id]);

  // 初始化加载设置、目标标签页状态与缓存统计
  useEffect(() => {
    let cancelled = false;

    async function init() {
      const [settingsRes, resolvedTab, telemetryRes, cacheRes, wbStatsRes] =
        await Promise.all([
          sendRuntimeMessage({ type: 'GET_SETTINGS' }),
          resolveTargetWebTab(),
          sendRuntimeMessage({ type: 'GET_TELEMETRY' }),
          sendRuntimeMessage({ type: 'GET_CACHE_STATS' }),
          sendRuntimeMessage({ type: 'WORDBOOK_STATS' }),
        ]);

      if (cancelled) return;

      const loadedSettings = settingsRes.ok
        ? settingsRes.data
        : await getStoredSettingsFallback();
      setSettings(loadedSettings);
      setTargetTab(resolvedTab);

      if (telemetryRes.ok) setTelemetry(telemetryRes.data);
      if (cacheRes.ok) setCacheStats(cacheRes.data);
      if (wbStatsRes.ok) setWordbookStats(wbStatsRes.data);

      if (resolvedTab.id !== undefined) {
        const stateRes = await sendRuntimeMessage({
          type: 'GET_TAB_TRANSLATE_STATE',
          tabId: resolvedTab.id,
          url: resolvedTab.url,
          title: resolvedTab.title,
        });
        if (!cancelled && stateRes.ok) {
          setTabState(stateRes.data);
        }
      }
    }

    void init();
    return () => {
      cancelled = true;
    };
  }, []);

  // 监听后台实时推送的 SETTINGS_UPDATED 与 TAB_STATE_UPDATED
  useEffect(() => {
    if (typeof chrome === 'undefined' || !chrome.runtime?.onMessage) return;

    const listener = (msg: unknown) => {
      if (!isBackgroundToClientMessage(msg)) return;
      if (msg.type === 'SETTINGS_UPDATED') {
        setSettings(msg.settings);
      } else if (msg.type === 'TAB_STATE_UPDATED') {
        if (
          !targetTab.id ||
          !msg.state.tabId ||
          msg.state.tabId === targetTab.id
        ) {
          setTabState(msg.state);
          if (msg.state.phase === 'ready' || msg.state.phase === 'translating') {
            setActionError(null);
          }
        }
      } else if (msg.type === 'WORDBOOK_UPDATED') {
        setWordbookStats(msg.stats);
      }
    };

    chrome.runtime.onMessage.addListener(listener);
    return () => {
      chrome.runtime.onMessage.removeListener(listener);
    };
  }, [targetTab.id]);

  // 翻译进行中时的轻量轮询兜底（隐藏时自动跳过）
  useEffect(() => {
    if (!targetTab.id || (!tabState.active && tabState.phase !== 'analyzing' && tabState.phase !== 'translating')) return;
    const poll = async () => {
      if (document.hidden) return;
      const [stateRes, telemetryRes, cacheRes] = await Promise.all([
        sendRuntimeMessage({ type: 'GET_TAB_TRANSLATE_STATE', tabId: targetTab.id, url: targetTab.url, title: targetTab.title }),
        sendRuntimeMessage({ type: 'GET_TELEMETRY' }),
        sendRuntimeMessage({ type: 'GET_CACHE_STATS' }),
      ]);
      if (stateRes.ok) setTabState(stateRes.data);
      if (telemetryRes.ok) setTelemetry(telemetryRes.data);
      if (cacheRes.ok) setCacheStats(cacheRes.data);
    };
    const onVis = () => { if (!document.hidden) void poll(); };
    document.addEventListener('visibilitychange', onVis);
    const timer = window.setInterval(() => { void poll(); }, 650);
    return () => { document.removeEventListener('visibilitychange', onVis); window.clearInterval(timer); };
  }, [targetTab.id, targetTab.url, targetTab.title, tabState.active, tabState.phase]);

  const applySettingsPatch = useCallback(
    async (patch: DeepPartial<WebRefineSettings>) => {
      const res = await sendRuntimeMessage({
        type: 'UPDATE_SETTINGS',
        patch,
      });
      if (res.ok) {
        setSettings(res.data);
        return res.data;
      }
      const fallback = await updateStoredSettingsFallback(patch);
      setSettings(fallback);
      return fallback;
    },
    [],
  );

  // 0ms 启发式 + 实时 Pre-Flight 语义摘要双重融合专家徽章
  const liveExpertBadge = useMemo(() => {
    if (tabState.digest?.domainBadge) {
      return tabState.digest.domainBadge;
    }
    if (
      tabState.active &&
      tabState.resolvedExpertBadge &&
      tabState.resolvedExpertBadge.trim()
    ) {
      return tabState.resolvedExpertBadge;
    }
    const routed = routeExpertHeuristic({
      url: targetTab.url || tabState.url,
      title: targetTab.title,
      configuredExpertId: 'auto',
      customExperts: settings.refine.customExperts,
    });
    return routed.badge || '通用';
  }, [
    tabState.digest,
    tabState.active,
    tabState.resolvedExpertBadge,
    tabState.url,
    targetTab.url,
    targetTab.title,
    settings.refine.customExperts,
  ]);

  // 计算 Prompt 缓存 + 本地段落缓存综合节省率
  const cacheSavingPct = useMemo(() => {
    const promptTokens = telemetry.totalInputTokens;
    const cachedPromptTokens = telemetry.totalCachedTokens;
    const localHits = Math.max(
      telemetry.cacheHits,
      cacheStats?.hitCount ?? 0,
      tabState.cachedBlocks ?? 0,
    );
    const translatedParas = Math.max(
      telemetry.paragraphsTranslated,
      tabState.translatedBlocks,
    );

    const totalEquivalentUnits = promptTokens + localHits * 140;
    const savedUnits = cachedPromptTokens + localHits * 140;
    if (totalEquivalentUnits > 0 && savedUnits > 0) {
      return Math.min(99, Math.round((savedUnits / totalEquivalentUnits) * 100));
    }
    if (translatedParas > 0 && localHits > 0) {
      return Math.min(
        99,
        Math.round((localHits / (translatedParas + localHits)) * 100),
      );
    }
    return 0;
  }, [telemetry, cacheStats, tabState.cachedBlocks, tabState.translatedBlocks]);

  const openOptionsPage = useCallback(async (tab?: string) => {
    const res = await sendRuntimeMessage({ type: 'OPEN_OPTIONS', tab });
    if (res.ok && res.data.opened) return;
    try {
      if (tab && chrome?.runtime?.getURL) {
        const url = chrome.runtime.getURL(`options.html?tab=${encodeURIComponent(tab)}`);
        window.open(url, '_blank');
        return;
      }
      await chrome.runtime.openOptionsPage();
    } catch {
      if (chrome?.runtime?.getURL) {
        window.open(chrome.runtime.getURL('options.html'), '_blank');
      }
    }
  }, []);

  const handleSaveInlineApiKey = async () => {
    const trimmedKey = inlineKeyInput.trim();
    const needsCustomEndpoint = activeProfile.id === 'custom-llm';
    const nextBaseUrl = needsCustomEndpoint
      ? inlineBaseUrlInput.trim()
      : activeProfile.baseUrl;
    const nextModel = needsCustomEndpoint
      ? inlineModelInput.trim()
      : activeProfile.model;

    if (!trimmedKey && activeProfile.id !== 'ollama') {
      setActionError(`请先粘贴 ${activeProfile.name} 的 API Key`);
      return;
    }
    if (needsCustomEndpoint && (!nextBaseUrl || !nextModel)) {
      setActionError('自定义兼容服务需同时填写接口地址与模型名称');
      return;
    }

    setSavingInlineKey(true);
    setActionError(null);
    try {
      const updatedProfiles = settings.llm.profiles.map((p) =>
        p.id === activeProfile.id
          ? {
              ...p,
              apiKey: trimmedKey,
              baseUrl: nextBaseUrl,
              model: nextModel,
            }
          : p,
      );
      await applySettingsPatch({
        llm: {
          profiles: updatedProfiles,
        },
      });
      setInlineKeyInput('');
    } finally {
      setSavingInlineKey(false);
    }
  };

  const handleToggleTranslate = async () => {
    if (busyToggle) return;
    setActionError(null);

    if (!isProviderReady) {
      setActionError(
        `尚未填写 ${activeProfile.name} API Key，请直接在上方输入框粘贴密钥后即可精翻网页。`,
      );
      return;
    }

    setBusyToggle(true);
    try {
      const res = await sendRuntimeMessage({
        type: 'TOGGLE_TAB_TRANSLATE',
        tabId: targetTab.id,
        displayMode: settings.display.mode,
        theme: settings.display.theme,
      });
      if (!res.ok) {
        setActionError(res.error.message);
        return;
      }
      setTabState(res.data.state);
      if (res.data.state.error) {
        setActionError(res.data.state.error);
      }
    } finally {
      setBusyToggle(false);
    }
  };

  const handleSwitchMode = async (mode: WebpageDisplayMode) => {
    await applySettingsPatch({ display: { mode } });
    setTabState((prev) => ({ ...prev, displayMode: mode }));
    if (tabState.active && targetTab.id !== undefined) {
      await sendRuntimeMessage({
        type: 'TOGGLE_TAB_TRANSLATE',
        tabId: targetTab.id,
        forceAction: 'start',
        displayMode: mode,
        theme: settings.display.theme,
      });
    }
  };

  const handleSwitchTheme = async (theme: WebpageThemePreset) => {
    await applySettingsPatch({ display: { theme } });
    setTabState((prev) => ({ ...prev, theme }));
    if (tabState.active && targetTab.id !== undefined) {
      await sendRuntimeMessage({
        type: 'TOGGLE_TAB_TRANSLATE',
        tabId: targetTab.id,
        forceAction: 'start',
        displayMode: settings.display.mode,
        theme,
      });
    }
  };

  const handleSwapLanguages = async () => {
    const src = settings.translation.sourceLang;
    const tgt = settings.translation.targetLang;
    if (src === 'auto') return;
    await applySettingsPatch({
      translation: {
        sourceLang: tgt,
        targetLang: src,
      },
    });
  };

  const currentHostname = targetTab.hostname || tabState.hostname || '';
  const isAutoDomainEnabled = useMemo(
    () =>
      currentHostname
        ? isDomainInList(
            currentHostname,
            settings.translation.autoTranslateDomains,
          )
        : false,
    [currentHostname, settings.translation.autoTranslateDomains],
  );

  const handleToggleAutoDomain = async (enabled: boolean) => {
    if (!currentHostname) return;
    const existing = settings.translation.autoTranslateDomains;
    const nextList = enabled
      ? Array.from(new Set([...existing, currentHostname]))
      : existing.filter((d) => normalizeHostname(d) !== currentHostname);
    await applySettingsPatch({
      translation: {
        autoTranslateDomains: nextList,
      },
    });
  };

  const visibleError = actionError || (tabState.phase === 'error' ? tabState.error : null);
  const totalBlocks = Math.max(tabState.totalBlocks, tabState.translatedBlocks);
  const progressPercent =
    totalBlocks > 0
      ? Math.min(100, Math.round((tabState.translatedBlocks / totalBlocks) * 100))
      : tabState.phase === 'analyzing'
        ? 18
        : 0;

  const dictActiveSegment: 'click' | 'dblclick' | 'off' =
    !settings.dictionary.enabled || settings.dictionary.triggerMode === 'off'
      ? 'off'
      : settings.dictionary.triggerMode === 'dblclick'
        ? 'dblclick'
        : 'click';

  const clickSegmentLabel =
    settings.dictionary.enabled &&
    settings.dictionary.triggerMode === 'alt-click'
      ? 'Alt'
      : '单击';

  return (
    <main
      data-testid="cf-popup-root"
      className="flex w-[348px] max-w-[348px] flex-col gap-[8px] overflow-x-hidden bg-[var(--cf-bg)] p-[12px] text-[var(--cf-ink)] select-none"
    >
      {/* 1. 顶部品牌栏 */}
      <header className="flex h-[28px] shrink-0 items-center justify-between">
        <div className="flex min-w-0 items-center gap-[8px]">
          <BrandLogo sizePx={24} />
          <h1 className="truncate text-[14px] font-bold tracking-[-0.2px] text-[var(--cf-ink)]">
            {APP_NAME}
          </h1>
          <span
            data-testid="cf-readiness-dot"
            title={
              isProviderReady
                ? `${activeProfile.name} 已就绪`
                : `待填写 ${activeProfile.name} API Key`
            }
            className={`inline-block h-[7px] w-[7px] shrink-0 rounded-full ${
              isProviderReady ? 'bg-[#10B981]' : 'bg-[#F59E0B]'
            }`}
          />
        </div>

        <div className="flex shrink-0 items-center gap-[4px]">
          <ThemeModeToggle compact />
          <button
            type="button"
            data-testid="cf-open-options"
            aria-label="打开扩展设置中心"
            title="打开设置中心"
            onClick={() => void openOptionsPage()}
            className="inline-flex h-[28px] w-[28px] shrink-0 cursor-pointer items-center justify-center rounded-[8px] text-[var(--cf-muted)] transition-colors hover:bg-[var(--cf-well-hover)] hover:text-[var(--cf-ink)] focus:outline-none focus-visible:ring-1 focus-visible:ring-[#0284C7]"
          >
            <Settings className="h-[15px] w-[15px]" />
          </button>
        </div>
      </header>

      {/* 2. 内联 API Key 快捷启用卡片（仅在当前服务未填写密钥时呈现） */}
      {!isProviderReady && (
        <section
          data-testid="cf-inline-apikey-card"
          className="shrink-0 rounded-[12px] border border-[var(--cf-accent-border)] bg-[var(--cf-card)] p-[10px]"
        >
          <div className="mb-[7px] flex items-center justify-between gap-[6px]">
            <div className="flex min-w-0 items-center gap-[5px] text-[12px] font-medium text-[var(--cf-ink-2)]">
              <KeyRound className="h-[13px] w-[13px] shrink-0 text-[var(--cf-accent-ink)]" />
              <span className="truncate">
                {`粘贴当前服务（${activeProfile.name}）API Key 即可精翻网页`}
              </span>
            </div>
            <button
              type="button"
              data-testid="cf-inline-more-settings"
              onClick={() => void openOptionsPage('byok')}
              className="shrink-0 cursor-pointer text-[12px] font-semibold text-[var(--cf-accent-ink)] hover:underline focus:outline-none"
            >
              更多设置 →
            </button>
          </div>

          {activeProfile.id === 'custom-llm' && (
            <div className="mb-[6px] grid grid-cols-2 gap-[6px]">
              <input
                type="text"
                value={inlineBaseUrlInput}
                onChange={(e) => setInlineBaseUrlInput(e.target.value)}
                placeholder="Base URL (https://.../v1)"
                className="h-[28px] min-w-0 rounded-[7px] border border-[var(--cf-border-strong)] bg-[var(--cf-well)] px-[8px] text-[12px] text-[var(--cf-ink)] placeholder-[var(--cf-faint)] focus:border-[#0284C7] focus:outline-none"
              />
              <input
                type="text"
                value={inlineModelInput}
                onChange={(e) => setInlineModelInput(e.target.value)}
                placeholder="模型名称 (如 deepseek-flash)"
                className="h-[28px] min-w-0 rounded-[7px] border border-[var(--cf-border-strong)] bg-[var(--cf-well)] px-[8px] text-[12px] text-[var(--cf-ink)] placeholder-[var(--cf-faint)] focus:border-[#0284C7] focus:outline-none"
              />
            </div>
          )}

          <div className="flex items-center gap-[6px]">
            <input
              type="password"
              data-testid="cf-inline-apikey-input"
              aria-label="当前翻译服务 API Key"
              value={inlineKeyInput}
              onChange={(e) => setInlineKeyInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  void handleSaveInlineApiKey();
                }
              }}
              placeholder="在此粘贴 API Key（仅保存在本地）"
              className="h-[31px] min-w-0 flex-1 rounded-[8px] border border-[var(--cf-border-strong)] bg-[var(--cf-well)] px-[10px] text-[12.5px] text-[var(--cf-ink)] placeholder-[var(--cf-faint)] focus:border-[#0284C7] focus:outline-none"
            />
            <button
              type="button"
              data-testid="cf-inline-apikey-save"
              disabled={savingInlineKey}
              onClick={() => void handleSaveInlineApiKey()}
              className="cf-brand-gradient inline-flex h-[31px] shrink-0 cursor-pointer items-center justify-center rounded-[8px] px-[11px] text-[12px] font-semibold text-white shadow-sm transition-opacity disabled:opacity-50"
            >
              保存并启用
            </button>
          </div>
        </section>
      )}

      {/* 3. 双圆角语种选择器（35 源语种 -> 34 目标语种） */}
      <section
        aria-label="语言方向选择"
        className="flex h-[36px] shrink-0 items-center gap-[6px]"
      >
        <div className="relative flex h-full min-w-0 flex-1 items-center rounded-[10px] border border-[var(--cf-border)] bg-[var(--cf-card)] px-[11px] hover:border-[var(--cf-border-strong)]">
          <select
            data-testid="cf-source-lang"
            aria-label="源语言"
            value={settings.translation.sourceLang}
            onChange={(e) =>
              void applySettingsPatch({
                translation: { sourceLang: e.target.value },
              })
            }
            className="cf-native-select h-full min-w-0 flex-1 cursor-pointer truncate pr-[14px] text-[13px] font-medium text-[var(--cf-ink)] focus:outline-none"
          >
            {SOURCE_LANGUAGES.map((lang) => (
              <option key={lang.code} value={lang.code}>
                {lang.label}
              </option>
            ))}
          </select>
          <CaretDownSvg />
        </div>

        <button
          type="button"
          aria-label="互换语言"
          disabled={settings.translation.sourceLang === 'auto'}
          onClick={() => void handleSwapLanguages()}
          title={
            settings.translation.sourceLang === 'auto'
              ? '自动检测源语言'
              : '点击互换源语言与目标语言'
          }
          className={`inline-flex h-[26px] w-[24px] shrink-0 items-center justify-center rounded-[6px] text-[var(--cf-muted)] transition-colors ${
            settings.translation.sourceLang === 'auto'
              ? 'cursor-default'
              : 'cursor-pointer hover:bg-[var(--cf-well-hover)] hover:text-[var(--cf-ink)]'
          }`}
        >
          {settings.translation.sourceLang === 'auto' ? (
            <ArrowRight className="h-[14px] w-[14px]" />
          ) : (
            <ArrowLeftRight className="h-[13px] w-[13px]" />
          )}
        </button>

        <div className="relative flex h-full min-w-0 flex-1 items-center rounded-[10px] border border-[var(--cf-border)] bg-[var(--cf-card)] px-[11px] hover:border-[var(--cf-border-strong)]">
          <select
            data-testid="cf-target-lang"
            aria-label="目标语言"
            value={settings.translation.targetLang}
            onChange={(e) =>
              void applySettingsPatch({
                translation: { targetLang: e.target.value },
              })
            }
            className="cf-native-select h-full min-w-0 flex-1 cursor-pointer truncate pr-[14px] text-[13px] font-semibold text-[var(--cf-accent-ink)] focus:outline-none"
          >
            {TARGET_LANGUAGES.map((lang) => (
              <option key={lang.code} value={lang.code}>
                {lang.label}
              </option>
            ))}
          </select>
          <CaretDownSvg />
        </div>
      </section>

      {/* 4. 三行 AI 精翻核心控制卡 */}
      <AiRefineControlCard
        profiles={settings.llm.profiles}
        activeProfileId={settings.llm.activeProfileId}
        onSelectProvider={(profileId) =>
          void applySettingsPatch({ llm: { activeProfileId: profileId } })
        }
        expertId={settings.refine.expertId}
        liveExpertBadge={liveExpertBadge}
        customExperts={settings.refine.customExperts}
        onSelectExpert={(expertId: AiExpertId) =>
          void applySettingsPatch({ refine: { expertId } })
        }
        refineEnabled={settings.refine.enabled}
        onToggleRefine={(enabled) =>
          void applySettingsPatch({ refine: { enabled } })
        }
      />

      {/* 5. 主翻译动作按钮 + 对照模式/排版主题 + 实时语境摘要卡 */}
      <section className="flex shrink-0 flex-col gap-[8px] rounded-[12px] border border-[var(--cf-border)] bg-[var(--cf-card)] p-[10px]">
        <button
          type="button"
          data-testid="cf-translate-btn"
          disabled={busyToggle}
          onClick={() => void handleToggleTranslate()}
          className={`flex h-[39px] w-full shrink-0 cursor-pointer items-center justify-center gap-[8px] rounded-[8px] px-[12px] text-[13.5px] font-semibold transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0284C7] disabled:opacity-60 ${
            tabState.active
              ? 'border border-[var(--cf-teal-border)] bg-[var(--cf-teal-bg)] text-[var(--cf-teal-ink)]'
              : 'cf-brand-gradient text-white shadow-[0_3px_10px_rgba(2,132,199,0.22)]'
          }`}
        >
          {tabState.active ? (
            <>
              <RotateCcw className="h-[15px] w-[15px] shrink-0" />
              <span>还原网页原文 (Alt+A)</span>
            </>
          ) : (
            <>
              <Globe className="h-[15px] w-[15px] shrink-0" />
              <span>翻译当前网页 (Alt+A)</span>
            </>
          )}
        </button>

        {/* 实时精翻进度条 */}
        {(tabState.active ||
          tabState.phase === 'analyzing' ||
          tabState.phase === 'translating') && (
          <div
            data-testid="cf-translate-progress"
            className="flex flex-col gap-[4px] rounded-[8px] bg-[var(--cf-well)] px-[9px] py-[6px]"
          >
            <div className="flex items-center justify-between text-[12px] text-[var(--cf-ink-2)]">
              <span className="truncate">
                {tabState.phase === 'analyzing'
                  ? '正在语义预读全文语境与专有术语...'
                  : `已精翻 ${tabState.translatedBlocks}/${totalBlocks} 段`}
              </span>
              <span className="ml-[6px] shrink-0 font-semibold text-[var(--cf-accent-ink)]">
                {`${progressPercent}%`}
              </span>
            </div>
            <div className="h-[4px] w-full overflow-hidden rounded-full bg-[var(--cf-border)]">
              <div
                style={{ width: `${progressPercent}%` }}
                className="cf-brand-gradient h-full rounded-full transition-all duration-300"
              />
            </div>
          </div>
        )}

        {/* 友好中文错误提示横幅 */}
        {visibleError && (
          <div
            role="alert"
            data-testid="cf-popup-error"
            className="flex items-start gap-[6px] rounded-[8px] border border-[var(--cf-err-border)] bg-[var(--cf-err-bg)] px-[9px] py-[7px] text-[12px] leading-[17px] text-[var(--cf-err-ink)]"
          >
            <AlertCircle className="mt-[1.5px] h-[14px] w-[14px] shrink-0" />
            <span className="min-w-0 flex-1 break-words">{visibleError}</span>
          </div>
        )}

        {/* 双语对照 | 仅看译文 切换 */}
        <div className="grid h-[30px] shrink-0 grid-cols-2 gap-[4px] rounded-[8px] bg-[var(--cf-well)] p-[3px]">
          <button
            type="button"
            data-testid="cf-mode-bilingual"
            onClick={() => void handleSwitchMode('bilingual')}
            className={`cursor-pointer rounded-[6px] text-[12px] font-medium transition-colors ${
              settings.display.mode === 'bilingual'
                ? 'bg-[var(--cf-active-pill)] text-[var(--cf-ink)] shadow-sm'
                : 'text-[var(--cf-muted)] hover:text-[var(--cf-ink)]'
            }`}
          >
            双语对照
          </button>
          <button
            type="button"
            data-testid="cf-mode-trans-only"
            onClick={() => void handleSwitchMode('translation-only')}
            className={`cursor-pointer rounded-[6px] text-[12px] font-medium transition-colors ${
              settings.display.mode === 'translation-only'
                ? 'bg-[var(--cf-active-pill)] text-[var(--cf-ink)] shadow-sm'
                : 'text-[var(--cf-muted)] hover:text-[var(--cf-ink)]'
            }`}
          >
            仅看译文
          </button>
        </div>

        {/* 4 种视觉排版主题胶囊行 */}
        <div className="grid shrink-0 grid-cols-4 gap-[4px]">
          {WEBPAGE_THEME_PRESETS.map((preset) => {
            const active = settings.display.theme === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                data-testid={`cf-theme-${preset.id}`}
                title={preset.description}
                onClick={() => void handleSwitchTheme(preset.id)}
                className={`h-[26px] cursor-pointer truncate rounded-[7px] border px-[4px] text-[12px] font-medium transition-colors ${
                  active
                    ? 'border-[var(--cf-accent-border)] bg-[var(--cf-accent-bg)] text-[var(--cf-accent-ink)] font-semibold'
                    : 'border-[var(--cf-border)] bg-[var(--cf-well)] text-[var(--cf-muted)] hover:border-[var(--cf-border-strong)] hover:text-[var(--cf-ink)]'
                }`}
              >
                {preset.shortLabel}
              </button>
            );
          })}
        </div>

        {/* 当前网页语境摘要 & 已锁定术语芯片 */}
        {settings.refine.enabled && tabState.digest && (
          <div className="rounded-[9px] border border-[var(--cf-teal-border)] bg-[var(--cf-teal-bg)]">
            <button
              type="button"
              data-testid="cf-digest-chip"
              onClick={() => setDigestExpanded((prev) => !prev)}
              className="flex w-full cursor-pointer items-center justify-between gap-[6px] px-[9px] py-[6px] text-left text-[12px] font-medium text-[var(--cf-teal-ink)] focus:outline-none"
            >
              <span className="flex min-w-0 items-center gap-[5px] truncate">
                <Sparkles className="h-[12px] w-[12px] shrink-0" />
                <span className="truncate">
                  {`当前网页语境摘要 & 已锁定术语 (${tabState.digest.glossary.length})`}
                </span>
              </span>
              {digestExpanded ? (
                <ChevronUp className="h-[13px] w-[13px] shrink-0" />
              ) : (
                <ChevronDown className="h-[13px] w-[13px] shrink-0" />
              )}
            </button>

            {digestExpanded && (
              <div
                data-testid="cf-digest-panel"
                className="max-h-[104px] overflow-y-auto border-t border-[var(--cf-border)] px-[9px] py-[7px] text-[12px] leading-[17px] text-[var(--cf-ink-2)]"
              >
                {tabState.digest.globalSummary && (
                  <p className="m-0 mb-[6px] text-[var(--cf-ink)]">
                    {tabState.digest.globalSummary}
                  </p>
                )}
                {tabState.digest.glossary.length > 0 && (
                  <div className="flex flex-wrap gap-[4px]">
                    {tabState.digest.glossary.map((item, idx) => (
                      <span
                        key={`${item.source}-${idx}`}
                        className="inline-flex items-center rounded-[5px] bg-[var(--cf-card)] px-[6px] py-[2px] text-[12px] text-[var(--cf-accent-ink)]"
                      >
                        {`${item.source} → ${item.target}`}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </section>

      {/* 5.5 点词词典触发模式、原位留痕与生词本快捷栏（34px 单行） */}
      <section
        data-testid="cf-popup-wordbook-bar"
        aria-label="点词词典与单词本快捷控制"
        className="flex h-[34px] shrink-0 items-center justify-between gap-[4px] rounded-[10px] border border-[var(--cf-border)] bg-[var(--cf-card)] px-[7px]"
      >
        <div className="flex min-w-0 items-center gap-[4px]">
          <span
            className="shrink-0 text-[12px] font-medium text-[var(--cf-ink-2)]"
            title="网页点词权威词典"
          >
            点词
          </span>
          <div className="inline-flex h-[24px] shrink-0 items-center gap-[2px] rounded-[6px] bg-[var(--cf-well)] p-[2px]">
            <button
              type="button"
              data-testid="cf-dict-trigger-click"
              title={
                clickSegmentLabel === 'Alt'
                  ? '当前为 Alt+单击查词，点击切换为单击直出'
                  : '左键单击单词直接查词'
              }
              onClick={() =>
                void applySettingsPatch({
                  dictionary: { enabled: true, triggerMode: 'click' },
                })
              }
              className={`h-[20px] cursor-pointer rounded-[4px] px-[5px] text-[12px] font-medium transition-colors ${
                dictActiveSegment === 'click'
                  ? 'bg-[var(--cf-accent-bg)] text-[var(--cf-accent-ink)] font-semibold'
                  : 'text-[var(--cf-muted)] hover:text-[var(--cf-ink)]'
              }`}
            >
              {clickSegmentLabel}
            </button>
            <button
              type="button"
              data-testid="cf-dict-trigger-dblclick"
              title="双击单词弹出词典卡"
              onClick={() =>
                void applySettingsPatch({
                  dictionary: { enabled: true, triggerMode: 'dblclick' },
                })
              }
              className={`h-[20px] cursor-pointer rounded-[4px] px-[5px] text-[12px] font-medium transition-colors ${
                dictActiveSegment === 'dblclick'
                  ? 'bg-[var(--cf-accent-bg)] text-[var(--cf-accent-ink)] font-semibold'
                  : 'text-[var(--cf-muted)] hover:text-[var(--cf-ink)]'
              }`}
            >
              双击
            </button>
            <button
              type="button"
              data-testid="cf-dict-trigger-off"
              title="关闭网页点词查词"
              onClick={() =>
                void applySettingsPatch({
                  dictionary: { enabled: false, triggerMode: 'off' },
                })
              }
              className={`h-[20px] cursor-pointer rounded-[4px] px-[5px] text-[12px] font-medium transition-colors ${
                dictActiveSegment === 'off'
                  ? 'bg-[var(--cf-active-pill)] text-[var(--cf-ink)] shadow-sm'
                  : 'text-[var(--cf-muted)] hover:text-[var(--cf-ink)]'
              }`}
            >
              关
            </button>
          </div>

          <button
            type="button"
            data-testid="cf-popup-trace-toggle"
            aria-pressed={settings.dictionary.wordTrace}
            title="查词后在单词原位标注词义留痕"
            onClick={() =>
              void applySettingsPatch({
                dictionary: { wordTrace: !settings.dictionary.wordTrace },
              })
            }
            className={`inline-flex h-[24px] shrink-0 cursor-pointer items-center rounded-[6px] border px-[5px] text-[12px] font-medium whitespace-nowrap transition-colors ${
              settings.dictionary.wordTrace
                ? 'border-[var(--cf-accent-border)] bg-[var(--cf-accent-bg)] text-[var(--cf-accent-ink)] font-semibold'
                : 'border-[var(--cf-border)] bg-[var(--cf-well)] text-[var(--cf-muted)] hover:text-[var(--cf-ink)]'
            }`}
          >
            {settings.dictionary.wordTrace ? '✓ 留痕' : '留痕'}
          </button>
        </div>

        <button
          type="button"
          data-testid="cf-open-wordbook-btn"
          title="打开我的单词本"
          onClick={() => void openOptionsPage('wordbook')}
          className="inline-flex h-[24px] shrink-0 cursor-pointer items-center gap-[4px] rounded-[6px] border border-[var(--cf-accent-border)] bg-[var(--cf-accent-bg)] px-[6px] text-[12px] font-semibold whitespace-nowrap text-[var(--cf-accent-ink)] transition-colors hover:opacity-90"
        >
          <BookOpen className="h-[12px] w-[12px] shrink-0" />
          <span>{`单词本 (${wordbookStats.totalCount})`}</span>
        </button>
      </section>

      {/* 6. 底部页脚快捷控制栏：站点自动精翻 + 右侧悬浮球 + 缓存省流统计 */}
      <footer className="flex h-[30px] shrink-0 items-center justify-between gap-[4px] rounded-[10px] border border-[var(--cf-border)] bg-[var(--cf-card)] px-[7px] text-[12px] text-[var(--cf-muted)]">
        <label className="flex min-w-0 cursor-pointer items-center gap-[4px]">
          <Switch
            size="sm"
            checked={isAutoDomainEnabled}
            disabled={!currentHostname}
            onChange={(next) => void handleToggleAutoDomain(next)}
            data-testid="cf-auto-domain-toggle"
            ariaLabel="在此网站自动精翻"
          />
          <span className="truncate text-[var(--cf-ink-2)]" title={currentHostname || '当前网页'}>
            自动精翻
          </span>
        </label>

        <div className="flex shrink-0 items-center gap-[6px]">
          <label className="flex cursor-pointer items-center gap-[4px]">
            <Switch
              size="sm"
              checked={settings.display.floatingBall}
              onChange={(next) =>
                void applySettingsPatch({ display: { floatingBall: next } })
              }
              data-testid="cf-float-ball-toggle"
              ariaLabel="右侧悬浮球"
            />
            <span className="text-[var(--cf-ink-2)]">悬浮球</span>
          </label>

          <button
            type="button"
            data-testid="cf-cache-saving-pill"
            title="打开缓存与 Token 用量统计"
            onClick={() => void openOptionsPage('telemetry')}
            className="inline-flex h-[22px] shrink-0 cursor-pointer items-center gap-[3px] rounded-[5px] bg-[var(--cf-accent-bg)] px-[6px] text-[12px] font-semibold text-[var(--cf-accent-ink)] hover:opacity-90"
          >
            <span>{`省 ${cacheSavingPct}%`}</span>
          </button>
        </div>
      </footer>
    </main>
  );
};
