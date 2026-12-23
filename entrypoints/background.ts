// ============================================================
// ContextFlow AI 网页精翻 — MV3 Background Service Worker
// 核心保证：
// 1. 零 "The message port closed before a response was received." 错误
// 2. 针对扩展安装/重载前已打开的旧标签页，自动执行 chrome.scripting.executeScript 自愈热注入
// 3. Pre-Flight 语境摘要与段落级译文全部支持 IndexedDB 持久化秒级缓存命中
// ============================================================

import {
  buildHeuristicDigest,
  createSingleflightMap,
  enrichWordWithLlmContext,
  mergeDictionaryEntries,
  normalizeLookupWord,
  normalizeWhitespace,
  resolveAiExpert,
  routeExpertHeuristic,
  runWebpagePreflight,
  translateParagraphBatch,
  translateSelectionWithContext,
} from '../src/core';
import {
  ProviderError,
  createLlmProvider,
  fetchWordAudioDataUrl,
  isAbortLike,
  lookupAuthoritativeDictionary,
} from '../src/providers';
import {
  createIdleTabTranslateState,
  getActiveLlmProfile,
  isLlmProfileConfigured,
  normalizeHostname,
  normalizeLanguageCode,
} from '../src/shared/constants';
import {
  errResponse,
  isClientToBackgroundMessage,
  okResponse,
  type BackgroundToClientMessage,
  type ClientToBackgroundMessage,
  type ContentCommandAck,
  type MessageResponse,
} from '../src/shared/messages';
import type {
  DictionaryEntry,
  DictionaryLookupResponse,
  WebErrorCode,
  WebpageDisplayMode,
  WebpageThemePreset,
  WebpageTranslateState,
  WebRefineSettings,
  WordbookContextSnapshot,
  WordbookStats,
} from '../src/shared/types';
import {
  buildDigestCacheKey,
  buildDocumentContextFingerprint,
  buildSegmentCacheKey,
  clearAllCache,
  clearWordbook,
  computeWordbookStatsFromEntries,
  deleteWordbookEntry,
  getCacheStats,
  getCachedDictionaryEntry,
  getCachedDigest,
  getCachedParagraph,
  getCachedParagraphsBatch,
  getSettings,
  getTelemetry,
  getWordbookEntry,
  getWordbookStats,
  importWordbookEntries,
  listWordbookEntries,
  normalizeWordbookId,
  recordLlmUsage,
  recordParagraphCacheHits,
  resetSettings,
  resetTelemetry,
  setCachedDictionaryEntry,
  setCachedDigest,
  setCachedParagraphsBatch,
  updateSettings,
  updateWordbookMeta,
  upsertWordbookEntry,
} from '../src/storage';

const CONTEXT_MENU_ID = 'contextflow-toggle-translate';
const CONTENT_SCRIPT_JS_FILE = 'content-scripts/webpage.js';
const CONTENT_SCRIPT_CSS_FILE = 'content-scripts/webpage.css';

const tabStates = new Map<number, WebpageTranslateState>();

interface CachedSentenceWordContext {
  contextualMeaning: string;
  contextualGloss?: string;
  contextualPos?: string;
  lemma?: string;
}

const SENTENCE_CONTEXT_LRU_MAX = 300;
const sentenceWordContextLru = new Map<string, CachedSentenceWordContext>();
const authoritativeLookupFlight = createSingleflightMap<DictionaryEntry | null>();

function touchSentenceWordContextLru(key: string, val: CachedSentenceWordContext): void {
  if (sentenceWordContextLru.has(key)) {
    sentenceWordContextLru.delete(key);
  }
  sentenceWordContextLru.set(key, val);
  while (sentenceWordContextLru.size > SENTENCE_CONTEXT_LRU_MAX) {
    const oldest = sentenceWordContextLru.keys().next().value;
    if (oldest === undefined) break;
    sentenceWordContextLru.delete(oldest);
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

function updateExtensionBadge(tabId: number | undefined, active: boolean): void {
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

function broadcastToExtensionViews(msg: BackgroundToClientMessage): void {
  if (typeof chrome === 'undefined' || !chrome.runtime?.sendMessage) return;
  try {
    void chrome.runtime.sendMessage(msg).catch(() => {
      // No open popup/options view listening — completely normal
    });
  } catch {
    // ignore
  }
}

async function broadcastSettingsToAllTabs(settings: WebRefineSettings): Promise<void> {
  broadcastToExtensionViews({ type: 'SETTINGS_UPDATED', settings });
  if (typeof chrome === 'undefined' || !chrome.tabs?.query) return;
  try {
    const tabs = await chrome.tabs.query({});
    for (const tab of tabs) {
      if (typeof tab.id === 'number' && isInjectableWebUrl(tab.url)) {
        void chrome.tabs
          .sendMessage(tab.id, { type: 'SETTINGS_UPDATED', settings } satisfies BackgroundToClientMessage)
          .catch(() => {
            // Content script not mounted on passive tab yet — harmless
          });
      }
    }
  } catch {
    // ignore
  }
}

async function broadcastWordbookUpdated(stats: WordbookStats): Promise<void> {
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

async function resolveTargetTab(explicitTabId?: number): Promise<chrome.tabs.Tab | null> {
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

export async function handleToggleTabTranslate(params: {
  tabId?: number;
  forceAction?: 'toggle' | 'start' | 'restore';
  displayMode?: WebpageDisplayMode;
  theme?: WebpageThemePreset;
}): Promise<MessageResponse<{ ok: true; state: WebpageTranslateState }>> {
  const settings = await getSettings();
  const activeProfile = getActiveLlmProfile(settings);
  const tab = await resolveTargetTab(params.tabId);

  if (!tab || typeof tab.id !== 'number') {
    return errResponse('UNSUPPORTED_TAB', '未找到可翻译的活动网页标签页。');
  }

  if (tab.url && !isInjectableWebUrl(tab.url)) {
    return errResponse(
      'UNSUPPORTED_TAB',
      '当前标签页属于浏览器系统页面，请切换到普通 http/https 网页后再开启 AI 精翻。',
    );
  }

  const existingState = tabStates.get(tab.id);
  const isRestoring =
    params.forceAction === 'restore' ||
    (params.forceAction !== 'start' && Boolean(existingState?.active));

  // 启动精翻前率先校验当前大模型是否已填写 API Key（Ollama/本地网关除外）
  if (!isRestoring && !isLlmProfileConfigured(activeProfile)) {
    return errResponse(
      'LLM_NOT_CONFIGURED',
      `尚未填写 ${activeProfile.name || 'DeepSeek / 大模型'} API Key，请直接在上方输入框粘贴密钥后即可翻译。`,
    );
  }

  try {
    const ack = await sendCommandToTabWithSelfHealing(tab.id, {
      type: 'WEBPAGE_TOGGLE_COMMAND',
      forceAction: params.forceAction ?? 'toggle',
      displayMode: params.displayMode,
      theme: params.theme,
    });
    const nextState: WebpageTranslateState = {
      ...ack.state,
      tabId: tab.id,
      url: ack.state.url || tab.url,
      updatedAt: Date.now(),
    };
    tabStates.set(tab.id, nextState);
    updateExtensionBadge(tab.id, nextState.active);
    broadcastToExtensionViews({ type: 'TAB_STATE_UPDATED', state: nextState });
    return okResponse({ ok: true, state: nextState });
  } catch (err) {
    if (err instanceof ProviderError) {
      return errResponse(err.code, err.message, {
        detail: err.detail,
        retryable: err.retryable,
      });
    }
    const detail = err instanceof Error ? err.message : String(err);
    return errResponse('CONTENT_INJECTION_FAILED', '无法连接当前网页内容脚本，请刷新网页后重试。', {
      detail,
      retryable: true,
    });
  }
}

async function handleGetTabTranslateState(params: {
  tabId?: number;
  url?: string;
  title?: string;
}): Promise<MessageResponse<WebpageTranslateState>> {
  const settings = await getSettings();
  const tab = await resolveTargetTab(params.tabId);
  const tabId = tab?.id ?? params.tabId;
  const url = tab?.url ?? params.url ?? '';
  const title = tab?.title ?? params.title ?? '';

  if (typeof tabId === 'number' && isInjectableWebUrl(url) && typeof chrome !== 'undefined' && chrome.tabs?.sendMessage) {
    try {
      const pingAck = (await chrome.tabs.sendMessage(
        tabId,
        {
          type: 'PING_CONTENT_SCRIPT',
        } satisfies BackgroundToClientMessage,
        { frameId: 0 },
      )) as ContentCommandAck | undefined;
      if (pingAck?.ok && pingAck.state) {
        const synced: WebpageTranslateState = {
          ...pingAck.state,
          tabId,
          url: pingAck.state.url || url,
          updatedAt: Date.now(),
        };
        tabStates.set(tabId, synced);
        return okResponse(synced);
      }
    } catch {
      // Tab is pre-existing un-injected or passive; fall through to instant heuristic preview
    }
  }

  const cached = typeof tabId === 'number' ? tabStates.get(tabId) : undefined;
  if (cached && (!url || stripUrlHash(cached.url) === stripUrlHash(url))) {
    return okResponse(cached);
  }

  const idle = createIdleTabTranslateState(tabId, url, settings);
  const previewRoute = routeExpertHeuristic({
    url,
    title,
    configuredExpertId: settings.refine.expertId,
    customExperts: settings.refine.customExperts,
  });
  idle.resolvedExpertId = previewRoute.expertId;
  idle.resolvedExpertBadge = previewRoute.badge;
  return okResponse(idle);
}

function toErrorResponse(err: unknown): MessageResponse<never> {
  if (err instanceof ProviderError) {
    return errResponse(err.code, err.message, {
      detail: err.detail,
      retryable: err.retryable,
    });
  }
  if (isAbortLike(err)) {
    return errResponse('ABORTED', '翻译请求已取消。', { retryable: false });
  }
  const detail = err instanceof Error ? err.message : String(err);
  return errResponse('LLM_ERROR' as WebErrorCode, detail || '翻译服务请求异常，请稍后重试。', {
    detail,
    retryable: true,
  });
}

export async function handleClientMessage(
  msg: ClientToBackgroundMessage,
  sender?: chrome.runtime.MessageSender,
): Promise<MessageResponse<unknown>> {
  try {
    switch (msg.type) {
      case 'GET_SETTINGS': {
        const settings = await getSettings();
        return okResponse(settings);
      }

      case 'UPDATE_SETTINGS': {
        const updated = await updateSettings(msg.patch);
        await broadcastSettingsToAllTabs(updated);
        return okResponse(updated);
      }

      case 'RESET_SETTINGS': {
        const fresh = await resetSettings();
        await broadcastSettingsToAllTabs(fresh);
        return okResponse(fresh);
      }

      case 'TEST_LLM': {
        const adapter = createLlmProvider(msg.profile);
        const check = await adapter.healthCheck();
        return okResponse(check);
      }

      case 'GET_TAB_TRANSLATE_STATE': {
        return handleGetTabTranslateState({
          tabId: msg.tabId ?? sender?.tab?.id,
          url: msg.url ?? sender?.tab?.url,
          title: msg.title ?? sender?.tab?.title,
        });
      }

      case 'TOGGLE_TAB_TRANSLATE': {
        return handleToggleTabTranslate({
          tabId: msg.tabId ?? sender?.tab?.id,
          forceAction: msg.forceAction,
          displayMode: msg.displayMode,
          theme: msg.theme,
        });
      }

      case 'TAB_STATE_REPORT': {
        // 仅主框架（frameId === 0 或未携带 frameId 的单测环境）负责汇总全页状态并同步内嵌评论子框架
        if (typeof sender?.frameId === 'number' && sender.frameId !== 0) {
          return okResponse({ ok: true });
        }
        const tabId = msg.state.tabId ?? sender?.tab?.id;
        const reported: WebpageTranslateState = {
          ...msg.state,
          tabId,
          url: msg.state.url ?? sender?.tab?.url,
          updatedAt: Date.now(),
        };
        if (typeof tabId === 'number') {
          const prev = tabStates.get(tabId);
          tabStates.set(tabId, reported);
          updateExtensionBadge(tabId, reported.active);
          if (reported.phase === 'ready' && prev?.phase !== 'ready') {
            await recordParagraphCacheHits(0, true);
          }
          // 若用户在页面内通过 Alt+A、侧边「译」按钮或状态胶囊切换了翻译开关/模式，同步广播给同标签页内的评论 iframe 子框架（错误态保留提示胶囊，不触发还原广播）
          const activeChanged =
            (!prev || prev.active !== reported.active) && reported.phase !== 'error';
          const modeChanged =
            reported.active &&
            Boolean(
              prev &&
                (prev.displayMode !== reported.displayMode || prev.theme !== reported.theme),
            );
          if ((activeChanged || modeChanged) && typeof chrome !== 'undefined' && chrome.tabs?.sendMessage) {
            void chrome.tabs
              .sendMessage(tabId, {
                type: 'WEBPAGE_TOGGLE_COMMAND',
                forceAction: reported.active ? 'start' : 'restore',
                displayMode: reported.displayMode,
                theme: reported.theme,
              } satisfies BackgroundToClientMessage)
              .catch(() => {
                // ignore passive frame errors
              });
          }
        }
        broadcastToExtensionViews({ type: 'TAB_STATE_UPDATED', state: reported });
        return okResponse({ ok: true });
      }

      case 'WEBPAGE_PREFLIGHT': {
        const settings = await getSettings();
        const profile = getActiveLlmProfile(settings);
        const targetLang = normalizeLanguageCode(
          msg.targetLang || settings.translation.targetLang,
        );

        const preflightInput = {
          url: msg.url,
          title: msg.title,
          htmlLang: msg.htmlLang,
          metaDescription: msg.metaDescription,
          jsonLdTypes: msg.jsonLdTypes,
          headings: msg.headings,
          sampleText: msg.sampleText,
          candidateTerms: msg.candidateTerms,
          codeDensity: msg.codeDensity,
          hasMath: msg.hasMath,
          sourceLang: msg.sourceLang || settings.translation.sourceLang,
          targetLang,
          refineEnabled: settings.refine.enabled,
          configuredExpertId: settings.refine.expertId,
          customExperts: settings.refine.customExperts,
          customGlossary: settings.translation.customGlossary,
        };

        if (!settings.refine.enabled) {
          return okResponse(buildHeuristicDigest(preflightInput));
        }

        const digestCacheKey = buildDigestCacheKey({
          url: msg.url,
          title: msg.title,
          sampleText: msg.sampleText,
          sourceLang: preflightInput.sourceLang,
          targetLang,
          expertSetting: settings.refine.expertId,
          customExperts: settings.refine.customExperts,
          customGlossary: settings.translation.customGlossary,
          providerId: profile.id,
          model: profile.model,
        });

        if (settings.cache.enabled) {
          const cachedDigest = await getCachedDigest(digestCacheKey);
          if (cachedDigest) {
            return okResponse(cachedDigest);
          }
        }

        const adapter = createLlmProvider(profile);
        try {
          const { digest, usage } = await runWebpagePreflight(adapter, preflightInput);
          if (usage) {
            await recordLlmUsage({
              providerId: profile.id,
              inputTokens: usage.inputTokens,
              outputTokens: usage.outputTokens,
              cachedTokens: usage.cachedTokens,
              latencyMs: usage.latencyMs,
            });
          }
          if (settings.cache.enabled && digest.generatedBy === 'llm') {
            await setCachedDigest(digestCacheKey, digest);
          }
          return okResponse(digest);
        } catch (err) {
          await recordLlmUsage({
            providerId: profile.id,
            inputTokens: 0,
            outputTokens: 0,
            cachedTokens: 0,
            latencyMs: 0,
            isError: true,
          });
          return toErrorResponse(err);
        }
      }

      case 'WEBPAGE_TRANSLATE_BATCH': {
        const settings = await getSettings();
        const profile = getActiveLlmProfile(settings);
        const sourceLang = msg.sourceLang || settings.translation.sourceLang;
        const targetLang = normalizeLanguageCode(
          msg.targetLang || settings.translation.targetLang,
        );
        const activeDigest = settings.refine.enabled ? msg.digest : undefined;
        const effectiveExpertId =
          activeDigest?.expertId &&
          (settings.refine.expertId === 'auto' || !settings.refine.expertId)
            ? activeDigest.expertId
            : settings.refine.expertId === 'auto'
              ? routeExpertHeuristic({
                  url: msg.url,
                  title: msg.title,
                  configuredExpertId: 'auto',
                  customExperts: settings.refine.customExperts,
                }).expertId
              : settings.refine.expertId;

        const itemCacheKeys = msg.items.map((item) =>
          buildSegmentCacheKey({
            maskedText: item.text,
            sourceLang,
            targetLang,
            aiRefine: settings.refine.enabled,
            expertId: effectiveExpertId,
            providerId: profile.id,
            model: profile.model,
            customExperts: settings.refine.customExperts,
            customGlossary: settings.translation.customGlossary,
            digest: activeDigest,
          }),
        );

        const translations: Record<string, string> = {};
        const uncachedItems: Array<{ id: string; text: string; cacheKey: string }> = [];
        let cachedParagraphHits = 0;

        if (settings.cache.enabled && msg.items.length > 0) {
          const cacheMap = await getCachedParagraphsBatch(itemCacheKeys);
          for (let i = 0; i < msg.items.length; i++) {
            const hit = cacheMap.get(itemCacheKeys[i]);
            if (hit) {
              translations[msg.items[i].id] = hit;
              cachedParagraphHits += 1;
            } else {
              uncachedItems.push({
                id: msg.items[i].id,
                text: msg.items[i].text,
                cacheKey: itemCacheKeys[i],
              });
            }
          }
        } else {
          for (let i = 0; i < msg.items.length; i++) {
            uncachedItems.push({
              id: msg.items[i].id,
              text: msg.items[i].text,
              cacheKey: itemCacheKeys[i],
            });
          }
        }

        if (cachedParagraphHits > 0) {
          await recordParagraphCacheHits(cachedParagraphHits, false);
        }

        // 100% 命中本地持久化缓存：0 次大模型 API 调用，< 10ms 直接秒回！
        if (uncachedItems.length === 0) {
          const resolved = resolveAiExpert(effectiveExpertId, settings.refine.customExperts);
          return okResponse({
            translations,
            resolvedExpertId: resolved.id,
            resolvedExpertBadge: activeDigest?.domainBadge || resolved.badge,
            cachedParagraphHits,
            inputTokens: 0,
            outputTokens: 0,
            cachedTokens: 0,
          });
        }

        const adapter = createLlmProvider(profile);
        try {
          const batchOut = await translateParagraphBatch({
            adapter,
            items: uncachedItems.map(({ id, text }) => ({ id, text })),
            sourceLang,
            targetLang,
            title: msg.title,
            url: msg.url,
            refineEnabled: settings.refine.enabled,
            expertId: effectiveExpertId,
            customExperts: settings.refine.customExperts,
            customGlossary: settings.translation.customGlossary,
            digest: activeDigest,
            precedingContext: msg.precedingContext,
            lookaheadContext: msg.lookaheadContext,
            temperature: settings.llm.temperature,
          });

          const toStore: Array<{
            key: string;
            translation: string;
            expertId: string;
            targetLang: string;
          }> = [];

          for (const item of uncachedItems) {
            const tr = batchOut.translations[item.id];
            if (tr) {
              translations[item.id] = tr;
              toStore.push({
                key: item.cacheKey,
                translation: tr,
                expertId: batchOut.resolvedExpertId,
                targetLang,
              });
            }
          }

          if (settings.cache.enabled && toStore.length > 0) {
            await setCachedParagraphsBatch(toStore, settings.cache.maxEntries);
          }

          await recordLlmUsage({
            providerId: profile.id,
            inputTokens: batchOut.inputTokens,
            outputTokens: batchOut.outputTokens,
            cachedTokens: batchOut.cachedTokens,
            latencyMs: batchOut.latencyMs,
            paragraphsCount: Object.keys(batchOut.translations).length,
          });

          return okResponse({
            translations,
            resolvedExpertId: batchOut.resolvedExpertId,
            resolvedExpertBadge: batchOut.resolvedExpertBadge,
            cachedParagraphHits,
            inputTokens: batchOut.inputTokens,
            outputTokens: batchOut.outputTokens,
            cachedTokens: batchOut.cachedTokens,
          });
        } catch (err) {
          await recordLlmUsage({
            providerId: profile.id,
            inputTokens: 0,
            outputTokens: 0,
            cachedTokens: 0,
            latencyMs: 0,
            isError: true,
          });
          return toErrorResponse(err);
        }
      }

      case 'TRANSLATE_SELECTION': {
        const settings = await getSettings();
        const profile = getActiveLlmProfile(settings);
        if (!isLlmProfileConfigured(profile)) {
          return errResponse(
            'LLM_NOT_CONFIGURED',
            `尚未填写 ${profile.name || 'DeepSeek / 大模型'} API Key，请先在扩展弹窗中配置密钥。`,
          );
        }

        const sourceLang = msg.sourceLang || settings.translation.sourceLang;
        const targetLang = normalizeLanguageCode(
          msg.targetLang || settings.translation.targetLang,
        );
        const activeDigest = settings.refine.enabled ? msg.digest : undefined;
        const effectiveExpertId =
          activeDigest?.expertId &&
          (settings.refine.expertId === 'auto' || !settings.refine.expertId)
            ? activeDigest.expertId
            : settings.refine.expertId === 'auto'
              ? routeExpertHeuristic({
                  url: msg.url,
                  title: msg.title,
                  configuredExpertId: 'auto',
                  customExperts: settings.refine.customExperts,
                }).expertId
              : settings.refine.expertId;

        const selCacheKey = buildSegmentCacheKey({
          maskedText: `sel:${msg.text.trim()}|ctx:${(msg.contextText ?? '').slice(0, 180)}`,
          sourceLang,
          targetLang,
          aiRefine: settings.refine.enabled,
          expertId: effectiveExpertId,
          providerId: profile.id,
          model: profile.model,
          customExperts: settings.refine.customExperts,
          customGlossary: settings.translation.customGlossary,
          digest: activeDigest,
        });

        if (settings.cache.enabled) {
          const hit = await getCachedParagraph(selCacheKey);
          if (hit) {
            await recordParagraphCacheHits(1, false);
            const resolved = resolveAiExpert(effectiveExpertId, settings.refine.customExperts);
            return okResponse({
              translation: hit,
              resolvedExpertId: resolved.id,
              resolvedExpertBadge: activeDigest?.domainBadge || resolved.badge,
              cached: true,
            });
          }
        }

        const adapter = createLlmProvider(profile);
        try {
          const selOut = await translateSelectionWithContext({
            adapter,
            text: msg.text,
            contextText: msg.contextText,
            url: msg.url,
            title: msg.title,
            sourceLang,
            targetLang,
            refineEnabled: settings.refine.enabled,
            expertId: effectiveExpertId,
            customExperts: settings.refine.customExperts,
            customGlossary: settings.translation.customGlossary,
            digest: activeDigest,
          });

          if (settings.cache.enabled && selOut.result.translation) {
            await setCachedParagraphsBatch(
              [
                {
                  key: selCacheKey,
                  translation: selOut.result.translation,
                  expertId: selOut.result.resolvedExpertId,
                  targetLang,
                },
              ],
              settings.cache.maxEntries,
            );
          }

          await recordLlmUsage({
            providerId: profile.id,
            inputTokens: selOut.inputTokens,
            outputTokens: selOut.outputTokens,
            cachedTokens: selOut.cachedTokens,
            latencyMs: selOut.latencyMs,
            paragraphsCount: 1,
          });

          return okResponse(selOut.result);
        } catch (err) {
          return toErrorResponse(err);
        }
      }

      case 'GET_TELEMETRY': {
        return okResponse(await getTelemetry());
      }

      case 'RESET_TELEMETRY': {
        return okResponse(await resetTelemetry());
      }

      case 'GET_CACHE_STATS': {
        const settings = await getSettings();
        return okResponse(await getCacheStats(settings.cache.maxEntries));
      }

      case 'CLEAR_CACHE': {
        sentenceWordContextLru.clear();
        const settings = await getSettings();
        return okResponse(await clearAllCache(settings.cache.maxEntries));
      }

      case 'OPEN_OPTIONS': {
        if (typeof chrome !== 'undefined' && chrome.runtime?.openOptionsPage) {
          if (msg.tab && chrome.tabs?.create && chrome.runtime.getURL) {
            const url = chrome.runtime.getURL(`options.html?tab=${encodeURIComponent(msg.tab)}`);
            await chrome.tabs.create({ url });
          } else {
            await chrome.runtime.openOptionsPage();
          }
        }
        return okResponse({ opened: true });
      }

      case 'LOOKUP_WORD': {
        const word = normalizeLookupWord(msg.word);
        if (!word) {
          return errResponse('LLM_BAD_RESPONSE', '未识别到有效单词，请点击单个词语进行查询。');
        }

        const settings = await getSettings();
        const targetLang = normalizeLanguageCode(
          msg.targetLang || settings.translation.targetLang,
        );
        const stage = msg.stage ?? 'full';
        const rawSentence = (msg.sentence || '').trim();
        const pageUrl = msg.pageUrl || sender?.tab?.url || '';
        const pageTitle = msg.pageTitle || sender?.tab?.title || '';

        const buildContextSnapshot = (
          contextualMeaning?: string,
        ): WordbookContextSnapshot | undefined => {
          if (!rawSentence) return undefined;
          return {
            sentence: rawSentence.slice(0, 320),
            ...(msg.sentenceTranslation?.trim()
              ? { sentenceTranslation: msg.sentenceTranslation.trim().slice(0, 360) }
              : {}),
            ...(contextualMeaning?.trim()
              ? { contextualMeaning: contextualMeaning.trim() }
              : {}),
            pageTitle: pageTitle.trim() || normalizeHostname(pageUrl) || '网页阅读',
            pageUrl,
            hostname: normalizeHostname(pageUrl),
            capturedAt: Date.now(),
          };
        };

        let baseEntry: DictionaryEntry | null = null;
        if (settings.cache.enabled) {
          baseEntry = (await getCachedDictionaryEntry(word, targetLang)) ?? null;
        }
        if (!baseEntry) {
          const sfKey = `${targetLang}|${settings.dictionary.apiBaseUrlOverride || ''}|${word}`;
          baseEntry = await authoritativeLookupFlight.run(sfKey, async () => {
            const fetched = await lookupAuthoritativeDictionary(word, { baseOverride: settings.dictionary.apiBaseUrlOverride });
            if (fetched && settings.cache.enabled && (fetched.meanings.length > 0 || fetched.ukPhonetic || fetched.usPhonetic)) {
              await setCachedDictionaryEntry(word, fetched, targetLang);
            }
            return fetched;
          });
        }

        const hadBaseLexicalContent = Boolean(baseEntry && baseEntry.meanings.length > 0);
        const lookupDocCtxFp = buildDocumentContextFingerprint({
          aiRefine: settings.refine.enabled,
          digest: settings.refine.enabled ? msg.digest : undefined,
          customGlossary: settings.translation.customGlossary,
        });
        const sentCacheKey = rawSentence
          ? `${targetLang}|${lookupDocCtxFp}|${word}|${normalizeWhitespace(rawSentence).slice(0, 260)}`
          : '';
        const cachedSentCtx =
          settings.cache.enabled && sentCacheKey
            ? sentenceWordContextLru.get(sentCacheKey)
            : undefined;

        if (stage === 'fast') {
          let fastEntry: DictionaryEntry = baseEntry
            ? { ...baseEntry }
            : {
                word,
                meanings: [],
                examples: [],
                providerSource: 'authoritative',
                fetchedAt: Date.now(),
              };

          if (cachedSentCtx) {
            fastEntry = mergeDictionaryEntries(baseEntry, cachedSentCtx, word);
          }

          const hasFastLexical =
            fastEntry.meanings.length > 0 || Boolean(fastEntry.contextualMeaning);
          const wbId = normalizeWordbookId(fastEntry);

          if (settings.dictionary.autoSaveToWordbook && !msg.skipAutoSave && hasFastLexical) {
            const wbEntry = await upsertWordbookEntry(
              fastEntry,
              buildContextSnapshot(fastEntry.contextualMeaning),
              { incrementCount: true },
            );
            const stats = await getWordbookStats();
            void broadcastWordbookUpdated(stats);
            const payload: DictionaryLookupResponse = {
              entry: fastEntry,
              wordbookEntry: wbEntry,
              savedInWordbook: true,
              wordbookTotal: stats.totalCount,
            };
            return okResponse(payload);
          }

          const existingWb = (await getWordbookEntry(wbId)) ?? (await getWordbookEntry(word));
          const stats = await getWordbookStats();
          const payload: DictionaryLookupResponse = {
            entry: fastEntry,
            ...(existingWb ? { wordbookEntry: existingWb } : {}),
            savedInWordbook: Boolean(existingWb),
            wordbookTotal: stats.totalCount,
          };
          return okResponse(payload);
        }

        // stage === 'ai-context' || stage === 'full'
        let finalEntry: DictionaryEntry = baseEntry
          ? { ...baseEntry }
          : {
              word,
              meanings: [],
              examples: [],
              providerSource: 'authoritative',
              fetchedAt: Date.now(),
            };

        const profile = getActiveLlmProfile(settings);
        const shouldEnrichWithAi =
          isLlmProfileConfigured(profile) &&
          (settings.dictionary.aiContextEnrich || !hadBaseLexicalContent || stage === 'ai-context');

        if (shouldEnrichWithAi) {
          if (cachedSentCtx && hadBaseLexicalContent) {
            finalEntry = mergeDictionaryEntries(
              baseEntry,
              {
                contextualMeaning: cachedSentCtx.contextualMeaning,
                contextualGloss: cachedSentCtx.contextualGloss,
                contextualPos: cachedSentCtx.contextualPos,
                // 底表已有词条时固定沿用底表 lemma，避免两阶段 ID 漂移
                lemma: baseEntry?.lemma,
              },
              word,
            );
          } else {
            const route = routeExpertHeuristic({
              url: pageUrl,
              title: pageTitle,
              configuredExpertId: msg.digest?.expertId || settings.refine.expertId,
              customExperts: settings.refine.customExperts,
            });
            const adapter = createLlmProvider(profile);
            try {
              const aiOut = await enrichWordWithLlmContext({
                adapter,
                word,
                sentence: rawSentence || undefined,
                pageTitle: pageTitle || undefined,
                targetLang,
                expertBadge: msg.digest?.domainBadge || route.badge,
                digest: msg.digest,
                hasAuthoritativeBase: hadBaseLexicalContent,
              });

              await recordLlmUsage({
                providerId: profile.id,
                inputTokens: aiOut.usage.inputTokens,
                outputTokens: aiOut.usage.outputTokens,
                cachedTokens: aiOut.usage.cachedTokens,
                latencyMs: aiOut.usage.latencyMs,
              });

              const stabilizedPatch: Partial<DictionaryEntry> = hadBaseLexicalContent
                ? { ...aiOut.patch, lemma: baseEntry?.lemma }
                : aiOut.patch;

              finalEntry = mergeDictionaryEntries(baseEntry, stabilizedPatch, word);

              if (settings.cache.enabled) {
                if (
                  sentCacheKey &&
                  (aiOut.patch.contextualMeaning || aiOut.patch.contextualGloss)
                ) {
                  touchSentenceWordContextLru(sentCacheKey, {
                    contextualMeaning: aiOut.patch.contextualMeaning || '',
                    ...(aiOut.patch.contextualGloss
                      ? { contextualGloss: aiOut.patch.contextualGloss }
                      : {}),
                    contextualPos: aiOut.patch.contextualPos,
                    lemma: stabilizedPatch.lemma,
                  });
                }
                if (!hadBaseLexicalContent && finalEntry.meanings.length > 0) {
                  await setCachedDictionaryEntry(word, finalEntry, targetLang);
                }
              }
            } catch {
              await recordLlmUsage({
                providerId: profile.id,
                inputTokens: 0,
                outputTokens: 0,
                cachedTokens: 0,
                latencyMs: 0,
                isError: true,
              });
              // LLM 超时或限流时静默保留权威词典结果，绝不破坏快速查词体验
            }
          }
        }

        const hasLexicalNow =
          finalEntry.meanings.length > 0 || Boolean(finalEntry.contextualMeaning);
        const finalWbId = normalizeWordbookId(finalEntry);
        let existingWb =
          (await getWordbookEntry(finalWbId)) ?? (await getWordbookEntry(word));

        if (settings.dictionary.autoSaveToWordbook && !msg.skipAutoSave && hasLexicalNow) {
          // 若 stage === 'ai-context' 且底表已有词义，说明 'fast' 阶段已做过 +1 计数，此处 incrementCount: false 保证单次点击绝不双计
          const shouldIncrement = stage === 'full' ? true : !hadBaseLexicalContent;
          existingWb = await upsertWordbookEntry(
            finalEntry,
            buildContextSnapshot(finalEntry.contextualMeaning),
            { incrementCount: shouldIncrement },
          );
          const stats = await getWordbookStats();
          void broadcastWordbookUpdated(stats);
          return okResponse({
            entry: finalEntry,
            wordbookEntry: existingWb,
            savedInWordbook: true,
            wordbookTotal: stats.totalCount,
          } satisfies DictionaryLookupResponse);
        }

        if (!msg.skipAutoSave && existingWb && hasLexicalNow) {
          existingWb = await upsertWordbookEntry(
            finalEntry,
            buildContextSnapshot(finalEntry.contextualMeaning),
            { incrementCount: false },
          );
          const stats = await getWordbookStats();
          void broadcastWordbookUpdated(stats);
          return okResponse({
            entry: finalEntry,
            wordbookEntry: existingWb,
            savedInWordbook: true,
            wordbookTotal: stats.totalCount,
          } satisfies DictionaryLookupResponse);
        }

        const stats = await getWordbookStats();
        return okResponse({
          entry: finalEntry,
          ...(existingWb ? { wordbookEntry: existingWb } : {}),
          savedInWordbook: Boolean(existingWb),
          wordbookTotal: stats.totalCount,
        } satisfies DictionaryLookupResponse);
      }

      case 'FETCH_WORD_AUDIO': {
        const settings = await getSettings();
        const audioRes = await fetchWordAudioDataUrl({
          word: msg.word,
          accent: msg.accent,
          audioQuery: msg.audioQuery,
          audioUrl: msg.audioUrl,
          baseOverride: settings.dictionary.apiBaseUrlOverride,
        });
        return okResponse(audioRes);
      }

      case 'WORDBOOK_LIST': {
        const entries = await listWordbookEntries();
        const stats = computeWordbookStatsFromEntries(entries);
        return okResponse({ entries, stats });
      }

      case 'WORDBOOK_STATS': {
        return okResponse(await getWordbookStats());
      }

      case 'WORDBOOK_UPSERT': {
        const entry = await upsertWordbookEntry(msg.entry, msg.context, {
          incrementCount: true,
        });
        const stats = await getWordbookStats();
        void broadcastWordbookUpdated(stats);
        return okResponse({ entry, stats });
      }

      case 'WORDBOOK_UPDATE_META': {
        const entry = await updateWordbookMeta(msg.id, msg.patch);
        const stats = await getWordbookStats();
        void broadcastWordbookUpdated(stats);
        return okResponse({ entry, stats });
      }

      case 'WORDBOOK_DELETE': {
        const deleted = await deleteWordbookEntry(msg.id);
        const stats = await getWordbookStats();
        void broadcastWordbookUpdated(stats);
        return okResponse({ deleted, stats });
      }

      case 'WORDBOOK_CLEAR': {
        const deletedCount = await clearWordbook();
        const stats = await getWordbookStats();
        void broadcastWordbookUpdated(stats);
        return okResponse({ deletedCount, stats });
      }

      case 'WORDBOOK_IMPORT': {
        const importedCount = await importWordbookEntries(msg.entries);
        const stats = await getWordbookStats();
        void broadcastWordbookUpdated(stats);
        return okResponse({ importedCount, stats });
      }
    }
  } catch (err) {
    return toErrorResponse(err);
  }
}

function registerContextMenus(): void {
  if (typeof chrome === 'undefined' || !chrome.contextMenus) return;
  try {
    chrome.contextMenus.removeAll(() => {
      chrome.contextMenus.create(
        {
          id: CONTEXT_MENU_ID,
          title: '使用 ContextFlow AI 精翻当前网页 (Alt+A)',
          contexts: ['page', 'selection'],
        },
        () => {
          void chrome.runtime?.lastError;
        },
      );
    });
  } catch {
    // ignore contextMenus setup error
  }
}

export function initBackgroundRuntime(): void {
  if (typeof chrome === 'undefined') return;

  if (chrome.runtime?.onInstalled) {
    chrome.runtime.onInstalled.addListener(() => {
      registerContextMenus();
    });
  }
  registerContextMenus();

  if (chrome.contextMenus?.onClicked) {
    chrome.contextMenus.onClicked.addListener((info, tab) => {
      if (info.menuItemId === CONTEXT_MENU_ID && typeof tab?.id === 'number') {
        void handleToggleTabTranslate({ tabId: tab.id, forceAction: 'toggle' });
      }
    });
  }

  if (chrome.commands?.onCommand) {
    chrome.commands.onCommand.addListener((command) => {
      if (command === 'toggle-translate') {
        void handleToggleTabTranslate({ forceAction: 'toggle' });
      }
    });
  }

  if (chrome.tabs?.onRemoved) {
    chrome.tabs.onRemoved.addListener((tabId) => {
      tabStates.delete(tabId);
    });
  }

  if (chrome.runtime?.onMessage) {
    chrome.runtime.onMessage.addListener((rawMessage, sender, sendResponse) => {
      if (!isClientToBackgroundMessage(rawMessage)) {
        return false;
      }
      void handleClientMessage(rawMessage, sender)
        .then((res) => {
          try {
            sendResponse(res);
          } catch {
            // Popup closed before response arrived — harmless
          }
        })
        .catch((err) => {
          try {
            sendResponse(toErrorResponse(err));
          } catch {
            // ignore
          }
        });
      return true;
    });
  }
}

export default defineBackground(() => {
  initBackgroundRuntime();
});
