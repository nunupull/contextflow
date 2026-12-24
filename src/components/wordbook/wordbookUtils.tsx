import React from 'react';
import { sendRuntimeMessage } from '@/shared/messages';
import type {
  DictionaryExampleItem,
  DictionaryMeaningItem,
  DictionaryWordForm,
  WordbookContextSnapshot,
  WordbookEntry,
  WordbookMasteryStatus,
  WordbookStats,
} from '@/shared/types';

// ============================================================
// ContextFlow AI 网页精翻 — 生词本纯前端工具集（零直接网络请求、零危险 DOM 注入）
// 涵盖：发音播放回退、原句安全高亮、Anki/Markdown/CSV/JSON 导出与导入校验
// ============================================================

export function createEmptyWordbookStats(): WordbookStats {
  return {
    totalCount: 0,
    todayCount: 0,
    frequentCount: 0,
    starredCount: 0,
    learningCount: 0,
    masteredCount: 0,
  };
}

export function formatWordbookDate(timestamp?: number): string {
  if (!timestamp || !Number.isFinite(timestamp)) return '';
  try {
    const d = new Date(timestamp);
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    const hh = String(d.getHours()).padStart(2, '0');
    const min = String(d.getMinutes()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd} ${hh}:${min}`;
  } catch {
    return '';
  }
}

export function formatDateStampForFile(now = Date.now()): string {
  const d = new Date(now);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

export function sanitizeExternalUrl(rawUrl?: string): string | null {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  if (/^(https?|file):\/\//i.test(trimmed)) {
    return trimmed;
  }
  return null;
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * 在原句或例句中以纯 React 元素高亮目标单词（零不安全字符串渲染）
 */
export function renderHighlightedSentence(
  sentence: string,
  candidates: readonly (string | undefined)[],
): React.ReactNode {
  if (!sentence) return null;
  const validTerms = Array.from(
    new Set(
      candidates
        .map((w) => (typeof w === 'string' ? w.trim() : ''))
        .filter((w) => w.length > 0),
    ),
  ).sort((a, b) => b.length - a.length);

  if (validTerms.length === 0) return sentence;

  const asciiTerms = validTerms.filter((t) => /^[A-Za-z][A-Za-z'-]*$/.test(t));
  const otherTerms = validTerms.filter((t) => !/^[A-Za-z][A-Za-z'-]*$/.test(t));

  const patternParts: string[] = [];
  if (asciiTerms.length > 0) {
    const joinedAscii = asciiTerms.map(escapeRegExp).join('|');
    // 支持单词原形与常见词尾屈折变形匹配
    patternParts.push(`\\b(?:${joinedAscii})(?:s|es|ed|ing|d|er|est|ly)?\\b`);
  }
  for (const term of otherTerms) {
    patternParts.push(escapeRegExp(term));
  }

  if (patternParts.length === 0) return sentence;

  let regex: RegExp;
  try {
    regex = new RegExp(`(${patternParts.join('|')})`, 'gi');
  } catch {
    return sentence;
  }

  const segments = sentence.split(regex);
  if (segments.length <= 1) return sentence;

  return segments.map((part, idx) => {
    if (!part) return null;
    regex.lastIndex = 0;
    const isHit = regex.test(part);
    if (isHit) {
      return (
        <strong
          key={`hl-${idx}`}
          className="rounded-[3px] bg-[var(--cf-mark-bg)] px-[4px] py-[1px] font-medium text-[var(--cf-ink)]"
        >
          {part}
        </strong>
      );
    }
    return <React.Fragment key={`tx-${idx}`}>{part}</React.Fragment>;
  });
}

function speakWithWebSpeechFallback(word: string, lang: string): void {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
  try {
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(word);
    utterance.lang = lang || 'en-US';
    utterance.rate = 0.96;
    window.speechSynthesis.speak(utterance);
  } catch {
    // 忽略浏览器语音合成受限异常
  }
}

/**
 * 通过扩展后台请求权威词典音频 DataURL 并播放，失败时平滑回退至浏览器本地朗读
 */
export async function playWordPronunciation(
  entry: Pick<
    WordbookEntry,
    'word' | 'ukAudioQuery' | 'usAudioQuery' | 'ukAudioUrl' | 'usAudioUrl'
  >,
  accent: 'uk' | 'us',
): Promise<void> {
  const defaultFallbackLang = accent === 'uk' ? 'en-GB' : 'en-US';
  const audioQuery = accent === 'uk' ? entry.ukAudioQuery : entry.usAudioQuery;
  const audioUrl = accent === 'uk' ? entry.ukAudioUrl : entry.usAudioUrl;

  const res = await sendRuntimeMessage({
    type: 'FETCH_WORD_AUDIO',
    word: entry.word,
    accent,
    ...(audioQuery ? { audioQuery } : {}),
    ...(audioUrl ? { audioUrl } : {}),
  });

  const fallbackLang =
    res.ok && res.data.fallbackLang ? res.data.fallbackLang : defaultFallbackLang;

  if (res.ok && res.data.dataUrl) {
    try {
      const audio = new Audio(res.data.dataUrl);
      await audio.play();
      return;
    } catch {
      speakWithWebSpeechFallback(entry.word, fallbackLang);
      return;
    }
  }

  speakWithWebSpeechFallback(entry.word, fallbackLang);
}

// ============================================================
// 纯前端 Blob 下载与多格式导出（Anki TSV / Markdown / CSV BOM / JSON）
// ============================================================

function triggerBlobDownload(
  content: string,
  mimeType: string,
  filename: string,
): void {
  if (typeof document === 'undefined') return;
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  window.setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 1200);
}

function sanitizeTsvCell(val?: string | number | null): string {
  if (val === undefined || val === null) return '';
  return String(val)
    .replace(/\t+/g, ' ')
    .replace(/\r?\n/g, ' / ')
    .trim();
}

function escapeCsvCell(val?: string | number | null): string {
  if (val === undefined || val === null) return '""';
  const str = String(val).replace(/\r?\n/g, ' ');
  return `"${str.replace(/"/g, '""')}"`;
}

function formatPhoneticSummary(entry: WordbookEntry): string {
  const parts: string[] = [];
  if (entry.ukPhonetic) parts.push(`英 /${entry.ukPhonetic.replace(/^\/|\/$/g, '')}/`);
  if (entry.usPhonetic) parts.push(`美 /${entry.usPhonetic.replace(/^\/|\/$/g, '')}/`);
  return parts.join('  ');
}

function formatMeaningsPlain(meanings: readonly DictionaryMeaningItem[]): string {
  return meanings
    .map((m) => {
      const posPrefix = m.pos ? `${m.pos} ` : '';
      const enSuffix = m.defEn ? ` (${m.defEn})` : '';
      return `${posPrefix}${m.defZh}${enSuffix}`.trim();
    })
    .filter(Boolean)
    .join('；');
}

export function exportWordbookToAnkiTsv(entries: readonly WordbookEntry[]): void {
  const lines: string[] = [
    '#separator:tab',
    '#html:false',
    '#columns:Word\tPhonetic\tContextualMeaning\tMeanings\tSourceSentence\tSourcePage\tExamples\tNote\tTags',
  ];

  for (const entry of entries) {
    const firstCtx = entry.contexts[0];
    const exSummary = entry.examples
      .slice(0, 2)
      .map((ex) => `${ex.sourceText} — ${ex.targetText}`)
      .join(' | ');
    const tags = [
      entry.starred ? 'starred' : '',
      entry.status,
      ...(entry.examTags || []).map((t) => t.replace(/\s+/g, '_')),
    ]
      .filter(Boolean)
      .join(' ');

    lines.push(
      [
        sanitizeTsvCell(entry.word),
        sanitizeTsvCell(formatPhoneticSummary(entry)),
        sanitizeTsvCell(entry.contextualMeaning || ''),
        sanitizeTsvCell(formatMeaningsPlain(entry.meanings)),
        sanitizeTsvCell(firstCtx?.sentence || ''),
        sanitizeTsvCell(
          firstCtx ? `${firstCtx.pageTitle || firstCtx.hostname} (${firstCtx.pageUrl})` : '',
        ),
        sanitizeTsvCell(exSummary),
        sanitizeTsvCell(entry.note || ''),
        sanitizeTsvCell(tags),
      ].join('\t'),
    );
  }

  triggerBlobDownload(
    lines.join('\n'),
    'text/tab-separated-values;charset=utf-8',
    `contextflow-wordbook-anki-${formatDateStampForFile()}.tsv`,
  );
}

export function exportWordbookToMarkdown(
  entries: readonly WordbookEntry[],
  stats: WordbookStats,
): void {
  const md: string[] = [
    '# ContextFlow AI 网页精翻 · 我的单词本',
    '',
    `> 导出时间：${formatWordbookDate(Date.now())} | 总收录：${stats.totalCount} 词 | 重点标星：${stats.starredCount} 词 | 已掌握：${stats.masteredCount} 词`,
    '',
  ];

  for (const entry of entries) {
    const starBadge = entry.starred ? ' ★' : '';
    const statusBadge = entry.status === 'mastered' ? ' [已掌握 ✓]' : '';
    const collins =
      entry.collinsStar && entry.collinsStar > 0
        ? ` | 柯林斯 ${'★'.repeat(entry.collinsStar)}`
        : '';
    const phonetic = formatPhoneticSummary(entry);

    md.push(`## ${entry.word}${starBadge}${statusBadge}`);
    md.push(
      `- **音标与频次**：${phonetic || '暂无音标'}${collins} | 查词 ${entry.lookupCount} 次`,
    );

    if (entry.examTags && entry.examTags.length > 0) {
      md.push(`- **考试标签**：${entry.examTags.join(' / ')}`);
    }
    if (entry.contextualMeaning) {
      md.push(`- **✦ AI 本文语境精准定意**：${entry.contextualMeaning}`);
    }
    if (entry.meanings.length > 0) {
      md.push('- **权威词性双解释义**：');
      for (const m of entry.meanings) {
        const pos = m.pos ? `**${m.pos}** ` : '';
        const en = m.defEn ? ` — *${m.defEn}*` : '';
        md.push(`  - ${pos}${m.defZh}${en}`);
      }
    }
    if (entry.examples.length > 0) {
      md.push('- **权威双语例句**：');
      for (const ex of entry.examples.slice(0, 3)) {
        md.push(`  - ${ex.sourceText}`);
        md.push(`    - ${ex.targetText}`);
      }
    }
    if (entry.contexts.length > 0) {
      md.push('- **真实阅读原句溯源**：');
      for (const ctx of entry.contexts) {
        const linkText = ctx.pageTitle || ctx.hostname || '来源网页';
        const safeUrl = sanitizeExternalUrl(ctx.pageUrl);
        const linkMd = safeUrl ? `[${linkText}](${safeUrl})` : linkText;
        md.push(
          `  - > ${ctx.sentence}${ctx.sentenceTranslation ? `\n  - 译：${ctx.sentenceTranslation}` : ''}`,
        );
        md.push(
          `  - 来源：${linkMd} (${formatWordbookDate(ctx.capturedAt)})`,
        );
      }
    }
    if (entry.note) {
      md.push(`- **个人笔记**：${entry.note}`);
    }
    md.push('');
  }

  triggerBlobDownload(
    md.join('\n'),
    'text/markdown;charset=utf-8',
    `contextflow-wordbook-${formatDateStampForFile()}.md`,
  );
}

export function exportWordbookToCsv(entries: readonly WordbookEntry[]): void {
  const headers = [
    '单词',
    '音标',
    '掌握状态',
    '重点标星',
    '查词次数',
    '柯林斯星级',
    '考试标签',
    'AI语境精准定意',
    '权威释义',
    '真实阅读原句',
    '来源网站',
    '来源链接',
    '个人笔记',
    '最近查询时间',
  ];

  const rows: string[] = [headers.map(escapeCsvCell).join(',')];

  for (const entry of entries) {
    const firstCtx = entry.contexts[0];
    rows.push(
      [
        entry.word,
        formatPhoneticSummary(entry),
        entry.status === 'mastered' ? '已掌握' : '学习中',
        entry.starred ? '★' : '',
        entry.lookupCount,
        entry.collinsStar ? '★'.repeat(entry.collinsStar) : '',
        (entry.examTags || []).join(' / '),
        entry.contextualMeaning || '',
        formatMeaningsPlain(entry.meanings),
        firstCtx?.sentence || '',
        firstCtx?.hostname || '',
        firstCtx?.pageUrl || '',
        entry.note || '',
        formatWordbookDate(entry.updatedAt),
      ]
        .map(escapeCsvCell)
        .join(','),
    );
  }

  // 前置 UTF-8 BOM (\uFEFF)，确保 Excel 直接双击打开中文零乱码
  const csvWithBom = `\uFEFF${rows.join('\r\n')}`;
  triggerBlobDownload(
    csvWithBom,
    'text/csv;charset=utf-8',
    `contextflow-wordbook-${formatDateStampForFile()}.csv`,
  );
}

export function exportWordbookToJson(entries: readonly WordbookEntry[]): void {
  const payload = {
    schema: 'contextflow-wordbook-v1',
    exportedAt: new Date().toISOString(),
    count: entries.length,
    entries,
  };
  triggerBlobDownload(
    JSON.stringify(payload, null, 2),
    'application/json;charset=utf-8',
    `contextflow-wordbook-backup-${formatDateStampForFile()}.json`,
  );
}

function normalizeImportedMeanings(raw: unknown): DictionaryMeaningItem[] {
  if (!Array.isArray(raw)) return [];
  const out: DictionaryMeaningItem[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const m = item as Partial<DictionaryMeaningItem>;
    const defZh = typeof m.defZh === 'string' ? m.defZh.trim() : '';
    const defEn = typeof m.defEn === 'string' ? m.defEn.trim() : '';
    if (!defZh && !defEn) continue;
    out.push({
      pos: typeof m.pos === 'string' ? m.pos.trim() : '',
      ...(typeof m.posLabel === 'string' && m.posLabel.trim()
        ? { posLabel: m.posLabel.trim() }
        : {}),
      defZh: defZh || defEn,
      ...(defEn ? { defEn } : {}),
    });
  }
  return out;
}

function normalizeImportedExamples(raw: unknown): DictionaryExampleItem[] {
  if (!Array.isArray(raw)) return [];
  const out: DictionaryExampleItem[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const ex = item as Partial<DictionaryExampleItem>;
    const sourceText = typeof ex.sourceText === 'string' ? ex.sourceText.trim() : '';
    if (!sourceText) continue;
    out.push({
      sourceText,
      targetText: typeof ex.targetText === 'string' ? ex.targetText.trim() : '',
      ...(typeof ex.origin === 'string' && ex.origin.trim()
        ? { origin: ex.origin.trim() }
        : {}),
    });
  }
  return out;
}

function normalizeImportedWordForms(raw: unknown): DictionaryWordForm[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: DictionaryWordForm[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const wf = item as Partial<DictionaryWordForm>;
    const label = typeof wf.label === 'string' ? wf.label.trim() : '';
    const value = typeof wf.value === 'string' ? wf.value.trim() : '';
    if (label && value) out.push({ label, value });
  }
  return out.length > 0 ? out : undefined;
}

function normalizeImportedContexts(raw: unknown): WordbookContextSnapshot[] {
  if (!Array.isArray(raw)) return [];
  const out: WordbookContextSnapshot[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const ctx = item as Partial<WordbookContextSnapshot>;
    const sentence = typeof ctx.sentence === 'string' ? ctx.sentence.trim() : '';
    if (!sentence) continue;
    out.push({
      sentence,
      ...(typeof ctx.sentenceTranslation === 'string' && ctx.sentenceTranslation.trim()
        ? { sentenceTranslation: ctx.sentenceTranslation.trim() }
        : {}),
      ...(typeof ctx.contextualMeaning === 'string' && ctx.contextualMeaning.trim()
        ? { contextualMeaning: ctx.contextualMeaning.trim() }
        : {}),
      pageTitle: typeof ctx.pageTitle === 'string' ? ctx.pageTitle.trim() : '',
      pageUrl: typeof ctx.pageUrl === 'string' ? ctx.pageUrl.trim() : '',
      hostname: typeof ctx.hostname === 'string' ? ctx.hostname.trim() : '',
      capturedAt:
        typeof ctx.capturedAt === 'number' && Number.isFinite(ctx.capturedAt)
          ? ctx.capturedAt
          : Date.now(),
    });
  }
  return out;
}

export function parseImportedWordbookJson(rawJsonText: string): WordbookEntry[] {
  const parsed: unknown = JSON.parse(rawJsonText);
  const rawList: unknown[] = Array.isArray(parsed)
    ? parsed
    : parsed &&
        typeof parsed === 'object' &&
        Array.isArray((parsed as { entries?: unknown[] }).entries)
      ? ((parsed as { entries: unknown[] }).entries)
      : [];

  const now = Date.now();
  const validEntries: WordbookEntry[] = [];

  for (const item of rawList) {
    if (!item || typeof item !== 'object') continue;
    const src = item as Partial<WordbookEntry>;
    const word = typeof src.word === 'string' ? src.word.trim() : '';
    if (!word) continue;

    const status: WordbookMasteryStatus =
      src.status === 'mastered' ? 'mastered' : 'learning';

    validEntries.push({
      id:
        typeof src.id === 'string' && src.id.trim()
          ? src.id.trim()
          : word.toLowerCase(),
      word,
      ...(typeof src.rawQueriedWord === 'string' && src.rawQueriedWord.trim()
        ? { rawQueriedWord: src.rawQueriedWord.trim() }
        : {}),
      ...(typeof src.ukPhonetic === 'string' && src.ukPhonetic.trim()
        ? { ukPhonetic: src.ukPhonetic.trim() }
        : {}),
      ...(typeof src.usPhonetic === 'string' && src.usPhonetic.trim()
        ? { usPhonetic: src.usPhonetic.trim() }
        : {}),
      ...(typeof src.ukAudioQuery === 'string' && src.ukAudioQuery.trim()
        ? { ukAudioQuery: src.ukAudioQuery.trim() }
        : {}),
      ...(typeof src.usAudioQuery === 'string' && src.usAudioQuery.trim()
        ? { usAudioQuery: src.usAudioQuery.trim() }
        : {}),
      ...(typeof src.ukAudioUrl === 'string' && src.ukAudioUrl.trim()
        ? { ukAudioUrl: src.ukAudioUrl.trim() }
        : {}),
      ...(typeof src.usAudioUrl === 'string' && src.usAudioUrl.trim()
        ? { usAudioUrl: src.usAudioUrl.trim() }
        : {}),
      ...(typeof src.collinsStar === 'number' && src.collinsStar > 0
        ? { collinsStar: Math.min(5, Math.round(src.collinsStar)) }
        : {}),
      examTags: Array.isArray(src.examTags)
        ? src.examTags
            .filter((t): t is string => typeof t === 'string')
            .map((t) => t.trim())
            .filter(Boolean)
        : [],
      ...(typeof src.contextualMeaning === 'string' && src.contextualMeaning.trim()
        ? { contextualMeaning: src.contextualMeaning.trim() }
        : {}),
      meanings: normalizeImportedMeanings(src.meanings),
      examples: normalizeImportedExamples(src.examples),
      wordForms: normalizeImportedWordForms(src.wordForms),
      ...(typeof src.etymology === 'string' && src.etymology.trim()
        ? { etymology: src.etymology.trim() }
        : {}),
      contexts: normalizeImportedContexts(src.contexts),
      lookupCount:
        typeof src.lookupCount === 'number' && src.lookupCount >= 1
          ? Math.round(src.lookupCount)
          : 1,
      starred: Boolean(src.starred),
      status,
      ...(typeof src.note === 'string' && src.note.trim()
        ? { note: src.note.trim() }
        : {}),
      createdAt:
        typeof src.createdAt === 'number' && Number.isFinite(src.createdAt)
          ? src.createdAt
          : now,
      updatedAt:
        typeof src.updatedAt === 'number' && Number.isFinite(src.updatedAt)
          ? src.updatedAt
          : now,
      ...(typeof src.lastReviewedAt === 'number' &&
      Number.isFinite(src.lastReviewedAt)
        ? { lastReviewedAt: src.lastReviewedAt }
        : {}),
    });
  }

  return validEntries;
}
