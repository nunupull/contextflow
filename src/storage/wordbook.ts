// ============================================================
// ContextFlow AI 网页精翻 — 生词本持久化存储仓库 (IndexedDB v2 + Node 内存无缝回退)
// 支持：自动查词累计、原句溯源去重（保留最新 5 条）、标星/已掌握/笔记更新、批量导入与统计
// ============================================================

import { normalizeLookupWord } from '../core/dictionary';
import { normalizeWhitespace } from '../core/text';
import { normalizeHostname } from '../shared/constants';
import type {
  DictionaryEntry,
  WordbookContextSnapshot,
  WordbookEntry,
  WordbookMasteryStatus,
  WordbookStats,
} from '../shared/types';
import { getSharedDb } from './cache';

const MAX_CONTEXT_SNAPSHOTS = 5;

const memoryWordbookFallback = new Map<string, WordbookEntry>();

export function normalizeWordbookId(
  entryOrWord: Pick<DictionaryEntry, 'word' | 'lemma'> | string,
): string {
  if (typeof entryOrWord === 'string') {
    const norm = normalizeLookupWord(entryOrWord);
    return norm || entryOrWord.trim().toLowerCase();
  }
  const base = (entryOrWord.lemma?.trim() || entryOrWord.word?.trim() || '').trim();
  const norm = normalizeLookupWord(base);
  return norm || base.toLowerCase();
}

function buildContextDedupKey(ctx: Pick<WordbookContextSnapshot, 'sentence' | 'pageUrl'>): string {
  const normSent = normalizeWhitespace(ctx.sentence || '').toLowerCase();
  const cleanUrl = (ctx.pageUrl || '').trim();
  return `${normSent}||${cleanUrl}`;
}

function sanitizeContextSnapshot(
  raw: WordbookContextSnapshot | undefined,
  fallbackContextualMeaning?: string,
  now = Date.now(),
): WordbookContextSnapshot | null {
  if (!raw || typeof raw.sentence !== 'string') return null;
  const sentence = normalizeWhitespace(raw.sentence).slice(0, 320);
  if (!sentence) return null;

  const pageUrl = typeof raw.pageUrl === 'string' ? raw.pageUrl.trim() : '';
  const hostname = normalizeHostname(raw.hostname || pageUrl);
  const pageTitle =
    (typeof raw.pageTitle === 'string' && raw.pageTitle.trim()) || hostname || '网页阅读';
  const sentenceTranslation =
    typeof raw.sentenceTranslation === 'string' && raw.sentenceTranslation.trim()
      ? normalizeWhitespace(raw.sentenceTranslation).slice(0, 360)
      : undefined;
  const contextualMeaning =
    (typeof raw.contextualMeaning === 'string' && raw.contextualMeaning.trim()) ||
    (fallbackContextualMeaning && fallbackContextualMeaning.trim()) ||
    undefined;

  return {
    sentence,
    ...(sentenceTranslation ? { sentenceTranslation } : {}),
    ...(contextualMeaning ? { contextualMeaning } : {}),
    pageTitle,
    pageUrl,
    hostname,
    capturedAt:
      typeof raw.capturedAt === 'number' && Number.isFinite(raw.capturedAt) ? raw.capturedAt : now,
  };
}

function mergeContextSnapshots(
  existingContexts: readonly WordbookContextSnapshot[],
  incoming: WordbookContextSnapshot | null,
  latestContextualMeaning?: string,
): WordbookContextSnapshot[] {
  if (!incoming) {
    if (
      latestContextualMeaning &&
      existingContexts.length > 0 &&
      !existingContexts[0].contextualMeaning
    ) {
      return [
        { ...existingContexts[0], contextualMeaning: latestContextualMeaning },
        ...existingContexts.slice(1),
      ].slice(0, MAX_CONTEXT_SNAPSHOTS);
    }
    return [...existingContexts].slice(0, MAX_CONTEXT_SNAPSHOTS);
  }

  const incomingKey = buildContextDedupKey(incoming);
  const remaining: WordbookContextSnapshot[] = [];
  let matchedPrev: WordbookContextSnapshot | undefined;

  for (const prev of existingContexts) {
    if (!matchedPrev && buildContextDedupKey(prev) === incomingKey) {
      matchedPrev = prev;
    } else {
      remaining.push(prev);
    }
  }

  const head: WordbookContextSnapshot = matchedPrev
    ? {
        ...matchedPrev,
        ...incoming,
        sentenceTranslation: incoming.sentenceTranslation || matchedPrev.sentenceTranslation,
        contextualMeaning:
          incoming.contextualMeaning || latestContextualMeaning || matchedPrev.contextualMeaning,
        capturedAt: incoming.capturedAt || Date.now(),
      }
    : incoming;

  return [head, ...remaining].slice(0, MAX_CONTEXT_SNAPSHOTS);
}

export async function getWordbookEntry(idOrWord: string): Promise<WordbookEntry | null> {
  const id = normalizeWordbookId(idOrWord);
  if (!id) return null;

  const db = await getSharedDb();
  if (!db) {
    const found = memoryWordbookFallback.get(id);
    return found ? structuredClone(found) : null;
  }

  try {
    const row = await db.get('wordbook', id);
    return row ?? null;
  } catch {
    const found = memoryWordbookFallback.get(id);
    return found ? structuredClone(found) : null;
  }
}

async function saveWordbookRecord(record: WordbookEntry): Promise<void> {
  const db = await getSharedDb();
  if (!db) {
    memoryWordbookFallback.set(record.id, structuredClone(record));
    return;
  }
  try {
    await db.put('wordbook', record);
  } catch {
    memoryWordbookFallback.set(record.id, structuredClone(record));
  }
}

export interface UpsertWordbookOptions {
  incrementCount?: boolean;
}

/**
 * 新增或融合更新生词本词条：
 * - 新词：`lookupCount = 1`、`starred = false`、`status = 'learning'`；
 * - 已有词：`incrementCount !== false` 时累加 `lookupCount += 1`，无损融合更丰富的音标/柯林斯/AI语境/例句，并对阅读原句按 `sentence + pageUrl` 去重前置（最多保留 5 条）。
 */
export async function upsertWordbookEntry(
  entry: DictionaryEntry,
  context?: WordbookContextSnapshot,
  options?: UpsertWordbookOptions,
): Promise<WordbookEntry> {
  const now = Date.now();
  const id = normalizeWordbookId(entry);
  const canonicalWord =
    (entry.lemma?.trim() || entry.word?.trim() || id).toLowerCase() || id;
  const cleanCtx = sanitizeContextSnapshot(context, entry.contextualMeaning, now);

  const existing = await getWordbookEntry(id);

  if (!existing) {
    const created: WordbookEntry = {
      id,
      word: canonicalWord,
      ...(entry.word && entry.word.toLowerCase() !== canonicalWord
        ? { rawQueriedWord: entry.word }
        : {}),
      ...(entry.ukPhonetic ? { ukPhonetic: entry.ukPhonetic } : {}),
      ...(entry.usPhonetic ? { usPhonetic: entry.usPhonetic } : {}),
      ...(entry.ukAudioQuery ? { ukAudioQuery: entry.ukAudioQuery } : {}),
      ...(entry.usAudioQuery ? { usAudioQuery: entry.usAudioQuery } : {}),
      ...(entry.ukAudioUrl ? { ukAudioUrl: entry.ukAudioUrl } : {}),
      ...(entry.usAudioUrl ? { usAudioUrl: entry.usAudioUrl } : {}),
      ...(entry.collinsStar ? { collinsStar: entry.collinsStar } : {}),
      examTags: entry.examTags ? [...entry.examTags] : [],
      ...(entry.contextualGloss ? { contextualGloss: entry.contextualGloss } : {}),
      ...(entry.contextualMeaning ? { contextualMeaning: entry.contextualMeaning } : {}),
      meanings: entry.meanings ? [...entry.meanings] : [],
      examples: entry.examples ? [...entry.examples] : [],
      ...(entry.wordForms && entry.wordForms.length > 0
        ? { wordForms: [...entry.wordForms] }
        : {}),
      ...(entry.etymology ? { etymology: entry.etymology } : {}),
      contexts: cleanCtx ? [cleanCtx] : [],
      lookupCount: 1,
      starred: false,
      status: 'learning',
      createdAt: now,
      updatedAt: now,
    };

    await saveWordbookRecord(created);
    return created;
  }

  const nextCount =
    options?.incrementCount === false ? existing.lookupCount : existing.lookupCount + 1;

  const mergedExamTags = Array.from(
    new Set([...(existing.examTags ?? []), ...(entry.examTags ?? [])]),
  );

  // 若新传入的 meanings 为中文双解，或旧 meanings 为空/纯英文，则采用更丰富的新 meanings
  const existingHasChinese = existing.meanings.some((m) => /[\u4e00-\u9fff]/.test(m.defZh));
  const incomingHasChinese = (entry.meanings ?? []).some((m) => /[\u4e00-\u9fff]/.test(m.defZh));
  const nextMeanings =
    entry.meanings &&
    entry.meanings.length > 0 &&
    (existing.meanings.length === 0 || incomingHasChinese || !existingHasChinese)
      ? [...entry.meanings]
      : existing.meanings;

  const nextExamples =
    entry.examples &&
    entry.examples.length > 0 &&
    (existing.examples.length === 0 || entry.examples.length >= existing.examples.length)
      ? [...entry.examples]
      : existing.examples;

  const updated: WordbookEntry = {
    ...existing,
    word: canonicalWord || existing.word,
    rawQueriedWord:
      entry.word && entry.word.toLowerCase() !== canonicalWord
        ? entry.word
        : existing.rawQueriedWord,
    ukPhonetic: entry.ukPhonetic || existing.ukPhonetic,
    usPhonetic: entry.usPhonetic || existing.usPhonetic,
    ukAudioQuery: entry.ukAudioQuery || existing.ukAudioQuery,
    usAudioQuery: entry.usAudioQuery || existing.usAudioQuery,
    ukAudioUrl: entry.ukAudioUrl || existing.ukAudioUrl,
    usAudioUrl: entry.usAudioUrl || existing.usAudioUrl,
    collinsStar: entry.collinsStar ?? existing.collinsStar,
    examTags: mergedExamTags,
    ...(entry.contextualGloss || existing.contextualGloss
      ? { contextualGloss: entry.contextualGloss || existing.contextualGloss }
      : {}),
    contextualMeaning: entry.contextualMeaning || existing.contextualMeaning,
    meanings: nextMeanings,
    examples: nextExamples,
    wordForms:
      entry.wordForms && entry.wordForms.length > 0 ? [...entry.wordForms] : existing.wordForms,
    etymology: entry.etymology || existing.etymology,
    contexts: mergeContextSnapshots(
      existing.contexts ?? [],
      cleanCtx,
      entry.contextualMeaning,
    ),
    lookupCount: nextCount,
    updatedAt: now,
  };

  await saveWordbookRecord(updated);
  return updated;
}

export async function listWordbookEntries(): Promise<WordbookEntry[]> {
  const db = await getSharedDb();
  let rows: WordbookEntry[];

  if (!db) {
    rows = Array.from(memoryWordbookFallback.values()).map((e) => structuredClone(e));
  } else {
    try {
      rows = await db.getAll('wordbook');
    } catch {
      rows = Array.from(memoryWordbookFallback.values()).map((e) => structuredClone(e));
    }
  }

  rows.sort((a, b) => b.updatedAt - a.updatedAt);
  return rows;
}

export function computeWordbookStatsFromEntries(
  entries: readonly WordbookEntry[],
  now = Date.now(),
): WordbookStats {
  const todayDate = new Date(now);
  const startOfToday = new Date(
    todayDate.getFullYear(),
    todayDate.getMonth(),
    todayDate.getDate(),
  ).getTime();

  let todayCount = 0;
  let frequentCount = 0;
  let starredCount = 0;
  let masteredCount = 0;
  let learningCount = 0;

  for (const item of entries) {
    if (item.createdAt >= startOfToday) todayCount += 1;
    if (item.lookupCount >= 2) frequentCount += 1;
    if (item.starred) starredCount += 1;
    if (item.status === 'mastered') {
      masteredCount += 1;
    } else {
      learningCount += 1;
    }
  }

  return {
    totalCount: entries.length,
    todayCount,
    frequentCount,
    starredCount,
    learningCount,
    masteredCount,
  };
}

export async function getWordbookStats(): Promise<WordbookStats> {
  const entries = await listWordbookEntries();
  return computeWordbookStatsFromEntries(entries);
}

export async function updateWordbookMeta(
  id: string,
  patch: {
    starred?: boolean;
    status?: WordbookMasteryStatus;
    note?: string;
    markReviewed?: boolean;
  },
): Promise<WordbookEntry | null> {
  const normId = normalizeWordbookId(id) || id.trim().toLowerCase();
  const existing = (await getWordbookEntry(normId)) ?? (await getWordbookEntry(id.trim()));
  if (!existing) return null;

  const now = Date.now();
  const nextNote =
    patch.note !== undefined ? patch.note.trim() || undefined : existing.note;

  const updated: WordbookEntry = {
    ...existing,
    starred: typeof patch.starred === 'boolean' ? patch.starred : existing.starred,
    status:
      patch.status === 'learning' || patch.status === 'mastered'
        ? patch.status
        : existing.status,
    note: nextNote,
    ...(patch.markReviewed
      ? { lastReviewedAt: now }
      : existing.lastReviewedAt
        ? { lastReviewedAt: existing.lastReviewedAt }
        : {}),
    updatedAt: now,
  };

  if (updated.note === undefined) {
    delete updated.note;
  }

  await saveWordbookRecord(updated);
  return updated;
}

export async function deleteWordbookEntry(id: string): Promise<boolean> {
  const normId = normalizeWordbookId(id) || id.trim().toLowerCase();
  const db = await getSharedDb();

  if (!db) {
    const hadNorm = memoryWordbookFallback.delete(normId);
    const hadRaw = normId !== id.trim() ? memoryWordbookFallback.delete(id.trim()) : false;
    return hadNorm || hadRaw;
  }

  try {
    const existing = (await db.get('wordbook', normId)) ?? (await db.get('wordbook', id.trim()));
    if (!existing) return false;
    await db.delete('wordbook', existing.id);
    return true;
  } catch {
    return memoryWordbookFallback.delete(normId);
  }
}

export async function clearWordbook(): Promise<number> {
  const db = await getSharedDb();
  if (!db) {
    const count = memoryWordbookFallback.size;
    memoryWordbookFallback.clear();
    return count;
  }

  try {
    const count = await db.count('wordbook');
    await db.clear('wordbook');
    memoryWordbookFallback.clear();
    return count;
  } catch {
    const count = memoryWordbookFallback.size;
    memoryWordbookFallback.clear();
    return count;
  }
}

export async function importWordbookEntries(rawInput: unknown): Promise<number> {
  const rawList: unknown[] = Array.isArray(rawInput)
    ? rawInput
    : rawInput &&
        typeof rawInput === 'object' &&
        Array.isArray((rawInput as { entries?: unknown[] }).entries)
      ? ((rawInput as { entries: unknown[] }).entries ?? [])
      : [];

  if (rawList.length === 0) return 0;

  let importedCount = 0;
  const now = Date.now();

  for (const rawItem of rawList) {
    if (!rawItem || typeof rawItem !== 'object') continue;
    const item = rawItem as Partial<WordbookEntry>;
    const rawWord =
      (typeof item.word === 'string' && item.word.trim()) ||
      (typeof item.id === 'string' && item.id.trim()) ||
      '';
    if (!rawWord) continue;

    const id = normalizeWordbookId(rawWord);
    if (!id) continue;

    const existing = await getWordbookEntry(id);
    const incomingContexts: WordbookContextSnapshot[] = [];
    if (Array.isArray(item.contexts)) {
      for (const c of item.contexts) {
        const clean = sanitizeContextSnapshot(c, item.contextualMeaning, now);
        if (clean) incomingContexts.push(clean);
      }
    }

    let mergedContexts = existing ? [...existing.contexts] : [];
    // 按从旧到新依次前置，使最新原句留在第一位
    for (let i = incomingContexts.length - 1; i >= 0; i--) {
      mergedContexts = mergeContextSnapshots(
        mergedContexts,
        incomingContexts[i],
        item.contextualMeaning,
      );
    }

    const record: WordbookEntry = {
      id,
      word: rawWord.toLowerCase(),
      ...(item.rawQueriedWord || existing?.rawQueriedWord
        ? { rawQueriedWord: item.rawQueriedWord || existing?.rawQueriedWord }
        : {}),
      ...(item.ukPhonetic || existing?.ukPhonetic
        ? { ukPhonetic: item.ukPhonetic || existing?.ukPhonetic }
        : {}),
      ...(item.usPhonetic || existing?.usPhonetic
        ? { usPhonetic: item.usPhonetic || existing?.usPhonetic }
        : {}),
      ...(item.ukAudioQuery || existing?.ukAudioQuery
        ? { ukAudioQuery: item.ukAudioQuery || existing?.ukAudioQuery }
        : {}),
      ...(item.usAudioQuery || existing?.usAudioQuery
        ? { usAudioQuery: item.usAudioQuery || existing?.usAudioQuery }
        : {}),
      ...(item.ukAudioUrl || existing?.ukAudioUrl
        ? { ukAudioUrl: item.ukAudioUrl || existing?.ukAudioUrl }
        : {}),
      ...(item.usAudioUrl || existing?.usAudioUrl
        ? { usAudioUrl: item.usAudioUrl || existing?.usAudioUrl }
        : {}),
      ...(item.collinsStar ?? existing?.collinsStar
        ? { collinsStar: item.collinsStar ?? existing?.collinsStar }
        : {}),
      examTags: Array.from(
        new Set([
          ...(existing?.examTags ?? []),
          ...(Array.isArray(item.examTags)
            ? item.examTags.filter((t): t is string => typeof t === 'string')
            : []),
        ]),
      ),
      ...(item.contextualGloss || existing?.contextualGloss
        ? { contextualGloss: item.contextualGloss || existing?.contextualGloss }
        : {}),
      ...(item.contextualMeaning || existing?.contextualMeaning
        ? { contextualMeaning: item.contextualMeaning || existing?.contextualMeaning }
        : {}),
      meanings:
        Array.isArray(item.meanings) && item.meanings.length > 0
          ? item.meanings
          : existing?.meanings ?? [],
      examples:
        Array.isArray(item.examples) && item.examples.length > 0
          ? item.examples
          : existing?.examples ?? [],
      ...(Array.isArray(item.wordForms) && item.wordForms.length > 0
        ? { wordForms: item.wordForms }
        : existing?.wordForms
          ? { wordForms: existing.wordForms }
          : {}),
      ...(item.etymology || existing?.etymology
        ? { etymology: item.etymology || existing?.etymology }
        : {}),
      contexts: mergedContexts.slice(0, MAX_CONTEXT_SNAPSHOTS),
      lookupCount: Math.max(
        1,
        typeof item.lookupCount === 'number' && Number.isFinite(item.lookupCount)
          ? Math.round(item.lookupCount)
          : 1,
        existing?.lookupCount ?? 0,
      ),
      starred: Boolean(item.starred) || Boolean(existing?.starred),
      status:
        item.status === 'mastered' || existing?.status === 'mastered' ? 'mastered' : 'learning',
      ...(typeof item.note === 'string' && item.note.trim()
        ? { note: item.note.trim() }
        : existing?.note
          ? { note: existing.note }
          : {}),
      createdAt:
        existing?.createdAt ??
        (typeof item.createdAt === 'number' && Number.isFinite(item.createdAt)
          ? item.createdAt
          : now),
      updatedAt:
        typeof item.updatedAt === 'number' && Number.isFinite(item.updatedAt)
          ? Math.max(item.updatedAt, existing?.updatedAt ?? 0)
          : now,
      ...(typeof item.lastReviewedAt === 'number'
        ? { lastReviewedAt: item.lastReviewedAt }
        : existing?.lastReviewedAt
          ? { lastReviewedAt: existing.lastReviewedAt }
          : {}),
    };

    await saveWordbookRecord(record);
    importedCount += 1;
  }

  return importedCount;
}

/** 仅供单元测试清理内存回退存储 */
export function resetWordbookMemoryForTest(): void {
  memoryWordbookFallback.clear();
}
