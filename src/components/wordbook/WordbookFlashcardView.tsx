import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Eye,
  RotateCcw,
  Star,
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
      <div className="flex flex-col items-center justify-center gap-[14px] rounded-[18px] border border-white/[0.07] bg-[#14171F] px-[28px] py-[56px] text-center">
        <div className="inline-flex h-[52px] w-[52px] items-center justify-center rounded-full bg-[#10B981]/15 text-[#34D399]">
          <CheckCircle2 className="h-[26px] w-[26px]" />
        </div>
        <h3 className="m-0 text-[18px] font-bold text-white">
          当前闪卡队列已全部复习完毕
        </h3>
        <p className="m-0 max-w-[460px] text-[13px] leading-[20px] text-[#8E95A5]">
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
            className="inline-flex h-[36px] cursor-pointer items-center gap-[6px] rounded-[9px] border border-white/[0.1] bg-[#1A1F2B] px-[15px] text-[13px] font-medium text-[#E2E8F0] hover:bg-[#232A3A]"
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
      <div className="flex flex-col gap-[8px] rounded-[14px] border border-white/[0.07] bg-[#14171F] px-[18px] py-[13px]">
        <div className="flex flex-wrap items-center justify-between gap-[10px]">
          <div className="flex items-center gap-[10px]">
            <span
              data-testid="cf-flashcard-counter"
              className="rounded-[7px] bg-[#0EA5E9]/16 px-[10px] py-[3px] font-mono text-[13px] font-bold text-[#7DD3FC]"
            >
              {`${safeIndex + 1} / ${entries.length}`}
            </span>
            <span className="text-[12.5px] text-[#94A3B8]">
              沉浸原句闪卡记忆 · 空格键翻面 · 左右方向键切卡
            </span>
          </div>

          <div className="flex items-center gap-[6px]">
            <button
              type="button"
              disabled={entries.length <= 1}
              onClick={handlePrev}
              aria-label="上一张闪卡"
              className="inline-flex h-[30px] w-[30px] cursor-pointer items-center justify-center rounded-[7px] border border-white/[0.08] bg-[#0E1117] text-[#CBD5E1] hover:border-white/[0.18] disabled:cursor-not-allowed disabled:opacity-40"
            >
              <ArrowLeft className="h-[14px] w-[14px]" />
            </button>
            <button
              type="button"
              disabled={entries.length <= 1}
              onClick={handleNext}
              aria-label="下一张闪卡"
              className="inline-flex h-[30px] w-[30px] cursor-pointer items-center justify-center rounded-[7px] border border-white/[0.08] bg-[#0E1117] text-[#CBD5E1] hover:border-white/[0.18] disabled:cursor-not-allowed disabled:opacity-40"
            >
              <ArrowRight className="h-[14px] w-[14px]" />
            </button>
          </div>
        </div>

        <div className="h-[6px] w-full overflow-hidden rounded-full bg-white/[0.07]">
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
        className="flex min-h-[320px] cursor-pointer flex-col justify-between gap-[18px] rounded-[20px] border border-[#0EA5E9]/28 bg-gradient-to-b from-[#151A25] to-[#11151E] p-[28px] shadow-[0_14px_40px_rgba(0,0,0,0.42)] transition-all hover:border-[#38BDF8]/45 focus:outline-none"
      >
        {/* 正面：单词 + IPA + 发音按钮 + 真实网页邂逅原句 */}
        <div className="flex flex-col items-center gap-[14px] text-center">
          <div className="flex items-center gap-[8px]">
            <span
              className={`rounded-[6px] px-[8px] py-[2px] text-[11px] font-semibold ${
                currentEntry.status === 'mastered'
                  ? 'bg-[#10B981]/16 text-[#6EE7B7]'
                  : 'bg-[#0EA5E9]/16 text-[#7DD3FC]'
              }`}
            >
              {currentEntry.status === 'mastered' ? '已掌握 ✓' : '学习中'}
            </span>
            <span className="rounded-[6px] bg-white/[0.06] px-[8px] py-[2px] text-[11px] text-[#94A3B8]">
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
              className={`inline-flex h-[24px] cursor-pointer items-center gap-[4px] rounded-[6px] px-[8px] text-[11px] font-semibold ${
                currentEntry.starred
                  ? 'bg-[#F59E0B]/20 text-[#FCD34D]'
                  : 'bg-white/[0.05] text-[#94A3B8] hover:text-white'
              }`}
            >
              <Star
                className={`h-[12px] w-[12px] ${
                  currentEntry.starred ? 'fill-[#FBBF24] text-[#FBBF24]' : ''
                }`}
              />
              <span>{currentEntry.starred ? '重点 ★' : '标星'}</span>
            </button>
          </div>

          <h2 className="m-0 text-[34px] leading-[42px] font-extrabold tracking-[-0.5px] text-white">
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
                  ? 'border-[#38BDF8]/60 bg-[#0EA5E9]/22 text-[#BAE6FD]'
                  : 'border-white/[0.1] bg-[#0D1118] text-[#E2E8F0] hover:border-[#38BDF8]/45'
              }`}
            >
              <span>{defaultAccent === 'uk' ? '🇬🇧 英音' : '🇺🇸 美音'}</span>
              {primaryIpa && (
                <span className="font-mono text-[#94A3B8]">{`/${primaryIpa}/`}</span>
              )}
              <span aria-hidden="true">🔊</span>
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
                className="inline-flex h-[32px] cursor-pointer items-center gap-[5px] rounded-[9px] border border-white/[0.08] bg-[#0D1118] px-[11px] text-[12px] text-[#94A3B8] hover:border-white/[0.2] hover:text-white"
              >
                <span>{defaultAccent === 'uk' ? '🇺🇸 美' : '🇬🇧 英'}</span>
                <span className="font-mono">
                  {`/${defaultAccent === 'uk' ? usIpa : ukIpa}/`}
                </span>
                <span aria-hidden="true">🔊</span>
              </button>
            )}
          </div>

          {/* 真实网页原句语境提示 */}
          {primaryContext && (
            <div className="mt-[4px] w-full max-w-[660px] rounded-[13px] border border-[#14B8A6]/25 bg-[#0C1519] px-[16px] py-[12px] text-left">
              <div className="mb-[4px] flex items-center justify-between text-[11px] text-[#5EEAD4]">
                <span>📍 真实阅读原句语境回想</span>
                {primaryContext.hostname && (
                  <span className="font-mono text-[#64748B]">
                    {primaryContext.hostname}
                  </span>
                )}
              </div>
              <p className="m-0 text-[14px] leading-[22px] text-[#E2E8F0]">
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
            className="flex flex-col gap-[12px] border-t border-white/[0.08] pt-[18px] text-left"
          >
            {currentEntry.contextualMeaning && (
              <div className="rounded-[11px] border border-[#0EA5E9]/35 bg-gradient-to-r from-[#0C2231] to-[#0E2429] px-[14px] py-[10px]">
                <div className="mb-[2px] text-[11.5px] font-bold text-[#38BDF8]">
                  ✦ AI 语境定意
                </div>
                <div className="text-[14px] leading-[21px] font-semibold text-[#E0F2FE]">
                  {currentEntry.contextualMeaning}
                </div>
              </div>
            )}

            {currentEntry.meanings.length > 0 && (
              <div className="flex flex-col gap-[6px] rounded-[11px] bg-[#0D1017] p-[13px]">
                <div className="text-[11.5px] font-semibold text-[#7A8293]">
                  权威双解释义
                </div>
                {currentEntry.meanings.map((m, idx) => (
                  <div
                    key={`${m.pos}-${idx}`}
                    className="flex items-baseline gap-[8px] text-[13.5px] leading-[20px]"
                  >
                    {m.pos && (
                      <span className="inline-block min-w-[36px] shrink-0 rounded-[5px] bg-[#0EA5E9]/14 px-[6px] py-[1px] text-center font-mono text-[11.5px] font-semibold text-[#7DD3FC]">
                        {m.pos}
                      </span>
                    )}
                    <div>
                      <span className="font-medium text-white">{m.defZh}</span>
                      {m.defEn && (
                        <span className="ml-[8px] text-[12px] text-[#8E95A5]">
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
              <div className="flex flex-col gap-[6px] rounded-[11px] bg-[#0D1017] p-[13px]">
                <div className="text-[11.5px] font-semibold text-[#7A8293]">
                  双语例句与原句译文
                </div>
                {primaryContext?.sentenceTranslation && (
                  <div className="text-[12.5px] leading-[19px] text-[#99F6E4]">
                    {`原句译文：${primaryContext.sentenceTranslation}`}
                  </div>
                )}
                {currentEntry.examples.slice(0, 2).map((ex, idx) => (
                  <div
                    key={`fc-ex-${idx}`}
                    className="border-l-[2px] border-[#38BDF8]/40 pl-[10px]"
                  >
                    <div className="text-[12.5px] leading-[19px] text-[#E2E8F0]">
                      {ex.sourceText}
                    </div>
                    {ex.targetText && (
                      <div className="text-[12px] leading-[18px] text-[#8E95A5]">
                        {ex.targetText}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}

            {currentEntry.note && (
              <div className="rounded-[10px] border border-[#F59E0B]/25 bg-[#1A160E] px-[12px] py-[9px] text-[12.5px] text-[#FDE68A]">
                <span className="mr-[6px] font-semibold">个人笔记:</span>
                <span>{currentEntry.note}</span>
              </div>
            )}
          </div>
        ) : (
          <div className="flex items-center justify-center border-t border-dashed border-white/[0.08] pt-[16px] text-[12.5px] text-[#7A8293]">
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
          className="inline-flex h-[42px] cursor-pointer items-center justify-center gap-[7px] rounded-[11px] border border-white/[0.12] bg-[#171C28] px-[14px] text-[13.5px] font-semibold text-[#E2E8F0] transition-colors hover:border-[#38BDF8]/45 hover:bg-[#1E2535]"
        >
          <Eye className="h-[15px] w-[15px] text-[#38BDF8]" />
          <span>{flipped ? '收起背面释义' : '翻转查看释义 (Space)'}</span>
        </button>

        <button
          type="button"
          data-testid="cf-flashcard-learning"
          disabled={busyRating}
          onClick={() => void handleRateAndAdvance('learning')}
          className="inline-flex h-[42px] cursor-pointer items-center justify-center gap-[7px] rounded-[11px] border border-[#F59E0B]/35 bg-[#261D11] px-[14px] text-[13.5px] font-semibold text-[#FCD34D] transition-colors hover:bg-[#332615] disabled:opacity-50"
        >
          <RotateCcw className="h-[15px] w-[15px]" />
          <span>还需巩固 (下一张)</span>
        </button>

        <button
          type="button"
          data-testid="cf-flashcard-master"
          disabled={busyRating}
          onClick={() => void handleRateAndAdvance('mastered')}
          className="inline-flex h-[42px] cursor-pointer items-center justify-center gap-[7px] rounded-[11px] border border-[#10B981]/45 bg-[#0F2A22] px-[14px] text-[13.5px] font-semibold text-[#6EE7B7] transition-colors hover:bg-[#14372D] disabled:opacity-50"
        >
          <CheckCircle2 className="h-[15px] w-[15px]" />
          <span>已掌握 ✓ (下一张)</span>
        </button>
      </div>
    </div>
  );
};
