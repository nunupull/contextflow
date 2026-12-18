// ============================================================
// ContextFlow AI 网页精翻 — 毫秒级网页语义骨架抽样器 (< 6ms)
// 提取元数据、JSON-LD、H1-H3 大纲、分层正文抽样、代码/公式密度与 Top-25 候选专名
// ============================================================

import {
  extractTranslatableProseText,
  scanTranslatableBlocks,
  type TranslatableBlock,
} from './block-scanner';
import { isContextFlowOwnElement } from './dom-masker';

export interface PageSemanticSkeleton {
  url: string;
  title: string;
  htmlLang: string;
  metaDescription: string;
  jsonLdTypes: string[];
  headings: string[];
  sampleText: string;
  samples: {
    lead: string;
    anchors: string[];
  };
  codeDensity: number;
  hasMath: boolean;
  candidateTerms: string[];
}

export interface ExtractSkeletonOptions {
  blocks?: ReadonlyArray<Pick<TranslatableBlock, 'plainText' | 'region' | 'tagName'>>;
  targetLang?: string;
}

const SENSITIVE_PARAM_RE =
  /^(?:utm_\w+|fbclid|gclid|msclkid|token|access_token|auth|key|api_key|sig|signature)$/i;

const COMMON_STOP_WORDS = new Set([
  'The',
  'This',
  'That',
  'These',
  'Those',
  'There',
  'Their',
  'They',
  'When',
  'Where',
  'What',
  'Which',
  'While',
  'With',
  'Without',
  'Within',
  'From',
  'Into',
  'Onto',
  'Upon',
  'Over',
  'Under',
  'After',
  'Before',
  'Between',
  'Through',
  'During',
  'However',
  'Therefore',
  'Moreover',
  'Furthermore',
  'Although',
  'Because',
  'Instead',
  'Another',
  'Every',
  'Many',
  'Some',
  'Most',
  'Such',
  'Each',
  'Other',
  'First',
  'Second',
  'Third',
  'Figure',
  'Table',
  'Section',
  'Chapter',
  'Introduction',
  'Conclusion',
  'Abstract',
  'Summary',
  'Read',
  'More',
  'Share',
  'Menu',
  'Home',
  'About',
]);

export function sanitizePageUrl(rawUrl: string): string {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    parsed.hash = '';
    const keys = Array.from(parsed.searchParams.keys());
    for (const k of keys) {
      if (SENSITIVE_PARAM_RE.test(k)) {
        parsed.searchParams.delete(k);
      }
    }
    return parsed.toString();
  } catch {
    return trimmed.split('#')[0] ?? trimmed;
  }
}

function readMetaContent(doc: Document, selectors: ReadonlyArray<string>): string {
  for (const sel of selectors) {
    const el = doc.querySelector?.(sel);
    const val = el?.getAttribute?.('content')?.replace(/\s+/g, ' ').trim();
    if (val) return val;
  }
  return '';
}

function collectJsonLdTypesFromNode(node: unknown, out: Set<string>, depth = 0): void {
  if (!node || depth > 5 || out.size >= 16) return;
  if (Array.isArray(node)) {
    for (const item of node) {
      collectJsonLdTypesFromNode(item, out, depth + 1);
    }
    return;
  }
  if (typeof node !== 'object') return;

  const rec = node as Record<string, unknown>;
  const rawType = rec['@type'];
  if (typeof rawType === 'string' && rawType.trim()) {
    out.add(rawType.trim());
  } else if (Array.isArray(rawType)) {
    for (const t of rawType) {
      if (typeof t === 'string' && t.trim()) {
        out.add(t.trim());
      }
    }
  }

  if (Array.isArray(rec['@graph'])) {
    collectJsonLdTypesFromNode(rec['@graph'], out, depth + 1);
  }
  if (rec.mainEntity) {
    collectJsonLdTypesFromNode(rec.mainEntity, out, depth + 1);
  }
}

function extractJsonLdTypes(doc: Document): string[] {
  const scripts = doc.querySelectorAll?.('script[type="application/ld+json"]');
  if (!scripts || scripts.length === 0) return [];
  const types = new Set<string>();
  const limit = Math.min(scripts.length, 6);

  for (let i = 0; i < limit; i++) {
    const raw = scripts[i]?.textContent?.trim();
    if (!raw || raw.length > 65_536) continue;
    try {
      const parsed = JSON.parse(raw);
      collectJsonLdTypesFromNode(parsed, types);
    } catch {
      // ignore malformed third-party JSON-LD
    }
  }
  return Array.from(types);
}

function findPrimaryContentRoot(doc: Document): ParentNode {
  const preferred = doc.querySelector?.('article, main, [role="main"]');
  if (preferred && (preferred.textContent?.trim().length ?? 0) >= 120) {
    return preferred;
  }
  return doc.body ?? doc.documentElement ?? doc;
}

function extractTopHeadings(doc: Document, mainRoot: ParentNode, maxHeadings = 18): string[] {
  const collectFrom = (root: ParentNode): string[] => {
    const nodes = root.querySelectorAll?.('h1, h2, h3');
    if (!nodes || nodes.length === 0) return [];
    const seen = new Set<string>();
    const list: string[] = [];

    for (let i = 0; i < nodes.length && list.length < maxHeadings; i++) {
      const h = nodes[i];
      if (!h || isContextFlowOwnElement(h)) continue;
      if (h.closest?.('nav, footer, [data-cf-host], [data-cf-injected]')) continue;
      const text =
        extractTranslatableProseText(h) || (h.textContent ?? '').replace(/\s+/g, ' ').trim();
      const cleaned = text.slice(0, 120).trim();
      if (!cleaned || cleaned.length < 2) continue;
      const key = cleaned.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      list.push(cleaned);
    }
    return list;
  };

  const primary = collectFrom(mainRoot);
  if (primary.length > 0 || mainRoot === doc.body) return primary;
  return collectFrom(doc.body ?? doc);
}

function sliceCleanAnchor(
  full: string,
  ratio: number,
  windowLen: number,
  minOffset: number,
): { snippet: string; endOffset: number } {
  const rawStart = Math.max(minOffset, Math.floor(full.length * ratio));
  if (rawStart >= full.length) {
    return { snippet: '', endOffset: full.length };
  }
  let start = rawStart;
  const nextSpace = full.indexOf(' ', rawStart);
  if (nextSpace > rawStart && nextSpace - rawStart <= 24) {
    start = nextSpace + 1;
  }
  let end = Math.min(full.length, start + windowLen);
  if (end < full.length) {
    const lastSpace = full.lastIndexOf(' ', end);
    if (lastSpace > start + 40) {
      end = lastSpace;
    }
  }
  return {
    snippet: full.slice(start, end).trim(),
    endOffset: end,
  };
}

function buildStratifiedSamples(proseTexts: readonly string[]): {
  lead: string;
  anchors: string[];
  sampleText: string;
} {
  const joined = proseTexts.join('\n').trim();
  if (!joined) {
    return { lead: '', anchors: [], sampleText: '' };
  }

  let leadEnd = Math.min(joined.length, 920);
  if (leadEnd < joined.length) {
    const lastSpace = joined.lastIndexOf(' ', leadEnd);
    if (lastSpace > 400) leadEnd = lastSpace;
  }
  const lead = joined.slice(0, leadEnd).trim();
  const anchors: string[] = [];

  if (joined.length > 1100) {
    let cursor = leadEnd + 20;
    for (const ratio of [0.35, 0.65, 0.9]) {
      const { snippet, endOffset } = sliceCleanAnchor(joined, ratio, 260, cursor);
      if (snippet && snippet.length >= 24) {
        anchors.push(snippet);
        cursor = endOffset + 20;
      }
    }
  }

  const sampleText = [lead, ...anchors].filter(Boolean).join('\n---\n');
  return { lead, anchors, sampleText };
}

function computeCodeAndMathSignals(
  doc: Document,
  mainRoot: ParentNode,
  proseCharCount: number,
): { codeDensity: number; hasMath: boolean } {
  const preBlocks = mainRoot.querySelectorAll?.('pre, .monaco-editor, .cm-editor') ?? [];
  let preCodeChars = 0;
  const preLimit = Math.min(preBlocks.length, 40);
  for (let i = 0; i < preLimit; i++) {
    preCodeChars += Math.min(1200, (preBlocks[i]?.textContent ?? '').trim().length);
  }

  const inlineCodes = mainRoot.querySelectorAll?.('code') ?? [];
  let inlineCodeChars = 0;
  let standaloneInlineCount = 0;
  const codeLimit = Math.min(inlineCodes.length, 120);
  for (let i = 0; i < codeLimit; i++) {
    const codeEl = inlineCodes[i];
    if (!codeEl || codeEl.closest?.('pre')) continue;
    standaloneInlineCount++;
    inlineCodeChars += Math.min(80, (codeEl.textContent ?? '').trim().length);
  }

  const effectiveCodeWeight =
    preCodeChars + inlineCodeChars + preBlocks.length * 90 + standaloneInlineCount * 12;
  const totalWeight = Math.max(240, proseCharCount + effectiveCodeWeight);
  const codeDensity =
    effectiveCodeWeight === 0
      ? 0
      : Number(Math.min(1, effectiveCodeWeight / totalWeight).toFixed(4));

  const hasMath = Boolean(
    doc.querySelector?.(
      'math, .katex, mjx-container, .MathJax, .MathJax_Display, script[type*="math/tex"]',
    ),
  );

  return { codeDensity, hasMath };
}

/**
 * 零成本本地确定性高价值候选术语预挖（< 3ms）：
 * 挖掘驼峰技术标识符（useOptimistic）、全大写缩写（EBITDA/CSP）、引号核心概念与高频大写专有名词短语。
 */
export function extractCandidateTermsFromTexts(
  texts: readonly string[],
  options: { title?: string; maxEntries?: number } = {},
): string[] {
  const maxEntries = options.maxEntries ?? 25;
  const scores = new Map<string, { display: string; score: number }>();

  const addTerm = (term: string, weight: number): void => {
    const cleaned = term.replace(/^[\s"'“”‘’()[\]]+|[\s"'“”‘’()[\].,;:!?]+$/g, '').trim();
    if (cleaned.length < 2 || cleaned.length > 42) return;
    if (/^\d+$/.test(cleaned)) return;
    if (COMMON_STOP_WORDS.has(cleaned)) return;
    const key = cleaned.toLowerCase();
    const prev = scores.get(key);
    if (prev) {
      prev.score += weight;
    } else {
      scores.set(key, { display: cleaned, score: weight });
    }
  };

  const scanLine = (line: string, boost: number): void => {
    if (!line) return;

    // 1. 驼峰/带括号标识符 (e.g. useOptimistic, TrustedHTML, ChatGPT, DeepSeek)
    const camelMatches = line.match(/\b[A-Za-z]+[a-z][A-Z][A-Za-z0-9]*(?:\(\))?\b/g);
    if (camelMatches) {
      for (const m of camelMatches) addTerm(m, 3.2 * boost);
    }

    // 2. 全大写专业缩写 (2~8 字符，如 CSP, DOM, EBITDA, LLM, JSON, WASM)
    const acronymMatches = line.match(/\b[A-Z][A-Z0-9-]{1,8}\b/g);
    if (acronymMatches) {
      for (const m of acronymMatches) addTerm(m, 2.4 * boost);
    }

    // 3. 双引号强调的短核心概念（1~3 个词，常见于哲学/学术新概念界定）
    const quotedRe = /[“"]([A-Za-z][A-Za-z-]*(?:\s+[A-Za-z][A-Za-z-]*){0,2})[”"]/g;
    let qm: RegExpExecArray | null;
    while ((qm = quotedRe.exec(line)) !== null) {
      if (qm[1] && qm[1].length >= 4) {
        addTerm(qm[1], 2.2 * boost);
      }
    }

    // 4. 句中连续首字母大写专有名词短语 (e.g. "Berggruen Institute", "Planetary Sapience", "Trusted Types")
    const properPhraseRe = /\b([A-Z][a-z]{2,}(?:\s+(?:of|the|and|for)\s+|\s+)[A-Z][a-z]{2,}(?:\s+[A-Z][a-z]{2,})?)\b/g;
    let pm: RegExpExecArray | null;
    while ((pm = properPhraseRe.exec(line)) !== null) {
      if (pm[1]) addTerm(pm[1], 2.5 * boost);
    }
  };

  if (options.title) {
    scanLine(options.title, 2.0);
  }

  const limit = Math.min(texts.length, 150);
  for (let i = 0; i < limit; i++) {
    scanLine(texts[i], 1.0);
  }

  return Array.from(scores.values())
    .filter((entry) => entry.score >= 2.2)
    .sort((a, b) => b.score - a.score)
    .slice(0, maxEntries)
    .map((entry) => entry.display);
}

export function extractPageSemanticSkeleton(
  doc: Document,
  url?: string,
  options: ExtractSkeletonOptions = {},
): PageSemanticSkeleton {
  const rawUrl = url ?? doc.location?.href ?? '';
  const cleanUrl = sanitizePageUrl(rawUrl);

  const rawTitle =
    doc.title ||
    readMetaContent(doc, ['meta[property="og:title"]', 'meta[name="twitter:title"]']) ||
    (doc.querySelector?.('h1')?.textContent ?? '');
  const title = rawTitle.replace(/\s+/g, ' ').trim().slice(0, 240);

  const htmlLang = (
    doc.documentElement?.getAttribute?.('lang') ||
    doc.documentElement?.getAttribute?.('xml:lang') ||
    ''
  ).trim();

  const metaDescription = readMetaContent(doc, [
    'meta[name="description"]',
    'meta[property="og:description"]',
    'meta[name="twitter:description"]',
  ]).slice(0, 360);

  const jsonLdTypes = extractJsonLdTypes(doc);
  const mainRoot = findPrimaryContentRoot(doc);
  const headings = extractTopHeadings(doc, mainRoot, 18);

  const scannedBlocks =
    options.blocks ??
    scanTranslatableBlocks(doc, { targetLang: options.targetLang ?? 'zh-CN' });

  const mainBlocks = scannedBlocks.filter((b) => b.region === 'main');
  const mainChars = mainBlocks.reduce((sum, b) => sum + b.plainText.length, 0);
  const chosenBlocks = mainChars >= 200 ? mainBlocks : scannedBlocks;

  const proseTexts = chosenBlocks.map((b) => b.plainText).filter(Boolean);
  const totalProseChars = proseTexts.reduce((sum, t) => sum + t.length, 0);
  const { lead, anchors, sampleText } = buildStratifiedSamples(proseTexts);

  const { codeDensity, hasMath } = computeCodeAndMathSignals(doc, mainRoot, totalProseChars);

  const candidateTerms = extractCandidateTermsFromTexts([...headings, ...proseTexts], {
    title,
    maxEntries: 25,
  });

  return {
    url: cleanUrl,
    title,
    htmlLang,
    metaDescription,
    jsonLdTypes,
    headings,
    sampleText,
    samples: {
      lead,
      anchors,
    },
    codeDensity,
    hasMath,
    candidateTerms,
  };
}
