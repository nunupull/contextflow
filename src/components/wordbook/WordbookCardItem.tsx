import React, { useEffect, useState } from 'react';
import { Check, ExternalLink, Volume2 } from 'lucide-react';
import type { WordbookEntry, WordbookMasteryStatus } from '@/shared/types';
import {
  formatWordbookDate,
  playWordPronunciation,
  renderHighlightedSentence,
  sanitizeExternalUrl,
} from './wordbookUtils';

export interface WordbookMetaPatch {
  starred?: boolean;
  status?: WordbookMasteryStatus;
  note?: string;
  markReviewed?: boolean;
}

export interface WordbookCardItemProps {
  entry: WordbookEntry;
  onUpdateMeta: (id: string, patch: WordbookMetaPatch) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
}

function cleanIpa(phonetic?: string): string {
  if (!phonetic) return '';
  return phonetic.trim().replace(/^[/[\]]+|[/[\]]+$/g, '').trim();
}

export const WordbookCardItem: React.FC<WordbookCardItemProps> = ({
  entry,
  onUpdateMeta,
  onDelete,
}) => {
  const [noteDraft, setNoteDraft] = useState<string>(entry.note ?? '');
  const [savingNote, setSavingNote] = useState(false);
  const [noteSavedTick, setNoteSavedTick] = useState(false);
  const [playingAccent, setPlayingAccent] = useState<'uk' | 'us' | null>(null);

  useEffect(() => {
    setNoteDraft(entry.note ?? '');
  }, [entry.note, entry.id]);

  const handlePlayAudio = async (accent: 'uk' | 'us') => {
    setPlayingAccent(accent);
    try {
      await playWordPronunciation(entry, accent);
    } finally {
      window.setTimeout(() => {
        setPlayingAccent((prev) => (prev === accent ? null : prev));
      }, 650);
    }
  };

  const handleCommitNote = async () => {
    const trimmed = noteDraft.trim();
    const current = (entry.note ?? '').trim();
    if (trimmed === current) return;
    setSavingNote(true);
    try {
      await onUpdateMeta(entry.id, { note: trimmed });
      setNoteSavedTick(true);
      window.setTimeout(() => setNoteSavedTick(false), 1600);
    } finally {
      setSavingNote(false);
    }
  };

  const ukIpa = cleanIpa(entry.ukPhonetic);
  const usIpa = cleanIpa(entry.usPhonetic);
  const collinsCount =
    entry.collinsStar && entry.collinsStar > 0
      ? Math.min(5, Math.round(entry.collinsStar))
      : 0;
  const isMastered = entry.status === 'mastered';
  const noteDirty = noteDraft.trim() !== (entry.note ?? '').trim();
  const examLine =
    entry.examTags && entry.examTags.length > 0
      ? entry.examTags.join(' · ')
      : '';

  return (
    <article
      id={`cf-lex-entry-${entry.id}`}
      data-testid="cf-wordbook-card"
      data-word={entry.word}
      className="py-[32px] first:pt-[4px] last:pb-[8px]"
    >
      {/* 1. 词头与静默操作行 */}
      <div className="flex flex-wrap items-start justify-between gap-[16px]">
        <div className="flex flex-wrap items-baseline gap-[12px]">
          <h3 className="cf-serif m-0 text-[40px] leading-[1.06] font-medium tracking-[-0.025em] text-[var(--cf-ink)]">
            {entry.word}
          </h3>
          {entry.rawQueriedWord &&
            entry.rawQueriedWord.toLowerCase() !== entry.word.toLowerCase() && (
              <span className="text-[12px] text-[var(--cf-muted)]">
                原词 <span className="cf-mono">{entry.rawQueriedWord}</span>
              </span>
            )}
        </div>

        <div className="flex shrink-0 items-center gap-[8px] pt-[6px]">
          <button
            type="button"
            data-testid="cf-wordbook-star-btn"
            aria-pressed={entry.starred}
            title={entry.starred ? '取消重点标星' : '设为重点标星'}
            onClick={() =>
              void onUpdateMeta(entry.id, { starred: !entry.starred })
            }
            className={`h-[30px] cursor-pointer rounded-[6px] border px-[11px] text-[12.5px] font-medium transition-colors ${
              entry.starred
                ? 'border-[var(--cf-amber-border)] bg-transparent text-[var(--cf-amber-ink)]'
                : 'border-[var(--cf-border)] bg-transparent text-[var(--cf-ink-2)] hover:border-[var(--cf-border-strong)] hover:bg-[var(--cf-well)]'
            }`}
          >
            {entry.starred ? '已标星' : '标星'}
          </button>

          <button
            type="button"
            data-testid="cf-wordbook-mastered-btn"
            aria-pressed={isMastered}
            title={isMastered ? '移回学习中队列' : '标记为已掌握'}
            onClick={() =>
              void onUpdateMeta(entry.id, {
                status: isMastered ? 'learning' : 'mastered',
                markReviewed: true,
              })
            }
            className={`h-[30px] cursor-pointer rounded-[6px] border px-[11px] text-[12.5px] font-medium transition-colors ${
              isMastered
                ? 'border-[var(--cf-ok-border)] bg-transparent text-[var(--cf-ok-ink)]'
                : 'border-[var(--cf-border)] bg-transparent text-[var(--cf-ink-2)] hover:border-[var(--cf-border-strong)] hover:bg-[var(--cf-well)]'
            }`}
          >
            {isMastered ? '已掌握' : '标记掌握'}
          </button>

          <button
            type="button"
            data-testid="cf-wordbook-delete-btn"
            aria-label={`从单词本删除 ${entry.word}`}
            title="从单词本移除"
            onClick={() => void onDelete(entry.id)}
            className="h-[30px] cursor-pointer rounded-[6px] border border-[var(--cf-border)] bg-transparent px-[11px] text-[12.5px] font-medium text-[var(--cf-muted)] transition-colors hover:border-[var(--cf-err-border)] hover:text-[var(--cf-err-ink)]"
          >
            移除
          </button>
        </div>
      </div>

      {/* 2. 单行音标与静态元数据基线（零彩色胶囊堆叠） */}
      <div className="mt-[10px] flex flex-wrap items-center gap-[10px] text-[13px] text-[var(--cf-muted)]">
        <button
          type="button"
          data-testid="cf-wordbook-audio-uk"
          onClick={() => void handlePlayAudio('uk')}
          title="点击朗读英式发音"
          className={`cf-mono inline-flex cursor-pointer items-center gap-[5px] border-0 bg-transparent p-0 text-[13px] transition-colors ${
            playingAccent === 'uk'
              ? 'text-[var(--cf-accent-ink)]'
              : 'text-[var(--cf-ink-2)] hover:text-[var(--cf-accent-ink)]'
          }`}
        >
          <span>{ukIpa ? `UK /${ukIpa}/` : 'UK 英'}</span>
          <Volume2 className="h-[13px] w-[13px] shrink-0 opacity-75" />
        </button>

        <span className="opacity-35">·</span>

        <button
          type="button"
          data-testid="cf-wordbook-audio-us"
          onClick={() => void handlePlayAudio('us')}
          title="点击朗读美式发音"
          className={`cf-mono inline-flex cursor-pointer items-center gap-[5px] border-0 bg-transparent p-0 text-[13px] transition-colors ${
            playingAccent === 'us'
              ? 'text-[var(--cf-accent-ink)]'
              : 'text-[var(--cf-ink-2)] hover:text-[var(--cf-accent-ink)]'
          }`}
        >
          <span>{usIpa ? `US /${usIpa}/` : 'US 美'}</span>
          <Volume2 className="h-[13px] w-[13px] shrink-0 opacity-75" />
        </button>

        <span className="opacity-35">·</span>

        <span className="text-[12.5px]">{`查过 ${entry.lookupCount} 次`}</span>

        {collinsCount > 0 && (
          <>
            <span className="opacity-35">·</span>
            <span className="text-[12.5px]">{`柯林斯 ${collinsCount} 星`}</span>
          </>
        )}

        {examLine && (
          <>
            <span className="opacity-35">·</span>
            <span className="text-[12.5px]">{examLine}</span>
          </>
        )}
      </div>

      {/* 3. 本文语境定意（纯 2px 左侧峡湾深青竖轨，零封闭彩框） */}
      {entry.contextualMeaning && (
        <section className="mt-[24px] border-l-[2px] border-[var(--cf-accent)] py-[2px] pl-[18px]">
          <div className="mb-[6px] text-[12px] font-semibold tracking-[0.04em] text-[var(--cf-accent-ink)]">
            本文语境定意
          </div>
          <p className="cf-serif m-0 text-[18.5px] leading-[1.66] text-[var(--cf-ink)]">
            {entry.contextualMeaning}
          </p>
        </section>
      )}

      {/* 4. 权威释义与词源（无外层灰框，采用编号悬挂排版） */}
      {(entry.meanings.length > 0 ||
        (entry.wordForms && entry.wordForms.length > 0) ||
        entry.etymology) && (
        <section className="mt-[24px] border-t border-[var(--cf-border)] pt-[20px]">
          <div className="mb-[12px] text-[12px] font-semibold tracking-[0.04em] text-[var(--cf-muted)]">
            权威释义与词源
          </div>

          {entry.meanings.length > 0 && (
            <div className="flex flex-col gap-[10px]">
              {entry.meanings.map((meaning, idx) => (
                <div
                  key={`${meaning.pos}-${idx}`}
                  className="grid grid-cols-[32px_minmax(0,1fr)] items-baseline gap-[8px]"
                >
                  <span className="cf-mono text-[12px] text-[var(--cf-muted)]">
                    {meaning.pos || String(idx + 1).padStart(2, '0')}
                  </span>
                  <div className="leading-[1.65]">
                    <span className="text-[15px] font-semibold text-[var(--cf-ink)]">
                      {meaning.defZh}
                    </span>
                    {meaning.defEn && (
                      <span className="cf-serif ml-[8px] text-[15px] italic text-[var(--cf-ink-2)]">
                        {meaning.defEn}
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}

          {(entry.etymology ||
            (entry.wordForms && entry.wordForms.length > 0)) && (
            <p className="m-0 mt-[14px] text-[13px] leading-[1.65] text-[var(--cf-muted)]">
              {entry.etymology && (
                <>
                  <strong className="mr-[6px] font-semibold text-[var(--cf-ink-2)]">
                    词源
                  </strong>
                  <span>{entry.etymology}</span>
                </>
              )}
              {entry.etymology &&
                entry.wordForms &&
                entry.wordForms.length > 0 && (
                  <span className="mx-[8px] opacity-40">·</span>
                )}
              {entry.wordForms && entry.wordForms.length > 0 && (
                <span>
                  {entry.wordForms
                    .map((wf) => `${wf.label} ${wf.value}`)
                    .join(' · ')}
                </span>
              )}
            </p>
          )}
        </section>
      )}

      {/* 5. 真实阅读原句溯源（零紫框、零白卡嵌套，改为编辑部边注引文） */}
      {entry.contexts && entry.contexts.length > 0 && (
        <section className="mt-[24px] border-t border-[var(--cf-border)] pt-[20px]">
          <div className="mb-[14px] text-[12px] font-semibold tracking-[0.04em] text-[var(--cf-muted)]">
            {`真实阅读原句溯源 (${entry.contexts.length})`}
          </div>

          <div className="flex flex-col gap-[20px]">
            {entry.contexts.map((ctx, idx) => {
              const safeUrl = sanitizeExternalUrl(ctx.pageUrl);
              const sourceLabel =
                ctx.pageTitle?.trim() || ctx.hostname?.trim() || '来源网页';
              return (
                <div
                  key={`${ctx.capturedAt}-${idx}`}
                  className="border-l-[1.5px] border-[var(--cf-border-strong)] pl-[18px]"
                >
                  <p className="cf-serif m-0 text-[16.5px] leading-[1.66] text-[var(--cf-ink)]">
                    {renderHighlightedSentence(ctx.sentence, [
                      entry.word,
                      entry.rawQueriedWord,
                    ])}
                  </p>

                  {ctx.sentenceTranslation && (
                    <p className="m-0 mt-[5px] text-[14px] leading-[1.66] text-[var(--cf-ink-2)]">
                      {ctx.sentenceTranslation}
                    </p>
                  )}

                  <div className="mt-[8px] flex flex-wrap items-center gap-[8px] text-[12px] text-[var(--cf-muted)]">
                    {ctx.hostname && <span className="cf-mono">{ctx.hostname}</span>}
                    {ctx.hostname && <span className="opacity-35">·</span>}
                    {safeUrl ? (
                      <a
                        href={safeUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-[4px] text-[var(--cf-muted)] no-underline transition-colors hover:text-[var(--cf-accent-ink)]"
                      >
                        <span>{sourceLabel}</span>
                        <ExternalLink className="h-[11.5px] w-[11.5px] shrink-0" />
                      </a>
                    ) : (
                      <span>{sourceLabel}</span>
                    )}
                    {ctx.capturedAt > 0 && (
                      <>
                        <span className="opacity-35">·</span>
                        <span className="cf-mono">{formatWordbookDate(ctx.capturedAt)}</span>
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* 6. 权威双语例句（克制编辑部引文流） */}
      {entry.examples && entry.examples.length > 0 && (
        <section className="mt-[22px] border-t border-[var(--cf-border)] pt-[18px]">
          <div className="mb-[12px] text-[12px] font-semibold tracking-[0.04em] text-[var(--cf-muted)]">
            权威双语例句
          </div>
          <div className="flex flex-col gap-[12px]">
            {entry.examples.slice(0, 3).map((ex, idx) => (
              <div
                key={`ex-${idx}`}
                className="border-l-[1.5px] border-[var(--cf-border)] pl-[16px]"
              >
                <div className="cf-serif text-[15px] leading-[1.62] text-[var(--cf-ink)]">
                  {renderHighlightedSentence(ex.sourceText, [
                    entry.word,
                    entry.rawQueriedWord,
                  ])}
                </div>
                {ex.targetText && (
                  <div className="mt-[2px] text-[13px] leading-[1.6] text-[var(--cf-muted)]">
                    {ex.targetText}
                  </div>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      {/* 7. 底部极简内联个人笔记 */}
      <div className="mt-[22px] flex items-center gap-[14px] border-t border-[var(--cf-border)] pt-[14px]">
        <span className="shrink-0 text-[12px] font-semibold text-[var(--cf-muted)]">
          个人笔记
        </span>
        <input
          type="text"
          data-testid="cf-wordbook-note-input"
          aria-label={`${entry.word} 个人学习笔记`}
          value={noteDraft}
          onChange={(e) => setNoteDraft(e.target.value)}
          onBlur={() => {
            if (noteDirty) void handleCommitNote();
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.currentTarget.blur();
              void handleCommitNote();
            }
          }}
          placeholder="记录词义辨析或阅读心得，回车自动保存…"
          className="h-[28px] min-w-0 flex-1 border-0 bg-transparent text-[13.5px] text-[var(--cf-ink-2)] placeholder-[var(--cf-faint)] focus:outline-none"
        />

        {noteDirty && (
          <button
            type="button"
            data-testid="cf-wordbook-note-save"
            disabled={savingNote}
            onClick={() => void handleCommitNote()}
            className="inline-flex h-[26px] shrink-0 cursor-pointer items-center gap-[4px] rounded-[6px] border border-[var(--cf-border-strong)] bg-transparent px-[9px] text-[12px] font-medium text-[var(--cf-ink)] hover:bg-[var(--cf-well)] disabled:opacity-50"
          >
            <Check className="h-[12px] w-[12px]" />
            <span>保存</span>
          </button>
        )}

        {!noteDirty && noteSavedTick && (
          <span className="inline-flex shrink-0 items-center gap-[3px] text-[12px] text-[var(--cf-ok-ink)]">
            <Check className="h-[12px] w-[12px]" />
            <span>已保存</span>
          </span>
        )}
      </div>
    </article>
  );
};
