// ============================================================
// ContextFlow AI 网页精翻 — 类型化消息协议与零端口阻塞通信契约
// 覆盖：Popup / Options / Webpage Content <-> Background Service Worker
// ============================================================

import type {
  CacheStats,
  DeepPartial,
  DictionaryEntry,
  DictionaryLookupResponse,
  HealthCheckResult,
  LlmProfile,
  SelectionTranslateResult,
  SemanticDigest,
  UsageTelemetry,
  WebAppError,
  WebErrorCode,
  WebpageDisplayMode,
  WebpageThemePreset,
  WebpageTranslateState,
  WebRefineSettings,
  WordAudioResponse,
  WordbookContextSnapshot,
  WordbookEntry,
  WordbookMasteryStatus,
  WordbookStats,
} from './types';

// ============================================================
// 1. Client (Popup / Options / Content) -> Background
// ============================================================

export type ClientToBackgroundMessage =
  | { type: 'GET_SETTINGS' }
  | { type: 'UPDATE_SETTINGS'; patch: DeepPartial<WebRefineSettings> }
  | { type: 'RESET_SETTINGS' }
  | { type: 'TEST_LLM'; profile: LlmProfile }
  | { type: 'PREWARM_LLM'; profile?: LlmProfile }
  | { type: 'GET_TAB_TRANSLATE_STATE'; tabId?: number; url?: string; title?: string }
  | {
      type: 'TOGGLE_TAB_TRANSLATE';
      tabId?: number;
      forceAction?: 'toggle' | 'start' | 'restore';
      displayMode?: WebpageDisplayMode;
      theme?: WebpageThemePreset;
    }
  | {
      type: 'WEBPAGE_PREFLIGHT';
      url: string;
      title: string;
      htmlLang?: string;
      metaDescription?: string;
      jsonLdTypes?: string[];
      headings?: string[];
      sampleText: string;
      candidateTerms?: string[];
      codeDensity?: number;
      hasMath?: boolean;
      sourceLang?: string;
      targetLang?: string;
    }
  | {
      type: 'WEBPAGE_TRANSLATE_BATCH';
      batchId?: string;
      skipCacheWrite?: boolean;
      url: string;
      title?: string;
      sourceLang?: string;
      targetLang?: string;
      digest?: SemanticDigest;
      precedingContext?: Array<{ source: string; translation: string }>;
      items: Array<{ id: string; text: string }>;
      lookaheadContext?: string[];
    }
  | {
      type: 'BACKFILL_SEGMENT_CACHE';
      url: string;
      sourceLang?: string;
      targetLang?: string;
      digest?: SemanticDigest;
      entries: Array<{ maskedText: string; translation: string }>;
    }
  | {
      type: 'TRANSLATE_SELECTION';
      text: string;
      contextText?: string;
      url?: string;
      title?: string;
      sourceLang?: string;
      targetLang?: string;
      digest?: SemanticDigest;
    }
  | {
      type: 'TAB_STATE_REPORT';
      state: WebpageTranslateState;
    }
  | { type: 'GET_TELEMETRY' }
  | { type: 'RESET_TELEMETRY' }
  | { type: 'CLEAR_CACHE' }
  | { type: 'GET_CACHE_STATS' }
  | { type: 'OPEN_OPTIONS'; tab?: string }
  | {
      type: 'LOOKUP_WORD';
      word: string;
      sentence?: string;
      sentenceTranslation?: string;
      pageUrl?: string;
      pageTitle?: string;
      sourceLang?: string;
      targetLang?: string;
      digest?: SemanticDigest;
      stage?: 'fast' | 'ai-context' | 'full';
      skipAutoSave?: boolean;
    }
  | {
      type: 'FETCH_WORD_AUDIO';
      word: string;
      accent: 'uk' | 'us';
      audioQuery?: string;
      audioUrl?: string;
    }
  | { type: 'WORDBOOK_LIST' }
  | { type: 'WORDBOOK_STATS' }
  | {
      type: 'WORDBOOK_UPSERT';
      entry: DictionaryEntry;
      context?: WordbookContextSnapshot;
    }
  | {
      type: 'WORDBOOK_UPDATE_META';
      id: string;
      patch: {
        starred?: boolean;
        status?: WordbookMasteryStatus;
        note?: string;
        markReviewed?: boolean;
      };
    }
  | { type: 'WORDBOOK_DELETE'; id: string }
  | { type: 'WORDBOOK_CLEAR' }
  | { type: 'WORDBOOK_IMPORT'; entries: WordbookEntry[] };

export type ClientMessageType = ClientToBackgroundMessage['type'];

const CLIENT_TO_BG_TYPES = new Set<string>([
  'GET_SETTINGS',
  'UPDATE_SETTINGS',
  'RESET_SETTINGS',
  'TEST_LLM',
  'PREWARM_LLM',
  'GET_TAB_TRANSLATE_STATE',
  'TOGGLE_TAB_TRANSLATE',
  'WEBPAGE_PREFLIGHT',
  'WEBPAGE_TRANSLATE_BATCH',
  'BACKFILL_SEGMENT_CACHE',
  'TRANSLATE_SELECTION',
  'TAB_STATE_REPORT',
  'GET_TELEMETRY',
  'RESET_TELEMETRY',
  'CLEAR_CACHE',
  'GET_CACHE_STATS',
  'OPEN_OPTIONS',
  'LOOKUP_WORD',
  'FETCH_WORD_AUDIO',
  'WORDBOOK_LIST',
  'WORDBOOK_STATS',
  'WORDBOOK_UPSERT',
  'WORDBOOK_UPDATE_META',
  'WORDBOOK_DELETE',
  'WORDBOOK_CLEAR',
  'WORDBOOK_IMPORT',
]);

// ============================================================
// 2. Background -> Content Script / Popup / Options
// ============================================================

export type BackgroundToClientMessage =
  | { type: 'PING_CONTENT_SCRIPT' }
  | {
      type: 'WEBPAGE_TOGGLE_COMMAND';
      forceAction?: 'toggle' | 'start' | 'restore';
      displayMode?: WebpageDisplayMode;
      theme?: WebpageThemePreset;
    }
  | { type: 'SETTINGS_UPDATED'; settings: WebRefineSettings }
  | { type: 'TAB_STATE_UPDATED'; state: WebpageTranslateState }
  | { type: 'WORDBOOK_UPDATED'; stats: WordbookStats }
  | {
      type: 'WEBPAGE_BATCH_STREAM_DELTA';
      batchId: string;
      translations: Record<string, string>;
    }
  | { type: 'PREWARM_TAB_PREFLIGHT' };

const BG_TO_CLIENT_TYPES = new Set<string>([
  'PING_CONTENT_SCRIPT',
  'WEBPAGE_TOGGLE_COMMAND',
  'SETTINGS_UPDATED',
  'TAB_STATE_UPDATED',
  'WORDBOOK_UPDATED',
  'WEBPAGE_BATCH_STREAM_DELTA',
  'PREWARM_TAB_PREFLIGHT',
]);

export interface ContentCommandAck {
  ok: boolean;
  state: WebpageTranslateState;
}

// ============================================================
// 3. 统一响应契约与类型映射
// ============================================================

export type MessageResponse<T = unknown> =
  | { ok: true; data: T }
  | { ok: false; error: WebAppError };

export interface WebBatchTranslateResponse {
  translations: Record<string, string>;
  resolvedExpertId: string;
  resolvedExpertBadge: string;
  cachedParagraphHits: number;
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
}

export interface ClientResponseMap {
  GET_SETTINGS: WebRefineSettings;
  UPDATE_SETTINGS: WebRefineSettings;
  RESET_SETTINGS: WebRefineSettings;
  TEST_LLM: HealthCheckResult;
  PREWARM_LLM: { warmed: boolean };
  GET_TAB_TRANSLATE_STATE: WebpageTranslateState;
  TOGGLE_TAB_TRANSLATE: { ok: true; state: WebpageTranslateState };
  WEBPAGE_PREFLIGHT: SemanticDigest;
  WEBPAGE_TRANSLATE_BATCH: WebBatchTranslateResponse;
  BACKFILL_SEGMENT_CACHE: { stored: number };
  TRANSLATE_SELECTION: SelectionTranslateResult;
  TAB_STATE_REPORT: { ok: true };
  GET_TELEMETRY: UsageTelemetry;
  RESET_TELEMETRY: UsageTelemetry;
  CLEAR_CACHE: { deleted: number; stats: CacheStats };
  GET_CACHE_STATS: CacheStats;
  OPEN_OPTIONS: { opened: boolean };
  LOOKUP_WORD: DictionaryLookupResponse;
  FETCH_WORD_AUDIO: WordAudioResponse;
  WORDBOOK_LIST: { entries: WordbookEntry[]; stats: WordbookStats };
  WORDBOOK_STATS: WordbookStats;
  WORDBOOK_UPSERT: { entry: WordbookEntry; stats: WordbookStats };
  WORDBOOK_UPDATE_META: { entry: WordbookEntry | null; stats: WordbookStats };
  WORDBOOK_DELETE: { deleted: boolean; stats: WordbookStats };
  WORDBOOK_CLEAR: { deletedCount: number; stats: WordbookStats };
  WORDBOOK_IMPORT: { importedCount: number; stats: WordbookStats };
}

export function okResponse<T>(data: T): MessageResponse<T> {
  return { ok: true, data };
}

export function errResponse(
  code: WebErrorCode,
  message: string,
  options?: { detail?: string; retryable?: boolean },
): MessageResponse<never> {
  return {
    ok: false,
    error: {
      code,
      message,
      detail: options?.detail,
      retryable: options?.retryable ?? false,
    },
  };
}

// ============================================================
// 4. Runtime 类型守卫与安全 sendRuntimeMessage 辅助
// ============================================================

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isClientToBackgroundMessage(
  value: unknown,
): value is ClientToBackgroundMessage {
  return isRecord(value) && typeof value.type === 'string' && CLIENT_TO_BG_TYPES.has(value.type);
}

export function isBackgroundToClientMessage(
  value: unknown,
): value is BackgroundToClientMessage {
  return isRecord(value) && typeof value.type === 'string' && BG_TO_CLIENT_TYPES.has(value.type);
}

export async function sendRuntimeMessage<K extends ClientMessageType>(
  message: Extract<ClientToBackgroundMessage, { type: K }>,
): Promise<MessageResponse<ClientResponseMap[K]>> {
  try {
    const response = (await chrome.runtime.sendMessage(message)) as
      | MessageResponse<ClientResponseMap[K]>
      | undefined;
    if (!response || typeof response.ok !== 'boolean') {
      return errResponse('UNKNOWN', '扩展后台服务暂未响应，请重试。', { retryable: true });
    }
    return response;
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    return errResponse('UNKNOWN', '与扩展后台通信失败，请稍后重试。', {
      detail,
      retryable: true,
    });
  }
}
