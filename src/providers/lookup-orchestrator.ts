// ============================================================
// ContextFlow AI 网页精翻 — 点词权威词典与语境查词编排模块
// 从 Background Service Worker 独立拆出，封装两阶段渐进查词、LRU 语境缓存与 Singleflight 合并
// ============================================================

import {
  createSingleflightMap,
  enrichWordWithLlmContext,
  mergeDictionaryEntries,
  normalizeLookupWord,
  normalizeWhitespace,
  routeExpertHeuristic,
} from '../core';
import {
  getActiveLlmProfile,
  isLlmProfileConfigured,
  normalizeHostname,
  normalizeLanguageCode,
} from '../shared/constants';
import {
  errResponse,
  okResponse,
  type ClientToBackgroundMessage,
  type MessageResponse,
} from '../shared/messages';
import type {
  DictionaryEntry,
  DictionaryLookupResponse,
  WordbookContextSnapshot,
  WordbookStats,
} from '../shared/types';
import {
  buildDocumentContextFingerprint,
  getCachedDictionaryEntry,
  getSettings,
  getWordbookEntry,
  getWordbookStats,
  normalizeWordbookId,
  recordLlmUsage,
  setCachedDictionaryEntry,
  upsertWordbookEntry,
} from '../storage';
import { lookupAuthoritativeDictionary } from './dictionary';
import { createLlmProvider } from './index';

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

export function clearSentenceWordContextCache(): void {
  sentenceWordContextLru.clear();
}

export async function executeWordLookup(
  msg: Extract<ClientToBackgroundMessage, { type: 'LOOKUP_WORD' }>,
  senderTab: chrome.tabs.Tab | undefined,
  deps: { onWordbookUpdated: (stats: WordbookStats) => void },
): Promise<MessageResponse<DictionaryLookupResponse>> {
  const word = normalizeLookupWord(msg.word);
  if (!word) {
    return errResponse('LLM_BAD_RESPONSE', '未识别到有效单词，请点击单个词语进行查询。');
  }

  const settings = await getSettings();
  const targetLang = normalizeLanguageCode(msg.targetLang || settings.translation.targetLang);
  const stage = msg.stage ?? 'full';
  const rawSentence = (msg.sentence || '').trim();
  const pageUrl = msg.pageUrl || senderTab?.url || '';
  const pageTitle = msg.pageTitle || senderTab?.title || '';

  const buildContextSnapshot = (
    contextualMeaning?: string,
  ): WordbookContextSnapshot | undefined => {
    if (!rawSentence) return undefined;
    return {
      sentence: rawSentence.slice(0, 320),
      ...(msg.sentenceTranslation?.trim()
        ? { sentenceTranslation: msg.sentenceTranslation.trim().slice(0, 360) }
        : {}),
      ...(contextualMeaning?.trim() ? { contextualMeaning: contextualMeaning.trim() } : {}),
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
      const fetched = await lookupAuthoritativeDictionary(word, {
        baseOverride: settings.dictionary.apiBaseUrlOverride,
      });
      if (
        fetched &&
        settings.cache.enabled &&
        (fetched.meanings.length > 0 || fetched.ukPhonetic || fetched.usPhonetic)
      ) {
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
    settings.cache.enabled && sentCacheKey ? sentenceWordContextLru.get(sentCacheKey) : undefined;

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

    const hasFastLexical = fastEntry.meanings.length > 0 || Boolean(fastEntry.contextualMeaning);
    const wbId = normalizeWordbookId(fastEntry);

    if (settings.dictionary.autoSaveToWordbook && !msg.skipAutoSave && hasFastLexical) {
      const wbEntry = await upsertWordbookEntry(
        fastEntry,
        buildContextSnapshot(fastEntry.contextualMeaning),
        { incrementCount: true },
      );
      const stats = await getWordbookStats();
      deps.onWordbookUpdated(stats);
      return okResponse({
        entry: fastEntry,
        wordbookEntry: wbEntry,
        savedInWordbook: true,
        wordbookTotal: stats.totalCount,
      });
    }

    const existingWb = (await getWordbookEntry(wbId)) ?? (await getWordbookEntry(word));
    const stats = await getWordbookStats();
    return okResponse({
      entry: fastEntry,
      ...(existingWb ? { wordbookEntry: existingWb } : {}),
      savedInWordbook: Boolean(existingWb),
      wordbookTotal: stats.totalCount,
    });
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
          if (sentCacheKey && (aiOut.patch.contextualMeaning || aiOut.patch.contextualGloss)) {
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
  let existingWb = (await getWordbookEntry(finalWbId)) ?? (await getWordbookEntry(word));

  if (settings.dictionary.autoSaveToWordbook && !msg.skipAutoSave && hasLexicalNow) {
    // 若 stage === 'ai-context' 且底表已有词义，说明 'fast' 阶段已做过 +1 计数，此处 incrementCount: false 保证单次点击绝不双计
    const shouldIncrement = stage === 'full' ? true : !hadBaseLexicalContent;
    existingWb = await upsertWordbookEntry(
      finalEntry,
      buildContextSnapshot(finalEntry.contextualMeaning),
      { incrementCount: shouldIncrement },
    );
    const stats = await getWordbookStats();
    deps.onWordbookUpdated(stats);
    return okResponse({
      entry: finalEntry,
      wordbookEntry: existingWb,
      savedInWordbook: true,
      wordbookTotal: stats.totalCount,
    });
  }

  if (!msg.skipAutoSave && existingWb && hasLexicalNow) {
    existingWb = await upsertWordbookEntry(
      finalEntry,
      buildContextSnapshot(finalEntry.contextualMeaning),
      { incrementCount: false },
    );
    const stats = await getWordbookStats();
    deps.onWordbookUpdated(stats);
    return okResponse({
      entry: finalEntry,
      wordbookEntry: existingWb,
      savedInWordbook: true,
      wordbookTotal: stats.totalCount,
    });
  }

  const stats = await getWordbookStats();
  return okResponse({
    entry: finalEntry,
    ...(existingWb ? { wordbookEntry: existingWb } : {}),
    savedInWordbook: Boolean(existingWb),
    wordbookTotal: stats.totalCount,
  });
}
