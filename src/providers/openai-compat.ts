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

export interface LearnedOpenAiCompatCaps {
  tokenLimitParam?: 'max_tokens' | 'max_completion_tokens';
  omitCustomTemperature?: boolean;
  omitReasoningEffort?: boolean;
  omitDeepSeekThinking?: boolean;
  omitEnableThinking?: boolean;
  omitResponseFormat?: boolean;
}

const MAX_LEARNED_COMPAT_ENTRIES = 64;
const learnedCompatMap = new Map<string, LearnedOpenAiCompatCaps>();

export function clearLearnedOpenAiCompatCapabilities(): void {
  learnedCompatMap.clear();
}

function setLearnedCompatCaps(key: string, caps: LearnedOpenAiCompatCaps): void {
  if (learnedCompatMap.has(key)) {
    learnedCompatMap.delete(key);
  } else if (learnedCompatMap.size >= MAX_LEARNED_COMPAT_ENTRIES) {
    const oldestKey = learnedCompatMap.keys().next().value;
    if (oldestKey) learnedCompatMap.delete(oldestKey);
  }
  learnedCompatMap.set(key, caps);
}

export function isOfficialOpenAiEndpoint(baseUrl: string, profileId?: string): boolean {
  if (profileId === 'openai') return true;
  try {
    const host = new URL(baseUrl.trim()).hostname.toLowerCase();
    return (
      host === 'api.openai.com' ||
      host.endsWith('.openai.com') ||
      host.endsWith('.openai.azure.com') ||
      host.endsWith('.cognitiveservices.azure.com')
    );
  } catch {
    return false;
  }
}

export function isQwen3NonThinkingModel(model: string): boolean {
  return /qwen(?:3|4)/i.test(model) && !/thinking/i.test(model);
}

export function isDeepSeekHybridThinkingModel(model: string): boolean {
  return /(?:^|\/)deepseek-(?:flash|v4)/i.test(model.trim());
}

/**
 * 识别 OpenAI 推理与新一代 GPT-5/GPT-6+ 模型（如 `gpt-5*`、`gpt-6-luna`、`gpt-6.1-terra`、`gpt-6.2-sol`、`gpt-6.3-astra`、`o1/o3/o4`、`codex-*`），
 * 排除 Groq 等第三方托管的开源权重 `openai/gpt-oss-*`。
 */
export function isOpenAiReasoningModel(model: string): boolean {
  return /^(?:[\w.-]+\/)?(?:o[1-9](?:\b|-)|gpt-(?:[5-9]|\d{2,})(?:\b|[.-])|codex-)/i.test(
    model.trim(),
  );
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
    const raw = this.profile.baseUrl.trim();
    const qIdx = raw.indexOf('?');
    const pathPart = trimTrailingSlash(qIdx >= 0 ? raw.slice(0, qIdx) : raw);
    const queryPart = qIdx >= 0 ? raw.slice(qIdx) : '';
    if (pathPart.endsWith('/chat/completions')) {
      return `${pathPart}${queryPart}`;
    }
    return `${pathPart}/chat/completions${queryPart}`;
  }

  public async chat(
    options: LlmChatOptions & { timeoutMs?: number },
  ): Promise<LlmChatResult> {
    const model = this.profile.model.trim();
    assertLlmProfileReady(this.profile, model);

    const url = this.getEndpoint();
    const capKey = `${trimTrailingSlash(this.profile.baseUrl).toLowerCase()}::${model.toLowerCase()}`;
    const learned = learnedCompatMap.get(capKey);

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      ...(this.profile.extraHeaders ?? {}),
    };
    if (this.profile.apiKey.trim()) {
      headers.Authorization = `Bearer ${this.profile.apiKey.trim()}`;
    }

    const isReasoning = isOpenAiReasoningModel(model);
    const isOfficialOpenAi = isOfficialOpenAiEndpoint(this.profile.baseUrl, this.profile.id);
    const isDeepSeekHybrid = isDeepSeekHybridThinkingModel(model);
    const isQwenFast = isQwen3NonThinkingModel(model);

    const body: Record<string, unknown> = {
      model,
      messages: options.messages.map((m) => ({ role: m.role, content: m.content })),
    };

    const tokenLimitParam: 'max_tokens' | 'max_completion_tokens' =
      learned?.tokenLimitParam ??
      (isReasoning || isOfficialOpenAi ? 'max_completion_tokens' : 'max_tokens');

    if (typeof options.maxTokens === 'number' && options.maxTokens > 0) {
      body[tokenLimitParam] = options.maxTokens;
    }

    if (isReasoning || learned?.omitCustomTemperature) {
      if (options.temperature === 1) {
        body.temperature = 1;
      }
    } else {
      body.temperature = options.temperature ?? 0.1;
    }

    if (isReasoning && !learned?.omitReasoningEffort) {
      body.reasoning_effort = 'low';
    }
    if (isDeepSeekHybrid && !learned?.omitDeepSeekThinking) {
      body.thinking = { type: 'disabled' };
    }
    if (isQwenFast && !learned?.omitEnableThinking) {
      body.enable_thinking = false;
    }

    if (
      options.jsonMode &&
      this.profile.supportsJsonMode !== false &&
      !learned?.omitResponseFormat
    ) {
      body.response_format = { type: 'json_object' };
    }

    const timeoutMs = options.timeoutMs ?? this.defaultTimeoutMs;
    const startedAt = Date.now();
    const maxRetries = 2;
    const maxParamAdaptRounds = 2;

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

        let currentBody: Record<string, unknown> = body;
        let response = await sendWithTransientRetry(currentBody);
        let pendingErrorDetail: string | null = null;

        for (let round = 0; round < maxParamAdaptRounds && response.status === 400; round++) {
          const detail = await safeReadErrorBody(response);
          pendingErrorDetail = detail;

          const nextBody: Record<string, unknown> = { ...currentBody };
          const nextLearned: LearnedOpenAiCompatCaps = { ...(learnedCompatMap.get(capKey) ?? {}) };
          let mutated = false;

          if (
            'max_tokens' in nextBody &&
            (/max_completion_tokens/i.test(detail) ||
              (/\bmax_tokens\b/i.test(detail) &&
                /unsupported|not supported|unrecognized|unknown|invalid|deprecated/i.test(detail)))
          ) {
            nextBody.max_completion_tokens = nextBody.max_tokens;
            delete nextBody.max_tokens;
            nextLearned.tokenLimitParam = 'max_completion_tokens';
            mutated = true;
          } else if (
            'max_completion_tokens' in nextBody &&
            /\bmax_completion_tokens\b/i.test(detail)
          ) {
            nextBody.max_tokens = nextBody.max_completion_tokens;
            delete nextBody.max_completion_tokens;
            nextLearned.tokenLimitParam = 'max_tokens';
            mutated = true;
          }

          if ('temperature' in nextBody && /\btemperature\b/i.test(detail)) {
            delete nextBody.temperature;
            nextLearned.omitCustomTemperature = true;
            mutated = true;
          }

          if ('reasoning_effort' in nextBody && /\breasoning_effort\b/i.test(detail)) {
            delete nextBody.reasoning_effort;
            nextLearned.omitReasoningEffort = true;
            mutated = true;
          }

          if ('thinking' in nextBody && /\bthinking\b/i.test(detail)) {
            delete nextBody.thinking;
            nextLearned.omitDeepSeekThinking = true;
            mutated = true;
          }

          if ('enable_thinking' in nextBody && /\benable_thinking\b/i.test(detail)) {
            delete nextBody.enable_thinking;
            nextLearned.omitEnableThinking = true;
            mutated = true;
          }

          if (
            'response_format' in nextBody &&
            /\bresponse_format\b|\bjson_object\b/i.test(detail)
          ) {
            delete nextBody.response_format;
            nextLearned.omitResponseFormat = true;
            mutated = true;
          }

          if (!mutated) {
            const hadExt =
              'thinking' in nextBody ||
              'enable_thinking' in nextBody ||
              'reasoning_effort' in nextBody ||
              'response_format' in nextBody;
            if (hadExt) {
              delete nextBody.thinking;
              delete nextBody.enable_thinking;
              delete nextBody.reasoning_effort;
              delete nextBody.response_format;
              mutated = true;
            }
          }

          if (!mutated) {
            break;
          }

          setLearnedCompatCaps(capKey, nextLearned);
          currentBody = nextBody;
          pendingErrorDetail = null;
          response = await sendWithTransientRetry(currentBody);
        }

        if (!response.ok) {
          const detail = pendingErrorDetail ?? (await safeReadErrorBody(response));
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
        maxTokens: 64,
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
