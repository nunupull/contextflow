// ============================================================
// ContextFlow AI 网页精翻 — 划词精翻、音频代理与本地生词本后台消息处理器
// ============================================================

import {
  resolveAiExpert,
  routeExpertHeuristic,
  translateSelectionWithContext,
} from '../core';
import {
  getActiveLlmProfile,
  isLlmProfileConfigured,
  normalizeLanguageCode,
} from '../shared/constants';
import {
  errResponse,
  okResponse,
  type ClientToBackgroundMessage,
  type MessageResponse,
} from '../shared/messages';
import {
  buildSegmentCacheKey,
  clearWordbook,
  computeWordbookStatsFromEntries,
  deleteWordbookEntry,
  getCachedParagraph,
  getSettings,
  getWordbookStats,
  importWordbookEntries,
  listWordbookEntries,
  recordLlmUsage,
  recordParagraphCacheHits,
  setCachedParagraphsBatch,
  updateWordbookMeta,
  upsertWordbookEntry,
} from '../storage';
import { createLlmProvider, fetchWordAudioDataUrl } from './index';
import { broadcastWordbookUpdated } from './tab-bridge';

export type SelectionOrWordbookMessage = Extract<
  ClientToBackgroundMessage,
  {
    type:
      | 'TRANSLATE_SELECTION'
      | 'FETCH_WORD_AUDIO'
      | 'WORDBOOK_LIST'
      | 'WORDBOOK_STATS'
      | 'WORDBOOK_UPSERT'
      | 'WORDBOOK_UPDATE_META'
      | 'WORDBOOK_DELETE'
      | 'WORDBOOK_CLEAR'
      | 'WORDBOOK_IMPORT';
  }
>;

export async function handleSelectionOrWordbookMessage(
  msg: SelectionOrWordbookMessage,
  toErrorResponse: (err: unknown) => MessageResponse<never>,
): Promise<MessageResponse<unknown>> {
  switch (msg.type) {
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
}
