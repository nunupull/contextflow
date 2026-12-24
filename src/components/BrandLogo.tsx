import React, { useEffect, useState } from 'react';
import { Moon, Sun } from 'lucide-react';

const UI_THEME_STORAGE_KEY = 'cf-ui-theme';
export type UiThemeMode = 'light' | 'dark';

function detectInitialUiTheme(): UiThemeMode {
  if (typeof window === 'undefined') return 'light';
  try {
    const saved = window.localStorage.getItem(UI_THEME_STORAGE_KEY);
    if (saved === 'light' || saved === 'dark') return saved;
  } catch {
    // ignore storage restrictions
  }
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches
    ? 'dark'
    : 'light';
}

export const BrandLogo: React.FC<{
  sizePx?: number;
  className?: string;
}> = ({ sizePx = 24, className = '' }) => {
  const uid = React.useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const topId = `cf_a_top_${uid}`;
  const botId = `cf_a_bot_${uid}`;

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={sizePx}
      height={sizePx}
      viewBox="0 0 256 256"
      fill="none"
      data-icon-pack="foundry-2d-math"
      aria-hidden="true"
      className={`shrink-0 ${className}`.trim()}
    >
      <defs>
        <linearGradient id={topId} x1="24" y1="24" x2="232" y2="118" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#7DD3FC" />
          <stop offset="55%" stopColor="#38BDF8" />
          <stop offset="100%" stopColor="#0284C7" />
        </linearGradient>
        <linearGradient id={botId} x1="232" y1="232" x2="24" y2="138" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#5EEAD4" />
          <stop offset="55%" stopColor="#2DD4BF" />
          <stop offset="100%" stopColor="#0D9488" />
        </linearGradient>
      </defs>
      <path
        d="M 45.16 110.72 C 32.04 101.59 32.24 90.7 45.68 82.06 L 124.08 31.67 C 131.47 26.91 140.53 26.92 147.91 31.69 L 210.35 72.02 C 223.77 80.69 223.96 91.59 210.84 100.72 L 192.58 113.43 C 188.5 116.26 183.44 116.36 179.25 113.68 L 141.38 89.44 C 138.04 87.31 133.95 87.3 130.62 89.43 L 80.11 121.57 C 73.84 125.56 66.26 125.4 60.16 121.16 Z"
        fill={`url(#${topId})`}
      />
      <path
        d="M 210.84 145.28 C 223.96 154.41 223.76 165.3 210.32 173.94 L 131.92 224.33 C 124.53 229.09 115.47 229.08 108.09 224.31 L 45.65 183.98 C 32.23 175.31 32.04 164.41 45.16 155.28 L 63.42 142.57 C 67.5 139.74 72.56 139.64 76.75 142.32 L 114.62 166.56 C 117.96 168.69 122.05 168.7 125.38 166.57 L 175.89 134.43 C 182.16 130.44 189.74 130.6 195.84 134.84 Z"
        fill={`url(#${botId})`}
      />
      <path
        d="M 106.98 136.4 C 98.93 131.19 98.93 124.81 106.98 119.6 L 122.57 109.52 C 125.94 107.34 130.06 107.34 133.43 109.52 L 149.02 119.6 C 157.07 124.81 157.07 131.19 149.02 136.4 L 133.43 146.48 C 130.06 148.66 125.94 148.66 122.57 146.48 Z"
        fill="#F8FAFC"
        stroke="#0284C7"
        strokeOpacity="0.24"
        strokeWidth="4"
      />
    </svg>
  );
};

export const ThemeModeToggle: React.FC<{ compact?: boolean }> = ({
  compact = false,
}) => {
  const [mode, setMode] = useState<UiThemeMode>(() => detectInitialUiTheme());

  useEffect(() => {
    document.documentElement.setAttribute('data-cf-ui-theme', mode);
  }, [mode]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onStorage = (ev: StorageEvent) => {
      if (ev.key === UI_THEME_STORAGE_KEY && (ev.newValue === 'light' || ev.newValue === 'dark')) {
        setMode(ev.newValue);
      }
    };
    window.addEventListener('storage', onStorage);
    if (!window.matchMedia) {
      return () => window.removeEventListener('storage', onStorage);
    }
    const mql = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = (ev: MediaQueryListEvent) => {
      try {
        if (!window.localStorage.getItem(UI_THEME_STORAGE_KEY)) {
          setMode(ev.matches ? 'dark' : 'light');
        }
      } catch {
        setMode(ev.matches ? 'dark' : 'light');
      }
    };
    mql.addEventListener('change', onChange);
    return () => {
      window.removeEventListener('storage', onStorage);
      mql.removeEventListener('change', onChange);
    };
  }, []);

  const toggle = () => {
    const next: UiThemeMode = mode === 'dark' ? 'light' : 'dark';
    setMode(next);
    try {
      window.localStorage.setItem(UI_THEME_STORAGE_KEY, next);
    } catch {
      // ignore storage restrictions
    }
  };

  return (
    <button
      type="button"
      data-testid="cf-theme-mode-btn"
      aria-label={mode === 'dark' ? '切换为极昼纸墨主题' : '切换为暗夜主题'}
      title={mode === 'dark' ? '切换为极昼纸墨主题' : '切换为暗夜主题'}
      onClick={toggle}
      className={
        compact
          ? 'inline-flex h-[28px] w-[28px] shrink-0 cursor-pointer items-center justify-center rounded-[8px] text-[var(--cf-muted)] transition-colors hover:bg-[var(--cf-well-hover)] hover:text-[var(--cf-ink)] focus:outline-none focus-visible:ring-1 focus-visible:ring-[#0284C7]'
          : 'inline-flex h-[32px] shrink-0 cursor-pointer items-center gap-[6px] rounded-[9px] border border-[var(--cf-border)] bg-[var(--cf-card)] px-[10px] text-[12px] font-medium text-[var(--cf-ink-2)] transition-colors hover:border-[var(--cf-border-strong)] hover:text-[var(--cf-ink)] focus:outline-none'
      }
    >
      {mode === 'dark' ? (
        <Sun className="h-[14px] w-[14px]" />
      ) : (
        <Moon className="h-[14px] w-[14px]" />
      )}
      {!compact && <span>{mode === 'dark' ? '极昼' : '暗夜'}</span>}
    </button>
  );
};
