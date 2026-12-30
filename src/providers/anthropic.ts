// ============================================================
// ContextFlow AI 网页精翻 — Anthropic Claude Messages API 适配器
// 原生启用 System Prompt Ephemeral Cache (cache_control) 立省 90% 前缀成本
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

export const ANTHROPIC_API_VERSION = '2023-06-01';

export interface AnthropicLlmDeps {
  fetchImpl?: typeof fetch;
  defaultTimeoutMs?: number;
  healthCheckTimeoutMs?: number;
}

interface AnthropicContentBlock {
  type?: string;
  text?: string;
}

interface AnthropicMessagesResponse {
  model?: string;
  content?: AnthropicContentBlock[];
  usage?: {
    input_tokens?: number;
    output_tokens?: number;
    cache_creation_input_tokens?: number;
    cache_read_input_tokens?: number;
  };
}

export class AnthropicLlmProvider implements LlmProviderAdapter {
  public readonly id: string;
  public readonly profile: LlmProfile;
  private readonly fetchImpl: typeof fetch;
  private readonly defaultTimeoutMs: number;
  private readonly healthCheckTimeoutMs: number;

  constructor(profile: LlmProfile, deps: AnthropicLlmDeps = {}) {
    this.profile = profile;
    this.id = profile.id;
    this.fetchImpl = deps.fetchImpl ?? ((...args) => globalThis.fetch(...args));
    this.defaultTimeoutMs = deps.defaultTimeoutMs ?? DEFAULT_LLM_COMPLETE_TIMEOUT_MS;
    this.healthCheckTimeoutMs = deps.healthCheckTimeoutMs ?? DEFAULT_LLM_HEALTHCHECK_TIMEOUT_MS;
  }

  private getEndpoint(): string {
    const rawBase = trimTrailingSlash(this.profile.baseUrl) || 'https://api.anthropic.com/v1';
    if (rawBase.endsWith('/messages')) return rawBase;
    if (/\/v\d+$/i.test(rawBase)) return `${rawBase}/messages`;
    return `${rawBase}/v1/messages`;
  }

  private buildHeadersAndBody(
    options: LlmChatOptions,
    model: string,
    stream: boolean,
  ): { headers: Record<string, string>; body: Record<string, unknown> } {
    const apiKey = this.profile.apiKey.trim();
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'anthropic-version': ANTHROPIC_API_VERSION,
      'anthropic-dangerous-direct-browser-access': 'true',
      ...(this.profile.extraHeaders ?? {}),
    };
    if (apiKey) {
      headers['x-api-key'] = apiKey;
    }

    const systemMessages = options.messages.filter(
      (m) => m.role === 'system' && m.content.trim().length > 0,
    );

    const chatMessages: Array<{ role: 'user' | 'assistant'; content: string }> = [];
    for (const m of options.messages) {
      if (m.role === 'system') continue;
      const role: 'user' | 'assistant' = m.role === 'assistant' ? 'assistant' : 'user';
      const last = chatMessages[chatMessages.length - 1];
      if (last && last.role === role) {
        last.content = `${last.content}\n\n${m.content}`;
      } else {
        chatMessages.push({ role, content: m.content });
      }
    }

    if (chatMessages.length === 0) {
      chatMessages.push({ role: 'user', content: 'Continue.' });
    } else if (chatMessages[0].role !== 'user') {
      chatMessages.unshift({ role: 'user', content: 'Begin.' });
    }

    const body: Record<string, unknown> = {
      model,
      max_tokens:
        typeof options.maxTokens === 'number' && options.maxTokens > 0
          ? options.maxTokens
          : 4096,
      temperature: options.temperature ?? 0.1,
      messages: chatMessages,
      ...(stream ? { stream: true } : {}),
    };

    if (systemMessages.length > 0) {
      body.system = systemMessages.map((m, idx) => ({
        type: 'text',
        text: m.content,
        ...(m.cacheable || idx === systemMessages.length - 1
          ? { cache_control: { type: 'ephemeral' } }
          : {}),
      }));
    }

    return { headers, body };
  }

  public async chat(
    options: LlmChatOptions & { timeoutMs?: number },
  ): Promise<LlmChatResult> {
    const model = this.profile.model.trim();
    assertLlmProfileReady(this.profile, model);

    const url = this.getEndpoint();
    const { headers, body } = this.buildHeadersAndBody(options, model, false);
    const timeoutMs = options.timeoutMs ?? this.defaultTimeoutMs;
    const startedAt = Date.now();

    return executeWithLlmHardTimeout({
      timeoutMs,
      callerSignal: options.signal,
      networkErrorMessage: '无法连接到 Anthropic Claude 接口，请检查网络设置。',
      run: async (signal) => {
        const response = await this.fetchImpl(url, {
          method: 'POST',
          headers,
          body: JSON.stringify(body),
          signal,
        });

        if (!response.ok) {
          const detail = await safeReadErrorBody(response);
          throw mapLlmHttpError(response, detail, this.profile.name);
        }

        let data: AnthropicMessagesResponse;
        try {
          data = (await response.json()) as AnthropicMessagesResponse;
        } catch (err) {
          throw new ProviderError({
            code: 'LLM_BAD_RESPONSE',
            message: 'Anthropic Claude 返回了非法的 JSON 响应。',
            retryable: true,
            detail: err instanceof Error ? err.message : String(err),
          });
        }

        const rawText = (data.content ?? [])
          .filter((b) => !b.type || b.type === 'text')
          .map((b) => (typeof b.text === 'string' ? b.text : ''))
          .join('');
        const content = stripReasoningBlocks(rawText);

        const usage = data.usage;
        const uncachedInput = usage?.input_tokens ?? 0;
        const cacheCreate = usage?.cache_creation_input_tokens ?? 0;
        const cacheRead = usage?.cache_read_input_tokens ?? 0;

        return {
          content,
          inputTokens: uncachedInput + cacheCreate + cacheRead,
          outputTokens: usage?.output_tokens ?? 0,
          cachedTokens: cacheRead,
          model: data.model || model,
          latencyMs: Math.max(1, Date.now() - startedAt),
        };
      },
    });
  }

  public async chatStream(
    options: LlmChatOptions & { timeoutMs?: number },
  ): Promise<LlmChatResult> {
    const model = this.profile.model.trim();
    assertLlmProfileReady(this.profile, model);

    const url = this.getEndpoint();
    const { headers, body } = this.buildHeadersAndBody(options, model, true);
    const timeoutMs = options.timeoutMs ?? this.defaultTimeoutMs;
    const startedAt = Date.now();
    let fallbackToNonStream = false;

    const result = await executeWithLlmHardTimeout({
      timeoutMs,
      callerSignal: options.signal,
      networkErrorMessage: '无法连接到 Anthropic Claude 接口，请检查网络设置。',
      run: async (signal) => {
        const response = await this.fetchImpl(url, {
          method: 'POST',
          headers,
          body: JSON.stringify(body),
          signal,
        });

        if (response.status === 400) {
          const detail = await safeReadErrorBody(response);
          if (/\bstream\b/i.test(detail)) {
            fallbackToNonStream = true;
            return null;
          }
          throw mapLlmHttpError(response, detail, this.profile.name);
        }

        if (!response.ok) {
          const detail = await safeReadErrorBody(response);
          throw mapLlmHttpError(response, detail, this.profile.name);
        }

        const contentType = (response.headers?.get('content-type') || '').toLowerCase();
        if (!contentType.includes('text/event-stream') || !response.body) {
          let data: AnthropicMessagesResponse;
          try {
            data = (await response.json()) as AnthropicMessagesResponse;
          } catch (err) {
            throw new ProviderError({
              code: 'LLM_BAD_RESPONSE',
              message: 'Anthropic Claude 返回了非法的 JSON 响应。',
              retryable: true,
              detail: err instanceof Error ? err.message : String(err),
            });
          }
          const rawText = (data.content ?? [])
            .filter((b) => !b.type || b.type === 'text')
            .map((b) => (typeof b.text === 'string' ? b.text : ''))
            .join('');
          const content = stripReasoningBlocks(rawText);
          if (content) options.onTextDelta?.(content, content);
          const usage = data.usage;
          return {
            content,
            inputTokens:
              (usage?.input_tokens ?? 0) +
              (usage?.cache_creation_input_tokens ?? 0) +
              (usage?.cache_read_input_tokens ?? 0),
            outputTokens: usage?.output_tokens ?? 0,
            cachedTokens: usage?.cache_read_input_tokens ?? 0,
            model: data.model || model,
            latencyMs: Math.max(1, Date.now() - startedAt),
          };
        }

        let rawAccum = '';
        let resolvedModel = model;
        let inputTokens = 0;
        let outputTokens = 0;
        let cachedTokens = 0;

        await readSseDataEvents(response, (payload) => {
          let frame: Record<string, unknown>;
          try {
            frame = JSON.parse(payload) as Record<string, unknown>;
          } catch {
            return;
          }
          if (frame.type === 'error' || frame.error) {
            throw new ProviderError({
              code: 'LLM_BAD_RESPONSE',
              message: 'Anthropic Claude 流式响应返回错误。',
              detail: extractPayloadErrorDetail(frame.error ?? frame),
              retryable: true,
            });
          }
          if (frame.type === 'message_start' && frame.message && typeof frame.message === 'object') {
            const msgObj = frame.message as {
              model?: string;
              usage?: AnthropicMessagesResponse['usage'];
            };
            if (msgObj.model) resolvedModel = msgObj.model;
            if (msgObj.usage) {
              const u = msgObj.usage;
              inputTokens =
                (u.input_tokens ?? 0) +
                (u.cache_creation_input_tokens ?? 0) +
                (u.cache_read_input_tokens ?? 0);
              cachedTokens = u.cache_read_input_tokens ?? 0;
              if (typeof u.output_tokens === 'number') outputTokens = u.output_tokens;
            }
          } else if (
            frame.type === 'content_block_delta' &&
            frame.delta &&
            typeof frame.delta === 'object'
          ) {
            const deltaObj = frame.delta as { type?: string; text?: string };
            if (deltaObj.type === 'text_delta' && typeof deltaObj.text === 'string' && deltaObj.text) {
              rawAccum += deltaObj.text;
              options.onTextDelta?.(deltaObj.text, stripReasoningBlocks(rawAccum));
            }
          } else if (frame.type === 'message_delta' && frame.usage && typeof frame.usage === 'object') {
            const u = frame.usage as { output_tokens?: number };
            if (typeof u.output_tokens === 'number') outputTokens = u.output_tokens;
          }
        });

        return {
          content: stripReasoningBlocks(rawAccum),
          inputTokens,
          outputTokens,
          cachedTokens,
          model: resolvedModel,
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
      const url = this.getEndpoint();
      const apiKey = this.profile.apiKey.trim();
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        'anthropic-version': ANTHROPIC_API_VERSION,
        'anthropic-dangerous-direct-browser-access': 'true',
        ...(this.profile.extraHeaders ?? {}),
      };
      if (apiKey) {
        headers['x-api-key'] = apiKey;
      }
      const streamBody = {
        model,
        max_tokens: 4,
        temperature: 0,
        stream: true,
        messages: [{ role: 'user', content: 'Reply with OK.' }],
      };

      await executeWithLlmHardTimeout({
        timeoutMs: this.healthCheckTimeoutMs,
        callerSignal: signal,
        networkErrorMessage: '无法连接到 Anthropic Claude 接口，请检查网络设置。',
        run: async (hardSignal) => {
          let resp = await this.fetchImpl(url, {
            method: 'POST',
            headers,
            body: JSON.stringify(streamBody),
            signal: hardSignal,
          });
          if (resp.status === 400) {
            const detail = await safeReadErrorBody(resp);
            if (/\bstream\b/i.test(detail)) {
              const { stream: _ignored, ...nonStreamBody } = streamBody;
              resp = await this.fetchImpl(url, {
                method: 'POST',
                headers,
                body: JSON.stringify(nonStreamBody),
                signal: hardSignal,
              });
            } else {
              throw mapLlmHttpError(resp, detail, this.profile.name);
            }
          }
          if (!resp.ok) {
            const detail = await safeReadErrorBody(resp);
            throw mapLlmHttpError(resp, detail, this.profile.name);
          }
          await consumeFirstValidSseOrJsonHealthResponse(resp, this.profile.name, 'anthropic');
        },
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
