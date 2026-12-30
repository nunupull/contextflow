import React from 'react';
import { BookOpen, ChevronDown, ChevronUp, Sparkles } from 'lucide-react';
import { Switch } from '@/components/ui';
import type {
  DeepPartial,
  SemanticDigest,
  WebRefineSettings,
  WordbookStats,
} from '@/shared/types';

export interface PopupDigestCardProps {
  digest: SemanticDigest;
  expanded: boolean;
  onToggleExpand: () => void;
}

export const PopupDigestCard: React.FC<PopupDigestCardProps> = ({
  digest,
  expanded,
  onToggleExpand,
}) => (
  <div className="rounded-[9px] border border-[var(--cf-teal-border)] bg-[var(--cf-teal-bg)]">
    <button
      type="button"
      data-testid="cf-digest-chip"
      onClick={onToggleExpand}
      className="flex w-full cursor-pointer items-center justify-between gap-[6px] px-[9px] py-[6px] text-left text-[12px] font-medium text-[var(--cf-teal-ink)] focus:outline-none"
    >
      <span className="flex min-w-0 items-center gap-[5px] truncate">
        <Sparkles className="h-[12px] w-[12px] shrink-0" />
        <span className="truncate">
          {`当前网页语境摘要 & 已锁定术语 (${digest.glossary.length})`}
        </span>
      </span>
      {expanded ? (
        <ChevronUp className="h-[13px] w-[13px] shrink-0" />
      ) : (
        <ChevronDown className="h-[13px] w-[13px] shrink-0" />
      )}
    </button>

    {expanded && (
      <div
        data-testid="cf-digest-panel"
        className="max-h-[104px] overflow-y-auto border-t border-[var(--cf-border)] px-[9px] py-[7px] text-[12px] leading-[17px] text-[var(--cf-ink-2)]"
      >
        {digest.globalSummary && (
          <p className="m-0 mb-[6px] text-[var(--cf-ink)]">
            {digest.globalSummary}
          </p>
        )}
        {digest.glossary.length > 0 && (
          <div className="flex flex-wrap gap-[4px]">
            {digest.glossary.map((item, idx) => (
              <span
                key={`${item.source}-${idx}`}
                className="inline-flex items-center rounded-[5px] bg-[var(--cf-card)] px-[6px] py-[2px] text-[12px] text-[var(--cf-accent-ink)]"
              >
                {`${item.source} → ${item.target}`}
              </span>
            ))}
          </div>
        )}
      </div>
    )}
  </div>
);

export interface PopupQuickFooterProps {
  settings: WebRefineSettings;
  wordbookStats: WordbookStats;
  currentHostname: string;
  isAutoDomainEnabled: boolean;
  cacheSavingPct: number;
  dictActiveSegment: 'click' | 'dblclick' | 'off';
  clickSegmentLabel: string;
  onApplySettingsPatch: (patch: DeepPartial<WebRefineSettings>) => Promise<unknown>;
  onToggleAutoDomain: (enabled: boolean) => Promise<void>;
  onOpenOptionsPage: (tab?: string) => Promise<void>;
}

export const PopupQuickFooter: React.FC<PopupQuickFooterProps> = ({
  settings,
  wordbookStats,
  currentHostname,
  isAutoDomainEnabled,
  cacheSavingPct,
  dictActiveSegment,
  clickSegmentLabel,
  onApplySettingsPatch,
  onToggleAutoDomain,
  onOpenOptionsPage,
}) => (
  <>
    {/* 5.5 点词词典触发模式、原位留痕与生词本快捷栏（34px 单行） */}
    <section
      data-testid="cf-popup-wordbook-bar"
      aria-label="点词词典与单词本快捷控制"
      className="flex h-[34px] shrink-0 items-center justify-between gap-[4px] rounded-[10px] border border-[var(--cf-border)] bg-[var(--cf-card)] px-[7px]"
    >
      <div className="flex min-w-0 items-center gap-[4px]">
        <span
          className="shrink-0 text-[12px] font-medium text-[var(--cf-ink-2)]"
          title="网页点词权威词典"
        >
          点词
        </span>
        <div className="inline-flex h-[24px] shrink-0 items-center gap-[2px] rounded-[6px] bg-[var(--cf-well)] p-[2px]">
          <button
            type="button"
            data-testid="cf-dict-trigger-click"
            title={
              clickSegmentLabel === 'Alt'
                ? '当前为 Alt+单击查词，点击切换为单击直出'
                : '左键单击单词直接查词'
            }
            onClick={() =>
              void onApplySettingsPatch({
                dictionary: { enabled: true, triggerMode: 'click' },
              })
            }
            className={`h-[20px] cursor-pointer rounded-[4px] px-[5px] text-[12px] font-medium transition-colors ${
              dictActiveSegment === 'click'
                ? 'bg-[var(--cf-accent-bg)] text-[var(--cf-accent-ink)] font-semibold'
                : 'text-[var(--cf-muted)] hover:text-[var(--cf-ink)]'
            }`}
          >
            {clickSegmentLabel}
          </button>
          <button
            type="button"
            data-testid="cf-dict-trigger-dblclick"
            title="双击单词弹出词典卡"
            onClick={() =>
              void onApplySettingsPatch({
                dictionary: { enabled: true, triggerMode: 'dblclick' },
              })
            }
            className={`h-[20px] cursor-pointer rounded-[4px] px-[5px] text-[12px] font-medium transition-colors ${
              dictActiveSegment === 'dblclick'
                ? 'bg-[var(--cf-accent-bg)] text-[var(--cf-accent-ink)] font-semibold'
                : 'text-[var(--cf-muted)] hover:text-[var(--cf-ink)]'
            }`}
          >
            双击
          </button>
          <button
            type="button"
            data-testid="cf-dict-trigger-off"
            title="关闭网页点词查词"
            onClick={() =>
              void onApplySettingsPatch({
                dictionary: { enabled: false, triggerMode: 'off' },
              })
            }
            className={`h-[20px] cursor-pointer rounded-[4px] px-[5px] text-[12px] font-medium transition-colors ${
              dictActiveSegment === 'off'
                ? 'bg-[var(--cf-active-pill)] text-[var(--cf-ink)] shadow-sm'
                : 'text-[var(--cf-muted)] hover:text-[var(--cf-ink)]'
            }`}
          >
            关
          </button>
        </div>

        <button
          type="button"
          data-testid="cf-popup-trace-toggle"
          aria-pressed={settings.dictionary.wordTrace}
          title="查词后在单词原位标注词义留痕"
          onClick={() =>
            void onApplySettingsPatch({
              dictionary: { wordTrace: !settings.dictionary.wordTrace },
            })
          }
          className={`inline-flex h-[24px] shrink-0 cursor-pointer items-center rounded-[6px] border px-[5px] text-[12px] font-medium whitespace-nowrap transition-colors ${
            settings.dictionary.wordTrace
              ? 'border-[var(--cf-accent-border)] bg-[var(--cf-accent-bg)] text-[var(--cf-accent-ink)] font-semibold'
              : 'border-[var(--cf-border)] bg-[var(--cf-well)] text-[var(--cf-muted)] hover:text-[var(--cf-ink)]'
          }`}
        >
          {settings.dictionary.wordTrace ? '✓ 留痕' : '留痕'}
        </button>
      </div>

      <button
        type="button"
        data-testid="cf-open-wordbook-btn"
        title="打开我的单词本"
        onClick={() => void onOpenOptionsPage('wordbook')}
        className="inline-flex h-[24px] shrink-0 cursor-pointer items-center gap-[4px] rounded-[6px] border border-[var(--cf-accent-border)] bg-[var(--cf-accent-bg)] px-[6px] text-[12px] font-semibold whitespace-nowrap text-[var(--cf-accent-ink)] transition-colors hover:opacity-90"
      >
        <BookOpen className="h-[12px] w-[12px] shrink-0" />
        <span>{`单词本 (${wordbookStats.totalCount})`}</span>
      </button>
    </section>

    {/* 6. 底部页脚快捷控制栏：站点自动精翻 + 右侧悬浮球 + 缓存省流统计 */}
    <footer className="flex h-[30px] shrink-0 items-center justify-between gap-[4px] rounded-[10px] border border-[var(--cf-border)] bg-[var(--cf-card)] px-[7px] text-[12px] text-[var(--cf-muted)]">
      <label className="flex min-w-0 cursor-pointer items-center gap-[4px]">
        <Switch
          size="sm"
          checked={isAutoDomainEnabled}
          disabled={!currentHostname}
          onChange={(next) => void onToggleAutoDomain(next)}
          data-testid="cf-auto-domain-toggle"
          ariaLabel="在此网站自动精翻"
        />
        <span className="truncate text-[var(--cf-ink-2)]" title={currentHostname || '当前网页'}>
          自动精翻
        </span>
      </label>

      <div className="flex shrink-0 items-center gap-[6px]">
        <label className="flex cursor-pointer items-center gap-[4px]">
          <Switch
            size="sm"
            checked={settings.display.floatingBall}
            onChange={(next) =>
              void onApplySettingsPatch({ display: { floatingBall: next } })
            }
            data-testid="cf-float-ball-toggle"
            ariaLabel="右侧悬浮球"
          />
          <span className="text-[var(--cf-ink-2)]">悬浮球</span>
        </label>

        <button
          type="button"
          data-testid="cf-cache-saving-pill"
          title="打开缓存与 Token 用量统计"
          onClick={() => void onOpenOptionsPage('telemetry')}
          className="inline-flex h-[22px] shrink-0 cursor-pointer items-center gap-[3px] rounded-[5px] bg-[var(--cf-accent-bg)] px-[6px] text-[12px] font-semibold text-[var(--cf-accent-ink)] hover:opacity-90"
        >
          <span>{`省 ${cacheSavingPct}%`}</span>
        </button>
      </div>
    </footer>
  </>
);
