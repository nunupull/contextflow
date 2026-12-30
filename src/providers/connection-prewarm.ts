// ============================================================
// ContextFlow AI 网页精翻 — 投机式零 Token TCP / TLS 连接预热器
// 在用户打开设置页、切换服务商、悬停「测试连接」或悬停页内「译」悬浮球时，
// 提前在后台建立并池化 HTTP/2 TLS 隧道，把 3.5 次冷握手延迟从真实点击路径上抹平为 0 ms。
// ============================================================

import { isLlmProfileConfigured } from '../shared/constants';
import type { LlmProfile } from '../shared/types';
import { ANTHROPIC_API_VERSION } from './anthropic';
import { trimTrailingSlash } from './errors';

export interface PrewarmConnectionDeps {
  fetchImpl?: typeof fetch;
  cooldownMs?: number;
  timeoutMs?: number;
  now?: () => number;
}

export interface PrewarmConnectionResult {
  warmed: boolean;
  reusedCooldown?: boolean;
  skippedReason?: 'unconfigured' | 'invalid-url' | 'error';
}

const DEFAULT_PREWARM_COOLDOWN_MS = 25_000;
const DEFAULT_PREWARM_TIMEOUT_MS = 3_500;
const MAX_WARMED_CACHE_ENTRIES = 32;

const warmedAtMap = new Map<string, number>();
const inFlightPrewarmMap = new Map<string, Promise<PrewarmConnectionResult>>();

export function clearPrewarmConnectionState(): void {
  warmedAtMap.clear();
  inFlightPrewarmMap.clear();
}

function shortFnv1aHash(raw: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < raw.length; i++) {
    hash ^= raw.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16);
}

function sanitizeBaseForKey(baseUrl: string): string {
  try {
    const parsed = new URL(baseUrl.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
    return `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}`.toLowerCase();
  } catch {
    return '';
  }
}

function buildPrewarmRequest(
  profile: LlmProfile,
): { url: string; headers: Record<string, string> } | null {
  const rawBase = profile.baseUrl?.trim() || '';
  const apiKey = profile.apiKey?.trim() || '';

  if (profile.kind === 'gemini') {
    const fallback = trimTrailingSlash(rawBase) || 'https://generativelanguage.googleapis.com/v1beta';
    if (!/^https?:\/\//i.test(fallback)) return null;
    const base = /\/v1(?:beta|alpha)?$/i.test(fallback) ? fallback : `${fallback}/v1beta`;
    const headers: Record<string, string> = { ...(profile.extraHeaders ?? {}) };
    if (apiKey) headers['x-goog-api-key'] = apiKey;
    const modelId = profile.model?.trim();
    const url = modelId
      ? `${base}/models/${encodeURIComponent(modelId)}`
      : `${base}/models?pageSize=1`;
    return { url, headers };
  }

  if (profile.kind === 'anthropic') {
    const fallback = trimTrailingSlash(rawBase) || 'https://api.anthropic.com/v1';
    if (!/^https?:\/\//i.test(fallback)) return null;
    const noMessages = fallback.replace(/\/messages$/i, '');
    const base = /\/v\d+$/i.test(noMessages) ? noMessages : `${noMessages}/v1`;
    const headers: Record<string, string> = {
      'anthropic-version': ANTHROPIC_API_VERSION,
      'anthropic-dangerous-direct-browser-access': 'true',
      ...(profile.extraHeaders ?? {}),
    };
    if (apiKey) headers['x-api-key'] = apiKey;
    return { url: `${base}/models?limit=1`, headers };
  }

  // openai-compatible
  if (!/^https?:\/\//i.test(rawBase)) return null;
  const qIdx = rawBase.indexOf('?');
  const pathPart = trimTrailingSlash(qIdx >= 0 ? rawBase.slice(0, qIdx) : rawBase);
  const queryPart = qIdx >= 0 ? rawBase.slice(qIdx) : '';
  const modelsBase = pathPart.endsWith('/chat/completions')
    ? pathPart.slice(0, -'/chat/completions'.length)
    : pathPart;
  const headers: Record<string, string> = { ...(profile.extraHeaders ?? {}) };
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
  const modelId = profile.model?.trim();
  const modelPath = modelId ? `/models/${encodeURIComponent(modelId)}` : '/models';
  return { url: `${modelsBase}${modelPath}${queryPart}`, headers };
}

function recordWarmedAt(key: string, ts: number): void {
  if (warmedAtMap.has(key)) {
    warmedAtMap.delete(key);
  } else if (warmedAtMap.size >= MAX_WARMED_CACHE_ENTRIES) {
    const oldest = warmedAtMap.keys().next().value;
    if (oldest) warmedAtMap.delete(oldest);
  }
  warmedAtMap.set(key, ts);
}

export async function prewarmLlmConnection(
  profile: LlmProfile,
  deps: PrewarmConnectionDeps = {},
): Promise<PrewarmConnectionResult> {
  if (!isLlmProfileConfigured(profile)) {
    return { warmed: false, skippedReason: 'unconfigured' };
  }

  const req = buildPrewarmRequest(profile);
  const sanitized = req ? sanitizeBaseForKey(req.url) : '';
  if (!req || !sanitized) {
    return { warmed: false, skippedReason: 'invalid-url' };
  }

  const nowFn = deps.now ?? (() => Date.now());
  const cooldownMs = deps.cooldownMs ?? DEFAULT_PREWARM_COOLDOWN_MS;
  const timeoutMs = deps.timeoutMs ?? DEFAULT_PREWARM_TIMEOUT_MS;
  const fetchImpl = deps.fetchImpl ?? ((...args) => globalThis.fetch(...args));

  const key = `${profile.kind}::${sanitized}::${shortFnv1aHash(profile.apiKey?.trim() || '')}`;
  const lastWarmed = warmedAtMap.get(key);
  if (typeof lastWarmed === 'number' && nowFn() - lastWarmed < cooldownMs) {
    return { warmed: true, reusedCooldown: true };
  }

  const existing = inFlightPrewarmMap.get(key);
  if (existing) {
    return existing;
  }

  const task = (async (): Promise<PrewarmConnectionResult> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const resp = await fetchImpl(req.url, {
        method: 'GET',
        headers: req.headers,
        signal: controller.signal,
      });
      // 完整排空轻量响应体，确保 Chromium 将 TLS / HTTP/2 连接完整归还至连接池而非重置
      if (typeof resp.arrayBuffer === 'function') {
        await resp.arrayBuffer().catch(() => {});
      } else if (typeof resp.text === 'function') {
        await resp.text().catch(() => {});
      }
      recordWarmedAt(key, nowFn());
      return { warmed: true };
    } catch {
      return { warmed: false, skippedReason: 'error' };
    } finally {
      clearTimeout(timer);
      inFlightPrewarmMap.delete(key);
    }
  })();

  inFlightPrewarmMap.set(key, task);
  return task;
}
