import React, { useEffect, useState } from 'react';
import {
  Check,
  CheckCircle2,
  ExternalLink,
  MapPin,
  NotebookPen,
  Star,
  Trash2,
  Volume2,
} from 'lucide-react';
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

  return (
    <article
      data-testid="cf-wordbook-card"
      data-word={entry.word}
      className={`flex flex-col gap-[14px] rounded-[14px] border p-[20px] transition-all ${
        isMastered
          ? 'border-[var(--cf-ok-border)] bg-[var(--cf-card)]'
          : entry.starred
            ? 'border-[var(--cf-amber-border)] bg-[var(--cf-card)]'
            : 'border-[var(--cf-border)] bg-[var(--cf-card)] hover:border-[var(--cf-border-strong)]'
      }`}
    >
      {/* 1. 词头栏：单词 + 英美音标朗读 + 柯林斯星级 + 考试标签 + 查词次数 + 右侧操作组 */}
      <div className="flex flex-wrap items-start justify-between gap-[12px]">
        <div className="flex min-w-0 flex-1 flex-col gap-[8px]">
          <div className="flex flex-wrap items-baseline gap-[10px]">
            <h3 className="m-0 text-[22px] leading-[28px] font-bold tracking-[-0.3px] text-[var(--cf-ink)]">
              {entry.word}
            </h3>

            {entry.rawQueriedWord &&
              entry.rawQueriedWord.toLowerCase() !==
                entry.word.toLowerCase() && (
                <span className="rounded-[5px] bg-[var(--cf-well)] px-[7px] py-[2px] font-mono text-[12px] text-[var(--cf-muted)]">
                  {`原词: ${entry.rawQueriedWord}`}
                </span>
              )}

            {collinsCount > 0 && (
              <span
                title={`柯林斯高频 ${collinsCount} 星词`}
                className="inline-flex items-center gap-[3px] rounded-[6px] border border-[var(--cf-amber-border)] bg-[var(--cf-amber-bg)] px-[7px] py-[2px] text-[12px] font-semibold text-[var(--cf-amber-ink)]"
              >
                <span>{'★'.repeat(collinsCount)}</span>
              </span>
            )}

            <span
              className={`inline-flex items-center rounded-[6px] px-[8px] py-[2px] text-[12px] font-semibold ${
                entry.lookupCount >= 2
                  ? 'border border-[var(--cf-amber-border)] bg-[var(--cf-amber-bg)] text-[var(--cf-amber-ink)]'
                  : 'border border-[var(--cf-border)] bg-[var(--cf-well)] text-[var(--cf-muted)]'
              }`}
            >
              {`查过 ${entry.lookupCount} 次`}
            </span>

            {entry.examTags &&
              entry.examTags.map((tag) => (
                <span
                  key={tag}
                  className="rounded-[5px] border border-[var(--cf-accent-border)] bg-[var(--cf-accent-bg)] px-[7px] py-[2px] font-mono text-[12px] font-medium text-[var(--cf-accent-ink)]"
                >
                  {tag}
                </span>
              ))}
          </div>

          {/* 英式 / 美式 音标与一键发音胶囊 */}
          <div className="flex flex-wrap items-center gap-[8px]">
            <button
              type="button"
              data-testid="cf-wordbook-audio-uk"
              onClick={() => void handlePlayAudio('uk')}
              title="点击朗读英式发音"
              className={`inline-flex h-[28px] cursor-pointer items-center gap-[5px] rounded-[8px] border px-[10px] text-[12px] transition-colors ${
                playingAccent === 'uk'
                  ? 'border-[var(--cf-accent-border)] bg-[var(--cf-accent-bg)] text-[var(--cf-accent-ink)]'
                  : 'border-[var(--cf-border)] bg-[var(--cf-well)] text-[var(--cf-ink-2)] hover:border-[var(--cf-border-strong)] hover:text-[var(--cf-ink)]'
              }`}
            >
              <span>UK 英</span>
              {ukIpa && (
                <span className="font-mono text-[var(--cf-muted)]">{`/${ukIpa}/`}</span>
              )}
              <Volume2 className="h-[13px] w-[13px] shrink-0" />
            </button>

            <button
              type="button"
              data-testid="cf-wordbook-audio-us"
              onClick={() => void handlePlayAudio('us')}
              title="点击朗读美式发音"
              className={`inline-flex h-[28px] cursor-pointer items-center gap-[5px] rounded-[8px] border px-[10px] text-[12px] transition-colors ${
                playingAccent === 'us'
                  ? 'border-[var(--cf-accent-border)] bg-[var(--cf-accent-bg)] text-[var(--cf-accent-ink)]'
                  : 'border-[var(--cf-border)] bg-[var(--cf-well)] text-[var(--cf-ink-2)] hover:border-[var(--cf-border-strong)] hover:text-[var(--cf-ink)]'
              }`}
            >
              <span>US 美</span>
              {usIpa && (
                <span className="font-mono text-[var(--cf-muted)]">{`/${usIpa}/`}</span>
              )}
              <Volume2 className="h-[13px] w-[13px] shrink-0" />
            </button>
          </div>
        </div>

        {/* 右上角个人学习状态按钮：标星、掌握切换、删除 */}
        <div className="flex shrink-0 items-center gap-[8px]">
          <button
            type="button"
            data-testid="cf-wordbook-star-btn"
            aria-pressed={entry.starred}
            title={entry.starred ? '取消重点标星' : '设为重点标星 ★'}
            onClick={() =>
              void onUpdateMeta(entry.id, { starred: !entry.starred })
            }
            className={`inline-flex h-[32px] cursor-pointer items-center gap-[5px] rounded-[8px] border px-[10px] text-[12px] font-semibold transition-colors ${
              entry.starred
                ? 'border-[var(--cf-amber-border)] bg-[var(--cf-amber-bg)] text-[var(--cf-amber-ink)]'
                : 'border-[var(--cf-border)] bg-[var(--cf-well)] text-[var(--cf-muted)] hover:border-[var(--cf-border-strong)] hover:text-[var(--cf-ink)]'
            }`}
          >
            <Star
              className={`h-[13.5px] w-[13.5px] ${
                entry.starred ? 'fill-current' : ''
              }`}
            />
            <span>{entry.starred ? '已标星' : '标星'}</span>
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
            className={`inline-flex h-[32px] cursor-pointer items-center gap-[5px] rounded-[8px] border px-[11px] text-[12px] font-semibold transition-colors ${
              isMastered
                ? 'border-[var(--cf-ok-border)] bg-[var(--cf-ok-bg)] text-[var(--cf-ok-ink)]'
                : 'border-[var(--cf-border)] bg-[var(--cf-well)] text-[var(--cf-muted)] hover:border-[var(--cf-ok-border)] hover:text-[var(--cf-ok-ink)]'
            }`}
          >
            <CheckCircle2 className="h-[13.5px] w-[13.5px]" />
            <span>{isMastered ? '已掌握 ✓' : '标记掌握'}</span>
          </button>

          <button
            type="button"
            data-testid="cf-wordbook-delete-btn"
            aria-label={`从单词本删除 ${entry.word}`}
            title="从单词本移除"
            onClick={() => void onDelete(entry.id)}
            className="inline-flex h-[32px] w-[32px] cursor-pointer items-center justify-center rounded-[8px] border border-[var(--cf-border)] bg-[var(--cf-well)] text-[var(--cf-muted)] transition-colors hover:border-[var(--cf-err-border)] hover:bg-[var(--cf-err-bg)] hover:text-[var(--cf-err-ink)]"
          >
            <Trash2 className="h-[14px] w-[14px]" />
          </button>
        </div>
      </div>

      {/* 2. ✦ AI 本文语境精准定意 青蓝高亮卡片 */}
      {entry.contextualMeaning && (
        <div className="rounded-[10px] border border-[var(--cf-accent-border)] bg-[var(--cf-accent-bg)] px-[14px] py-[10px]">
          <div className="mb-[3px] flex items-center gap-[6px] text-[12px] font-bold text-[var(--cf-accent-ink)]">
            <span>✦ AI 本文语境精准定意</span>
          </div>
          <div className="text-[13.5px] leading-[20px] font-medium text-[var(--cf-ink)]">
            {entry.contextualMeaning}
          </div>
        </div>
      )}

      {/* 3. 权威词性双解释义 + 词形变化 + 词源 */}
      {(entry.meanings.length > 0 ||
        (entry.wordForms && entry.wordForms.length > 0) ||
        entry.etymology) && (
        <div className="flex flex-col gap-[8px] rounded-[11px] border border-[var(--cf-border)] bg-[var(--cf-well)] p-[14px]">
          {entry.meanings.length > 0 && (
            <div className="flex flex-col gap-[6px]">
              {entry.meanings.map((meaning, idx) => (
                <div
                  key={`${meaning.pos}-${idx}`}
                  className="flex items-baseline gap-[8px] text-[13px] leading-[20px]"
                >
                  {meaning.pos && (
                    <span className="inline-block min-w-[38px] shrink-0 rounded-[5px] bg-[var(--cf-accent-bg)] px-[6px] py-[1px] text-center font-mono text-[12px] font-semibold text-[var(--cf-accent-ink)]">
                      {meaning.pos}
                    </span>
                  )}
                  <div className="min-w-0 flex-1">
                    <span className="font-medium text-[var(--cf-ink)]">
                      {meaning.defZh}
                    </span>
                    {meaning.defEn && (
                      <span className="ml-[8px] text-[12px] text-[var(--cf-muted)]">
                        {meaning.defEn}
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}

          {entry.wordForms && entry.wordForms.length > 0 && (
            <div className="flex flex-wrap items-center gap-[6px] border-t border-[var(--cf-border)] pt-[8px]">
              <span className="text-[12px] text-[var(--cf-muted)]">词形变化:</span>
              {entry.wordForms.map((wf, idx) => (
                <span
                  key={`${wf.label}-${wf.value}-${idx}`}
                  className="inline-flex items-center gap-[4px] rounded-[5px] bg-[var(--cf-card)] px-[7px] py-[2px] text-[12px]"
                >
                  <span className="text-[var(--cf-muted)]">{wf.label}</span>
                  <span className="font-mono font-medium text-[var(--cf-ink-2)]">
                    {wf.value}
                  </span>
                </span>
              ))}
            </div>
          )}

          {entry.etymology && (
            <div className="border-t border-[var(--cf-border)] pt-[8px] text-[12px] leading-[18px] text-[var(--cf-muted)]">
              <span className="mr-[6px] font-semibold text-[var(--cf-accent-ink)]">
                词源记忆:
              </span>
              <span>{entry.etymology}</span>
            </div>
          )}
        </div>
      )}

      {/* 4. 权威双语例句 */}
      {entry.examples && entry.examples.length > 0 && (
        <div className="flex flex-col gap-[7px]">
          <div className="text-[12px] font-semibold text-[var(--cf-muted)]">
            权威双语例句
          </div>
          <div className="flex flex-col gap-[6px]">
            {entry.examples.slice(0, 3).map((ex, idx) => (
              <div
                key={`ex-${idx}`}
                className="rounded-[9px] border-l-[2px] border-[#0284C7] bg-[var(--cf-well)] px-[12px] py-[8px]"
              >
                <div className="text-[12.5px] leading-[19px] text-[var(--cf-ink)]">
                  {renderHighlightedSentence(ex.sourceText, [
                    entry.word,
                    entry.rawQueriedWord,
                  ])}
                </div>
                {ex.targetText && (
                  <div className="mt-[2px] text-[12px] leading-[18px] text-[var(--cf-muted)]">
                    {ex.targetText}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 5. 真实阅读原句溯源 */}
      {entry.contexts && entry.contexts.length > 0 && (
        <div className="flex flex-col gap-[8px] rounded-[11px] border border-[var(--cf-teal-border)] bg-[var(--cf-teal-bg)] p-[13px]">
          <div className="flex items-center gap-[5px] text-[12px] font-semibold text-[var(--cf-teal-ink)]">
            <MapPin className="h-[13.5px] w-[13.5px] shrink-0" />
            <span>{`真实阅读原句溯源 (${entry.contexts.length})`}</span>
          </div>

          <div className="flex flex-col gap-[8px]">
            {entry.contexts.map((ctx, idx) => {
              const safeUrl = sanitizeExternalUrl(ctx.pageUrl);
              const sourceLabel =
                ctx.pageTitle?.trim() || ctx.hostname?.trim() || '来源网页';
              return (
                <div
                  key={`${ctx.capturedAt}-${idx}`}
                  className="rounded-[9px] border border-[var(--cf-border)] bg-[var(--cf-card)] p-[10px]"
                >
                  <p className="m-0 text-[13px] leading-[20px] text-[var(--cf-ink)]">
                    {renderHighlightedSentence(ctx.sentence, [
                      entry.word,
                      entry.rawQueriedWord,
                    ])}
                  </p>

                  {ctx.sentenceTranslation && (
                    <p className="m-0 mt-[4px] text-[12px] leading-[18px] text-[var(--cf-muted)]">
                      {ctx.sentenceTranslation}
                    </p>
                  )}

                  <div className="mt-[7px] flex flex-wrap items-center justify-between gap-[8px] text-[12px] text-[var(--cf-muted)]">
                    <div className="flex min-w-0 items-center gap-[6px]">
                      {ctx.hostname && (
                        <span className="shrink-0 rounded-[4px] bg-[var(--cf-teal-bg)] px-[6px] py-[1px] font-mono text-[12px] text-[var(--cf-teal-ink)]">
                          {ctx.hostname}
                        </span>
                      )}
                      {safeUrl ? (
                        <a
                          href={safeUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex min-w-0 items-center gap-[4px] truncate text-[var(--cf-accent-ink)] no-underline hover:underline"
                        >
                          <span className="truncate">{sourceLabel}</span>
                          <ExternalLink className="h-[12px] w-[12px] shrink-0" />
                        </a>
                      ) : (
                        <span className="truncate text-[var(--cf-muted)]">
                          {sourceLabel}
                        </span>
                      )}
                    </div>

                    {ctx.capturedAt > 0 && (
                      <span className="shrink-0 font-mono text-[12px] text-[var(--cf-faint)]">
                        {formatWordbookDate(ctx.capturedAt)}
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* 6. 内联个人学习笔记输入与保存 */}
      <div className="flex items-center gap-[8px] rounded-[10px] border border-[var(--cf-border)] bg-[var(--cf-well)] px-[11px] py-[6px]">
        <NotebookPen className="h-[14px] w-[14px] shrink-0 text-[var(--cf-muted)]" />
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
          placeholder="添加个人记忆口诀、近义词辨析或阅读心得（回车或失焦自动保存）..."
          className="h-[28px] min-w-0 flex-1 bg-transparent text-[12.5px] text-[var(--cf-ink)] placeholder-[var(--cf-faint)] focus:outline-none"
        />

        {noteDirty && (
          <button
            type="button"
            data-testid="cf-wordbook-note-save"
            disabled={savingNote}
            onClick={() => void handleCommitNote()}
            className="inline-flex h-[26px] shrink-0 cursor-pointer items-center gap-[4px] rounded-[6px] bg-[var(--cf-accent-bg)] px-[9px] text-[12px] font-semibold text-[var(--cf-accent-ink)] hover:opacity-90 disabled:opacity-50"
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
