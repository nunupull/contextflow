// ============================================================
// ContextFlow AI 网页精翻 — Token / Prefix Cache 命中率与成本统计存储
// 存储键：contextflow_web_telemetry_v1（纯 LLM 指标，零冗余字段）
// ============================================================

import { TELEMETRY_STORAGE_KEY, createEmptyTelemetry } from '../shared/constants';
import type { ProviderUsageStat, UsageTelemetry } from '../shared/types';

let memoryTelemetryFallback: UsageTelemetry | null = null;

function hasChromeStorageLocal(): boolean {
  return (
    typeof chrome !== 'undefined' &&
    Boolean(chrome?.storage?.local) &&
    typeof chrome.storage.local.get === 'function'
  );
}

interface PricingTier {
  inputMissPer1M: number;
  inputHitPer1M: number;
  outputPer1M: number;
}

const PROVIDER_PRICING_USD: Record<string, PricingTier> = {
  deepseek: { inputMissPer1M: 0.27, inputHitPer1M: 0.028, outputPer1M: 1.1 },
  openai: { inputMissPer1M: 0.4, inputHitPer1M: 0.1, outputPer1M: 1.6 },
  gemini: { inputMissPer1M: 0.1, inputHitPer1M: 0.025, outputPer1M: 0.4 },
  'anthropic-claude': { inputMissPer1M: 0.8, inputHitPer1M: 0.08, outputPer1M: 4.0 },
  siliconflow: { inputMissPer1M: 0.28, inputHitPer1M: 0.056, outputPer1M: 1.12 },
  'groq-llm': { inputMissPer1M: 0.59, inputHitPer1M: 0.29, outputPer1M: 0.79 },
  ollama: { inputMissPer1M: 0, inputHitPer1M: 0, outputPer1M: 0 },
};

const DEFAULT_PRICING: PricingTier = {
  inputMissPer1M: 0.3,
  inputHitPer1M: 0.06,
  outputPer1M: 1.2,
};

export function estimateCallCostUsd(params: {
  providerId: string;
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
}): number {
  const tier = PROVIDER_PRICING_USD[params.providerId] ?? DEFAULT_PRICING;
  const cached = Math.max(0, Math.min(params.inputTokens, params.cachedTokens));
  const uncached = Math.max(0, params.inputTokens - cached);
  const cost =
    (uncached / 1_000_000) * tier.inputMissPer1M +
    (cached / 1_000_000) * tier.inputHitPer1M +
    (Math.max(0, params.outputTokens) / 1_000_000) * tier.outputPer1M;
  return Math.round(cost * 1_000_000) / 1_000_000;
}

export async function getTelemetry(): Promise<UsageTelemetry> {
  if (hasChromeStorageLocal()) {
    const raw = await chrome.storage.local.get(TELEMETRY_STORAGE_KEY);
    const saved = raw?.[TELEMETRY_STORAGE_KEY] as Partial<UsageTelemetry> | undefined;
    if (saved && typeof saved === 'object') {
      return {
        ...createEmptyTelemetry(),
        ...saved,
        byProvider: saved.byProvider && typeof saved.byProvider === 'object' ? saved.byProvider : {},
      };
    }
    return createEmptyTelemetry();
  }
  return memoryTelemetryFallback ? { ...memoryTelemetryFallback } : createEmptyTelemetry();
}

async function saveTelemetry(telemetry: UsageTelemetry): Promise<UsageTelemetry> {
  if (hasChromeStorageLocal()) {
    await chrome.storage.local.set({ [TELEMETRY_STORAGE_KEY]: telemetry });
  } else {
    memoryTelemetryFallback = telemetry;
  }
  return telemetry;
}

export async function resetTelemetry(): Promise<UsageTelemetry> {
  const fresh = createEmptyTelemetry();
  return saveTelemetry(fresh);
}

export async function recordLlmUsage(params: {
  providerId: string;
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
  latencyMs: number;
  paragraphsCount?: number;
  isError?: boolean;
}): Promise<void> {
  const current = await getTelemetry();
  const prevStat: ProviderUsageStat = current.byProvider[params.providerId] ?? {
    requests: 0,
    inputTokens: 0,
    outputTokens: 0,
    cachedTokens: 0,
    estimatedCostUsd: 0,
    avgLatencyMs: 0,
    errors: 0,
  };

  const costDelta = params.isError
    ? 0
    : estimateCallCostUsd({
        providerId: params.providerId,
        inputTokens: params.inputTokens,
        outputTokens: params.outputTokens,
        cachedTokens: params.cachedTokens,
      });

  const nextRequests = prevStat.requests + 1;
  const nextAvgLatency = Math.round(
    (prevStat.avgLatencyMs * prevStat.requests + Math.max(0, params.latencyMs)) / nextRequests,
  );

  current.byProvider[params.providerId] = {
    requests: nextRequests,
    inputTokens: prevStat.inputTokens + Math.max(0, params.inputTokens),
    outputTokens: prevStat.outputTokens + Math.max(0, params.outputTokens),
    cachedTokens: prevStat.cachedTokens + Math.max(0, params.cachedTokens),
    estimatedCostUsd: Math.round((prevStat.estimatedCostUsd + costDelta) * 1_000_000) / 1_000_000,
    avgLatencyMs: nextAvgLatency,
    errors: prevStat.errors + (params.isError ? 1 : 0),
  };

  current.totalRequests += 1;
  current.totalInputTokens += Math.max(0, params.inputTokens);
  current.totalOutputTokens += Math.max(0, params.outputTokens);
  current.totalCachedTokens += Math.max(0, params.cachedTokens);
  current.paragraphsTranslated += Math.max(0, params.paragraphsCount ?? 0);
  current.estimatedCostUsd =
    Math.round((current.estimatedCostUsd + costDelta) * 1_000_000) / 1_000_000;

  await saveTelemetry(current);
}

export async function recordParagraphCacheHits(
  hitCount: number,
  pageCompleted = false,
): Promise<void> {
  if (hitCount <= 0 && !pageCompleted) return;
  const current = await getTelemetry();
  current.cacheHits += Math.max(0, hitCount);
  if (pageCompleted) {
    current.pagesTranslated += 1;
  }
  await saveTelemetry(current);
}
