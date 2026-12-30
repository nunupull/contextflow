import React from 'react';
import { Database, Layers, RefreshCw, RotateCcw, Trash2 } from 'lucide-react';
import {
  ProviderBadgeIcon,
  Switch,
  formatCompactBytes,
  formatCompactNumber,
} from '@/components/ui';
import type {
  CacheStats,
  DeepPartial,
  UsageTelemetry,
  WebRefineSettings,
} from '@/shared/types';

export interface TelemetryCacheTabProps {
  settings: WebRefineSettings;
  telemetry: UsageTelemetry;
  cacheStats: CacheStats;
  promptCacheHitRate: number;
  clearingCache: boolean;
  onApplySettingsPatch: (
    patch: DeepPartial<WebRefineSettings>,
    toast?: string,
  ) => Promise<unknown>;
  onRefreshTelemetryAndCache: () => Promise<void>;
  onClearCache: () => Promise<void>;
  onResetTelemetry: () => Promise<void>;
  onResetAllSettings: () => Promise<void>;
}

export const TelemetryCacheTab: React.FC<TelemetryCacheTabProps> = ({
  settings,
  telemetry,
  cacheStats,
  promptCacheHitRate,
  clearingCache,
  onApplySettingsPatch,
  onRefreshTelemetryAndCache,
  onClearCache,
  onResetTelemetry,
  onResetAllSettings,
}) => {
  return (
    <div
      data-testid="cf-panel-telemetry"
      className="flex flex-col gap-[20px]"
    >
      {/* 4 大核心遥测指标卡片 */}
      <div className="grid grid-cols-4 gap-[14px]">
        <div className="rounded-[14px] border border-[var(--cf-border)] bg-[var(--cf-card)] p-[18px]">
          <div className="text-[12px] text-[var(--cf-muted)]">
            Prompt 前缀缓存命中率
          </div>
          <div
            data-testid="cf-prompt-cache-rate"
            className="mt-[6px] text-[26px] font-bold text-[var(--cf-accent-ink)]"
          >
            {`${promptCacheHitRate}%`}
          </div>
          <div className="mt-[4px] text-[12px] text-[var(--cf-faint)]">
            {`累计命中 ${formatCompactNumber(telemetry.totalCachedTokens)} Tokens`}
          </div>
        </div>

        <div className="rounded-[14px] border border-[var(--cf-border)] bg-[var(--cf-card)] p-[18px]">
          <div className="text-[12px] text-[var(--cf-muted)]">
            预估累计 API 费用
          </div>
          <div
            data-testid="cf-estimated-cost"
            className="mt-[6px] text-[26px] font-bold text-[var(--cf-ok-ink)]"
          >
            {`$${telemetry.estimatedCostUsd.toFixed(4)}`}
          </div>
          <div className="mt-[4px] text-[12px] text-[var(--cf-faint)]">
            {`共发起 ${telemetry.totalRequests} 次大模型请求`}
          </div>
        </div>

        <div className="rounded-[14px] border border-[var(--cf-border)] bg-[var(--cf-card)] p-[18px]">
          <div className="text-[12px] text-[var(--cf-muted)]">
            输入 / 输出 Token 总计
          </div>
          <div className="mt-[6px] text-[22px] font-bold text-[var(--cf-ink)]">
            {`${formatCompactNumber(telemetry.totalInputTokens)} / ${formatCompactNumber(telemetry.totalOutputTokens)}`}
          </div>
          <div className="mt-[4px] text-[12px] text-[var(--cf-faint)]">
            静态专家前缀对齐自动省流
          </div>
        </div>

        <div className="rounded-[14px] border border-[var(--cf-border)] bg-[var(--cf-card)] p-[18px]">
          <div className="text-[12px] text-[var(--cf-muted)]">
            已精翻网页与本地瞬时命中
          </div>
          <div className="mt-[6px] text-[22px] font-bold text-[var(--cf-teal-ink)]">
            {`${telemetry.pagesTranslated} 页 · ${telemetry.paragraphsTranslated} 段`}
          </div>
          <div className="mt-[4px] text-[12px] text-[var(--cf-faint)]">
            {`本地段落缓存直接命中 ${Math.max(telemetry.cacheHits, cacheStats.hitCount)} 次`}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-12 gap-[20px]">
        {/* 持久化 IndexedDB 段落缓存管理 (5 cols) */}
        <section className="col-span-5 flex flex-col justify-between rounded-[14px] border border-[var(--cf-border)] bg-[var(--cf-card)] p-[20px]">
          <div>
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-[8px]">
                <Database className="h-[17px] w-[17px] text-[var(--cf-teal-ink)]" />
                <h3 className="m-0 text-[15px] font-bold text-[var(--cf-ink)]">
                  持久化段落翻译缓存 (IndexedDB)
                </h3>
              </div>
              <Switch
                checked={settings.cache.enabled}
                onChange={(enabled) =>
                  void onApplySettingsPatch(
                    { cache: { enabled } },
                    enabled ? '已启用本地持久化缓存' : '已暂停本地缓存',
                  )
                }
                data-testid="cf-cache-enabled-toggle"
                ariaLabel="启用本地持久化段落缓存"
              />
            </div>
            <p className="m-0 mt-[6px] text-[12px] leading-[18px] text-[var(--cf-muted)]">
              重新打开或刷新已精翻过的长文时，在 30ms 内以 $0 API 成本直接重绘全部双语段落与内联样式。
            </p>

            <div className="mt-[16px] grid grid-cols-2 gap-[10px]">
              <div className="rounded-[10px] bg-[var(--cf-well)] p-[12px]">
                <div className="text-[12px] text-[var(--cf-muted)]">已缓存段落数</div>
                <div
                  data-testid="cf-cache-entry-count"
                  className="mt-[3px] text-[18px] font-bold text-[var(--cf-ink)]"
                >
                  {`${cacheStats.entryCount} / ${settings.cache.maxEntries}`}
                </div>
              </div>
              <div className="rounded-[10px] bg-[var(--cf-well)] p-[12px]">
                <div className="text-[12px] text-[var(--cf-muted)]">
                  占用空间 · 语境摘要
                </div>
                <div className="mt-[3px] text-[18px] font-bold text-[var(--cf-accent-ink)]">
                  {`${formatCompactBytes(cacheStats.estimatedBytes)} · ${cacheStats.digestCount} 篇`}
                </div>
              </div>
            </div>

            <div className="mt-[12px]">
              <label className="mb-[4px] block text-[12px] text-[var(--cf-muted)]">
                最大缓存段落容量上限 (LRU 自动淘汰)
              </label>
              <select
                value={settings.cache.maxEntries}
                onChange={(e) =>
                  void onApplySettingsPatch(
                    { cache: { maxEntries: Number(e.target.value) } },
                    '已更新缓存容量上限',
                  )
                }
                className="cf-native-select h-[36px] w-full cursor-pointer rounded-[8px] border border-[var(--cf-border-strong)] bg-[var(--cf-well)] px-[10px] text-[12.5px] text-[var(--cf-ink)] focus:outline-none"
              >
                <option value={2000}>2,000 段（轻量）</option>
                <option value={5000}>5,000 段（推荐默认）</option>
                <option value={15000}>15,000 段（深度阅读者）</option>
              </select>
            </div>
          </div>

          <div className="mt-[18px] flex items-center justify-between border-t border-[var(--cf-border)] pt-[14px]">
            <button
              type="button"
              onClick={() => void onRefreshTelemetryAndCache()}
              className="inline-flex cursor-pointer items-center gap-[5px] text-[12px] text-[var(--cf-muted)] hover:text-[var(--cf-ink)]"
            >
              <RefreshCw className="h-[13px] w-[13px]" />
              <span>刷新统计</span>
            </button>

            <button
              type="button"
              data-testid="cf-clear-cache-btn"
              disabled={clearingCache}
              onClick={() => void onClearCache()}
              className="inline-flex h-[34px] cursor-pointer items-center gap-[6px] rounded-[8px] border border-[var(--cf-err-border)] bg-[var(--cf-err-bg)] px-[13px] text-[12.5px] font-semibold text-[var(--cf-err-ink)] hover:opacity-85 disabled:opacity-50"
            >
              <Trash2 className="h-[13.5px] w-[13.5px]" />
              <span>清空本地翻译缓存</span>
            </button>
          </div>
        </section>

        {/* 分模型服务商 Token 与成本明细表 (7 cols) */}
        <section className="col-span-7 flex flex-col justify-between rounded-[14px] border border-[var(--cf-border)] bg-[var(--cf-card)] p-[20px]">
          <div>
            <div className="mb-[14px] flex items-center justify-between">
              <div className="flex items-center gap-[8px]">
                <Layers className="h-[17px] w-[17px] text-[var(--cf-accent-ink)]" />
                <h3 className="m-0 text-[15px] font-bold text-[var(--cf-ink)]">
                  各模型服务 Token 消耗与缓存命中明细
                </h3>
              </div>

              <button
                type="button"
                data-testid="cf-reset-telemetry-btn"
                onClick={() => void onResetTelemetry()}
                className="inline-flex cursor-pointer items-center gap-[5px] rounded-[7px] border border-[var(--cf-border)] bg-[var(--cf-well)] px-[10px] py-[5px] text-[12px] text-[var(--cf-muted)] hover:text-[var(--cf-ink)]"
              >
                <RotateCcw className="h-[12px] w-[12px]" />
                <span>重置用量统计</span>
              </button>
            </div>

            {Object.keys(telemetry.byProvider).length === 0 ? (
              <div className="rounded-[12px] border border-dashed border-[var(--cf-border-strong)] py-[44px] text-center text-[12.5px] text-[var(--cf-faint)]">
                暂无 API 调用记录。开启网页精翻后，此处将实时展示各模型的输入/输出 Token、Prompt Cache 命中率与平均延迟。
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left text-[12.5px]">
                  <thead>
                    <tr className="border-b border-[var(--cf-border)] text-[12px] text-[var(--cf-muted)]">
                      <th className="pb-[8px] font-medium">服务</th>
                      <th className="pb-[8px] font-medium">请求数</th>
                      <th className="pb-[8px] font-medium">输入 / 缓存命中</th>
                      <th className="pb-[8px] font-medium">输出 Token</th>
                      <th className="pb-[8px] font-medium">平均延迟</th>
                      <th className="pb-[8px] text-right font-medium">预估费用</th>
                    </tr>
                  </thead>
                  <tbody>
                    {Object.entries(telemetry.byProvider).map(([pid, stat]) => (
                      <tr
                        key={pid}
                        className="border-b border-[var(--cf-border)] text-[var(--cf-ink-2)]"
                      >
                        <td className="py-[10px] font-semibold text-[var(--cf-ink)]">
                          <div className="flex items-center gap-[7px]">
                            <ProviderBadgeIcon providerId={pid} sizePx={20} />
                            <span>{pid}</span>
                          </div>
                        </td>
                        <td className="py-[10px] font-mono">{stat.requests}</td>
                        <td className="py-[10px] font-mono">
                          {`${formatCompactNumber(stat.inputTokens)} / `}
                          <span className="font-semibold text-[var(--cf-accent-ink)]">
                            {formatCompactNumber(stat.cachedTokens)}
                          </span>
                        </td>
                        <td className="py-[10px] font-mono">
                          {formatCompactNumber(stat.outputTokens)}
                        </td>
                        <td className="py-[10px] font-mono text-[var(--cf-muted)]">
                          {`${Math.round(stat.avgLatencyMs)} ms`}
                        </td>
                        <td className="py-[10px] text-right font-mono font-semibold text-[var(--cf-ok-ink)]">
                          {`$${stat.estimatedCostUsd.toFixed(4)}`}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div className="mt-[18px] flex items-center justify-between border-t border-[var(--cf-border)] pt-[14px] text-[12px] text-[var(--cf-faint)]">
            <span>所有翻译配置、自定义专家与缓存仅存储在当前浏览器本地</span>
            <button
              type="button"
              onClick={() => void onResetAllSettings()}
              className="cursor-pointer text-[var(--cf-muted)] hover:text-[var(--cf-err-ink)]"
            >
              恢复扩展出厂默认设置
            </button>
          </div>
        </section>
      </div>
    </div>
  );
};
