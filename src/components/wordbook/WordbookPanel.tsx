import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  Download,
  FileJson,
  FileSpreadsheet,
  FileText,
  Layers,
  List,
  MapPin,
  Search,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { CaretDownSvg } from '@/components/ui';
import type { WordbookEntry, WordbookStats } from '@/shared/types';
import { WordbookCardItem, type WordbookMetaPatch } from './WordbookCardItem';
import { WordbookFlashcardView } from './WordbookFlashcardView';
import {
  exportWordbookToAnkiTsv,
  exportWordbookToCsv,
  exportWordbookToJson,
  exportWordbookToMarkdown,
  parseImportedWordbookJson,
} from './wordbookUtils';

export type WordbookFilterKey =
  | 'all'
  | 'learning'
  | 'starred'
  | 'frequent'
  | 'mastered';

export type WordbookSortKey = 'recent' | 'frequent' | 'alpha';

export interface WordbookPanelProps {
  entries: readonly WordbookEntry[];
  stats: WordbookStats;
  loading?: boolean;
  defaultAccent: 'us' | 'uk';
  onUpdateMeta: (id: string, patch: WordbookMetaPatch) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  onClearAll: () => Promise<void>;
  onImportEntries: (entries: WordbookEntry[]) => Promise<void>;
  onToast: (msg: string) => void;
}

const FILTER_OPTIONS: readonly {
  id: WordbookFilterKey;
  label: string;
}[] = [
  { id: 'all', label: '全部' },
  { id: 'learning', label: '学习中' },
  { id: 'starred', label: '重点标星 ★' },
  { id: 'frequent', label: '高频重查' },
  { id: 'mastered', label: '已掌握 ✓' },
];

function entryMatchesSearch(entry: WordbookEntry, queryLower: string): boolean {
  if (!queryLower) return true;
  if (entry.word.toLowerCase().includes(queryLower)) return true;
  if (
    entry.rawQueriedWord &&
    entry.rawQueriedWord.toLowerCase().includes(queryLower)
  ) {
    return true;
  }
  if (
    entry.contextualMeaning &&
    entry.contextualMeaning.toLowerCase().includes(queryLower)
  ) {
    return true;
  }
  if (entry.note && entry.note.toLowerCase().includes(queryLower)) {
    return true;
  }
  for (const m of entry.meanings) {
    if (m.defZh && m.defZh.toLowerCase().includes(queryLower)) return true;
    if (m.defEn && m.defEn.toLowerCase().includes(queryLower)) return true;
    if (m.pos && m.pos.toLowerCase().includes(queryLower)) return true;
  }
  for (const ctx of entry.contexts) {
    if (ctx.sentence && ctx.sentence.toLowerCase().includes(queryLower)) {
      return true;
    }
    if (
      ctx.sentenceTranslation &&
      ctx.sentenceTranslation.toLowerCase().includes(queryLower)
    ) {
      return true;
    }
    if (ctx.hostname && ctx.hostname.toLowerCase().includes(queryLower)) {
      return true;
    }
    if (ctx.pageTitle && ctx.pageTitle.toLowerCase().includes(queryLower)) {
      return true;
    }
  }
  return false;
}

export const WordbookPanel: React.FC<WordbookPanelProps> = ({
  entries,
  stats,
  loading = false,
  defaultAccent,
  onUpdateMeta,
  onDelete,
  onClearAll,
  onImportEntries,
  onToast,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [activeFilter, setActiveFilter] = useState<WordbookFilterKey>('all');
  const [sortBy, setSortBy] = useState<WordbookSortKey>('recent');
  const [studyMode, setStudyMode] = useState<'list' | 'flashcard'>('list');
  const [confirmingClear, setConfirmingClear] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // 二次确认清空状态 4 秒自动复位
  useEffect(() => {
    if (!confirmingClear) return;
    const timer = window.setTimeout(() => setConfirmingClear(false), 4000);
    return () => window.clearTimeout(timer);
  }, [confirmingClear]);

  const filteredEntries = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();

    const matched = entries.filter((entry) => {
      if (activeFilter === 'learning' && entry.status !== 'learning') {
        return false;
      }
      if (activeFilter === 'starred' && !entry.starred) {
        return false;
      }
      if (activeFilter === 'frequent' && entry.lookupCount < 2) {
        return false;
      }
      if (activeFilter === 'mastered' && entry.status !== 'mastered') {
        return false;
      }
      return entryMatchesSearch(entry, q);
    });

    const sorted = [...matched];
    if (sortBy === 'frequent') {
      sorted.sort(
        (a, b) =>
          b.lookupCount - a.lookupCount ||
          b.updatedAt - a.updatedAt ||
          a.word.localeCompare(b.word, 'en', { sensitivity: 'base' }),
      );
    } else if (sortBy === 'alpha') {
      sorted.sort((a, b) =>
        a.word.localeCompare(b.word, 'en', { sensitivity: 'base' }),
      );
    } else {
      sorted.sort(
        (a, b) => b.updatedAt - a.updatedAt || b.createdAt - a.createdAt,
      );
    }
    return sorted;
  }, [entries, activeFilter, searchQuery, sortBy]);

  const handleImportFileChange = async (
    e: React.ChangeEvent<HTMLInputElement>,
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    try {
      const text = await file.text();
      const parsedEntries = parseImportedWordbookJson(text);
      if (parsedEntries.length === 0) {
        onToast('未在 JSON 文件中检测到有效单词条目');
        return;
      }
      await onImportEntries(parsedEntries);
    } catch {
      onToast('JSON 文件格式解析失败，请检查备份文件');
    }
  };

  const handleClearButtonClick = async () => {
    if (entries.length === 0) return;
    if (!confirmingClear) {
      setConfirmingClear(true);
      return;
    }
    setConfirmingClear(false);
    await onClearAll();
  };

  return (
    <div
      data-testid="cf-panel-wordbook"
      className="flex flex-col gap-[18px]"
    >
      {/* 1. 顶部 5 大核心指标卡片带 */}
      <section className="grid grid-cols-5 gap-[12px]">
        <button
          type="button"
          onClick={() => setActiveFilter('all')}
          className={`cursor-pointer rounded-[13px] border p-[15px] text-left transition-all ${
            activeFilter === 'all'
              ? 'border-[var(--cf-accent-border)] bg-[var(--cf-accent-bg)]'
              : 'border-[var(--cf-border)] bg-[var(--cf-card)] hover:border-[var(--cf-border-strong)]'
          }`}
        >
          <div className="text-[12px] font-medium text-[var(--cf-muted)]">
            总收录生词
          </div>
          <div
            data-testid="cf-wordbook-stat-total"
            className="mt-[5px] text-[24px] leading-[30px] font-bold text-[var(--cf-ink)]"
          >
            {stats.totalCount}
          </div>
          <div className="mt-[3px] text-[12px] text-[var(--cf-faint)]">
            {`学习中 ${stats.learningCount} 词`}
          </div>
        </button>

        <div className="rounded-[13px] border border-[var(--cf-border)] bg-[var(--cf-card)] p-[15px]">
          <div className="text-[12px] font-medium text-[var(--cf-muted)]">
            今日新增
          </div>
          <div
            data-testid="cf-wordbook-stat-today"
            className="mt-[5px] text-[24px] leading-[30px] font-bold text-[var(--cf-accent-ink)]"
          >
            {stats.todayCount}
          </div>
          <div className="mt-[3px] text-[12px] text-[var(--cf-faint)]">
            阅读即查自动沉淀
          </div>
        </div>

        <button
          type="button"
          onClick={() =>
            setActiveFilter((prev) =>
              prev === 'frequent' ? 'all' : 'frequent',
            )
          }
          className={`cursor-pointer rounded-[13px] border p-[15px] text-left transition-all ${
            activeFilter === 'frequent'
              ? 'border-[var(--cf-amber-border)] bg-[var(--cf-amber-bg)]'
              : 'border-[var(--cf-border)] bg-[var(--cf-card)] hover:border-[var(--cf-border-strong)]'
          }`}
        >
          <div className="text-[12px] font-medium text-[var(--cf-muted)]">
            高频重查 (≥2次)
          </div>
          <div
            data-testid="cf-wordbook-stat-frequent"
            className="mt-[5px] text-[24px] leading-[30px] font-bold text-[var(--cf-amber-ink)]"
          >
            {stats.frequentCount}
          </div>
          <div className="mt-[3px] text-[12px] text-[var(--cf-faint)]">
            多次遇到需重点攻克
          </div>
        </button>

        <button
          type="button"
          onClick={() =>
            setActiveFilter((prev) => (prev === 'starred' ? 'all' : 'starred'))
          }
          className={`cursor-pointer rounded-[13px] border p-[15px] text-left transition-all ${
            activeFilter === 'starred'
              ? 'border-[var(--cf-amber-border)] bg-[var(--cf-amber-bg)]'
              : 'border-[var(--cf-border)] bg-[var(--cf-card)] hover:border-[var(--cf-border-strong)]'
          }`}
        >
          <div className="text-[12px] font-medium text-[var(--cf-muted)]">
            重点标星 ★
          </div>
          <div
            data-testid="cf-wordbook-stat-starred"
            className="mt-[5px] text-[24px] leading-[30px] font-bold text-[var(--cf-amber-ink)]"
          >
            {stats.starredCount}
          </div>
          <div className="mt-[3px] text-[12px] text-[var(--cf-faint)]">
            手动收藏核心词汇
          </div>
        </button>

        <button
          type="button"
          onClick={() =>
            setActiveFilter((prev) =>
              prev === 'mastered' ? 'all' : 'mastered',
            )
          }
          className={`cursor-pointer rounded-[13px] border p-[15px] text-left transition-all ${
            activeFilter === 'mastered'
              ? 'border-[var(--cf-ok-border)] bg-[var(--cf-ok-bg)]'
              : 'border-[var(--cf-border)] bg-[var(--cf-card)] hover:border-[var(--cf-border-strong)]'
          }`}
        >
          <div className="text-[12px] font-medium text-[var(--cf-muted)]">
            已掌握 ✓
          </div>
          <div
            data-testid="cf-wordbook-stat-mastered"
            className="mt-[5px] text-[24px] leading-[30px] font-bold text-[var(--cf-ok-ink)]"
          >
            {stats.masteredCount}
          </div>
          <div className="mt-[3px] text-[12px] text-[var(--cf-faint)]">
            闪卡巩固熟记于心
          </div>
        </button>
      </section>

      {/* 2. 搜索、筛选、排序、学习模式切换与一键多格式导出控制栏 */}
      <section className="flex flex-col gap-[12px] rounded-[14px] border border-[var(--cf-border)] bg-[var(--cf-card)] p-[16px]">
        {/* 第一行：搜索框 + 排序选择 + 列表精读 / 闪卡复习切换 */}
        <div className="flex flex-wrap items-center justify-between gap-[10px]">
          <div className="relative flex min-w-[260px] flex-1 items-center">
            <Search className="pointer-events-none absolute left-[12px] h-[15px] w-[15px] text-[var(--cf-muted)]" />
            <input
              type="text"
              data-testid="cf-wordbook-search"
              aria-label="搜索单词、释义、原句、网站或笔记"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="搜索单词、中英释义、AI 语境定意、阅读原句、来源域名或个人笔记..."
              className="h-[38px] w-full rounded-[9px] border border-[var(--cf-border-strong)] bg-[var(--cf-well)] pl-[36px] pr-[32px] text-[13px] text-[var(--cf-ink)] placeholder-[var(--cf-faint)] focus:border-[#0284C7] focus:outline-none"
            />
            {searchQuery && (
              <button
                type="button"
                aria-label="清空搜索词"
                onClick={() => setSearchQuery('')}
                className="absolute right-[10px] cursor-pointer text-[var(--cf-muted)] hover:text-[var(--cf-ink)]"
              >
                <X className="h-[14px] w-[14px]" />
              </button>
            )}
          </div>

          {/* 排序选择器 */}
          <div className="relative flex h-[38px] items-center rounded-[9px] border border-[var(--cf-border-strong)] bg-[var(--cf-well)] px-[12px]">
            <span className="mr-[6px] text-[12px] text-[var(--cf-muted)]">排序:</span>
            <select
              data-testid="cf-wordbook-sort"
              aria-label="单词排序方式"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as WordbookSortKey)}
              className="cf-native-select h-full cursor-pointer pr-[16px] text-[12.5px] font-semibold text-[var(--cf-ink)] focus:outline-none"
            >
              <option value="recent">最近查询</option>
              <option value="frequent">查词次数最多</option>
              <option value="alpha">字母 A → Z</option>
            </select>
            <CaretDownSvg />
          </div>

          {/* 学习模式切换：列表精读 vs 闪卡复习 */}
          <div className="flex h-[38px] items-center gap-[4px] rounded-[9px] border border-[var(--cf-border)] bg-[var(--cf-well)] p-[3px]">
            <button
              type="button"
              data-testid="cf-wordbook-list-toggle"
              onClick={() => setStudyMode('list')}
              className={`inline-flex h-full cursor-pointer items-center gap-[6px] rounded-[7px] px-[12px] text-[12.5px] font-semibold transition-colors ${
                studyMode === 'list'
                  ? 'cf-brand-gradient text-white shadow-sm'
                  : 'text-[var(--cf-muted)] hover:text-[var(--cf-ink)]'
              }`}
            >
              <List className="h-[14px] w-[14px]" />
              <span>列表精读</span>
            </button>

            <button
              type="button"
              data-testid="cf-wordbook-flashcard-toggle"
              onClick={() =>
                setStudyMode((prev) =>
                  prev === 'flashcard' ? 'list' : 'flashcard',
                )
              }
              className={`inline-flex h-full cursor-pointer items-center gap-[6px] rounded-[7px] px-[12px] text-[12.5px] font-semibold transition-colors ${
                studyMode === 'flashcard'
                  ? 'cf-brand-gradient text-white shadow-sm'
                  : 'text-[var(--cf-muted)] hover:text-[var(--cf-ink)]'
              }`}
            >
              <Layers className="h-[14px] w-[14px]" />
              <span>闪卡复习</span>
            </button>
          </div>
        </div>

        {/* 第二行：5 大状态筛选胶囊 + 一键导出与备份操作组 */}
        <div className="flex flex-wrap items-center justify-between gap-[10px] border-t border-[var(--cf-border)] pt-[11px]">
          <div className="flex flex-wrap items-center gap-[6px]">
            {FILTER_OPTIONS.map((pill) => {
              const active = activeFilter === pill.id;
              return (
                <button
                  key={pill.id}
                  type="button"
                  data-testid={`cf-wordbook-filter-${pill.id}`}
                  onClick={() => setActiveFilter(pill.id)}
                  className={`h-[29px] cursor-pointer rounded-[8px] border px-[11px] text-[12px] font-medium transition-colors ${
                    active
                      ? 'border-[var(--cf-accent-border)] bg-[var(--cf-accent-bg)] text-[var(--cf-accent-ink)] font-semibold'
                      : 'border-[var(--cf-border)] bg-[var(--cf-well)] text-[var(--cf-muted)] hover:border-[var(--cf-border-strong)] hover:text-[var(--cf-ink)]'
                  }`}
                >
                  {pill.label}
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-[6px]">
            <button
              type="button"
              data-testid="cf-wordbook-export-anki"
              disabled={entries.length === 0}
              onClick={() => {
                exportWordbookToAnkiTsv(filteredEntries);
                onToast(`已导出 ${filteredEntries.length} 个词条为 Anki (.tsv)`);
              }}
              className="inline-flex h-[29px] cursor-pointer items-center gap-[5px] rounded-[8px] border border-[var(--cf-border)] bg-[var(--cf-well)] px-[10px] text-[12px] font-medium text-[var(--cf-ink-2)] hover:border-[var(--cf-border-strong)] hover:text-[var(--cf-ink)] disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Download className="h-[12.5px] w-[12.5px] text-[var(--cf-accent-ink)]" />
              <span>导出 Anki (.tsv)</span>
            </button>

            <button
              type="button"
              data-testid="cf-wordbook-export-md"
              disabled={entries.length === 0}
              onClick={() => {
                exportWordbookToMarkdown(filteredEntries, stats);
                onToast(
                  `已导出 ${filteredEntries.length} 个词条为 Markdown (.md)`,
                );
              }}
              className="inline-flex h-[29px] cursor-pointer items-center gap-[5px] rounded-[8px] border border-[var(--cf-border)] bg-[var(--cf-well)] px-[10px] text-[12px] font-medium text-[var(--cf-ink-2)] hover:border-[var(--cf-border-strong)] hover:text-[var(--cf-ink)] disabled:cursor-not-allowed disabled:opacity-40"
            >
              <FileText className="h-[12.5px] w-[12.5px] text-[var(--cf-teal-ink)]" />
              <span>导出 Markdown (.md)</span>
            </button>

            <button
              type="button"
              data-testid="cf-wordbook-export-csv"
              disabled={entries.length === 0}
              onClick={() => {
                exportWordbookToCsv(filteredEntries);
                onToast(`已导出 ${filteredEntries.length} 个词条为 Excel CSV`);
              }}
              className="inline-flex h-[29px] cursor-pointer items-center gap-[5px] rounded-[8px] border border-[var(--cf-border)] bg-[var(--cf-well)] px-[10px] text-[12px] font-medium text-[var(--cf-ink-2)] hover:border-[var(--cf-border-strong)] hover:text-[var(--cf-ink)] disabled:cursor-not-allowed disabled:opacity-40"
            >
              <FileSpreadsheet className="h-[12.5px] w-[12.5px] text-[var(--cf-ok-ink)]" />
              <span>导出 CSV (.csv)</span>
            </button>

            <button
              type="button"
              data-testid="cf-wordbook-export-json"
              disabled={entries.length === 0}
              onClick={() => {
                exportWordbookToJson(entries);
                onToast(`已备份全部 ${entries.length} 个词条为 JSON`);
              }}
              className="inline-flex h-[29px] cursor-pointer items-center gap-[5px] rounded-[8px] border border-[var(--cf-border)] bg-[var(--cf-well)] px-[10px] text-[12px] font-medium text-[var(--cf-ink-2)] hover:border-[var(--cf-border-strong)] hover:text-[var(--cf-ink)] disabled:cursor-not-allowed disabled:opacity-40"
            >
              <FileJson className="h-[12.5px] w-[12.5px] text-[var(--cf-accent-ink)]" />
              <span>导出 JSON</span>
            </button>

            <input
              ref={fileInputRef}
              type="file"
              accept=".json,application/json"
              data-testid="cf-wordbook-import-input"
              onChange={(e) => void handleImportFileChange(e)}
              className="hidden"
            />
            <button
              type="button"
              data-testid="cf-wordbook-import-json"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex h-[29px] cursor-pointer items-center gap-[5px] rounded-[8px] border border-[var(--cf-border)] bg-[var(--cf-well)] px-[10px] text-[12px] font-medium text-[var(--cf-ink-2)] hover:border-[var(--cf-border-strong)] hover:text-[var(--cf-ink)]"
            >
              <Upload className="h-[12.5px] w-[12.5px] text-[var(--cf-accent-ink)]" />
              <span>导入 JSON</span>
            </button>

            <button
              type="button"
              data-testid="cf-wordbook-clear-btn"
              disabled={entries.length === 0}
              onClick={() => void handleClearButtonClick()}
              className={`inline-flex h-[29px] cursor-pointer items-center gap-[5px] rounded-[8px] border px-[10px] text-[12px] font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
                confirmingClear
                  ? 'border-[var(--cf-err-border)] bg-[var(--cf-err-bg)] text-[var(--cf-err-ink)]'
                  : 'border-[var(--cf-err-border)] bg-[var(--cf-err-bg)] text-[var(--cf-err-ink)] hover:opacity-85'
              }`}
            >
              <Trash2 className="h-[12.5px] w-[12.5px]" />
              <span>{confirmingClear ? '再次点击确认清空' : '清空单词本'}</span>
            </button>
          </div>
        </div>
      </section>

      {/* 3. 主视图区域：空状态引导 / 闪卡复习 / 丰富词汇精读列表 */}
      {entries.length === 0 && !loading ? (
        <section
          data-testid="cf-wordbook-empty"
          className="flex flex-col items-center justify-center gap-[14px] rounded-[16px] border border-dashed border-[var(--cf-border-strong)] bg-[var(--cf-card)] px-[32px] py-[56px] text-center"
        >
          <div className="cf-brand-gradient inline-flex h-[54px] w-[54px] items-center justify-center rounded-[14px] text-white shadow-[0_6px_18px_rgba(2,132,199,0.22)]">
            <BookOpen className="h-[26px] w-[26px]" />
          </div>
          <h3 className="m-0 text-[18px] font-bold text-[var(--cf-ink)]">
            您的专属沉浸阅读生词本尚待开启
          </h3>
          <p className="m-0 max-w-[540px] text-[13.5px] leading-[22px] text-[var(--cf-muted)]">
            在任意网页左键单击英文/外文单词，即可快速调出柯林斯权威双解与 AI 语境释义，并自动收录到此处
          </p>

          <div className="mt-[8px] grid max-w-[740px] grid-cols-3 gap-[12px] text-left">
            <div className="rounded-[12px] border border-[var(--cf-border)] bg-[var(--cf-well)] p-[13px]">
              <div className="mb-[4px] flex items-center gap-[6px] text-[12.5px] font-semibold text-[var(--cf-accent-ink)]">
                <Sparkles className="h-[14px] w-[14px]" />
                <span>单击查词 · AI 定意</span>
              </div>
              <p className="m-0 text-[12px] leading-[18px] text-[var(--cf-muted)]">
                融合柯林斯星级双解、真人英美发音与当前句子上下文精准义项，告别查词选错义项。
              </p>
            </div>

            <div className="rounded-[12px] border border-[var(--cf-border)] bg-[var(--cf-well)] p-[13px]">
              <div className="mb-[4px] flex items-center gap-[6px] text-[12.5px] font-semibold text-[var(--cf-teal-ink)]">
                <MapPin className="h-[14px] w-[14px]" />
                <span>真实阅读原句溯源</span>
              </div>
              <p className="m-0 text-[12px] leading-[18px] text-[var(--cf-muted)]">
                自动记录每次邂逅生词的网页原句、双语译文与原始文章链接，还原真实阅读记忆锚点。
              </p>
            </div>

            <div className="rounded-[12px] border border-[var(--cf-border)] bg-[var(--cf-well)] p-[13px]">
              <div className="mb-[4px] flex items-center gap-[6px] text-[12.5px] font-semibold text-[var(--cf-amber-ink)]">
                <Layers className="h-[14px] w-[14px]" />
                <span>闪卡巩固 · Anki 互通</span>
              </div>
              <p className="m-0 text-[12px] leading-[18px] text-[var(--cf-muted)]">
                内置沉浸原句翻转闪卡背词，并支持一键导出 Anki (.tsv)、Markdown 与 Excel CSV。
              </p>
            </div>
          </div>
        </section>
      ) : studyMode === 'flashcard' ? (
        <WordbookFlashcardView
          entries={filteredEntries}
          defaultAccent={defaultAccent}
          onUpdateMeta={onUpdateMeta}
          onExitFlashcard={() => setStudyMode('list')}
          onResetFilters={
            activeFilter !== 'all' || searchQuery.trim()
              ? () => {
                  setActiveFilter('all');
                  setSearchQuery('');
                }
              : undefined
          }
        />
      ) : filteredEntries.length === 0 ? (
        <section className="flex flex-col items-center justify-center gap-[10px] rounded-[14px] border border-dashed border-[var(--cf-border-strong)] bg-[var(--cf-card)] py-[44px] text-center">
          <p className="m-0 text-[13.5px] text-[var(--cf-muted)]">
            当前筛选或搜索条件下暂无匹配的生词条目
          </p>
          <button
            type="button"
            onClick={() => {
              setActiveFilter('all');
              setSearchQuery('');
            }}
            className="cursor-pointer rounded-[8px] bg-[var(--cf-accent-bg)] px-[13px] py-[6px] text-[12px] font-semibold text-[var(--cf-accent-ink)] hover:opacity-90"
          >
            重置搜索与筛选条件
          </button>
        </section>
      ) : (
        <div
          data-testid="cf-wordbook-list"
          className="flex flex-col gap-[14px]"
        >
          {filteredEntries.map((entry) => (
            <WordbookCardItem
              key={entry.id}
              entry={entry}
              onUpdateMeta={onUpdateMeta}
              onDelete={onDelete}
            />
          ))}
        </div>
      )}
    </div>
  );
};
