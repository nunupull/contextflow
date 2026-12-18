import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildStaticRefineSystemPrompt,
  runWebpagePreflight,
  translateParagraphBatch,
} from '../../src/core';
import { OpenAiCompatLlmProvider, ProviderError } from '../../src/providers';
import {
  buildDigestCacheKey,
  buildParagraphCacheKey,
  clearAllCache,
  getCacheStats,
  getCachedDigest,
  getCachedParagraphsBatch,
  resetCacheDbConnectionForTest,
  setCachedDigest,
  setCachedParagraphsBatch,
} from '../../src/storage';
import type { LlmProviderAdapter, SemanticDigest } from '../../src/shared/types';

describe('Semantic Pre-Flight, Prefix-Cache Invariant Batch Translator & IndexedDB Cache', () => {
  beforeEach(async () => {
    await resetCacheDbConnectionForTest();
    await clearAllCache();
  });

  it('extracts SemanticDigest via Pre-Flight and propagates 401 auth failures cleanly', async () => {
    const mockAdapter: LlmProviderAdapter = {
      id: 'deepseek',
      profile: {
        id: 'deepseek',
        name: 'DeepSeek',
        kind: 'openai-compatible',
        baseUrl: 'https://api.deepseek.com/v1',
        apiKey: 'mock-test-token',
        model: 'deepseek-chat',
      },
      chat: vi.fn().mockResolvedValue({
        content: JSON.stringify({
          expertId: 'humanities-essay',
          confidence: 0.96,
          globalSummary: '本文探讨行星尺度下的关系型智能与主体能动性。',
          styleRegister: '深邃典雅的思想评论随笔',
          detectedSourceLang: 'en',
          glossary: [
            { source: 'agency', target: '能动性' },
            { source: 'useOptimistic', target: 'useOptimistic', keepOriginal: true },
          ],
        }),
        inputTokens: 620,
        outputTokens: 180,
        cachedTokens: 0,
        model: 'deepseek-chat',
        latencyMs: 320,
      }),
      healthCheck: vi.fn(),
    };

    const { digest } = await runWebpagePreflight(mockAdapter, {
      url: 'https://substack.com/home/post/p-123',
      title: 'Relational Agency in the Anthropocene',
      sampleText: 'When we examine agency and ontology across planetary systems...',
      targetLang: 'zh-CN',
      refineEnabled: true,
      configuredExpertId: 'auto',
      customGlossary: [{ source: 'Noema', target: 'Noema', keepOriginal: true }],
    });

    expect(digest.expertId).toBe('humanities-essay');
    expect(digest.domainBadge).toBe('人文社科');
    expect(digest.generatedBy).toBe('llm');
    expect(digest.glossary.some((g) => g.source === 'agency' && g.target === '能动性')).toBe(true);
    expect(digest.glossary.some((g) => g.source === 'Noema' && g.keepOriginal)).toBe(true);

    // 401 invalid API key surfaces ProviderError LLM_AUTH_FAILED
    const badFetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ error: { message: 'Invalid API key' } }), {
        status: 401,
      }),
    );
    const liveProvider = new OpenAiCompatLlmProvider(mockAdapter.profile, {
      fetchImpl: badFetch as unknown as typeof fetch,
    });

    await expect(
      runWebpagePreflight(liveProvider, {
        url: 'https://www.noemamag.com/essay',
        title: 'Essay',
        sampleText: 'Philosophical inquiry into agency.',
        targetLang: 'zh-CN',
        refineEnabled: true,
        configuredExpertId: 'auto',
      }),
    ).rejects.toBeInstanceOf(ProviderError);
  });

  it('maintains 100% byte-identical system prompt across batches and repairs missing JSON slots', async () => {
    const digest: SemanticDigest = {
      expertId: 'tech-code',
      domainBadge: '编程技术',
      confidence: 0.95,
      globalSummary: '深入解析 React 19 并发渲染与浏览器严格 CSP 架构。',
      styleRegister: '架构师技术文档',
      glossary: [{ source: 'hydration', target: '水合' }],
      generatedBy: 'llm',
      createdAt: 1700000000000,
    };

    const sysBatch1 = buildStaticRefineSystemPrompt({
      targetLang: 'zh-CN',
      title: 'React 19 Guide',
      url: 'https://react.dev/blog/19',
      refineEnabled: true,
      resolvedExpertId: 'tech-code',
      digest,
    });
    const sysBatch2 = buildStaticRefineSystemPrompt({
      targetLang: 'zh-CN',
      title: 'React 19 Guide',
      url: 'https://react.dev/blog/19',
      refineEnabled: true,
      resolvedExpertId: 'tech-code',
      digest,
    });
    expect(sysBatch1).toBe(sysBatch2);

    const chatMock = vi
      .fn()
      // First call omits slot "2"
      .mockResolvedValueOnce({
        content: JSON.stringify({ '1': '第一段包含 <x1>规范链接</x1>。' }),
        inputTokens: 900,
        outputTokens: 60,
        cachedTokens: 0,
        model: 'deepseek-chat',
        latencyMs: 210,
      })
      // Repair call fills missing slot "1" (which maps back to original b1) and hits prefix cache!
      .mockResolvedValueOnce({
        content: JSON.stringify({ '1': '第二段保留 <v1/> 调用。' }),
        inputTokens: 860,
        outputTokens: 45,
        cachedTokens: 800,
        model: 'deepseek-chat',
        latencyMs: 140,
      });

    const adapter: LlmProviderAdapter = {
      id: 'deepseek',
      profile: {
        id: 'deepseek',
        name: 'DeepSeek',
        kind: 'openai-compatible',
        baseUrl: 'https://api.deepseek.com/v1',
        apiKey: 'mock-test-token',
        model: 'deepseek-chat',
      },
      chat: chatMock,
      healthCheck: vi.fn(),
    };

    const out = await translateParagraphBatch({
      adapter,
      items: [
        { id: 'b0', text: 'First paragraph with <x1>spec link</x1>.' },
        { id: 'b1', text: 'Second paragraph keeps <v1/> call.' },
      ],
      targetLang: 'zh-CN',
      title: 'React 19 Guide',
      url: 'https://react.dev/blog/19',
      refineEnabled: true,
      expertId: 'auto',
      digest,
      precedingContext: [{ source: 'Intro', translation: '导言' }],
      lookaheadContext: ['Next section'],
    });

    expect(out.translations.b0).toBe('第一段包含 <x1>规范链接</x1>。');
    expect(out.translations.b1).toBe('第二段保留 <v1/> 调用。');
    expect(out.cachedTokens).toBe(800);
    // Verify system prompt on both calls was byte-for-byte identical
    expect(chatMock.mock.calls[0][0].messages[0].content).toBe(
      chatMock.mock.calls[1][0].messages[0].content,
    );
  });

  it('persists paragraph translations & SemanticDigest in IndexedDB across memory resets', async () => {
    const pKey = buildParagraphCacheKey({
      maskedText: 'Hello <x1>world</x1>',
      targetLang: 'zh-CN',
      expertId: 'general',
      providerId: 'deepseek',
      model: 'deepseek-chat',
    });
    const dKey = buildDigestCacheKey({
      url: 'https://www.noemamag.com/essay-1',
      title: 'Essay 1',
      sampleText: 'Sample philosophical prose',
      targetLang: 'zh-CN',
      expertSetting: 'auto',
      providerId: 'deepseek',
      model: 'deepseek-chat',
    });

    await setCachedParagraphsBatch([
      {
        key: pKey,
        translation: '你好，<x1>世界</x1>',
        expertId: 'general',
        targetLang: 'zh-CN',
      },
    ]);

    const sampleDigest: SemanticDigest = {
      expertId: 'humanities-essay',
      domainBadge: '人文社科',
      confidence: 0.94,
      globalSummary: '思想摘要',
      styleRegister: '随笔',
      glossary: [],
      generatedBy: 'llm',
      createdAt: Date.now(),
    };
    await setCachedDigest(dKey, sampleDigest);

    // Clear in-memory LRU and reopen IndexedDB connection to simulate browser reload
    await resetCacheDbConnectionForTest();

    const hits = await getCachedParagraphsBatch([pKey]);
    expect(hits.get(pKey)).toBe('你好，<x1>世界</x1>');

    const restoredDigest = await getCachedDigest(dKey);
    expect(restoredDigest?.domainBadge).toBe('人文社科');

    const stats = await getCacheStats();
    expect(stats.entryCount).toBe(1);
    expect(stats.digestCount).toBe(1);
  });
});
