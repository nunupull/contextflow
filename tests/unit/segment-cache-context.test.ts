import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CustomAiExpert, GlossaryEntry, SemanticDigest } from '../../src/shared/types';
import {
  buildParagraphCacheKey,
  buildSegmentCacheKey,
  clearAllCache,
  resetCacheDbConnectionForTest,
  resetSettings,
  setCachedParagraphsBatch,
  getCachedParagraph,
  updateSettings,
} from '../../src/storage';

// Stub WXT global macros before importing entrypoints/background
(globalThis as Record<string, unknown>).defineBackground = (fn: () => void) => fn;

describe('Finding #8 Regression: Context-Aware Segment Cache Keys & Background Lookup', () => {
  const originalFetch = globalThis.fetch;
  const originalChrome = (globalThis as Record<string, unknown>).chrome;

  beforeEach(async () => {
    await resetCacheDbConnectionForTest();
    await clearAllCache();
    await resetSettings();
  });

  afterEach(async () => {
    globalThis.fetch = originalFetch;
    (globalThis as Record<string, unknown>).chrome = originalChrome;
    await resetCacheDbConnectionForTest();
  });

  it('distinguishes finance vs river docTerms, sourceLang, aiRefine toggle, and custom prompts in buildSegmentCacheKey', async () => {
    const sharedBase = {
      maskedText: 'They approached the bank.',
      sourceLang: 'en',
      targetLang: 'zh-CN',
      expertId: 'general',
      providerId: 'deepseek',
      model: 'deepseek-chat',
      customGlossary: [{ source: 'Fed', target: '美联储' }] satisfies GlossaryEntry[],
    };

    // 1. Schema v2 prefix guarantees legacy unprefixed v1 colliding entries cannot match
    const financeKeyFromString = buildSegmentCacheKey({
      ...sharedBase,
      aiRefine: true,
      docSummary: '商业银行季度流动性压力测试分析。',
      docTerms: 'bank: 银行',
    });
    expect(financeKeyFromString.startsWith('p2:')).toBe(true);

    await setCachedParagraphsBatch([
      {
        key: financeKeyFromString.slice(3), // simulated legacy v1 bare-hex key
        translation: '旧版无前缀冲突译文',
        expertId: 'general',
        targetLang: 'zh-CN',
      },
    ]);
    expect(await getCachedParagraph(financeKeyFromString)).toBeUndefined();

    // 2. Identical normalized docSummary + docTerms across representations produce identical key
    const financeKeyFromEntries = buildParagraphCacheKey({
      ...sharedBase,
      aiRefine: true,
      digest: {
        globalSummary: '商业银行季度流动性压力测试分析。',
        styleRegister: '',
        detectedSourceLang: 'en',
        glossary: [{ source: 'Bank', target: '银行' }],
      },
    });
    expect(financeKeyFromEntries).toBe(financeKeyFromString);

    // 3. Different docTerms ("bank: 银行" vs "bank: 河岸") MUST produce distinct keys even with same summary
    const financeTermsOnlyKey = buildSegmentCacheKey({
      ...sharedBase,
      aiRefine: true,
      docTerms: 'bank: 银行',
    });
    const riverTermsOnlyKey = buildSegmentCacheKey({
      ...sharedBase,
      aiRefine: true,
      docTerms: 'bank: 河岸',
    });
    expect(financeTermsOnlyKey).not.toBe(riverTermsOnlyKey);

    // 4. Different docSummary MUST produce distinct keys when aiRefine is on
    const summaryAKey = buildSegmentCacheKey({
      ...sharedBase,
      aiRefine: true,
      docSummary: '华尔街银行业储蓄挤兑报道',
    });
    const summaryBKey = buildSegmentCacheKey({
      ...sharedBase,
      aiRefine: true,
      docSummary: '泰晤士河沿岸湿地生态考察',
    });
    expect(summaryAKey).not.toBe(summaryBKey);

    // 5. When aiRefine is off, doc context is ignored so identical paragraphs hit cache across pages
    const refineOffPageA = buildSegmentCacheKey({
      ...sharedBase,
      aiRefine: false,
      docSummary: '华尔街银行业储蓄挤兑报道',
      docTerms: 'bank: 银行',
    });
    const refineOffPageB = buildSegmentCacheKey({
      ...sharedBase,
      aiRefine: false,
      docSummary: '泰晤士河沿岸湿地生态考察',
      docTerms: 'bank: 河岸',
    });
    expect(refineOffPageA).toBe(refineOffPageB);
    expect(refineOffPageA).not.toBe(financeTermsOnlyKey);

    // 6. Toggling aiRefine boolean produces distinct keys even without extra docTerms
    const refineToggleOff = buildSegmentCacheKey({
      ...sharedBase,
      aiRefine: false,
    });
    const refineToggleOn = buildSegmentCacheKey({
      ...sharedBase,
      aiRefine: true,
    });
    expect(refineToggleOff).not.toBe(refineToggleOn);

    // 7. Changing sourceLang produces distinct keys
    const sourceAutoKey = buildSegmentCacheKey({
      ...sharedBase,
      sourceLang: 'auto',
      aiRefine: false,
    });
    const sourceEnKey = buildSegmentCacheKey({
      ...sharedBase,
      sourceLang: 'en',
      aiRefine: false,
    });
    const sourceFrKey = buildSegmentCacheKey({
      ...sharedBase,
      sourceLang: 'fr',
      aiRefine: false,
    });
    expect(sourceAutoKey).not.toBe(sourceEnKey);
    expect(sourceEnKey).not.toBe(sourceFrKey);

    // 8. Editing custom expert systemPrompt (with identical expertId) or customPrompt busts cache
    const customV1: CustomAiExpert[] = [
      {
        id: 'custom-essay',
        name: 'Custom Essay',
        badge: '专刊',
        systemPrompt: '请采用严谨学术书面语翻译。',
      },
    ];
    const customV2: CustomAiExpert[] = [
      {
        id: 'custom-essay',
        name: 'Custom Essay',
        badge: '专刊',
        systemPrompt: '请采用轻松自然的口语随笔风格翻译。',
      },
    ];
    const promptKeyV1 = buildSegmentCacheKey({
      ...sharedBase,
      expertId: 'custom-essay',
      customExperts: customV1,
      aiRefine: false,
    });
    const promptKeyV2 = buildSegmentCacheKey({
      ...sharedBase,
      expertId: 'custom-essay',
      customExperts: customV2,
      aiRefine: false,
    });
    expect(promptKeyV1).not.toBe(promptKeyV2);

    const inlineCustomPromptA = buildSegmentCacheKey({
      ...sharedBase,
      aiRefine: false,
      customPrompt: '保持简短句式',
    });
    const inlineCustomPromptB = buildSegmentCacheKey({
      ...sharedBase,
      aiRefine: false,
      customPrompt: '保留长句修辞结构',
    });
    expect(inlineCustomPromptA).not.toBe(inlineCustomPromptB);
  });

  it('re-translates "They approached the bank." in background when switching finance vs river context, while hitting cache on same-context re-read and across pages when aiRefine is off', async () => {
    const capturedSystemPrompts: string[] = [];

    globalThis.fetch = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as {
        messages?: Array<{ role: string; content: string }>;
      };
      const sysPrompt = body.messages?.find((m) => m.role === 'system')?.content ?? '';
      capturedSystemPrompts.push(sysPrompt);

      let line = '他们走近了岸边。';
      if (sysPrompt.includes('"bank" -> "银行"')) {
        line = '他们走近了那家银行。';
      } else if (sysPrompt.includes('"bank" -> "河岸"')) {
        line = '他们走近了河岸。';
      } else if (sysPrompt.includes('古典雅致文风')) {
        line = '众人趋步至岸。';
      } else if (sysPrompt.includes('现代简明口语')) {
        line = '他们朝岸边走去。';
      }

      return new Response(
        JSON.stringify({
          model: 'deepseek-chat',
          choices: [{ message: { content: JSON.stringify({ '1': line }) } }],
          usage: {
            prompt_tokens: 180,
            completion_tokens: 24,
            prompt_tokens_details: { cached_tokens: 0 },
          },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }) as unknown as typeof fetch;

    await updateSettings({
      llm: {
        activeProfileId: 'deepseek',
        profiles: [
          {
            id: 'deepseek',
            name: 'DeepSeek',
            kind: 'openai-compatible',
            baseUrl: 'https://api.deepseek.com/v1',
            apiKey: 'test-token-for-unit-mock',
            model: 'deepseek-chat',
          },
        ],
      },
      translation: {
        sourceLang: 'en',
        targetLang: 'zh-CN',
        customGlossary: [{ source: 'Fed', target: '美联储' }],
      },
      refine: {
        enabled: true,
        expertId: 'general',
        customExperts: [],
      },
      cache: {
        enabled: true,
        maxEntries: 5000,
      },
    });

    const { handleClientMessage } = await import('../../entrypoints/background');

    const financeDigest: SemanticDigest = {
      expertId: 'general',
      domainBadge: '通用',
      confidence: 0.92,
      globalSummary: '本文报道储户在流动性危机期间前往商业银行网点的现场情况。',
      styleRegister: '客观新闻纪实',
      detectedSourceLang: 'en',
      glossary: [{ source: 'bank', target: '银行' }],
      generatedBy: 'llm',
      createdAt: 1700000001000,
    };

    const riverDigest: SemanticDigest = {
      expertId: 'general',
      domainBadge: '通用',
      confidence: 0.92,
      globalSummary: '本文记录地质考察队沿河流湿地行进的野外观察。',
      styleRegister: '自然科考记叙',
      detectedSourceLang: 'en',
      glossary: [{ source: 'bank', target: '河岸' }],
      generatedBy: 'llm',
      createdAt: 1700000002000,
    };

    // 1. Finance article initial translation -> cache miss, calls LLM with "bank" -> "银行"
    const financeRes1 = await handleClientMessage({
      type: 'WEBPAGE_TRANSLATE_BATCH',
      url: 'https://example.com/articles/banking-liquidity',
      title: 'Liquidity Run at Regional Lenders',
      digest: financeDigest,
      items: [{ id: 'p1', text: 'They approached the bank.' }],
    });
    expect(financeRes1.ok).toBe(true);
    if (financeRes1.ok) {
      const data = financeRes1.data as {
        translations: Record<string, string>;
        cachedParagraphHits: number;
      };
      expect(data.translations.p1).toBe('他们走近了那家银行。');
      expect(data.cachedParagraphHits).toBe(0);
    }
    expect(capturedSystemPrompts).toHaveLength(1);

    // 2. Re-reading the finance article with identical document context -> hits cache (0 LLM calls)
    const financeRes2 = await handleClientMessage({
      type: 'WEBPAGE_TRANSLATE_BATCH',
      url: 'https://example.com/articles/banking-liquidity',
      title: 'Liquidity Run at Regional Lenders',
      digest: financeDigest,
      items: [{ id: 'p1', text: 'They approached the bank.' }],
    });
    expect(financeRes2.ok).toBe(true);
    if (financeRes2.ok) {
      const data = financeRes2.data as {
        translations: Record<string, string>;
        cachedParagraphHits: number;
      };
      expect(data.translations.p1).toBe('他们走近了那家银行。');
      expect(data.cachedParagraphHits).toBe(1);
    }
    expect(capturedSystemPrompts).toHaveLength(1);

    // 3. Reading the river ecology article ("bank" -> "河岸") -> MUST miss cache and re-translate!
    const riverRes1 = await handleClientMessage({
      type: 'WEBPAGE_TRANSLATE_BATCH',
      url: 'https://example.com/articles/river-expedition',
      title: 'Wetland Survey Along the Thames',
      digest: riverDigest,
      items: [{ id: 'p1', text: 'They approached the bank.' }],
    });
    expect(riverRes1.ok).toBe(true);
    if (riverRes1.ok) {
      const data = riverRes1.data as {
        translations: Record<string, string>;
        cachedParagraphHits: number;
      };
      expect(data.translations.p1).toBe('他们走近了河岸。');
      expect(data.cachedParagraphHits).toBe(0);
    }
    expect(capturedSystemPrompts).toHaveLength(2);

    // 4. Both contexts remain independently cached on subsequent re-reads
    const riverRes2 = await handleClientMessage({
      type: 'WEBPAGE_TRANSLATE_BATCH',
      url: 'https://example.com/articles/river-expedition',
      title: 'Wetland Survey Along the Thames',
      digest: riverDigest,
      items: [{ id: 'p1', text: 'They approached the bank.' }],
    });
    expect(riverRes2.ok).toBe(true);
    if (riverRes2.ok) {
      const data = riverRes2.data as {
        translations: Record<string, string>;
        cachedParagraphHits: number;
      };
      expect(data.translations.p1).toBe('他们走近了河岸。');
      expect(data.cachedParagraphHits).toBe(1);
    }
    expect(capturedSystemPrompts).toHaveLength(2);

    // 5. Turn aiRefine OFF -> translates without doc context once, then hits cache across different pages
    await updateSettings({
      refine: {
        enabled: false,
        expertId: 'general',
        customExperts: [],
      },
    });

    const plainPage1 = await handleClientMessage({
      type: 'WEBPAGE_TRANSLATE_BATCH',
      url: 'https://site-one.example.org/story-a',
      title: 'Story A',
      items: [{ id: 'p1', text: 'They approached the bank.' }],
    });
    expect(plainPage1.ok).toBe(true);
    if (plainPage1.ok) {
      const data = plainPage1.data as {
        translations: Record<string, string>;
        cachedParagraphHits: number;
      };
      expect(data.translations.p1).toBe('他们走近了岸边。');
      expect(data.cachedParagraphHits).toBe(0);
    }
    expect(capturedSystemPrompts).toHaveLength(3);

    const plainPage2 = await handleClientMessage({
      type: 'WEBPAGE_TRANSLATE_BATCH',
      url: 'https://site-two.example.org/story-b',
      title: 'Story B',
      digest: financeDigest, // even if stale digest were attached, aiRefine=false ignores doc context
      items: [{ id: 'p1', text: 'They approached the bank.' }],
    });
    expect(plainPage2.ok).toBe(true);
    if (plainPage2.ok) {
      const data = plainPage2.data as {
        translations: Record<string, string>;
        cachedParagraphHits: number;
      };
      expect(data.translations.p1).toBe('他们走近了岸边。');
      expect(data.cachedParagraphHits).toBe(1);
    }
    expect(capturedSystemPrompts).toHaveLength(3);

    // 6. Modifying custom expert systemPrompt (same expertId) forces re-translation
    await updateSettings({
      refine: {
        enabled: false,
        expertId: 'custom-style',
        customExperts: [
          {
            id: 'custom-style',
            name: '自定义文风',
            badge: '文风',
            systemPrompt: '请使用古典雅致文风进行翻译。',
          },
        ],
      },
    });

    const customPromptRes1 = await handleClientMessage({
      type: 'WEBPAGE_TRANSLATE_BATCH',
      url: 'https://site-one.example.org/story-a',
      title: 'Story A',
      items: [{ id: 'p1', text: 'They approached the bank.' }],
    });
    expect(customPromptRes1.ok).toBe(true);
    if (customPromptRes1.ok) {
      const data = customPromptRes1.data as {
        translations: Record<string, string>;
        cachedParagraphHits: number;
      };
      expect(data.translations.p1).toBe('众人趋步至岸。');
      expect(data.cachedParagraphHits).toBe(0);
    }
    expect(capturedSystemPrompts).toHaveLength(4);

    await updateSettings({
      refine: {
        enabled: false,
        expertId: 'custom-style',
        customExperts: [
          {
            id: 'custom-style',
            name: '自定义文风',
            badge: '文风',
            systemPrompt: '请使用现代简明口语进行翻译。',
          },
        ],
      },
    });

    const customPromptRes2 = await handleClientMessage({
      type: 'WEBPAGE_TRANSLATE_BATCH',
      url: 'https://site-one.example.org/story-a',
      title: 'Story A',
      items: [{ id: 'p1', text: 'They approached the bank.' }],
    });
    expect(customPromptRes2.ok).toBe(true);
    if (customPromptRes2.ok) {
      const data = customPromptRes2.data as {
        translations: Record<string, string>;
        cachedParagraphHits: number;
      };
      expect(data.translations.p1).toBe('他们朝岸边走去。');
      expect(data.cachedParagraphHits).toBe(0);
    }
    expect(capturedSystemPrompts).toHaveLength(5);
  });
});
