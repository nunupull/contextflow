// ============================================================
// ContextFlow AI 网页精翻 — OpenAI 兼容协议适配器
// 覆盖：DeepSeek (原生解析 prompt_cache_hit_tokens) / OpenAI / 硅基流动 / Groq / Ollama / 自定义兼容接口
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

export interface OpenAiCompatDeps {
  fetchImpl?: typeof fetch;
  defaultTimeoutMs?: number;
  healthCheckTimeoutMs?: number;
}

interface OpenAiChatResponse {
  model?: string;
  choices?: Array<{
    message?: { content?: string | null };
    finish_reason?: string | null;
  }>;
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    prompt_cache_hit_tokens?: number;
    prompt_tokens_details?: { cached_tokens?: number };
  };
}

export function isQwen3NonThinkingModel(model: string): boolean {
  return /qwen3/i.test(model) && !/thinking/i.test(model);
}

export function isOpenAiReasoningModel(model: string): boolean {
  return /^(?:openai\/)?(o1|o3|o4|gpt-5)/i.test(model.trim());
}

export class OpenAiCompatLlmProvider implements LlmProviderAdapter {
  public readonly id: string;
  public readonly profile: LlmProfile;
  private readonly fetchImpl: typeof fetch;
  private readonly defaultTimeoutMs: number;
  private readonly healthCheckTimeoutMs: number;

  constructor(profile: LlmProfile, deps: OpenAiCompatDeps = {}) {
    this.profile = profile;
    this.id = profile.id;
    this.fetchImpl = deps.fetchImpl ?? ((...args) => globalThis.fetch(...args));
    this.defaultTimeoutMs = deps.defaultTimeoutMs ?? DEFAULT_LLM_COMPLETE_TIMEOUT_MS;
    this.healthCheckTimeoutMs = deps.healthCheckTimeoutMs ?? DEFAULT_LLM_HEALTHCHECK_TIMEOUT_MS;
  }

  private getEndpoint(): string {
    const base = trimTrailingSlash(this.profile.baseUrl);
    if (base.endsWith('/chat/completions')) return base;
    return `${base}/chat/completions`;
  }

  public async chat(
    options: LlmChatOptions & { timeoutMs?: number },
  ): Promise<LlmChatResult> {
    const model = this.profile.model.trim();
    assertLlmProfileReady(this.profile, model);

    const url = this.getEndpoint();
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      ...(this.profile.extraHeaders ?? {}),
    };
    if (this.profile.apiKey.trim()) {
      headers.Authorization = `Bearer ${this.profile.apiKey.trim()}`;
    }

    const isReasoning = isOpenAiReasoningModel(model);
    const isQwen3Fast = isQwen3NonThinkingModel(model);

    const body: Record<string, unknown> = {
      model,
      messages: options.messages.map((m) => ({ role: m.role, content: m.content })),
    };

    if (isReasoning) {
      if (options.temperature === 1) {
        body.temperature = 1;
      }
      if (typeof options.maxTokens === 'number' && options.maxTokens > 0) {
        body.max_completion_tokens = options.maxTokens;
      }
      body.reasoning_effort = 'low';
    } else {
      body.temperature = options.temperature ?? 0.1;
      if (typeof options.maxTokens === 'number' && options.maxTokens > 0) {
        body.max_tokens = options.maxTokens;
      }
    }

    if (isQwen3Fast) {
      body.enable_thinking = false;
    }

    if (options.jsonMode && this.profile.supportsJsonMode !== false) {
      body.response_format = { type: 'json_object' };
    }

    const hadExtensionFields =
      'enable_thinking' in body || 'reasoning_effort' in body || 'response_format' in body;

    const timeoutMs = options.timeoutMs ?? this.defaultTimeoutMs;
    const startedAt = Date.now();
    const maxRetries = 2;

    const sleepWithSignal = (ms: number, sig?: AbortSignal): Promise<void> =>
      new Promise((resolve, reject) => {
        if (sig?.aborted) {
          reject(new DOMException('Aborted', 'AbortError'));
          return;
        }
        const timer = setTimeout(() => {
          sig?.removeEventListener('abort', onAbort);
          resolve();
        }, ms);
        const onAbort = (): void => {
          clearTimeout(timer);
          reject(new DOMException('Aborted', 'AbortError'));
        };
        sig?.addEventListener('abort', onAbort, { once: true });
      });

    const parseRetryAfterMs = (headerVal: string | null, attempt: number): number => {
      if (headerVal) {
        const secs = Number(headerVal);
        if (Number.isFinite(secs) && secs > 0) {
          return Math.min(8000, Math.round(secs * 1000));
        }
      }
      return Math.min(6000, 600 * Math.pow(2, attempt));
    };

    const isTransientStatus = (status: number): boolean =>
      status === 429 || status === 502 || status === 503 || status === 504;

    return executeWithLlmHardTimeout({
      timeoutMs,
      callerSignal: options.signal,
      networkErrorMessage: `无法连接到 ${this.profile.name} 接口，请检查网络或接口地址。`,
      run: async (signal) => {
        const sendWithTransientRetry = async (reqBody: Record<string, unknown>): Promise<Response> => {
          let attempt = 0;
          while (true) {
            const resp = await this.fetchImpl(url, {
              method: 'POST',
              headers,
              body: JSON.stringify(reqBody),
              signal,
            });
            if (isTransientStatus(resp.status) && attempt < maxRetries) {
              const delayMs = parseRetryAfterMs(resp.headers.get('retry-after'), attempt);
              attempt += 1;
              await sleepWithSignal(delayMs, signal);
              continue;
            }
            return resp;
          }
        };

        let response = await sendWithTransientRetry(body);

        if (response.status === 400 && hadExtensionFields) {
          const firstDetail = await safeReadErrorBody(response);
          const fallbackBody: Record<string, unknown> = { ...body };
          delete fallbackBody.enable_thinking;
          delete fallbackBody.reasoning_effort;
          delete fallbackBody.response_format;
          if (
            'max_completion_tokens' in fallbackBody &&
            /max_completion_tokens/i.test(firstDetail)
          ) {
            fallbackBody.max_tokens = fallbackBody.max_completion_tokens;
            delete fallbackBody.max_completion_tokens;
          }
          response = await sendWithTransientRetry(fallbackBody);
        }

        if (!response.ok) {
          const detail = await safeReadErrorBody(response);
          throw mapLlmHttpError(response, detail, this.profile.name);
        }

        let data: OpenAiChatResponse;
        try {
          data = (await response.json()) as OpenAiChatResponse;
        } catch (err) {
          throw new ProviderError({
            code: 'LLM_BAD_RESPONSE',
            message: `${this.profile.name} 返回了非法的 JSON 响应。`,
            retryable: true,
            detail: err instanceof Error ? err.message : String(err),
          });
        }

        const choice = data.choices?.[0];
        const rawText = typeof choice?.message?.content === 'string' ? choice.message.content : '';
        const content = stripReasoningBlocks(rawText);
        const cachedTokens =
          data.usage?.prompt_tokens_details?.cached_tokens ??
          data.usage?.prompt_cache_hit_tokens ??
          0;

        return {
          content,
          inputTokens: data.usage?.prompt_tokens ?? 0,
          outputTokens: data.usage?.completion_tokens ?? 0,
          cachedTokens,
          model: data.model || model,
          latencyMs: Math.max(1, Date.now() - startedAt),
        };
      },
    });
  }

  public async healthCheck(signal?: AbortSignal): Promise<HealthCheckResult> {
    const start = Date.now();
    try {
      await this.chat({
        messages: [{ role: 'user', content: 'Reply with OK.' }],
        maxTokens: 16,
        temperature: 0,
        jsonMode: false,
        signal,
        timeoutMs: this.healthCheckTimeoutMs,
      });
      return {
        ok: true,
        latencyMs: Math.max(1, Date.now() - start),
        message: `连接成功：${this.profile.name} (${this.profile.model})`,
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
