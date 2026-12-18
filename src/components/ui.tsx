import React from 'react';

// ============================================================
// ContextFlow AI 网页精翻 — 共享纯粹 UI 原语与 8 大模型服务徽章图标
// 零 innerHTML、零 rem 单位、100% 像素级高对比矢量绘制
// ============================================================

export interface SwitchProps {
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
  size?: 'sm' | 'md';
  'data-testid'?: string;
  ariaLabel?: string;
}

/**
 * 丝滑胶囊开关：默认 md = 36×20px（1:1 复刻精翻卡片规范），sm = 30×17px（紧凑页脚开关）
 */
export const Switch: React.FC<SwitchProps> = ({
  checked,
  onChange,
  disabled = false,
  size = 'md',
  'data-testid': testId,
  ariaLabel,
}) => {
  const isSmall = size === 'sm';
  const trackCls = isSmall
    ? 'w-[30px] h-[17px]'
    : 'w-[36px] h-[20px]';
  const thumbSize = isSmall ? 'w-[13px] h-[13px]' : 'w-[16px] h-[16px]';
  const translateCls = checked
    ? isSmall
      ? 'translate-x-[13px]'
      : 'translate-x-[16px]'
    : 'translate-x-0';

  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      data-testid={testId}
      disabled={disabled}
      onClick={() => {
        if (!disabled) onChange(!checked);
      }}
      className={`relative inline-flex shrink-0 items-center rounded-full p-[2px] transition-colors duration-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#38BDF8]/60 ${trackCls} ${
        disabled ? 'opacity-45 cursor-not-allowed' : 'cursor-pointer'
      } ${
        checked
          ? 'bg-gradient-to-r from-[#0EA5E9] to-[#14B8A6]'
          : 'bg-[#686873]'
      }`}
    >
      <span
        className={`pointer-events-none block rounded-full bg-white shadow-[0_1px_3px_rgba(0,0,0,0.42)] transition-transform duration-200 ${thumbSize} ${translateCls}`}
      />
    </button>
  );
};

/**
 * 24×24 纯白圆形模型服务商徽章（1:1 复刻截图 1 DeepSeek 蓝鲸圆标，并覆盖全部 8 大 BYOK 服务）
 */
export const ProviderBadgeIcon: React.FC<{
  providerId: string;
  sizePx?: number;
}> = ({ providerId, sizePx = 24 }) => {
  const id = (providerId || '').toLowerCase();

  return (
    <span
      style={{ width: `${sizePx}px`, height: `${sizePx}px` }}
      className="inline-flex shrink-0 items-center justify-center rounded-full bg-white shadow-[0_1px_3px_rgba(0,0,0,0.32)] select-none"
      aria-hidden="true"
    >
      {renderProviderSvg(id, Math.round(sizePx * 0.68))}
    </span>
  );
};

function renderProviderSvg(id: string, iconPx: number): React.ReactNode {
  if (id.includes('deepseek')) {
    // DeepSeek 标志性蓝色小鲸鱼矢量图
    return (
      <svg
        width={iconPx}
        height={iconPx}
        viewBox="0 0 24 24"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
      >
        <path
          d="M4.2 13.4C4.2 9.2 7.7 6.2 12.1 6.2C15.4 6.2 18.1 7.9 19.2 10.5C20.2 10.1 21.3 9.2 22 8.1C21.9 10.2 20.9 11.8 19.5 12.6C19.2 16.3 15.9 18.8 11.7 18.8C7.4 18.8 4.2 16.5 4.2 13.4Z"
          fill="#4D6BFE"
        />
        <path
          d="M5.6 13.8C7.1 15.7 9.5 16.6 12.3 16.5C14.7 16.4 16.8 15.2 17.8 13.4C15.9 14.5 13.5 14.9 11.1 14.6C8.8 14.3 6.9 13.4 5.6 12.1V13.8Z"
          fill="#FFFFFF"
          fillOpacity="0.88"
        />
        <circle cx="9.2" cy="10.6" r="1.15" fill="#FFFFFF" />
        <path
          d="M3.8 9.2C2.6 8.3 2.0 6.8 2.2 5.4C3.3 6.1 4.2 7.1 4.6 8.3"
          stroke="#4D6BFE"
          strokeWidth="1.7"
          strokeLinecap="round"
        />
      </svg>
    );
  }

  if (id.includes('openai')) {
    return (
      <svg
        width={iconPx}
        height={iconPx}
        viewBox="0 0 24 24"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
      >
        <circle
          cx="12"
          cy="12"
          r="7.5"
          stroke="#10A37F"
          strokeWidth="2.1"
        />
        <path
          d="M12 4.5L18.5 8.25V15.75L12 19.5L5.5 15.75V8.25L12 4.5Z"
          stroke="#10A37F"
          strokeWidth="1.6"
          strokeLinejoin="round"
        />
        <circle cx="12" cy="12" r="2.2" fill="#10A37F" />
      </svg>
    );
  }

  if (id.includes('gemini')) {
    return (
      <svg
        width={iconPx}
        height={iconPx}
        viewBox="0 0 24 24"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
      >
        <path
          d="M12 2.6C12.7 7.6 16.4 11.3 21.4 12C16.4 12.7 12.7 16.4 12 21.4C11.3 16.4 7.6 12.7 2.6 12C7.6 11.3 11.3 7.6 12 2.6Z"
          fill="#2563EB"
        />
      </svg>
    );
  }

  if (id.includes('anthropic') || id.includes('claude')) {
    return (
      <svg
        width={iconPx}
        height={iconPx}
        viewBox="0 0 24 24"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
      >
        <path
          d="M12 3.5V20.5M4.6 7.7L19.4 16.3M19.4 7.7L4.6 16.3M7.7 4.6L16.3 19.4M16.3 4.6L7.7 19.4"
          stroke="#D97757"
          strokeWidth="2.1"
          strokeLinecap="round"
        />
      </svg>
    );
  }

  if (id.includes('silicon')) {
    return (
      <svg
        width={iconPx}
        height={iconPx}
        viewBox="0 0 24 24"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
      >
        <path
          d="M5 9.5C5 7 7.2 5.5 10.5 5.5H17.5C18.6 5.5 19 6.8 18.1 7.5L13.5 11L18.1 14.5C19 15.2 18.6 16.5 17.5 16.5H13.5C9.8 18.5 6 18 5 15.2"
          stroke="#6366F1"
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <circle cx="8.5" cy="12" r="2" fill="#0EA5E9" />
      </svg>
    );
  }

  if (id.includes('groq')) {
    return (
      <svg
        width={iconPx}
        height={iconPx}
        viewBox="0 0 24 24"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
      >
        <path
          d="M13.5 3.5L6.5 13H12L10.5 20.5L17.5 11H12L13.5 3.5Z"
          fill="#F55036"
        />
      </svg>
    );
  }

  if (id.includes('ollama')) {
    return (
      <svg
        width={iconPx}
        height={iconPx}
        viewBox="0 0 24 24"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
      >
        <path
          d="M8 8.5V5.2C8 4.4 9 4 9.5 4.7L10.7 6.5H13.3L14.5 4.7C15 4 16 4.4 16 5.2V8.5C17.2 9.6 17.8 11.2 17.8 13.2C17.8 16.7 15.4 19 12 19C8.6 19 6.2 16.7 6.2 13.2C6.2 11.2 6.8 9.6 8 8.5Z"
          stroke="#18181B"
          strokeWidth="2"
          strokeLinejoin="round"
        />
        <circle cx="10" cy="12.2" r="1.1" fill="#18181B" />
        <circle cx="14" cy="12.2" r="1.1" fill="#18181B" />
      </svg>
    );
  }

  // 自定义 OpenAI 兼容网关
  return (
    <svg
      width={iconPx}
      height={iconPx}
      viewBox="0 0 24 24"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
    >
      <rect
        x="3.5"
        y="5"
        width="17"
        height="14"
        rx="3"
        stroke="#0284C7"
        strokeWidth="2"
      />
      <path
        d="M7.5 10L10.2 12L7.5 14M12.5 14H16"
        stroke="#0284C7"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/**
 * 精致实心下拉小三角（1:1 对应截图 1 右侧灰色倒三角 ▾）
 */
export const CaretDownSvg: React.FC<{ className?: string }> = ({
  className = 'text-[#92929D]',
}) => (
  <svg
    width="10"
    height="6"
    viewBox="0 0 10 6"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    className={`pointer-events-none shrink-0 ${className}`}
    aria-hidden="true"
  >
    <path
      d="M1.2 1.1L5 4.9L8.8 1.1H1.2Z"
      fill="currentColor"
      stroke="currentColor"
      strokeWidth="0.9"
      strokeLinejoin="round"
    />
  </svg>
);

export function formatCompactBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatCompactNumber(num: number): string {
  if (!Number.isFinite(num) || num <= 0) return '0';
  if (num < 1000) return String(Math.round(num));
  if (num < 1_000_000) return `${(num / 1000).toFixed(1)}k`;
  return `${(num / 1_000_000).toFixed(2)}M`;
}
