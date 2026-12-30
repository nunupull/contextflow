// ============================================================
// ContextFlow AI 网页精翻 — MV3 Background Service Worker
// 核心保证：
// 1. 零 "The message port closed before a response was received." 错误
// 2. 针对扩展安装/重载前已打开的旧标签页，自动执行 chrome.scripting.executeScript 自愈热注入
// 3. Pre-Flight 语境摘要与段落级译文全部支持 IndexedDB 持久化秒级缓存命中
// ============================================================

import {
  buildHeuristicDigest,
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
  prewarmLlmConnection,
} from '../src/providers';
import {
  clearSentenceWordContextCache,
  executeWordLookup,
} from '../src/providers/lookup-orchestrator';
import {
  broadcastSettingsToAllTabs,
  broadcastToExtensionViews,
  broadcastWordbookUpdated,
  isInjectableWebUrl,
  resolveTargetTab,
  sendCommandToTabWithSelfHealing,
  stripUrlHash,
  updateExtensionBadge,
} from '../src/providers/tab-bridge';

export { isInjectableWebUrl, sendCommandToTabWithSelfHealing, stripUrlHash };
import {
  createIdleTabTranslateState,
  getActiveLlmProfile,
  isLlmProfileConfigured,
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
  WebErrorCode,
  WebpageDisplayMode,
  WebpageThemePreset,
  WebpageTranslateState,
  WebRefineSettings,
  WordbookStats,
} from '../src/shared/types';
import {
  buildDigestCacheKey,
  buildSegmentCacheKey,
  clearAllCache,
  clearWordbook,
  computeWordbookStatsFromEntries,
  deleteWordbookEntry,
  getCacheStats,
  getCachedDigest,
  getCachedParagraph,
  getCachedParagraphsBatch,
  getSettings,
  getTelemetry,
  getWordbookStats,
  importWordbookEntries,
  listWordbookEntries,
  recordLlmUsage,
  recordParagraphCacheHits,
  resetSettings,
  resetTelemetry,
  setCachedDigest,
  setCachedParagraphsBatch,
  updateSettings,
  updateWordbookMeta,
  upsertWordbookEntry,
} from '../src/storage';

const CONTEXT_MENU_ID = 'contextflow-toggle-translate';

const tabStates = new Map<number, WebpageTranslateState>();
const preflightInFlight = new Map<string, Promise<MessageResponse<unknown>>>();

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
  fromExtensionUi?: boolean;
}): Promise<MessageResponse<WebpageTranslateState>> {
  const settings = await getSettings();
  const tab = await resolveTargetTab(params.tabId);
  const tabId = tab?.id ?? params.tabId;
  const url = tab?.url ?? params.url ?? '';
  const title = tab?.title ?? params.title ?? '';

  const maybeTriggerPrewarmPreflight = (state: WebpageTranslateState): void => {
    if (
      !params.fromExtensionUi ||
      state.active ||
      typeof tabId !== 'number' ||
      !isInjectableWebUrl(url) ||
      !settings.refine.enabled ||
      !isLlmProfileConfigured(getActiveLlmProfile(settings)) ||
      typeof chrome === 'undefined' ||
      !chrome.tabs?.sendMessage
    ) {
      return;
    }
    void chrome.tabs
      .sendMessage(
        tabId,
        { type: 'PREWARM_TAB_PREFLIGHT' } satisfies BackgroundToClientMessage,
        { frameId: 0 },
      )
      .catch(() => {});
  };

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
        maybeTriggerPrewarmPreflight(synced);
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
        void broadcastSettingsToAllTabs(updated);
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

      case 'PREWARM_LLM': {
        const target = msg.profile ?? getActiveLlmProfile(await getSettings());
        const res = await prewarmLlmConnection(target);
        return okResponse({ warmed: res.warmed });
      }

      case 'GET_TAB_TRANSLATE_STATE': {
        return handleGetTabTranslateState({
          tabId: msg.tabId ?? sender?.tab?.id,
          url: msg.url ?? sender?.tab?.url,
          title: msg.title ?? sender?.tab?.title,
          fromExtensionUi: typeof sender?.tab?.id !== 'number',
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

        const inFlight = preflightInFlight.get(digestCacheKey);
        if (inFlight) {
          return inFlight;
        }

        const flight = (async (): Promise<MessageResponse<unknown>> => {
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
          } finally {
            preflightInFlight.delete(digestCacheKey);
          }
        })();

        preflightInFlight.set(digestCacheKey, flight);
        return flight;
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
        const streamTabId = typeof sender?.tab?.id === 'number' ? sender.tab.id : undefined;
        const streamFrameId = typeof sender?.frameId === 'number' ? sender.frameId : undefined;
        const streamBatchId = typeof msg.batchId === 'string' ? msg.batchId : '';
        const onPartialTranslations =
          streamTabId !== undefined &&
          streamBatchId &&
          typeof chrome !== 'undefined' &&
          chrome.tabs?.sendMessage
            ? (partial: Record<string, string>) => {
                const payload: BackgroundToClientMessage = {
                  type: 'WEBPAGE_BATCH_STREAM_DELTA',
                  batchId: streamBatchId,
                  translations: partial,
                };
                const sendPromise =
                  streamFrameId !== undefined
                    ? chrome.tabs.sendMessage(streamTabId, payload, { frameId: streamFrameId })
                    : chrome.tabs.sendMessage(streamTabId, payload);
                if (sendPromise && typeof (sendPromise as Promise<unknown>).catch === 'function') {
                  void (sendPromise as Promise<unknown>).catch(() => {});
                }
              }
            : undefined;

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
            onPartialTranslations,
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

          if (settings.cache.enabled && !msg.skipCacheWrite && toStore.length > 0) {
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

      case 'BACKFILL_SEGMENT_CACHE': {
        const settings = await getSettings();
        if (!settings.cache.enabled || !msg.entries || msg.entries.length === 0) {
          return okResponse({ stored: 0 });
        }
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
              ? 'general'
              : settings.refine.expertId;
        const toStore = msg.entries
          .filter((e) => e.maskedText?.trim() && e.translation?.trim())
          .map((e) => ({
            key: buildSegmentCacheKey({
              maskedText: e.maskedText,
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
            translation: e.translation,
            expertId: effectiveExpertId,
            targetLang,
          }));
        if (toStore.length > 0) {
          await setCachedParagraphsBatch(toStore, settings.cache.maxEntries);
        }
        return okResponse({ stored: toStore.length });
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
        clearSentenceWordContextCache();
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
        return executeWordLookup(msg, sender?.tab, {
          onWordbookUpdated: (stats) => {
            void broadcastWordbookUpdated(stats);
          },
        });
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
