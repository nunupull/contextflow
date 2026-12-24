import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Eye,
  RotateCcw,
  Star,
  Volume2,
} from 'lucide-react';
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

  // 当列表因筛选（如“学习中”点击“已掌握”）发生变化时，精准对齐到目标下一张卡片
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

  // 支持空格翻面、左右方向键切卡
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

  const handlePlayAudio = async (
    e: React.MouseEvent,
    accent: 'uk' | 'us',
  ) => {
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
      <div className="flex flex-col items-center justify-center gap-[14px] rounded-[16px] border border-[var(--cf-border)] bg-[var(--cf-card)] px-[28px] py-[56px] text-center">
        <div className="inline-flex h-[52px] w-[52px] items-center justify-center rounded-full bg-[var(--cf-ok-bg)] text-[var(--cf-ok-ink)]">
          <CheckCircle2 className="h-[26px] w-[26px]" />
        </div>
        <h3 className="m-0 text-[18px] font-bold text-[var(--cf-ink)]">
          当前闪卡队列已全部复习完毕
        </h3>
        <p className="m-0 max-w-[460px] text-[13px] leading-[20px] text-[var(--cf-muted)]">
          您可以切换回列表精读模式浏览完整词条，或重置筛选条件复习全部已收录生词。
        </p>
        <div className="mt-[4px] flex items-center gap-[10px]">
          {onResetFilters && (
            <button
              type="button"
              onClick={onResetFilters}
              className="cf-brand-gradient inline-flex h-[36px] cursor-pointer items-center gap-[6px] rounded-[9px] px-[16px] text-[13px] font-semibold text-white"
            >
              <RotateCcw className="h-[14px] w-[14px]" />
              <span>复习全部单词</span>
            </button>
          )}
          <button
            type="button"
            onClick={onExitFlashcard}
            className="inline-flex h-[36px] cursor-pointer items-center gap-[6px] rounded-[9px] border border-[var(--cf-border-strong)] bg-[var(--cf-well)] px-[15px] text-[13px] font-medium text-[var(--cf-ink-2)] hover:bg-[var(--cf-well-hover)]"
          >
            <span>返回列表精读</span>
          </button>
        </div>
      </div>
    );
  }

  const ukIpa = cleanIpa(currentEntry.ukPhonetic);
  const usIpa = cleanIpa(currentEntry.usPhonetic);
  const primaryIpa =
    defaultAccent === 'uk' ? ukIpa || usIpa : usIpa || ukIpa;
  const primaryContext = currentEntry.contexts[0];
  const progressPct = Math.min(
    100,
    Math.round(((safeIndex + 1) / entries.length) * 100),
  );

  return (
    <div
      data-testid="cf-flashcard-stage"
      className="mx-auto flex w-full max-w-[780px] flex-col gap-[16px]"
    >
      {/* 1. 顶部进度条与卡片计数栏 */}
      <div className="flex flex-col gap-[8px] rounded-[13px] border border-[var(--cf-border)] bg-[var(--cf-card)] px-[18px] py-[13px]">
        <div className="flex flex-wrap items-center justify-between gap-[10px]">
          <div className="flex items-center gap-[10px]">
            <span
              data-testid="cf-flashcard-counter"
              className="rounded-[7px] bg-[var(--cf-accent-bg)] px-[10px] py-[3px] font-mono text-[13px] font-bold text-[var(--cf-accent-ink)]"
            >
              {`${safeIndex + 1} / ${entries.length}`}
            </span>
            <span className="text-[12.5px] text-[var(--cf-muted)]">
              沉浸原句闪卡记忆 · 空格键翻面 · 左右方向键切卡
            </span>
          </div>

          <div className="flex items-center gap-[6px]">
            <button
              type="button"
              disabled={entries.length <= 1}
              onClick={handlePrev}
              aria-label="上一张闪卡"
              className="inline-flex h-[30px] w-[30px] cursor-pointer items-center justify-center rounded-[7px] border border-[var(--cf-border)] bg-[var(--cf-well)] text-[var(--cf-ink-2)] hover:border-[var(--cf-border-strong)] disabled:cursor-not-allowed disabled:opacity-40"
            >
              <ArrowLeft className="h-[14px] w-[14px]" />
            </button>
            <button
              type="button"
              disabled={entries.length <= 1}
              onClick={handleNext}
              aria-label="下一张闪卡"
              className="inline-flex h-[30px] w-[30px] cursor-pointer items-center justify-center rounded-[7px] border border-[var(--cf-border)] bg-[var(--cf-well)] text-[var(--cf-ink-2)] hover:border-[var(--cf-border-strong)] disabled:cursor-not-allowed disabled:opacity-40"
            >
              <ArrowRight className="h-[14px] w-[14px]" />
            </button>
          </div>
        </div>

        <div className="h-[6px] w-full overflow-hidden rounded-full bg-[var(--cf-well)]">
          <div
            style={{ width: `${progressPct}%` }}
            className="cf-brand-gradient h-full rounded-full transition-all duration-300"
          />
        </div>
      </div>

      {/* 2. 闪卡主体（点击卡片任意区域即可翻转显示背面释义） */}
      <div
        role="button"
        tabIndex={0}
        data-testid="cf-flashcard-card"
        data-word={currentEntry.word}
        onClick={handleToggleFlip}
        onKeyDown={(e) => {
          if (e.key === 'Enter') handleToggleFlip();
        }}
        className="flex min-h-[320px] cursor-pointer flex-col justify-between gap-[18px] rounded-[16px] border border-[var(--cf-accent-border)] bg-[var(--cf-card)] p-[28px] shadow-[0_8px_28px_rgba(24,24,27,0.08)] transition-all hover:border-[#0284C7] focus:outline-none"
      >
        {/* 正面：单词 + IPA + 发音按钮 + 真实网页邂逅原句 */}
        <div className="flex flex-col items-center gap-[14px] text-center">
          <div className="flex items-center gap-[8px]">
            <span
              className={`rounded-[6px] px-[8px] py-[2px] text-[12px] font-semibold ${
                currentEntry.status === 'mastered'
                  ? 'bg-[var(--cf-ok-bg)] text-[var(--cf-ok-ink)]'
                  : 'bg-[var(--cf-accent-bg)] text-[var(--cf-accent-ink)]'
              }`}
            >
              {currentEntry.status === 'mastered' ? '已掌握 ✓' : '学习中'}
            </span>
            <span className="rounded-[6px] bg-[var(--cf-well)] px-[8px] py-[2px] text-[12px] text-[var(--cf-muted)]">
              {`查词 ${currentEntry.lookupCount} 次`}
            </span>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                void onUpdateMeta(currentEntry.id, {
                  starred: !currentEntry.starred,
                });
              }}
              title={currentEntry.starred ? '取消标星' : '标星重点生词'}
              className={`inline-flex h-[24px] cursor-pointer items-center gap-[4px] rounded-[6px] px-[8px] text-[12px] font-semibold ${
                currentEntry.starred
                  ? 'bg-[var(--cf-amber-bg)] text-[var(--cf-amber-ink)]'
                  : 'bg-[var(--cf-well)] text-[var(--cf-muted)] hover:text-[var(--cf-ink)]'
              }`}
            >
              <Star
                className={`h-[12px] w-[12px] ${
                  currentEntry.starred ? 'fill-current' : ''
                }`}
              />
              <span>{currentEntry.starred ? '重点 ★' : '标星'}</span>
            </button>
          </div>

          <h2 className="m-0 text-[34px] leading-[42px] font-extrabold tracking-[-0.5px] text-[var(--cf-ink)]">
            {currentEntry.word}
          </h2>

          {/* 音标与发音按钮组 */}
          <div className="flex flex-wrap items-center justify-center gap-[10px]">
            <button
              type="button"
              data-testid="cf-flashcard-audio-btn"
              onClick={(e) => void handlePlayAudio(e, defaultAccent)}
              className={`inline-flex h-[32px] cursor-pointer items-center gap-[6px] rounded-[9px] border px-[13px] text-[13px] font-medium transition-colors ${
                playingAccent === defaultAccent
                  ? 'border-[var(--cf-accent-border)] bg-[var(--cf-accent-bg)] text-[var(--cf-accent-ink)]'
                  : 'border-[var(--cf-border)] bg-[var(--cf-well)] text-[var(--cf-ink-2)] hover:border-[var(--cf-border-strong)]'
              }`}
            >
              <span>{defaultAccent === 'uk' ? 'UK 英音' : 'US 美音'}</span>
              {primaryIpa && (
                <span className="font-mono text-[var(--cf-muted)]">{`/${primaryIpa}/`}</span>
              )}
              <Volume2 className="h-[13.5px] w-[13.5px] shrink-0" />
            </button>

            {ukIpa && usIpa && (
              <button
                type="button"
                onClick={(e) =>
                  void handlePlayAudio(
                    e,
                    defaultAccent === 'uk' ? 'us' : 'uk',
                  )
                }
                className="inline-flex h-[32px] cursor-pointer items-center gap-[5px] rounded-[9px] border border-[var(--cf-border)] bg-[var(--cf-well)] px-[11px] text-[12px] text-[var(--cf-muted)] hover:border-[var(--cf-border-strong)] hover:text-[var(--cf-ink)]"
              >
                <span>{defaultAccent === 'uk' ? 'US 美' : 'UK 英'}</span>
                <span className="font-mono">
                  {`/${defaultAccent === 'uk' ? usIpa : ukIpa}/`}
                </span>
                <Volume2 className="h-[13px] w-[13px] shrink-0" />
              </button>
            )}
          </div>

          {/* 真实网页原句语境提示 */}
          {primaryContext && (
            <div className="mt-[4px] w-full max-w-[660px] rounded-[11px] border border-[var(--cf-teal-border)] bg-[var(--cf-teal-bg)] px-[16px] py-[12px] text-left">
              <div className="mb-[4px] flex items-center justify-between text-[12px] font-semibold text-[var(--cf-teal-ink)]">
                <span>真实阅读原句语境回想</span>
                {primaryContext.hostname && (
                  <span className="font-mono text-[var(--cf-muted)]">
                    {primaryContext.hostname}
                  </span>
                )}
              </div>
              <p className="m-0 text-[14px] leading-[22px] text-[var(--cf-ink)]">
                {renderHighlightedSentence(primaryContext.sentence, [
                  currentEntry.word,
                  currentEntry.rawQueriedWord,
                ])}
              </p>
            </div>
          )}
        </div>

        {/* 背面揭晓区域 */}
        {flipped ? (
          <div
            data-testid="cf-flashcard-back"
            className="flex flex-col gap-[12px] border-t border-[var(--cf-border)] pt-[18px] text-left"
          >
            {currentEntry.contextualMeaning && (
              <div className="rounded-[10px] border border-[var(--cf-accent-border)] bg-[var(--cf-accent-bg)] px-[14px] py-[10px]">
                <div className="mb-[2px] text-[12px] font-bold text-[var(--cf-accent-ink)]">
                  ✦ AI 语境定意
                </div>
                <div className="text-[14px] leading-[21px] font-semibold text-[var(--cf-ink)]">
                  {currentEntry.contextualMeaning}
                </div>
              </div>
            )}

            {currentEntry.meanings.length > 0 && (
              <div className="flex flex-col gap-[6px] rounded-[11px] bg-[var(--cf-well)] p-[13px]">
                <div className="text-[12px] font-semibold text-[var(--cf-muted)]">
                  权威双解释义
                </div>
                {currentEntry.meanings.map((m, idx) => (
                  <div
                    key={`${m.pos}-${idx}`}
                    className="flex items-baseline gap-[8px] text-[13.5px] leading-[20px]"
                  >
                    {m.pos && (
                      <span className="inline-block min-w-[36px] shrink-0 rounded-[5px] bg-[var(--cf-accent-bg)] px-[6px] py-[1px] text-center font-mono text-[12px] font-semibold text-[var(--cf-accent-ink)]">
                        {m.pos}
                      </span>
                    )}
                    <div>
                      <span className="font-medium text-[var(--cf-ink)]">{m.defZh}</span>
                      {m.defEn && (
                        <span className="ml-[8px] text-[12px] text-[var(--cf-muted)]">
                          {m.defEn}
                        </span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}

            {(currentEntry.examples.length > 0 ||
              primaryContext?.sentenceTranslation) && (
              <div className="flex flex-col gap-[6px] rounded-[11px] bg-[var(--cf-well)] p-[13px]">
                <div className="text-[12px] font-semibold text-[var(--cf-muted)]">
                  双语例句与原句译文
                </div>
                {primaryContext?.sentenceTranslation && (
                  <div className="text-[12.5px] leading-[19px] font-medium text-[var(--cf-teal-ink)]">
                    {`原句译文：${primaryContext.sentenceTranslation}`}
                  </div>
                )}
                {currentEntry.examples.slice(0, 2).map((ex, idx) => (
                  <div
                    key={`fc-ex-${idx}`}
                    className="border-l-[2px] border-[#0284C7] pl-[10px]"
                  >
                    <div className="text-[12.5px] leading-[19px] text-[var(--cf-ink)]">
                      {ex.sourceText}
                    </div>
                    {ex.targetText && (
                      <div className="text-[12px] leading-[18px] text-[var(--cf-muted)]">
                        {ex.targetText}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}

            {currentEntry.note && (
              <div className="rounded-[10px] border border-[var(--cf-amber-border)] bg-[var(--cf-amber-bg)] px-[12px] py-[9px] text-[12.5px] text-[var(--cf-amber-ink)]">
                <span className="mr-[6px] font-semibold">个人笔记:</span>
                <span>{currentEntry.note}</span>
              </div>
            )}
          </div>
        ) : (
          <div className="flex items-center justify-center border-t border-dashed border-[var(--cf-border)] pt-[16px] text-[12.5px] text-[var(--cf-muted)]">
            点击卡片或下方「翻转查看释义」按钮揭晓 AI 语境定意与权威双解
          </div>
        )}
      </div>

      {/* 3. 底部翻转与掌握度评分控制栏 */}
      <div className="grid grid-cols-3 gap-[12px]">
        <button
          type="button"
          data-testid="cf-flashcard-flip"
          onClick={handleToggleFlip}
          className="inline-flex h-[42px] cursor-pointer items-center justify-center gap-[7px] rounded-[10px] border border-[var(--cf-border-strong)] bg-[var(--cf-card)] px-[14px] text-[13.5px] font-semibold text-[var(--cf-ink)] transition-colors hover:border-[#0284C7] hover:bg-[var(--cf-well)]"
        >
          <Eye className="h-[15px] w-[15px] text-[var(--cf-accent-ink)]" />
          <span>{flipped ? '收起背面释义' : '翻转查看释义 (Space)'}</span>
        </button>

        <button
          type="button"
          data-testid="cf-flashcard-learning"
          disabled={busyRating}
          onClick={() => void handleRateAndAdvance('learning')}
          className="inline-flex h-[42px] cursor-pointer items-center justify-center gap-[7px] rounded-[10px] border border-[var(--cf-amber-border)] bg-[var(--cf-amber-bg)] px-[14px] text-[13.5px] font-semibold text-[var(--cf-amber-ink)] transition-colors hover:opacity-90 disabled:opacity-50"
        >
          <RotateCcw className="h-[15px] w-[15px]" />
          <span>还需巩固 (下一张)</span>
        </button>

        <button
          type="button"
          data-testid="cf-flashcard-master"
          disabled={busyRating}
          onClick={() => void handleRateAndAdvance('mastered')}
          className="inline-flex h-[42px] cursor-pointer items-center justify-center gap-[7px] rounded-[10px] border border-[var(--cf-ok-border)] bg-[var(--cf-ok-bg)] px-[14px] text-[13.5px] font-semibold text-[var(--cf-ok-ink)] transition-colors hover:opacity-90 disabled:opacity-50"
        >
          <CheckCircle2 className="h-[15px] w-[15px]" />
          <span>已掌握 ✓ (下一张)</span>
        </button>
      </div>
    </div>
  );
};
