// ============================================================
// ContextFlow AI 网页精翻 — 双层段落、语境摘要与权威词典持久化缓存 (Memory LRU + IndexedDB v2)
// 数据库名：contextflow_web_cache_db（共享单例连接供 cache.ts 与 wordbook.ts 无锁协同）
// 铁律：clearAllCache() 仅清理缓存表，绝不触碰用户的 wordbook 生词本数据！
// ============================================================

import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import { hashFnv1aSync } from '../core/hash';
import { normalizeWhitespace } from '../core/text';
import { IDB_NAME, IDB_VERSION, PROMPT_VERSION, normalizeLanguageCode } from '../shared/constants';
import type {
  CacheStats,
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

export function buildGlossaryFingerprint(glossary?: readonly GlossaryEntry[]): string {
  if (!glossary || glossary.length === 0) return 'g0';
  const sorted = [...glossary]
    .filter((g) => g.source.trim().length > 0)
    .sort((a, b) => a.source.localeCompare(b.source))
    .map(
      (g) =>
        `${g.source.trim().toLowerCase()}=>${g.keepOriginal ? g.source.trim() : g.target.trim()}`,
    )
    .join('|');
  return sorted ? hashFnv1aSync(sorted).slice(0, 8) : 'g0';
}

export function buildParagraphCacheKey(params: {
  maskedText: string;
  targetLang: string;
  expertId: string;
  providerId: string;
  model: string;
  customGlossary?: readonly GlossaryEntry[];
}): string {
  const normalizedText = normalizeWhitespace(params.maskedText);
  const target = normalizeLanguageCode(params.targetLang);
  const glossaryFp = buildGlossaryFingerprint(params.customGlossary);
  const raw = `p${PROMPT_VERSION}|${target}|${params.expertId}|${params.providerId}:${params.model}|${glossaryFp}|${normalizedText}`;
  return hashFnv1aSync(raw);
}

export function buildDigestCacheKey(params: {
  url: string;
  title: string;
  sampleText: string;
  targetLang: string;
  expertSetting: string;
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
  const target = normalizeLanguageCode(params.targetLang);
  const raw = `d${PROMPT_VERSION}|${cleanUrl}|${params.title.trim()}|${target}|${params.expertSetting}|${params.providerId}:${params.model}|${sampleFp}`;
  return hashFnv1aSync(raw);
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
