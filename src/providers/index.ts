// ============================================================
// ContextFlow AI 网页精翻 — BYOK 大模型适配器统一工厂（纯 LLM，零语音依赖）
// ============================================================

import type { LlmProfile, LlmProviderAdapter } from '../shared/types';
import { AnthropicLlmProvider } from './anthropic';
import { GeminiLlmProvider } from './gemini';
import { OpenAiCompatLlmProvider } from './openai-compat';

export * from './errors';
export * from './request-guard';
export * from './sse-probe';
export * from './connection-prewarm';
export * from './openai-compat';
export * from './gemini';
export * from './anthropic';
export * from './dictionary';

export interface CreateLlmAdapterDeps {
  fetchImpl?: typeof fetch;
  defaultTimeoutMs?: number;
  healthCheckTimeoutMs?: number;
}

export function createLlmProvider(
  profile: LlmProfile,
  deps: CreateLlmAdapterDeps = {},
): LlmProviderAdapter {
  switch (profile.kind) {
    case 'gemini':
      return new GeminiLlmProvider(profile, deps);
    case 'anthropic':
      return new AnthropicLlmProvider(profile, deps);
    case 'openai-compatible':
    default:
      return new OpenAiCompatLlmProvider(profile, deps);
  }
}
