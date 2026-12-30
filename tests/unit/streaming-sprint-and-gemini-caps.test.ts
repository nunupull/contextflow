import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  computeAdaptiveBatchStep,
  extractCompletedJsonSlots,
  findSprintReconcileIds,
  translateParagraphBatch,
} from '../../src/core';
import {
  AnthropicLlmProvider,
  clearLearnedGeminiCapabilities,
  clearLearnedOpenAiCompatCapabilities,
  GeminiLlmProvider,
  OpenAiCompatLlmProvider,
  ProviderError,
} from '../../src/providers';
import {
  getRecommendedFastModel,
  isHeavyReasoningModel,
} from '../../src/shared/constants';
import type { LlmProfile, SemanticDigest } from '../../src/shared/types';

function makeJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function makeChunkedSseResponse(
  chunks: Array<string | Uint8Array>,
  delayBetweenChunksMs = 0,
): Response {
  const encoder = new TextEncoder();
  let idx = 0;
  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (idx >= chunks.length) {
        controller.close();
        return;
      }
      if (idx > 0 && delayBetweenChunksMs > 0) {
        await new Promise((r) => setTimeout(r, delayBetweenChunksMs));
      }
      const next = chunks[idx++];
      controller.enqueue(typeof next === 'string' ? encoder.encode(next) : next);
    },
  });
  return new Response(stream, {
    status: 200,
    headers: { 'Content-Type': 'text/event-stream; charset=utf-8' },
  });
}

afterEach(() => {
  clearLearnedGeminiCapabilities();
  clearLearnedOpenAiCompatCapabilities();
  vi.unstubAllGlobals();
});

describe('Tier 1 (Best/Standard): Incremental JSON Slot Extraction, Live SSE chatStream & Sprint Helpers', () => {
  it('extracts completed JSON slots incrementally while ignoring unclosed strings, escapes, think blocks, and nested metadata', () => {
    expect(extractCompletedJsonSlots('<think>reasoning still open {"1":"nope"}')).toEqual({});

    expect(
      extractCompletedJsonSlots(
        '<think>checked glossary</think>\n```json\n{"1":"第一段含 \\"引号\\" 与 <x1>链接</x1>","2":"第二段仍未闭',
      ),
    ).toEqual({
      '1': '第一段含 "引号" 与 <x1>链接</x1>',
    });

    expect(extractCompletedJsonSlots('{"1":"完成","2":"截断\\u4e')).toEqual({
      '1': '完成',
    });

    expect(
      extractCompletedJsonSlots(
        '{"meta":{"note":"ignore-me"},"translations":{"1":"\\u4e2d\\u6587<v1/>","2":"第二段\\n换行"}}',
      ),
    ).toEqual({
      '1': '中文<v1/>',
      '2': '第二段\n换行',
    });
  });

  it('streams paragraph slots incrementally across OpenAI, Gemini, and Anthropic chatStream adapters', async () => {
    // 1) OpenAI-compatible SSE streaming emits b0 before b1 arrives
    const openAiTimestamps: Array<{ ids: string[]; at: number }> = [];
    const openAiFetch = (async (_url: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      expect(body.stream).toBe(true);
      return makeChunkedSseResponse(
        [
          'data: {"model":"gpt-6-luna","choices":[{"delta":{"content":"{\\"1\\":\\"首段即刻上屏\\","}}]}\n\n',
          'data: {"model":"gpt-6-luna","choices":[{"delta":{"content":"\\"2\\":\\"次段紧随其后\\"}"}}],"usage":{"prompt_tokens":320,"completion_tokens":44,"prompt_tokens_details":{"cached_tokens":200}}}\n\n',
          'data: [DONE]\n\n',
        ],
        60,
      );
    }) as typeof fetch;

    const openAiAdapter = new OpenAiCompatLlmProvider(
      {
        id: 'openai',
        name: 'OpenAI',
        kind: 'openai-compatible',
        baseUrl: 'https://api.openai.com/v1',
        apiKey: 'mock-openai',
        model: 'gpt-6-luna',
      },
      { fetchImpl: openAiFetch },
    );

    const t0 = Date.now();
    const openAiOut = await translateParagraphBatch({
      adapter: openAiAdapter,
      items: [
        { id: 'b0', text: 'First paragraph.' },
        { id: 'b1', text: 'Second paragraph.' },
      ],
      targetLang: 'zh-CN',
      refineEnabled: true,
      expertId: 'general',
      onPartialTranslations: (partial) => {
        openAiTimestamps.push({ ids: Object.keys(partial), at: Date.now() - t0 });
      },
    });
    expect(openAiTimestamps.map((e) => e.ids)).toEqual([['b0'], ['b1']]);
    expect(openAiTimestamps[1].at - openAiTimestamps[0].at).toBeGreaterThanOrEqual(35);
    expect(openAiOut.translations).toEqual({ b0: '首段即刻上屏', b1: '次段紧随其后' });
    expect(openAiOut.cachedTokens).toBe(200);

    // 2) Gemini SSE streaming filters part.thought === true and emits slots live
    const geminiPartials: Array<Record<string, string>> = [];
    const geminiFetch = (async (url: RequestInfo | URL) => {
      expect(String(url)).toContain(':streamGenerateContent?alt=sse');
      return makeChunkedSseResponse(
        [
          'data: {"candidates":[{"content":{"parts":[{"text":"internal plan","thought":true},{"text":"{\\"1\\":\\"Gemini首段\\","}]}}]}\n\n',
          'data: {"candidates":[{"content":{"parts":[{"text":"\\"2\\":\\"Gemini次段\\"}"}]}}],"usageMetadata":{"promptTokenCount":280,"candidatesTokenCount":36,"cachedContentTokenCount":120}}\n\n',
        ],
        40,
      );
    }) as typeof fetch;

    const geminiAdapter = new GeminiLlmProvider(
      {
        id: 'gemini',
        name: 'Google Gemini',
        kind: 'gemini',
        baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
        apiKey: 'mock-gemini',
        model: 'gemini-helium',
        thinkingBudget: 0,
      },
      { fetchImpl: geminiFetch },
    );

    const geminiOut = await translateParagraphBatch({
      adapter: geminiAdapter,
      items: [
        { id: 'g0', text: 'Alpha' },
        { id: 'g1', text: 'Beta' },
      ],
      targetLang: 'zh-CN',
      refineEnabled: true,
      expertId: 'general',
      onPartialTranslations: (p) => geminiPartials.push(p),
    });
    expect(geminiPartials).toEqual([{ g0: 'Gemini首段' }, { g1: 'Gemini次段' }]);
    expect(geminiOut.cachedTokens).toBe(120);

    // 3) Anthropic SSE streaming emits content_block_delta slots live and captures cache_read_input_tokens
    const claudePartials: Array<Record<string, string>> = [];
    const claudeFetch = (async (_url: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      expect(body.stream).toBe(true);
      return makeChunkedSseResponse(
        [
          'event: message_start\ndata: {"type":"message_start","message":{"model":"claude-haiku-5-5","usage":{"input_tokens":50,"cache_read_input_tokens":400}}}\n\n',
          'event: content_block_delta\ndata: {"type":"content_block_delta","delta":{"type":"text_delta","text":"{\\"1\\":\\"Claude首段\\","}}\n\n',
          'event: content_block_delta\ndata: {"type":"content_block_delta","delta":{"type":"text_delta","text":"\\"2\\":\\"Claude次段\\"}"}}\n\n',
          'event: message_delta\ndata: {"type":"message_delta","usage":{"output_tokens":38}}\n\n',
        ],
        25,
      );
    }) as typeof fetch;

    const claudeAdapter = new AnthropicLlmProvider(
      {
        id: 'anthropic-claude',
        name: 'Anthropic Claude',
        kind: 'anthropic',
        baseUrl: 'https://api.anthropic.com/v1',
        apiKey: 'mock-claude',
        model: 'claude-haiku-5-5',
      },
      { fetchImpl: claudeFetch },
    );

    const claudeOut = await translateParagraphBatch({
      adapter: claudeAdapter,
      items: [
        { id: 'c0', text: 'One' },
        { id: 'c1', text: 'Two' },
      ],
      targetLang: 'zh-CN',
      refineEnabled: true,
      expertId: 'general',
      onPartialTranslations: (p) => claudePartials.push(p),
    });
    expect(claudePartials).toEqual([{ c0: 'Claude首段' }, { c1: 'Claude次段' }]);
    expect(claudeOut.cachedTokens).toBe(400);
    expect(claudeOut.outputTokens).toBe(38);
  });

  it('computes adaptive prose ramp 3->5->8, isolates glossary sprint conflicts, and classifies heavy reasoning models', () => {
    const proseEntries = Array.from({ length: 20 }, (_, i) => ({
      maskedText: `Long prose paragraph number ${i} with enough words to exceed thirty-six characters easily.`,
    }));
    expect(computeAdaptiveBatchStep(proseEntries, 0, 0, 8)).toBe(3);
    expect(computeAdaptiveBatchStep(proseEntries, 3, 1, 8)).toBe(5);
    expect(computeAdaptiveBatchStep(proseEntries, 8, 2, 8)).toBe(8);

    const shortUiEntries = Array.from({ length: 20 }, (_, i) => ({ maskedText: `Tab ${i}` }));
    expect(computeAdaptiveBatchStep(shortUiEntries, 0, 0, 8)).toBe(16);

    const digest: SemanticDigest = {
      expertId: 'humanities-essay',
      domainBadge: '人文社科',
      confidence: 0.95,
      globalSummary: '摘要',
      styleRegister: '随笔',
      glossary: [{ source: 'agency', target: '主体能动性' }],
      generatedBy: 'llm',
      createdAt: Date.now(),
    };
    const partialConflicts = findSprintReconcileIds({
      sprintItems: [
        { id: 'p1', plainText: 'Distributed agency shapes modern life.' },
        { id: 'p2', plainText: 'Clean prose without any locked glossary term.' },
      ],
      heuristicExpertId: 'humanities-essay',
      digest,
    });
    expect([...partialConflicts]).toEqual(['p1']);

    const expertChangeConflicts = findSprintReconcileIds({
      sprintItems: [
        { id: 'p1', plainText: 'Paragraph one.' },
        { id: 'p2', plainText: 'Paragraph two.' },
      ],
      heuristicExpertId: 'general',
      digest,
    });
    expect([...expertChangeConflicts]).toEqual(['p1', 'p2']);

    expect(isHeavyReasoningModel('gpt-6.3-astra')).toBe(true);
    expect(isHeavyReasoningModel('gemini-4-carbon')).toBe(true);
    expect(isHeavyReasoningModel('gemini-2.5-pro')).toBe(true);
    expect(isHeavyReasoningModel('deepseek-v4-pro')).toBe(true);
    expect(isHeavyReasoningModel('gpt-6-luna')).toBe(false);
    expect(isHeavyReasoningModel('gemini-helium')).toBe(false);
    expect(isHeavyReasoningModel('deepseek-flash')).toBe(false);
    expect(getRecommendedFastModel('openai')).toBe('gpt-6-luna');
    expect(getRecommendedFastModel('gemini')).toBe('gemini-helium');
  });
});

describe('Tier 2 (Realistic 200ms-VPN Scaled Benchmark): Serial Preflight+NonStream vs Parallel Sprint+SSE First-Paragraph Latency', () => {
  it(
    'delivers >= 6x Time-To-First-Paragraph speedup under realistic 200ms-VPN proportions (1:20 scaled)',
    async () => {
      const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
      // 1:20 scaled model of real Google/OpenAI translation over 200ms VPN:
      // 1 RTT = 10ms (200ms real), Pre-Flight gen = 140ms (2.8s real),
      // Non-streaming 8-paragraph batch = 10ms RTT + 320ms (6.6s real) -> ~480ms total before Paragraph #1!
      // Candidate: 20ms cache-window + Parallel 3-paragraph SSE batch where Paragraph #1 closes in 10ms RTT + 18ms -> ~50ms total!
      const simFetch = (async (_url: RequestInfo | URL, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
        await sleep(10);
        if (body.stream === true) {
          return makeChunkedSseResponse(
            [
              'data: {"model":"gpt-6-luna","choices":[{"delta":{"content":"{\\"1\\":\\"第一段译文\\","}}]}\n\n',
              'data: {"model":"gpt-6-luna","choices":[{"delta":{"content":"\\"2\\":\\"第二段译文\\","}}]}\n\n',
              'data: {"model":"gpt-6-luna","choices":[{"delta":{"content":"\\"3\\":\\"第三段译文\\"}"}}]}\n\n',
              'data: [DONE]\n\n',
            ],
            24,
          );
        }
        const userText = String((body.messages as Array<{ content: string }>)?.[1]?.content ?? '');
        if (userText.includes('PREFLIGHT')) {
          await sleep(140);
          return makeJsonResponse({ choices: [{ message: { content: '{}' } }] });
        }
        await sleep(320);
        return makeJsonResponse({
          choices: [{ message: { content: '{"1":"第一段译文","2":"第二段译文"}' } }],
        });
      }) as typeof fetch;

      const profile: LlmProfile = {
        id: 'openai',
        name: 'OpenAI',
        kind: 'openai-compatible',
        baseUrl: 'https://api.openai.com/v1',
        apiKey: 'mock-key',
        model: 'gpt-6-luna',
      };
      const adapter = new OpenAiCompatLlmProvider(profile, { fetchImpl: simFetch });

      const baselineSamples: number[] = [];
      const candidateSamples: number[] = [];

      for (let i = 0; i < 6; i++) {
        // Baseline: serial preflight + non-streaming full 8-paragraph batch
        const b0 = performance.now();
        await adapter.chat({
          messages: [
            { role: 'system', content: 'preflight' },
            { role: 'user', content: 'PREFLIGHT' },
          ],
        });
        await adapter.chat({
          messages: [
            { role: 'system', content: 'batch' },
            { role: 'user', content: 'BATCH8' },
          ],
        });
        baselineSamples.push(performance.now() - b0);

        // Candidate: 20ms cache window -> parallel SSE sprint -> measure exact ms when Paragraph #1 appears
        const c0 = performance.now();
        const pfPromise = adapter.chat({
          messages: [
            { role: 'system', content: 'preflight' },
            { role: 'user', content: 'PREFLIGHT' },
          ],
        });
        await Promise.race([pfPromise, sleep(20)]);
        let firstParaMs = 0;
        const sprintPromise = translateParagraphBatch({
          adapter,
          items: [
            { id: 'p1', text: 'First paragraph text' },
            { id: 'p2', text: 'Second paragraph text' },
            { id: 'p3', text: 'Third paragraph text' },
          ],
          targetLang: 'zh-CN',
          refineEnabled: false,
          expertId: 'general',
          onPartialTranslations: (delta) => {
            if (delta.p1 && firstParaMs === 0) {
              firstParaMs = performance.now() - c0;
            }
          },
        });
        await Promise.all([pfPromise, sprintPromise]);
        expect(firstParaMs).toBeGreaterThan(0);
        candidateSamples.push(firstParaMs);
      }

      const median = (arr: number[]) => [...arr].sort((a, b) => a - b)[Math.floor(arr.length / 2)];
      const speedup = median(baselineSamples) / median(candidateSamples);
      expect(speedup).toBeGreaterThanOrEqual(6.0);
    },
    15_000,
  );
});

describe('Tier 3 (Worst/Adversarial Fault Injection): Gemini 400 Escalation, MV3 Storage Persistence & Corrupt/Split SSE', () => {
  it('escalates Gemini thinkingLevel minimal -> low (never jumping straight to unbounded HIGH) and persists cf_learned_gemini_caps_v1 without leaking API keys', async () => {
    const storageBacking: Record<string, unknown> = {};
    vi.stubGlobal('chrome', {
      storage: {
        local: {
          get: async (key: string) => ({ [key]: storageBacking[key] }),
          set: async (obj: Record<string, unknown>) => {
            Object.assign(storageBacking, obj);
          },
          remove: async (key: string) => {
            delete storageBacking[key];
          },
        },
      },
    });

    const sentConfigs: Array<unknown> = [];
    const strictGeminiFetch = (async (_url: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as {
        generationConfig?: { thinkingConfig?: Record<string, unknown> };
      };
      const tc = body.generationConfig?.thinkingConfig;
      sentConfigs.push(tc);
      if (tc?.thinkingLevel === 'minimal') {
        return makeJsonResponse(
          { error: { message: "thinkingLevel 'minimal' is not supported for this snapshot" } },
          400,
        );
      }
      return makeChunkedSseResponse([
        'data: {"candidates":[{"content":{"parts":[{"text":"{\\"1\\":\\"成功\\"}"}]}}]}\n\n',
      ]);
    }) as typeof fetch;

    const profile: LlmProfile = {
      id: 'gemini',
      name: 'Google Gemini',
      kind: 'gemini',
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta?key=secret-gemini-query',
      apiKey: 'mock-secret-gemini-api-key',
      model: 'gemini-helium',
      thinkingBudget: 0,
    };

    const g1 = new GeminiLlmProvider(profile, { fetchImpl: strictGeminiFetch });
    const res1 = await g1.chatStream({
      messages: [{ role: 'user', content: 'hi' }],
    });
    expect(res1.content).toBe('{"1":"成功"}');
    expect(sentConfigs).toEqual([{ thinkingLevel: 'minimal' }, { thinkingLevel: 'low' }]);

    // 确保持久化缓存零密钥、零查询参数泄漏
    const dumped = JSON.stringify(storageBacking);
    expect(dumped).not.toContain('mock-secret-gemini-api-key');
    expect(dumped).not.toContain('secret-gemini-query');
    expect(dumped).toContain('generativelanguage.googleapis.com/v1beta::gemini-helium');
    expect(dumped).toContain('level-low');

    // 模拟 MV3 Service Worker 休眠重启清空内存，仅保留 chrome.storage.local
    clearLearnedGeminiCapabilities({ preserveStorage: true });
    sentConfigs.length = 0;

    const g2 = new GeminiLlmProvider(profile, { fetchImpl: strictGeminiFetch });
    await g2.chatStream({ messages: [{ role: 'user', content: 'hi again' }] });
    // 重启后首次请求即直发 thinkingLevel: 'low'，0 次 400 往返！
    expect(sentConfigs).toEqual([{ thinkingLevel: 'low' }]);
  });

  it('starts gemini-2.5-pro at thinkingBudget 128 (never 0), handles multi-byte split UTF-8 SSE frames, and rejects inline HTTP 200 SSE errors', async () => {
    const proConfigs: Array<unknown> = [];
    const encoder = new TextEncoder();
    const fullFrameBytes = encoder.encode(
      'data: {"candidates":[{"content":{"parts":[{"text":"{\\"1\\":\\"中文无乱码\\"}"}]}}]}\n\n',
    );
    // 故意在多字节中文 UTF-8 字节中间切开 TCP 包！
    const splitAt = fullFrameBytes.indexOf(0xe4) + 1;
    expect(splitAt).toBeGreaterThan(10);

    const proFetch = (async (_url: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as {
        generationConfig?: { thinkingConfig?: Record<string, unknown> };
      };
      proConfigs.push(body.generationConfig?.thinkingConfig);
      return makeChunkedSseResponse([
        fullFrameBytes.slice(0, splitAt),
        fullFrameBytes.slice(splitAt),
      ]);
    }) as typeof fetch;

    const proProvider = new GeminiLlmProvider(
      {
        id: 'gemini',
        name: 'Google Gemini',
        kind: 'gemini',
        baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
        apiKey: 'mock-gemini',
        model: 'gemini-2.5-pro',
        thinkingBudget: 0,
      },
      { fetchImpl: proFetch },
    );

    const res = await proProvider.chatStream({ messages: [{ role: 'user', content: 'test' }] });
    expect(proConfigs).toEqual([{ thinkingBudget: 128 }]);
    expect(res.content).toBe('{"1":"中文无乱码"}');

    // Inline HTTP 200 SSE error must reject with ProviderError
    const errProvider = new GeminiLlmProvider(
      {
        id: 'gemini',
        name: 'Google Gemini',
        kind: 'gemini',
        baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
        apiKey: 'mock-gemini',
        model: 'gemini-helium',
        thinkingBudget: 0,
      },
      {
        fetchImpl: (async () =>
          makeChunkedSseResponse([
            'data: {"error":{"code":429,"message":"RESOURCE_EXHAUSTED quota limit"}}\n\n',
          ])) as typeof fetch,
      },
    );
    let caughtErr: unknown;
    try {
      await errProvider.chatStream({ messages: [{ role: 'user', content: 'quota fail' }] });
    } catch (e) {
      caughtErr = e;
    }
    expect(caughtErr).toBeInstanceOf(ProviderError);
    expect((caughtErr as ProviderError).detail).toContain('RESOURCE_EXHAUSTED');
  });
});
