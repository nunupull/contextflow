import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Volume2 } from 'lucide-react';
import type { WordbookEntry } from '@/shared/types';
import type { WordbookMetaPatch } from './WordbookCardItem';
import {
  playWordPronunciation,
  renderHighlightedSentence,
} from './wordbookUtils';

export interface WordbookFlashcardViewProps {
  entries: readonly WordbookEntry[];
  defaultAccent: 'us' | 'uk';
  onUpdateMeta: (id: string, patch: WordbookMetaPatch) => Promise<void>;
  onExitFlashcard: () => void;
  onResetFilters?: () => void;
}

function cleanIpa(phonetic?: string): string {
  if (!phonetic) return '';
  return phonetic.trim().replace(/^[/[\]]+|[/[\]]+$/g, '').trim();
}

export const WordbookFlashcardView: React.FC<WordbookFlashcardViewProps> = ({
  entries,
  defaultAccent,
  onUpdateMeta,
  onExitFlashcard,
  onResetFilters,
}) => {
  const [currentIndex, setCurrentIndex] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const [busyRating, setBusyRating] = useState(false);
  const [playingAccent, setPlayingAccent] = useState<'uk' | 'us' | null>(null);
  const pendingNextIdRef = useRef<string | null>(null);

  const safeIndex =
    entries.length > 0 ? Math.min(currentIndex, entries.length - 1) : 0;
  const currentEntry: WordbookEntry | undefined = entries[safeIndex];

  useEffect(() => {
    if (pendingNextIdRef.current && entries.length > 0) {
      const targetIdx = entries.findIndex(
        (item) => item.id === pendingNextIdRef.current,
      );
      pendingNextIdRef.current = null;
      if (targetIdx >= 0) {
        setCurrentIndex(targetIdx);
        return;
      }
    }
    if (currentIndex >= entries.length && entries.length > 0) {
      setCurrentIndex(entries.length - 1);
    }
  }, [entries, currentIndex]);

  const handlePrev = useCallback(() => {
    if (entries.length <= 1) return;
    setFlipped(false);
    setCurrentIndex((prev) => (prev - 1 + entries.length) % entries.length);
  }, [entries.length]);

  const handleNext = useCallback(() => {
    if (entries.length <= 1) return;
    setFlipped(false);
    setCurrentIndex((prev) => (prev + 1) % entries.length);
  }, [entries.length]);

  const handleToggleFlip = useCallback(() => {
    setFlipped((prev) => !prev);
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (
        tag === 'input' ||
        tag === 'textarea' ||
        tag === 'select' ||
        target?.isContentEditable
      ) {
        return;
      }
      if (e.code === 'Space') {
        e.preventDefault();
        handleToggleFlip();
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        handleNext();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        handlePrev();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleToggleFlip, handleNext, handlePrev]);

  const handlePlayAudio = async (e: React.MouseEvent, accent: 'uk' | 'us') => {
    e.stopPropagation();
    if (!currentEntry) return;
    setPlayingAccent(accent);
    try {
      await playWordPronunciation(currentEntry, accent);
    } finally {
      window.setTimeout(() => {
        setPlayingAccent((prev) => (prev === accent ? null : prev));
      }, 650);
    }
  };

  const handleRateAndAdvance = async (status: 'learning' | 'mastered') => {
    if (!currentEntry || busyRating) return;
    setBusyRating(true);
    const nextCandidate =
      entries.length > 1
        ? entries[(safeIndex + 1) % entries.length]
        : undefined;
    pendingNextIdRef.current = nextCandidate?.id ?? null;

    try {
      await onUpdateMeta(currentEntry.id, {
        status,
        markReviewed: true,
      });
      setFlipped(false);
      if (nextCandidate && entries.some((item) => item.id === currentEntry.id)) {
        const nextIdx = entries.findIndex((item) => item.id === nextCandidate.id);
        if (nextIdx >= 0) {
          setCurrentIndex(nextIdx);
        }
      }
    } finally {
      setBusyRating(false);
    }
  };

  if (!currentEntry) {
    return (
      <div className="mx-auto flex max-w-[640px] flex-col items-center gap-[14px] rounded-[10px] border border-[var(--cf-border)] bg-[var(--cf-card)] px-[32px] py-[56px] text-center">
        <h3 className="cf-serif m-0 text-[24px] font-medium text-[var(--cf-ink)]">
          当前闪卡队列已复习完毕
        </h3>
        <p className="m-0 text-[13.5px] leading-[22px] text-[var(--cf-muted)]">
          可切换回词条精读浏览完整释义，或重置筛选温习全部收录生词。
        </p>
        <div className="mt-[6px] flex items-center gap-[10px]">
          {onResetFilters && (
            <button
              type="button"
              onClick={onResetFilters}
              className="h-[34px] cursor-pointer rounded-[7px] border-0 bg-[var(--cf-ink)] px-[16px] text-[13px] font-medium text-[var(--cf-bg)]"
            >
              复习全部单词
            </button>
          )}
          <button
            type="button"
            onClick={onExitFlashcard}
            className="h-[34px] cursor-pointer rounded-[7px] border border-[var(--cf-border-strong)] bg-transparent px-[14px] text-[13px] font-medium text-[var(--cf-ink)] hover:bg-[var(--cf-well)]"
          >
            返回词条精读
          </button>
        </div>
      </div>
    );
  }

  const ukIpa = cleanIpa(currentEntry.ukPhonetic);
  const usIpa = cleanIpa(currentEntry.usPhonetic);
  const primaryIpa = defaultAccent === 'uk' ? ukIpa || usIpa : usIpa || ukIpa;
  const primaryContext = currentEntry.contexts[0];
  const progressPct = Math.min(
    100,
    Math.round(((safeIndex + 1) / entries.length) * 100),
  );

  return (
    <div
      data-testid="cf-flashcard-stage"
      className="mx-auto flex w-full max-w-[780px] flex-col gap-[18px]"
    >
      {/* 1. 顶部极简进度与切卡行 */}
      <div className="flex flex-col gap-[10px]">
        <div className="flex items-center justify-between gap-[12px]">
          <div className="flex items-center gap-[12px]">
            <span
              data-testid="cf-flashcard-counter"
              className="cf-mono text-[13px] font-semibold text-[var(--cf-ink)]"
            >
              {`${safeIndex + 1} / ${entries.length}`}
            </span>
            <span className="text-[12.5px] text-[var(--cf-muted)]">
              空格翻面 · 左右键切卡
            </span>
          </div>

          <div className="flex items-center gap-[6px]">
            <button
              type="button"
              disabled={entries.length <= 1}
              onClick={handlePrev}
              aria-label="上一张闪卡"
              className="inline-flex h-[30px] w-[30px] cursor-pointer items-center justify-center rounded-[7px] border border-[var(--cf-border)] bg-[var(--cf-card)] text-[var(--cf-ink-2)] hover:border-[var(--cf-border-strong)] disabled:cursor-not-allowed disabled:opacity-40"
            >
              <ArrowLeft className="h-[14px] w-[14px]" />
            </button>
            <button
              type="button"
              disabled={entries.length <= 1}
              onClick={handleNext}
              aria-label="下一张闪卡"
              className="inline-flex h-[30px] w-[30px] cursor-pointer items-center justify-center rounded-[7px] border border-[var(--cf-border)] bg-[var(--cf-card)] text-[var(--cf-ink-2)] hover:border-[var(--cf-border-strong)] disabled:cursor-not-allowed disabled:opacity-40"
            >
              <ArrowRight className="h-[14px] w-[14px]" />
            </button>
          </div>
        </div>

        <div className="h-[2px] w-full overflow-hidden bg-[var(--cf-border)]">
          <div
            style={{ width: `${progressPct}%` }}
            className="h-full bg-[var(--cf-accent)] transition-all duration-300"
          />
        </div>
      </div>

      {/* 2. 精装单页闪卡主体 */}
      <div
        role="button"
        tabIndex={0}
        data-testid="cf-flashcard-card"
        data-word={currentEntry.word}
        onClick={handleToggleFlip}
        onKeyDown={(e) => {
          if (e.key === 'Enter') handleToggleFlip();
        }}
        className="flex min-h-[340px] cursor-pointer flex-col justify-between gap-[24px] rounded-[12px] border border-[var(--cf-border)] bg-[var(--cf-card)] px-[44px] py-[36px] transition-colors hover:border-[var(--cf-border-strong)] focus:outline-none"
      >
        <div className="flex flex-col items-start gap-[14px]">
          <div className="cf-mono flex w-full items-center justify-between text-[12px] text-[var(--cf-muted)]">
            <span>
              {`${currentEntry.status === 'mastered' ? '已掌握' : '学习中'} · 查过 ${currentEntry.lookupCount} 次`}
            </span>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                void onUpdateMeta(currentEntry.id, {
                  starred: !currentEntry.starred,
                });
              }}
              className={`cursor-pointer border-0 bg-transparent p-0 text-[12px] font-medium ${
                currentEntry.starred
                  ? 'text-[var(--cf-amber-ink)]'
                  : 'text-[var(--cf-muted)] hover:text-[var(--cf-ink)]'
              }`}
            >
              {currentEntry.starred ? '已标星' : '标星'}
            </button>
          </div>

          <h2 className="cf-serif m-0 text-[44px] leading-[1.06] font-medium tracking-[-0.025em] text-[var(--cf-ink)]">
            {currentEntry.word}
          </h2>

          <div className="flex flex-wrap items-center gap-[12px] text-[13px] text-[var(--cf-muted)]">
            <button
              type="button"
              data-testid="cf-flashcard-audio-btn"
              onClick={(e) => void handlePlayAudio(e, defaultAccent)}
              className={`cf-mono inline-flex cursor-pointer items-center gap-[5px] border-0 bg-transparent p-0 text-[13px] ${
                playingAccent === defaultAccent
                  ? 'text-[var(--cf-accent-ink)]'
                  : 'text-[var(--cf-ink-2)] hover:text-[var(--cf-accent-ink)]'
              }`}
            >
              <span>
                {`${defaultAccent === 'uk' ? 'UK' : 'US'}${primaryIpa ? ` /${primaryIpa}/` : ''}`}
              </span>
              <Volume2 className="h-[13.5px] w-[13.5px] shrink-0" />
            </button>

            {ukIpa && usIpa && (
              <>
                <span className="opacity-35">·</span>
                <button
                  type="button"
                  onClick={(e) =>
                    void handlePlayAudio(
                      e,
                      defaultAccent === 'uk' ? 'us' : 'uk',
                    )
                  }
                  className="cf-mono inline-flex cursor-pointer items-center gap-[5px] border-0 bg-transparent p-0 text-[12.5px] text-[var(--cf-muted)] hover:text-[var(--cf-ink)]"
                >
                  <span>
                    {`${defaultAccent === 'uk' ? 'US' : 'UK'} /${defaultAccent === 'uk' ? usIpa : ukIpa}/`}
                  </span>
                  <Volume2 className="h-[13px] w-[13px] shrink-0" />
                </button>
              </>
            )}
          </div>

          {primaryContext && (
            <div className="mt-[8px] w-full border-l-[1.5px] border-[var(--cf-border-strong)] pl-[18px]">
              <p className="cf-serif m-0 text-[17px] leading-[1.68] text-[var(--cf-ink)]">
                {renderHighlightedSentence(primaryContext.sentence, [
                  currentEntry.word,
                  currentEntry.rawQueriedWord,
                ])}
              </p>
              {primaryContext.hostname && (
                <div className="cf-mono mt-[6px] text-[12px] text-[var(--cf-muted)]">
                  {primaryContext.hostname}
                </div>
              )}
            </div>
          )}
        </div>

        {flipped ? (
          <div
            data-testid="cf-flashcard-back"
            className="flex flex-col gap-[18px] border-t border-[var(--cf-border)] pt-[22px] text-left"
          >
            {currentEntry.contextualMeaning && (
              <div className="border-l-[2px] border-[var(--cf-accent)] pl-[18px]">
                <div className="mb-[5px] text-[12px] font-semibold tracking-[0.04em] text-[var(--cf-accent-ink)]">
                  本文语境定意
                </div>
                <div className="cf-serif text-[18px] leading-[1.66] text-[var(--cf-ink)]">
                  {currentEntry.contextualMeaning}
                </div>
              </div>
            )}

            {currentEntry.meanings.length > 0 && (
              <div className="flex flex-col gap-[8px]">
                {currentEntry.meanings.map((m, idx) => (
                  <div
                    key={`${m.pos}-${idx}`}
                    className="grid grid-cols-[32px_minmax(0,1fr)] items-baseline gap-[8px]"
                  >
                    <span className="cf-mono text-[12px] text-[var(--cf-muted)]">
                      {m.pos || String(idx + 1).padStart(2, '0')}
                    </span>
                    <div>
                      <span className="text-[14.5px] font-semibold text-[var(--cf-ink)]">
                        {m.defZh}
                      </span>
                      {m.defEn && (
                        <span className="cf-serif ml-[8px] text-[14.5px] italic text-[var(--cf-ink-2)]">
                          {m.defEn}
                        </span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}

            {primaryContext?.sentenceTranslation && (
              <div className="text-[14px] leading-[1.65] text-[var(--cf-ink-2)]">
                {primaryContext.sentenceTranslation}
              </div>
            )}

            {currentEntry.note && (
              <div className="border-t border-[var(--cf-border)] pt-[12px] text-[13px] text-[var(--cf-muted)]">
                <strong className="mr-[8px] text-[var(--cf-ink-2)]">
                  个人笔记
                </strong>
                <span>{currentEntry.note}</span>
              </div>
            )}
          </div>
        ) : (
          <div className="border-t border-[var(--cf-border)] pt-[16px] text-[12.5px] text-[var(--cf-muted)]">
            点击卡片或按空格键查看语境定意与权威双解
          </div>
        )}
      </div>

      {/* 3. 底部克制操作栏 */}
      <div className="grid grid-cols-3 gap-[12px]">
        <button
          type="button"
          data-testid="cf-flashcard-flip"
          onClick={handleToggleFlip}
          className="h-[40px] cursor-pointer rounded-[8px] border border-[var(--cf-border-strong)] bg-[var(--cf-card)] text-[13.5px] font-medium text-[var(--cf-ink)] transition-colors hover:bg-[var(--cf-well)]"
        >
          {flipped ? '收起释义' : '翻转查看释义'}
        </button>

        <button
          type="button"
          data-testid="cf-flashcard-learning"
          disabled={busyRating}
          onClick={() => void handleRateAndAdvance('learning')}
          className="h-[40px] cursor-pointer rounded-[8px] border border-[var(--cf-amber-border)] bg-transparent text-[13.5px] font-medium text-[var(--cf-amber-ink)] transition-colors hover:bg-[var(--cf-amber-bg)] disabled:opacity-50"
        >
          还需巩固
        </button>

        <button
          type="button"
          data-testid="cf-flashcard-master"
          disabled={busyRating}
          onClick={() => void handleRateAndAdvance('mastered')}
          className="h-[40px] cursor-pointer rounded-[8px] border-0 bg-[var(--cf-ink)] text-[13.5px] font-medium text-[var(--cf-bg)] transition-opacity hover:opacity-90 disabled:opacity-50"
        >
          已掌握 · 下一张
        </button>
      </div>
    </div>
  );
};
