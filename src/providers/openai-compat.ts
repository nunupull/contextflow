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
import {
  consumeFirstValidSseOrJsonHealthResponse,
  extractPayloadErrorDetail,
  readSseDataEvents,
} from './sse-probe';

export interface OpenAiCompatDeps {
  fetchImpl?: typeof fetch;
  defaultTimeoutMs?: number;
  healthCheckTimeoutMs?: number;
}

interface OpenAiChatResponse {
  error?: unknown;
  model?: string;
  choices?: Array<{
    message?: { content?: string | null };
    delta?: { content?: string | null };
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
  reasoningEffort?: 'none' | 'low' | 'omit';
  omitDeepSeekThinking?: boolean;
  omitEnableThinking?: boolean;
  omitResponseFormat?: boolean;
  omitStream?: boolean;
}

const MAX_LEARNED_COMPAT_ENTRIES = 64;
const LEARNED_COMPAT_STORAGE_KEY = 'cf_learned_llm_caps_v1';
const learnedCompatMap = new Map<string, LearnedOpenAiCompatCaps>();
let learnedCapsHydrated = false;
let learnedCapsHydratePromise: Promise<void> | null = null;

function buildCompatCapKey(baseUrl: string, model: string): string {
  const modelKey = model.trim().toLowerCase();
  try {
    const parsed = new URL(baseUrl.trim());
    return `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}::${modelKey}`.toLowerCase();
  } catch {
    const stripped = trimTrailingSlash(baseUrl.split('?')[0] || baseUrl);
    return `${stripped.toLowerCase()}::${modelKey}`;
  }
}

function persistLearnedCompatCaps(): void {
  if (typeof chrome === 'undefined' || !chrome.storage?.local?.set) return;
  try {
    const snapshot: Record<string, LearnedOpenAiCompatCaps> = {};
    for (const [k, v] of learnedCompatMap.entries()) {
      snapshot[k] = v;
    }
    const maybePromise = chrome.storage.local.set({ [LEARNED_COMPAT_STORAGE_KEY]: snapshot });
    if (maybePromise && typeof (maybePromise as Promise<unknown>).catch === 'function') {
      void (maybePromise as Promise<unknown>).catch(() => {});
    }
  } catch {
    // ignore storage errors in non-extension contexts
  }
}

async function ensureLearnedCompatCapsHydrated(): Promise<void> {
  if (learnedCapsHydrated) return;
  if (typeof chrome === 'undefined' || !chrome.storage?.local?.get) {
    learnedCapsHydrated = true;
    return;
  }
  if (!learnedCapsHydratePromise) {
    learnedCapsHydratePromise = (async () => {
      try {
        const res = await chrome.storage.local.get(LEARNED_COMPAT_STORAGE_KEY);
        const saved = res?.[LEARNED_COMPAT_STORAGE_KEY];
        if (saved && typeof saved === 'object' && !Array.isArray(saved)) {
          for (const [k, v] of Object.entries(saved as Record<string, unknown>)) {
            if (!learnedCompatMap.has(k) && v && typeof v === 'object' && !Array.isArray(v)) {
              learnedCompatMap.set(k, v as LearnedOpenAiCompatCaps);
            }
          }
        }
      } catch {
        // ignore storage read error
      } finally {
        learnedCapsHydrated = true;
        learnedCapsHydratePromise = null;
      }
    })();
  }
  await learnedCapsHydratePromise;
}

export function clearLearnedOpenAiCompatCapabilities(options?: {
  preserveStorage?: boolean;
}): void {
  learnedCompatMap.clear();
  learnedCapsHydrated = false;
  learnedCapsHydratePromise = null;
  if (
    !options?.preserveStorage &&
    typeof chrome !== 'undefined' &&
    chrome.storage?.local?.remove
  ) {
    try {
      const maybePromise = chrome.storage.local.remove(LEARNED_COMPAT_STORAGE_KEY);
      if (maybePromise && typeof (maybePromise as Promise<unknown>).catch === 'function') {
        void (maybePromise as Promise<unknown>).catch(() => {});
      }
    } catch {
      // ignore
    }
  }
}

function setLearnedCompatCaps(key: string, caps: LearnedOpenAiCompatCaps): void {
  if (learnedCompatMap.has(key)) {
    learnedCompatMap.delete(key);
  } else if (learnedCompatMap.size >= MAX_LEARNED_COMPAT_ENTRIES) {
    const oldestKey = learnedCompatMap.keys().next().value;
    if (oldestKey) learnedCompatMap.delete(oldestKey);
  }
  learnedCompatMap.set(key, caps);
  persistLearnedCompatCaps();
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

/**
 * 为 OpenAI 推理/混合推理模型选择最低延迟档位：
 * - `gpt-6-luna` 与 `gpt-5.1+ / 5.2+ / 5.4+`（不含 thinking/pro/codex）官方支持 `reasoning_effort: 'none'`，
 *   可跳过隐藏思考链直接出字，将测试连接与翻译首字延迟降低 2x–4x；
 * - `gpt-6.1-terra`、`gpt-6.2-sol`、`gpt-6.3-astra`、`o1–o9`、`gpt-5` 初代及 pro/codex 变体则需 `'low'` 起步。
 */
export function resolveDefaultOpenAiReasoningEffort(model: string): 'none' | 'low' | undefined {
  const trimmed = model.trim();
  if (!isOpenAiReasoningModel(trimmed)) return undefined;
  if (/(?:thinking|-pro\b|codex)/i.test(trimmed)) return 'low';
  if (/^(?:[\w.-]+\/)?(?:gpt-6-luna(?:\b|-)|gpt-5\.[1-9])/i.test(trimmed)) {
    return 'none';
  }
  return 'low';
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
    options: LlmChatOptions & { timeoutMs?: number; probeFirstChunkOnly?: boolean },
  ): Promise<LlmChatResult> {
    return this.executeChat(options, false);
  }

  public async chatStream(
    options: LlmChatOptions & { timeoutMs?: number },
  ): Promise<LlmChatResult> {
    return this.executeChat(options, true);
  }

  private async executeChat(
    options: LlmChatOptions & { timeoutMs?: number; probeFirstChunkOnly?: boolean },
    streamResponse: boolean,
  ): Promise<LlmChatResult> {
    const model = this.profile.model.trim();
    assertLlmProfileReady(this.profile, model);

    await ensureLearnedCompatCapsHydrated();

    const url = this.getEndpoint();
    const capKey = buildCompatCapKey(this.profile.baseUrl, model);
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

    const effectiveEffort =
      learned?.omitReasoningEffort || learned?.reasoningEffort === 'omit'
        ? undefined
        : (learned?.reasoningEffort ?? resolveDefaultOpenAiReasoningEffort(model));
    if (effectiveEffort) {
      body.reasoning_effort = effectiveEffort;
    }
    if (isDeepSeekHybrid && !learned?.omitDeepSeekThinking) {
      body.thinking = { type: 'disabled' };
    }
    if (isQwenFast && !learned?.omitEnableThinking) {
      body.enable_thinking = false;
    }
    if ((options.probeFirstChunkOnly || streamResponse) && !learned?.omitStream) {
      body.stream = true;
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
    const maxParamAdaptRounds = 3;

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
            if (nextBody.reasoning_effort === 'none') {
              nextBody.reasoning_effort = 'low';
              nextLearned.reasoningEffort = 'low';
            } else {
              delete nextBody.reasoning_effort;
              nextLearned.reasoningEffort = 'omit';
              nextLearned.omitReasoningEffort = true;
            }
            mutated = true;
          }

          if ('stream' in nextBody && /\bstream\b/i.test(detail)) {
            delete nextBody.stream;
            nextLearned.omitStream = true;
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

        if (options.probeFirstChunkOnly) {
          await consumeFirstValidSseOrJsonHealthResponse(response, this.profile.name, 'openai');
          return {
            content: 'OK',
            inputTokens: 0,
            outputTokens: 0,
            cachedTokens: 0,
            model,
            latencyMs: Math.max(1, Date.now() - startedAt),
          };
        }

        const contentType = (response.headers?.get('content-type') || '').toLowerCase();
        if (streamResponse && contentType.includes('text/event-stream') && response.body) {
          let rawAccum = '';
          let resolvedModel = model;
          let inputTokens = 0;
          let outputTokens = 0;
          let cachedTokens = 0;

          await readSseDataEvents(response, (payload) => {
            let frame: OpenAiChatResponse;
            try {
              frame = JSON.parse(payload) as OpenAiChatResponse;
            } catch {
              return;
            }
            if (frame.error) {
              throw new ProviderError({
                code: 'LLM_BAD_RESPONSE',
                message: `${this.profile.name} 流式响应返回错误。`,
                detail: extractPayloadErrorDetail(frame.error),
                retryable: true,
              });
            }
            if (frame.model) resolvedModel = frame.model;
            if (frame.usage) {
              if (typeof frame.usage.prompt_tokens === 'number') {
                inputTokens = frame.usage.prompt_tokens;
              }
              if (typeof frame.usage.completion_tokens === 'number') {
                outputTokens = frame.usage.completion_tokens;
              }
              const hit =
                frame.usage.prompt_tokens_details?.cached_tokens ??
                frame.usage.prompt_cache_hit_tokens;
              if (typeof hit === 'number') cachedTokens = hit;
            }
            const choice = frame.choices?.[0];
            const delta =
              typeof choice?.delta?.content === 'string'
                ? choice.delta.content
                : typeof choice?.message?.content === 'string'
                  ? choice.message.content
                  : '';
            if (delta) {
              rawAccum += delta;
              options.onTextDelta?.(delta, stripReasoningBlocks(rawAccum));
            }
          });

          const content = stripReasoningBlocks(rawAccum);
          if (inputTokens === 0) {
            const promptChars = options.messages.reduce((s, m) => s + m.content.length, 0);
            inputTokens = Math.max(1, Math.ceil(promptChars / 4));
          }
          if (outputTokens === 0 && content.length > 0) {
            outputTokens = Math.max(1, Math.ceil(content.length / 3));
          }

          return {
            content,
            inputTokens,
            outputTokens,
            cachedTokens,
            model: resolvedModel,
            latencyMs: Math.max(1, Date.now() - startedAt),
          };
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
        if (streamResponse && content) {
          options.onTextDelta?.(content, content);
        }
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
        probeFirstChunkOnly: true,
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
