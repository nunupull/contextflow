// ============================================================
// ContextFlow AI 网页精翻 — Google Gemini 原生 API 适配器
// POST /v1beta/models/{model}:generateContent (支持 Implicit Caching 与 thinkingBudget=0)
// ============================================================

import { stripReasoningBlocks } from '../core/text';
import type {
  HealthCheckResult,
  LlmChatOptions,
  LlmChatResult,
  LlmProfile,
  LlmProviderAdapter,
} from '../shared/types';
import {
  ProviderError,
  assertLlmProfileReady,
  mapLlmHttpError,
  safeReadErrorBody,
  trimTrailingSlash,
} from './errors';
import {
  DEFAULT_LLM_COMPLETE_TIMEOUT_MS,
  DEFAULT_LLM_HEALTHCHECK_TIMEOUT_MS,
  executeWithLlmHardTimeout,
} from './request-guard';
import { consumeFirstValidSseOrJsonHealthResponse } from './sse-probe';

export interface GeminiLlmDeps {
  fetchImpl?: typeof fetch;
  defaultTimeoutMs?: number;
  healthCheckTimeoutMs?: number;
}

interface GeminiPart {
  text?: string;
  thought?: boolean;
}

interface GeminiResponse {
  candidates?: Array<{
    content?: { parts?: GeminiPart[] };
    finishReason?: string;
  }>;
  usageMetadata?: {
    promptTokenCount?: number;
    candidatesTokenCount?: number;
    cachedContentTokenCount?: number;
  };
}

export function supportsGeminiThinkingConfig(model: string): boolean {
  return /gemini-(?:2\.5|3|4|helium)/i.test(model);
}

export class GeminiLlmProvider implements LlmProviderAdapter {
  public readonly id: string;
  public readonly profile: LlmProfile;
  private readonly fetchImpl: typeof fetch;
  private readonly defaultTimeoutMs: number;
  private readonly healthCheckTimeoutMs: number;

  constructor(profile: LlmProfile, deps: GeminiLlmDeps = {}) {
    this.profile = profile;
    this.id = profile.id;
    this.fetchImpl = deps.fetchImpl ?? ((...args) => globalThis.fetch(...args));
    this.defaultTimeoutMs = deps.defaultTimeoutMs ?? DEFAULT_LLM_COMPLETE_TIMEOUT_MS;
    this.healthCheckTimeoutMs = deps.healthCheckTimeoutMs ?? DEFAULT_LLM_HEALTHCHECK_TIMEOUT_MS;
  }

  private buildUrl(model: string): string {
    const rawBase =
      trimTrailingSlash(this.profile.baseUrl) || 'https://generativelanguage.googleapis.com/v1beta';
    const hasVersion = /\/v1(?:beta|alpha)?$/i.test(rawBase);
    const base = hasVersion ? rawBase : `${rawBase}/v1beta`;
    return `${base}/models/${encodeURIComponent(model)}:generateContent`;
  }

  private buildStreamUrl(model: string): string {
    return `${this.buildUrl(model).replace(/:generateContent$/, ':streamGenerateContent')}?alt=sse`;
  }

  public async chat(
    options: LlmChatOptions & { timeoutMs?: number },
  ): Promise<LlmChatResult> {
    const model = this.profile.model.trim();
    assertLlmProfileReady(this.profile, model);

    const url = this.buildUrl(model);
    const systemTexts = options.messages
      .filter((m) => m.role === 'system')
      .map((m) => m.content.trim())
      .filter(Boolean);
    const contents = options.messages
      .filter((m) => m.role !== 'system')
      .map((m) => ({
        role: m.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: m.content }],
      }));

    if (contents.length === 0) {
      contents.push({ role: 'user', parts: [{ text: '' }] });
    }

    const generationConfig: Record<string, unknown> = {
      temperature: options.temperature ?? 0.1,
    };
    if (typeof options.maxTokens === 'number' && options.maxTokens > 0) {
      generationConfig.maxOutputTokens = options.maxTokens;
    }
    if (options.jsonMode) {
      generationConfig.responseMimeType = 'application/json';
    }
    if (
      supportsGeminiThinkingConfig(model) &&
      typeof this.profile.thinkingBudget === 'number' &&
      Number.isFinite(this.profile.thinkingBudget)
    ) {
      if (/gemini-2\.5/i.test(model)) {
        generationConfig.thinkingConfig = {
          thinkingBudget: Math.max(0, Math.round(this.profile.thinkingBudget)),
        };
      } else {
        generationConfig.thinkingConfig = {
          thinkingLevel:
            this.profile.thinkingBudget <= 0
              ? /helium|flash/i.test(model)
                ? 'minimal'
                : 'low'
              : 'medium',
        };
      }
    }

    const body: Record<string, unknown> = {
      contents,
      generationConfig,
    };
    if (systemTexts.length > 0) {
      body.systemInstruction = {
        parts: [{ text: systemTexts.join('\n\n') }],
      };
    }

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      ...(this.profile.extraHeaders ?? {}),
    };
    if (this.profile.apiKey.trim()) {
      headers['x-goog-api-key'] = this.profile.apiKey.trim();
    }

    const hadThinkingConfig = 'thinkingConfig' in generationConfig;
    const timeoutMs = options.timeoutMs ?? this.defaultTimeoutMs;
    const startedAt = Date.now();

    return executeWithLlmHardTimeout({
      timeoutMs,
      callerSignal: options.signal,
      networkErrorMessage: '无法连接到 Google Gemini 接口，请检查网络或代理设置。',
      run: async (signal) => {
        let response = await this.fetchImpl(url, {
          method: 'POST',
          headers,
          body: JSON.stringify(body),
          signal,
        });

        if (response.status === 400 && hadThinkingConfig) {
          await safeReadErrorBody(response);
          const fallbackGenConfig: Record<string, unknown> = { ...generationConfig };
          delete fallbackGenConfig.thinkingConfig;
          response = await this.fetchImpl(url, {
            method: 'POST',
            headers,
            body: JSON.stringify({ ...body, generationConfig: fallbackGenConfig }),
            signal,
          });
        }

        if (!response.ok) {
          const detail = await safeReadErrorBody(response);
          throw mapLlmHttpError(response, detail, this.profile.name);
        }

        let data: GeminiResponse;
        try {
          data = (await response.json()) as GeminiResponse;
        } catch (err) {
          throw new ProviderError({
            code: 'LLM_BAD_RESPONSE',
            message: 'Google Gemini 返回了非法的 JSON 响应。',
            retryable: true,
            detail: err instanceof Error ? err.message : String(err),
          });
        }

        const candidate = data.candidates?.[0];
        const rawText = (candidate?.content?.parts ?? [])
          .filter((p) => !p.thought)
          .map((p) => (typeof p.text === 'string' ? p.text : ''))
          .join('');
        const content = stripReasoningBlocks(rawText);

        return {
          content,
          inputTokens: data.usageMetadata?.promptTokenCount ?? 0,
          outputTokens: data.usageMetadata?.candidatesTokenCount ?? 0,
          cachedTokens: data.usageMetadata?.cachedContentTokenCount ?? 0,
          model,
          latencyMs: Math.max(1, Date.now() - startedAt),
        };
      },
    });
  }

  public async healthCheck(signal?: AbortSignal): Promise<HealthCheckResult> {
    const start = Date.now();
    try {
      const model = this.profile.model.trim();
      assertLlmProfileReady(this.profile, model);

      const generationConfig: Record<string, unknown> = {
        temperature: 0,
        maxOutputTokens: 16,
      };
      if (
        supportsGeminiThinkingConfig(model) &&
        typeof this.profile.thinkingBudget === 'number' &&
        Number.isFinite(this.profile.thinkingBudget)
      ) {
        if (/gemini-2\.5/i.test(model)) {
          generationConfig.thinkingConfig = {
            thinkingBudget: Math.max(0, Math.round(this.profile.thinkingBudget)),
          };
        } else {
          generationConfig.thinkingConfig = {
            thinkingLevel:
              this.profile.thinkingBudget <= 0
                ? /helium|flash/i.test(model)
                  ? 'minimal'
                  : 'low'
                : 'medium',
          };
        }
      }

      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        ...(this.profile.extraHeaders ?? {}),
      };
      if (this.profile.apiKey.trim()) {
        headers['x-goog-api-key'] = this.profile.apiKey.trim();
      }
      const body = {
        contents: [{ role: 'user', parts: [{ text: 'Reply with OK.' }] }],
        generationConfig,
      };
      const hadThinkingConfig = 'thinkingConfig' in generationConfig;
      const streamUrl = this.buildStreamUrl(model);

      await executeWithLlmHardTimeout({
        timeoutMs: this.healthCheckTimeoutMs,
        callerSignal: signal,
        networkErrorMessage: '无法连接到 Google Gemini 接口，请检查网络或代理设置。',
        run: async (hardSignal) => {
          let resp = await this.fetchImpl(streamUrl, {
            method: 'POST',
            headers,
            body: JSON.stringify(body),
            signal: hardSignal,
          });
          if (resp.status === 400 && hadThinkingConfig) {
            await safeReadErrorBody(resp);
            const fallbackGenConfig = { ...generationConfig };
            delete fallbackGenConfig.thinkingConfig;
            resp = await this.fetchImpl(streamUrl, {
              method: 'POST',
              headers,
              body: JSON.stringify({ ...body, generationConfig: fallbackGenConfig }),
              signal: hardSignal,
            });
          }
          if (resp.status === 404 || resp.status === 405) {
            await safeReadErrorBody(resp);
            await this.chat({
              messages: [{ role: 'user', content: 'Reply with OK.' }],
              maxTokens: 16,
              temperature: 0,
              jsonMode: false,
              signal: hardSignal,
              timeoutMs: this.healthCheckTimeoutMs,
            });
            return;
          }
          if (!resp.ok) {
            const detail = await safeReadErrorBody(resp);
            throw mapLlmHttpError(resp, detail, this.profile.name);
          }
          await consumeFirstValidSseOrJsonHealthResponse(resp, 'Google Gemini', 'gemini');
        },
      });
      return {
        ok: true,
        latencyMs: Math.max(1, Date.now() - start),
        message: `连接成功：Google Gemini (${this.profile.model})`,
      };
    } catch (err) {
      const latencyMs = Math.max(1, Date.now() - start);
      if (err instanceof ProviderError) {
        return {
          ok: false,
          latencyMs,
          errorCode: err.code,
          error: err.detail ? `${err.message} (${err.detail})` : err.message,
        };
      }
      return {
        ok: false,
        latencyMs,
        errorCode: 'UNKNOWN',
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }
}
