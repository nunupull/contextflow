import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Bell,
  BookMarked,
  BookOpen,
  Check,
  CheckCircle2,
  Database,
  Eye,
  EyeOff,
  Globe,
  Keyboard,
  KeyRound,
  Layers,
  Loader2,
  Palette,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  Sparkles,
  Trash2,
  Zap,
} from 'lucide-react';
import { BrandLogo, ThemeModeToggle } from '@/components/BrandLogo';
import {
  CaretDownSvg,
  ProviderBadgeIcon,
  Switch,
  formatCompactBytes,
  formatCompactNumber,
} from '@/components/ui';
import type { WordbookMetaPatch } from '@/components/wordbook/WordbookCardItem';
import { WordbookPanel } from '@/components/wordbook/WordbookPanel';
import { createEmptyWordbookStats } from '@/components/wordbook/wordbookUtils';
import {
  APP_NAME,
  BUILTIN_DOMAIN_EXPERTS,
  PRESET_LLM_PROFILES,
  SOURCE_LANGUAGES,
  TARGET_LANGUAGES,
  WEBPAGE_THEME_PRESETS,
  createDefaultSettings,
  createEmptyTelemetry,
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
  CustomAiExpert,
  DeepPartial,
  DictionaryTriggerMode,
  GlossaryEntry,
  HealthCheckResult,
  LlmProfile,
  StatusToastMode,
  UsageTelemetry,
  WebRefineSettings,
  WordTraceStyle,
  WordbookEntry,
  WordbookStats,
} from '@/shared/types';
import {
  getSettings as getStoredSettingsFallback,
  resetSettings as resetStoredSettingsFallback,
  updateSettings as updateStoredSettingsFallback,
} from '@/storage/settings';

// ============================================================
// ContextFlow AI 网页精翻 — 5 标签页扩展设置与个人生词本控制中心
// Tab 1: 翻译服务 BYOK | Tab 2: AI 专家与术语 | Tab 3: 我的单词本 | Tab 4: 排版与交互 | Tab 5: 缓存与用量
// ============================================================

type OptionsTabId = 'byok' | 'experts' | 'wordbook' | 'display' | 'telemetry';

const VALID_OPTIONS_TABS = new Set<OptionsTabId>([
  'byok',
  'experts',
  'wordbook',
  'display',
  'telemetry',
]);

const TABS: readonly {
  id: OptionsTabId;
  label: string;
  subtitle: string;
  icon: React.FC<{ className?: string }>;
}[] = [
  {
    id: 'byok',
    label: '翻译服务 BYOK',
    subtitle: '8 大模型服务与连通测试',
    icon: KeyRound,
  },
  {
    id: 'experts',
    label: 'AI 专家与术语',
    subtitle: '18+ 领域专家与强制术语表',
    icon: Sparkles,
  },
  {
    id: 'wordbook',
    label: '我的单词本',
    subtitle: '点词权威释义、原句溯源与闪卡背词',
    icon: BookOpen,
  },
  {
    id: 'display',
    label: '排版与交互',
    subtitle: '双语主题预览、点词设置与域名规则',
    icon: Palette,
  },
  {
    id: 'telemetry',
    label: '缓存与用量',
    subtitle: '持久化缓存与 Prompt 命中统计',
    icon: Activity,
  },
];

function parseInitialTab(): OptionsTabId {
  if (typeof window === 'undefined') return 'byok';
  const queryRaw = new URLSearchParams(window.location.search)
    .get('tab')
    ?.trim();
  if (queryRaw && VALID_OPTIONS_TABS.has(queryRaw as OptionsTabId)) {
    return queryRaw as OptionsTabId;
  }
  const hashRaw = window.location.hash.replace(/^#/, '').trim();
  if (hashRaw && VALID_OPTIONS_TABS.has(hashRaw as OptionsTabId)) {
    return hashRaw as OptionsTabId;
  }
  return 'byok';
}

function parseUrlPatternList(raw: string): string[] {
  return raw
    .split(/[\n,，;；]+/)
    .map((item) => item.trim())
    .filter(Boolean);
}

export const App: React.FC = () => {
  const [activeTab, setActiveTab] = useState<OptionsTabId>(() =>
    parseInitialTab(),
  );
  const [settings, setSettings] = useState<WebRefineSettings>(() =>
    createDefaultSettings(),
  );
  const [telemetry, setTelemetry] = useState<UsageTelemetry>(() =>
    createEmptyTelemetry(),
  );
  const [cacheStats, setCacheStats] = useState<CacheStats>({
    entryCount: 0,
    digestCount: 0,
    estimatedBytes: 0,
    maxEntries: 5000,
    hitCount: 0,
  });
  const [toastText, setToastText] = useState<string | null>(null);

  // Tab 1: BYOK 服务编辑状态
  const [selectedProviderId, setSelectedProviderId] = useState<string>('deepseek');
  const [providerInitialized, setProviderInitialized] = useState(false);
  const [showApiKey, setShowApiKey] = useState(false);
  const [testingLlm, setTestingLlm] = useState(false);
  const [testResults, setTestResults] = useState<
    Record<string, HealthCheckResult>
  >({});

  // Tab 2: 自定义 AI 专家表单与全局术语表状态
  const [editingExpertId, setEditingExpertId] = useState<string | null>(null);
  const [customName, setCustomName] = useState('');
  const [customBadge, setCustomBadge] = useState('');
  const [customUrls, setCustomUrls] = useState('');
  const [customDesc, setCustomDesc] = useState('');
  const [customPrompt, setCustomPrompt] = useState('');
  const [expertFormError, setExpertFormError] = useState<string | null>(null);
  const [expertCategoryFilter, setExpertCategoryFilter] = useState<
    'all' | 'domain' | 'style'
  >('all');
  const [expandedBuiltinPromptId, setExpandedBuiltinPromptId] = useState<
    string | null
  >(null);

  const [glossarySource, setGlossarySource] = useState('');
  const [glossaryTarget, setGlossaryTarget] = useState('');
  const [glossaryKeepOriginal, setGlossaryKeepOriginal] = useState(false);

  // Tab 3: 域名白名单与黑名单输入
  const [whitelistInput, setWhitelistInput] = useState('');
  const [blacklistInput, setBlacklistInput] = useState('');

  // Tab 4: 缓存清理状态
  const [clearingCache, setClearingCache] = useState(false);

  // 我的单词本状态与实时同步
  const [wordbookEntries, setWordbookEntries] = useState<WordbookEntry[]>([]);
  const [wordbookStats, setWordbookStats] = useState<WordbookStats>(() =>
    createEmptyWordbookStats(),
  );
  const [loadingWordbook, setLoadingWordbook] = useState(true);

  const flashToast = useCallback((msg: string) => {
    setToastText(msg);
    window.setTimeout(() => {
      setToastText((prev) => (prev === msg ? null : prev));
    }, 2400);
  }, []);

  const refreshTelemetryAndCache = useCallback(async () => {
    const [telRes, cacheRes] = await Promise.all([
      sendRuntimeMessage({ type: 'GET_TELEMETRY' }),
      sendRuntimeMessage({ type: 'GET_CACHE_STATS' }),
    ]);
    if (telRes.ok) setTelemetry(telRes.data);
    if (cacheRes.ok) setCacheStats(cacheRes.data);
  }, []);

  const refreshWordbook = useCallback(async () => {
    try {
      const res = await sendRuntimeMessage({ type: 'WORDBOOK_LIST' });
      if (res.ok) {
        setWordbookEntries(res.data.entries);
        setWordbookStats(res.data.stats);
      }
    } finally {
      setLoadingWordbook(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    async function loadAll() {
      const settingsRes = await sendRuntimeMessage({ type: 'GET_SETTINGS' });
      const loaded = settingsRes.ok
        ? settingsRes.data
        : await getStoredSettingsFallback();
      if (cancelled) return;
      setSettings(loaded);
      setSelectedProviderId(loaded.llm.activeProfileId);
      setProviderInitialized(true);
      await Promise.all([refreshTelemetryAndCache(), refreshWordbook()]);
    }
    void loadAll();
    return () => {
      cancelled = true;
    };
  }, [refreshTelemetryAndCache, refreshWordbook]);

  // 支持 URL ?tab= 或 #wordbook 动态跳转响应
  useEffect(() => {
    const syncFromUrl = () => {
      setActiveTab(parseInitialTab());
    };
    window.addEventListener('hashchange', syncFromUrl);
    window.addEventListener('popstate', syncFromUrl);
    return () => {
      window.removeEventListener('hashchange', syncFromUrl);
      window.removeEventListener('popstate', syncFromUrl);
    };
  }, []);

  // 监听跨页面配置同步与网页点词生词本实时广播
  useEffect(() => {
    if (typeof chrome === 'undefined' || !chrome.runtime?.onMessage) return;
    const listener = (msg: unknown) => {
      if (!isBackgroundToClientMessage(msg)) return;
      if (msg.type === 'SETTINGS_UPDATED') {
        setSettings(msg.settings);
        if (!providerInitialized) {
          setSelectedProviderId(msg.settings.llm.activeProfileId);
          setProviderInitialized(true);
        }
      } else if (msg.type === 'WORDBOOK_UPDATED') {
        setWordbookStats(msg.stats);
        void refreshWordbook();
      }
    };
    chrome.runtime.onMessage.addListener(listener);
    return () => chrome.runtime.onMessage.removeListener(listener);
  }, [providerInitialized, refreshWordbook]);

  // 切换到对应标签页时自动刷新最新数据
  useEffect(() => {
    if (activeTab === 'telemetry') {
      void refreshTelemetryAndCache();
    } else if (activeTab === 'wordbook') {
      void refreshWordbook();
    }
  }, [activeTab, refreshTelemetryAndCache, refreshWordbook]);

  const applySettingsPatch = useCallback(
    async (patch: DeepPartial<WebRefineSettings>, toast?: string) => {
      const res = await sendRuntimeMessage({ type: 'UPDATE_SETTINGS', patch });
      if (res.ok) {
        setSettings(res.data);
        if (toast) flashToast(toast);
        return res.data;
      }
      const fallback = await updateStoredSettingsFallback(patch);
      setSettings(fallback);
      if (toast) flashToast(toast);
      return fallback;
    },
    [flashToast],
  );

  const selectedProfile: LlmProfile = useMemo(() => {
    return (
      settings.llm.profiles.find((p) => p.id === selectedProviderId) ??
      settings.llm.profiles.find((p) => p.id === settings.llm.activeProfileId) ??
      settings.llm.profiles[0]
    );
  }, [settings.llm.profiles, settings.llm.activeProfileId, selectedProviderId]);

  const updateSelectedProfileField = useCallback(
    async (fieldPatch: Partial<LlmProfile>, toast?: string) => {
      const nextProfiles = settings.llm.profiles.map((p) =>
        p.id === selectedProfile.id ? { ...p, ...fieldPatch } : p,
      );
      setSettings((prev) => ({
        ...prev,
        llm: {
          ...prev.llm,
          profiles: nextProfiles,
        },
      }));
      await applySettingsPatch({ llm: { profiles: nextProfiles } }, toast);
    },
    [settings.llm.profiles, selectedProfile.id, applySettingsPatch],
  );

  const handleResetProviderToPreset = async () => {
    const preset = PRESET_LLM_PROFILES.find((p) => p.id === selectedProfile.id);
    if (!preset) return;
    await updateSelectedProfileField(
      {
        baseUrl: preset.baseUrl,
        model: preset.model,
        thinkingBudget: preset.thinkingBudget,
      },
      `已恢复 ${preset.name} 默认接口地址与模型`,
    );
  };

  const handleTestLlmConnection = async () => {
    setTestingLlm(true);
    setTestResults((prev) => {
      const copy = { ...prev };
      delete copy[selectedProfile.id];
      return copy;
    });

    try {
      // 确保当前草稿已持久化，再发起后台连通性探测
      await applySettingsPatch({
        llm: {
          profiles: settings.llm.profiles,
        },
      });
      const res = await sendRuntimeMessage({
        type: 'TEST_LLM',
        profile: selectedProfile,
      });
      if (res.ok) {
        setTestResults((prev) => ({ ...prev, [selectedProfile.id]: res.data }));
      } else {
        setTestResults((prev) => ({
          ...prev,
          [selectedProfile.id]: {
            ok: false,
            errorCode: res.error.code,
            error: res.error.message,
            message: res.error.message,
          },
        }));
      }
    } finally {
      setTestingLlm(false);
    }
  };

  // ============================================================
  // Tab 2: 自定义 AI 专家 CRUD 与全局术语表逻辑
  // ============================================================

  const resetCustomExpertForm = () => {
    setEditingExpertId(null);
    setCustomName('');
    setCustomBadge('');
    setCustomUrls('');
    setCustomDesc('');
    setCustomPrompt('');
    setExpertFormError(null);
  };

  const handleEditCustomExpert = (expert: CustomAiExpert) => {
    setEditingExpertId(expert.id);
    setCustomName(expert.name);
    setCustomBadge(expert.badge);
    setCustomUrls((expert.urlPatterns ?? []).join(', '));
    setCustomDesc(expert.description ?? '');
    setCustomPrompt(expert.systemPrompt);
    setExpertFormError(null);
  };

  const handleSaveCustomExpert = async () => {
    const name = customName.trim();
    const prompt = customPrompt.trim();
    if (!name) {
      setExpertFormError('请填写自定义专家名称');
      return;
    }
    if (!prompt) {
      setExpertFormError('请填写专家系统提示词（System Prompt）');
      return;
    }

    const badge = customBadge.trim() || name.slice(0, 8);
    const urlPatterns = parseUrlPatternList(customUrls);
    const id =
      editingExpertId ||
      `custom-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

    const nextItem: CustomAiExpert = {
      id,
      name,
      badge,
      ...(customDesc.trim() ? { description: customDesc.trim() } : {}),
      systemPrompt: prompt,
      urlPatterns,
    };

    const existing = settings.refine.customExperts;
    const nextList = editingExpertId
      ? existing.map((item) => (item.id === editingExpertId ? nextItem : item))
      : [...existing, nextItem];

    await applySettingsPatch(
      {
        refine: {
          customExperts: nextList,
        },
      },
      editingExpertId ? `已更新专家「${name}」` : `已创建自定义专家「${name}」`,
    );
    resetCustomExpertForm();
  };

  const handleDeleteCustomExpert = async (id: string) => {
    const nextList = settings.refine.customExperts.filter((c) => c.id !== id);
    const nextExpertId: AiExpertId =
      settings.refine.expertId === id ? 'auto' : settings.refine.expertId;
    await applySettingsPatch(
      {
        refine: {
          expertId: nextExpertId,
          customExperts: nextList,
        },
      },
      '已删除自定义专家',
    );
    if (editingExpertId === id) {
      resetCustomExpertForm();
    }
  };

  const handleAddGlossaryEntry = async () => {
    const source = glossarySource.trim();
    const target = glossaryKeepOriginal ? source : glossaryTarget.trim();
    if (!source) return;
    if (!glossaryKeepOriginal && !target) return;

    const entry: GlossaryEntry = {
      source,
      target,
      keepOriginal: glossaryKeepOriginal || source === target,
    };

    const filtered = settings.translation.customGlossary.filter(
      (g) => g.source.toLowerCase() !== source.toLowerCase(),
    );
    await applySettingsPatch(
      {
        translation: {
          customGlossary: [...filtered, entry],
        },
      },
      `已添加强制术语：${source} → ${target}`,
    );
    setGlossarySource('');
    setGlossaryTarget('');
    setGlossaryKeepOriginal(false);
  };

  const handleRemoveGlossaryEntry = async (source: string) => {
    const nextList = settings.translation.customGlossary.filter(
      (g) => g.source !== source,
    );
    await applySettingsPatch(
      {
        translation: {
          customGlossary: nextList,
        },
      },
      '已移除术语',
    );
  };

  // ============================================================
  // Tab 3: 域名白名单 / 黑名单操作
  // ============================================================

  const handleAddWhitelistDomain = async () => {
    const host = normalizeHostname(whitelistInput);
    if (!host) return;
    const next = Array.from(
      new Set([...settings.translation.autoTranslateDomains, host]),
    );
    await applySettingsPatch(
      { translation: { autoTranslateDomains: next } },
      `已加入自动精翻白名单：${host}`,
    );
    setWhitelistInput('');
  };

  const handleRemoveWhitelistDomain = async (domain: string) => {
    const next = settings.translation.autoTranslateDomains.filter(
      (d) => d !== domain,
    );
    await applySettingsPatch({ translation: { autoTranslateDomains: next } });
  };

  const handleAddBlacklistDomain = async () => {
    const host = normalizeHostname(blacklistInput);
    if (!host) return;
    const next = Array.from(
      new Set([...settings.translation.excludedDomains, host]),
    );
    await applySettingsPatch(
      { translation: { excludedDomains: next } },
      `已加入不翻译黑名单：${host}`,
    );
    setBlacklistInput('');
  };

  const handleRemoveBlacklistDomain = async (domain: string) => {
    const next = settings.translation.excludedDomains.filter(
      (d) => d !== domain,
    );
    await applySettingsPatch({ translation: { excludedDomains: next } });
  };

  // ============================================================
  // Tab 4: 缓存清理与用量重置
  // ============================================================

  const handleClearCache = async () => {
    setClearingCache(true);
    try {
      const res = await sendRuntimeMessage({ type: 'CLEAR_CACHE' });
      if (res.ok) {
        setCacheStats(res.data.stats);
        flashToast(`已清空本地持久化翻译缓存（共清理 ${res.data.deleted} 条）`);
      }
    } finally {
      setClearingCache(false);
    }
  };

  const handleResetTelemetry = async () => {
    const res = await sendRuntimeMessage({ type: 'RESET_TELEMETRY' });
    if (res.ok) {
      setTelemetry(res.data);
      flashToast('已重置 Token 与费用统计');
    }
  };

  const handleResetAllSettings = async () => {
    const res = await sendRuntimeMessage({ type: 'RESET_SETTINGS' });
    const resetData = res.ok ? res.data : await resetStoredSettingsFallback();
    setSettings(resetData);
    setSelectedProviderId(resetData.llm.activeProfileId);
    flashToast('已恢复默认配置');
  };

  // ============================================================
  // 我的单词本 CRUD 与导入清空操作
  // ============================================================

  const handleUpdateWordbookMeta = useCallback(
    async (id: string, patch: WordbookMetaPatch) => {
      setWordbookEntries((prev) =>
        prev.map((item) =>
          item.id === id
            ? {
                ...item,
                ...(patch.starred !== undefined
                  ? { starred: patch.starred }
                  : {}),
                ...(patch.status !== undefined ? { status: patch.status } : {}),
                ...(patch.note !== undefined ? { note: patch.note } : {}),
                ...(patch.markReviewed ? { lastReviewedAt: Date.now() } : {}),
              }
            : item,
        ),
      );
      const res = await sendRuntimeMessage({
        type: 'WORDBOOK_UPDATE_META',
        id,
        patch,
      });
      if (res.ok) {
        setWordbookStats(res.data.stats);
        if (res.data.entry) {
          const updated = res.data.entry;
          setWordbookEntries((prev) =>
            prev.map((item) => (item.id === id ? updated : item)),
          );
        }
      } else {
        await refreshWordbook();
      }
    },
    [refreshWordbook],
  );

  const handleDeleteWordbookEntry = useCallback(
    async (id: string) => {
      const target = wordbookEntries.find((e) => e.id === id);
      setWordbookEntries((prev) => prev.filter((item) => item.id !== id));
      const res = await sendRuntimeMessage({ type: 'WORDBOOK_DELETE', id });
      if (res.ok) {
        setWordbookStats(res.data.stats);
        flashToast(
          target ? `已从单词本移除「${target.word}」` : '已从单词本移除该词条',
        );
      } else {
        await refreshWordbook();
      }
    },
    [wordbookEntries, flashToast, refreshWordbook],
  );

  const handleClearWordbook = useCallback(async () => {
    const res = await sendRuntimeMessage({ type: 'WORDBOOK_CLEAR' });
    if (res.ok) {
      setWordbookEntries([]);
      setWordbookStats(res.data.stats);
      flashToast(`已清空单词本（共清理 ${res.data.deletedCount} 个词条）`);
    }
  }, [flashToast]);

  const handleImportWordbookEntries = useCallback(
    async (entries: WordbookEntry[]) => {
      const res = await sendRuntimeMessage({
        type: 'WORDBOOK_IMPORT',
        entries,
      });
      if (res.ok) {
        setWordbookStats(res.data.stats);
        await refreshWordbook();
        flashToast(`成功导入 ${res.data.importedCount} 个生词条目`);
      } else {
        flashToast(res.error.message || '导入生词失败');
      }
    },
    [refreshWordbook, flashToast],
  );

  const promptCacheHitRate = useMemo(() => {
    if (telemetry.totalInputTokens <= 0) return 0;
    return Math.min(
      100,
      Math.round(
        (telemetry.totalCachedTokens / telemetry.totalInputTokens) * 100,
      ),
    );
  }, [telemetry.totalCachedTokens, telemetry.totalInputTokens]);

  const filteredBuiltinExperts = useMemo(() => {
    if (expertCategoryFilter === 'all') return BUILTIN_DOMAIN_EXPERTS;
    return BUILTIN_DOMAIN_EXPERTS.filter(
      (item) => item.category === expertCategoryFilter,
    );
  }, [expertCategoryFilter]);

  const activeTestResult = testResults[selectedProfile.id];

  const switchTab = (tab: OptionsTabId) => {
    setActiveTab(tab);
    try {
      const url = new URL(window.location.href);
      url.searchParams.set('tab', tab);
      if (url.hash) {
        url.hash = '';
      }
      window.history.replaceState({}, '', url.toString());
    } catch {
      // 忽略 history 异常
    }
  };

  return (
    <div className="min-h-screen bg-[var(--cf-canvas)] text-[var(--cf-ink)]">
      {/* 顶部全局导航栏 */}
      <header className="sticky top-0 z-30 border-b border-[var(--cf-border)] bg-[var(--cf-header-bg)] backdrop-blur-md">
        <div className="mx-auto flex max-w-[1120px] items-center justify-between px-[24px] py-[14px]">
          <div className="flex items-center gap-[12px]">
            <BrandLogo sizePx={34} />
            <div>
              <div className="flex items-center gap-[8px]">
                <h1 className="m-0 text-[17px] font-bold tracking-[-0.3px] text-[var(--cf-ink)]">
                  {APP_NAME}
                </h1>
                <span className="rounded-[5px] border border-[var(--cf-accent-border)] bg-[var(--cf-accent-bg)] px-[7px] py-[1px] text-[12px] font-semibold text-[var(--cf-accent-ink)]">
                  v{typeof chrome !== 'undefined' && chrome.runtime?.getManifest ? chrome.runtime.getManifest().version : '1.0.3'} Pure Web
                </span>
              </div>
              <p className="m-0 mt-[2px] text-[12px] text-[var(--cf-muted)]">
                100% BYOK 自有密钥 · AI 专家智能路由 · 全文上下文关联沉浸式双语网页精翻
              </p>
            </div>
          </div>

          <div className="flex items-center gap-[8px]">
            {toastText && (
              <div
                data-testid="cf-options-toast"
                className="flex items-center gap-[6px] rounded-[8px] border border-[var(--cf-teal-border)] bg-[var(--cf-teal-bg)] px-[12px] py-[6px] text-[12.5px] font-medium text-[var(--cf-teal-ink)]"
              >
                <Check className="h-[14px] w-[14px]" />
                <span>{toastText}</span>
              </div>
            )}

            <div className="flex items-center gap-[8px] rounded-[9px] border border-[var(--cf-border)] bg-[var(--cf-card)] px-[11px] py-[6px] text-[12px]">
              <span className="text-[var(--cf-muted)]">默认目标语言:</span>
              <select
                aria-label="默认目标语言"
                value={settings.translation.targetLang}
                onChange={(e) =>
                  void applySettingsPatch(
                    { translation: { targetLang: e.target.value } },
                    '已更新默认目标语言',
                  )
                }
                className="cf-native-select cursor-pointer font-semibold text-[var(--cf-accent-ink)] focus:outline-none"
              >
                {TARGET_LANGUAGES.map((lang) => (
                  <option key={lang.code} value={lang.code}>
                    {lang.label}
                  </option>
                ))}
              </select>
            </div>
            <ThemeModeToggle />
          </div>
        </div>

        {/* 5 大标签切换条 */}
        <nav
          aria-label="设置分区导航"
          className="mx-auto flex max-w-[1120px] gap-[6px] px-[24px] pb-[10px]"
        >
          {TABS.map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                data-testid={`cf-tab-${tab.id}`}
                onClick={() => switchTab(tab.id)}
                className={`flex min-w-0 flex-1 cursor-pointer items-center gap-[9px] rounded-[11px] border px-[12px] py-[9px] text-left transition-all focus:outline-none ${
                  active
                    ? 'border-[var(--cf-accent-border)] bg-[var(--cf-card)] text-[var(--cf-ink)] shadow-[0_2px_10px_rgba(2,132,199,0.08)]'
                    : 'border-[var(--cf-border)] bg-[var(--cf-well)] text-[var(--cf-muted)] hover:border-[var(--cf-border-strong)] hover:text-[var(--cf-ink)]'
                }`}
              >
                <span
                  className={`inline-flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-[8px] ${
                    active
                      ? 'cf-brand-gradient text-white'
                      : 'bg-[var(--cf-card)] text-[var(--cf-muted)]'
                  }`}
                >
                  <Icon className="h-[15px] w-[15px]" />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-[5px]">
                    <span className="truncate text-[13px] font-semibold">
                      {tab.label}
                    </span>
                    {tab.id === 'wordbook' && (
                      <span className="shrink-0 rounded-[5px] bg-[var(--cf-accent-bg)] px-[5px] py-[1px] font-mono text-[12px] font-semibold text-[var(--cf-accent-ink)]">
                        {wordbookStats.totalCount}
                      </span>
                    )}
                  </div>
                  <div className="truncate text-[12px] text-[var(--cf-faint)]">
                    {tab.subtitle}
                  </div>
                </div>
              </button>
            );
          })}
        </nav>
      </header>

      {/* 主内容容器 */}
      <main className="mx-auto max-w-[1120px] px-[24px] py-[24px]">
        {/* ====================================================
         * TAB 1: 翻译服务 BYOK (8 大模型服务配置 + 一键测试连接)
         * ==================================================== */}
        {activeTab === 'byok' && (
          <div
            data-testid="cf-panel-byok"
            className="grid grid-cols-12 gap-[20px]"
          >
            {/* 左侧：8 大模型服务列表 */}
            <aside className="col-span-4 flex flex-col gap-[8px]">
              <div className="mb-[4px] flex items-center justify-between px-[4px]">
                <span className="text-[12.5px] font-semibold text-[var(--cf-muted)]">
                  预置大模型服务 (8)
                </span>
                <span className="text-[12px] text-[var(--cf-faint)]">
                  密钥仅存本地浏览器
                </span>
              </div>

              {settings.llm.profiles.map((profile) => {
                const isSelected = profile.id === selectedProfile.id;
                const isActive = profile.id === settings.llm.activeProfileId;
                const configured = isLlmProfileConfigured(profile);

                return (
                  <button
                    key={profile.id}
                    type="button"
                    data-testid={`cf-provider-item-${profile.id}`}
                    onClick={() => setSelectedProviderId(profile.id)}
                    className={`flex w-full cursor-pointer items-center justify-between rounded-[11px] border px-[12px] py-[11px] text-left transition-all focus:outline-none ${
                      isSelected
                        ? 'border-[var(--cf-accent-border)] bg-[var(--cf-accent-bg)] shadow-sm'
                        : 'border-[var(--cf-border)] bg-[var(--cf-card)] hover:border-[var(--cf-border-strong)]'
                    }`}
                  >
                    <div className="flex min-w-0 items-center gap-[10px]">
                      <ProviderBadgeIcon providerId={profile.id} sizePx={28} />
                      <div className="min-w-0">
                        <div className="flex items-center gap-[6px]">
                          <span className="truncate text-[13.5px] font-semibold text-[var(--cf-ink)]">
                            {profile.name}
                          </span>
                          {isActive && (
                            <span className="shrink-0 rounded-[4px] bg-[var(--cf-accent-bg)] px-[5px] py-[1px] text-[12px] font-semibold text-[var(--cf-accent-ink)]">
                              当前启用
                            </span>
                          )}
                        </div>
                        <div className="mt-[1px] truncate text-[12px] text-[var(--cf-muted)]">
                          {profile.model || '待配置模型'}
                        </div>
                      </div>
                    </div>

                    <span
                      title={configured ? '已配置' : '未配置密钥'}
                      className={`h-[8px] w-[8px] shrink-0 rounded-full ${
                        configured ? 'bg-[#10B981]' : 'bg-[var(--cf-switch-off)]'
                      }`}
                    />
                  </button>
                );
              })}

              {/* 故障转移与全局采样温度 */}
              <div className="mt-[8px] rounded-[12px] border border-[var(--cf-border)] bg-[var(--cf-card)] p-[14px]">
                <div className="mb-[10px] text-[12.5px] font-semibold text-[var(--cf-ink-2)]">
                  高可用故障转移与采样参数
                </div>

                <label className="mb-[10px] block">
                  <span className="mb-[4px] block text-[12px] text-[var(--cf-muted)]">
                    备用自动降级服务（主服务限流或超时时启用）
                  </span>
                  <div className="relative flex h-[34px] items-center rounded-[8px] border border-[var(--cf-border-strong)] bg-[var(--cf-well)] px-[10px]">
                    <select
                      data-testid="cf-fallback-provider-select"
                      value={settings.llm.fallbackProfileId || ''}
                      onChange={(e) =>
                        void applySettingsPatch(
                          { llm: { fallbackProfileId: e.target.value } },
                          '已更新备用服务',
                        )
                      }
                      className="cf-native-select h-full w-full cursor-pointer text-[12.5px] focus:outline-none"
                    >
                      <option value="">不启用备用服务</option>
                      {settings.llm.profiles
                        .filter((p) => p.id !== settings.llm.activeProfileId)
                        .map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name}
                          </option>
                        ))}
                    </select>
                    <CaretDownSvg />
                  </div>
                </label>

                <label className="block">
                  <div className="mb-[4px] flex items-center justify-between text-[12px] text-[var(--cf-muted)]">
                    <span>翻译采样温度 (Temperature)</span>
                    <span className="font-mono font-semibold text-[var(--cf-accent-ink)]">
                      {settings.llm.temperature.toFixed(2)}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={0.8}
                    step={0.05}
                    value={settings.llm.temperature}
                    onChange={(e) =>
                      void applySettingsPatch({
                        llm: { temperature: Number(e.target.value) },
                      })
                    }
                    className="w-full accent-[#0284C7]"
                  />
                </label>
              </div>
            </aside>

            {/* 右侧：当前选中服务配置详情卡片 */}
            <section className="col-span-8 rounded-[14px] border border-[var(--cf-border)] bg-[var(--cf-card)] p-[22px]">
              <div className="flex items-center justify-between border-b border-[var(--cf-border)] pb-[16px]">
                <div className="flex items-center gap-[12px]">
                  <ProviderBadgeIcon
                    providerId={selectedProfile.id}
                    sizePx={36}
                  />
                  <div>
                    <div className="flex items-center gap-[8px]">
                      <h2 className="m-0 text-[16px] font-bold text-[var(--cf-ink)]">
                        {selectedProfile.name}
                      </h2>
                      <span className="rounded-[5px] bg-[var(--cf-well)] px-[7px] py-[2px] font-mono text-[12px] text-[var(--cf-muted)]">
                        {selectedProfile.kind}
                      </span>
                    </div>
                    <p className="m-0 mt-[2px] text-[12px] text-[var(--cf-muted)]">
                      直连官方或自建兼容网关，无任何第三方中转服务器记录您的网页文本与密钥
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-[8px]">
                  {settings.llm.activeProfileId !== selectedProfile.id ? (
                    <button
                      type="button"
                      data-testid="cf-set-active-provider"
                      onClick={() =>
                        void applySettingsPatch(
                          { llm: { activeProfileId: selectedProfile.id } },
                          `已将 ${selectedProfile.name} 设为默认翻译服务`,
                        )
                      }
                      className="cf-brand-gradient cursor-pointer rounded-[9px] px-[13px] py-[7px] text-[12.5px] font-semibold text-white shadow-sm"
                    >
                      设为当前默认服务
                    </button>
                  ) : (
                    <span className="inline-flex items-center gap-[5px] rounded-[9px] border border-[var(--cf-ok-border)] bg-[var(--cf-ok-bg)] px-[12px] py-[7px] text-[12px] font-semibold text-[var(--cf-ok-ink)]">
                      <CheckCircle2 className="h-[14px] w-[14px]" />
                      当前默认翻译服务
                    </span>
                  )}
                </div>
              </div>

              <div className="mt-[18px] flex flex-col gap-[16px]">
                {/* API Key */}
                <div>
                  <div className="mb-[6px] flex items-center justify-between">
                    <label
                      htmlFor="cf-options-apikey-input"
                      className="text-[13px] font-semibold text-[var(--cf-ink-2)]"
                    >
                      API Key（密钥）
                    </label>
                    {selectedProfile.id === 'ollama' && (
                      <span className="text-[12px] text-[var(--cf-ok-ink)]">
                        本地 Ollama 服务无需填写 API Key
                      </span>
                    )}
                  </div>
                  <div className="relative flex items-center">
                    <input
                      id="cf-options-apikey-input"
                      data-testid="cf-options-apikey-input"
                      type={showApiKey ? 'text' : 'password'}
                      value={selectedProfile.apiKey}
                      onChange={(e) =>
                        void updateSelectedProfileField({
                          apiKey: e.target.value.trim(),
                        })
                      }
                      placeholder={
                        selectedProfile.id === 'ollama'
                          ? '本地推理服务可留空'
                          : `粘贴 ${selectedProfile.name} 的 API Key`
                      }
                      className="h-[40px] w-full rounded-[9px] border border-[var(--cf-border-strong)] bg-[var(--cf-well)] pl-[12px] pr-[40px] font-mono text-[13px] text-[var(--cf-ink)] placeholder-[var(--cf-faint)] focus:border-[#0284C7] focus:outline-none"
                    />
                    <button
                      type="button"
                      aria-label={showApiKey ? '隐藏密钥' : '显示密钥'}
                      onClick={() => setShowApiKey((v) => !v)}
                      className="absolute right-[10px] cursor-pointer text-[var(--cf-muted)] hover:text-[var(--cf-ink)]"
                    >
                      {showApiKey ? (
                        <EyeOff className="h-[16px] w-[16px]" />
                      ) : (
                        <Eye className="h-[16px] w-[16px]" />
                      )}
                    </button>
                  </div>
                </div>

                {/* Base URL */}
                <div>
                  <div className="mb-[6px] flex items-center justify-between">
                    <label
                      htmlFor="cf-options-baseurl-input"
                      className="text-[13px] font-semibold text-[var(--cf-ink-2)]"
                    >
                      接口地址 (Base URL)
                    </label>
                    {selectedProfile.isPreset &&
                      selectedProfile.id !== 'custom-llm' && (
                        <button
                          type="button"
                          onClick={() => void handleResetProviderToPreset()}
                          className="cursor-pointer text-[12px] font-medium text-[var(--cf-accent-ink)] hover:underline"
                        >
                          恢复官方默认地址与模型
                        </button>
                      )}
                  </div>
                  <input
                    id="cf-options-baseurl-input"
                    data-testid="cf-options-baseurl-input"
                    type="text"
                    value={selectedProfile.baseUrl}
                    onChange={(e) =>
                      void updateSelectedProfileField({
                        baseUrl: e.target.value.trim(),
                      })
                    }
                    placeholder="https://api.deepseek.com/v1"
                    className="h-[40px] w-full rounded-[9px] border border-[var(--cf-border-strong)] bg-[var(--cf-well)] px-[12px] font-mono text-[13px] text-[var(--cf-ink)] placeholder-[var(--cf-faint)] focus:border-[#0284C7] focus:outline-none"
                  />
                </div>

                {/* 模型名称 + 快捷候选胶囊 */}
                <div>
                  <label
                    htmlFor="cf-options-model-input"
                    className="mb-[6px] block text-[13px] font-semibold text-[var(--cf-ink-2)]"
                  >
                    模型名称 (Model ID)
                  </label>
                  <input
                    id="cf-options-model-input"
                    data-testid="cf-options-model-input"
                    type="text"
                    value={selectedProfile.model}
                    onChange={(e) =>
                      void updateSelectedProfileField({
                        model: e.target.value.trim(),
                      })
                    }
                    placeholder="输入或选择下方推荐模型名称"
                    className="h-[40px] w-full rounded-[9px] border border-[var(--cf-border-strong)] bg-[var(--cf-well)] px-[12px] font-mono text-[13px] text-[var(--cf-ink)] placeholder-[var(--cf-faint)] focus:border-[#0284C7] focus:outline-none"
                  />

                  {selectedProfile.availableModels &&
                    selectedProfile.availableModels.length > 0 && (
                      <div className="mt-[8px] flex flex-wrap items-center gap-[6px]">
                        <span className="text-[12px] text-[var(--cf-muted)]">
                          推荐精翻模型:
                        </span>
                        {selectedProfile.availableModels.map((modelName) => {
                          const active = selectedProfile.model === modelName;
                          return (
                            <button
                              key={modelName}
                              type="button"
                              onClick={() =>
                                void updateSelectedProfileField(
                                  { model: modelName },
                                  `已切换模型为 ${modelName}`,
                                )
                              }
                              className={`cursor-pointer rounded-[6px] border px-[8px] py-[3px] font-mono text-[12px] transition-colors ${
                                active
                                  ? 'border-[var(--cf-accent-border)] bg-[var(--cf-accent-bg)] font-semibold text-[var(--cf-accent-ink)]'
                                  : 'border-[var(--cf-border)] bg-[var(--cf-well)] text-[var(--cf-muted)] hover:border-[var(--cf-border-strong)] hover:text-[var(--cf-ink)]'
                              }`}
                            >
                              {modelName}
                            </button>
                          );
                        })}
                      </div>
                    )}
                </div>

                {/* Gemini 2.5 Thinking Budget 优化开关 */}
                {selectedProfile.kind === 'gemini' && (
                  <div className="flex items-center justify-between rounded-[10px] border border-[var(--cf-border)] bg-[var(--cf-well)] px-[14px] py-[10px]">
                    <div>
                      <div className="text-[13px] font-medium text-[var(--cf-ink)]">
                        快速零思考预算模式 (`thinkingBudget: 0`)
                      </div>
                      <div className="text-[12px] text-[var(--cf-muted)]">
                        关闭冗余推理链以降低 75% 首字延迟并节省输出 Token 成本
                      </div>
                    </div>
                    <Switch
                      checked={(selectedProfile.thinkingBudget ?? 0) === 0}
                      onChange={(fast) =>
                        void updateSelectedProfileField({
                          thinkingBudget: fast ? 0 : 1024,
                        })
                      }
                      ariaLabel="快速零思考预算模式"
                    />
                  </div>
                )}

                {/* 底部操作栏：一键测试连接 + 延迟徽章 */}
                <div className="mt-[4px] flex flex-wrap items-center justify-between gap-[12px] border-t border-[var(--cf-border)] pt-[16px]">
                  <div className="flex items-center gap-[10px]">
                    <button
                      type="button"
                      data-testid="cf-test-llm-btn"
                      disabled={testingLlm}
                      onClick={() => void handleTestLlmConnection()}
                      className="cf-brand-gradient inline-flex h-[38px] cursor-pointer items-center gap-[7px] rounded-[9px] px-[16px] text-[13px] font-semibold text-white shadow-sm transition-opacity disabled:opacity-60"
                    >
                      {testingLlm ? (
                        <Loader2 className="h-[15px] w-[15px] animate-spin" />
                      ) : (
                        <Zap className="h-[15px] w-[15px]" />
                      )}
                      <span>{testingLlm ? '正在探测连接...' : '测试连接'}</span>
                    </button>

                    <button
                      type="button"
                      data-testid="cf-save-provider-btn"
                      onClick={() =>
                        void applySettingsPatch(
                          { llm: { profiles: settings.llm.profiles } },
                          `已保存 ${selectedProfile.name} 配置`,
                        )
                      }
                      className="inline-flex h-[38px] cursor-pointer items-center gap-[6px] rounded-[9px] border border-[var(--cf-border-strong)] bg-[var(--cf-well)] px-[14px] text-[13px] font-medium text-[var(--cf-ink-2)] hover:bg-[var(--cf-well-hover)]"
                    >
                      <Check className="h-[14px] w-[14px]" />
                      <span>保存配置</span>
                    </button>
                  </div>

                  {activeTestResult && (
                    <div
                      data-testid="cf-test-llm-result"
                      className={`inline-flex items-center gap-[7px] rounded-[9px] border px-[12px] py-[7px] text-[12.5px] font-medium ${
                        activeTestResult.ok
                          ? 'border-[var(--cf-ok-border)] bg-[var(--cf-ok-bg)] text-[var(--cf-ok-ink)]'
                          : 'border-[var(--cf-err-border)] bg-[var(--cf-err-bg)] text-[var(--cf-err-ink)]'
                      }`}
                    >
                      {activeTestResult.ok ? (
                        <>
                          <CheckCircle2 className="h-[15px] w-[15px] shrink-0" />
                          <span>
                            {`连接成功 · ${activeTestResult.latencyMs ?? 0} ms`}
                          </span>
                        </>
                      ) : (
                        <>
                          <ShieldAlert className="h-[15px] w-[15px] shrink-0" />
                          <span>
                            {activeTestResult.error ||
                              activeTestResult.message ||
                              '连接测试失败'}
                          </span>
                        </>
                      )}
                    </div>
                  )}
                </div>
              </div>
            </section>
          </div>
        )}

        {/* ====================================================
         * TAB 2: AI 专家与术语 (18 内置专家 + 自定义专家 + 强制术语表)
         * ==================================================== */}
        {activeTab === 'experts' && (
          <div
            data-testid="cf-panel-experts"
            className="flex flex-col gap-[22px]"
          >
            {/* 顶部全局精翻策略开关与默认专家模式 */}
            <section className="flex flex-wrap items-center justify-between gap-[16px] rounded-[14px] border border-[var(--cf-border)] bg-[var(--cf-card)] p-[20px]">
              <div className="flex items-center gap-[12px]">
                <div className="cf-brand-gradient flex h-[40px] w-[40px] items-center justify-center rounded-[10px] text-white">
                  <Sparkles className="h-[20px] w-[20px]" />
                </div>
                <div>
                  <div className="flex items-center gap-[8px]">
                    <h2 className="m-0 text-[15.5px] font-bold text-[var(--cf-ink)]">
                      全文上下文 AI 精翻与智能专家路由
                    </h2>
                    <span className="cf-pro-pill rounded-[5px] px-[6px] py-[1px] text-[12px] font-bold text-white">
                      Pro
                    </span>
                  </div>
                  <p className="m-0 mt-[2px] text-[12px] text-[var(--cf-muted)]">
                    开启后自动执行 Pre-Flight 全文语义预读、锁定跨段落多义专业术语，并注入前后文滑动窗口消解指代歧义
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-[14px]">
                <div className="relative flex h-[36px] items-center rounded-[9px] border border-[var(--cf-border-strong)] bg-[var(--cf-well)] px-[11px]">
                  <span className="mr-[6px] text-[12px] text-[var(--cf-muted)]">
                    默认路由:
                  </span>
                  <select
                    data-testid="cf-options-expert-select"
                    value={settings.refine.expertId}
                    onChange={(e) =>
                      void applySettingsPatch(
                        { refine: { expertId: e.target.value as AiExpertId } },
                        '已更新默认 AI 专家策略',
                      )
                    }
                    className="cf-native-select cursor-pointer pr-[16px] text-[12.5px] font-semibold text-[var(--cf-ink)] focus:outline-none"
                  >
                    <option value="auto">智能选择（按域名与文章语义自动匹配）</option>
                    {BUILTIN_DOMAIN_EXPERTS.map((exp) => (
                      <option key={exp.id} value={exp.id}>
                        {exp.name}
                      </option>
                    ))}
                    {settings.refine.customExperts.map((custom) => (
                      <option key={custom.id} value={custom.id}>
                        {`${custom.name} (${custom.badge})`}
                      </option>
                    ))}
                  </select>
                  <CaretDownSvg />
                </div>

                <Switch
                  checked={settings.refine.enabled}
                  onChange={(enabled) =>
                    void applySettingsPatch(
                      { refine: { enabled } },
                      enabled ? '已开启 AI 精翻' : '已切换为标准快速批翻',
                    )
                  }
                  data-testid="cf-options-refine-toggle"
                  ariaLabel="启用 AI 精翻"
                />
              </div>
            </section>

            {/* 自定义 AI 专家管理器 + 全局强制术语表 双栏 */}
            <div className="grid grid-cols-12 gap-[20px]">
              {/* 左栏 (7 cols)：自定义 AI 专家创建与管理 */}
              <section className="col-span-7 rounded-[14px] border border-[var(--cf-border)] bg-[var(--cf-card)] p-[20px]">
                <div className="mb-[14px] flex items-center justify-between">
                  <div>
                    <h3 className="m-0 text-[15px] font-bold text-[var(--cf-ink)]">
                      自定义 AI 翻译专家（支持 URL 通配符自动路由）
                    </h3>
                    <p className="m-0 mt-[2px] text-[12px] text-[var(--cf-muted)]">
                      处于「智能选择」模式时，命中自定义 URL 规则的网页将最高优先级自动路由至您的专属专家
                    </p>
                  </div>
                  {editingExpertId && (
                    <button
                      type="button"
                      onClick={resetCustomExpertForm}
                      className="cursor-pointer text-[12px] font-medium text-[var(--cf-accent-ink)] hover:underline"
                    >
                      取消编辑
                    </button>
                  )}
                </div>

                {/* 内联创建/编辑表单 */}
                <div
                  data-testid="cf-custom-expert-form"
                  className="flex flex-col gap-[10px] rounded-[11px] border border-[var(--cf-border)] bg-[var(--cf-well)] p-[14px]"
                >
                  <div className="grid grid-cols-2 gap-[10px]">
                    <div>
                      <label className="mb-[4px] block text-[12px] font-medium text-[var(--cf-muted)]">
                        专家名称 *
                      </label>
                      <input
                        type="text"
                        data-testid="cf-custom-expert-name"
                        value={customName}
                        onChange={(e) => setCustomName(e.target.value)}
                        placeholder="如：量子计算期刊专家"
                        className="h-[34px] w-full rounded-[8px] border border-[var(--cf-border-strong)] bg-[var(--cf-card)] px-[10px] text-[12.5px] text-[var(--cf-ink)] placeholder-[var(--cf-faint)] focus:border-[#0284C7] focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="mb-[4px] block text-[12px] font-medium text-[var(--cf-muted)]">
                        弹窗徽章简称
                      </label>
                      <input
                        type="text"
                        data-testid="cf-custom-expert-badge"
                        value={customBadge}
                        onChange={(e) => setCustomBadge(e.target.value)}
                        placeholder="如：量子物理（默认取名称前8字）"
                        className="h-[34px] w-full rounded-[8px] border border-[var(--cf-border-strong)] bg-[var(--cf-card)] px-[10px] text-[12.5px] text-[var(--cf-ink)] placeholder-[var(--cf-faint)] focus:border-[#0284C7] focus:outline-none"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="mb-[4px] block text-[12px] font-medium text-[var(--cf-muted)]">
                      URL / 域名通配符自动匹配规则（多个规则用逗号或换行分隔）
                    </label>
                    <input
                      type="text"
                      data-testid="cf-custom-expert-urls"
                      value={customUrls}
                      onChange={(e) => setCustomUrls(e.target.value)}
                      placeholder="例如：*.quantum-journal.org, /custom-article*, *://127.0.0.1:*/custom*"
                      className="h-[34px] w-full rounded-[8px] border border-[var(--cf-border-strong)] bg-[var(--cf-card)] px-[10px] font-mono text-[12px] text-[var(--cf-ink)] placeholder-[var(--cf-faint)] focus:border-[#0284C7] focus:outline-none"
                    />
                  </div>

                  <div>
                    <label className="mb-[4px] block text-[12px] font-medium text-[var(--cf-muted)]">
                      自定义系统提示词 (System Prompt) *
                    </label>
                    <textarea
                      rows={3}
                      data-testid="cf-custom-expert-prompt"
                      value={customPrompt}
                      onChange={(e) => setCustomPrompt(e.target.value)}
                      placeholder="描述该领域的译风规范、专有概念处理准则与句式偏好..."
                      className="w-full rounded-[8px] border border-[var(--cf-border-strong)] bg-[var(--cf-card)] p-[10px] text-[12.5px] leading-[18px] text-[var(--cf-ink)] placeholder-[var(--cf-faint)] focus:border-[#0284C7] focus:outline-none"
                    />
                  </div>

                  {expertFormError && (
                    <div className="text-[12px] text-[var(--cf-err-ink)]">
                      {expertFormError}
                    </div>
                  )}

                  <div className="flex items-center justify-end gap-[8px]">
                    <button
                      type="button"
                      data-testid="cf-save-custom-expert-btn"
                      onClick={() => void handleSaveCustomExpert()}
                      className="cf-brand-gradient inline-flex h-[34px] cursor-pointer items-center gap-[6px] rounded-[8px] px-[14px] text-[12.5px] font-semibold text-white"
                    >
                      <Plus className="h-[14px] w-[14px]" />
                      <span>
                        {editingExpertId ? '更新自定义专家' : '保存自定义专家'}
                      </span>
                    </button>
                  </div>
                </div>

                {/* 已创建的自定义专家列表 */}
                <div
                  data-testid="cf-custom-expert-list"
                  className="mt-[14px] flex flex-col gap-[8px]"
                >
                  {settings.refine.customExperts.length === 0 ? (
                    <div className="rounded-[10px] border border-dashed border-[var(--cf-border-strong)] py-[14px] text-center text-[12px] text-[var(--cf-faint)]">
                      暂无自定义专家，在上方填写名称、URL 规则与提示词即可一键创建
                    </div>
                  ) : (
                    settings.refine.customExperts.map((item) => (
                      <div
                        key={item.id}
                        data-testid={`cf-custom-expert-item-${item.id}`}
                        className="flex items-start justify-between gap-[10px] rounded-[10px] border border-[var(--cf-border)] bg-[var(--cf-well)] p-[12px]"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-[6px]">
                            <span className="text-[13.5px] font-semibold text-[var(--cf-ink)]">
                              {item.name}
                            </span>
                            <span className="rounded-[4px] bg-[var(--cf-teal-bg)] px-[6px] py-[1px] text-[12px] font-medium text-[var(--cf-teal-ink)]">
                              {item.badge}
                            </span>
                            {(item.urlPatterns ?? []).map((pat) => (
                              <span
                                key={pat}
                                className="rounded-[4px] bg-[var(--cf-card)] px-[6px] py-[1px] font-mono text-[12px] text-[var(--cf-accent-ink)]"
                              >
                                {pat}
                              </span>
                            ))}
                          </div>
                          <p className="m-0 mt-[4px] line-clamp-2 text-[12px] text-[var(--cf-muted)]">
                            {item.systemPrompt}
                          </p>
                        </div>

                        <div className="flex shrink-0 items-center gap-[6px]">
                          <button
                            type="button"
                            data-testid={`cf-edit-custom-expert-${item.id}`}
                            title="编辑专家"
                            onClick={() => handleEditCustomExpert(item)}
                            className="inline-flex h-[28px] w-[28px] cursor-pointer items-center justify-center rounded-[6px] text-[var(--cf-muted)] hover:bg-[var(--cf-card)] hover:text-[var(--cf-ink)]"
                          >
                            <Pencil className="h-[13.5px] w-[13.5px]" />
                          </button>
                          <button
                            type="button"
                            data-testid={`cf-delete-custom-expert-${item.id}`}
                            title="删除专家"
                            onClick={() => void handleDeleteCustomExpert(item.id)}
                            className="inline-flex h-[28px] w-[28px] cursor-pointer items-center justify-center rounded-[6px] text-[var(--cf-muted)] hover:bg-[var(--cf-err-bg)] hover:text-[var(--cf-err-ink)]"
                          >
                            <Trash2 className="h-[13.5px] w-[13.5px]" />
                          </button>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </section>

              {/* 右栏 (5 cols)：全局强制术语表 (Mandatory Glossary) */}
              <section className="col-span-5 rounded-[14px] border border-[var(--cf-border)] bg-[var(--cf-card)] p-[20px]">
                <div className="mb-[14px]">
                  <div className="flex items-center gap-[7px]">
                    <BookMarked className="h-[16px] w-[16px] text-[var(--cf-accent-ink)]" />
                    <h3 className="m-0 text-[15px] font-bold text-[var(--cf-ink)]">
                      全局强制术语表 ({settings.translation.customGlossary.length})
                    </h3>
                  </div>
                  <p className="m-0 mt-[2px] text-[12px] text-[var(--cf-muted)]">
                    最高优先级覆盖自动提取术语，确保专有名词、品牌与行业概念跨全网严格统一
                  </p>
                </div>

                <div className="flex flex-col gap-[8px] rounded-[11px] border border-[var(--cf-border)] bg-[var(--cf-well)] p-[12px]">
                  <div className="grid grid-cols-2 gap-[8px]">
                    <input
                      type="text"
                      data-testid="cf-glossary-source-input"
                      value={glossarySource}
                      onChange={(e) => setGlossarySource(e.target.value)}
                      placeholder="原文术语 (如 agency)"
                      className="h-[34px] rounded-[8px] border border-[var(--cf-border-strong)] bg-[var(--cf-card)] px-[10px] text-[12.5px] text-[var(--cf-ink)] placeholder-[var(--cf-faint)] focus:border-[#0284C7] focus:outline-none"
                    />
                    <input
                      type="text"
                      data-testid="cf-glossary-target-input"
                      disabled={glossaryKeepOriginal}
                      value={
                        glossaryKeepOriginal ? glossarySource : glossaryTarget
                      }
                      onChange={(e) => setGlossaryTarget(e.target.value)}
                      placeholder="强制译名 (如 能动性)"
                      className="h-[34px] rounded-[8px] border border-[var(--cf-border-strong)] bg-[var(--cf-card)] px-[10px] text-[12.5px] text-[var(--cf-ink)] placeholder-[var(--cf-faint)] focus:border-[#0284C7] focus:outline-none disabled:opacity-50"
                    />
                  </div>

                  <div className="flex items-center justify-between pt-[2px]">
                    <label className="flex cursor-pointer items-center gap-[6px] text-[12px] text-[var(--cf-muted)]">
                      <input
                        type="checkbox"
                        checked={glossaryKeepOriginal}
                        onChange={(e) =>
                          setGlossaryKeepOriginal(e.target.checked)
                        }
                        className="accent-[#0284C7]"
                      />
                      <span>强制保留原文不译</span>
                    </label>

                    <button
                      type="button"
                      data-testid="cf-glossary-add-btn"
                      onClick={() => void handleAddGlossaryEntry()}
                      className="inline-flex h-[30px] cursor-pointer items-center gap-[5px] rounded-[7px] bg-[var(--cf-accent-bg)] px-[11px] text-[12px] font-semibold text-[var(--cf-accent-ink)] hover:opacity-90"
                    >
                      <Plus className="h-[13px] w-[13px]" />
                      <span>添加术语</span>
                    </button>
                  </div>
                </div>

                <div
                  data-testid="cf-glossary-list"
                  className="mt-[12px] flex max-h-[280px] flex-col gap-[6px] overflow-y-auto"
                >
                  {settings.translation.customGlossary.length === 0 ? (
                    <div className="rounded-[10px] border border-dashed border-[var(--cf-border-strong)] py-[18px] text-center text-[12px] text-[var(--cf-faint)]">
                      尚未配置强制术语，翻译时将由 AI 预读全文自动锁定核心术语
                    </div>
                  ) : (
                    settings.translation.customGlossary.map((entry) => (
                      <div
                        key={entry.source}
                        className="flex items-center justify-between rounded-[8px] border border-[var(--cf-border)] bg-[var(--cf-well)] px-[10px] py-[7px] text-[12.5px]"
                      >
                        <div className="min-w-0 truncate">
                          <span className="font-semibold text-[var(--cf-ink)]">
                            {entry.source}
                          </span>
                          <span className="mx-[6px] text-[var(--cf-faint)]">→</span>
                          <span className="font-medium text-[var(--cf-teal-ink)]">
                            {entry.keepOriginal
                              ? `${entry.source} (保留原文)`
                              : entry.target}
                          </span>
                        </div>
                        <button
                          type="button"
                          aria-label={`移除术语 ${entry.source}`}
                          onClick={() =>
                            void handleRemoveGlossaryEntry(entry.source)
                          }
                          className="ml-[8px] cursor-pointer text-[var(--cf-muted)] hover:text-[var(--cf-err-ink)]"
                        >
                          <Trash2 className="h-[13.5px] w-[13.5px]" />
                        </button>
                      </div>
                    ))
                  )}
                </div>
              </section>
            </div>

            {/* 内置 18 大领域与风格专家全景图鉴 */}
            <section className="rounded-[14px] border border-[var(--cf-border)] bg-[var(--cf-card)] p-[20px]">
              <div className="mb-[16px] flex flex-wrap items-center justify-between gap-[10px]">
                <div>
                  <h3 className="m-0 text-[15px] font-bold text-[var(--cf-ink)]">
                    内置 18 大垂直领域与译文风格 AI 专家库
                  </h3>
                  <p className="m-0 mt-[2px] text-[12px] text-[var(--cf-muted)]">
                    智能路由自动识别 Noema 思想随笔、ArXiv 学术论文、GitHub 技术文档、Bloomberg 财经报道等语境
                  </p>
                </div>

                <div className="flex items-center gap-[6px] rounded-[9px] bg-[var(--cf-well)] p-[4px]">
                  {(
                    [
                      ['all', '全部专家 (18)'],
                      ['domain', '垂直领域 (15)'],
                      ['style', '译风流派 (3)'],
                    ] as const
                  ).map(([cat, label]) => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setExpertCategoryFilter(cat)}
                      className={`cursor-pointer rounded-[6px] px-[10px] py-[4px] text-[12px] font-medium transition-colors ${
                        expertCategoryFilter === cat
                          ? 'bg-[var(--cf-active-pill)] text-[var(--cf-ink)] shadow-sm'
                          : 'text-[var(--cf-muted)] hover:text-[var(--cf-ink)]'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-3 gap-[12px]">
                {filteredBuiltinExperts.map((expert) => {
                  const isPinned = settings.refine.expertId === expert.id;
                  const promptOpen = expandedBuiltinPromptId === expert.id;
                  return (
                    <div
                      key={expert.id}
                      className={`flex flex-col justify-between rounded-[11px] border p-[14px] transition-colors ${
                        isPinned
                          ? 'border-[var(--cf-accent-border)] bg-[var(--cf-accent-bg)]'
                          : 'border-[var(--cf-border)] bg-[var(--cf-well)] hover:border-[var(--cf-border-strong)]'
                      }`}
                    >
                      <div>
                        <div className="flex items-center justify-between gap-[8px]">
                          <span className="text-[14px] font-bold text-[var(--cf-ink)]">
                            {expert.name}
                          </span>
                          <span
                            className={`rounded-[5px] px-[6px] py-[1px] text-[12px] font-medium ${
                              expert.category === 'style'
                                ? 'bg-[var(--cf-teal-bg)] text-[var(--cf-teal-ink)]'
                                : 'bg-[var(--cf-accent-bg)] text-[var(--cf-accent-ink)]'
                            }`}
                          >
                            {expert.category === 'style' ? '译风专家' : '领域专家'}
                          </span>
                        </div>

                        <p className="m-0 mt-[6px] text-[12px] leading-[17px] text-[var(--cf-muted)]">
                          {expert.description}
                        </p>

                        <div className="mt-[8px] flex flex-wrap gap-[4px]">
                          {expert.sampleDomains.slice(0, 3).map((dom) => (
                            <span
                              key={dom}
                              className="rounded-[4px] bg-[var(--cf-card)] px-[5px] py-[1px] font-mono text-[12px] text-[var(--cf-faint)]"
                            >
                              {dom}
                            </span>
                          ))}
                        </div>

                        {promptOpen && (
                          <div className="mt-[8px] rounded-[7px] border border-[var(--cf-border)] bg-[var(--cf-card)] p-[8px] text-[12px] leading-[17px] text-[var(--cf-ink-2)]">
                            {expert.systemPrompt}
                          </div>
                        )}
                      </div>

                      <div className="mt-[12px] flex items-center justify-between border-t border-[var(--cf-border)] pt-[9px] text-[12px]">
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedBuiltinPromptId(
                              promptOpen ? null : expert.id,
                            )
                          }
                          className="cursor-pointer text-[var(--cf-muted)] hover:text-[var(--cf-ink)]"
                        >
                          {promptOpen ? '收起准则' : '查看专家准则'}
                        </button>

                        <button
                          type="button"
                          onClick={() =>
                            void applySettingsPatch(
                              {
                                refine: {
                                  expertId: isPinned ? 'auto' : expert.id,
                                },
                              },
                              isPinned
                                ? '已恢复为智能选择'
                                : `已锁定默认专家为「${expert.name}」`,
                            )
                          }
                          className={`cursor-pointer font-semibold ${
                            isPinned
                              ? 'text-[var(--cf-ok-ink)]'
                              : 'text-[var(--cf-accent-ink)] hover:underline'
                          }`}
                        >
                          {isPinned ? '当前已锁定 (点击恢复智能)' : '设为默认专家'}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          </div>
        )}

        {/* ====================================================
         * TAB 3: 我的单词本 (点词权威释义、真实阅读原句溯源与闪卡背词)
         * ==================================================== */}
        {activeTab === 'wordbook' && (
          <WordbookPanel
            entries={wordbookEntries}
            stats={wordbookStats}
            loading={loadingWordbook}
            defaultAccent={settings.dictionary.pronunciationAccent}
            onUpdateMeta={handleUpdateWordbookMeta}
            onDelete={handleDeleteWordbookEntry}
            onClearAll={handleClearWordbook}
            onImportEntries={handleImportWordbookEntries}
            onToast={flashToast}
          />
        )}

        {/* ====================================================
         * TAB 4: 排版与交互 (实时主题预览 + 点词词典 + 提示气泡 + 域名黑白名单)
         * ==================================================== */}
        {activeTab === 'display' && (
          <div
            data-testid="cf-panel-display"
            className="grid grid-cols-12 gap-[20px]"
          >
            {/* 左栏 (7 cols)：双语视觉排版实时预览与主题选择 + 网页翻译提示气泡模式 */}
            <div className="col-span-7 flex flex-col gap-[16px]">
              <section className="flex flex-col gap-[16px] rounded-[14px] border border-[var(--cf-border)] bg-[var(--cf-card)] p-[22px]">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="m-0 text-[15.5px] font-bold text-[var(--cf-ink)]">
                    双语视觉排版主题与实时预览
                  </h2>
                  <p className="m-0 mt-[2px] text-[12px] text-[var(--cf-muted)]">
                    切换时已在翻译中的网页将无刷新即时生效，100% 保护原网页超链接、行内代码与数学公式
                  </p>
                </div>

                <div className="flex rounded-[8px] bg-[var(--cf-well)] p-[3px]">
                  <button
                    type="button"
                    onClick={() =>
                      void applySettingsPatch({
                        display: { mode: 'bilingual' },
                      })
                    }
                    className={`cursor-pointer rounded-[6px] px-[10px] py-[4px] text-[12px] font-medium ${
                      settings.display.mode === 'bilingual'
                        ? 'bg-[var(--cf-active-pill)] text-[var(--cf-ink)] shadow-sm'
                        : 'text-[var(--cf-muted)]'
                    }`}
                  >
                    双语对照
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      void applySettingsPatch({
                        display: { mode: 'translation-only' },
                      })
                    }
                    className={`cursor-pointer rounded-[6px] px-[10px] py-[4px] text-[12px] font-medium ${
                      settings.display.mode === 'translation-only'
                        ? 'bg-[var(--cf-active-pill)] text-[var(--cf-ink)] shadow-sm'
                        : 'text-[var(--cf-muted)]'
                    }`}
                  >
                    仅看译文
                  </button>
                </div>
              </div>

              {/* 实时排版仿真预览卡 */}
              <div
                data-testid="cf-theme-preview-card"
                className="rounded-[12px] border border-[var(--cf-border)] bg-[var(--cf-well)] p-[18px]"
              >
                <div className="mb-[8px] flex items-center justify-between text-[12px] text-[var(--cf-faint)]">
                  <span>NOEMA MAGAZINE · 实时排版预览</span>
                  <span>{`字号缩放 ${settings.display.fontScalePercent}%`}</span>
                </div>

                {settings.display.mode === 'bilingual' && (
                  <p className="m-0 mb-[10px] text-[14px] leading-[22px] text-[var(--cf-ink)]">
                    Planetary computation does not merely accelerate human{' '}
                    <em className="text-[var(--cf-accent-ink)]">agency</em>; through APIs like{' '}
                    <code className="rounded-[4px] bg-[var(--cf-card)] px-[5px] py-[1px] font-mono text-[12.5px] text-[var(--cf-accent-ink)]">
                      useOptimistic()
                    </code>
                    , it reorganizes the epistemological fabric of modern institutions.
                  </p>
                )}

                <div
                  style={{
                    fontSize: `${Math.round(
                      (14 * settings.display.fontScalePercent) / 100,
                    )}px`,
                    lineHeight: `${Math.round(
                      (22 * settings.display.fontScalePercent) / 100,
                    )}px`,
                  }}
                  className={`cf-preview-${settings.display.theme}`}
                >
                  行星尺度的计算并非仅仅加速了人类的
                  <em className="text-[var(--cf-teal-ink)]">能动性</em>；借助诸如{' '}
                  <code className="rounded-[4px] bg-[var(--cf-card)] px-[5px] py-[1px] font-mono text-[12.5px] text-[var(--cf-accent-ink)]">
                    useOptimistic()
                  </code>{' '}
                  之类的现代接口原语，它正在重构当代制度文明的认识论肌理。
                </div>
              </div>

              {/* 4 大主题选择网格 */}
              <div className="grid grid-cols-2 gap-[10px]">
                {WEBPAGE_THEME_PRESETS.map((preset) => {
                  const selected = settings.display.theme === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      data-testid={`cf-options-theme-${preset.id}`}
                      onClick={() =>
                        void applySettingsPatch(
                          { display: { theme: preset.id } },
                          `已切换排版主题为「${preset.label}」`,
                        )
                      }
                      className={`cursor-pointer rounded-[11px] border p-[13px] text-left transition-all ${
                        selected
                          ? 'border-[var(--cf-accent-border)] bg-[var(--cf-accent-bg)]'
                          : 'border-[var(--cf-border)] bg-[var(--cf-well)] hover:border-[var(--cf-border-strong)]'
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-[13.5px] font-semibold text-[var(--cf-ink)]">
                          {preset.label}
                        </span>
                        {selected && (
                          <CheckCircle2 className="h-[15px] w-[15px] text-[var(--cf-accent-ink)]" />
                        )}
                      </div>
                      <p className="m-0 mt-[4px] text-[12px] leading-[17px] text-[var(--cf-muted)]">
                        {preset.description}
                      </p>
                    </button>
                  );
                })}
              </div>

              {/* 字号缩放 + 并发调度参数 */}
              <div className="grid grid-cols-3 gap-[12px] rounded-[11px] border border-[var(--cf-border)] bg-[var(--cf-well)] p-[14px]">
                <label className="block">
                  <div className="mb-[4px] flex justify-between text-[12px] text-[var(--cf-muted)]">
                    <span>译文字号比例</span>
                    <span className="font-mono font-semibold text-[var(--cf-accent-ink)]">
                      {`${settings.display.fontScalePercent}%`}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={85}
                    max={125}
                    step={5}
                    value={settings.display.fontScalePercent}
                    onChange={(e) =>
                      void applySettingsPatch({
                        display: { fontScalePercent: Number(e.target.value) },
                      })
                    }
                    className="w-full accent-[#0284C7]"
                  />
                </label>

                <label className="block">
                  <div className="mb-[4px] flex justify-between text-[12px] text-[var(--cf-muted)]">
                    <span>并发请求路数</span>
                    <span className="font-mono font-semibold text-[var(--cf-accent-ink)]">
                      {settings.translation.concurrency}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={1}
                    max={6}
                    step={1}
                    value={settings.translation.concurrency}
                    onChange={(e) =>
                      void applySettingsPatch({
                        translation: { concurrency: Number(e.target.value) },
                      })
                    }
                    className="w-full accent-[#0284C7]"
                  />
                </label>

                <label className="block">
                  <div className="mb-[4px] flex justify-between text-[12px] text-[var(--cf-muted)]">
                    <span>单批段落聚合数</span>
                    <span className="font-mono font-semibold text-[var(--cf-accent-ink)]">
                      {settings.translation.batchSize}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={4}
                    max={16}
                    step={2}
                    value={settings.translation.batchSize}
                    onChange={(e) =>
                      void applySettingsPatch({
                        translation: { batchSize: Number(e.target.value) },
                      })
                    }
                    className="w-full accent-[#0284C7]"
                  />
                </label>
              </div>
              </section>

              {/* 网页翻译提示气泡模式 (Status Toast HUD Mode) */}
              <section
                data-testid="cf-options-toast-mode-card"
                className="flex flex-col gap-[12px] rounded-[14px] border border-[var(--cf-border)] bg-[var(--cf-card)] p-[20px]"
              >
                <div className="flex items-center gap-[8px]">
                  <Bell className="h-[16px] w-[16px] text-[var(--cf-accent-ink)]" />
                  <div>
                    <h3 className="m-0 text-[14.5px] font-bold text-[var(--cf-ink)]">
                      网页翻译提示气泡模式
                    </h3>
                    <p className="m-0 mt-[2px] text-[12px] text-[var(--cf-muted)]">
                      控制全文精翻启动与完成时页面右下角轻量状态气泡的展示行为，避免遮挡阅读视线
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-[10px]">
                  {(
                    [
                      {
                        id: 'auto-hide' as StatusToastMode,
                        title: '翻译完成后 2 秒自动淡出收起（推荐，零视野遮挡）',
                        desc: '翻译进行中展示进度胶囊，精翻完毕 2 秒后平滑淡出并收拢至悬浮微标',
                      },
                      {
                        id: 'minimal' as StatusToastMode,
                        title: '极简静默模式（不弹状态气泡，仅悬浮球微标）',
                        desc: '全程零弹窗打扰，仅通过右侧悬浮球状态变化反馈实时翻译进度',
                      },
                    ] as const
                  ).map((opt) => {
                    const selected =
                      settings.display.statusToastMode === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        data-testid={`cf-toast-mode-${opt.id}`}
                        aria-pressed={selected}
                        onClick={() =>
                          void applySettingsPatch(
                            { display: { statusToastMode: opt.id } },
                            opt.id === 'auto-hide'
                              ? '已设为完成后 2 秒自动淡出收起'
                              : '已设为极简静默模式',
                          )
                        }
                        className={`cursor-pointer rounded-[11px] border p-[13px] text-left transition-all ${
                          selected
                            ? 'border-[var(--cf-accent-border)] bg-[var(--cf-accent-bg)]'
                            : 'border-[var(--cf-border)] bg-[var(--cf-well)] hover:border-[var(--cf-border-strong)]'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-[8px]">
                          <span className="text-[12.5px] leading-[18px] font-semibold text-[var(--cf-ink)]">
                            {opt.title}
                          </span>
                          {selected && (
                            <CheckCircle2 className="mt-[2px] h-[15px] w-[15px] shrink-0 text-[var(--cf-accent-ink)]" />
                          )}
                        </div>
                        <p className="m-0 mt-[5px] text-[12px] leading-[17px] text-[var(--cf-muted)]">
                          {opt.desc}
                        </p>
                      </button>
                    );
                  })}
                </div>
              </section>
            </div>

            {/* 右栏 (5 cols)：点词词典设置、交互增强开关、域名白名单/黑名单、快捷键说明 */}
            <div className="col-span-5 flex flex-col gap-[16px]">
              {/* 点词权威词典与生词本设置 */}
              <section
                data-testid="cf-options-dictionary-card"
                className="flex flex-col gap-[11px] rounded-[14px] border border-[var(--cf-accent-border)] bg-[var(--cf-card)] p-[18px]"
              >
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-[8px]">
                    <BookOpen className="h-[16px] w-[16px] text-[var(--cf-accent-ink)]" />
                    <h3 className="m-0 text-[14.5px] font-bold text-[var(--cf-ink)]">
                      点词权威词典与生词本设置
                    </h3>
                  </div>
                  <button
                    type="button"
                    onClick={() => switchTab('wordbook')}
                    className="cursor-pointer text-[12px] font-semibold text-[var(--cf-accent-ink)] hover:underline"
                  >
                    {`打开单词本 (${wordbookStats.totalCount}) →`}
                  </button>
                </div>

                <div className="flex items-center justify-between rounded-[10px] bg-[var(--cf-well)] px-[12px] py-[9px]">
                  <div>
                    <div className="text-[13px] font-medium text-[var(--cf-ink)]">
                      启用网页点词查词
                    </div>
                    <div className="text-[12px] text-[var(--cf-muted)]">
                      在任意网页正文点击外文单词，快速调出柯林斯权威双解与真人发音
                    </div>
                  </div>
                  <Switch
                    checked={settings.dictionary.enabled}
                    onChange={(enabled) =>
                      void applySettingsPatch(
                        {
                          dictionary: {
                            enabled,
                            ...(enabled &&
                            settings.dictionary.triggerMode === 'off'
                              ? { triggerMode: 'click' }
                              : {}),
                          },
                        },
                        enabled ? '已启用网页点词查词' : '已关闭网页点词查词',
                      )
                    }
                    data-testid="cf-options-dict-enabled"
                    ariaLabel="启用网页点词查词"
                  />
                </div>

                <div className="flex items-center justify-between gap-[10px] rounded-[10px] bg-[var(--cf-well)] px-[12px] py-[9px]">
                  <span className="text-[13px] font-medium text-[var(--cf-ink)]">
                    点词触发方式
                  </span>
                  <div className="relative flex h-[32px] items-center rounded-[8px] border border-[var(--cf-border-strong)] bg-[var(--cf-card)] px-[10px]">
                    <select
                      data-testid="cf-options-dict-trigger"
                      aria-label="点词触发方式"
                      value={
                        settings.dictionary.enabled
                          ? settings.dictionary.triggerMode
                          : 'off'
                      }
                      onChange={(e) => {
                        const mode = e.target.value as DictionaryTriggerMode;
                        void applySettingsPatch(
                          {
                            dictionary: {
                              triggerMode: mode,
                              enabled: mode !== 'off',
                            },
                          },
                          '已更新点词触发方式',
                        );
                      }}
                      className="cf-native-select h-full cursor-pointer pr-[16px] text-[12.5px] font-semibold text-[var(--cf-accent-ink)] focus:outline-none"
                    >
                      <option value="click">单击正文单词直出</option>
                      <option value="dblclick">双击单词弹出</option>
                      <option value="alt-click">Alt + 单击单词</option>
                      <option value="off">关闭</option>
                    </select>
                    <CaretDownSvg />
                  </div>
                </div>

                <div className="flex items-center justify-between rounded-[10px] bg-[var(--cf-well)] px-[12px] py-[9px]">
                  <div>
                    <div className="text-[13px] font-medium text-[var(--cf-ink)]">
                      查词自动记入单词本
                    </div>
                    <div className="text-[12px] text-[var(--cf-muted)]">
                      查词时自动保存词条、累计重查次数并记录网页真实原句出处
                    </div>
                  </div>
                  <Switch
                    checked={settings.dictionary.autoSaveToWordbook}
                    onChange={(autoSaveToWordbook) =>
                      void applySettingsPatch({
                        dictionary: { autoSaveToWordbook },
                      })
                    }
                    data-testid="cf-options-dict-autosave"
                    ariaLabel="查词自动记入单词本"
                  />
                </div>

                <div className="flex items-center justify-between rounded-[10px] bg-[var(--cf-well)] px-[12px] py-[9px]">
                  <div>
                    <div className="text-[13px] font-medium text-[var(--cf-ink)]">
                      AI 结合当前原句精准定意
                    </div>
                    <div className="text-[12px] text-[var(--cf-muted)]">
                      针对一词多义，结合所在句子语境异步给出最贴切义项解读
                    </div>
                  </div>
                  <Switch
                    checked={settings.dictionary.aiContextEnrich}
                    onChange={(aiContextEnrich) =>
                      void applySettingsPatch({
                        dictionary: { aiContextEnrich },
                      })
                    }
                    data-testid="cf-options-dict-aicontext"
                    ariaLabel="AI 结合当前原句精准定意"
                  />
                </div>

                <div className="flex items-center justify-between gap-[10px] rounded-[10px] bg-[var(--cf-well)] px-[12px] py-[9px]">
                  <span className="text-[13px] font-medium text-[var(--cf-ink)]">
                    默认朗读口音
                  </span>
                  <div className="inline-flex h-[30px] items-center gap-[4px] rounded-[8px] bg-[var(--cf-card)] p-[3px]">
                    <button
                      type="button"
                      data-testid="cf-options-dict-accent-us"
                      onClick={() =>
                        void applySettingsPatch(
                          { dictionary: { pronunciationAccent: 'us' } },
                          '已切换为美式发音 US',
                        )
                      }
                      className={`h-[24px] cursor-pointer rounded-[6px] px-[9px] text-[12px] font-semibold transition-colors ${
                        settings.dictionary.pronunciationAccent === 'us'
                          ? 'bg-[var(--cf-accent-bg)] text-[var(--cf-accent-ink)]'
                          : 'text-[var(--cf-muted)] hover:text-[var(--cf-ink)]'
                      }`}
                    >
                      美式发音 US
                    </button>
                    <button
                      type="button"
                      data-testid="cf-options-dict-accent-uk"
                      onClick={() =>
                        void applySettingsPatch(
                          { dictionary: { pronunciationAccent: 'uk' } },
                          '已切换为英式发音 UK',
                        )
                      }
                      className={`h-[24px] cursor-pointer rounded-[6px] px-[9px] text-[12px] font-semibold transition-colors ${
                        settings.dictionary.pronunciationAccent === 'uk'
                          ? 'bg-[var(--cf-accent-bg)] text-[var(--cf-accent-ink)]'
                          : 'text-[var(--cf-muted)] hover:text-[var(--cf-ink)]'
                      }`}
                    >
                      英式发音 UK
                    </button>
                  </div>
                </div>

                <div className="flex items-center justify-between rounded-[10px] bg-[var(--cf-well)] px-[12px] py-[9px]">
                  <div>
                    <div className="text-[13px] font-medium text-[var(--cf-ink)]">
                      点击查词时自动朗读发音
                    </div>
                    <div className="text-[12px] text-[var(--cf-muted)]">
                      弹出词典浮卡时自动按默认口音播放真人单词朗读
                    </div>
                  </div>
                  <Switch
                    checked={settings.dictionary.autoPronounce}
                    onChange={(autoPronounce) =>
                      void applySettingsPatch({
                        dictionary: { autoPronounce },
                      })
                    }
                    data-testid="cf-options-dict-autopronounce"
                    ariaLabel="点击查词时自动朗读发音"
                  />
                </div>

                <div className="flex items-center justify-between rounded-[10px] bg-[var(--cf-well)] px-[12px] py-[9px]">
                  <div>
                    <div className="text-[13px] font-medium text-[var(--cf-ink)]">
                      查词后在单词原位标注词义留痕
                    </div>
                    <div className="text-[12px] text-[var(--cf-muted)]">
                      查词后在原网页单词旁保留精炼词义微注，点击微注可随时重开词典卡
                    </div>
                  </div>
                  <Switch
                    checked={settings.dictionary.wordTrace}
                    onChange={(wordTrace) =>
                      void applySettingsPatch(
                        { dictionary: { wordTrace } },
                        wordTrace ? '已开启查词原位留痕' : '已关闭并清除页内词义留痕',
                      )
                    }
                    data-testid="cf-options-dict-wordtrace"
                    ariaLabel="查词后在单词原位标注词义留痕"
                  />
                </div>

                <div className="flex flex-col gap-[6px] rounded-[10px] bg-[var(--cf-well)] px-[12px] py-[9px]">
                  <span className="text-[13px] font-medium text-[var(--cf-ink)]">
                    留痕标注视觉样式
                  </span>
                  <div className="relative flex h-[34px] items-center rounded-[8px] border border-[var(--cf-border-strong)] bg-[var(--cf-card)] px-[10px]">
                    <select
                      data-testid="cf-options-dict-tracestyle"
                      aria-label="留痕标注视觉样式"
                      value={settings.dictionary.traceStyle}
                      onChange={(e) => {
                        const traceStyle = e.target.value as WordTraceStyle;
                        void applySettingsPatch(
                          { dictionary: { traceStyle } },
                          traceStyle === 'ruby-above'
                            ? '已切换为词顶上标微注样式'
                            : '已切换为行内微标胶囊样式',
                        );
                      }}
                      className="cf-native-select h-full w-full cursor-pointer pr-[18px] text-[12px] font-semibold text-[var(--cf-accent-ink)] focus:outline-none"
                    >
                      <option value="inline-pill">
                        行内微标胶囊 (推荐，零行高跳动)
                      </option>
                      <option value="ruby-above">
                        词顶上标微注 (Kindle Word Wise 风格)
                      </option>
                    </select>
                    <CaretDownSvg />
                  </div>
                </div>

                <div className="flex items-center justify-between rounded-[10px] bg-[var(--cf-well)] px-[12px] py-[9px]">
                  <div>
                    <div className="text-[13px] font-medium text-[var(--cf-ink)]">
                      打开网页时自动标出单词本中的学习中生词
                    </div>
                    <div className="text-[12px] text-[var(--cf-muted)]">
                      打开外文页面时自动为每段前 1~2 个「学习中」已存生词附着词义微注
                    </div>
                  </div>
                  <Switch
                    checked={settings.dictionary.autoTraceWordbook}
                    onChange={(autoTraceWordbook) =>
                      void applySettingsPatch(
                        { dictionary: { autoTraceWordbook } },
                        autoTraceWordbook
                          ? '已开启生词本页面自动留痕'
                          : '已关闭生词本页面自动留痕',
                      )
                    }
                    data-testid="cf-options-dict-autotrace"
                    ariaLabel="打开网页时自动标出单词本中的学习中生词"
                  />
                </div>
              </section>

              {/* 页面浮标与划词翻译开关 */}
              <section className="flex flex-col gap-[12px] rounded-[14px] border border-[var(--cf-border)] bg-[var(--cf-card)] p-[18px]">
                <h3 className="m-0 text-[14.5px] font-bold text-[var(--cf-ink)]">
                  页面交互增强与默认语言
                </h3>

                <div className="flex items-center justify-between rounded-[10px] bg-[var(--cf-well)] px-[12px] py-[10px]">
                  <div>
                    <div className="text-[13px] font-medium text-[var(--cf-ink)]">
                      右侧可拖拽快捷悬浮球 (译)
                    </div>
                    <div className="text-[12px] text-[var(--cf-muted)]">
                      轻点屏幕右缘「译」字浮标即可一键精翻或还原网页
                    </div>
                  </div>
                  <Switch
                    checked={settings.display.floatingBall}
                    onChange={(floatingBall) =>
                      void applySettingsPatch({ display: { floatingBall } })
                    }
                    data-testid="cf-options-floating-ball"
                    ariaLabel="右侧可拖拽快捷悬浮球"
                  />
                </div>

                <div className="flex items-center justify-between rounded-[10px] bg-[var(--cf-well)] px-[12px] py-[10px]">
                  <div>
                    <div className="text-[13px] font-medium text-[var(--cf-ink)]">
                      鼠标划词上下文 AI 精翻浮窗
                    </div>
                    <div className="text-[12px] text-[var(--cf-muted)]">
                      选中外文句子时浮现微标，结合整篇文章语境精准解读选区
                    </div>
                  </div>
                  <Switch
                    checked={settings.display.selectionPopup}
                    onChange={(selectionPopup) =>
                      void applySettingsPatch({ display: { selectionPopup } })
                    }
                    data-testid="cf-options-selection-popup"
                    ariaLabel="鼠标划词上下文 AI 精翻浮窗"
                  />
                </div>

                <div className="grid grid-cols-2 gap-[8px]">
                  <div className="rounded-[10px] bg-[var(--cf-well)] px-[11px] py-[8px]">
                    <span className="block text-[12px] text-[var(--cf-muted)]">
                      默认源语言
                    </span>
                    <select
                      value={settings.translation.sourceLang}
                      onChange={(e) =>
                        void applySettingsPatch({
                          translation: { sourceLang: e.target.value },
                        })
                      }
                      className="cf-native-select mt-[2px] w-full cursor-pointer text-[12.5px] font-semibold text-[var(--cf-ink)] focus:outline-none"
                    >
                      {SOURCE_LANGUAGES.map((l) => (
                        <option key={l.code} value={l.code}>
                          {l.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="rounded-[10px] bg-[var(--cf-well)] px-[11px] py-[8px]">
                    <span className="block text-[12px] text-[var(--cf-muted)]">
                      默认目标语言
                    </span>
                    <select
                      value={settings.translation.targetLang}
                      onChange={(e) =>
                        void applySettingsPatch({
                          translation: { targetLang: e.target.value },
                        })
                      }
                      className="cf-native-select mt-[2px] w-full cursor-pointer text-[12.5px] font-semibold text-[var(--cf-ink)] focus:outline-none"
                    >
                      {TARGET_LANGUAGES.map((l) => (
                        <option key={l.code} value={l.code}>
                          {l.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              </section>

              {/* 自动精翻域名白名单 & 排除黑名单 */}
              <section className="flex flex-col gap-[12px] rounded-[14px] border border-[var(--cf-border)] bg-[var(--cf-card)] p-[18px]">
                <div className="flex items-center gap-[7px]">
                  <Globe className="h-[15px] w-[15px] text-[var(--cf-accent-ink)]" />
                  <h3 className="m-0 text-[14.5px] font-bold text-[var(--cf-ink)]">
                    网站自动精翻白名单与排除规则
                  </h3>
                </div>

                {/* 白名单 */}
                <div>
                  <label className="mb-[5px] block text-[12px] font-medium text-[var(--cf-ink-2)]">
                    打开网页时自动启动 AI 精翻 ({settings.translation.autoTranslateDomains.length})
                  </label>
                  <div className="flex gap-[6px]">
                    <input
                      type="text"
                      data-testid="cf-auto-domain-input"
                      value={whitelistInput}
                      onChange={(e) => setWhitelistInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') void handleAddWhitelistDomain();
                      }}
                      placeholder="输入域名，如 noemamag.com"
                      className="h-[32px] flex-1 rounded-[8px] border border-[var(--cf-border-strong)] bg-[var(--cf-well)] px-[10px] text-[12px] text-[var(--cf-ink)] placeholder-[var(--cf-faint)] focus:border-[#0284C7] focus:outline-none"
                    />
                    <button
                      type="button"
                      data-testid="cf-auto-domain-add"
                      onClick={() => void handleAddWhitelistDomain()}
                      className="cursor-pointer rounded-[8px] bg-[var(--cf-accent-bg)] px-[11px] text-[12px] font-semibold text-[var(--cf-accent-ink)] hover:opacity-90"
                    >
                      添加
                    </button>
                  </div>
                  {settings.translation.autoTranslateDomains.length > 0 && (
                    <div className="mt-[7px] flex flex-wrap gap-[5px]">
                      {settings.translation.autoTranslateDomains.map((dom) => (
                        <span
                          key={dom}
                          className="inline-flex items-center gap-[5px] rounded-[6px] border border-[var(--cf-teal-border)] bg-[var(--cf-teal-bg)] px-[8px] py-[2px] font-mono text-[12px] text-[var(--cf-teal-ink)]"
                        >
                          {dom}
                          <button
                            type="button"
                            aria-label={`移除白名单域名 ${dom}`}
                            onClick={() => void handleRemoveWhitelistDomain(dom)}
                            className="cursor-pointer hover:opacity-75"
                          >
                            ×
                          </button>
                        </span>
                      ))}
                    </div>
                  )}
                </div>

                {/* 黑名单 */}
                <div>
                  <label className="mb-[5px] block text-[12px] font-medium text-[var(--cf-ink-2)]">
                    永不自动翻译且隐藏悬浮球 ({settings.translation.excludedDomains.length})
                  </label>
                  <div className="flex gap-[6px]">
                    <input
                      type="text"
                      data-testid="cf-excluded-domain-input"
                      value={blacklistInput}
                      onChange={(e) => setBlacklistInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') void handleAddBlacklistDomain();
                      }}
                      placeholder="输入排除域名，如 localhost"
                      className="h-[32px] flex-1 rounded-[8px] border border-[var(--cf-border-strong)] bg-[var(--cf-well)] px-[10px] text-[12px] text-[var(--cf-ink)] placeholder-[var(--cf-faint)] focus:border-[#0284C7] focus:outline-none"
                    />
                    <button
                      type="button"
                      data-testid="cf-excluded-domain-add"
                      onClick={() => void handleAddBlacklistDomain()}
                      className="cursor-pointer rounded-[8px] bg-[var(--cf-well)] px-[11px] text-[12px] font-semibold text-[var(--cf-ink-2)] hover:bg-[var(--cf-well-hover)]"
                    >
                      排除
                    </button>
                  </div>
                  {settings.translation.excludedDomains.length > 0 && (
                    <div className="mt-[7px] flex flex-wrap gap-[5px]">
                      {settings.translation.excludedDomains.map((dom) => (
                        <span
                          key={dom}
                          className="inline-flex items-center gap-[5px] rounded-[6px] bg-[var(--cf-well)] px-[8px] py-[2px] font-mono text-[12px] text-[var(--cf-muted)]"
                        >
                          {dom}
                          <button
                            type="button"
                            aria-label={`移除黑名单域名 ${dom}`}
                            onClick={() => void handleRemoveBlacklistDomain(dom)}
                            className="cursor-pointer hover:text-[var(--cf-ink)]"
                          >
                            ×
                          </button>
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              </section>

              {/* 快捷键指南 */}
              <section className="rounded-[14px] border border-[var(--cf-border)] bg-[var(--cf-card)] p-[16px]">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-[8px]">
                    <Keyboard className="h-[16px] w-[16px] text-[var(--cf-accent-ink)]" />
                    <span className="text-[13.5px] font-semibold text-[var(--cf-ink)]">
                      全局双语精翻 / 原文还原快捷键
                    </span>
                  </div>
                  <kbd className="rounded-[6px] border border-[var(--cf-border-strong)] bg-[var(--cf-well)] px-[9px] py-[3px] font-mono text-[12px] font-bold text-[var(--cf-accent-ink)]">
                    Alt + A
                  </kbd>
                </div>
                <p className="m-0 mt-[6px] text-[12px] leading-[18px] text-[var(--cf-muted)]">
                  在任意文章页按下 Alt+A 即可快速开启双语精翻，再次按下无损恢复原始 DOM 结构；也可前往浏览器扩展快捷键管理页自定义组合键。
                </p>
              </section>
            </div>
          </div>
        )}

        {/* ====================================================
         * TAB 5: 缓存与用量 (Prompt Cache 命中率、成本看板与本地缓存)
         * ==================================================== */}
        {activeTab === 'telemetry' && (
          <div
            data-testid="cf-panel-telemetry"
            className="flex flex-col gap-[20px]"
          >
            {/* 4 大核心遥测指标卡片 */}
            <div className="grid grid-cols-4 gap-[14px]">
              <div className="rounded-[14px] border border-[var(--cf-border)] bg-[var(--cf-card)] p-[18px]">
                <div className="text-[12px] text-[var(--cf-muted)]">
                  Prompt 前缀缓存命中率
                </div>
                <div
                  data-testid="cf-prompt-cache-rate"
                  className="mt-[6px] text-[26px] font-bold text-[var(--cf-accent-ink)]"
                >
                  {`${promptCacheHitRate}%`}
                </div>
                <div className="mt-[4px] text-[12px] text-[var(--cf-faint)]">
                  {`累计命中 ${formatCompactNumber(telemetry.totalCachedTokens)} Tokens`}
                </div>
              </div>

              <div className="rounded-[14px] border border-[var(--cf-border)] bg-[var(--cf-card)] p-[18px]">
                <div className="text-[12px] text-[var(--cf-muted)]">
                  预估累计 API 费用
                </div>
                <div
                  data-testid="cf-estimated-cost"
                  className="mt-[6px] text-[26px] font-bold text-[var(--cf-ok-ink)]"
                >
                  {`$${telemetry.estimatedCostUsd.toFixed(4)}`}
                </div>
                <div className="mt-[4px] text-[12px] text-[var(--cf-faint)]">
                  {`共发起 ${telemetry.totalRequests} 次大模型请求`}
                </div>
              </div>

              <div className="rounded-[14px] border border-[var(--cf-border)] bg-[var(--cf-card)] p-[18px]">
                <div className="text-[12px] text-[var(--cf-muted)]">
                  输入 / 输出 Token 总计
                </div>
                <div className="mt-[6px] text-[22px] font-bold text-[var(--cf-ink)]">
                  {`${formatCompactNumber(telemetry.totalInputTokens)} / ${formatCompactNumber(telemetry.totalOutputTokens)}`}
                </div>
                <div className="mt-[4px] text-[12px] text-[var(--cf-faint)]">
                  静态专家前缀对齐自动省流
                </div>
              </div>

              <div className="rounded-[14px] border border-[var(--cf-border)] bg-[var(--cf-card)] p-[18px]">
                <div className="text-[12px] text-[var(--cf-muted)]">
                  已精翻网页与本地瞬时命中
                </div>
                <div className="mt-[6px] text-[22px] font-bold text-[var(--cf-teal-ink)]">
                  {`${telemetry.pagesTranslated} 页 · ${telemetry.paragraphsTranslated} 段`}
                </div>
                <div className="mt-[4px] text-[12px] text-[var(--cf-faint)]">
                  {`本地段落缓存直接命中 ${Math.max(telemetry.cacheHits, cacheStats.hitCount)} 次`}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-12 gap-[20px]">
              {/* 持久化 IndexedDB 段落缓存管理 (5 cols) */}
              <section className="col-span-5 flex flex-col justify-between rounded-[14px] border border-[var(--cf-border)] bg-[var(--cf-card)] p-[20px]">
                <div>
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-[8px]">
                      <Database className="h-[17px] w-[17px] text-[var(--cf-teal-ink)]" />
                      <h3 className="m-0 text-[15px] font-bold text-[var(--cf-ink)]">
                        持久化段落翻译缓存 (IndexedDB)
                      </h3>
                    </div>
                    <Switch
                      checked={settings.cache.enabled}
                      onChange={(enabled) =>
                        void applySettingsPatch(
                          { cache: { enabled } },
                          enabled ? '已启用本地持久化缓存' : '已暂停本地缓存',
                        )
                      }
                      data-testid="cf-cache-enabled-toggle"
                      ariaLabel="启用本地持久化段落缓存"
                    />
                  </div>
                  <p className="m-0 mt-[6px] text-[12px] leading-[18px] text-[var(--cf-muted)]">
                    重新打开或刷新已精翻过的长文时，在 30ms 内以 $0 API 成本直接重绘全部双语段落与内联样式。
                  </p>

                  <div className="mt-[16px] grid grid-cols-2 gap-[10px]">
                    <div className="rounded-[10px] bg-[var(--cf-well)] p-[12px]">
                      <div className="text-[12px] text-[var(--cf-muted)]">已缓存段落数</div>
                      <div
                        data-testid="cf-cache-entry-count"
                        className="mt-[3px] text-[18px] font-bold text-[var(--cf-ink)]"
                      >
                        {`${cacheStats.entryCount} / ${settings.cache.maxEntries}`}
                      </div>
                    </div>
                    <div className="rounded-[10px] bg-[var(--cf-well)] p-[12px]">
                      <div className="text-[12px] text-[var(--cf-muted)]">
                        占用空间 · 语境摘要
                      </div>
                      <div className="mt-[3px] text-[18px] font-bold text-[var(--cf-accent-ink)]">
                        {`${formatCompactBytes(cacheStats.estimatedBytes)} · ${cacheStats.digestCount} 篇`}
                      </div>
                    </div>
                  </div>

                  <div className="mt-[12px]">
                    <label className="mb-[4px] block text-[12px] text-[var(--cf-muted)]">
                      最大缓存段落容量上限 (LRU 自动淘汰)
                    </label>
                    <select
                      value={settings.cache.maxEntries}
                      onChange={(e) =>
                        void applySettingsPatch(
                          { cache: { maxEntries: Number(e.target.value) } },
                          '已更新缓存容量上限',
                        )
                      }
                      className="cf-native-select h-[36px] w-full cursor-pointer rounded-[8px] border border-[var(--cf-border-strong)] bg-[var(--cf-well)] px-[10px] text-[12.5px] text-[var(--cf-ink)] focus:outline-none"
                    >
                      <option value={2000}>2,000 段（轻量）</option>
                      <option value={5000}>5,000 段（推荐默认）</option>
                      <option value={15000}>15,000 段（深度阅读者）</option>
                    </select>
                  </div>
                </div>

                <div className="mt-[18px] flex items-center justify-between border-t border-[var(--cf-border)] pt-[14px]">
                  <button
                    type="button"
                    onClick={() => void refreshTelemetryAndCache()}
                    className="inline-flex cursor-pointer items-center gap-[5px] text-[12px] text-[var(--cf-muted)] hover:text-[var(--cf-ink)]"
                  >
                    <RefreshCw className="h-[13px] w-[13px]" />
                    <span>刷新统计</span>
                  </button>

                  <button
                    type="button"
                    data-testid="cf-clear-cache-btn"
                    disabled={clearingCache}
                    onClick={() => void handleClearCache()}
                    className="inline-flex h-[34px] cursor-pointer items-center gap-[6px] rounded-[8px] border border-[var(--cf-err-border)] bg-[var(--cf-err-bg)] px-[13px] text-[12.5px] font-semibold text-[var(--cf-err-ink)] hover:opacity-85 disabled:opacity-50"
                  >
                    <Trash2 className="h-[13.5px] w-[13.5px]" />
                    <span>清空本地翻译缓存</span>
                  </button>
                </div>
              </section>

              {/* 分模型服务商 Token 与成本明细表 (7 cols) */}
              <section className="col-span-7 flex flex-col justify-between rounded-[14px] border border-[var(--cf-border)] bg-[var(--cf-card)] p-[20px]">
                <div>
                  <div className="mb-[14px] flex items-center justify-between">
                    <div className="flex items-center gap-[8px]">
                      <Layers className="h-[17px] w-[17px] text-[var(--cf-accent-ink)]" />
                      <h3 className="m-0 text-[15px] font-bold text-[var(--cf-ink)]">
                        各模型服务 Token 消耗与缓存命中明细
                      </h3>
                    </div>

                    <button
                      type="button"
                      data-testid="cf-reset-telemetry-btn"
                      onClick={() => void handleResetTelemetry()}
                      className="inline-flex cursor-pointer items-center gap-[5px] rounded-[7px] border border-[var(--cf-border)] bg-[var(--cf-well)] px-[10px] py-[5px] text-[12px] text-[var(--cf-muted)] hover:text-[var(--cf-ink)]"
                    >
                      <RotateCcw className="h-[12px] w-[12px]" />
                      <span>重置用量统计</span>
                    </button>
                  </div>

                  {Object.keys(telemetry.byProvider).length === 0 ? (
                    <div className="rounded-[12px] border border-dashed border-[var(--cf-border-strong)] py-[44px] text-center text-[12.5px] text-[var(--cf-faint)]">
                      暂无 API 调用记录。开启网页精翻后，此处将实时展示各模型的输入/输出 Token、Prompt Cache 命中率与平均延迟。
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full border-collapse text-left text-[12.5px]">
                        <thead>
                          <tr className="border-b border-[var(--cf-border)] text-[12px] text-[var(--cf-muted)]">
                            <th className="pb-[8px] font-medium">服务</th>
                            <th className="pb-[8px] font-medium">请求数</th>
                            <th className="pb-[8px] font-medium">输入 / 缓存命中</th>
                            <th className="pb-[8px] font-medium">输出 Token</th>
                            <th className="pb-[8px] font-medium">平均延迟</th>
                            <th className="pb-[8px] text-right font-medium">
                              预估费用
                            </th>
                          </tr>
                        </thead>
                        <tbody>
                          {Object.entries(telemetry.byProvider).map(
                            ([pid, stat]) => (
                              <tr
                                key={pid}
                                className="border-b border-[var(--cf-border)] text-[var(--cf-ink-2)]"
                              >
                                <td className="py-[10px] font-semibold text-[var(--cf-ink)]">
                                  <div className="flex items-center gap-[7px]">
                                    <ProviderBadgeIcon
                                      providerId={pid}
                                      sizePx={20}
                                    />
                                    <span>{pid}</span>
                                  </div>
                                </td>
                                <td className="py-[10px] font-mono">
                                  {stat.requests}
                                </td>
                                <td className="py-[10px] font-mono">
                                  {`${formatCompactNumber(stat.inputTokens)} / `}
                                  <span className="font-semibold text-[var(--cf-accent-ink)]">
                                    {formatCompactNumber(stat.cachedTokens)}
                                  </span>
                                </td>
                                <td className="py-[10px] font-mono">
                                  {formatCompactNumber(stat.outputTokens)}
                                </td>
                                <td className="py-[10px] font-mono text-[var(--cf-muted)]">
                                  {`${Math.round(stat.avgLatencyMs)} ms`}
                                </td>
                                <td className="py-[10px] text-right font-mono font-semibold text-[var(--cf-ok-ink)]">
                                  {`$${stat.estimatedCostUsd.toFixed(4)}`}
                                </td>
                              </tr>
                            ),
                          )}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>

                <div className="mt-[18px] flex items-center justify-between border-t border-[var(--cf-border)] pt-[14px] text-[12px] text-[var(--cf-faint)]">
                  <span>所有翻译配置、自定义专家与缓存仅存储在当前浏览器本地</span>
                  <button
                    type="button"
                    onClick={() => void handleResetAllSettings()}
                    className="cursor-pointer text-[var(--cf-muted)] hover:text-[var(--cf-err-ink)]"
                  >
                    恢复扩展出厂默认设置
                  </button>
                </div>
              </section>
            </div>
          </div>
        )}
      </main>
    </div>
  );
};
