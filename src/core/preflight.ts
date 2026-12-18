// ============================================================
// ContextFlow AI 网页精翻 — 全页语境预分析引擎 (Full-Page Semantic Pre-Flight)
// 1 次轻量 JSON 调用同时完成：AI 专家语义复核 + 全文核心主旨浓缩 + 高歧义专名术语锁定
// ============================================================

import { ProviderError, isAbortLike } from '../providers/errors';
import {
  BUILTIN_DOMAIN_EXPERTS,
  getLanguageLabel,
  normalizeLanguageCode,
} from '../shared/constants';
import type {
  CustomAiExpert,
  GlossaryEntry,
  LlmChatResult,
  LlmProviderAdapter,
  SemanticDigest,
} from '../shared/types';
import { resolveAiExpert } from './experts';
import { isValidRoutableExpertId, routeExpertHeuristic } from './router';
import { detectScriptLanguageHint, extractJsonObject } from './text';

export interface WebpagePreflightInput {
  url: string;
  title: string;
  htmlLang?: string;
  metaDescription?: string;
  jsonLdTypes?: readonly string[];
  headings?: readonly string[];
  sampleText: string;
  candidateTerms?: readonly string[];
  codeDensity?: number;
  hasMath?: boolean;
  sourceLang?: string;
  targetLang: string;
  refineEnabled: boolean;
  configuredExpertId: string;
  customExperts?: readonly CustomAiExpert[];
  customGlossary?: readonly GlossaryEntry[];
}

export interface WebpagePreflightOutput {
  digest: SemanticDigest;
  usage?: Pick<LlmChatResult, 'inputTokens' | 'outputTokens' | 'cachedTokens' | 'latencyMs'>;
}

interface RawPreflightLlmJson {
  expertId?: string;
  confidence?: number;
  domainBadge?: string;
  globalSummary?: string;
  styleRegister?: string;
  detectedSourceLang?: string;
  glossary?: Array<{
    source?: string;
    target?: string;
    keepOriginal?: boolean;
    note?: string;
  }>;
}

function mergeGlossaries(
  userGlossary: readonly GlossaryEntry[],
  autoGlossary: readonly GlossaryEntry[],
  maxTotal = 28,
): GlossaryEntry[] {
  const seen = new Set<string>();
  const merged: GlossaryEntry[] = [];

  for (const item of userGlossary) {
    const src = item.source.trim();
    if (!src) continue;
    const key = src.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push({
      source: src,
      target: item.keepOriginal ? src : item.target.trim() || src,
      keepOriginal: Boolean(item.keepOriginal) || src === item.target.trim(),
      ...(item.note ? { note: item.note } : {}),
    });
  }

  for (const item of autoGlossary) {
    if (merged.length >= maxTotal) break;
    const src = item.source.trim();
    if (!src) continue;
    const key = src.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const keep = Boolean(item.keepOriginal) || src === item.target.trim();
    merged.push({
      source: src,
      target: keep ? src : item.target.trim() || src,
      keepOriginal: keep,
      autoExtracted: true,
      ...(item.note ? { note: item.note } : {}),
    });
  }

  return merged;
}

export function buildHeuristicDigest(input: WebpagePreflightInput): SemanticDigest {
  const customExperts = input.customExperts ?? [];
  const route = routeExpertHeuristic({
    url: input.url,
    title: input.title,
    metaDescription: input.metaDescription,
    jsonLdTypes: input.jsonLdTypes,
    headings: input.headings,
    sampleText: input.sampleText,
    codeDensity: input.codeDensity,
    hasMath: input.hasMath,
    configuredExpertId: input.configuredExpertId,
    customExperts,
  });

  const detectedLang =
    input.sourceLang && input.sourceLang !== 'auto'
      ? normalizeLanguageCode(input.sourceLang)
      : detectScriptLanguageHint(input.sampleText) ||
        (input.htmlLang ? normalizeLanguageCode(input.htmlLang) : 'en');

  const summaryParts = [
    input.title ? `《${input.title}》` : '',
    input.metaDescription ? input.metaDescription.slice(0, 140) : '',
  ].filter(Boolean);

  return {
    expertId: route.expertId,
    domainBadge: route.badge,
    confidence: route.confidence,
    globalSummary:
      summaryParts.join(' — ') ||
      (input.sampleText ? input.sampleText.slice(0, 140) : '网页双语对照翻译文档'),
    styleRegister: `${route.badge}语域，准确自然`,
    detectedSourceLang: detectedLang,
    glossary: mergeGlossaries(input.customGlossary ?? [], []),
    generatedBy: 'heuristic',
    createdAt: Date.now(),
  };
}

function buildPreflightPromptMessages(
  input: WebpagePreflightInput,
  heuristicExpertId: string,
): Array<{ role: 'system' | 'user'; content: string }> {
  const targetLabel = getLanguageLabel(input.targetLang);
  const expertCatalog = [
    ...BUILTIN_DOMAIN_EXPERTS.map((e) => `${e.id} (${e.badge})`),
    ...(input.customExperts ?? []).map((c) => `${c.id} (${c.badge})`),
  ].join(', ');

  const systemPrompt = [
    'You are ContextFlow Pre-Flight Semantic Analyzer for publication-grade webpage translation.',
    `Analyze the webpage skeleton and output ONLY a valid JSON object preparing full-page context for translating into ${targetLabel} (${input.targetLang}).`,
    '',
    'JSON Schema:',
    '{',
    `  "expertId": "best matching expert ID from [${expertCatalog}]",`,
    '  "confidence": 0.0 to 1.0,',
    `  "globalSummary": "2-3 concise sentences (<= 110 words, written in ${targetLabel}) summarizing core thesis, domain context, and author stance",`,
    `  "styleRegister": "1 short phrase in ${targetLabel} specifying tone & register",`,
    '  "detectedSourceLang": "BCP-47 source language code such as en, ja, fr, de, es",',
    '  "glossary": [',
    '    { "source": "exact source term", "target": "locked translation in target language (or identical to source if keepOriginal)", "keepOriginal": false }',
    '  ]',
    '}',
    '',
    'Rules for glossary (MAX 18 entries):',
    '1. ONLY include polysemous domain concepts, proper nouns, person/institution names, recurring philosophical/technical terms, or code/API identifiers.',
    '2. Set "keepOriginal": true (and target === source) for code APIs, function/hook names, CLI flags, ticker symbols, and untranslatable framework names.',
    '3. NEVER include trivial everyday words.',
  ].join('\n');

  const userLines: string[] = [
    `URL: ${input.url || 'unknown'}`,
    `Title: ${input.title || 'Untitled'}`,
    `Heuristic Expert Hint: ${heuristicExpertId}`,
  ];
  if (input.htmlLang) userLines.push(`HTML Lang: ${input.htmlLang}`);
  if (input.metaDescription) userLines.push(`Meta Description: ${input.metaDescription}`);
  if (input.jsonLdTypes && input.jsonLdTypes.length > 0) {
    userLines.push(`JSON-LD Types: ${input.jsonLdTypes.join(', ')}`);
  }
  if (typeof input.codeDensity === 'number' && input.codeDensity > 0) {
    userLines.push(`Code Density: ${input.codeDensity}`);
  }
  if (input.hasMath) {
    userLines.push('Contains Math Formulas: true');
  }
  if (input.headings && input.headings.length > 0) {
    userLines.push(`Outline Headings:\n- ${input.headings.slice(0, 12).join('\n- ')}`);
  }
  if (input.candidateTerms && input.candidateTerms.length > 0) {
    userLines.push(`Candidate Terms Found in Page: ${input.candidateTerms.slice(0, 22).join(', ')}`);
  }
  userLines.push(`Content Sample:\n${(input.sampleText || '').slice(0, 1800)}`);

  return [
    { role: 'system', content: systemPrompt },
    { role: 'user', content: userLines.join('\n') },
  ];
}

/**
 * 执行网页全文语境预分析（Pre-Flight Semantic Digest）。
 * - 当 `refineEnabled === false` 时：0 API 请求，直接返回 0ms 启发式路由结果；
 * - 当 `refineEnabled === true` 时：调用 BYOK LLM 提取全局主旨摘要、精确专家路由与锁定术语表；
 * - 若 API Key 无效（401/403）或未配置，立即向上抛出 ProviderError 以便前端精准提示！
 */
export async function runWebpagePreflight(
  adapter: LlmProviderAdapter,
  input: WebpagePreflightInput,
  signal?: AbortSignal,
): Promise<WebpagePreflightOutput> {
  const customExperts = input.customExperts ?? [];
  const heuristicDigest = buildHeuristicDigest(input);

  if (!input.refineEnabled || (!input.sampleText.trim() && !input.title.trim())) {
    return { digest: heuristicDigest };
  }

  const route = routeExpertHeuristic({
    url: input.url,
    title: input.title,
    metaDescription: input.metaDescription,
    jsonLdTypes: input.jsonLdTypes,
    headings: input.headings,
    sampleText: input.sampleText,
    codeDensity: input.codeDensity,
    hasMath: input.hasMath,
    configuredExpertId: input.configuredExpertId,
    customExperts,
  });

  const messages = buildPreflightPromptMessages(input, route.expertId);

  let llmRes: LlmChatResult;
  try {
    llmRes = await adapter.chat({
      messages,
      temperature: 0.1,
      maxTokens: 650,
      jsonMode: true,
      signal,
    });
  } catch (err) {
    if (isAbortLike(err)) throw err;
    if (
      err instanceof ProviderError &&
      (err.code === 'LLM_NOT_CONFIGURED' || err.code === 'LLM_AUTH_FAILED')
    ) {
      throw err;
    }
    throw err;
  }

  const parsed = extractJsonObject<RawPreflightLlmJson>(llmRes.content);
  if (!parsed) {
    return {
      digest: heuristicDigest,
      usage: {
        inputTokens: llmRes.inputTokens,
        outputTokens: llmRes.outputTokens,
        cachedTokens: llmRes.cachedTokens,
        latencyMs: llmRes.latencyMs,
      },
    };
  }

  // 仲裁最终生效专家：
  // 1) 手动锁定或命中用户自定义 URL 规则 -> 100% 尊重用户规则；
  // 2) 命中高置信度内置专有域名规则（如 noemamag.com -> 人文社科、github.com -> 编程技术）-> 保持高确定性域名专家；
  // 3) 泛域名（Medium/Substack/未知站点）-> 采纳 Pre-Flight LLM 基于正文语义识别出的领域专家！
  let finalExpertId = route.expertId;
  const llmConfidence =
    typeof parsed.confidence === 'number' && Number.isFinite(parsed.confidence)
      ? Math.max(0, Math.min(1, parsed.confidence))
      : 0.8;

  if (route.matchedBy !== 'manual' && route.matchedBy !== 'custom-url') {
    const isStrongDedicatedDomain =
      route.matchedBy === 'domain-rule' && route.confidence >= 0.88;
    if (
      !isStrongDedicatedDomain &&
      typeof parsed.expertId === 'string' &&
      isValidRoutableExpertId(parsed.expertId.trim(), customExperts) &&
      llmConfidence >= 0.6
    ) {
      finalExpertId = parsed.expertId.trim();
    }
  }

  const resolvedExpert = resolveAiExpert(finalExpertId, customExperts);

  const autoGlossary: GlossaryEntry[] = [];
  if (Array.isArray(parsed.glossary)) {
    for (const rawItem of parsed.glossary) {
      if (!rawItem || typeof rawItem !== 'object') continue;
      const src = typeof rawItem.source === 'string' ? rawItem.source.trim() : '';
      const trg = typeof rawItem.target === 'string' ? rawItem.target.trim() : '';
      if (!src) continue;
      const keep = Boolean(rawItem.keepOriginal) || (trg.length > 0 && src === trg);
      autoGlossary.push({
        source: src,
        target: keep ? src : trg || src,
        keepOriginal: keep,
        autoExtracted: true,
        ...(typeof rawItem.note === 'string' && rawItem.note.trim()
          ? { note: rawItem.note.trim() }
          : {}),
      });
    }
  }

  const mergedGlossary = mergeGlossaries(input.customGlossary ?? [], autoGlossary);

  const digest: SemanticDigest = {
    expertId: resolvedExpert.id,
    domainBadge: resolvedExpert.badge,
    confidence: Math.max(route.confidence, llmConfidence),
    globalSummary:
      typeof parsed.globalSummary === 'string' && parsed.globalSummary.trim()
        ? parsed.globalSummary.trim().slice(0, 360)
        : heuristicDigest.globalSummary,
    styleRegister:
      typeof parsed.styleRegister === 'string' && parsed.styleRegister.trim()
        ? parsed.styleRegister.trim().slice(0, 120)
        : `${resolvedExpert.badge}语域，严谨自然`,
    detectedSourceLang:
      typeof parsed.detectedSourceLang === 'string' && parsed.detectedSourceLang.trim()
        ? normalizeLanguageCode(parsed.detectedSourceLang)
        : heuristicDigest.detectedSourceLang,
    glossary: mergedGlossary,
    generatedBy: 'llm',
    createdAt: Date.now(),
  };

  return {
    digest,
    usage: {
      inputTokens: llmRes.inputTokens,
      outputTokens: llmRes.outputTokens,
      cachedTokens: llmRes.cachedTokens,
      latencyMs: llmRes.latencyMs,
    },
  };
}
