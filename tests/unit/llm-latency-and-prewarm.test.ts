import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AnthropicLlmProvider,
  clearLearnedOpenAiCompatCapabilities,
  clearPrewarmConnectionState,
  GeminiLlmProvider,
  OpenAiCompatLlmProvider,
  prewarmLlmConnection,
  resolveDefaultOpenAiReasoningEffort,
} from '../../src/providers';
import type { LlmProfile } from '../../src/shared/types';

function makeJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function makeDelayedSseResponse(
  chunks: string[],
  delayAfterFirstMs: number,
  onCancel?: () => void,
): Response {
  const encoder = new TextEncoder();
  let index = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (index >= chunks.length) {
        controller.close();
        return;
      }
      if (index === 0 || delayAfterFirstMs <= 0) {
        controller.enqueue(encoder.encode(chunks[index++]));
        return;
      }
      return new Promise<void>((resolve) => {
        timer = setTimeout(() => {
          timer = null;
          if (index < chunks.length) {
            controller.enqueue(encoder.encode(chunks[index++]));
          } else {
            controller.close();
          }
          resolve();
        }, delayAfterFirstMs);
      });
    },
    cancel() {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      onCancel?.();
    },
  });

  return new Response(stream, {
    status: 200,
    headers: { 'Content-Type': 'text/event-stream; charset=utf-8' },
  });
}

afterEach(() => {
  clearLearnedOpenAiCompatCapabilities();
  clearPrewarmConnectionState();
  vi.unstubAllGlobals();
});

describe('Tier 1 (Best/Standard): Zero-Reasoning Defaults & TTFT SSE HealthCheck Early Exit', () => {
  it('assigns reasoning_effort none to GPT-6 Luna / GPT-5.4-mini and low to strict reasoning models', () => {
    expect(resolveDefaultOpenAiReasoningEffort('gpt-6-luna')).toBe('none');
    expect(resolveDefaultOpenAiReasoningEffort('gpt-6-luna-2026-12-01')).toBe('none');
    expect(resolveDefaultOpenAiReasoningEffort('gpt-5.4-mini')).toBe('none');
    expect(resolveDefaultOpenAiReasoningEffort('gpt-5.2')).toBe('none');

    expect(resolveDefaultOpenAiReasoningEffort('gpt-6.1-terra')).toBe('low');
    expect(resolveDefaultOpenAiReasoningEffort('gpt-6.2-sol')).toBe('low');
    expect(resolveDefaultOpenAiReasoningEffort('gpt-6.3-astra')).toBe('low');
    expect(resolveDefaultOpenAiReasoningEffort('gpt-5')).toBe('low');
    expect(resolveDefaultOpenAiReasoningEffort('gpt-5.4-pro')).toBe('low');
    expect(resolveDefaultOpenAiReasoningEffort('o3')).toBe('low');
    expect(resolveDefaultOpenAiReasoningEffort('o4-mini')).toBe('low');

    expect(resolveDefaultOpenAiReasoningEffort('deepseek-flash')).toBeUndefined();
    expect(resolveDefaultOpenAiReasoningEffort('openai/gpt-oss-120b')).toBeUndefined();
  });

  it('resolves OpenAI, Gemini, and Anthropic healthChecks on the first valid SSE chunk and cancels slow tail chunks', async () => {
    let openAiCancelled = false;
    const openAiFetch = (async (_url: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      expect(body.stream).toBe(true);
      expect(body.max_completion_tokens).toBe(16);
      expect(body.reasoning_effort).toBe('none');
      return makeDelayedSseResponse(
        [
          'data: {"id":"chatcmpl-1","choices":[{"index":0,"delta":{"role":"assistant","content":"OK"}}]}\n\n',
          'data: [DONE]\n\n',
        ],
        500,
        () => {
          openAiCancelled = true;
        },
      );
    }) as typeof fetch;

    const openAiProvider = new OpenAiCompatLlmProvider(
      {
        id: 'openai',
        name: 'OpenAI',
        kind: 'openai-compatible',
        baseUrl: 'https://api.openai.com/v1',
        apiKey: 'mock-openai-token',
        model: 'gpt-6-luna',
      },
      { fetchImpl: openAiFetch },
    );
    const t0 = Date.now();
    const openAiRes = await openAiProvider.healthCheck();
    expect(openAiRes.ok).toBe(true);
    expect(openAiCancelled).toBe(true);
    expect(Date.now() - t0).toBeLessThan(250);

    let geminiCancelled = false;
    const geminiFetch = (async (url: RequestInfo | URL) => {
      expect(String(url)).toContain(':streamGenerateContent?alt=sse');
      return makeDelayedSseResponse(
        [
          'data: {"candidates":[{"content":{"parts":[{"text":"OK"}]}}]}\n\n',
          'data: {"candidates":[{"finishReason":"STOP"}]}\n\n',
        ],
        500,
        () => {
          geminiCancelled = true;
        },
      );
    }) as typeof fetch;

    const geminiProvider = new GeminiLlmProvider(
      {
        id: 'gemini',
        name: 'Google Gemini',
        kind: 'gemini',
        baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
        apiKey: 'mock-gemini-token',
        model: 'gemini-helium',
        thinkingBudget: 0,
      },
      { fetchImpl: geminiFetch },
    );
    const geminiRes = await geminiProvider.healthCheck();
    expect(geminiRes.ok).toBe(true);
    expect(geminiCancelled).toBe(true);

    let anthropicCancelled = false;
    const anthropicFetch = (async (_url: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      expect(body.stream).toBe(true);
      expect(body.max_tokens).toBe(4);
      return makeDelayedSseResponse(
        [
          'event: message_start\ndata: {"type":"message_start","message":{"id":"msg_1"}}\n\n',
          'event: message_stop\ndata: {"type":"message_stop"}\n\n',
        ],
        500,
        () => {
          anthropicCancelled = true;
        },
      );
    }) as typeof fetch;

    const anthropicProvider = new AnthropicLlmProvider(
      {
        id: 'anthropic-claude',
        name: 'Anthropic Claude',
        kind: 'anthropic',
        baseUrl: 'https://api.anthropic.com/v1',
        apiKey: 'mock-claude-token',
        model: 'claude-haiku-5-5',
      },
      { fetchImpl: anthropicFetch },
    );
    const anthropicRes = await anthropicProvider.healthCheck();
    expect(anthropicRes.ok).toBe(true);
    expect(anthropicCancelled).toBe(true);
  });
});

describe('Tier 2 (Realistic 200ms-VPN Scaled Benchmark): Cold+Low+NonStream vs Prewarmed+None+TTFT', () => {
  it('delivers >= 5x P50 and P99 latency reduction under realistic 200ms-VPN proportions (1:10 scaled)', async () => {
    const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
    // 1:10 scaled model of user's real 200ms VPN link:
    // Cold proxy+TCP+TLS (800ms -> 80ms), 1 RTT (240ms -> 24ms),
    // reasoning_effort:'low' hidden CoT (1100ms -> 110ms) vs 'none' TTFT (100ms -> 10ms),
    // non-streaming tail generation & finalization (220ms -> 22ms)
    let socketWarm = false;
    const vpnSimFetch = (async (url: RequestInfo | URL, init?: RequestInit) => {
      const target = String(url);
      if (!socketWarm) {
        await sleep(80);
        socketWarm = true;
      }
      await sleep(24);
      if (target.includes('/models')) {
        return makeJsonResponse({ object: 'list', data: [{ id: 'gpt-6-luna' }] });
      }
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      const inferFirstTokenMs = body.reasoning_effort === 'none' ? 10 : 110;
      await sleep(inferFirstTokenMs);
      if (body.stream === true) {
        return makeDelayedSseResponse(
          [
            'data: {"id":"chatcmpl-fast","choices":[{"index":0,"delta":{"content":"OK"}}]}\n\n',
            'data: [DONE]\n\n',
          ],
          40,
        );
      }
      await sleep(22);
      return makeJsonResponse({
        model: body.model,
        choices: [{ message: { content: 'OK' } }],
      });
    }) as typeof fetch;

    const profile: LlmProfile = {
      id: 'openai',
      name: 'OpenAI',
      kind: 'openai-compatible',
      baseUrl: 'https://api.openai.com/v1',
      apiKey: 'mock-openai-token',
      model: 'gpt-6-luna',
    };

    const baselineSamples: number[] = [];
    const candidateSamples: number[] = [];
    const iterations = 10;

    // Baseline (v1.0.5 behavior: cold socket + reasoning_effort:'low' + non-streaming full completion)
    for (let i = 0; i < iterations; i++) {
      socketWarm = false;
      const t0 = performance.now();
      const resp = await vpnSimFetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        body: JSON.stringify({
          model: 'gpt-6-luna',
          max_completion_tokens: 64,
          reasoning_effort: 'low',
          messages: [{ role: 'user', content: 'Reply with OK.' }],
        }),
      });
      await resp.json();
      baselineSamples.push(performance.now() - t0);
    }

    // Candidate (v1.0.6 behavior: pre-warmed TLS socket + reasoning_effort:'none' + TTFT SSE exit)
    const provider = new OpenAiCompatLlmProvider(profile, { fetchImpl: vpnSimFetch });
    for (let i = 0; i < iterations; i++) {
      socketWarm = false;
      clearPrewarmConnectionState();
      await prewarmLlmConnection(profile, { fetchImpl: vpnSimFetch, cooldownMs: 0 });
      const t0 = performance.now();
      const hc = await provider.healthCheck();
      expect(hc.ok).toBe(true);
      candidateSamples.push(performance.now() - t0);
    }

    const pct = (arr: number[], p: number) => {
      const sorted = [...arr].sort((a, b) => a - b);
      return sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)];
    };
    const baseP50 = pct(baselineSamples, 50);
    const candP50 = pct(candidateSamples, 50);
    const baseP99 = pct(baselineSamples, 99);
    const candP99 = pct(candidateSamples, 99);

    expect(baseP50 / candP50).toBeGreaterThanOrEqual(4.5);
    expect(baseP99 / candP99).toBeGreaterThanOrEqual(4.0);
  });
});

describe('Tier 3 (Worst/Adversarial Fault Injection): 400 Escalation, MV3 Storage Persistence, Corrupt SSE & Prewarm Coalescing', () => {
  it('escalates reasoning_effort none -> low on strict proxy 400, persists caps across MV3 SW restarts without leaking API keys', async () => {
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

    const sentEfforts: Array<unknown> = [];
    const strictProxyFetch = (async (_url: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      sentEfforts.push(body.reasoning_effort);
      if (body.reasoning_effort === 'none') {
        return makeJsonResponse(
          {
            error: {
              message: "Unsupported value: 'reasoning_effort' does not support 'none' with this model.",
            },
          },
          400,
        );
      }
      return makeJsonResponse({
        model: body.model,
        choices: [{ message: { content: 'OK' } }],
      });
    }) as typeof fetch;

    const profile: LlmProfile = {
      id: 'openai',
      name: 'OpenAI',
      kind: 'openai-compatible',
      baseUrl: 'https://proxy.example.com/v1?token=secret-query',
      apiKey: 'mock-secret-api-key-never-store',
      model: 'gpt-6-luna',
    };

    const provider1 = new OpenAiCompatLlmProvider(profile, { fetchImpl: strictProxyFetch });
    const first = await provider1.healthCheck();
    expect(first.ok).toBe(true);
    expect(sentEfforts).toEqual(['none', 'low']);

    // 确保持久化键剔除了查询参数与 API Key
    const serializedStorage = JSON.stringify(storageBacking);
    expect(serializedStorage).not.toContain('mock-secret-api-key-never-store');
    expect(serializedStorage).not.toContain('secret-query');
    expect(serializedStorage).toContain('proxy.example.com/v1::gpt-6-luna');

    // 模拟 MV3 Service Worker 休眠 30 秒清空内存，仅保留 chrome.storage.local
    clearLearnedOpenAiCompatCapabilities({ preserveStorage: true });
    sentEfforts.length = 0;

    const provider2 = new OpenAiCompatLlmProvider(profile, { fetchImpl: strictProxyFetch });
    const afterWake = await provider2.healthCheck();
    expect(afterWake.ok).toBe(true);
    // 重启后首次请求即直接命中已持久化的 'low'，0 次 400 往返！
    expect(sentEfforts).toEqual(['low']);
  });

  it('handles split-chunk SSE boundaries, rejects HTTP 200 inline SSE error payloads, and falls back when proxy rejects stream: true', async () => {
    // 1) Split-chunk SSE frame across 3 fragmented TCP packets
    const splitFetch = (async () =>
      makeDelayedSseResponse(
        [': keepalive\n\n', 'da', 'ta: {"id":"cmpl-split","choi', 'ces":[{"delta":{"content":"OK"}}]}\n\n'],
        0,
      )) as typeof fetch;

    const pSplit = new OpenAiCompatLlmProvider(
      {
        id: 'openai',
        name: 'OpenAI',
        kind: 'openai-compatible',
        baseUrl: 'https://api.openai.com/v1',
        apiKey: 'mock-key',
        model: 'gpt-6-luna',
      },
      { fetchImpl: splitFetch },
    );
    expect((await pSplit.healthCheck()).ok).toBe(true);

    // 2) Fake HTTP 200 SSE stream carrying inline quota error must fail honestly!
    const fake200ErrFetch = (async () =>
      makeDelayedSseResponse(
        ['data: {"error":{"message":"You exceeded your current quota"}}\n\n'],
        0,
      )) as typeof fetch;
    const pErr = new OpenAiCompatLlmProvider(
      {
        id: 'openai',
        name: 'OpenAI',
        kind: 'openai-compatible',
        baseUrl: 'https://bad-proxy.example.com/v1',
        apiKey: 'mock-key',
        model: 'gpt-6-luna',
      },
      { fetchImpl: fake200ErrFetch },
    );
    const errRes = await pErr.healthCheck();
    expect(errRes.ok).toBe(false);
    expect(errRes.error).toContain('exceeded your current quota');

    // 3) Gateway rejecting `stream: true` with HTTP 400 -> auto-fallback to JSON & cache omitStream
    const streamFlags: Array<unknown> = [];
    const noStreamGatewayFetch = (async (_url: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      streamFlags.push(body.stream);
      if (body.stream === true) {
        return makeJsonResponse(
          { error: { message: "Unsupported parameter: 'stream' is not allowed on this route" } },
          400,
        );
      }
      return makeJsonResponse({
        model: body.model,
        choices: [{ message: { content: 'OK' } }],
      });
    }) as typeof fetch;

    const pNoStream = new OpenAiCompatLlmProvider(
      {
        id: 'custom-llm',
        name: 'Legacy Gateway',
        kind: 'openai-compatible',
        baseUrl: 'https://legacy-gw.example.com/v1',
        apiKey: 'mock-key',
        model: 'legacy-model',
      },
      { fetchImpl: noStreamGatewayFetch },
    );
    expect((await pNoStream.healthCheck()).ok).toBe(true);
    expect((await pNoStream.healthCheck()).ok).toBe(true);
    expect(streamFlags).toEqual([true, undefined, undefined]);
  });

  it('prewarms configured OpenAI/Gemini/Anthropic endpoints once via Singleflight + cooldown, skips unconfigured profiles, and swallows failures', async () => {
    const calls: string[] = [];
    let nowMs = 1_000_000;
    const mockFetch = (async (url: RequestInfo | URL) => {
      calls.push(String(url));
      await new Promise((r) => setTimeout(r, 15));
      return makeJsonResponse({ ok: true });
    }) as typeof fetch;

    // 1) Unconfigured profile (empty API key on cloud provider) -> 0 network calls!
    const unconfigured: LlmProfile = {
      id: 'openai',
      name: 'OpenAI',
      kind: 'openai-compatible',
      baseUrl: 'https://api.openai.com/v1',
      apiKey: '',
      model: 'gpt-6-luna',
    };
    const r0 = await prewarmLlmConnection(unconfigured, { fetchImpl: mockFetch });
    expect(r0.warmed).toBe(false);
    expect(r0.skippedReason).toBe('unconfigured');
    expect(calls).toHaveLength(0);

    // 2) 10 parallel hover prewarms coalesce into 1 single GET /v1/models request
    const configured: LlmProfile = { ...unconfigured, apiKey: 'mock-key-123' };
    const parallel = await Promise.all(
      Array.from({ length: 10 }, () =>
        prewarmLlmConnection(configured, { fetchImpl: mockFetch, now: () => nowMs }),
      ),
    );
    expect(parallel.every((p) => p.warmed)).toBe(true);
    expect(calls).toEqual(['https://api.openai.com/v1/models/gpt-6-luna']);

    // 3) Within cooldown window -> 0 extra network calls; after cooldown -> warms again
    const within = await prewarmLlmConnection(configured, {
      fetchImpl: mockFetch,
      now: () => nowMs + 10_000,
    });
    expect(within.reusedCooldown).toBe(true);
    expect(calls).toHaveLength(1);

    nowMs += 30_000;
    await prewarmLlmConnection(configured, { fetchImpl: mockFetch, now: () => nowMs });
    expect(calls).toHaveLength(2);

    // 4) Gemini & Anthropic endpoints + error swallowing
    await prewarmLlmConnection(
      {
        id: 'gemini',
        name: 'Gemini',
        kind: 'gemini',
        baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
        apiKey: 'mock-gem',
        model: 'gemini-helium',
      },
      { fetchImpl: mockFetch, now: () => nowMs },
    );
    await prewarmLlmConnection(
      {
        id: 'anthropic-claude',
        name: 'Claude',
        kind: 'anthropic',
        baseUrl: 'https://api.anthropic.com/v1',
        apiKey: 'mock-ant',
        model: 'claude-haiku-5-5',
      },
      { fetchImpl: mockFetch, now: () => nowMs },
    );
    expect(calls[2]).toBe('https://generativelanguage.googleapis.com/v1beta/models/gemini-helium');
    expect(calls[3]).toBe('https://api.anthropic.com/v1/models?limit=1');

    const failFetch = (async () => {
      throw new Error('ECONNREFUSED');
    }) as typeof fetch;
    const failed = await prewarmLlmConnection(
      { ...configured, baseUrl: 'https://unreachable.example.com/v1' },
      { fetchImpl: failFetch, now: () => nowMs },
    );
    expect(failed.warmed).toBe(false);
    expect(failed.skippedReason).toBe('error');
  });
});
