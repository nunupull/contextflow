import React, { useState } from 'react';
import {
  AI_REFINE_TOOLTIP_TEXT,
  BUILTIN_DOMAIN_EXPERTS,
} from '@/shared/constants';
import type { AiExpertId, CustomAiExpert, LlmProfile } from '@/shared/types';
import { CaretDownSvg, ProviderBadgeIcon, Switch } from './ui';

// ============================================================
// ContextFlow AI 网页精翻 — 1:1 像素级精刻三行核心控制卡
// Row 1: 翻译服务 + 24px 纯白圆标徽章 + 服务名称 + ▾
// Row 2: AI 专家 + 智能选择 (<实时匹配领域徽章>) / 18+ 专家下拉 + ▾
// Row 3: 启用 AI 精翻 + Pro 渐变胶囊 + (?) 悬浮提示框 + 36×20px 开关
// ============================================================

export interface AiRefineControlCardProps {
  profiles: readonly LlmProfile[];
  activeProfileId: string;
  onSelectProvider: (profileId: string) => void;
  expertId: AiExpertId;
  liveExpertBadge?: string;
  customExperts: readonly CustomAiExpert[];
  onSelectExpert: (expertId: AiExpertId) => void;
  refineEnabled: boolean;
  onToggleRefine: (enabled: boolean) => void;
}

export const AiRefineControlCard: React.FC<AiRefineControlCardProps> = ({
  profiles,
  activeProfileId,
  onSelectProvider,
  expertId,
  liveExpertBadge,
  customExperts,
  onSelectExpert,
  refineEnabled,
  onToggleRefine,
}) => {
  const [tooltipOpen, setTooltipOpen] = useState(false);

  const badgeText = (liveExpertBadge || '通用').trim() || '通用';
  const hasSelectedExpert =
    expertId === 'auto' ||
    BUILTIN_DOMAIN_EXPERTS.some((item) => item.id === expertId) ||
    customExperts.some((item) => item.id === expertId);
  const safeExpertValue = hasSelectedExpert ? expertId : 'auto';

  return (
    <section
      data-testid="cf-refine-card"
      aria-label="翻译服务与 AI 精翻控制"
      className="relative shrink-0 rounded-[12px] border border-[var(--cf-border)] bg-[var(--cf-card)] p-[8px]"
    >
      {/* Row 1: 嵌套圆角胶囊 — 翻译服务 */}
      <div className="relative flex h-[40px] items-center rounded-[8px] bg-[var(--cf-well)] px-[11px] transition-colors hover:bg-[var(--cf-well-hover)]">
        <span className="mr-[9px] shrink-0 select-none text-[13px] text-[var(--cf-muted)]">
          翻译服务:
        </span>
        <ProviderBadgeIcon providerId={activeProfileId} sizePx={24} />
        <select
          data-testid="cf-provider-select"
          aria-label="翻译服务"
          value={activeProfileId}
          onChange={(e) => onSelectProvider(e.target.value)}
          className="cf-native-select ml-[9px] h-full min-w-0 flex-1 cursor-pointer truncate pr-[16px] text-[13.5px] font-semibold text-[var(--cf-ink)] focus:outline-none"
        >
          {profiles.map((profile) => (
            <option key={profile.id} value={profile.id}>
              {profile.name}
            </option>
          ))}
        </select>
        <CaretDownSvg />
      </div>

      {/* Row 2: AI 专家 — 动态显示 智能选择 (<liveBadge>) */}
      <div className="relative mt-[2px] flex h-[38px] items-center rounded-[8px] px-[11px] transition-colors hover:bg-[var(--cf-well)]">
        <span className="mr-[8px] shrink-0 select-none text-[13px] text-[var(--cf-muted)]">
          AI 专家:
        </span>
        <select
          data-testid="cf-expert-select"
          aria-label="AI 专家"
          value={safeExpertValue}
          onChange={(e) => onSelectExpert(e.target.value as AiExpertId)}
          className="cf-native-select h-full min-w-0 flex-1 cursor-pointer truncate pr-[16px] text-[13.5px] font-medium text-[var(--cf-ink)] focus:outline-none"
        >
          <option value="auto">{`智能选择 (${badgeText})`}</option>
          {BUILTIN_DOMAIN_EXPERTS.map((expert) => (
            <option key={expert.id} value={expert.id}>
              {expert.name}
            </option>
          ))}
          {customExperts.map((custom) => (
            <option key={custom.id} value={custom.id}>
              {`${custom.name} (${custom.badge || '自定义'})`}
            </option>
          ))}
        </select>
        <CaretDownSvg />
      </div>

      {/* 微细分隔线 */}
      <div className="mx-[6px] my-[2px] h-[1px] bg-[var(--cf-border)]" />

      {/* Row 3: 启用 AI 精翻 + Pro 渐变胶囊 + (?) 说明图标 + 36×20px 开关 */}
      <div className="flex h-[36px] items-center justify-between px-[11px]">
        <div className="flex items-center gap-[7px]">
          <span className="select-none text-[13.5px] font-medium text-[var(--cf-ink-2)]">
            启用 AI 精翻
          </span>
          <span
            data-testid="cf-pro-badge"
            className="cf-pro-pill inline-flex h-[19px] select-none items-center justify-center rounded-[5px] px-[6px] text-[12px] font-bold leading-[19px] tracking-[0.2px] text-white"
          >
            Pro
          </span>
          <button
            type="button"
            data-testid="cf-refine-help"
            aria-label="AI 精翻说明"
            aria-expanded={tooltipOpen}
            aria-describedby={tooltipOpen ? 'cf-refine-tooltip' : undefined}
            onMouseEnter={() => setTooltipOpen(true)}
            onMouseLeave={() => setTooltipOpen(false)}
            onFocus={() => setTooltipOpen(true)}
            onBlur={() => setTooltipOpen(false)}
            onClick={() => setTooltipOpen((prev) => !prev)}
            className="inline-flex h-[18px] w-[18px] cursor-pointer items-center justify-center rounded-full text-[var(--cf-muted)] transition-colors hover:text-[var(--cf-ink)] focus:outline-none focus-visible:ring-1 focus-visible:ring-[#0284C7]"
          >
            <svg
              width="16"
              height="16"
              viewBox="0 0 16 16"
              fill="none"
              xmlns="http://www.w3.org/2000/svg"
              aria-hidden="true"
            >
              <circle
                cx="8"
                cy="8"
                r="6.6"
                stroke="currentColor"
                strokeWidth="1.3"
              />
              <path
                d="M6.45 6.15C6.65 5.35 7.3 4.85 8.1 4.85C9.02 4.85 9.7 5.42 9.7 6.22C9.7 6.88 9.28 7.28 8.64 7.64C8.16 7.9 7.95 8.22 7.95 8.8V9.05"
                stroke="currentColor"
                strokeWidth="1.35"
                strokeLinecap="round"
              />
              <circle cx="7.98" cy="11.2" r="0.78" fill="currentColor" />
            </svg>
          </button>
        </div>

        <Switch
          checked={refineEnabled}
          onChange={onToggleRefine}
          data-testid="cf-refine-toggle"
          ariaLabel="启用 AI 精翻"
        />
      </div>

      {/* 悬浮提示卡片 */}
      {tooltipOpen && (
        <div
          id="cf-refine-tooltip"
          role="tooltip"
          data-testid="cf-refine-tooltip"
          className="pointer-events-none absolute bottom-[44px] left-[22px] z-50 w-[238px] rounded-[10px] border border-white/[0.12] bg-[#18181B] px-[14px] py-[11px] text-[13px] leading-[20px] text-[#F8FAFC] shadow-[0_12px_28px_rgba(15,23,42,0.34)]"
        >
          {AI_REFINE_TOOLTIP_TEXT}
        </div>
      )}
    </section>
  );
};
