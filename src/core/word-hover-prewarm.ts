// ============================================================
// ContextFlow — 悬停投机预热与在途词典请求合并 (Hover Pre-Warm & Singleflight)
// 1. 鼠标在正文单词上停顿 ~115ms 时后台静默预查权威词典（skipAutoSave: true，绝不污染生词本、零界面闪烁）
// 2. 后台 Singleflight 合并并发同词请求，若用户预热中途点击该词直接复用同一个在途 Promise，0 重复网络开销
// ============================================================

import type { SemanticDigest } from '../shared/types';
import { normalizeLookupWord } from './dictionary';

export interface SingleflightMap<T> {
  run: (key: string, task: () => Promise<T>) => Promise<T>;
  size: () => number;
}

export function createSingleflightMap<T>(): SingleflightMap<T> {
  const inflight = new Map<string, Promise<T>>();
  return {
    run(key: string, task: () => Promise<T>): Promise<T> {
      const existing = inflight.get(key);
      if (existing) return existing;
      let base: Promise<T>;
      try {
        base = Promise.resolve(task());
      } catch (err) {
        base = Promise.reject(err);
      }
      const promise = base.finally(() => {
        if (inflight.get(key) === promise) {
          inflight.delete(key);
        }
      });
      inflight.set(key, promise);
      return promise;
    },
    size: () => inflight.size,
  };
}

export interface WordLookupPayloadInput {
  word: string;
  sentence: string;
  sentenceTranslation?: string;
  pageUrl: string;
  pageTitle: string;
  sourceLang: string;
  targetLang: string;
  digest?: SemanticDigest;
  stage: 'fast' | 'ai-context' | 'full';
  skipAutoSave?: boolean;
}

export function buildWordLookupPayload(input: WordLookupPayloadInput) {
  return {
    type: 'LOOKUP_WORD' as const,
    word: input.word,
    sentence: input.sentence,
    ...(input.sentenceTranslation ? { sentenceTranslation: input.sentenceTranslation } : {}),
    pageUrl: input.pageUrl,
    pageTitle: input.pageTitle,
    sourceLang: input.sourceLang,
    targetLang: input.targetLang,
    ...(input.digest ? { digest: input.digest } : {}),
    stage: input.stage,
    ...(input.skipAutoSave ? { skipAutoSave: true } : {}),
  };
}

export interface HoverPrewarmHit {
  word: string;
  sentence: string;
  sentenceTranslation?: string;
}

export interface HoverPrewarmOptions<THit extends HoverPrewarmHit> {
  dwellMs?: number;
  cooldownMs?: number;
  maxTracked?: number;
  moveTolerancePx?: number;
  now?: () => number;
  resolveHit: (x: number, y: number, target: Element | null) => THit | null;
  onPrewarm: (hit: THit, normalizedWord: string) => void;
}

export interface HoverPrewarmController {
  onPointerMove: (x: number, y: number, target: Element | null) => void;
  cancel: () => void;
}

export function createHoverPrewarmController<THit extends HoverPrewarmHit>(
  options: HoverPrewarmOptions<THit>,
): HoverPrewarmController {
  const dwellMs = Math.max(40, options.dwellMs ?? 115);
  const cooldownMs = Math.max(1000, options.cooldownMs ?? 60_000);
  const maxTracked = Math.max(8, options.maxTracked ?? 64);
  const moveTolerancePx = Math.max(2, options.moveTolerancePx ?? 6);
  const nowFn = options.now ?? (() => Date.now());

  const recentWords = new Map<string, number>();
  let dwellTimer: ReturnType<typeof setTimeout> | null = null;
  let anchorX = 0;
  let anchorY = 0;
  let pendingTarget: Element | null = null;

  const clearTimer = (): void => {
    if (dwellTimer !== null) {
      clearTimeout(dwellTimer);
      dwellTimer = null;
    }
  };

  const rememberWord = (wordKey: string, ts: number): void => {
    if (recentWords.has(wordKey)) recentWords.delete(wordKey);
    recentWords.set(wordKey, ts);
    while (recentWords.size > maxTracked) {
      const oldest = recentWords.keys().next().value;
      if (oldest === undefined) break;
      recentWords.delete(oldest);
    }
  };

  return {
    onPointerMove(x: number, y: number, target: Element | null): void {
      if (dwellTimer !== null) {
        const moved = Math.hypot(x - anchorX, y - anchorY);
        if (moved <= moveTolerancePx) {
          pendingTarget = target;
          return;
        }
        clearTimer();
      }
      anchorX = x;
      anchorY = y;
      pendingTarget = target;

      dwellTimer = setTimeout(() => {
        dwellTimer = null;
        const hit = options.resolveHit(anchorX, anchorY, pendingTarget);
        if (!hit) return;
        const norm = normalizeLookupWord(hit.word);
        if (!norm || norm.length < 2) return;
        const ts = nowFn();
        const prevTs = recentWords.get(norm);
        if (prevTs !== undefined && ts - prevTs < cooldownMs) return;
        rememberWord(norm, ts);
        options.onPrewarm(hit, norm);
      }, dwellMs);
    },
    cancel(): void {
      clearTimer();
      pendingTarget = null;
    },
  };
}
