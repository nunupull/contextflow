// ============================================================
// ContextFlow AI 网页精翻 — 权威双语词典与真人发音服务适配器
// 覆盖：有道柯林斯权威双解 JSON 接口 + Free Dictionary API 全球兜底 + MP3 Base64 音频缓存
// 铁律：纯字符串正则剥离 HTML 标签与实体解码，零 DOM 解析器，适配严格 CSP 环境
// ============================================================

import type {
  DictionaryEntry,
  DictionaryExampleItem,
  DictionaryMeaningItem,
  DictionaryWordForm,
  WordAudioResponse,
} from '../shared/types';

export const DEFAULT_DICTIONARY_TIMEOUT_MS = 3_500;
export const DEFAULT_AUDIO_TIMEOUT_MS = 3_500;
const AUDIO_MEMORY_LRU_MAX = 120;

const audioDataUrlLru = new Map<string, string>();

const HTML_NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ndash: '–',
  mdash: '—',
  hellip: '…',
  lsquo: '‘',
  rsquo: '’',
  ldquo: '“',
  rdquo: '”',
};

const POS_LABELS_ZH: Record<string, string> = {
  'n.': '名词',
  'v.': '动词',
  'vt.': '及物动词',
  'vi.': '不及物动词',
  'adj.': '形容词',
  'adv.': '副词',
  'prep.': '介词',
  'conj.': '连词',
  'pron.': '代词',
  'int.': '感叹词',
  'num.': '数词',
  'art.': '冠词',
  'aux.': '助动词',
  'modal.': '情态动词',
  'phr.': '短语',
  'abbr.': '缩写',
};

/**
 * 纯字符串无损剥离 HTML 标签（如 <b>agency</b>、<i>The New Yorker</i>）并解码 HTML 实体。
 * 零 DOM 依赖，可在 MV3 Background Service Worker 与严格 CSP 环境安全运行。
 */
export function stripHtmlTags(input?: string | null): string {
  if (!input || typeof input !== 'string') return '';
  const withoutTags = input.replace(/<\/?[a-zA-Z][^>]*>/g, '');
  const decoded = withoutTags.replace(
    /&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g,
    (full, entity: string) => {
      if (entity.startsWith('#x') || entity.startsWith('#X')) {
        const code = Number.parseInt(entity.slice(2), 16);
        return Number.isFinite(code) && code > 0 && code <= 0x10ffff
          ? String.fromCodePoint(code)
          : full;
      }
      if (entity.startsWith('#')) {
        const code = Number.parseInt(entity.slice(1), 10);
        return Number.isFinite(code) && code > 0 && code <= 0x10ffff
          ? String.fromCodePoint(code)
          : full;
      }
      const mapped = HTML_NAMED_ENTITIES[entity.toLowerCase()];
      return mapped !== undefined ? mapped : full;
    },
  );
  return decoded.replace(/\s+/g, ' ').trim();
}

export function cleanPhoneticString(raw?: string | null): string | undefined {
  if (!raw || typeof raw !== 'string') return undefined;
  const cleaned = stripHtmlTags(raw)
    .replace(/^[\s/[\]()]+|[\s/[\]()]+$/g, '')
    .trim();
  return cleaned || undefined;
}

export function sanitizeYoudaoAudioQuery(raw?: string | null): string | undefined {
  if (!raw || typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  const queryToken = trimmed.split('&')[0]?.trim() ?? '';
  return queryToken || undefined;
}

function normalizePosCode(rawPos?: string | null): { pos: string; posLabel?: string } {
  if (!rawPos || typeof rawPos !== 'string') return { pos: '' };
  const cleaned = stripHtmlTags(rawPos).trim();
  if (!cleaned) return { pos: '' };
  const upper = cleaned.toUpperCase();

  if (
    upper === 'NOUN' ||
    upper.startsWith('N-') ||
    upper === 'N' ||
    cleaned.toLowerCase() === 'n.'
  ) {
    return { pos: 'n.', posLabel: POS_LABELS_ZH['n.'] };
  }
  if (upper === 'V-T' || cleaned.toLowerCase() === 'vt.') {
    return { pos: 'vt.', posLabel: POS_LABELS_ZH['vt.'] };
  }
  if (upper === 'V-I' || cleaned.toLowerCase() === 'vi.') {
    return { pos: 'vi.', posLabel: POS_LABELS_ZH['vi.'] };
  }
  if (
    upper === 'VERB' ||
    upper.startsWith('V-') ||
    upper === 'V' ||
    cleaned.toLowerCase() === 'v.'
  ) {
    return { pos: 'v.', posLabel: POS_LABELS_ZH['v.'] };
  }
  if (
    upper === 'ADJECTIVE' ||
    upper.startsWith('ADJ') ||
    cleaned.toLowerCase() === 'adj.' ||
    cleaned.toLowerCase() === 'a.'
  ) {
    return { pos: 'adj.', posLabel: POS_LABELS_ZH['adj.'] };
  }
  if (
    upper === 'ADVERB' ||
    upper.startsWith('ADV') ||
    cleaned.toLowerCase() === 'adv.' ||
    cleaned.toLowerCase() === 'ad.'
  ) {
    return { pos: 'adv.', posLabel: POS_LABELS_ZH['adv.'] };
  }
  if (upper === 'PREPOSITION' || upper.startsWith('PREP') || cleaned.toLowerCase() === 'prep.') {
    return { pos: 'prep.', posLabel: POS_LABELS_ZH['prep.'] };
  }
  if (upper === 'CONJUNCTION' || upper.startsWith('CONJ') || cleaned.toLowerCase() === 'conj.') {
    return { pos: 'conj.', posLabel: POS_LABELS_ZH['conj.'] };
  }
  if (upper === 'PRONOUN' || upper.startsWith('PRON') || cleaned.toLowerCase() === 'pron.') {
    return { pos: 'pron.', posLabel: POS_LABELS_ZH['pron.'] };
  }
  if (
    upper === 'INTERJECTION' ||
    upper.startsWith('INT') ||
    cleaned.toLowerCase() === 'int.' ||
    cleaned.toLowerCase() === 'interj.'
  ) {
    return { pos: 'int.', posLabel: POS_LABELS_ZH['int.'] };
  }
  if (upper === 'PHRASE' || upper.startsWith('PHR') || cleaned.toLowerCase() === 'phr.') {
    return { pos: 'phr.', posLabel: POS_LABELS_ZH['phr.'] };
  }
  if (upper === 'MODAL' || cleaned.toLowerCase() === 'modal.') {
    return { pos: 'modal.', posLabel: POS_LABELS_ZH['modal.'] };
  }

  const lowerDot = cleaned.endsWith('.') ? cleaned.toLowerCase() : `${cleaned.toLowerCase()}.`;
  if (POS_LABELS_ZH[lowerDot]) {
    return { pos: lowerDot, posLabel: POS_LABELS_ZH[lowerDot] };
  }
  return { pos: cleaned };
}

function parseYoudaoTrLine(rawLine: string, explicitPos?: string): DictionaryMeaningItem | null {
  const cleaned = stripHtmlTags(rawLine);
  if (!cleaned) return null;

  if (explicitPos && explicitPos.trim()) {
    const norm = normalizePosCode(explicitPos);
    return {
      pos: norm.pos,
      ...(norm.posLabel ? { posLabel: norm.posLabel } : {}),
      defZh: cleaned,
    };
  }

  const prefixMatch = /^([a-zA-Z]{1,8}\.(?:\/[a-zA-Z]{1,8}\.)*)\s+([\s\S]+)$/.exec(cleaned);
  if (prefixMatch) {
    const firstPos = prefixMatch[1].split('/')[0] ?? prefixMatch[1];
    const norm = normalizePosCode(firstPos);
    return {
      pos: prefixMatch[1].toLowerCase(),
      ...(norm.posLabel ? { posLabel: norm.posLabel } : {}),
      defZh: prefixMatch[2].trim(),
    };
  }

  const bracketMatch = /^【([^】]{1,6})】\s*([\s\S]+)$/.exec(cleaned);
  if (bracketMatch) {
    return {
      pos: bracketMatch[1].trim(),
      defZh: bracketMatch[2].trim(),
    };
  }

  return {
    pos: '',
    defZh: cleaned,
  };
}

function splitCollinsBilingualTran(rawTran: string): { defZh: string; defEn?: string } | null {
  const cleaned = stripHtmlTags(rawTran);
  if (!cleaned) return null;

  // 柯林斯释义常见格式："If someone has agency, they have power to act. 力量；能动性；作用"
  const cjkIdx = cleaned.search(/[\u4e00-\u9fff\u3010\uff08]/);
  if (cjkIdx > 8) {
    const enPart = cleaned.slice(0, cjkIdx).trim();
    const zhPart = cleaned.slice(cjkIdx).trim();
    if (enPart && zhPart && /[A-Za-z]/.test(enPart)) {
      return {
        defZh: zhPart,
        defEn: enPart,
      };
    }
  }

  if (/[\u4e00-\u9fff]/.test(cleaned)) {
    return { defZh: cleaned };
  }
  return {
    defZh: cleaned,
    defEn: cleaned,
  };
}

function toArray<T>(val: T | T[] | undefined | null): T[] {
  if (val === undefined || val === null) return [];
  return Array.isArray(val) ? val : [val];
}

function asRecord(val: unknown): Record<string, unknown> | null {
  return typeof val === 'object' && val !== null && !Array.isArray(val)
    ? (val as Record<string, unknown>)
    : null;
}

function asString(val: unknown): string {
  return typeof val === 'string' ? val : '';
}

function cleanBaseOverride(baseOverride?: string): string {
  if (!baseOverride || typeof baseOverride !== 'string') return '';
  return baseOverride.trim().replace(/\/+$/, '');
}

async function fetchJsonWithTimeout(
  url: string,
  options: { fetchImpl?: typeof fetch; timeoutMs?: number; signal?: AbortSignal },
): Promise<unknown> {
  const fetchFn = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? DEFAULT_DICTIONARY_TIMEOUT_MS;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  const onCallerAbort = () => controller.abort();
  options.signal?.addEventListener('abort', onCallerAbort, { once: true });

  try {
    const res = await fetchFn(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener('abort', onCallerAbort);
  }
}

/**
 * 解析有道词典 JSON API (`jsonapi?xmlVersion=5.1&client=mobile`) 原始载荷为纯净 `DictionaryEntry`。
 */
export function parseYoudaoJsonPayload(word: string, rawPayload: unknown): DictionaryEntry | null {
  const root = asRecord(rawPayload);
  if (!root) return null;

  let lemma: string | undefined;
  let ukPhonetic: string | undefined;
  let usPhonetic: string | undefined;
  let ukAudioQuery: string | undefined;
  let usAudioQuery: string | undefined;
  let collinsStar: number | undefined;
  const examTags: string[] = [];
  const ecMeanings: DictionaryMeaningItem[] = [];
  const collinsMeanings: DictionaryMeaningItem[] = [];
  const wordForms: DictionaryWordForm[] = [];
  const examples: DictionaryExampleItem[] = [];
  const exampleSeen = new Set<string>();
  const synonyms: string[] = [];
  let etymology: string | undefined;

  const pushExample = (item: DictionaryExampleItem): void => {
    if (examples.length >= 4) return;
    const src = item.sourceText.trim();
    const tgt = item.targetText.trim();
    if (!src || src.length < 4) return;
    const dedupKey = src.toLowerCase().replace(/[^a-z0-9\u00c0-\u024f\u4e00-\u9fff]+/g, '');
    if (!dedupKey || exampleSeen.has(dedupKey)) return;
    exampleSeen.add(dedupKey);
    examples.push({
      sourceText: src,
      targetText: tgt,
      ...(item.origin ? { origin: item.origin } : {}),
    });
  };

  // 1. 解析 ec (简明权威英汉词典 + 考试大纲标签 + 词态变形)
  const ec = asRecord(root.ec);
  if (ec) {
    for (const tag of toArray(ec.exam_type)) {
      const cleanTag = stripHtmlTags(asString(tag));
      if (cleanTag && !examTags.includes(cleanTag)) {
        examTags.push(cleanTag);
      }
    }

    const ecWord = asRecord(toArray(ec.word)[0]);
    if (ecWord) {
      ukPhonetic = cleanPhoneticString(asString(ecWord.ukphone));
      usPhonetic = cleanPhoneticString(asString(ecWord.usphone) || asString(ecWord.phone));
      ukAudioQuery = sanitizeYoudaoAudioQuery(asString(ecWord.ukspeech));
      usAudioQuery = sanitizeYoudaoAudioQuery(asString(ecWord.usspeech) || asString(ecWord.speech));

      const retPhrase = asRecord(ecWord['return-phrase']);
      const retL = asRecord(retPhrase?.l);
      const retI = toArray(retL?.i)[0];
      const parsedLemma = stripHtmlTags(asString(retI));
      if (parsedLemma) {
        lemma = parsedLemma;
      }

      for (const trGroup of toArray(ecWord.trs)) {
        const trObj = asRecord(trGroup);
        if (!trObj) continue;

        // 兼容扁平 { pos, tran } 与标准嵌套 { tr: [{ l: { i: ["n. ..."] } }] }
        if (typeof trObj.tran === 'string') {
          const item = parseYoudaoTrLine(trObj.tran, asString(trObj.pos));
          if (item) ecMeanings.push(item);
          continue;
        }

        for (const innerTr of toArray(trObj.tr)) {
          const innerRec = asRecord(innerTr);
          const lRec = asRecord(innerRec?.l);
          const iLines = toArray(lRec?.i ?? innerRec?.i);
          const lineText = iLines
            .map((part) => asString(part))
            .filter(Boolean)
            .join(' ');
          const item = parseYoudaoTrLine(lineText, asString(trObj.pos));
          if (item) ecMeanings.push(item);
        }
      }

      for (const wfWrap of toArray(ecWord.wfs)) {
        const wrapRec = asRecord(wfWrap);
        const wfRec = asRecord(wrapRec?.wf) ?? wrapRec;
        if (!wfRec) continue;
        const label = stripHtmlTags(asString(wfRec.name));
        const value = stripHtmlTags(asString(wfRec.value));
        if (label && value && !wordForms.some((f) => f.label === label && f.value === value)) {
          wordForms.push({ label, value });
        }
      }
    }
  }

  // 1.5 simple 兜底补充音标与发音查询词
  const simple = asRecord(root.simple);
  if (simple) {
    const simpleWord = asRecord(toArray(simple.word)[0]);
    if (simpleWord) {
      if (!ukPhonetic) ukPhonetic = cleanPhoneticString(asString(simpleWord.ukphone));
      if (!usPhonetic) {
        usPhonetic = cleanPhoneticString(
          asString(simpleWord.usphone) || asString(simpleWord.phone),
        );
      }
      if (!ukAudioQuery) ukAudioQuery = sanitizeYoudaoAudioQuery(asString(simpleWord.ukspeech));
      if (!usAudioQuery) {
        usAudioQuery = sanitizeYoudaoAudioQuery(
          asString(simpleWord.usspeech) || asString(simpleWord.speech),
        );
      }
      if (!lemma) {
        const retSimple = stripHtmlTags(asString(simpleWord['return-phrase']));
        if (retSimple) lemma = retSimple;
      }
    }
  }

  // 2. 解析 collins (《柯林斯英汉双解大词典》星级、双解释义与权威例句)
  const collins = asRecord(root.collins);
  if (collins) {
    const firstCollins = asRecord(toArray(collins.collins_entries)[0]);
    if (firstCollins) {
      const starRaw = firstCollins.star;
      const parsedStar = Number.parseInt(String(starRaw ?? ''), 10);
      if (Number.isFinite(parsedStar) && parsedStar >= 1) {
        collinsStar = Math.min(5, Math.max(1, parsedStar));
      }

      if (!lemma) {
        const hw = stripHtmlTags(asString(firstCollins.headword));
        if (hw) lemma = hw;
      }

      const entriesContainer = asRecord(firstCollins.entries);
      const entryItems = toArray(entriesContainer?.entry ?? firstCollins.entries);
      for (const entryItem of entryItems) {
        const entryRec = asRecord(entryItem);
        if (!entryRec) continue;

        for (const tranEntry of toArray(entryRec.tran_entry)) {
          const teRec = asRecord(tranEntry);
          if (!teRec) continue;

          const posEntry = asRecord(teRec.pos_entry);
          const rawPos = asString(posEntry?.pos);
          const rawPosTips = stripHtmlTags(asString(posEntry?.pos_tips));
          const normPos = normalizePosCode(rawPos);

          const tranStr = asString(teRec.tran);
          if (tranStr) {
            const split = splitCollinsBilingualTran(tranStr);
            if (split && collinsMeanings.length < 6) {
              collinsMeanings.push({
                pos: normPos.pos || rawPos,
                ...(rawPosTips || normPos.posLabel
                  ? { posLabel: rawPosTips || normPos.posLabel }
                  : {}),
                defZh: split.defZh,
                ...(split.defEn ? { defEn: split.defEn } : {}),
              });
            }
          }

          const examSents = asRecord(teRec.exam_sents);
          for (const sent of toArray(examSents?.sent)) {
            const sentRec = asRecord(sent);
            if (!sentRec) continue;
            const eng = stripHtmlTags(asString(sentRec.eng_sent));
            const chn = stripHtmlTags(asString(sentRec.chn_sent));
            if (eng && chn) {
              pushExample({
                sourceText: eng,
                targetText: chn,
                origin: '《柯林斯英汉双解大词典》',
              });
            }
          }
        }
      }
    }
  }

  // 3. 解析 blng_sents_part & auth_sents_part (权威双语例句 & BBC / New Yorker 原声例句)
  const blng = asRecord(root.blng_sents_part);
  if (blng) {
    const pairs = toArray(blng['sentence-pair'] ?? blng.sentence_pair);
    for (const pair of pairs) {
      const pRec = asRecord(pair);
      if (!pRec) continue;
      const eng = stripHtmlTags(asString(pRec['sentence-eng'] ?? pRec.sentence));
      const chn = stripHtmlTags(asString(pRec['sentence-translation'] ?? pRec.translation));
      const srcName = stripHtmlTags(asString(pRec.source)) || '权威双语例句';
      if (eng && chn) {
        pushExample({
          sourceText: eng,
          targetText: chn,
          origin: srcName,
        });
      }
    }
  }

  const authSents = asRecord(root.auth_sents_part);
  if (authSents && examples.length < 4) {
    for (const sent of toArray(authSents.sent)) {
      const sRec = asRecord(sent);
      if (!sRec) continue;
      const eng = stripHtmlTags(asString(sRec.foreign));
      const chn = stripHtmlTags(asString(sRec.chn ?? sRec.translation));
      const srcName = stripHtmlTags(asString(sRec.source)) || '权威媒体原句';
      if (eng) {
        pushExample({
          sourceText: eng,
          targetText: chn,
          origin: srcName,
        });
      }
    }
  }

  // 4. 解析词源助记 (etym.etyms.zh / en / wordMnemonic)
  const etym = asRecord(root.etym);
  if (etym) {
    const etyms = asRecord(etym.etyms);
    const zhItem = asRecord(toArray(etyms?.zh)[0]);
    const enItem = asRecord(toArray(etyms?.en)[0]);
    const candidate =
      stripHtmlTags(asString(zhItem?.value) || asString(zhItem?.desc)) ||
      stripHtmlTags(asString(enItem?.desc) || asString(enItem?.value)) ||
      stripHtmlTags(asString(etym.value));
    if (candidate) {
      etymology = candidate.slice(0, 260);
    }
  }
  if (!etymology && root.wordMnemonic !== undefined) {
    if (typeof root.wordMnemonic === 'string') {
      const cleaned = stripHtmlTags(root.wordMnemonic);
      if (cleaned) etymology = cleaned.slice(0, 260);
    } else {
      const mnRec = asRecord(toArray(root.wordMnemonic)[0]);
      const cleaned = stripHtmlTags(asString(mnRec?.value ?? mnRec?.text));
      if (cleaned) etymology = cleaned.slice(0, 260);
    }
  }

  // 5. 解析同近义词 (syno.synos)
  const synoRoot = asRecord(root.syno);
  if (synoRoot) {
    for (const item of toArray(synoRoot.synos)) {
      const itemRec = asRecord(item);
      const inner = asRecord(itemRec?.syno) ?? itemRec;
      if (!inner) continue;
      for (const wItem of toArray(inner.ws)) {
        const wStr =
          typeof wItem === 'string'
            ? stripHtmlTags(wItem)
            : stripHtmlTags(asString(asRecord(wItem)?.w));
        if (wStr && !synonyms.includes(wStr) && synonyms.length < 8) {
          synonyms.push(wStr);
        }
      }
    }
  }

  // 将柯林斯英文精准释义补充到对应词性的简明释义上，使双解信息一步到位
  const mergedMeanings: DictionaryMeaningItem[] =
    ecMeanings.length > 0 ? ecMeanings.map((m) => ({ ...m })) : [...collinsMeanings];

  if (ecMeanings.length > 0 && collinsMeanings.length > 0) {
    const usedCollins = new Set<number>();
    for (const item of mergedMeanings) {
      if (item.defEn) continue;
      const itemPosBase = item.pos.split('/')[0]?.replace(/t\.|i\./, '.') ?? item.pos;
      const matchIdx = collinsMeanings.findIndex((cm, idx) => {
        if (usedCollins.has(idx) || !cm.defEn) return false;
        if (!itemPosBase || !cm.pos) return idx === 0;
        const cmBase = cm.pos.replace(/t\.|i\./, '.');
        return cmBase === itemPosBase;
      });
      if (matchIdx >= 0) {
        usedCollins.add(matchIdx);
        item.defEn = collinsMeanings[matchIdx].defEn;
      }
    }
  }

  const hasContent =
    mergedMeanings.length > 0 ||
    Boolean(ukPhonetic || usPhonetic) ||
    examples.length > 0;

  if (!hasContent) {
    return null;
  }

  return {
    word: word.trim(),
    ...(lemma ? { lemma } : {}),
    ...(ukPhonetic ? { ukPhonetic } : {}),
    ...(usPhonetic ? { usPhonetic } : {}),
    ...(ukAudioQuery ? { ukAudioQuery } : {}),
    ...(usAudioQuery ? { usAudioQuery } : {}),
    ...(collinsStar ? { collinsStar } : {}),
    ...(examTags.length > 0 ? { examTags } : {}),
    meanings: mergedMeanings.slice(0, 6),
    ...(collinsMeanings.length > 0 ? { collinsMeanings } : {}),
    ...(wordForms.length > 0 ? { wordForms: wordForms.slice(0, 6) } : {}),
    examples,
    ...(etymology ? { etymology } : {}),
    ...(synonyms.length > 0 ? { synonyms } : {}),
    providerSource: 'authoritative',
    fetchedAt: Date.now(),
  };
}

/**
 * 解析 Free Dictionary API (`api.dictionaryapi.dev/api/v2/entries/en/<word>`) 响应。
 */
export function parseFreeDictionaryPayload(
  word: string,
  rawPayload: unknown,
): DictionaryEntry | null {
  if (!Array.isArray(rawPayload) || rawPayload.length === 0) return null;
  const first = asRecord(rawPayload[0]);
  if (!first) return null;

  const headword = stripHtmlTags(asString(first.word)) || word.trim();
  const fallbackPhonetic = cleanPhoneticString(asString(first.phonetic));

  let ukPhonetic: string | undefined;
  let usPhonetic: string | undefined;
  let ukAudioUrl: string | undefined;
  let usAudioUrl: string | undefined;

  const normalizeAudioHref = (href: string): string => {
    const trimmed = href.trim();
    if (!trimmed) return '';
    if (trimmed.startsWith('//')) return `https:${trimmed}`;
    return /^https?:\/\//i.test(trimmed) ? trimmed : '';
  };

  for (const ph of toArray(first.phonetics)) {
    const pRec = asRecord(ph);
    if (!pRec) continue;
    const text = cleanPhoneticString(asString(pRec.text));
    const audio = normalizeAudioHref(asString(pRec.audio));
    const lowerAudio = audio.toLowerCase();

    if (lowerAudio.includes('-uk') || lowerAudio.includes('/uk')) {
      if (audio && !ukAudioUrl) ukAudioUrl = audio;
      if (text && !ukPhonetic) ukPhonetic = text;
    } else if (lowerAudio.includes('-us') || lowerAudio.includes('/us')) {
      if (audio && !usAudioUrl) usAudioUrl = audio;
      if (text && !usPhonetic) usPhonetic = text;
    } else {
      if (audio && !usAudioUrl) usAudioUrl = audio;
      else if (audio && !ukAudioUrl) ukAudioUrl = audio;
      if (text && !usPhonetic) usPhonetic = text;
      if (text && !ukPhonetic) ukPhonetic = text;
    }
  }

  if (!usPhonetic && fallbackPhonetic) usPhonetic = fallbackPhonetic;
  if (!ukPhonetic && fallbackPhonetic) ukPhonetic = fallbackPhonetic;

  const meanings: DictionaryMeaningItem[] = [];
  const examples: DictionaryExampleItem[] = [];
  const synonyms: string[] = [];

  for (const entryObj of rawPayload.slice(0, 2)) {
    const rec = asRecord(entryObj);
    if (!rec) continue;

    for (const m of toArray(rec.meanings)) {
      const mRec = asRecord(m);
      if (!mRec) continue;
      const normPos = normalizePosCode(asString(mRec.partOfSpeech));

      for (const syn of toArray(mRec.synonyms)) {
        const s = stripHtmlTags(asString(syn));
        if (s && !synonyms.includes(s) && synonyms.length < 8) synonyms.push(s);
      }

      const defs = toArray(mRec.definitions);
      const defTexts: string[] = [];
      for (const d of defs.slice(0, 2)) {
        const dRec = asRecord(d);
        if (!dRec) continue;
        const defText = stripHtmlTags(asString(dRec.definition));
        if (defText) defTexts.push(defText);

        const exText = stripHtmlTags(asString(dRec.example));
        if (exText && examples.length < 4 && !examples.some((e) => e.sourceText === exText)) {
          examples.push({
            sourceText: exText,
            targetText: '',
            origin: 'DictionaryAPI',
          });
        }

        for (const syn of toArray(dRec.synonyms)) {
          const s = stripHtmlTags(asString(syn));
          if (s && !synonyms.includes(s) && synonyms.length < 8) synonyms.push(s);
        }
      }

      if (defTexts.length > 0 && meanings.length < 6) {
        const joinedEn = defTexts.join('; ');
        meanings.push({
          pos: normPos.pos,
          ...(normPos.posLabel ? { posLabel: normPos.posLabel } : {}),
          defZh: joinedEn,
          defEn: joinedEn,
        });
      }
    }
  }

  if (meanings.length === 0 && !ukPhonetic && !usPhonetic) {
    return null;
  }

  return {
    word: word.trim(),
    ...(headword && headword.toLowerCase() !== word.trim().toLowerCase()
      ? { lemma: headword }
      : {}),
    ...(ukPhonetic ? { ukPhonetic } : {}),
    ...(usPhonetic ? { usPhonetic } : {}),
    ...(ukAudioUrl ? { ukAudioUrl } : {}),
    ...(usAudioUrl ? { usAudioUrl } : {}),
    meanings,
    examples,
    ...(synonyms.length > 0 ? { synonyms } : {}),
    providerSource: 'authoritative',
    fetchedAt: Date.now(),
  };
}

export interface DictionaryProviderOptions {
  baseOverride?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  signal?: AbortSignal;
}

export async function fetchYoudaoDictionary(
  word: string,
  options: DictionaryProviderOptions = {},
): Promise<DictionaryEntry | null> {
  const cleanWord = word.trim();
  if (!cleanWord) return null;
  const base = cleanBaseOverride(options.baseOverride);
  const url = `${base ? `${base}/youdao?q=` : 'https://dict.youdao.com/jsonapi?xmlVersion=5.1&client=mobile&q='}${encodeURIComponent(cleanWord)}`;
  const payload = await fetchJsonWithTimeout(url, options);
  return parseYoudaoJsonPayload(cleanWord, payload);
}

export async function fetchFreeDictionaryApi(
  word: string,
  options: DictionaryProviderOptions = {},
): Promise<DictionaryEntry | null> {
  const cleanWord = word.trim();
  if (!cleanWord) return null;
  // 非拉丁文字无需请求纯英文 Free Dictionary API
  if (!/^[A-Za-z\u00C0-\u024F'-]+$/.test(cleanWord)) return null;
  const base = cleanBaseOverride(options.baseOverride);
  const url = `${base ? `${base}/dictapi/` : 'https://api.dictionaryapi.dev/api/v2/entries/en/'}${encodeURIComponent(cleanWord)}`;
  const payload = await fetchJsonWithTimeout(url, options);
  return parseFreeDictionaryPayload(cleanWord, payload);
}

/**
 * 权威双语词典聚合查询：优先使用有道柯林斯双解，缺失或网络受限时自动无缝回退/融合 Free Dictionary API。
 */
export async function lookupAuthoritativeDictionary(
  word: string,
  options: DictionaryProviderOptions = {},
): Promise<DictionaryEntry | null> {
  const primary = await fetchYoudaoDictionary(word, options);

  // 有道已返回完整中文释义与音标时直接秒回，避免多余外部等待
  if (primary && primary.meanings.length > 0 && (primary.ukPhonetic || primary.usPhonetic)) {
    // 若使用本地测试/自定义网关，可顺带以极短耗时补齐 MP3 直链
    if (!options.baseOverride) {
      return primary;
    }
  }

  const secondary = await fetchFreeDictionaryApi(word, options);
  if (!primary) return secondary;
  if (!secondary) return primary;

  return {
    ...primary,
    lemma: primary.lemma || secondary.lemma,
    ukPhonetic: primary.ukPhonetic || secondary.ukPhonetic,
    usPhonetic: primary.usPhonetic || secondary.usPhonetic,
    ukAudioUrl: primary.ukAudioUrl || secondary.ukAudioUrl,
    usAudioUrl: primary.usAudioUrl || secondary.usAudioUrl,
    meanings: primary.meanings.length > 0 ? primary.meanings : secondary.meanings,
    examples:
      primary.examples.length > 0
        ? primary.examples
        : secondary.examples,
    synonyms:
      primary.synonyms && primary.synonyms.length > 0 ? primary.synonyms : secondary.synonyms,
  };
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  if (typeof Buffer !== 'undefined' && typeof Buffer.from === 'function') {
    return Buffer.from(buffer).toString('base64');
  }
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x2000;
  const chunks: string[] = [];
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    let binary = '';
    for (let j = 0; j < slice.length; j++) {
      binary += String.fromCharCode(slice[j]);
    }
    chunks.push(binary);
  }
  return btoa(chunks.join(''));
}

function touchAudioLru(key: string, dataUrl: string): void {
  if (audioDataUrlLru.has(key)) {
    audioDataUrlLru.delete(key);
  }
  audioDataUrlLru.set(key, dataUrl);
  while (audioDataUrlLru.size > AUDIO_MEMORY_LRU_MAX) {
    const oldest = audioDataUrlLru.keys().next().value;
    if (oldest === undefined) break;
    audioDataUrlLru.delete(oldest);
  }
}

export function inferSpeechFallbackLang(word: string, accent: 'uk' | 'us'): string {
  if (/[\u3040-\u30ff\uff66-\uff9f]/.test(word)) return 'ja-JP';
  if (/[\uac00-\ud7af]/.test(word)) return 'ko-KR';
  if (/[\u0400-\u04ff]/.test(word)) return 'ru-RU';
  if (/[ßäöüÄÖÜ]/.test(word)) return 'de-DE';
  if (/[ñÑ]/.test(word)) return 'es-ES';
  if (/[œæçéèêëàâùûîï]/i.test(word)) return 'fr-FR';
  return accent === 'uk' ? 'en-GB' : 'en-US';
}

export interface FetchWordAudioParams {
  word: string;
  accent: 'uk' | 'us';
  audioQuery?: string;
  audioUrl?: string;
  baseOverride?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

/**
 * 在 Background SW 中拉取真人发音 MP3 并编码为 `data:audio/mpeg;base64,...`（含 120 条内存 LRU）。
 * 解决严格 CSP 网页拦截外部 media-src 的问题，失败时自动降级回退至浏览器原生 speechSynthesis。
 */
export async function fetchWordAudioDataUrl(
  params: FetchWordAudioParams,
): Promise<WordAudioResponse> {
  const cleanWord = params.word.trim();
  const fallbackLang = inferSpeechFallbackLang(cleanWord, params.accent);
  if (!cleanWord) {
    return { fallbackLang };
  }

  const base = cleanBaseOverride(params.baseOverride);
  const cleanQuery = sanitizeYoudaoAudioQuery(params.audioQuery) || cleanWord;
  const youdaoVoiceUrl = `${base ? `${base}/audio?` : 'https://dict.youdao.com/dictvoice?'}audio=${encodeURIComponent(cleanQuery)}&type=${params.accent === 'uk' ? 1 : 2}`;

  const directUrl =
    params.audioUrl && /^https?:\/\//i.test(params.audioUrl.trim())
      ? params.audioUrl.trim()
      : '';

  const cacheKey = `${base}|${params.accent}|${directUrl || cleanQuery.toLowerCase()}`;
  const cached = audioDataUrlLru.get(cacheKey);
  if (cached) {
    touchAudioLru(cacheKey, cached);
    return { dataUrl: cached, fallbackLang };
  }

  const candidates = directUrl ? [directUrl, youdaoVoiceUrl] : [youdaoVoiceUrl];
  const fetchFn = params.fetchImpl ?? fetch;
  const timeoutMs = params.timeoutMs ?? DEFAULT_AUDIO_TIMEOUT_MS;

  for (const candidateUrl of candidates) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetchFn(candidateUrl, {
        method: 'GET',
        signal: controller.signal,
      });
      if (!res.ok) continue;

      const buf = await res.arrayBuffer();
      if (!buf || buf.byteLength < 32) continue;

      const rawCt = res.headers?.get?.('content-type') || '';
      const mime = rawCt.toLowerCase().startsWith('audio/')
        ? rawCt.split(';')[0].trim()
        : 'audio/mpeg';
      const base64 = arrayBufferToBase64(buf);
      const dataUrl = `data:${mime};base64,${base64}`;
      touchAudioLru(cacheKey, dataUrl);
      return { dataUrl, fallbackLang };
    } catch {
      // Try next audio source candidate or fall back cleanly to speechSynthesis
    } finally {
      clearTimeout(timer);
    }
  }

  return { fallbackLang };
}

export function clearAudioDataUrlCacheForTest(): void {
  audioDataUrlLru.clear();
}
