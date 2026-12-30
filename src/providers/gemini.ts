// ============================================================
// ContextFlow AI 网页精翻 — Google Gemini 原生 API 适配器
// 支持 :streamGenerateContent?alt=sse 真流式输出、思考配置分级退避与 MV3 持久化能力缓存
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
  error?: unknown;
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

export type GeminiThinkingMode =
  | 'level-minimal'
  | 'level-low'
  | 'level-medium'
  | 'budget-0'
  | 'budget-128'
  | 'omit';

export interface LearnedGeminiCompatCaps {
  thinkingMode?: GeminiThinkingMode;
}

const MAX_LEARNED_GEMINI_ENTRIES = 64;
const LEARNED_GEMINI_STORAGE_KEY = 'cf_learned_gemini_caps_v1';
const learnedGeminiCompatMap = new Map<string, LearnedGeminiCompatCaps>();
let learnedGeminiHydrated = false;
let learnedGeminiHydratePromise: Promise<void> | null = null;

function buildGeminiCapKey(baseUrl: string, model: string): string {
  const modelKey = model.trim().toLowerCase();
  const raw = trimTrailingSlash(baseUrl) || 'https://generativelanguage.googleapis.com/v1beta';
  try {
    const parsed = new URL(raw);
    return `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}::${modelKey}`.toLowerCase();
  } catch {
    const stripped = trimTrailingSlash(raw.split('?')[0] || raw);
    return `${stripped.toLowerCase()}::${modelKey}`;
  }
}

function persistLearnedGeminiCaps(): void {
  if (typeof chrome === 'undefined' || !chrome.storage?.local?.set) return;
  try {
    const snapshot: Record<string, LearnedGeminiCompatCaps> = {};
    for (const [k, v] of learnedGeminiCompatMap.entries()) {
      snapshot[k] = v;
    }
    const maybePromise = chrome.storage.local.set({ [LEARNED_GEMINI_STORAGE_KEY]: snapshot });
    if (maybePromise && typeof (maybePromise as Promise<unknown>).catch === 'function') {
      void (maybePromise as Promise<unknown>).catch(() => {});
    }
  } catch {
    // ignore storage errors outside extension runtime
  }
}

async function ensureLearnedGeminiCapsHydrated(): Promise<void> {
  if (learnedGeminiHydrated) return;
  if (typeof chrome === 'undefined' || !chrome.storage?.local?.get) {
    learnedGeminiHydrated = true;
    return;
  }
  if (!learnedGeminiHydratePromise) {
    learnedGeminiHydratePromise = (async () => {
      try {
        const res = await chrome.storage.local.get(LEARNED_GEMINI_STORAGE_KEY);
        const saved = res?.[LEARNED_GEMINI_STORAGE_KEY];
        if (saved && typeof saved === 'object' && !Array.isArray(saved)) {
          for (const [k, v] of Object.entries(saved as Record<string, unknown>)) {
            if (!learnedGeminiCompatMap.has(k) && v && typeof v === 'object' && !Array.isArray(v)) {
              learnedGeminiCompatMap.set(k, v as LearnedGeminiCompatCaps);
            }
          }
        }
      } catch {
        // ignore storage read error
      } finally {
        learnedGeminiHydrated = true;
        learnedGeminiHydratePromise = null;
      }
    })();
  }
  await learnedGeminiHydratePromise;
}

export function clearLearnedGeminiCapabilities(options?: { preserveStorage?: boolean }): void {
  learnedGeminiCompatMap.clear();
  learnedGeminiHydrated = false;
  learnedGeminiHydratePromise = null;
  if (
    !options?.preserveStorage &&
    typeof chrome !== 'undefined' &&
    chrome.storage?.local?.remove
  ) {
    try {
      const maybePromise = chrome.storage.local.remove(LEARNED_GEMINI_STORAGE_KEY);
      if (maybePromise && typeof (maybePromise as Promise<unknown>).catch === 'function') {
        void (maybePromise as Promise<unknown>).catch(() => {});
      }
    } catch {
      // ignore
    }
  }
}

function setLearnedGeminiCaps(key: string, caps: LearnedGeminiCompatCaps): void {
  if (learnedGeminiCompatMap.has(key)) {
    learnedGeminiCompatMap.delete(key);
  } else if (learnedGeminiCompatMap.size >= MAX_LEARNED_GEMINI_ENTRIES) {
    const oldestKey = learnedGeminiCompatMap.keys().next().value;
    if (oldestKey) learnedGeminiCompatMap.delete(oldestKey);
  }
  learnedGeminiCompatMap.set(key, caps);
  persistLearnedGeminiCaps();
}

export function supportsGeminiThinkingConfig(model: string): boolean {
  return /gemini-(?:2\.5|3|4|helium)/i.test(model);
}

export function resolveDefaultGeminiThinkingMode(
  model: string,
  budget?: number,
): GeminiThinkingMode {
  if (!supportsGeminiThinkingConfig(model)) return 'omit';
  const effectiveBudget =
    typeof budget === 'number' && Number.isFinite(budget) ? budget : 0;
  if (/gemini-2\.5/i.test(model)) {
    if (effectiveBudget > 0) return 'budget-128';
    return /pro/i.test(model) ? 'budget-128' : 'budget-0';
  }
  if (effectiveBudget > 0) return 'level-medium';
  return /helium|flash/i.test(model) ? 'level-minimal' : 'level-low';
}

function thinkingModeToConfig(
  mode: GeminiThinkingMode,
  model: string,
  customBudget?: number,
): Record<string, unknown> | undefined {
  switch (mode) {
    case 'level-minimal':
      return { thinkingLevel: 'minimal' };
    case 'level-low':
      return { thinkingLevel: 'low' };
    case 'level-medium':
      return { thinkingLevel: 'medium' };
    case 'budget-0':
      return { thinkingBudget: 0 };
    case 'budget-128': {
      const b =
        typeof customBudget === 'number' && Number.isFinite(customBudget) && customBudget > 128 && /gemini-2\.5/i.test(model)
          ? Math.round(customBudget)
          : 128;
      return { thinkingBudget: b };
    }
    case 'omit':
    default:
      return undefined;
  }
}

function nextEscalatedThinkingMode(mode: GeminiThinkingMode): GeminiThinkingMode | null {
  switch (mode) {
    case 'level-minimal':
      return 'level-low';
    case 'level-low':
    case 'level-medium':
      return 'omit';
    case 'budget-0':
      return 'budget-128';
    case 'budget-128':
      return 'omit';
    case 'omit':
    default:
      return null;
  }
}

function parseGeminiResponsePayload(
  data: GeminiResponse,
  model: string,
  startedAt: number,
): LlmChatResult {
  if (data.error) {
    throw new ProviderError({
      code: 'LLM_BAD_RESPONSE',
      message: 'Google Gemini 返回了业务错误响应。',
      detail: extractPayloadErrorDetail(data.error),
      retryable: true,
    });
  }
  const candidate = data.candidates?.[0];
  const rawText = (candidate?.content?.parts ?? [])
    .filter((p) => !p.thought)
    .map((p) => (typeof p.text === 'string' ? p.text : ''))
    .join('');
  return {
    content: stripReasoningBlocks(rawText),
    inputTokens: data.usageMetadata?.promptTokenCount ?? 0,
    outputTokens: data.usageMetadata?.candidatesTokenCount ?? 0,
    cachedTokens: data.usageMetadata?.cachedContentTokenCount ?? 0,
    model,
    latencyMs: Math.max(1, Date.now() - startedAt),
  };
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

  private buildHeaders(): Record<string, string> {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      ...(this.profile.extraHeaders ?? {}),
    };
    if (this.profile.apiKey.trim()) {
      headers['x-goog-api-key'] = this.profile.apiKey.trim();
    }
    return headers;
  }

  private buildRequestBase(options: LlmChatOptions): {
    bodyBase: Record<string, unknown>;
    genConfigBase: Record<string, unknown>;
  } {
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

    const genConfigBase: Record<string, unknown> = {
      temperature: options.temperature ?? 0.1,
    };
    if (typeof options.maxTokens === 'number' && options.maxTokens > 0) {
      genConfigBase.maxOutputTokens = options.maxTokens;
    }
    if (options.jsonMode) {
      genConfigBase.responseMimeType = 'application/json';
    }

    const bodyBase: Record<string, unknown> = { contents };
    if (systemTexts.length > 0) {
      bodyBase.systemInstruction = {
        parts: [{ text: systemTexts.join('\n\n') }],
      };
    }
    return { bodyBase, genConfigBase };
  }

  private async postWithThinkingNegotiation(params: {
    url: string;
    model: string;
    bodyBase: Record<string, unknown>;
    genConfigBase: Record<string, unknown>;
    headers: Record<string, string>;
    signal: AbortSignal;
  }): Promise<{ response: Response; pendingErrorDetail: string | null }> {
    await ensureLearnedGeminiCapsHydrated();
    const capKey = buildGeminiCapKey(this.profile.baseUrl, params.model);
    const learned = learnedGeminiCompatMap.get(capKey);
    const isFastBudget =
      typeof this.profile.thinkingBudget !== 'number' ||
      !Number.isFinite(this.profile.thinkingBudget) ||
      this.profile.thinkingBudget <= 0;

    let currentMode: GeminiThinkingMode =
      isFastBudget && learned?.thinkingMode
        ? learned.thinkingMode
        : learned?.thinkingMode === 'omit'
          ? 'omit'
          : resolveDefaultGeminiThinkingMode(params.model, this.profile.thinkingBudget);

    const buildBody = (mode: GeminiThinkingMode): Record<string, unknown> => {
      const genConfig: Record<string, unknown> = { ...params.genConfigBase };
      const thinkingCfg = thinkingModeToConfig(mode, params.model, this.profile.thinkingBudget);
      if (thinkingCfg) {
        genConfig.thinkingConfig = thinkingCfg;
      }
      return { ...params.bodyBase, generationConfig: genConfig };
    };

    let response = await this.fetchImpl(params.url, {
      method: 'POST',
      headers: params.headers,
      body: JSON.stringify(buildBody(currentMode)),
      signal: params.signal,
    });

    let escalated = false;
    let pendingErrorDetail: string | null = null;

    for (let round = 0; round < 2 && response.status === 400; round++) {
      const nextMode = nextEscalatedThinkingMode(currentMode);
      if (!nextMode) break;
      pendingErrorDetail = await safeReadErrorBody(response);
      currentMode = nextMode;
      escalated = true;
      response = await this.fetchImpl(params.url, {
        method: 'POST',
        headers: params.headers,
        body: JSON.stringify(buildBody(currentMode)),
        signal: params.signal,
      });
      if (response.status !== 400) {
        pendingErrorDetail = null;
      }
    }

    if (escalated && response.ok && isFastBudget) {
      setLearnedGeminiCaps(capKey, { thinkingMode: currentMode });
    } else if (escalated && response.ok && currentMode === 'omit') {
      setLearnedGeminiCaps(capKey, { thinkingMode: 'omit' });
    }

    return { response, pendingErrorDetail };
  }

  public async chat(
    options: LlmChatOptions & { timeoutMs?: number },
  ): Promise<LlmChatResult> {
    const model = this.profile.model.trim();
    assertLlmProfileReady(this.profile, model);

    const url = this.buildUrl(model);
    const headers = this.buildHeaders();
    const { bodyBase, genConfigBase } = this.buildRequestBase(options);
    const timeoutMs = options.timeoutMs ?? this.defaultTimeoutMs;
    const startedAt = Date.now();

    return executeWithLlmHardTimeout({
      timeoutMs,
      callerSignal: options.signal,
      networkErrorMessage: '无法连接到 Google Gemini 接口，请检查网络或代理设置。',
      run: async (signal) => {
        const { response, pendingErrorDetail } = await this.postWithThinkingNegotiation({
          url,
          model,
          bodyBase,
          genConfigBase,
          headers,
          signal,
        });

        if (!response.ok) {
          const detail = pendingErrorDetail ?? (await safeReadErrorBody(response));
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

        return parseGeminiResponsePayload(data, model, startedAt);
      },
    });
  }

  public async chatStream(
    options: LlmChatOptions & { timeoutMs?: number },
  ): Promise<LlmChatResult> {
    const model = this.profile.model.trim();
    assertLlmProfileReady(this.profile, model);

    const streamUrl = this.buildStreamUrl(model);
    const headers = this.buildHeaders();
    const { bodyBase, genConfigBase } = this.buildRequestBase(options);
    const timeoutMs = options.timeoutMs ?? this.defaultTimeoutMs;
    const startedAt = Date.now();

    let fallbackToNonStream = false;

    const result = await executeWithLlmHardTimeout({
      timeoutMs,
      callerSignal: options.signal,
      networkErrorMessage: '无法连接到 Google Gemini 接口，请检查网络或代理设置。',
      run: async (signal) => {
        const { response, pendingErrorDetail } = await this.postWithThinkingNegotiation({
          url: streamUrl,
          model,
          bodyBase,
          genConfigBase,
          headers,
          signal,
        });

        if (response.status === 404 || response.status === 405) {
          await safeReadErrorBody(response);
          fallbackToNonStream = true;
          return null;
        }

        if (!response.ok) {
          const detail = pendingErrorDetail ?? (await safeReadErrorBody(response));
          throw mapLlmHttpError(response, detail, this.profile.name);
        }

        const contentType = (response.headers?.get('content-type') || '').toLowerCase();
        if (!contentType.includes('text/event-stream') || !response.body) {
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
          const parsed = parseGeminiResponsePayload(data, model, startedAt);
          if (parsed.content) {
            options.onTextDelta?.(parsed.content, parsed.content);
          }
          return parsed;
        }

        let rawAccum = '';
        let inputTokens = 0;
        let outputTokens = 0;
        let cachedTokens = 0;

        await readSseDataEvents(response, (payload) => {
          let frame: GeminiResponse;
          try {
            frame = JSON.parse(payload) as GeminiResponse;
          } catch {
            return;
          }
          if (frame.error) {
            throw new ProviderError({
              code: 'LLM_BAD_RESPONSE',
              message: 'Google Gemini 流式响应返回错误。',
              detail: extractPayloadErrorDetail(frame.error),
              retryable: true,
            });
          }
          if (frame.usageMetadata) {
            if (typeof frame.usageMetadata.promptTokenCount === 'number') {
              inputTokens = frame.usageMetadata.promptTokenCount;
            }
            if (typeof frame.usageMetadata.candidatesTokenCount === 'number') {
              outputTokens = frame.usageMetadata.candidatesTokenCount;
            }
            if (typeof frame.usageMetadata.cachedContentTokenCount === 'number') {
              cachedTokens = frame.usageMetadata.cachedContentTokenCount;
            }
          }
          const parts = frame.candidates?.[0]?.content?.parts ?? [];
          let chunk = '';
          for (const p of parts) {
            if (!p.thought && typeof p.text === 'string' && p.text.length > 0) {
              chunk += p.text;
            }
          }
          if (chunk) {
            rawAccum += chunk;
            options.onTextDelta?.(chunk, stripReasoningBlocks(rawAccum));
          }
        });

        const content = stripReasoningBlocks(rawAccum);
        return {
          content,
          inputTokens,
          outputTokens,
          cachedTokens,
          model,
          latencyMs: Math.max(1, Date.now() - startedAt),
        };
      },
    });

    if (fallbackToNonStream || !result) {
      const nonStreamRes = await this.chat(options);
      if (nonStreamRes.content) {
        options.onTextDelta?.(nonStreamRes.content, nonStreamRes.content);
      }
      return nonStreamRes;
    }

    return result;
  }

  public async healthCheck(signal?: AbortSignal): Promise<HealthCheckResult> {
    const start = Date.now();
    try {
      const model = this.profile.model.trim();
      assertLlmProfileReady(this.profile, model);

      const headers = this.buildHeaders();
      const { bodyBase, genConfigBase } = this.buildRequestBase({
        messages: [{ role: 'user', content: 'Reply with OK.' }],
        temperature: 0,
        maxTokens: 16,
        jsonMode: false,
      });
      const streamUrl = this.buildStreamUrl(model);

      await executeWithLlmHardTimeout({
        timeoutMs: this.healthCheckTimeoutMs,
        callerSignal: signal,
        networkErrorMessage: '无法连接到 Google Gemini 接口，请检查网络或代理设置。',
        run: async (hardSignal) => {
          const { response: resp, pendingErrorDetail } = await this.postWithThinkingNegotiation({
            url: streamUrl,
            model,
            bodyBase,
            genConfigBase,
            headers,
            signal: hardSignal,
          });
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
            const detail = pendingErrorDetail ?? (await safeReadErrorBody(resp));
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
