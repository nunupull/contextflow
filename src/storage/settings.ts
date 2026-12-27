// ============================================================
// ContextFlow AI 网页精翻 — 配置持久化存储 (contextflow_web_settings_v1)
// 与 SubFlow 完全隔离，支持 chrome.storage.local 与 Node 单元测试内存回退
// ============================================================

import {
  PRESET_LLM_PROFILES,
  SCHEMA_VERSION,
  SETTINGS_STORAGE_KEY,
  createDefaultSettings,
  normalizeHostname,
} from '../shared/constants';
import type {
  CustomAiExpert,
  DeepPartial,
  DictionaryTriggerMode,
  GlossaryEntry,
  LlmProfile,
  StatusToastMode,
  UiLabelTranslateMode,
  WebRefineSettings,
  WordTraceStyle,
} from '../shared/types';

let memorySettingsFallback: WebRefineSettings | null = null;

function hasChromeStorageLocal(): boolean {
  return (
    typeof chrome !== 'undefined' &&
    Boolean(chrome?.storage?.local) &&
    typeof chrome.storage.local.get === 'function'
  );
}

function clampNumber(val: unknown, min: number, max: number, fallback: number): number {
  if (typeof val !== 'number' || !Number.isFinite(val)) return fallback;
  return Math.min(max, Math.max(min, val));
}

function normalizeDomainList(list: unknown): string[] {
  if (!Array.isArray(list)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of list) {
    if (typeof item !== 'string') continue;
    const host = normalizeHostname(item);
    if (host && !seen.has(host)) {
      seen.add(host);
      out.push(host);
    }
  }
  return out;
}

function normalizeGlossary(list: unknown): GlossaryEntry[] {
  if (!Array.isArray(list)) return [];
  const out: GlossaryEntry[] = [];
  for (const raw of list) {
    if (!raw || typeof raw !== 'object') continue;
    const entry = raw as Partial<GlossaryEntry>;
    const source = typeof entry.source === 'string' ? entry.source.trim() : '';
    const target = typeof entry.target === 'string' ? entry.target.trim() : '';
    if (!source) continue;
    out.push({
      source,
      target: entry.keepOriginal ? source : target || source,
      keepOriginal: Boolean(entry.keepOriginal) || source === target,
      ...(typeof entry.note === 'string' && entry.note.trim() ? { note: entry.note.trim() } : {}),
      ...(entry.autoExtracted ? { autoExtracted: true } : {}),
    });
  }
  return out;
}

function normalizeCustomExperts(list: unknown): CustomAiExpert[] {
  if (!Array.isArray(list)) return [];
  const out: CustomAiExpert[] = [];
  for (const raw of list) {
    if (!raw || typeof raw !== 'object') continue;
    const item = raw as Partial<CustomAiExpert>;
    const id = typeof item.id === 'string' ? item.id.trim() : '';
    const name = typeof item.name === 'string' ? item.name.trim() : '';
    const systemPrompt = typeof item.systemPrompt === 'string' ? item.systemPrompt.trim() : '';
    if (!id || !name || !systemPrompt) continue;
    const badge =
      typeof item.badge === 'string' && item.badge.trim() ? item.badge.trim() : name.slice(0, 8);
    const urlPatterns = Array.isArray(item.urlPatterns)
      ? item.urlPatterns
          .filter((p): p is string => typeof p === 'string')
          .map((p) => p.trim())
          .filter(Boolean)
      : [];
    out.push({
      id,
      name,
      badge,
      ...(typeof item.description === 'string' && item.description.trim()
        ? { description: item.description.trim() }
        : {}),
      systemPrompt,
      urlPatterns,
    });
  }
  return out;
}

const LEGACY_V1_PRESET_MODELS: Record<string, ReadonlySet<string>> = {
  deepseek: new Set(['deepseek-chat', 'deepseek-reasoner']),
  openai: new Set(['gpt-4.1-mini', 'gpt-4o-mini', 'gpt-4o', 'gpt-4-turbo', 'gpt-4']),
  gemini: new Set(['gemini-2.5-flash-lite', 'gemini-2.0-flash-lite', 'gemini-2.0-flash']),
  'anthropic-claude': new Set([
    'claude-haiku-4-5',
    'claude-sonnet-4-5',
    'claude-3-5-haiku-latest',
    'claude-3-5-sonnet-latest',
  ]),
  siliconflow: new Set(['deepseek-ai/DeepSeek-V3', 'Qwen/Qwen2.5-32B-Instruct']),
  'groq-llm': new Set(['qwen/qwen3-32b']),
  ollama: new Set(['qwen2.5:7b', 'llama3.2:3b']),
};

function mergeProfiles(savedProfiles: unknown, isPreV2Migration = false): LlmProfile[] {
  const savedList = Array.isArray(savedProfiles) ? (savedProfiles as Partial<LlmProfile>[]) : [];
  const byId = new Map<string, Partial<LlmProfile>>();
  for (const p of savedList) {
    if (p && typeof p.id === 'string' && p.id.trim()) {
      byId.set(p.id.trim(), p);
    }
  }

  const merged: LlmProfile[] = PRESET_LLM_PROFILES.map((preset) => {
    const saved = byId.get(preset.id);
    byId.delete(preset.id);
    if (!saved) {
      return {
        ...preset,
        availableModels: preset.availableModels ? [...preset.availableModels] : undefined,
      };
    }
    const rawSavedModel =
      typeof saved.model === 'string' && (saved.model.trim() || preset.id === 'custom-llm')
        ? saved.model
        : preset.model;
    const legacySet = isPreV2Migration ? LEGACY_V1_PRESET_MODELS[preset.id] : undefined;
    const resolvedModel =
      legacySet && legacySet.has(rawSavedModel.trim()) ? preset.model : rawSavedModel;

    return {
      ...preset,
      name: typeof saved.name === 'string' && saved.name.trim() ? saved.name : preset.name,
      kind:
        saved.kind === 'openai-compatible' || saved.kind === 'gemini' || saved.kind === 'anthropic'
          ? saved.kind
          : preset.kind,
      baseUrl: typeof saved.baseUrl === 'string' ? saved.baseUrl : preset.baseUrl,
      apiKey: typeof saved.apiKey === 'string' ? saved.apiKey : '',
      model: resolvedModel,
      // 内置预置服务的推荐模型列表始终与当前版本对齐，避免旧版缓存锁死过时模型清单
      availableModels: preset.availableModels ? [...preset.availableModels] : undefined,
      supportsJsonMode:
        typeof saved.supportsJsonMode === 'boolean'
          ? saved.supportsJsonMode
          : preset.supportsJsonMode,
      thinkingBudget:
        typeof saved.thinkingBudget === 'number' ? saved.thinkingBudget : preset.thinkingBudget,
      extraHeaders:
        saved.extraHeaders && typeof saved.extraHeaders === 'object'
          ? { ...(saved.extraHeaders as Record<string, string>) }
          : preset.extraHeaders,
      isPreset: true,
    };
  });

  // 追加用户新增的非预置自定义 profile
  for (const [, extra] of byId) {
    if (!extra.id || !extra.name) continue;
    merged.push({
      id: extra.id,
      name: extra.name,
      kind:
        extra.kind === 'gemini' || extra.kind === 'anthropic' ? extra.kind : 'openai-compatible',
      baseUrl: typeof extra.baseUrl === 'string' ? extra.baseUrl : '',
      apiKey: typeof extra.apiKey === 'string' ? extra.apiKey : '',
      model: typeof extra.model === 'string' ? extra.model : '',
      supportsJsonMode: extra.supportsJsonMode ?? true,
      isPreset: false,
    });
  }

  return merged;
}

export function normalizeSettings(raw?: unknown): WebRefineSettings {
  const defaults = createDefaultSettings();
  if (!raw || typeof raw !== 'object') return defaults;

  const src = raw as Partial<WebRefineSettings>;
  const isPreV2Migration =
    typeof src.schemaVersion !== 'number' || src.schemaVersion < SCHEMA_VERSION;
  const profiles = mergeProfiles(src.llm?.profiles, isPreV2Migration);
  const requestedActiveId = src.llm?.activeProfileId;
  const activeProfileId = profiles.some((p) => p.id === requestedActiveId)
    ? (requestedActiveId as string)
    : defaults.llm.activeProfileId;

  const mode = src.display?.mode === 'translation-only' ? 'translation-only' : 'bilingual';
  const validThemes = new Set(['classic-line', 'immersive-clean', 'dashed-underline', 'learning-blur']);
  const theme =
    src.display?.theme && validThemes.has(src.display.theme)
      ? src.display.theme
      : defaults.display.theme;

  const statusToastMode: StatusToastMode =
    src.display?.statusToastMode === 'minimal' ? 'minimal' : 'auto-hide';
  const translateUiLabels: UiLabelTranslateMode =
    src.display?.translateUiLabels === 'always' || src.display?.translateUiLabels === 'off'
      ? src.display.translateUiLabels
      : 'auto';

  const validTriggers = new Set<DictionaryTriggerMode>(['click', 'dblclick', 'alt-click', 'off']);
  const triggerMode: DictionaryTriggerMode =
    src.dictionary?.triggerMode && validTriggers.has(src.dictionary.triggerMode)
      ? src.dictionary.triggerMode
      : defaults.dictionary.triggerMode;
  const pronunciationAccent: 'us' | 'uk' =
    src.dictionary?.pronunciationAccent === 'uk' ? 'uk' : 'us';
  const traceStyle: WordTraceStyle =
    src.dictionary?.traceStyle === 'ruby-above' ? 'ruby-above' : 'inline-pill';

  return {
    schemaVersion: SCHEMA_VERSION,
    llm: {
      activeProfileId,
      fallbackProfileId:
        typeof src.llm?.fallbackProfileId === 'string' ? src.llm.fallbackProfileId : '',
      profiles,
      temperature: clampNumber(src.llm?.temperature, 0, 1.5, defaults.llm.temperature),
    },
    translation: {
      sourceLang:
        typeof src.translation?.sourceLang === 'string' && src.translation.sourceLang.trim()
          ? src.translation.sourceLang.trim()
          : defaults.translation.sourceLang,
      targetLang:
        typeof src.translation?.targetLang === 'string' && src.translation.targetLang.trim()
          ? src.translation.targetLang.trim()
          : defaults.translation.targetLang,
      concurrency: Math.round(
        clampNumber(src.translation?.concurrency, 1, 8, defaults.translation.concurrency),
      ),
      batchSize: Math.round(
        clampNumber(src.translation?.batchSize, 1, 20, defaults.translation.batchSize),
      ),
      autoTranslateDomains: normalizeDomainList(src.translation?.autoTranslateDomains),
      excludedDomains: normalizeDomainList(src.translation?.excludedDomains),
      customGlossary: normalizeGlossary(src.translation?.customGlossary),
    },
    refine: {
      enabled:
        typeof src.refine?.enabled === 'boolean' ? src.refine.enabled : defaults.refine.enabled,
      expertId:
        typeof src.refine?.expertId === 'string' && src.refine.expertId.trim()
          ? src.refine.expertId.trim()
          : defaults.refine.expertId,
      customExperts: normalizeCustomExperts(src.refine?.customExperts),
    },
    display: {
      mode,
      theme,
      floatingBall:
        typeof src.display?.floatingBall === 'boolean'
          ? src.display.floatingBall
          : defaults.display.floatingBall,
      selectionPopup:
        typeof src.display?.selectionPopup === 'boolean'
          ? src.display.selectionPopup
          : defaults.display.selectionPopup,
      fontScalePercent: Math.round(
        clampNumber(src.display?.fontScalePercent, 80, 140, defaults.display.fontScalePercent),
      ),
      statusToastMode,
      translateUiLabels,
    },
    dictionary: {
      enabled:
        typeof src.dictionary?.enabled === 'boolean'
          ? src.dictionary.enabled
          : defaults.dictionary.enabled,
      triggerMode,
      autoSaveToWordbook:
        typeof src.dictionary?.autoSaveToWordbook === 'boolean'
          ? src.dictionary.autoSaveToWordbook
          : defaults.dictionary.autoSaveToWordbook,
      aiContextEnrich:
        typeof src.dictionary?.aiContextEnrich === 'boolean'
          ? src.dictionary.aiContextEnrich
          : defaults.dictionary.aiContextEnrich,
      pronunciationAccent,
      autoPronounce:
        typeof src.dictionary?.autoPronounce === 'boolean'
          ? src.dictionary.autoPronounce
          : defaults.dictionary.autoPronounce,
      wordTrace:
        typeof src.dictionary?.wordTrace === 'boolean'
          ? src.dictionary.wordTrace
          : defaults.dictionary.wordTrace,
      traceStyle,
      autoTraceWordbook:
        typeof src.dictionary?.autoTraceWordbook === 'boolean'
          ? src.dictionary.autoTraceWordbook
          : defaults.dictionary.autoTraceWordbook,
      apiBaseUrlOverride:
        typeof src.dictionary?.apiBaseUrlOverride === 'string'
          ? src.dictionary.apiBaseUrlOverride.trim()
          : '',
    },
    cache: {
      enabled:
        typeof src.cache?.enabled === 'boolean' ? src.cache.enabled : defaults.cache.enabled,
      maxEntries: Math.round(
        clampNumber(src.cache?.maxEntries, 100, 50000, defaults.cache.maxEntries),
      ),
    },
  };
}

export async function getSettings(): Promise<WebRefineSettings> {
  if (hasChromeStorageLocal()) {
    const stored = await chrome.storage.local.get(SETTINGS_STORAGE_KEY);
    return normalizeSettings(stored?.[SETTINGS_STORAGE_KEY]);
  }
  return normalizeSettings(memorySettingsFallback);
}

export async function saveSettings(settings: WebRefineSettings): Promise<WebRefineSettings> {
  const normalized = normalizeSettings(settings);
  if (hasChromeStorageLocal()) {
    await chrome.storage.local.set({ [SETTINGS_STORAGE_KEY]: normalized });
  } else {
    memorySettingsFallback = normalized;
  }
  return normalized;
}

export async function updateSettings(
  patch: DeepPartial<WebRefineSettings>,
): Promise<WebRefineSettings> {
  const current = await getSettings();

  let nextProfiles = current.llm.profiles;
  if (Array.isArray(patch.llm?.profiles)) {
    const incoming = patch.llm.profiles as Partial<LlmProfile>[];
    // 支持传入完整 profiles 列表，或仅传入被修改的单个/部分 profile 补丁
    if (incoming.length < current.llm.profiles.length) {
      const patchById = new Map<string, Partial<LlmProfile>>();
      for (const p of incoming) {
        if (p && typeof p.id === 'string') patchById.set(p.id, p);
      }
      nextProfiles = current.llm.profiles.map((existing) => {
        const p = patchById.get(existing.id);
        return p ? ({ ...existing, ...p } as LlmProfile) : existing;
      });
    } else {
      nextProfiles = incoming as LlmProfile[];
    }
  }

  const merged: WebRefineSettings = {
    ...current,
    llm: {
      ...current.llm,
      ...(patch.llm ?? {}),
      profiles: nextProfiles,
    },
    translation: {
      ...current.translation,
      ...(patch.translation ?? {}),
      autoTranslateDomains:
        patch.translation?.autoTranslateDomains !== undefined
          ? (patch.translation.autoTranslateDomains as string[])
          : current.translation.autoTranslateDomains,
      excludedDomains:
        patch.translation?.excludedDomains !== undefined
          ? (patch.translation.excludedDomains as string[])
          : current.translation.excludedDomains,
      customGlossary:
        patch.translation?.customGlossary !== undefined
          ? (patch.translation.customGlossary as GlossaryEntry[])
          : current.translation.customGlossary,
    },
    refine: {
      ...current.refine,
      ...(patch.refine ?? {}),
      customExperts:
        patch.refine?.customExperts !== undefined
          ? (patch.refine.customExperts as CustomAiExpert[])
          : current.refine.customExperts,
    },
    display: {
      ...current.display,
      ...(patch.display ?? {}),
    },
    dictionary: {
      ...current.dictionary,
      ...(patch.dictionary ?? {}),
    },
    cache: {
      ...current.cache,
      ...(patch.cache ?? {}),
    },
  };

  return saveSettings(merged);
}

export async function resetSettings(): Promise<WebRefineSettings> {
  const defaults = createDefaultSettings();
  return saveSettings(defaults);
}
