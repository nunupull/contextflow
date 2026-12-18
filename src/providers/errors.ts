// ============================================================
// ContextFlow AI 网页精翻 — LLM Provider 统一错误封装与友好中文提示映射
// ============================================================

import type { LlmProfile, WebAppError, WebErrorCode } from '../shared/types';
import { isLlmProfileConfigured } from '../shared/constants';

export class ProviderError extends Error {
  public readonly code: WebErrorCode;
  public readonly status?: number;
  public readonly retryable: boolean;
  public readonly retryAfterMs?: number;
  public readonly detail?: string;

  constructor(params: {
    code: WebErrorCode;
    message: string;
    status?: number;
    retryable?: boolean;
    retryAfterMs?: number;
    detail?: string;
  }) {
    super(params.message);
    this.name = 'ProviderError';
    this.code = params.code;
    this.status = params.status;
    this.retryable = params.retryable ?? false;
    this.retryAfterMs = params.retryAfterMs;
    this.detail = params.detail;
  }

  public toAppError(): WebAppError {
    return {
      code: this.code,
      message: this.message,
      detail: this.detail,
      retryable: this.retryable,
    };
  }
}

export function trimTrailingSlash(url: string): string {
  return url.trim().replace(/\/+$/, '');
}

export function assertLlmProfileReady(profile: LlmProfile, modelOverride?: string): void {
  const effectiveModel = (modelOverride ?? profile.model ?? '').trim();
  const base = trimTrailingSlash(profile.baseUrl ?? '');
  if (!base || !effectiveModel) {
    throw new ProviderError({
      code: 'LLM_NOT_CONFIGURED',
      message: `尚未配置 ${profile.name || '大模型'} 的接口地址或模型名称，请在设置中完善。`,
      retryable: false,
    });
  }
  if (!isLlmProfileConfigured({ ...profile, baseUrl: base, model: effectiveModel })) {
    throw new ProviderError({
      code: 'LLM_NOT_CONFIGURED',
      message: `尚未填写 ${profile.name || 'DeepSeek / 大模型'} API Key，请先在弹窗输入框粘贴密钥。`,
      retryable: false,
    });
  }
}

export function parseRetryAfterMs(headers: Headers): number | undefined {
  const raw = headers.get('retry-after');
  if (!raw) return undefined;
  const seconds = Number.parseFloat(raw);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.round(seconds * 1000);
  }
  const dateMs = Date.parse(raw);
  if (Number.isFinite(dateMs)) {
    return Math.max(0, dateMs - Date.now());
  }
  return undefined;
}

export async function safeReadErrorBody(response: Response): Promise<string> {
  try {
    const text = await response.text();
    if (!text) return '';
    try {
      const parsed = JSON.parse(text) as {
        error?: { message?: string } | string;
        message?: string;
      };
      if (typeof parsed.error === 'string') return parsed.error.slice(0, 400);
      if (parsed.error && typeof parsed.error.message === 'string') {
        return parsed.error.message.slice(0, 400);
      }
      if (typeof parsed.message === 'string') return parsed.message.slice(0, 400);
    } catch {
      // plain text body
    }
    return text.slice(0, 400);
  } catch {
    return '';
  }
}

export function mapLlmHttpError(
  response: Response,
  detail: string,
  providerName = '大模型',
): ProviderError {
  const status = response.status;
  const retryAfterMs = parseRetryAfterMs(response.headers);
  if (status === 401 || status === 403) {
    return new ProviderError({
      code: 'LLM_AUTH_FAILED',
      message: `${providerName} API Key 无效或未授权 (HTTP ${status})，请检查密钥是否正确。`,
      status,
      retryable: false,
      detail,
    });
  }
  if (status === 402) {
    return new ProviderError({
      code: 'LLM_RATE_LIMITED',
      message: `${providerName} 账户余额不足 (HTTP 402)，请充值或切换其他翻译服务。`,
      status,
      retryable: false,
      detail,
    });
  }
  if (status === 429) {
    return new ProviderError({
      code: 'LLM_RATE_LIMITED',
      message: `${providerName} 请求过于频繁或触发限流 (HTTP 429)，正在稍后重试。`,
      status,
      retryable: true,
      retryAfterMs,
      detail,
    });
  }
  return new ProviderError({
    code: 'LLM_ERROR',
    message: `${providerName} 请求失败 (HTTP ${status})，请检查模型配置或稍后重试。`,
    status,
    retryable: status >= 500 || status === 408,
    retryAfterMs,
    detail,
  });
}

export function isAbortLike(err: unknown): boolean {
  if (!err) return false;
  if (typeof DOMException !== 'undefined' && err instanceof DOMException && err.name === 'AbortError') {
    return true;
  }
  if (err instanceof Error && err.name === 'AbortError') return true;
  return false;
}
