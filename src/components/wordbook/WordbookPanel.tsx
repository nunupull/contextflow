import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Search, X } from 'lucide-react';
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
  { id: 'starred', label: '重点' },
  { id: 'frequent', label: '高频' },
  { id: 'mastered', label: '已掌握' },
];

function entryMatchesSearch(entry: WordbookEntry, queryLower: string): boolean {
  if (!queryLower) return true;
  if (entry.word.toLowerCase().includes(queryLower)) return true;
  if (entry.rawQueriedWord?.toLowerCase().includes(queryLower)) return true;
  if (entry.contextualMeaning?.toLowerCase().includes(queryLower)) return true;
  if (entry.note?.toLowerCase().includes(queryLower)) return true;
  for (const m of entry.meanings) {
    if (m.defZh?.toLowerCase().includes(queryLower)) return true;
    if (m.defEn?.toLowerCase().includes(queryLower)) return true;
    if (m.pos?.toLowerCase().includes(queryLower)) return true;
  }
  for (const ctx of entry.contexts) {
    if (ctx.sentence?.toLowerCase().includes(queryLower)) return true;
    if (ctx.sentenceTranslation?.toLowerCase().includes(queryLower)) return true;
    if (ctx.hostname?.toLowerCase().includes(queryLower)) return true;
    if (ctx.pageTitle?.toLowerCase().includes(queryLower)) return true;
  }
  return false;
}

function summarizeIndexGloss(entry: WordbookEntry): string {
  const raw =
    entry.contextualMeaning?.trim() ||
    entry.meanings[0]?.defZh?.trim() ||
    entry.meanings[0]?.defEn?.trim() ||
    '';
  if (!raw) return '暂无释义';
  return raw.length > 26 ? `${raw.slice(0, 26)}…` : raw;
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
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [confirmingClear, setConfirmingClear] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!confirmingClear) return;
    const timer = window.setTimeout(() => setConfirmingClear(false), 4000);
    return () => window.clearTimeout(timer);
  }, [confirmingClear]);

  const filteredEntries = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const matched = entries.filter((entry) => {
      if (activeFilter === 'learning' && entry.status !== 'learning') return false;
      if (activeFilter === 'starred' && !entry.starred) return false;
      if (activeFilter === 'frequent' && entry.lookupCount < 2) return false;
      if (activeFilter === 'mastered' && entry.status !== 'mastered') return false;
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

  const effectiveSelectedId = useMemo(() => {
    if (filteredEntries.length === 0) return null;
    if (selectedId && filteredEntries.some((item) => item.id === selectedId)) {
      return selectedId;
    }
    return filteredEntries[0].id;
  }, [filteredEntries, selectedId]);

  const handleSelectRailEntry = (id: string) => {
    setSelectedId(id);
    const el = document.getElementById(`cf-lex-entry-${id}`);
    el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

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
    <div data-testid="cf-panel-wordbook" className="flex flex-col gap-[18px]">
      {/* 1. 单行出版级统计与导出操作带（零五联统计盒、零灰色说明小字） */}
      <section className="flex flex-wrap items-center justify-between gap-[14px] border-b border-[var(--cf-border)] pb-[14px]">
        <div className="cf-mono flex flex-wrap items-center gap-[10px] text-[12.5px] text-[var(--cf-muted)]">
          <button
            type="button"
            onClick={() => setActiveFilter('all')}
            className={`cursor-pointer border-0 bg-transparent p-0 transition-colors hover:text-[var(--cf-ink)] ${
              activeFilter === 'all' ? 'text-[var(--cf-ink)]' : ''
            }`}
          >
            <span>收录 </span>
            <strong
              data-testid="cf-wordbook-stat-total"
              className="font-semibold text-[var(--cf-ink)]"
            >
              {stats.totalCount}
            </strong>
          </button>
          <span className="opacity-40">·</span>
          <span>
            <span>今日 </span>
            <strong
              data-testid="cf-wordbook-stat-today"
              className="font-semibold text-[var(--cf-accent-ink)]"
            >
              {stats.todayCount}
            </strong>
          </span>
          <span className="opacity-40">·</span>
          <button
            type="button"
            onClick={() =>
              setActiveFilter((prev) => (prev === 'frequent' ? 'all' : 'frequent'))
            }
            className="cursor-pointer border-0 bg-transparent p-0 transition-colors hover:text-[var(--cf-ink)]"
          >
            <span>高频 </span>
            <strong
              data-testid="cf-wordbook-stat-frequent"
              className="font-semibold text-[var(--cf-amber-ink)]"
            >
              {stats.frequentCount}
            </strong>
          </button>
          <span className="opacity-40">·</span>
          <button
            type="button"
            onClick={() =>
              setActiveFilter((prev) => (prev === 'starred' ? 'all' : 'starred'))
            }
            className="cursor-pointer border-0 bg-transparent p-0 transition-colors hover:text-[var(--cf-ink)]"
          >
            <span>重点 </span>
            <strong
              data-testid="cf-wordbook-stat-starred"
              className="font-semibold text-[var(--cf-amber-ink)]"
            >
              {stats.starredCount}
            </strong>
          </button>
          <span className="opacity-40">·</span>
          <button
            type="button"
            onClick={() =>
              setActiveFilter((prev) => (prev === 'mastered' ? 'all' : 'mastered'))
            }
            className="cursor-pointer border-0 bg-transparent p-0 transition-colors hover:text-[var(--cf-ink)]"
          >
            <span>已掌握 </span>
            <strong
              data-testid="cf-wordbook-stat-mastered"
              className="font-semibold text-[var(--cf-ok-ink)]"
            >
              {stats.masteredCount}
            </strong>
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-[8px]">
          <div className="inline-flex items-center rounded-[8px] bg-[var(--cf-well)] p-[2px]">
            <button
              type="button"
              data-testid="cf-wordbook-list-toggle"
              onClick={() => setStudyMode('list')}
              className={`cursor-pointer rounded-[6px] border-0 px-[11px] py-[5px] text-[12.5px] font-medium transition-colors ${
                studyMode === 'list'
                  ? 'bg-[var(--cf-card)] text-[var(--cf-ink)] shadow-[0_1px_2px_rgba(24,23,21,0.08)]'
                  : 'bg-transparent text-[var(--cf-muted)] hover:text-[var(--cf-ink)]'
              }`}
            >
              词条精读
            </button>
            <button
              type="button"
              data-testid="cf-wordbook-flashcard-toggle"
              onClick={() =>
                setStudyMode((prev) => (prev === 'flashcard' ? 'list' : 'flashcard'))
              }
              className={`cursor-pointer rounded-[6px] border-0 px-[11px] py-[5px] text-[12.5px] font-medium transition-colors ${
                studyMode === 'flashcard'
                  ? 'bg-[var(--cf-card)] text-[var(--cf-ink)] shadow-[0_1px_2px_rgba(24,23,21,0.08)]'
                  : 'bg-transparent text-[var(--cf-muted)] hover:text-[var(--cf-ink)]'
              }`}
            >
              闪卡温习
            </button>
          </div>

          <span className="h-[14px] w-[1px] bg-[var(--cf-border-strong)]" />

          <button
            type="button"
            data-testid="cf-wordbook-export-anki"
            disabled={entries.length === 0}
            onClick={() => {
              exportWordbookToAnkiTsv(filteredEntries);
              onToast(`已导出 ${filteredEntries.length} 个词条为 Anki (.tsv)`);
            }}
            className="h-[30px] cursor-pointer rounded-[7px] border border-[var(--cf-border)] bg-transparent px-[10px] text-[12px] font-medium text-[var(--cf-ink-2)] transition-colors hover:border-[var(--cf-border-strong)] hover:bg-[var(--cf-well)] hover:text-[var(--cf-ink)] disabled:cursor-not-allowed disabled:opacity-40"
          >
            Anki (.tsv)
          </button>

          <button
            type="button"
            data-testid="cf-wordbook-export-md"
            disabled={entries.length === 0}
            onClick={() => {
              exportWordbookToMarkdown(filteredEntries, stats);
              onToast(`已导出 ${filteredEntries.length} 个词条为 Markdown (.md)`);
            }}
            className="h-[30px] cursor-pointer rounded-[7px] border border-[var(--cf-border)] bg-transparent px-[10px] text-[12px] font-medium text-[var(--cf-ink-2)] transition-colors hover:border-[var(--cf-border-strong)] hover:bg-[var(--cf-well)] hover:text-[var(--cf-ink)] disabled:cursor-not-allowed disabled:opacity-40"
          >
            Markdown
          </button>

          <button
            type="button"
            data-testid="cf-wordbook-export-csv"
            disabled={entries.length === 0}
            onClick={() => {
              exportWordbookToCsv(filteredEntries);
              onToast(`已导出 ${filteredEntries.length} 个词条为 Excel CSV`);
            }}
            className="h-[30px] cursor-pointer rounded-[7px] border border-[var(--cf-border)] bg-transparent px-[9px] text-[12px] font-medium text-[var(--cf-ink-2)] transition-colors hover:border-[var(--cf-border-strong)] hover:bg-[var(--cf-well)] hover:text-[var(--cf-ink)] disabled:cursor-not-allowed disabled:opacity-40"
          >
            CSV
          </button>

          <button
            type="button"
            data-testid="cf-wordbook-export-json"
            disabled={entries.length === 0}
            onClick={() => {
              exportWordbookToJson(entries);
              onToast(`已备份全部 ${entries.length} 个词条为 JSON`);
            }}
            className="h-[30px] cursor-pointer rounded-[7px] border border-[var(--cf-border)] bg-transparent px-[9px] text-[12px] font-medium text-[var(--cf-ink-2)] transition-colors hover:border-[var(--cf-border-strong)] hover:bg-[var(--cf-well)] hover:text-[var(--cf-ink)] disabled:cursor-not-allowed disabled:opacity-40"
          >
            备份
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
            className="h-[30px] cursor-pointer rounded-[7px] border border-[var(--cf-border)] bg-transparent px-[9px] text-[12px] font-medium text-[var(--cf-ink-2)] transition-colors hover:border-[var(--cf-border-strong)] hover:bg-[var(--cf-well)] hover:text-[var(--cf-ink)]"
          >
            导入
          </button>

          <button
            type="button"
            data-testid="cf-wordbook-clear-btn"
            disabled={entries.length === 0}
            onClick={() => void handleClearButtonClick()}
            className={`h-[30px] cursor-pointer rounded-[7px] border px-[9px] text-[12px] font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
              confirmingClear
                ? 'border-[var(--cf-err-border)] bg-[var(--cf-err-bg)] text-[var(--cf-err-ink)]'
                : 'border-transparent bg-transparent text-[var(--cf-muted)] hover:border-[var(--cf-err-border)] hover:text-[var(--cf-err-ink)]'
            }`}
          >
            {confirmingClear ? '确认清空' : '清空'}
          </button>
        </div>
      </section>

      {/* 2. 主体内容：空状态 / 闪卡 / 左索引轨 + 右精装词典页 */}
      {entries.length === 0 && !loading ? (
        <section
          data-testid="cf-wordbook-empty"
          className="rounded-[10px] border border-[var(--cf-border)] bg-[var(--cf-card)] px-[40px] py-[56px]"
        >
          <div className="mx-auto max-w-[680px]">
            <div className="cf-mono text-[12px] text-[var(--cf-accent-ink)]">
              LOCAL INDEXEDDB LEXICON
            </div>
            <h3 className="cf-serif m-0 mt-[10px] text-[28px] leading-[1.2] font-medium tracking-[-0.02em] text-[var(--cf-ink)]">
              你的本地精读生词本尚待收录第一个词条。
            </h3>
            <p className="m-0 mt-[10px] text-[14px] leading-[22px] text-[var(--cf-muted)]">
              在任意外文网页左键单击单词，即刻弹出权威双解与本文语境定意，并连同原文例句自动沉淀于此。
            </p>

            <div className="mt-[28px] grid grid-cols-3 gap-[24px] border-t border-[var(--cf-border)] pt-[22px]">
              <div>
                <div className="cf-mono text-[12px] text-[var(--cf-muted)]">01</div>
                <div className="mt-[4px] text-[14px] font-semibold text-[var(--cf-ink)]">
                  语境精准定意
                </div>
                <p className="m-0 mt-[4px] text-[12.5px] leading-[19px] text-[var(--cf-muted)]">
                  结合所在句子与全篇领域锁定当前义项，告别查词选错意思。
                </p>
              </div>
              <div>
                <div className="cf-mono text-[12px] text-[var(--cf-muted)]">02</div>
                <div className="mt-[4px] text-[14px] font-semibold text-[var(--cf-ink)]">
                  原句双向溯源
                </div>
                <p className="m-0 mt-[4px] text-[12.5px] leading-[19px] text-[var(--cf-muted)]">
                  自动保留每次查词的网页原句、译文与文章链接，还原真实记忆锚点。
                </p>
              </div>
              <div>
                <div className="cf-mono text-[12px] text-[var(--cf-muted)]">03</div>
                <div className="mt-[4px] text-[14px] font-semibold text-[var(--cf-ink)]">
                  闪卡与开放导出
                </div>
                <p className="m-0 mt-[4px] text-[12.5px] leading-[19px] text-[var(--cf-muted)]">
                  内置原句翻转闪卡温习，随时导出 Anki (.tsv)、Markdown 与 CSV。
                </p>
              </div>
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
      ) : (
        <section className="grid min-h-[620px] grid-cols-[296px_minmax(0,1fr)] overflow-hidden rounded-[10px] border border-[var(--cf-border)] bg-[var(--cf-card)]">
          {/* 左侧生词索引轨 */}
          <aside className="flex flex-col border-r border-[var(--cf-border)] bg-[var(--cf-bg)] py-[16px]">
            <div className="mx-[14px] flex items-center gap-[8px] rounded-[8px] border border-transparent bg-[var(--cf-well)] px-[11px] py-[7px] focus-within:border-[var(--cf-border-strong)] focus-within:bg-[var(--cf-card)]">
              <Search className="h-[14px] w-[14px] shrink-0 text-[var(--cf-muted)]" />
              <input
                type="text"
                data-testid="cf-wordbook-search"
                aria-label="搜索单词、释义、原句、网站或笔记"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="搜索词条、释义或原句…"
                className="min-w-0 flex-1 border-0 bg-transparent text-[13px] text-[var(--cf-ink)] placeholder-[var(--cf-faint)] focus:outline-none"
              />
              {searchQuery && (
                <button
                  type="button"
                  aria-label="清空搜索词"
                  onClick={() => setSearchQuery('')}
                  className="cursor-pointer border-0 bg-transparent p-0 text-[var(--cf-muted)] hover:text-[var(--cf-ink)]"
                >
                  <X className="h-[13px] w-[13px]" />
                </button>
              )}
            </div>

            <div className="mt-[10px] flex items-center justify-between gap-[8px] border-b border-[var(--cf-border)] px-[16px] pb-[10px]">
              <div className="flex flex-wrap items-center gap-[10px]">
                {FILTER_OPTIONS.map((pill) => {
                  const active = activeFilter === pill.id;
                  return (
                    <button
                      key={pill.id}
                      type="button"
                      data-testid={`cf-wordbook-filter-${pill.id}`}
                      onClick={() => setActiveFilter(pill.id)}
                      className={`cursor-pointer border-0 bg-transparent p-0 text-[12px] transition-colors ${
                        active
                          ? 'font-semibold text-[var(--cf-ink)]'
                          : 'font-medium text-[var(--cf-muted)] hover:text-[var(--cf-ink)]'
                      }`}
                    >
                      {pill.label}
                    </button>
                  );
                })}
              </div>

              <div className="relative flex shrink-0 items-center">
                <select
                  data-testid="cf-wordbook-sort"
                  aria-label="单词排序方式"
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value as WordbookSortKey)}
                  className="cf-native-select cursor-pointer pr-[14px] text-[12px] font-medium text-[var(--cf-muted)] hover:text-[var(--cf-ink)] focus:outline-none"
                >
                  <option value="recent">最近</option>
                  <option value="frequent">高频</option>
                  <option value="alpha">A-Z</option>
                </select>
                <CaretDownSvg />
              </div>
            </div>

            <ul className="m-0 mt-[6px] flex flex-1 list-none flex-col overflow-y-auto p-0">
              {filteredEntries.map((entry) => {
                const isSelected = entry.id === effectiveSelectedId;
                return (
                  <li key={entry.id}>
                    <button
                      type="button"
                      onClick={() => handleSelectRailEntry(entry.id)}
                      className={`flex w-full cursor-pointer flex-col gap-[2px] border-0 border-l-[2px] px-[16px] py-[11px] text-left transition-colors ${
                        isSelected
                          ? 'border-l-[var(--cf-accent)] bg-[var(--cf-well)]'
                          : 'border-l-transparent bg-transparent hover:bg-[var(--cf-well)]/60'
                      }`}
                    >
                      <div className="flex items-baseline justify-between gap-[8px]">
                        <span className="cf-serif truncate text-[17px] leading-[22px] font-medium tracking-[-0.015em] text-[var(--cf-ink)]">
                          {entry.word}
                        </span>
                        <span className="cf-mono inline-flex shrink-0 items-center gap-[6px] text-[12px] text-[var(--cf-muted)]">
                          {entry.starred && (
                            <span
                              aria-label="已标星"
                              className="inline-block h-[6px] w-[6px] rounded-full bg-[var(--cf-amber-ink)]"
                            />
                          )}
                          <span>{`${entry.lookupCount}×`}</span>
                        </span>
                      </div>
                      <span className="truncate text-[12px] text-[var(--cf-muted)]">
                        {summarizeIndexGloss(entry)}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </aside>

          {/* 右侧精装词典精读主卷（无封闭子卡、纯发丝线分割） */}
          <div className="bg-[var(--cf-card)] px-[48px] py-[28px]">
            {filteredEntries.length === 0 ? (
              <div className="flex flex-col items-center justify-center gap-[10px] py-[72px] text-center">
                <p className="m-0 text-[14px] text-[var(--cf-muted)]">
                  当前筛选或搜索条件下暂无匹配的生词条目
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setActiveFilter('all');
                    setSearchQuery('');
                  }}
                  className="cursor-pointer rounded-[7px] border border-[var(--cf-border-strong)] bg-transparent px-[12px] py-[6px] text-[12px] font-medium text-[var(--cf-ink)] hover:bg-[var(--cf-well)]"
                >
                  重置筛选条件
                </button>
              </div>
            ) : (
              <div
                data-testid="cf-wordbook-list"
                className="max-w-[760px] divide-y divide-[var(--cf-border)]"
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
        </section>
      )}
    </div>
  );
};
