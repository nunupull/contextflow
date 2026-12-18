// ============================================================
// ContextFlow AI 网页精翻 — 多语文本清洗、语种特征检测与 JSON 提取工具
// 零 DOM 依赖，安全兼容 34 种全球语言（含 CJK / 欧洲重音字符 / 西里尔 / RTL）
// ============================================================

const CJK_CHAR_GLOBAL_RE =
  /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uac00-\ud7af\uff66-\uff9f]/g;
const HANGUL_RE = /[\uac00-\ud7af\u1100-\u11ff\u3130-\u318f]/;
const JAPANESE_KANA_RE = /[\u3040-\u30ff\uff66-\uff9f]/;
const HAN_RE = /[\u3400-\u4dbf\u4e00-\u9fff]/;
const CYRILLIC_RE = /[\u0400-\u04ff]/;
const UKRAINIAN_CYRILLIC_RE = /[іїєґІЇЄҐ]/;
const ARABIC_RE = /[\u0600-\u06ff\u0750-\u077f]/;
const PERSIAN_SPECIFIC_RE = /[پچژگ]/;
const HEBREW_RE = /[\u0590-\u05ff]/;
const THAI_RE = /[\u0e00-\u0e7f]/;
const DEVANAGARI_RE = /[\u0900-\u097f]/;
const BENGALI_RE = /[\u0980-\u09ff]/;
const GREEK_RE = /[\u0370-\u03ff]/;
const UNICODE_LETTER_RE = /\p{L}/u;

export function isCjkDominant(text: string): boolean {
  const cleaned = text.replace(/\s+/g, '');
  if (!cleaned) return false;
  const matches = cleaned.match(CJK_CHAR_GLOBAL_RE);
  if (!matches) return false;
  return matches.length / cleaned.length >= 0.35;
}

/**
 * 基于高区分度文字脚本与常见欧洲语言特征词快速推断源语言代码（< 0.1ms，零网络开销）
 */
export function detectScriptLanguageHint(text?: string): string | undefined {
  if (!text) return undefined;
  const trimmed = text.trim();
  if (!trimmed) return undefined;

  let kana = 0;
  let hangul = 0;
  let han = 0;
  let cyrillic = 0;
  let ukrainian = 0;
  let arabic = 0;
  let persian = 0;
  let hebrew = 0;
  let thai = 0;
  let greek = 0;
  let devanagari = 0;
  let bengali = 0;

  const limit = Math.min(trimmed.length, 1800);
  for (let i = 0; i < limit; i++) {
    const ch = trimmed[i];
    const code = ch.charCodeAt(0);
    if (code < 0x0370) continue;

    if (JAPANESE_KANA_RE.test(ch)) kana++;
    else if (HANGUL_RE.test(ch)) hangul++;
    else if (HAN_RE.test(ch)) han++;
    else if (CYRILLIC_RE.test(ch)) {
      cyrillic++;
      if (UKRAINIAN_CYRILLIC_RE.test(ch)) ukrainian++;
    } else if (ARABIC_RE.test(ch)) {
      arabic++;
      if (PERSIAN_SPECIFIC_RE.test(ch)) persian++;
    } else if (HEBREW_RE.test(ch)) hebrew++;
    else if (THAI_RE.test(ch)) thai++;
    else if (GREEK_RE.test(ch)) greek++;
    else if (DEVANAGARI_RE.test(ch)) devanagari++;
    else if (BENGALI_RE.test(ch)) bengali++;
  }

  if (kana > 0 && kana + han >= hangul) return 'ja';
  if (hangul > 0) return 'ko';

  const nonCjkCandidates: Array<{ lang: string; count: number }> = [
    { lang: ukrainian > 0 ? 'uk' : 'ru', count: cyrillic },
    { lang: persian >= 2 ? 'fa' : 'ar', count: arabic },
    { lang: 'he', count: hebrew },
    { lang: 'th', count: thai },
    { lang: 'el', count: greek },
    { lang: 'hi', count: devanagari },
    { lang: 'bn', count: bengali },
  ];
  nonCjkCandidates.sort((a, b) => b.count - a.count);
  if (nonCjkCandidates[0].count > 0 && nonCjkCandidates[0].count >= han) {
    return nonCjkCandidates[0].lang;
  }

  if (han > 0) return 'zh-CN';

  // 拉丁文字细分启发式（法/德/西/葡/意/越南语高频特征）
  const sampleLower = ` ${trimmed.slice(0, 1200).toLowerCase()} `;
  if (/[ăâđêôơưạảấầẩẫậắằẳẵặẹẻẽếềểễệỉịọỏốồổỗộớờởỡợụủứừửữựỳỵỷỹ]/i.test(sampleLower)) {
    return 'vi';
  }
  if (
    /[œæçéèêëàâùûîï]/i.test(sampleLower) &&
    /\b(les|des|est|dans|pour|avec|une|sur|pas|plus|cette|sont)\b/.test(sampleLower)
  ) {
    return 'fr';
  }
  if (
    /[äöüß]/i.test(sampleLower) &&
    /\b(der|die|das|und|nicht|mit|auf|für|eine|sich|ist)\b/.test(sampleLower)
  ) {
    return 'de';
  }
  if (
    /[ñ¿¡áéíóú]/i.test(sampleLower) &&
    /\b(los|las|del|para|con|una|por|como|más|pero|sus)\b/.test(sampleLower)
  ) {
    return 'es';
  }

  if (UNICODE_LETTER_RE.test(trimmed)) {
    return 'en';
  }
  return undefined;
}

/**
 * 判断一段纯文本是否已经主要由目标语言书写（若是，则无需重复翻译）。
 * 例如目标语言为 zh-CN 时，纯中文段落占比 >= 68% 且无假名则跳过；日语含假名的段落绝不误判为中文！
 */
export function isAlreadyInTargetLanguage(text: string, targetLang: string): boolean {
  const cleaned = text
    .replace(/<x\d+>|<\/x\d+>|<v\d+\s*\/>/g, '')
    .replace(/[\s\d\p{P}\p{S}]+/gu, '');
  if (cleaned.length < 2) return true;

  const target = targetLang.toLowerCase();
  let han = 0;
  let kana = 0;
  let hangul = 0;
  let arabic = 0;
  let hebrew = 0;
  let cyrillic = 0;
  let latin = 0;

  for (const ch of cleaned) {
    if (JAPANESE_KANA_RE.test(ch)) kana++;
    else if (HANGUL_RE.test(ch)) hangul++;
    else if (HAN_RE.test(ch)) han++;
    else if (ARABIC_RE.test(ch)) arabic++;
    else if (HEBREW_RE.test(ch)) hebrew++;
    else if (CYRILLIC_RE.test(ch)) cyrillic++;
    else if (/[A-Za-z\u00C0-\u024F]/.test(ch)) latin++;
  }

  const total = cleaned.length;

  if (target.startsWith('zh') || target === 'yue') {
    // 日语段落往往含有大量汉字 + 平片假名，有假名时绝不能当作中文跳过！
    if (kana >= 2) return false;
    return han / total >= 0.68;
  }
  if (target === 'ja') {
    return kana >= 2 && (kana + han) / total >= 0.65;
  }
  if (target === 'ko') {
    return hangul / total >= 0.6;
  }
  if (target === 'ar' || target === 'fa') {
    return arabic / total >= 0.6;
  }
  if (target === 'he') {
    return hebrew / total >= 0.6;
  }
  if (target === 'ru' || target === 'uk') {
    return cyrillic / total >= 0.65;
  }
  if (target === 'en') {
    // 含重音符号的法/德/西语虽是拉丁字母，但不能盲目视同英语跳过
    const hasNonAsciiLatin = /[\u00C0-\u024F]/.test(cleaned);
    if (hasNonAsciiLatin) return false;
    const hint = detectScriptLanguageHint(text);
    if (hint && hint !== 'en') return false;
    // 仅当用户显式将目标语言设为 en，且该段无任何非拉丁文字时，仍需检查是否真的是英文常见词
    if (han + kana + hangul + arabic + hebrew + cyrillic > 0) return false;
    return /\b(the|and|that|with|from|this|have|are|was|for|not|but)\b/i.test(text) && latin / total >= 0.85;
  }

  return false;
}

/** 剥离推理模型（DeepSeek-R1 / Qwen3 / Claude / o-series）输出的 <think>...</think> 思考块 */
export function stripReasoningBlocks(raw: string): string {
  if (!raw) return '';
  let cleaned = raw.replace(/<think(?:ing)?(?:\s[^>]*)?>[\s\S]*?<\/think(?:ing)?>/gi, '');
  if (/<\/think(?:ing)?>/i.test(cleaned)) {
    cleaned = cleaned.replace(/^[\s\S]*?<\/think(?:ing)?>/i, '');
  }
  cleaned = cleaned.replace(/<think(?:ing)?(?:\s[^>]*)?>[\s\S]*$/gi, '');
  return cleaned.trim();
}

/** 规范化空白（保留单空格，剥离零宽与控制字符） */
export function normalizeWhitespace(input: string): string {
  return input
    .replace(/^\uFEFF/, '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u200B-\u200D]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * 从大模型输出文本中稳健提取第一个合法 JSON 对象（兼容 ```json 代码块包裹或前后说明文字）
 */
export function extractJsonObject<T = Record<string, unknown>>(raw: string): T | null {
  const cleaned = stripReasoningBlocks(raw).trim();
  if (!cleaned) return null;

  try {
    const direct = JSON.parse(cleaned) as unknown;
    if (direct && typeof direct === 'object' && !Array.isArray(direct)) {
      return direct as T;
    }
  } catch {
    // continue to fenced / brace extraction
  }

  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(cleaned);
  if (fenced?.[1]) {
    try {
      const parsed = JSON.parse(fenced[1].trim()) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as T;
      }
    } catch {
      // continue
    }
  }

  const firstBrace = cleaned.indexOf('{');
  const lastBrace = cleaned.lastIndexOf('}');
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    const slice = cleaned.slice(firstBrace, lastBrace + 1);
    try {
      const parsed = JSON.parse(slice) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as T;
      }
    } catch {
      return null;
    }
  }

  return null;
}

/** 判断文本是否具有可翻译的实质自然语言字符（过滤纯数字、纯 URL、纯符号、哈希串） */
export function hasTranslatableProse(text: string): boolean {
  const stripped = text
    .replace(/<x\d+>|<\/x\d+>|<v\d+\s*\/>/g, ' ')
    .replace(/https?:\/\/\S+/gi, ' ')
    .replace(/\S+@\S+\.\S+/g, ' ')
    .trim();
  if (!stripped) return false;

  const letters = stripped.match(/\p{L}/gu);
  if (!letters || letters.length === 0) return false;

  // CJK 2 个字即可成词（如章节标题“序言”/“結論”），拉丁字母至少 2 个字母
  if (isCjkDominant(stripped)) {
    return letters.length >= 1;
  }
  return letters.length >= 2;
}
