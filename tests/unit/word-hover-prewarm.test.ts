import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildWordLookupPayload,
  createHoverPrewarmController,
  createSingleflightMap,
} from '../../src/core';

afterEach(() => {
  vi.useRealTimers();
});

describe('Hover speculative word pre-warming & Singleflight coalescing', () => {
  it('coalesces concurrent dictionary lookups for the same word into a single network request', async () => {
    const sf = createSingleflightMap<string>();
    let calls = 0;
    let resolveFetch!: (val: string) => void;

    const fetcher = () => {
      calls += 1;
      return new Promise<string>((resolve) => {
        resolveFetch = resolve;
      });
    };

    const p1 = sf.run('zh-CN|agency', fetcher);
    const p2 = sf.run('zh-CN|agency', fetcher);
    expect(calls).toBe(1);
    expect(sf.size()).toBe(1);

    resolveFetch('主体能动性');
    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1).toBe('主体能动性');
    expect(r2).toBe('主体能动性');
    expect(sf.size()).toBe(0);

    // After settlement, a subsequent lookup invokes the fetcher cleanly again
    const r3 = await sf.run('zh-CN|agency', async () => {
      calls += 1;
      return '新结果';
    });
    expect(calls).toBe(2);
    expect(r3).toBe('新结果');
  });

  it('pre-warms after pointer dwell, cancels on fast motion, deduplicates within cooldown, and sets skipAutoSave: true', () => {
    vi.useFakeTimers();
    const prewarmed: string[] = [];
    let currentTime = 10_000;

    const ctrl = createHoverPrewarmController({
      dwellMs: 115,
      cooldownMs: 30_000,
      now: () => currentTime,
      resolveHit: (x) =>
        x >= 100
          ? { word: 'Agency', sentence: 'Agency shapes ecological relations.' }
          : null,
      onPrewarm: (hit, norm) => {
        const payload = buildWordLookupPayload({
          word: hit.word,
          sentence: hit.sentence,
          pageUrl: 'https://example.org/essay',
          pageTitle: 'Essay',
          sourceLang: 'en',
          targetLang: 'zh-CN',
          stage: 'fast',
          skipAutoSave: true,
        });
        expect(payload.skipAutoSave).toBe(true);
        expect(payload.stage).toBe('fast');
        prewarmed.push(norm);
      },
    });

    // Pointer moves onto word, then sweeps away after 60ms -> MUST cancel without firing
    ctrl.onPointerMove(120, 40, null);
    vi.advanceTimersByTime(60);
    ctrl.onPointerMove(20, 40, null);
    vi.advanceTimersByTime(200);
    expect(prewarmed).toEqual([]);

    // Pointer dwells over word for >= 115ms -> fires once silently
    ctrl.onPointerMove(120, 40, null);
    vi.advanceTimersByTime(120);
    expect(prewarmed).toEqual(['agency']);

    // Hovering same word again within cooldown -> deduplicated (no duplicate call)
    currentTime += 5_000;
    ctrl.onPointerMove(150, 40, null);
    vi.advanceTimersByTime(120);
    expect(prewarmed).toEqual(['agency']);

    // After cooldown expires -> eligible to prewarm again
    currentTime += 31_000;
    ctrl.onPointerMove(180, 40, null);
    vi.advanceTimersByTime(120);
    expect(prewarmed).toEqual(['agency', 'agency']);

    ctrl.cancel();
  });
});
