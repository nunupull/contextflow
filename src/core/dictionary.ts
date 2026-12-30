// ============================================================
// ContextFlow AI 网页精翻 — 点词分词定位、原句抽取、AI 语境精准定意与多源词条融合引擎
// 100% 纯函数与零 DOM 依赖，支持全部 34+ 语种 Unicode 词汇
// ============================================================

import { getLanguageLabel, normalizeLanguageCode } from '../shared/constants';
import type {
  DictionaryEntry,
  DictionaryExampleItem,
  DictionaryMeaningItem,
  LlmProviderAdapter,
  SemanticDigest,
} from '../shared/types';
import { extractJsonObject, normalizeWhitespace } from './text';

const WORD_CORE_CHAR_RE = /[\p{L}\p{M}\u30fc]/u;
const WORD_CONNECTOR_CHAR_RE = /['’\u2018\u2019\u2010\u2011\-]/;
const VALID_LOOKUP_TOKEN_RE =
  /^[\p{L}\p{M}\u30fc][\p{L}\p{M}\u30fc'-]{0,46}[\p{L}\p{M}\u30fc]$/u;
const KATAKANA_CHAR_RE = /[\u30a0-\u30ff\uff66-\uff9f\u30fc]/;
const HAN_CHAR_RE = /[\u3400-\u4dbf\u4e00-\u9fff]/;
const HIRAGANA_CHAR_RE = /[\u3040-\u309f]/;

const COMMON_ABBREVIATIONS = new Set([
  'mr',
  'mrs',
  'ms',
  'dr',
  'prof',
  'sr',
  'jr',
  'vs',
  'etc',
  'eg',
  'e.g',
  'ie',
  'i.e',
  'cf',
  'al',
  'fig',
  'figs',
  'eq',
  'eqs',
  'no',
  'vol',
  'ch',
  'inc',
  'ltd',
  'co',
  'st',
]);

export interface ExtractedWordToken {
  word: string;
  rawWord: string;
  startOffset: number;
  endOffset: number;
}

function cleanInlineTags(raw?: string | null): string {
  if (!raw || typeof raw !== 'string') return '';
  return raw
    .replace(/<\/?[a-zA-Z][^>]*>/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function cleanPhonetic(raw?: string | null): string | undefined {
  if (!raw || typeof raw !== 'string') return undefined;
  const cleaned = cleanInlineTags(raw)
    .replace(/^[\s/[\]()]+|[\s/[\]()]+$/g, '')
    .trim();
  return cleaned || undefined;
}

/**
 * 规范化待查询单词：
 * - 剥离首尾引号、括号与标点符号；
 * - 保留词内连字符与撇号（如 `state-of-the-art`、`don't`、`l'agence`）与重音字母 `\p{L}`；
 * - 校验长度 `2..48`，拒绝纯数字、带数字编号、URL、邮箱及多词空白短语。
 */
export function normalizeLookupWord(raw: string): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';

  // 提前拦截 URL、邮箱与含空白的多词短语
  if (/\s/.test(trimmed)) return '';
  if (/^https?:\/\//i.test(trimmed) || /^www\./i.test(trimmed) || trimmed.includes('://')) {
    return '';
  }
  if (trimmed.includes('@')) return '';

  // 统一弯撇号/连字符并剥离首尾非字母符号
  const unified = trimmed
    .replace(/[’‘\u2018\u2019\u02bc]/g, "'")
    .replace(/[\u2010\u2011]/g, '-')
    .replace(/^[^\p{L}\p{M}\u30fc\d]+|[^\p{L}\p{M}\u30fc\d]+$/gu, '');

  if (unified.length < 2 || unified.length > 48) return '';
  if (/--+|''+/.test(unified)) return '';
  // 拒绝域名或路径（如 example.com, foo/bar）
  if (/[./\\_]/.test(unified)) return '';

  const lowered = unified.toLowerCase();
  if (!VALID_LOOKUP_TOKEN_RE.test(lowered)) {
    return '';
  }

  return lowered;
}

function isWordCoreChar(ch?: string): boolean {
  return Boolean(ch && WORD_CORE_CHAR_RE.test(ch));
}

function isFlankedConnector(text: string, idx: number): boolean {
  const ch = text[idx];
  if (!ch || !WORD_CONNECTOR_CHAR_RE.test(ch)) return false;
  return idx > 0 && idx + 1 < text.length && isWordCoreChar(text[idx - 1]) && isWordCoreChar(text[idx + 1]);
}

/**
 * 从一段文本与字符偏移量处精确提取完整单词 Token 及其起止下标。
 */
export function extractWordAtOffset(text: string, offset: number): ExtractedWordToken | null {
  if (!text || offset < 0 || offset > text.length) return null;

  let anchor = -1;
  if (offset < text.length && (isWordCoreChar(text[offset]) || isFlankedConnector(text, offset))) {
    anchor = offset;
  } else if (
    offset > 0 &&
    (isWordCoreChar(text[offset - 1]) || isFlankedConnector(text, offset - 1))
  ) {
    anchor = offset - 1;
  }

  if (anchor < 0) return null;

  const anchorChar = text[anchor];

  // 日语片假名专有词（如 コンテキスト / エンジン）按连续片假名切分
  if (KATAKANA_CHAR_RE.test(anchorChar)) {
    let start = anchor;
    let end = anchor + 1;
    while (start > 0 && KATAKANA_CHAR_RE.test(text[start - 1])) start--;
    while (end < text.length && KATAKANA_CHAR_RE.test(text[end])) end++;
    const rawWord = text.slice(start, end);
    const word = normalizeLookupWord(rawWord);
    return word ? { word, rawWord, startOffset: start, endOffset: end } : null;
  }

  // 无空格连续汉字或平假名：限制最大窗口，避免将整句无空格日文/中文当作单字词
  if (HAN_CHAR_RE.test(anchorChar) || HIRAGANA_CHAR_RE.test(anchorChar)) {
    const sameScript = HAN_CHAR_RE.test(anchorChar) ? HAN_CHAR_RE : HIRAGANA_CHAR_RE;
    let start = anchor;
    let end = anchor + 1;
    while (start > 0 && sameScript.test(text[start - 1]) && anchor - start < 4) start--;
    while (end < text.length && sameScript.test(text[end]) && end - start < 6) end++;
    const rawWord = text.slice(start, end);
    const word = normalizeLookupWord(rawWord);
    return word ? { word, rawWord, startOffset: start, endOffset: end } : null;
  }

  // 拉丁 / 西里尔 / 希腊 / 阿拉伯 / 韩文等分词语言：向两侧扩展字母及受字母夹持的连字符/撇号
  let start = anchor;
  let end = anchor + 1;

  while (start > 0) {
    if (isWordCoreChar(text[start - 1]) || isFlankedConnector(text, start - 1)) {
      start--;
    } else {
      break;
    }
  }

  while (end < text.length) {
    if (isWordCoreChar(text[end]) || isFlankedConnector(text, end)) {
      end++;
    } else {
      break;
    }
  }

  const rawWord = text.slice(start, end);
  const word = normalizeLookupWord(rawWord);
  if (!word) return null;

  return {
    word,
    rawWord,
    startOffset: start,
    endOffset: end,
  };
}

function isSentenceBoundary(text: string, idx: number): boolean {
  const ch = text[idx];
  if (!ch) return false;
  if (ch === '\n' || ch === '\r') return true;
  if (ch === '。' || ch === '！' || ch === '？') return true;
  if (ch === '!' || ch === '?') {
    const next = text[idx + 1];
    return !next || /[\s"'”’)\]]/.test(next);
  }
  if (ch === '.') {
    const next = text[idx + 1];
    const prev = idx > 0 ? text[idx - 1] : '';
    // 小数点（如 3.14）或连续省略号中间不切分
    if (/\d/.test(prev) && next && /\d/.test(next)) return false;
    if (next && !/[\s"'”’)\]]/.test(next)) return false;

    // 检查句点前是否为常见缩写词（如 e.g., Dr., U.S., Fig.）
    const beforeSlice = text.slice(Math.max(0, idx - 12), idx);
    const tokenMatch = /([A-Za-z.]{1,10})$/.exec(beforeSlice);
    if (tokenMatch) {
      const token = tokenMatch[1].toLowerCase().replace(/^\.+/, '');
      if (COMMON_ABBREVIATIONS.has(token)) return false;
      // 单字母缩写如 "J. R. R. Tolkien" 或 "U.S."
      if (/^[a-z]$/i.test(token) || /^(?:[a-z]\.)+[a-z]$/i.test(token)) return false;
    }
    return true;
  }
  return false;
}

/**
 * 从段落纯文本与点击字符偏移量提取完整的所在原句（严格 `<= 280` 字符）。
 */
export function extractSurroundingSentence(
  blockText: string,
  charOffset: number,
  maxChars = 280,
): string {
  if (!blockText || typeof blockText !== 'string') return '';
  const clamped = Math.max(0, Math.min(blockText.length - 1, charOffset));

  let start = clamped;
  while (start > 0) {
    if (isSentenceBoundary(blockText, start - 1)) {
      break;
    }
    start--;
  }

  let end = clamped;
  while (end < blockText.length) {
    if (isSentenceBoundary(blockText, end)) {
      end += 1;
      // 包含紧随句号后的闭合引号或括号
      while (end < blockText.length && /["'”’)\]]/.test(blockText[end])) {
        end += 1;
      }
      break;
    }
    end++;
  }

  const rawSentence = normalizeWhitespace(blockText.slice(start, end));
  if (!rawSentence) {
    return normalizeWhitespace(blockText).slice(0, maxChars);
  }
  if (rawSentence.length <= maxChars) {
    return rawSentence;
  }

  // 若单句超长（> 280 字符），以点击位置为中心截取语义窗口
  const relativeRatio =
    end > start ? Math.max(0, Math.min(1, (clamped - start) / (end - start))) : 0.5;
  const approxCenter = Math.round(relativeRatio * rawSentence.length);
  const halfWindow = Math.floor((maxChars - 4) / 2);

  let winStart = Math.max(0, approxCenter - halfWindow);
  let winEnd = Math.min(rawSentence.length, winStart + (maxChars - 4));
  if (winEnd - winStart < maxChars - 4) {
    winStart = Math.max(0, winEnd - (maxChars - 4));
  }

  if (winStart > 0) {
    const nextSpace = rawSentence.indexOf(' ', winStart);
    if (nextSpace > winStart && nextSpace - winStart <= 16) {
      winStart = nextSpace + 1;
    }
  }
  if (winEnd < rawSentence.length) {
    const prevSpace = rawSentence.lastIndexOf(' ', winEnd);
    if (prevSpace > winStart + 40 && winEnd - prevSpace <= 16) {
      winEnd = prevSpace;
    }
  }

  const prefix = winStart > 0 ? '…' : '';
  const suffix = winEnd < rawSentence.length ? '…' : '';
  return `${prefix}${rawSentence.slice(winStart, winEnd).trim()}${suffix}`.slice(0, maxChars);
}

export interface EnrichWordWithLlmParams {
  adapter: LlmProviderAdapter;
  word: string;
  sentence?: string;
  pageTitle?: string;
  targetLang: string;
  expertBadge?: string;
  digest?: SemanticDigest;
  hasAuthoritativeBase: boolean;
  signal?: AbortSignal;
}

export interface EnrichWordWithLlmOutput {
  patch: Partial<DictionaryEntry>;
  usage: {
    inputTokens: number;
    outputTokens: number;
    cachedTokens: number;
    latencyMs: number;
  };
}

interface RawLlmDictJson {
  lemma?: unknown;
  contextualPos?: unknown;
  contextualGloss?: unknown;
  contextualMeaning?: unknown;
  ukPhonetic?: unknown;
  usPhonetic?: unknown;
  meanings?: unknown;
  examples?: unknown;
  etymology?: unknown;
}

const LEADING_POS_PREFIX_RE = /^(?:[a-zA-Z]{1,8}\.(?:[\/&][a-zA-Z]{1,8}\.)*)\s+/;
const PARENTHETICAL_NOTE_RE = /（[^）]*）|\([^)]*\)|【[^】]*】|\[[^\]]*\]/g;
const LEADING_PAREN_TAGS_RE = /^(?:\s*(?:（[^）]*）|\([^)]*\)|【[^】]*】|\[[^\]]*\]))+\s*/;
const CONTEXT_BOILERPLATE_PREFIX_RE =
  /^(?:在?(?:本文|当前|此处|这句|该句|本句|全文|上下文)[^，,：:“「『；;。]{0,18}?(?:语境(?:中|下|里))?(?:特指|意指|是指|指的?是|指|意为|表示|译为|译作|作|即|系|是)|(?:此处|文中|句中|这里)(?:特指|意指|是指|指|意为|表示|译为|是)|(?:特指|意指|是指|指的?是|意为|表示|译为|即))\s*/u;

function stripSurroundingGlossNoise(raw: string): string {
  return cleanInlineTags(raw)
    .replace(
      /^[~"'“”‘’「」『』【】《》()（）[\].,，。；;：:、/·\-—\s]+|[~"'“”‘’「」『』【】《》()（）[\].,，。；;：:、/·\-—\s]+$/g,
      '',
    )
    .trim();
}

function clampConciseGloss(raw: string, maxLen: number): string {
  const cleaned = stripSurroundingGlossNoise(raw);
  if (!cleaned) return '';
  if (cleaned.length <= maxLen) return cleaned;

  // 若中文定语偏正短语超长（如“分布式行动者的自主主体能动性”），优先提取“的”后的核心名词义项
  if (cleaned.includes('的')) {
    const parts = cleaned
      .split('的')
      .map((p) => stripSurroundingGlossNoise(p))
      .filter(Boolean);
    for (let i = parts.length - 1; i >= 1; i--) {
      const candidate = parts.slice(i).join('的');
      if (candidate.length >= 2 && candidate.length <= maxLen) {
        return candidate;
      }
    }
  }

  // 拉丁/多词语言释义：尽量按空格词界裁剪
  if (/\s/.test(cleaned)) {
    const words = cleaned.split(/\s+/);
    let acc = '';
    for (const w of words) {
      const next = acc ? `${acc} ${w}` : w;
      if (next.length > maxLen) break;
      acc = next;
    }
    const wordClamped = stripSurroundingGlossNoise(acc);
    if (wordClamped.length >= 2) {
      return wordClamped;
    }
  }

  return stripSurroundingGlossNoise(cleaned.slice(0, maxLen));
}

/**
 * 从词典条目中外科手术级提取超短行内词义微注（默认 `<= 10` 字符，零标点零冗余套话）：
 * 1) 优先采用 `entry.contextualGloss`；
 * 2) 次选从 `entry.contextualMeaning` 提取中文引号 `「...」`/`“...”` 核心词或剥离语境套话后的首个精炼分句；
 * 3) 兜底从 `entry.meanings[0]?.defZh`（或 `defEn`）剥离词性前缀与括号注释后提取首个简明义项。
 */
export function extractConciseWordGloss(
  entry: Partial<DictionaryEntry> | null | undefined,
  maxLen = 10,
): string {
  if (!entry) return '';
  const limit = Math.max(2, Math.floor(maxLen));

  if (typeof entry.contextualGloss === 'string' && entry.contextualGloss.trim()) {
    const withoutNotes = cleanInlineTags(entry.contextualGloss)
      .replace(LEADING_POS_PREFIX_RE, '')
      .replace(PARENTHETICAL_NOTE_RE, '');
    const gloss = clampConciseGloss(withoutNotes, limit);
    if (gloss) return gloss;
  }

  if (typeof entry.contextualMeaning === 'string' && entry.contextualMeaning.trim()) {
    const cm = cleanInlineTags(entry.contextualMeaning);
    const quoteMatch =
      /「([^」/，,；;。（）()]+)|“([^”/，,；;。（）()]+)|『([^』/，,；;。（）()]+)/.exec(cm);
    if (quoteMatch) {
      const quoted = clampConciseGloss(
        quoteMatch[1] || quoteMatch[2] || quoteMatch[3] || '',
        limit,
      );
      if (quoted) return quoted;
    }

    const stripped = cm
      .replace(LEADING_PAREN_TAGS_RE, '')
      .replace(CONTEXT_BOILERPLATE_PREFIX_RE, '')
      .replace(PARENTHETICAL_NOTE_RE, '')
      .replace(LEADING_POS_PREFIX_RE, '');
    const firstClause = stripped
      .split(/[；;，,。、/：:]/)
      .map((s) => stripSurroundingGlossNoise(s))
      .find(Boolean);
    if (firstClause) {
      const clamped = clampConciseGloss(firstClause, limit);
      if (clamped) return clamped;
    }
  }

  if (Array.isArray(entry.meanings)) {
    for (const m of entry.meanings) {
      if (!m) continue;
      const rawDef = cleanInlineTags(m.defZh) || cleanInlineTags(m.defEn);
      if (!rawDef) continue;
      const withoutPosAndNotes = rawDef
        .replace(LEADING_POS_PREFIX_RE, '')
        .replace(PARENTHETICAL_NOTE_RE, '')
        .replace(LEADING_POS_PREFIX_RE, '');
      const firstSense = withoutPosAndNotes
        .split(/[；;，,、/。]/)
        .map((s) => stripSurroundingGlossNoise(s))
        .find(Boolean);
      if (firstSense) {
        const clamped = clampConciseGloss(firstSense, limit);
        if (clamped) return clamped;
      }
    }
  }

  return '';
}

/**
 * 调用用户 BYOK 大模型结合所在原句与网页主题进行语境精准定意；
 * 当查非英语词汇（法/德/日/西/俄等）或罕见新造词缺少权威底表时，同步补全音标、多义项与双语例句。
 */
export async function enrichWordWithLlmContext(
  params: EnrichWordWithLlmParams,
): Promise<EnrichWordWithLlmOutput> {
  const targetNorm = normalizeLanguageCode(params.targetLang || 'zh-CN');
  const targetLabel = getLanguageLabel(targetNorm);
  const badge = params.expertBadge || params.digest?.domainBadge || '通用';

  const systemLines: string[] = [
    `你是 ContextFlow 权威双语词典与学术语境训诂专家（当前领域：${badge}，目标释义语言：${targetLabel} [${targetNorm}]）。`,
    '请结合用户点击单词所在的真实网页原句，精准判定该词在**当前这句原话**中的确切词性、2~6 字超短行内微注词义 `contextualGloss`（直接给出最贴切的核心译词，如“主体能动性”，不带任何标点、括号或套话）以及简明语境释义 `contextualMeaning`（控制在 36 字以内，严禁复读整句）。',
  ];

  if (params.hasAuthoritativeBase) {
    systemLines.push(
      '由于本地权威词典已具备完整常规词条，你只需专注填写 `lemma`、`contextualPos`、`contextualGloss` 与 `contextualMeaning`（`meanings` 与 `examples` 留空数组 `[]` 即可，确保极速返回）。',
    );
  } else {
    systemLines.push(
      `当前词汇未命中本地英语词库（可能为法语/德语/日语/西语等多语种词汇、变位形式或专业新词），请同时提供标准国际音标/读音（\`ukPhonetic\`/\`usPhonetic\` 不带斜杠）、词典原型 \`lemma\`、超短行内词义 \`contextualGloss\`、1-3 个核心词性释义 \`meanings\`（\`defZh\` 用${targetLabel}）、1-2 句地道双语例句 \`examples\` 以及简短词源 \`etymology\`。`,
    );
  }

  systemLines.push(
    '严格只输出合法 JSON 对象（严禁任何解释或 Markdown 围栏），结构如下：',
    '{"lemma":"词典原型","contextualPos":"n.","contextualGloss":"超短行内词义","contextualMeaning":"在当前原句中的精准义项","ukPhonetic":"","usPhonetic":"","meanings":[{"pos":"n.","defZh":"核心释义","defEn":"concise gloss"}],"examples":[{"sourceText":"原语例句","targetText":"译文","origin":"AI 语境例句"}],"etymology":""}',
  );

  const userLines: string[] = [`待解析单词：${params.word}`];
  if (params.sentence?.trim()) {
    userLines.push(`所在网页原句：${params.sentence.trim().slice(0, 320)}`);
  }
  if (params.pageTitle?.trim()) {
    userLines.push(`文章标题：《${params.pageTitle.trim().slice(0, 140)}》`);
  }
  if (params.digest?.globalSummary) {
    userLines.push(`全文主题摘要：${params.digest.globalSummary.slice(0, 200)}`);
  }

  const res = await params.adapter.chat({
    messages: [
      { role: 'system', content: systemLines.join('\n') },
      { role: 'user', content: userLines.join('\n') },
    ],
    jsonMode: true,
    temperature: 0.1,
    maxTokens: params.hasAuthoritativeBase ? 768 : 900,
    signal: params.signal,
  });

  const parsed = extractJsonObject<RawLlmDictJson>(res.content);
  const patch: Partial<DictionaryEntry> = {};

  if (parsed) {
    const lemma = cleanInlineTags(typeof parsed.lemma === 'string' ? parsed.lemma : '');
    if (lemma) patch.lemma = lemma;

    const contextualPos = cleanInlineTags(
      typeof parsed.contextualPos === 'string' ? parsed.contextualPos : '',
    );
    if (contextualPos) patch.contextualPos = contextualPos;

    const contextualGloss = stripSurroundingGlossNoise(
      typeof parsed.contextualGloss === 'string' ? parsed.contextualGloss : '',
    );
    if (contextualGloss) patch.contextualGloss = contextualGloss.slice(0, 12);

    const contextualMeaning = cleanInlineTags(
      typeof parsed.contextualMeaning === 'string' ? parsed.contextualMeaning : '',
    );
    if (contextualMeaning) patch.contextualMeaning = contextualMeaning;

    const ukPhonetic = cleanPhonetic(
      typeof parsed.ukPhonetic === 'string' ? parsed.ukPhonetic : undefined,
    );
    if (ukPhonetic) patch.ukPhonetic = ukPhonetic;

    const usPhonetic = cleanPhonetic(
      typeof parsed.usPhonetic === 'string' ? parsed.usPhonetic : undefined,
    );
    if (usPhonetic) patch.usPhonetic = usPhonetic;

    const etymology = cleanInlineTags(
      typeof parsed.etymology === 'string' ? parsed.etymology : '',
    );
    if (etymology) patch.etymology = etymology.slice(0, 240);

    if (Array.isArray(parsed.meanings)) {
      const meanings: DictionaryMeaningItem[] = [];
      for (const rawM of parsed.meanings.slice(0, 5)) {
        if (!rawM || typeof rawM !== 'object') continue;
        const m = rawM as Record<string, unknown>;
        const pos = cleanInlineTags(typeof m.pos === 'string' ? m.pos : '');
        const defZh = cleanInlineTags(typeof m.defZh === 'string' ? m.defZh : '');
        const defEn = cleanInlineTags(typeof m.defEn === 'string' ? m.defEn : '');
        if (!defZh && !defEn) continue;
        meanings.push({
          pos,
          defZh: defZh || defEn,
          ...(defEn ? { defEn } : {}),
        });
      }
      if (meanings.length > 0) {
        patch.meanings = meanings;
      }
    }

    if (Array.isArray(parsed.examples)) {
      const examples: DictionaryExampleItem[] = [];
      for (const rawEx of parsed.examples.slice(0, 3)) {
        if (!rawEx || typeof rawEx !== 'object') continue;
        const ex = rawEx as Record<string, unknown>;
        const sourceText = cleanInlineTags(
          typeof ex.sourceText === 'string' ? ex.sourceText : '',
        );
        const targetText = cleanInlineTags(
          typeof ex.targetText === 'string' ? ex.targetText : '',
        );
        const origin = cleanInlineTags(typeof ex.origin === 'string' ? ex.origin : '') || 'AI 语境例句';
        if (!sourceText) continue;
        examples.push({ sourceText, targetText, origin });
      }
      if (examples.length > 0) {
        patch.examples = examples;
      }
    }
  }

  return {
    patch,
    usage: {
      inputTokens: res.inputTokens,
      outputTokens: res.outputTokens,
      cachedTokens: res.cachedTokens,
      latencyMs: res.latencyMs,
    },
  };
}

/**
 * 融合本地权威词典底表与 AI 语境补丁，保留柯林斯星级、音标音频、词形变形等权威属性。
 */
export function mergeDictionaryEntries(
  base: DictionaryEntry | null,
  aiPatch: Partial<DictionaryEntry>,
  word: string,
): DictionaryEntry {
  const cleanWord = base?.word || aiPatch.word || normalizeLookupWord(word) || word.trim();
  const hasAuth = Boolean(
    base &&
      (base.meanings.length > 0 ||
        Boolean(base.ukPhonetic || base.usPhonetic) ||
        base.examples.length > 0),
  );
  const hasAi = Boolean(
    aiPatch.contextualGloss ||
      aiPatch.contextualMeaning ||
      (aiPatch.meanings && aiPatch.meanings.length > 0) ||
      (aiPatch.examples && aiPatch.examples.length > 0),
  );

  let mergedMeanings: DictionaryMeaningItem[] = [];
  if (base && base.meanings.length > 0) {
    // 若底表仅来自纯英文 Free Dictionary API（defZh === defEn 且无中文），而 AI 补全了中文释义，则优先展示中文双解
    const baseIsEnglishOnly = base.meanings.every(
      (m) => m.defEn === m.defZh && !/[\u4e00-\u9fff]/.test(m.defZh),
    );
    if (baseIsEnglishOnly && aiPatch.meanings && aiPatch.meanings.length > 0) {
      mergedMeanings = aiPatch.meanings.map((am, idx) => ({
        ...am,
        defEn: am.defEn || base.meanings[idx]?.defEn,
      }));
    } else {
      mergedMeanings = base.meanings;
    }
  } else if (aiPatch.meanings && aiPatch.meanings.length > 0) {
    mergedMeanings = aiPatch.meanings;
  }

  let mergedExamples: DictionaryExampleItem[] = [];
  if (base && base.examples.length > 0) {
    mergedExamples = [...base.examples];
    if (mergedExamples.length < 2 && aiPatch.examples && aiPatch.examples.length > 0) {
      for (const ex of aiPatch.examples) {
        if (
          mergedExamples.length < 4 &&
          !mergedExamples.some((b) => b.sourceText.toLowerCase() === ex.sourceText.toLowerCase())
        ) {
          mergedExamples.push(ex);
        }
      }
    }
  } else if (aiPatch.examples && aiPatch.examples.length > 0) {
    mergedExamples = aiPatch.examples;
  }

  const ukPhonetic = cleanPhonetic(base?.ukPhonetic) || cleanPhonetic(aiPatch.ukPhonetic);
  const usPhonetic = cleanPhonetic(base?.usPhonetic) || cleanPhonetic(aiPatch.usPhonetic);
  const lemma = base?.lemma || aiPatch.lemma;
  const contextualGloss = aiPatch.contextualGloss || base?.contextualGloss;
  const contextualMeaning = aiPatch.contextualMeaning || base?.contextualMeaning;
  const contextualPos = aiPatch.contextualPos || base?.contextualPos;
  const etymology = base?.etymology || aiPatch.etymology;

  const providerSource: DictionaryEntry['providerSource'] =
    hasAuth && hasAi ? 'authoritative+ai' : hasAuth ? 'authoritative' : 'ai';

  return {
    word: cleanWord,
    ...(lemma ? { lemma } : {}),
    ...(ukPhonetic ? { ukPhonetic } : {}),
    ...(usPhonetic ? { usPhonetic } : {}),
    ...(base?.ukAudioQuery || aiPatch.ukAudioQuery
      ? { ukAudioQuery: base?.ukAudioQuery || aiPatch.ukAudioQuery }
      : {}),
    ...(base?.usAudioQuery || aiPatch.usAudioQuery
      ? { usAudioQuery: base?.usAudioQuery || aiPatch.usAudioQuery }
      : {}),
    ...(base?.ukAudioUrl || aiPatch.ukAudioUrl
      ? { ukAudioUrl: base?.ukAudioUrl || aiPatch.ukAudioUrl }
      : {}),
    ...(base?.usAudioUrl || aiPatch.usAudioUrl
      ? { usAudioUrl: base?.usAudioUrl || aiPatch.usAudioUrl }
      : {}),
    ...(base?.collinsStar ?? aiPatch.collinsStar
      ? { collinsStar: base?.collinsStar ?? aiPatch.collinsStar }
      : {}),
    ...(base?.examTags && base.examTags.length > 0
      ? { examTags: base.examTags }
      : aiPatch.examTags && aiPatch.examTags.length > 0
        ? { examTags: aiPatch.examTags }
        : {}),
    ...(contextualGloss ? { contextualGloss } : {}),
    ...(contextualMeaning ? { contextualMeaning } : {}),
    ...(contextualPos ? { contextualPos } : {}),
    meanings: mergedMeanings,
    ...(base?.collinsMeanings && base.collinsMeanings.length > 0
      ? { collinsMeanings: base.collinsMeanings }
      : {}),
    ...(base?.wordForms && base.wordForms.length > 0
      ? { wordForms: base.wordForms }
      : aiPatch.wordForms && aiPatch.wordForms.length > 0
        ? { wordForms: aiPatch.wordForms }
        : {}),
    examples: mergedExamples,
    ...(etymology ? { etymology } : {}),
    ...(base?.synonyms && base.synonyms.length > 0 ? { synonyms: base.synonyms } : {}),
    providerSource,
    fetchedAt: Date.now(),
  };
}
