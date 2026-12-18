// ============================================================
// ContextFlow AI 网页精翻 — 双层段落、语境摘要与权威词典持久化缓存 (Memory LRU + IndexedDB v2)
// 数据库名：contextflow_web_cache_db（共享单例连接供 cache.ts 与 wordbook.ts 无锁协同）
// 铁律：clearAllCache() 仅清理缓存表，绝不触碰用户的 wordbook 生词本数据！
// ============================================================

import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import { resolveAiExpert } from '../core/experts';
import { hashFnv1aSync } from '../core/hash';
import { normalizeWhitespace } from '../core/text';
import { IDB_NAME, IDB_VERSION, PROMPT_VERSION, normalizeLanguageCode } from '../shared/constants';
import type {
  CacheStats,
  CustomAiExpert,
  DictionaryEntry,
  GlossaryEntry,
  SemanticDigest,
  WordbookEntry,
} from '../shared/types';

interface StoredParagraphEntry {
  key: string;
  translation: string;
  expertId: string;
  targetLang: string;
  bytes: number;
  createdAt: number;
  updatedAt: number;
}

interface StoredDigestEntry {
  key: string;
  digest: SemanticDigest;
  bytes: number;
  updatedAt: number;
}

export interface StoredDictionaryCacheEntry {
  key: string;
  entry: DictionaryEntry;
  bytes: number;
  updatedAt: number;
}

export interface WebRefineCacheDb extends DBSchema {
  paragraphs: {
    key: string;
    value: StoredParagraphEntry;
    indexes: {
      'by-updated': number;
    };
  };
  digests: {
    key: string;
    value: StoredDigestEntry;
    indexes: {
      'by-updated': number;
    };
  };
  dictionary_cache: {
    key: string;
    value: StoredDictionaryCacheEntry;
    indexes: {
      'by-updated': number;
    };
  };
  wordbook: {
    key: string;
    value: WordbookEntry;
    indexes: {
      'by-updated': number;
      'by-count': number;
    };
  };
}

const MEMORY_PARAGRAPH_MAX = 2500;
const MEMORY_DIGEST_MAX = 150;
const MEMORY_DICTIONARY_MAX = 600;
const IDB_DICTIONARY_MAX = 2500;

const memoryParagraphLru = new Map<string, StoredParagraphEntry>();
const memoryDigestLru = new Map<string, StoredDigestEntry>();
const memoryDictionaryLru = new Map<string, StoredDictionaryCacheEntry>();
let sessionHitCount = 0;

let dbPromise: Promise<IDBPDatabase<WebRefineCacheDb> | null> | null = null;

export function hasIndexedDbSupport(): boolean {
  return typeof indexedDB !== 'undefined' && indexedDB !== null;
}

/**
 * 获取全局共享的 IndexedDB v2 连接单例（包含 paragraphs / digests / dictionary_cache / wordbook 四张表）。
 */
export async function getSharedDb(): Promise<IDBPDatabase<WebRefineCacheDb> | null> {
  if (!hasIndexedDbSupport()) return null;
  if (!dbPromise) {
    dbPromise = openDB<WebRefineCacheDb>(IDB_NAME, IDB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains('paragraphs')) {
          const store = db.createObjectStore('paragraphs', { keyPath: 'key' });
          store.createIndex('by-updated', 'updatedAt');
        }
        if (!db.objectStoreNames.contains('digests')) {
          const store = db.createObjectStore('digests', { keyPath: 'key' });
          store.createIndex('by-updated', 'updatedAt');
        }
        if (!db.objectStoreNames.contains('dictionary_cache')) {
          const dictStore = db.createObjectStore('dictionary_cache', { keyPath: 'key' });
          dictStore.createIndex('by-updated', 'updatedAt');
        }
        if (!db.objectStoreNames.contains('wordbook')) {
          const wbStore = db.createObjectStore('wordbook', { keyPath: 'id' });
          wbStore.createIndex('by-updated', 'updatedAt');
          wbStore.createIndex('by-count', 'lookupCount');
        }
      },
    }).catch(() => null);
  }
  return dbPromise;
}

function touchMemoryLru<V>(map: Map<string, V>, key: string, value: V, max: number): void {
  if (map.has(key)) {
    map.delete(key);
  }
  map.set(key, value);
  while (map.size > max) {
    const oldestKey = map.keys().next().value;
    if (oldestKey === undefined) break;
    map.delete(oldestKey);
  }
}

export type DocTermsInput =
  | readonly GlossaryEntry[]
  | Readonly<Record<string, string>>
  | string;

export interface SegmentCacheKeyParams {
  maskedText: string;
  sourceLang?: string;
  targetLang: string;
  /** 是否开启全文语境 AI 精翻；未显式传入时，若存在文档语境（digest / docSummary / docTerms）则视为 true，否则为 false */
  aiRefine?: boolean;
  expertId: string;
  providerId: string;
  model: string;
  /** 显式有效系统提示词或附加自定义提示词（可选；默认还会自动解析 expertId + customExperts 的完整 systemPrompt） */
  effectivePrompt?: string;
  customPrompt?: string;
  customExperts?: readonly CustomAiExpert[];
  customGlossary?: readonly GlossaryEntry[];
  digest?: Pick<
    SemanticDigest,
    'globalSummary' | 'styleRegister' | 'detectedSourceLang' | 'glossary'
  >;
  docSummary?: string;
  docTerms?: DocTermsInput;
}

function stripSurroundingQuotes(raw: string): string {
  const trimmed = raw.trim();
  if (
    trimmed.length >= 2 &&
    ((trimmed.startsWith('"') && trimmed.endsWith('"')) ||
      (trimmed.startsWith("'") && trimmed.endsWith("'")))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

export function normalizeDocTerms(input?: DocTermsInput): GlossaryEntry[] {
  if (!input) return [];

  if (typeof input === 'string') {
    const out: GlossaryEntry[] = [];
    const chunks = input.split(/\r?\n|[;|]/);
    for (const rawChunk of chunks) {
      const cleaned = rawChunk.trim().replace(/^[-*•]\s*/, '').trim();
      if (!cleaned) continue;
      const match = /^(.+?)\s*(?:->|=>|:|：|=)\s*(.+)$/.exec(cleaned);
      if (match) {
        const src = stripSurroundingQuotes(match[1]);
        const trgRaw = match[2].replace(/\s*\(保持原词不译\)\s*$/, '').trim();
        const trg = stripSurroundingQuotes(trgRaw);
        if (!src) continue;
        const keep = !trg || src === trg;
        out.push({
          source: src,
          target: keep ? src : trg,
          keepOriginal: keep,
        });
      } else {
        const src = stripSurroundingQuotes(cleaned);
        if (src) {
          out.push({ source: src, target: src, keepOriginal: true });
        }
      }
    }
    return out;
  }

  if (Array.isArray(input)) {
    const out: GlossaryEntry[] = [];
    for (const entry of input as readonly GlossaryEntry[]) {
      if (!entry || typeof entry !== 'object') continue;
      const src = typeof entry.source === 'string' ? entry.source.trim() : '';
      if (!src) continue;
      const trg = typeof entry.target === 'string' ? entry.target.trim() : '';
      const keep = Boolean(entry.keepOriginal) || (trg.length > 0 && src === trg);
      out.push({
        source: src,
        target: keep ? src : trg || src,
        keepOriginal: keep,
      });
    }
    return out;
  }

  const out: GlossaryEntry[] = [];
  for (const [k, v] of Object.entries(input as Readonly<Record<string, string>>)) {
    const src = k.trim();
    if (!src) continue;
    const trg = typeof v === 'string' ? v.trim() : '';
    const keep = !trg || src === trg;
    out.push({
      source: src,
      target: keep ? src : trg,
      keepOriginal: keep,
    });
  }
  return out;
}

function canonicalizeGlossaryPairs(...inputs: Array<DocTermsInput | undefined>): string {
  const seen = new Set<string>();
  const pairs: Array<{ sourceLower: string; target: string }> = [];

  for (const input of inputs) {
    const list = normalizeDocTerms(input);
    for (const entry of list) {
      const src = entry.source.trim();
      if (!src) continue;
      const sourceLower = src.toLowerCase();
      if (seen.has(sourceLower)) continue;
      seen.add(sourceLower);
      const target = entry.keepOriginal ? src : entry.target.trim() || src;
      pairs.push({ sourceLower, target: normalizeWhitespace(target) });
    }
  }

  if (pairs.length === 0) return '';

  pairs.sort((a, b) => (a.sourceLower < b.sourceLower ? -1 : a.sourceLower > b.sourceLower ? 1 : 0));
  return pairs.map((p) => `${p.sourceLower}=>${p.target}`).join('|');
}

export function buildGlossaryFingerprint(glossary?: DocTermsInput): string {
  const serialized = canonicalizeGlossaryPairs(glossary);
  return serialized ? hashFnv1aSync(serialized) : 'g0';
}

export function buildEffectivePromptFingerprint(params: {
  expertId: string;
  customExperts?: readonly CustomAiExpert[];
  effectivePrompt?: string;
  customPrompt?: string;
}): string {
  const resolved = resolveAiExpert(params.expertId, params.customExperts ?? []);
  const basePrompt = normalizeWhitespace(resolved.systemPrompt);
  const explicitEffective = params.effectivePrompt
    ? normalizeWhitespace(params.effectivePrompt)
    : '';
  const explicitCustom = params.customPrompt ? normalizeWhitespace(params.customPrompt) : '';
  return hashFnv1aSync(
    `exp:${resolved.id}|badge:${resolved.badge}|sys:${basePrompt}|eff:${explicitEffective}|cus:${explicitCustom}`,
  );
}

export function buildDocumentContextFingerprint(params: {
  aiRefine?: boolean;
  digest?: Pick<SemanticDigest, 'globalSummary' | 'styleRegister' | 'glossary'>;
  docSummary?: string;
  docTerms?: DocTermsInput;
  customGlossary?: readonly GlossaryEntry[];
}): string {
  const hasExplicitDocContext = Boolean(
    params.digest ||
      (params.docSummary !== undefined && params.docSummary.trim().length > 0) ||
      params.docTerms !== undefined,
  );
  const effectiveAiRefine = params.aiRefine ?? hasExplicitDocContext;
  if (!effectiveAiRefine) return 'ctx0';

  const summaryNorm = normalizeWhitespace(
    params.docSummary !== undefined ? params.docSummary : (params.digest?.globalSummary ?? ''),
  );
  const styleNorm =
    params.docSummary !== undefined
      ? ''
      : normalizeWhitespace(params.digest?.styleRegister ?? '');

  const docEntries =
    params.docTerms !== undefined
      ? normalizeDocTerms(params.docTerms)
      : normalizeDocTerms(params.digest?.glossary);

  const mergedPairs = canonicalizeGlossaryPairs(params.customGlossary, docEntries);
  const customOnlyPairs = canonicalizeGlossaryPairs(params.customGlossary);

  if (!summaryNorm && !styleNorm && mergedPairs === customOnlyPairs) {
    return 'ctx0';
  }

  return hashFnv1aSync(`sum:${summaryNorm}|sty:${styleNorm}|terms:${mergedPairs || 'g0'}`);
}

export function buildSegmentCacheKey(params: SegmentCacheKeyParams): string {
  const hasExplicitDocContext = Boolean(
    params.digest ||
      (params.docSummary !== undefined && params.docSummary.trim().length > 0) ||
      params.docTerms !== undefined,
  );
  const effectiveAiRefine = params.aiRefine ?? hasExplicitDocContext;

  const explicitSource = normalizeLanguageCode(params.sourceLang || 'auto');
  const source =
    explicitSource !== 'auto'
      ? explicitSource
      : effectiveAiRefine && params.digest?.detectedSourceLang
        ? normalizeLanguageCode(params.digest.detectedSourceLang)
        : 'auto';
  const target = normalizeLanguageCode(params.targetLang);
  const refineFlag = effectiveAiRefine ? 'r1' : 'r0';
  const normalizedText = normalizeWhitespace(params.maskedText);

  const promptFp = buildEffectivePromptFingerprint({
    expertId: params.expertId,
    customExperts: params.customExperts,
    effectivePrompt: params.effectivePrompt,
    customPrompt: params.customPrompt,
  });
  const glossaryFp = buildGlossaryFingerprint(params.customGlossary);
  const docCtxFp = buildDocumentContextFingerprint({
    aiRefine: effectiveAiRefine,
    digest: params.digest,
    docSummary: params.docSummary,
    docTerms: params.docTerms,
    customGlossary: params.customGlossary,
  });

  const raw = `p${PROMPT_VERSION}|${source}->${target}|${refineFlag}|${params.expertId}|${promptFp}|${params.providerId}:${params.model}|${glossaryFp}|${docCtxFp}|${normalizedText}`;
  return `p${PROMPT_VERSION}:${hashFnv1aSync(raw)}`;
}

export const buildParagraphCacheKey = buildSegmentCacheKey;

export function buildDigestCacheKey(params: {
  url: string;
  title: string;
  sampleText: string;
  sourceLang?: string;
  targetLang: string;
  expertSetting: string;
  customExperts?: readonly CustomAiExpert[];
  customGlossary?: readonly GlossaryEntry[];
  providerId: string;
  model: string;
}): string {
  let cleanUrl = params.url.trim();
  try {
    const u = new URL(cleanUrl);
    cleanUrl = `${u.origin}${u.pathname}`;
  } catch {
    // keep raw url
  }
  const sampleFp = hashFnv1aSync(normalizeWhitespace(params.sampleText).slice(0, 1600));
  const source = normalizeLanguageCode(params.sourceLang || 'auto');
  const target = normalizeLanguageCode(params.targetLang);
  const promptFp =
    params.expertSetting && params.expertSetting !== 'auto'
      ? buildEffectivePromptFingerprint({
          expertId: params.expertSetting,
          customExperts: params.customExperts,
        })
      : params.customExperts && params.customExperts.length > 0
        ? hashFnv1aSync(
            params.customExperts
              .map((c) => `${c.id}:${c.badge}:${normalizeWhitespace(c.systemPrompt)}:${(c.urlPatterns ?? []).join(',')}`)
              .join('|'),
          )
        : 'auto0';
  const glossaryFp = buildGlossaryFingerprint(params.customGlossary);
  const raw = `d${PROMPT_VERSION}|${cleanUrl}|${params.title.trim()}|${source}->${target}|${params.expertSetting}|${promptFp}|${glossaryFp}|${params.providerId}:${params.model}|${sampleFp}`;
  return `d${PROMPT_VERSION}:${hashFnv1aSync(raw)}`;
}

export function buildDictionaryCacheKey(word: string, targetLang = 'zh-CN'): string {
  const normTarget = normalizeLanguageCode(targetLang);
  return `dict|${normTarget}|${word.trim().toLowerCase()}`;
}

export async function getCachedDictionaryEntry(
  word: string,
  targetLang = 'zh-CN',
): Promise<DictionaryEntry | undefined> {
  const key = buildDictionaryCacheKey(word, targetLang);
  const mem = memoryDictionaryLru.get(key);
  if (mem) {
    touchMemoryLru(memoryDictionaryLru, key, mem, MEMORY_DICTIONARY_MAX);
    return { ...mem.entry };
  }

  const db = await getSharedDb();
  if (!db) return undefined;

  try {
    const row = await db.get('dictionary_cache', key);
    if (!row) return undefined;
    touchMemoryLru(memoryDictionaryLru, key, row, MEMORY_DICTIONARY_MAX);
    return { ...row.entry };
  } catch {
    return undefined;
  }
}

export async function setCachedDictionaryEntry(
  word: string,
  entry: DictionaryEntry,
  targetLang = 'zh-CN',
): Promise<void> {
  const key = buildDictionaryCacheKey(word, targetLang);
  const now = Date.now();
  // 词典通用缓存剥离单句特化的 contextualMeaning，保证跨页面查同一词时不串句
  const lexicalEntry: DictionaryEntry = {
    ...entry,
    contextualMeaning: undefined,
    contextualPos: undefined,
  };
  const serialized = JSON.stringify(lexicalEntry);
  const row: StoredDictionaryCacheEntry = {
    key,
    entry: lexicalEntry,
    bytes: serialized.length * 2 + 48,
    updatedAt: now,
  };
  touchMemoryLru(memoryDictionaryLru, key, row, MEMORY_DICTIONARY_MAX);

  const db = await getSharedDb();
  if (!db) return;

  try {
    await db.put('dictionary_cache', row);
    const total = await db.count('dictionary_cache');
    if (total > IDB_DICTIONARY_MAX) {
      const excess = total - IDB_DICTIONARY_MAX;
      const tx = db.transaction('dictionary_cache', 'readwrite');
      let cursor = await tx.store.index('by-updated').openCursor();
      let deleted = 0;
      while (cursor && deleted < excess) {
        await cursor.delete();
        deleted += 1;
        cursor = await cursor.continue();
      }
      await tx.done;
    }
  } catch {
    // ignore IDB write errors
  }
}

export async function getCachedParagraph(key: string): Promise<string | undefined> {
  const mem = memoryParagraphLru.get(key);
  if (mem) {
    sessionHitCount += 1;
    touchMemoryLru(memoryParagraphLru, key, mem, MEMORY_PARAGRAPH_MAX);
    return mem.translation;
  }

  const db = await getSharedDb();
  if (!db) return undefined;

  try {
    const row = await db.get('paragraphs', key);
    if (!row) return undefined;
    sessionHitCount += 1;
    touchMemoryLru(memoryParagraphLru, key, row, MEMORY_PARAGRAPH_MAX);
    return row.translation;
  } catch {
    return undefined;
  }
}

export async function getCachedParagraphsBatch(
  keys: readonly string[],
): Promise<Map<string, string>> {
  const hits = new Map<string, string>();
  const missing: string[] = [];

  for (const key of keys) {
    const mem = memoryParagraphLru.get(key);
    if (mem) {
      hits.set(key, mem.translation);
      touchMemoryLru(memoryParagraphLru, key, mem, MEMORY_PARAGRAPH_MAX);
    } else {
      missing.push(key);
    }
  }

  if (missing.length > 0) {
    const db = await getSharedDb();
    if (db) {
      try {
        const tx = db.transaction('paragraphs', 'readonly');
        const rows = await Promise.all(missing.map((k) => tx.store.get(k)));
        for (let i = 0; i < missing.length; i++) {
          const row = rows[i];
          if (row) {
            hits.set(missing[i], row.translation);
            touchMemoryLru(memoryParagraphLru, missing[i], row, MEMORY_PARAGRAPH_MAX);
          }
        }
      } catch {
        // ignore IndexedDB transient read errors
      }
    }
  }

  sessionHitCount += hits.size;
  return hits;
}

export async function setCachedParagraphsBatch(
  entries: ReadonlyArray<{
    key: string;
    translation: string;
    expertId: string;
    targetLang: string;
  }>,
  maxEntries = 5000,
): Promise<void> {
  if (entries.length === 0) return;
  const now = Date.now();
  const rows: StoredParagraphEntry[] = entries.map((e) => ({
    key: e.key,
    translation: e.translation,
    expertId: e.expertId,
    targetLang: e.targetLang,
    bytes: e.translation.length * 2 + 64,
    createdAt: now,
    updatedAt: now,
  }));

  for (const row of rows) {
    touchMemoryLru(memoryParagraphLru, row.key, row, Math.min(MEMORY_PARAGRAPH_MAX, maxEntries));
  }

  const db = await getSharedDb();
  if (!db) return;

  try {
    const tx = db.transaction('paragraphs', 'readwrite');
    for (const row of rows) {
      void tx.store.put(row);
    }
    await tx.done;

    const total = await db.count('paragraphs');
    if (total > maxEntries) {
      const excess = total - maxEntries;
      const pruneTx = db.transaction('paragraphs', 'readwrite');
      let cursor = await pruneTx.store.index('by-updated').openCursor();
      let deleted = 0;
      while (cursor && deleted < excess) {
        await cursor.delete();
        deleted += 1;
        cursor = await cursor.continue();
      }
      await pruneTx.done;
    }
  } catch {
    // ignore quota / transient IDB write errors
  }
}

export async function getCachedDigest(key: string): Promise<SemanticDigest | undefined> {
  const mem = memoryDigestLru.get(key);
  if (mem) {
    touchMemoryLru(memoryDigestLru, key, mem, MEMORY_DIGEST_MAX);
    return mem.digest;
  }

  const db = await getSharedDb();
  if (!db) return undefined;

  try {
    const row = await db.get('digests', key);
    if (!row) return undefined;
    touchMemoryLru(memoryDigestLru, key, row, MEMORY_DIGEST_MAX);
    return row.digest;
  } catch {
    return undefined;
  }
}

export async function setCachedDigest(key: string, digest: SemanticDigest): Promise<void> {
  const now = Date.now();
  const serialized = JSON.stringify(digest);
  const row: StoredDigestEntry = {
    key,
    digest,
    bytes: serialized.length * 2 + 48,
    updatedAt: now,
  };
  touchMemoryLru(memoryDigestLru, key, row, MEMORY_DIGEST_MAX);

  const db = await getSharedDb();
  if (!db) return;

  try {
    await db.put('digests', row);
    const total = await db.count('digests');
    if (total > 300) {
      const excess = total - 300;
      const tx = db.transaction('digests', 'readwrite');
      let cursor = await tx.store.index('by-updated').openCursor();
      let deleted = 0;
      while (cursor && deleted < excess) {
        await cursor.delete();
        deleted += 1;
        cursor = await cursor.continue();
      }
      await tx.done;
    }
  } catch {
    // ignore IDB write errors
  }
}

export async function getCacheStats(maxEntries = 5000): Promise<CacheStats> {
  const db = await getSharedDb();
  if (!db) {
    let bytes = 0;
    for (const row of memoryParagraphLru.values()) bytes += row.bytes;
    for (const row of memoryDigestLru.values()) bytes += row.bytes;
    for (const row of memoryDictionaryLru.values()) bytes += row.bytes;
    return {
      entryCount: memoryParagraphLru.size,
      digestCount: memoryDigestLru.size,
      estimatedBytes: bytes,
      maxEntries,
      hitCount: sessionHitCount,
    };
  }

  try {
    const [paragraphs, digests, dictEntries] = await Promise.all([
      db.getAll('paragraphs'),
      db.getAll('digests'),
      db.getAll('dictionary_cache'),
    ]);
    let estimatedBytes = 0;
    for (const p of paragraphs) estimatedBytes += p.bytes || p.translation.length * 2;
    for (const d of digests) estimatedBytes += d.bytes || 256;
    for (const dc of dictEntries) estimatedBytes += dc.bytes || 512;
    return {
      entryCount: paragraphs.length,
      digestCount: digests.length,
      estimatedBytes,
      maxEntries,
      hitCount: sessionHitCount,
    };
  } catch {
    return {
      entryCount: memoryParagraphLru.size,
      digestCount: memoryDigestLru.size,
      estimatedBytes: 0,
      maxEntries,
      hitCount: sessionHitCount,
    };
  }
}

/**
 * 清空翻译缓存与词典查询缓存（**严禁且绝不**触碰 `wordbook` 用户生词本存储表！）。
 */
export async function clearAllCache(
  maxEntries = 5000,
): Promise<{ deleted: number; stats: CacheStats }> {
  let deleted =
    memoryParagraphLru.size + memoryDigestLru.size + memoryDictionaryLru.size;
  memoryParagraphLru.clear();
  memoryDigestLru.clear();
  memoryDictionaryLru.clear();
  sessionHitCount = 0;

  const db = await getSharedDb();
  if (db) {
    try {
      const [pCount, dCount, dictCount] = await Promise.all([
        db.count('paragraphs'),
        db.count('digests'),
        db.count('dictionary_cache'),
      ]);
      deleted = Math.max(deleted, pCount + dCount + dictCount);
      await Promise.all([
        db.clear('paragraphs'),
        db.clear('digests'),
        db.clear('dictionary_cache'),
      ]);
    } catch {
      // ignore IDB clear errors
    }
  }

  const stats = await getCacheStats(maxEntries);
  return { deleted, stats };
}

/** 仅供测试重置 IndexedDB 单例连接使用 */
export async function resetCacheDbConnectionForTest(): Promise<void> {
  memoryParagraphLru.clear();
  memoryDigestLru.clear();
  memoryDictionaryLru.clear();
  sessionHitCount = 0;
  if (dbPromise) {
    const db = await dbPromise;
    db?.close();
    dbPromise = null;
  }
}
