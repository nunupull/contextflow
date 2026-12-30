// ============================================================
// ContextFlow AI 网页精翻 — 共享严格 TypeScript 类型契约
// 100% 纯净网页双语 AI 精翻扩展模型（零 chrome.* / DOM 依赖）
// ============================================================

export type DeepPartial<T> = {
  [K in keyof T]?: T[K] extends Array<infer U>
    ? Array<U>
    : T[K] extends (...args: never[]) => unknown
      ? T[K]
      : T[K] extends object
        ? DeepPartial<T[K]>
        : T[K];
};

// ============================================================
// 1. 语言与模型服务（BYOK LLM Providers）
// ============================================================

export interface LanguageOption {
  code: string;
  label: string;
  nativeLabel: string;
  rtl?: boolean;
}

export type LlmProviderKind = 'openai-compatible' | 'gemini' | 'anthropic';

export interface LlmProfile {
  id: string;
  name: string;
  kind: LlmProviderKind;
  baseUrl: string;
  apiKey: string;
  model: string;
  availableModels?: string[];
  supportsJsonMode?: boolean;
  /** Gemini 2.5 thinkingBudget（默认 0 以实现极速低成本网页翻译） */
  thinkingBudget?: number;
  extraHeaders?: Record<string, string>;
  isPreset?: boolean;
}

export interface LlmChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
  /** 标记静态系统前缀，供 Anthropic 等支持显式前缀缓存断点的接口启用 Prompt Cache */
  cacheable?: boolean;
}

export interface LlmChatOptions {
  messages: LlmChatMessage[];
  temperature?: number;
  maxTokens?: number;
  jsonMode?: boolean;
  signal?: AbortSignal;
  /** 流式增量文本回调（仅 chatStream 使用） */
  onTextDelta?: (delta: string, snapshot: string) => void;
}

export interface LlmChatResult {
  content: string;
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
  model: string;
  latencyMs: number;
}

export interface LlmProviderAdapter {
  readonly id: string;
  readonly profile: LlmProfile;
  chat(options: LlmChatOptions): Promise<LlmChatResult>;
  chatStream?(options: LlmChatOptions): Promise<LlmChatResult>;
  healthCheck(signal?: AbortSignal): Promise<HealthCheckResult>;
}

// ============================================================
// 2. AI 专家路由 + 全文上下文语义预读（Semantic Pre-Flight）
// ============================================================

export type BuiltinAiExpertId =
  | 'auto'
  | 'general'
  | 'humanities-essay'
  | 'academic'
  | 'tech-code'
  | 'finance'
  | 'news'
  | 'social-x'
  | 'medical'
  | 'legal'
  | 'literature'
  | 'ecommerce'
  | 'gaming'
  | 'design-product'
  | 'marketing'
  | 'colloquial'
  | 'literal'
  | 'classical-elegant'
  | 'web3-crypto';

export type AiExpertId = BuiltinAiExpertId | (string & {});

export type AiExpertCategory = 'smart' | 'domain' | 'style';

export interface BuiltinAiExpertMeta {
  id: BuiltinAiExpertId;
  name: string;
  badge: string;
  category: AiExpertCategory;
  description: string;
  sampleDomains: string[];
  systemPrompt: string;
}

export interface CustomAiExpert {
  id: string;
  name: string;
  badge: string;
  description?: string;
  systemPrompt: string;
  // 支持域名或通配符规则，例如 *.noemamag.com 或 docs.example.com/guide*
  urlPatterns?: string[];
}

export interface GlossaryEntry {
  source: string;
  target: string;
  note?: string;
  keepOriginal?: boolean;
  autoExtracted?: boolean;
}

export interface SemanticDigest {
  expertId: string;
  domainBadge: string;
  confidence: number;
  globalSummary: string;
  styleRegister: string;
  detectedSourceLang?: string;
  glossary: GlossaryEntry[];
  generatedBy: 'llm' | 'heuristic';
  createdAt: number;
}

// ============================================================
// 3. 网页排版主题、状态机与选区精翻
// ============================================================

export type WebpageDisplayMode = 'bilingual' | 'translation-only';

export type WebpageThemePreset =
  | 'classic-line'
  | 'immersive-clean'
  | 'dashed-underline'
  | 'learning-blur';

export type StatusToastMode = 'auto-hide' | 'minimal';

export type UiLabelTranslateMode = 'auto' | 'always' | 'off';

export type DictionaryTriggerMode = 'click' | 'dblclick' | 'alt-click' | 'off';

export type WordTraceStyle = 'inline-pill' | 'ruby-above';

export interface WebpageThemeMeta {
  id: WebpageThemePreset;
  label: string;
  shortLabel: string;
  description: string;
}

export type WebpageTranslatePhase = 'idle' | 'analyzing' | 'translating' | 'ready' | 'error';

export type WebErrorCode =
  | 'LLM_NOT_CONFIGURED'
  | 'LLM_AUTH_FAILED'
  | 'LLM_RATE_LIMITED'
  | 'LLM_BAD_RESPONSE'
  | 'LLM_ERROR'
  | 'NETWORK_ERROR'
  | 'UNSUPPORTED_TAB'
  | 'CONTENT_INJECTION_FAILED'
  | 'ABORTED'
  | 'UNKNOWN';

export interface WebAppError {
  code: WebErrorCode;
  message: string;
  detail?: string;
  retryable: boolean;
}

export interface WebpageTranslateState {
  tabId?: number;
  url?: string;
  hostname?: string;
  active: boolean;
  phase: WebpageTranslatePhase;
  translatedBlocks: number;
  totalBlocks: number;
  cachedBlocks?: number;
  resolvedExpertId?: string;
  resolvedExpertBadge?: string;
  termCount?: number;
  digest?: SemanticDigest;
  displayMode: WebpageDisplayMode;
  theme?: WebpageThemePreset;
  uiLabelsActive?: boolean;
  error?: string;
  errorCode?: WebErrorCode;
  updatedAt?: number;
}

export interface SelectionTranslateResult {
  translation: string;
  resolvedExpertId: string;
  resolvedExpertBadge: string;
  note?: string;
  cached?: boolean;
}

// ============================================================
// 3.5 点词权威词典 + 生词本（Dictionary & Vocabulary Wordbook）
// ============================================================

export interface DictionaryMeaningItem {
  pos: string;
  posLabel?: string;
  defZh: string;
  defEn?: string;
}

export interface DictionaryExampleItem {
  sourceText: string;
  targetText: string;
  origin?: string;
}

export interface DictionaryWordForm {
  label: string;
  value: string;
}

export interface DictionaryEntry {
  word: string;
  lemma?: string;
  ukPhonetic?: string;
  usPhonetic?: string;
  ukAudioQuery?: string;
  usAudioQuery?: string;
  ukAudioUrl?: string;
  usAudioUrl?: string;
  collinsStar?: number;
  examTags?: string[];
  contextualGloss?: string;
  contextualMeaning?: string;
  contextualPos?: string;
  meanings: DictionaryMeaningItem[];
  collinsMeanings?: DictionaryMeaningItem[];
  wordForms?: DictionaryWordForm[];
  examples: DictionaryExampleItem[];
  etymology?: string;
  synonyms?: string[];
  providerSource: 'authoritative+ai' | 'authoritative' | 'ai';
  fetchedAt: number;
}

export interface WordbookContextSnapshot {
  sentence: string;
  sentenceTranslation?: string;
  contextualMeaning?: string;
  pageTitle: string;
  pageUrl: string;
  hostname: string;
  capturedAt: number;
}

export type WordbookMasteryStatus = 'learning' | 'mastered';

export interface WordbookEntry {
  id: string;
  word: string;
  rawQueriedWord?: string;
  ukPhonetic?: string;
  usPhonetic?: string;
  ukAudioQuery?: string;
  usAudioQuery?: string;
  ukAudioUrl?: string;
  usAudioUrl?: string;
  collinsStar?: number;
  examTags: string[];
  contextualGloss?: string;
  contextualMeaning?: string;
  meanings: DictionaryMeaningItem[];
  examples: DictionaryExampleItem[];
  wordForms?: DictionaryWordForm[];
  etymology?: string;
  contexts: WordbookContextSnapshot[];
  lookupCount: number;
  starred: boolean;
  status: WordbookMasteryStatus;
  note?: string;
  createdAt: number;
  updatedAt: number;
  lastReviewedAt?: number;
}

export interface WordbookStats {
  totalCount: number;
  todayCount: number;
  frequentCount: number;
  starredCount: number;
  learningCount: number;
  masteredCount: number;
}

export interface DictionaryLookupResponse {
  entry: DictionaryEntry;
  wordbookEntry?: WordbookEntry;
  savedInWordbook: boolean;
  wordbookTotal: number;
}

export interface WordAudioResponse {
  dataUrl?: string;
  fallbackLang: string;
}

// ============================================================
// 4. 扩展全局配置（WebRefineSettings）
// ============================================================

export interface WebRefineSettings {
  schemaVersion: number;
  llm: {
    activeProfileId: string;
    fallbackProfileId?: string;
    profiles: LlmProfile[];
    temperature: number;
  };
  translation: {
    sourceLang: string;
    targetLang: string;
    concurrency: number;
    batchSize: number;
    autoTranslateDomains: string[];
    excludedDomains: string[];
    customGlossary: GlossaryEntry[];
  };
  refine: {
    enabled: boolean;
    expertId: AiExpertId;
    customExperts: CustomAiExpert[];
  };
  display: {
    mode: WebpageDisplayMode;
    theme: WebpageThemePreset;
    floatingBall: boolean;
    selectionPopup: boolean;
    fontScalePercent: number;
    statusToastMode: StatusToastMode;
    translateUiLabels?: UiLabelTranslateMode;
  };
  dictionary: {
    enabled: boolean;
    triggerMode: DictionaryTriggerMode;
    autoSaveToWordbook: boolean;
    aiContextEnrich: boolean;
    pronunciationAccent: 'us' | 'uk';
    autoPronounce: boolean;
    wordTrace: boolean;
    traceStyle: WordTraceStyle;
    autoTraceWordbook: boolean;
    apiBaseUrlOverride?: string;
  };
  cache: {
    enabled: boolean;
    maxEntries: number;
  };
}

// ============================================================
// 5. 缓存统计、健康检查与用量遥测
// ============================================================

export interface HealthCheckResult {
  ok: boolean;
  latencyMs?: number;
  message?: string;
  errorCode?: WebErrorCode;
  error?: string;
}

export interface CacheStats {
  entryCount: number;
  digestCount: number;
  estimatedBytes: number;
  maxEntries: number;
  hitCount: number;
}

export interface ProviderUsageStat {
  requests: number;
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
  estimatedCostUsd: number;
  avgLatencyMs: number;
  errors: number;
}

export interface UsageTelemetry {
  totalInputTokens: number;
  totalOutputTokens: number;
  totalCachedTokens: number;
  totalRequests: number;
  cacheHits: number;
  pagesTranslated: number;
  paragraphsTranslated: number;
  estimatedCostUsd: number;
  byProvider: Record<string, ProviderUsageStat>;
  lastResetAt: number;
}
