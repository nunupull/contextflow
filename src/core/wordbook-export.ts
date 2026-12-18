// ============================================================
// ContextFlow AI 网页精翻 — 生词本多格式无损导出器
// 支持：Anki 制表符卡片 (.tsv) / 结构化笔记 (.md) / Excel 兼容 UTF-8 BOM (.csv) / 完整备份 (.json)
// ============================================================

import type { WordbookEntry } from '../shared/types';

function sanitizeTsvField(val?: string | null): string {
  if (!val) return '';
  return val
    .replace(/\t+/g, ' ')
    .replace(/\r?\n+/g, ' / ')
    .replace(/\s+/g, ' ')
    .trim();
}

function escapeCsvCell(val?: string | number | boolean | null): string {
  if (val === undefined || val === null) return '""';
  let str = String(val).replace(/\r?\n+/g, ' / ').trim();
  // 防范电子表格公式首字符被误解析
  if (/^[=+\-@]/.test(str)) {
    str = `'${str}`;
  }
  const escaped = str.replace(/"/g, '""');
  return `"${escaped}"`;
}

function formatMeaningsSummary(entry: WordbookEntry): string {
  if (!entry.meanings || entry.meanings.length === 0) return '';
  return entry.meanings
    .map((m) => `${m.pos ? `${m.pos} ` : ''}${m.defZh}`.trim())
    .filter(Boolean)
    .join('；');
}

function formatExamplesSummary(entry: WordbookEntry): string {
  if (!entry.examples || entry.examples.length === 0) return '';
  return entry.examples
    .slice(0, 2)
    .map((ex) =>
      ex.targetText ? `${ex.sourceText} (${ex.targetText})` : ex.sourceText,
    )
    .join(' | ');
}

function formatPhoneticBadge(entry: WordbookEntry): string {
  const parts: string[] = [];
  if (entry.ukPhonetic) parts.push(`英 /${entry.ukPhonetic.replace(/^\/+|\/+$/g, '')}/`);
  if (entry.usPhonetic) parts.push(`美 /${entry.usPhonetic.replace(/^\/+|\/+$/g, '')}/`);
  return parts.join('  ');
}

function formatIsoDate(ts: number): string {
  if (!Number.isFinite(ts) || ts <= 0) return '';
  try {
    return new Date(ts).toISOString().slice(0, 10);
  } catch {
    return '';
  }
}

/**
 * 导出为 Anki 标准 TSV 记忆卡文件（可直接拖入 Anki 桌面版一键批量导入）。
 */
export function formatWordbookAsAnkiTsv(entries: readonly WordbookEntry[]): string {
  const lines: string[] = [
    '#separator:tab',
    '#html:false',
    '#columns:Word\tPhonetic\tContextualMeaning\tMeanings\tOriginalSentence\tSourceTitle\tSourceUrl\tNote\tTags',
  ];

  for (const entry of entries) {
    const latestCtx = entry.contexts[0];
    const tags: string[] = ['ContextFlow'];
    if (entry.starred) tags.push('Starred');
    if (entry.status === 'mastered') tags.push('Mastered');
    for (const tag of entry.examTags ?? []) {
      const cleanTag = tag.replace(/\s+/g, '_');
      if (cleanTag) tags.push(cleanTag);
    }

    const row = [
      sanitizeTsvField(entry.word),
      sanitizeTsvField(formatPhoneticBadge(entry)),
      sanitizeTsvField(entry.contextualMeaning || ''),
      sanitizeTsvField(formatMeaningsSummary(entry)),
      sanitizeTsvField(latestCtx?.sentence || entry.examples[0]?.sourceText || ''),
      sanitizeTsvField(latestCtx?.pageTitle || ''),
      sanitizeTsvField(latestCtx?.pageUrl || ''),
      sanitizeTsvField(entry.note || ''),
      sanitizeTsvField(tags.join(' ')),
    ];
    lines.push(row.join('\t'));
  }

  return lines.join('\n');
}

/**
 * 导出为排版精美的 Markdown 阅读生词笔记本（兼容 Obsidian / Notion / Logseq）。
 */
export function formatWordbookAsMarkdown(entries: readonly WordbookEntry[]): string {
  const lines: string[] = [
    '# ContextFlow 我的网页阅读生词本',
    '',
    `- 收录词数：**${entries.length}**`,
    `- 导出日期：${formatIsoDate(Date.now())}`,
    '',
  ];

  entries.forEach((entry, idx) => {
    const stars =
      entry.collinsStar && entry.collinsStar > 0 ? ` ${'★'.repeat(entry.collinsStar)}` : '';
    const starFlag = entry.starred ? ' ⭐' : '';
    const masteredFlag = entry.status === 'mastered' ? ' ✓已掌握' : '';
    lines.push(`## ${idx + 1}. ${entry.word}${stars}${starFlag}${masteredFlag}`);

    const metaParts: string[] = [];
    const phoneticStr = formatPhoneticBadge(entry);
    if (phoneticStr) metaParts.push(phoneticStr);
    if (entry.examTags && entry.examTags.length > 0) {
      metaParts.push(`标签：${entry.examTags.join(' / ')}`);
    }
    metaParts.push(`查词 ${entry.lookupCount} 次`);
    lines.push(metaParts.join(' · '));
    lines.push('');

    if (entry.contextualMeaning) {
      lines.push(`> ✦ **AI 本文语境定意**：${entry.contextualMeaning}`);
      lines.push('');
    }

    if (entry.meanings.length > 0) {
      for (const m of entry.meanings) {
        const posPrefix = m.pos ? `**${m.pos}** ` : '';
        const enSuffix = m.defEn && m.defEn !== m.defZh ? ` _(${m.defEn})_` : '';
        lines.push(`- ${posPrefix}${m.defZh}${enSuffix}`);
      }
      lines.push('');
    }

    if (entry.wordForms && entry.wordForms.length > 0) {
      const wfLine = entry.wordForms.map((wf) => `${wf.label}: \`${wf.value}\``).join(' · ');
      lines.push(`- **词形变化**：${wfLine}`);
    }

    if (entry.etymology) {
      lines.push(`- **词源助记**：${entry.etymology}`);
    }

    if (entry.examples.length > 0) {
      lines.push('- **权威双语例句**：');
      for (const ex of entry.examples.slice(0, 2)) {
        const originBadge = ex.origin ? ` _(${ex.origin})_` : '';
        lines.push(`  - ${ex.sourceText}${originBadge}`);
        if (ex.targetText) {
          lines.push(`    ${ex.targetText}`);
        }
      }
    }

    if (entry.contexts.length > 0) {
      lines.push('- **真实阅读原句溯源**：');
      for (const ctx of entry.contexts.slice(0, 3)) {
        const dateStr = formatIsoDate(ctx.capturedAt);
        const sourceLink = ctx.pageUrl
          ? `[${ctx.pageTitle || ctx.hostname || '原文链接'}](${ctx.pageUrl})`
          : ctx.pageTitle || '网页阅读';
        lines.push(`  - “${ctx.sentence}” — ${sourceLink}${dateStr ? ` (${dateStr})` : ''}`);
        if (ctx.sentenceTranslation) {
          lines.push(`    译：${ctx.sentenceTranslation}`);
        }
      }
    }

    if (entry.note) {
      lines.push(`- **个人笔记**：${entry.note}`);
    }

    lines.push('', '---', '');
  });

  return lines.join('\n');
}

/**
 * 导出为带 `\uFEFF` UTF-8 BOM 头的标准 CSV（Microsoft Excel 双击直接打开中文零乱码）。
 */
export function formatWordbookAsCsv(entries: readonly WordbookEntry[]): string {
  const headers = [
    '单词',
    '英式音标',
    '美式音标',
    '柯林斯星级',
    '考试标签',
    'AI语境释义',
    '权威释义',
    '双语例句',
    '阅读原句',
    '来源网页',
    '来源链接',
    '查词次数',
    '重点标星',
    '掌握状态',
    '个人笔记',
    '收录日期',
  ];

  const rows: string[] = [headers.map((h) => escapeCsvCell(h)).join(',')];

  for (const entry of entries) {
    const latestCtx = entry.contexts[0];
    const cells = [
      escapeCsvCell(entry.word),
      escapeCsvCell(entry.ukPhonetic ? `/${entry.ukPhonetic.replace(/^\/+|\/+$/g, '')}/` : ''),
      escapeCsvCell(entry.usPhonetic ? `/${entry.usPhonetic.replace(/^\/+|\/+$/g, '')}/` : ''),
      escapeCsvCell(entry.collinsStar ?? ''),
      escapeCsvCell((entry.examTags ?? []).join(' / ')),
      escapeCsvCell(entry.contextualMeaning ?? ''),
      escapeCsvCell(formatMeaningsSummary(entry)),
      escapeCsvCell(formatExamplesSummary(entry)),
      escapeCsvCell(latestCtx?.sentence ?? ''),
      escapeCsvCell(latestCtx?.pageTitle ?? ''),
      escapeCsvCell(latestCtx?.pageUrl ?? ''),
      escapeCsvCell(entry.lookupCount),
      escapeCsvCell(entry.starred ? '★' : ''),
      escapeCsvCell(entry.status === 'mastered' ? '已掌握' : '学习中'),
      escapeCsvCell(entry.note ?? ''),
      escapeCsvCell(formatIsoDate(entry.createdAt)),
    ];
    rows.push(cells.join(','));
  }

  return `\uFEFF${rows.join('\r\n')}`;
}

/**
 * 导出为标准 JSON 数组字符串，供跨设备无损备份与 `WORDBOOK_IMPORT` 一键恢复。
 */
export function formatWordbookAsJson(entries: readonly WordbookEntry[]): string {
  return JSON.stringify(entries, null, 2);
}
