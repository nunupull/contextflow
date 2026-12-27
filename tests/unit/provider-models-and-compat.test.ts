import { afterEach, describe, expect, it } from 'vitest';
import {
  clearLearnedOpenAiCompatCapabilities,
  GeminiLlmProvider,
  isDeepSeekHybridThinkingModel,
  isOfficialOpenAiEndpoint,
  isOpenAiReasoningModel,
  isQwen3NonThinkingModel,
  OpenAiCompatLlmProvider,
} from '../../src/providers';
import { PRESET_LLM_PROFILES, SCHEMA_VERSION } from '../../src/shared/constants';
import type { LlmProfile } from '../../src/shared/types';
import { normalizeSettings } from '../../src/storage/settings';

function makeJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

afterEach(() => {
  clearLearnedOpenAiCompatCapabilities();
});

describe('Tier 1 (Worst): OpenAI max_completion_tokens & Self-Healing HTTP 400 Parameter Negotiation', () => {
  it('sends max_completion_tokens (never max_tokens) on Attempt 1 for OpenAI GPT-6/GPT-5/o-series and official OpenAI endpoints', async () => {
    const capturedBodies: Array<Record<string, unknown>> = [];
    const strictOpenAiFetch = (async (_url: RequestInfo | URL, init?: RequestInit) => {
      const parsed = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      capturedBodies.push(parsed);
      if ('max_tokens' in parsed) {
        return makeJsonResponse(
          {
            error: {
              message:
                "Unsupported parameter: 'max_tokens' is not supported with this model. Use 'max_completion_tokens' instead.",
            },
          },
          400,
        );
      }
      if (parsed.temperature !== undefined && parsed.temperature !== 1) {
        return makeJsonResponse(
          {
            error: {
              message: `Unsupported value: 'temperature' does not support ${String(parsed.temperature)} with this model. Only the default (1) value is supported.`,
            },
          },
          400,
        );
      }
      return makeJsonResponse({
        model: parsed.model,
        choices: [{ message: { content: 'OK' } }],
        usage: { prompt_tokens: 10, completion_tokens: 2 },
      });
    }) as typeof fetch;

    for (const model of ['gpt-6-luna', 'gpt-6.2-sol', 'gpt-6.3-astra', 'gpt-5.4-mini', 'o4-mini']) {
      const profile: LlmProfile = {
        id: 'openai',
        name: 'OpenAI',
        kind: 'openai-compatible',
        baseUrl: 'https://api.openai.com/v1',
        apiKey: 'mock-openai-token',
        model,
        supportsJsonMode: true,
      };
      const provider = new OpenAiCompatLlmProvider(profile, { fetchImpl: strictOpenAiFetch });
      const hc = await provider.healthCheck();
      expect(hc.ok).toBe(true);
    }

    // 全部 5 个模型均应一次直通（0 次 400 重试），严格携带 max_completion_tokens: 16 且不携带 temperature: 0
    // gpt-6-luna 与 gpt-5.4-mini 默认走 reasoning_effort: 'none'，其余强推理模型走 'low'
    expect(capturedBodies).toHaveLength(5);
    for (const body of capturedBodies) {
      expect(body.max_tokens).toBeUndefined();
      expect(body.max_completion_tokens).toBe(16);
      expect(body.temperature).toBeUndefined();
      expect(body.stream).toBe(true);
      const expectedEffort =
        body.model === 'gpt-6-luna' || body.model === 'gpt-5.4-mini' ? 'none' : 'low';
      expect(body.reasoning_effort).toBe(expectedEffort);
    }

    // 即使在 OpenAI 官方端点上手填非推理旧模型名（如 ft:gpt-4.1-mini），默认也走 max_completion_tokens
    expect(isOfficialOpenAiEndpoint('https://api.openai.com/v1', 'custom-llm')).toBe(true);
    expect(isOfficialOpenAiEndpoint('https://my-res.openai.azure.com/openai/v1', 'custom-llm')).toBe(true);
    expect(isOpenAiReasoningModel('gpt-6-luna')).toBe(true);
    expect(isOpenAiReasoningModel('gpt-6.3-astra')).toBe(true);
    expect(isOpenAiReasoningModel('openai/gpt-5.4-mini')).toBe(true);
    // Groq 开源权重 openai/gpt-oss-120b 不可误判为 OpenAI 闭源推理模型
    expect(isOpenAiReasoningModel('openai/gpt-oss-120b')).toBe(false);
    expect(isOpenAiReasoningModel('openai/gpt-oss-20b')).toBe(false);
  });

  it('self-heals an unprefixed custom proxy alias across max_tokens + temperature HTTP 400s and memoizes capabilities for 0-retry follow-ups', async () => {
    const requests: Array<Record<string, unknown>> = [];
    const proxyFetch = (async (_url: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      requests.push(body);
      if ('max_tokens' in body) {
        return makeJsonResponse(
          {
            error: {
              message:
                "Unsupported parameter: 'max_tokens' is not supported with this model. Use 'max_completion_tokens' instead.",
            },
          },
          400,
        );
      }
      if (body.temperature !== undefined && body.temperature !== 1) {
        return makeJsonResponse(
          {
            error: {
              message:
                "Unsupported value: 'temperature' does not support 0 with this model. Only the default (1) value is supported.",
            },
          },
          400,
        );
      }
      return makeJsonResponse({
        model: body.model,
        choices: [{ message: { content: 'OK' } }],
        usage: { prompt_tokens: 12, completion_tokens: 2 },
      });
    }) as typeof fetch;

    const customProfile: LlmProfile = {
      id: 'custom-llm',
      name: '自定义网关',
      kind: 'openai-compatible',
      baseUrl: 'https://gateway.example.com/v1',
      apiKey: 'mock-proxy-token',
      model: 'corp-default-translator',
      supportsJsonMode: true,
    };

    const provider = new OpenAiCompatLlmProvider(customProfile, { fetchImpl: proxyFetch });
    const hc = await provider.healthCheck();
    expect(hc.ok).toBe(true);
    // 第 1 次触发 max_tokens 400 -> 改 max_completion_tokens -> 第 2 次触发 temperature 400 -> 删 temperature -> 第 3 次成功
    expect(requests).toHaveLength(3);
    expect(requests[0].max_tokens).toBe(16);
    expect(requests[1].max_completion_tokens).toBe(16);
    expect(requests[1].max_tokens).toBeUndefined();
    expect(requests[2].max_completion_tokens).toBe(16);
    expect(requests[2].temperature).toBeUndefined();

    // 后续正式翻译直接命中能力缓存，1 次 HTTP 请求直通（零冗余 400 往返）
    requests.length = 0;
    const chatRes = await provider.chat({
      messages: [{ role: 'user', content: 'Hello world' }],
      maxTokens: 1024,
      temperature: 0.1,
      jsonMode: true,
    });
    expect(chatRes.content).toBe('OK');
    expect(requests).toHaveLength(1);
    expect(requests[0].max_completion_tokens).toBe(1024);
    expect(requests[0].max_tokens).toBeUndefined();
    expect(requests[0].temperature).toBeUndefined();
  });

  it('self-heals when a snapshot rejects reasoning_effort or when a legacy proxy rejects DeepSeek thinking/max_completion_tokens', async () => {
    const seen: Array<Record<string, unknown>> = [];
    const pickyFetch = (async (_url: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      seen.push(body);
      if ('reasoning_effort' in body) {
        return makeJsonResponse(
          { error: { message: "Unsupported parameter: 'reasoning_effort' is not supported with this model." } },
          400,
        );
      }
      if ('thinking' in body) {
        return makeJsonResponse(
          { error: { message: "Unrecognized request argument supplied: thinking" } },
          400,
        );
      }
      if ('max_completion_tokens' in body && body.model === 'gpt-5-local-vllm') {
        return makeJsonResponse(
          { error: { message: "Unknown field 'max_completion_tokens'" } },
          400,
        );
      }
      return makeJsonResponse({
        model: body.model,
        choices: [{ message: { content: 'OK' } }],
        usage: { prompt_tokens: 8, completion_tokens: 2 },
      });
    }) as typeof fetch;

    // 1) DeepSeek V4 Flash 默认附带 thinking: { type: 'disabled' }，若自建网关不支持则自动剥离并记住
    expect(isDeepSeekHybridThinkingModel('deepseek-flash')).toBe(true);
    expect(isDeepSeekHybridThinkingModel('deepseek-ai/DeepSeek-V4.1-Flash')).toBe(true);
    expect(isQwen3NonThinkingModel('Qwen/Qwen3.8-27B')).toBe(true);
    expect(isQwen3NonThinkingModel('qwen4:35b-a3b')).toBe(true);

    const dsProvider = new OpenAiCompatLlmProvider(
      {
        id: 'deepseek',
        name: 'DeepSeek',
        kind: 'openai-compatible',
        baseUrl: 'https://relay.example.com/v1',
        apiKey: 'mock-ds-token',
        model: 'deepseek-flash',
      },
      { fetchImpl: pickyFetch },
    );
    const dsRes = await dsProvider.healthCheck();
    expect(dsRes.ok).toBe(true);
    expect(seen[0].thinking).toEqual({ type: 'disabled' });
    expect(seen[1].thinking).toBeUndefined();

    // 2) 本地旧版 vLLM 托管名含 gpt-5 且同时拒绝 reasoning_effort 与 max_completion_tokens
    seen.length = 0;
    const vllmProvider = new OpenAiCompatLlmProvider(
      {
        id: 'custom-llm',
        name: 'Local vLLM',
        kind: 'openai-compatible',
        baseUrl: 'http://127.0.0.1:8000/v1',
        apiKey: '',
        model: 'gpt-5-local-vllm',
      },
      { fetchImpl: pickyFetch },
    );
    const vllmRes = await vllmProvider.healthCheck();
    expect(vllmRes.ok).toBe(true);
    expect(seen).toHaveLength(3);
    expect(seen[2].reasoning_effort).toBeUndefined();
    expect(seen[2].max_completion_tokens).toBeUndefined();
    expect(seen[2].max_tokens).toBe(16);
  });
});

describe('Tier 2 (Medium): Schema v1 -> v2 Upgrade Migration Safety', () => {
  it('refreshes stale persisted preset availableModels and upgrades untouched v1 defaults while preserving user API keys and custom model choices', () => {
    const legacyV1Stored = {
      schemaVersion: 1,
      llm: {
        activeProfileId: 'openai',
        profiles: [
          {
            id: 'deepseek',
            name: 'DeepSeek',
            kind: 'openai-compatible',
            baseUrl: 'https://api.deepseek.com/v1',
            apiKey: 'mock-user-deepseek-key',
            model: 'deepseek-chat',
            availableModels: ['deepseek-chat', 'deepseek-reasoner'],
          },
          {
            id: 'openai',
            name: 'OpenAI',
            kind: 'openai-compatible',
            baseUrl: 'https://api.openai.com/v1',
            apiKey: 'mock-user-openai-key',
            model: 'gpt-4.1-mini',
            availableModels: ['gpt-4.1-mini', 'gpt-4o-mini', 'gpt-5-mini'],
          },
          {
            id: 'gemini',
            name: 'Google Gemini',
            kind: 'gemini',
            baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
            apiKey: 'mock-user-gemini-key',
            model: 'gemini-2.5-flash-lite',
            availableModels: ['gemini-2.5-flash-lite', 'gemini-2.5-flash'],
          },
          {
            id: 'anthropic-claude',
            name: 'Anthropic Claude',
            kind: 'anthropic',
            baseUrl: 'https://api.anthropic.com/v1',
            apiKey: 'mock-user-claude-key',
            model: 'claude-haiku-4-5',
            availableModels: ['claude-haiku-4-5', 'claude-sonnet-4-5'],
          },
          {
            id: 'siliconflow',
            name: '硅基流动 SiliconFlow',
            kind: 'openai-compatible',
            baseUrl: 'https://api.siliconflow.cn/v1',
            apiKey: 'mock-user-sf-key',
            // 用户曾手动指定的非默认自定义模型应完整保留
            model: 'Qwen/Qwen3-32B',
            availableModels: ['deepseek-ai/DeepSeek-V3', 'Qwen/Qwen3-32B', 'Qwen/Qwen2.5-32B-Instruct'],
          },
          {
            id: 'ollama',
            name: 'Ollama (本地)',
            kind: 'openai-compatible',
            baseUrl: 'http://127.0.0.1:11434/v1',
            apiKey: '',
            model: 'qwen2.5:7b',
            availableModels: ['qwen2.5:7b', 'qwen3:8b', 'llama3.2:3b'],
          },
        ],
      },
      translation: {
        customGlossary: [{ source: 'ContextFlow', target: '语境流' }],
      },
    };

    const migrated = normalizeSettings(legacyV1Stored);
    expect(migrated.schemaVersion).toBe(SCHEMA_VERSION);
    expect(migrated.llm.activeProfileId).toBe('openai');
    expect(migrated.translation.customGlossary).toEqual([
      { source: 'ContextFlow', target: '语境流', keepOriginal: false },
    ]);

    const byId = new Map(migrated.llm.profiles.map((p) => [p.id, p]));
    expect(byId.get('deepseek')?.model).toBe('deepseek-flash');
    expect(byId.get('deepseek')?.apiKey).toBe('mock-user-deepseek-key');
    expect(byId.get('deepseek')?.availableModels).toEqual(['deepseek-flash', 'deepseek-v4-pro']);

    expect(byId.get('openai')?.model).toBe('gpt-6-luna');
    expect(byId.get('openai')?.apiKey).toBe('mock-user-openai-key');
    expect(byId.get('openai')?.availableModels).toContain('gpt-6.3-astra');
    expect(byId.get('openai')?.availableModels).not.toContain('gpt-4.1-mini');

    expect(byId.get('gemini')?.model).toBe('gemini-helium');
    expect(byId.get('gemini')?.apiKey).toBe('mock-user-gemini-key');
    expect(byId.get('anthropic-claude')?.model).toBe('claude-haiku-5-5');
    expect(byId.get('ollama')?.model).toBe('qwen3.5:9b');

    // 用户手动选过的新一代模型在升级中不受影响，同时推荐列表已刷新为最新版
    expect(byId.get('siliconflow')?.model).toBe('Qwen/Qwen3-32B');
    expect(byId.get('siliconflow')?.availableModels).toContain('deepseek-ai/DeepSeek-V4.1-Flash');

    // 升级到 v2 后，若用户显式再改回某个旧模型名，后续归一化不再覆盖用户主动选择
    const explicitOverride = normalizeSettings({
      ...migrated,
      llm: {
        ...migrated.llm,
        profiles: migrated.llm.profiles.map((p) =>
          p.id === 'openai' ? { ...p, model: 'gpt-4o-mini' } : p,
        ),
      },
    });
    expect(explicitOverride.llm.profiles.find((p) => p.id === 'openai')?.model).toBe('gpt-4o-mini');
  });
});

describe('Tier 3 (Best): Dec-2026 Preset Model Catalog & Gemini Helium/4 ThinkingConfig', () => {
  it('contains zero retired or GPT-4-era models in PRESET_LLM_PROFILES and maps Gemini Helium to thinkingLevel=minimal', async () => {
    const bannedLegacy = new Set([
      'deepseek-chat',
      'deepseek-reasoner',
      'gpt-4.1-mini',
      'gpt-4o-mini',
      'gemini-2.5-flash-lite',
      'claude-haiku-4-5',
      'claude-sonnet-4-5',
      'deepseek-ai/DeepSeek-V3',
      'Qwen/Qwen2.5-32B-Instruct',
      'qwen/qwen3-32b',
      'qwen2.5:7b',
      'llama3.2:3b',
    ]);

    for (const preset of PRESET_LLM_PROFILES) {
      expect(bannedLegacy.has(preset.model)).toBe(false);
      for (const m of preset.availableModels ?? []) {
        expect(bannedLegacy.has(m)).toBe(false);
      }
    }

    const geminiBodies: Array<Record<string, unknown>> = [];
    const geminiFetch = (async (_url: RequestInfo | URL, init?: RequestInit) => {
      const b = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      geminiBodies.push(b);
      return makeJsonResponse({
        candidates: [{ content: { parts: [{ text: 'OK' }] } }],
        usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 2 },
      });
    }) as typeof fetch;

    const gemini = new GeminiLlmProvider(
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

    const res = await gemini.healthCheck();
    expect(res.ok).toBe(true);
    expect(geminiBodies).toHaveLength(1);
    const genCfg = geminiBodies[0].generationConfig as Record<string, unknown>;
    expect(genCfg.maxOutputTokens).toBe(16);
    expect(genCfg.thinkingConfig).toEqual({ thinkingLevel: 'minimal' });
  });
});
