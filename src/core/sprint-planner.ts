// ============================================================
// ContextFlow AI 网页精翻 — 首屏并行冲刺与自适应分批调度纯函数
// ============================================================

import type { GlossaryEntry, SemanticDigest } from '../shared/types';

export interface SprintSourceItem {
  id: string;
  plainText: string;
}

/**
 * 自适应批次大小计算：
 * - 微标签面板（连续短文本均长 <= 36 字符）：打包 16~20 项单次直出；
 * - 正文长文：采用 3 -> 5 -> baseBatchSize 阶梯扩容，最小化首屏出字耗时并保留后续批次 Prefix Cache 吞吐。
 */
export function computeAdaptiveBatchStep(
  entries: ReadonlyArray<{ maskedText: string }>,
  cursor: number,
  batchIndex: number,
  baseBatchSize: number,
): number {
  const probe = entries.slice(cursor, cursor + 20);
  const avgLen =
    probe.reduce((sum, item) => sum + item.maskedText.length, 0) / Math.max(1, probe.length);
  if (avgLen <= 36) {
    return Math.min(20, Math.max(baseBatchSize, 16));
  }
  if (batchIndex === 0) {
    return Math.min(3, baseBatchSize);
  }
  if (batchIndex === 1) {
    return Math.min(5, baseBatchSize);
  }
  return baseBatchSize;
}

function escapeRegExpLiteral(raw: string): string {
  return raw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function textMentionsGlossaryTerm(plainText: string, term: string): boolean {
  const needle = term.trim();
  if (!needle) return false;
  if (/^[A-Za-z0-9][A-Za-z0-9\s\-_()/]*[A-Za-z0-9)]$/.test(needle)) {
    const re = new RegExp(`\\b${escapeRegExpLiteral(needle)}\\b`, 'i');
    return re.test(plainText);
  }
  return plainText.toLowerCase().includes(needle.toLowerCase());
}

/**
 * 校验首屏并行冲刺段落是否与刚到达的 Pre-Flight 全文摘要存在专家切换或新锁词冲突。
 * 返回需要按真实 digest 原地精翻覆盖的段落 id 集合；未命中的段落可直接回填 IndexedDB 缓存。
 */
export function findSprintReconcileIds(params: {
  sprintItems: readonly SprintSourceItem[];
  heuristicExpertId: string;
  digest: SemanticDigest;
  customGlossary?: readonly GlossaryEntry[];
}): Set<string> {
  const conflicts = new Set<string>();
  if (params.sprintItems.length === 0 || params.digest.generatedBy !== 'llm') {
    return conflicts;
  }

  if (params.digest.expertId && params.digest.expertId !== params.heuristicExpertId) {
    for (const item of params.sprintItems) {
      conflicts.add(item.id);
    }
    return conflicts;
  }

  const customSources = new Set(
    (params.customGlossary ?? []).map((g) => g.source.trim().toLowerCase()).filter(Boolean),
  );
  const discoveredTerms = (params.digest.glossary ?? []).filter((g) => {
    const src = g.source?.trim();
    if (!src || src.length < 2) return false;
    return !customSources.has(src.toLowerCase());
  });

  if (discoveredTerms.length === 0) {
    return conflicts;
  }

  for (const item of params.sprintItems) {
    for (const term of discoveredTerms) {
      if (textMentionsGlossaryTerm(item.plainText, term.source)) {
        conflicts.add(item.id);
        break;
      }
    }
  }

  return conflicts;
}
