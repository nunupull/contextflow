// ============================================================
// ContextFlow AI 网页精翻 — 双阶段混合 AI 专家自动路由器 (0ms 启发式 + Pre-Flight 语义修正)
// 精准覆盖 Noema 等人文社科杂志、技术文档、学术论文、财经、新闻、社交及自定义通配符规则
// ============================================================

import { BUILTIN_DOMAIN_EXPERTS, normalizeHostname } from '../shared/constants';
import type { BuiltinAiExpertId, CustomAiExpert } from '../shared/types';
import { resolveAiExpert } from './experts';

export interface RouteExpertInput {
  url?: string;
  title?: string;
  metaDescription?: string;
  jsonLdTypes?: readonly string[];
  headings?: readonly string[];
  sampleText?: string;
  codeDensity?: number;
  hasMath?: boolean;
  configuredExpertId?: string;
  customExperts?: readonly CustomAiExpert[];
}

export interface RouteExpertResult {
  expertId: string;
  badge: string;
  name: string;
  confidence: number;
  matchedBy: 'manual' | 'custom-url' | 'domain-rule' | 'dom-signal' | 'lexical' | 'fallback';
}

function escapeRegexSpecials(str: string): string {
  return str.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
}

// 匹配用户自定义 AI 专家的 URL 与域名通配符规则（支持完整 URL、路径前缀、子域名及星号通配）
export function matchUrlPattern(rawUrl: string, rawPattern: string): boolean {
  const urlStr = (rawUrl || '').trim();
  const pattern = (rawPattern || '').trim();
  if (!urlStr || !pattern) return false;

  let parsed: URL | null = null;
  try {
    parsed = new URL(urlStr);
  } catch {
    try {
      parsed = new URL(`https://${urlStr}`);
    } catch {
      parsed = null;
    }
  }

  const lowerUrl = urlStr.toLowerCase();
  const lowerPattern = pattern.toLowerCase();

  // 1. 含协议头（如 https://..., http://..., *://...）
  if (lowerPattern.includes('://')) {
    const regexSource =
      '^' +
      lowerPattern
        .split('*')
        .map((seg) => escapeRegexSpecials(seg))
        .join('.*') +
      '$';
    return new RegExp(regexSource, 'i').test(lowerUrl);
  }

  // 2. 纯路径规则（以 / 开头，非常适合本地测试服务与站内子目录）
  if (lowerPattern.startsWith('/')) {
    const pathname = (parsed?.pathname ?? lowerUrl).toLowerCase();
    const pathWithSearch = parsed
      ? `${parsed.pathname}${parsed.search}`.toLowerCase()
      : lowerUrl;
    if (lowerPattern.includes('*')) {
      const regexSource =
        '^' +
        lowerPattern
          .split('*')
          .map((seg) => escapeRegexSpecials(seg))
          .join('.*');
      const re = new RegExp(regexSource, 'i');
      return re.test(pathname) || re.test(pathWithSearch);
    }
    return pathname.startsWith(lowerPattern) || pathWithSearch.startsWith(lowerPattern);
  }

  const host = parsed ? parsed.hostname.toLowerCase().replace(/^www\./, '') : normalizeHostname(urlStr);
  const rawHost = parsed ? parsed.hostname.toLowerCase() : host;
  const hostWithPortAndPath = parsed
    ? `${parsed.host}${parsed.pathname}`.toLowerCase()
    : lowerUrl;
  const hostAndPath = parsed
    ? `${host}${parsed.pathname}`.toLowerCase()
    : lowerUrl;

  // 3. `*.domain.com` 子域名通配
  if (lowerPattern.startsWith('*.') && !lowerPattern.slice(2).includes('*') && !lowerPattern.includes('/')) {
    const baseDomain = lowerPattern.slice(2).replace(/^www\./, '');
    return host === baseDomain || host.endsWith(`.${baseDomain}`);
  }

  // 4. 含 `*` 的任意主机/路径通配符
  if (lowerPattern.includes('*')) {
    const regexSource =
      '^' +
      lowerPattern
        .split('*')
        .map((seg) => escapeRegexSpecials(seg))
        .join('.*') +
      '$';
    const re = new RegExp(regexSource, 'i');
    return (
      re.test(host) ||
      re.test(rawHost) ||
      re.test(hostAndPath) ||
      re.test(hostWithPortAndPath) ||
      re.test(lowerUrl)
    );
  }

  // 5. `domain.com/subpath`
  if (lowerPattern.includes('/')) {
    const cleanTarget = lowerPattern.replace(/^www\./, '');
    return hostAndPath.startsWith(cleanTarget) || hostWithPortAndPath.startsWith(cleanTarget);
  }

  // 6. 纯域名精确或子域名匹配
  const targetDomain = lowerPattern.replace(/^www\./, '');
  return host === targetDomain || host.endsWith(`.${targetDomain}`);
}

interface DomainRule {
  expertId: Exclude<BuiltinAiExpertId, 'auto' | 'general'>;
  domains: readonly string[];
  pathRegex?: RegExp;
  jsonLdTypes?: readonly string[];
  keywords: readonly RegExp[];
}

const DOMAIN_ROUTING_RULES: readonly DomainRule[] = [
  {
    expertId: 'humanities-essay',
    domains: [
      'noemamag.com',
      'aeon.co',
      'theatlantic.com',
      'newyorker.com',
      'nybooks.com',
      'lrb.co.uk',
      'bostonreview.net',
      'hedgehogreview.com',
      'publicbooks.org',
      'plato.stanford.edu',
      'iep.utm.edu',
      'nplusonemag.com',
      'harpers.org',
      'palladiummag.com',
      'asteriskmag.com',
      'worksinprogress.co',
      'emergencemagazine.org',
      'psyche.co',
    ],
    pathRegex:
      /(?:^|\/|[-_])(noema|aeon|humanities|essay|philosophy|ontology|anthropocene|civilization|sociology)(?:$|\/|[-_.])/i,
    keywords: [
      /\b(ontology|ontological|epistemology|epistemological|phenomenology|metaphysics|teleology|hermeneutics)\b/i,
      /\b(anthropocene|technosphere|planetary|civilization|modernity|enlightenment|humanism|posthuman)\b/i,
      /\b(philosophical|philosopher|dialectic|existential|consciousness|subjectivity|social\s+contract)\b/i,
      /\b(noema\s+magazine|cultural\s+criticism|intellectual\s+history|political\s+philosophy)\b/i,
    ],
  },
  {
    expertId: 'tech-code',
    domains: [
      'github.com',
      'gitlab.com',
      'stackoverflow.com',
      'stackexchange.com',
      'developer.mozilla.org',
      'npmjs.com',
      'crates.io',
      'pypi.org',
      'pkg.go.dev',
      'huggingface.co',
      'news.ycombinator.com',
      'dev.to',
      'hashnode.com',
      'react.dev',
      'nextjs.org',
      'typescriptlang.org',
      'vuejs.org',
      'svelte.dev',
      'rust-lang.org',
      'kubernetes.io',
      'docker.com',
      'web.dev',
      'w3.org',
      'whatwg.org',
      'vercel.com',
      'cloudflare.com',
    ],
    pathRegex:
      /(?:^|\/|[-_])(tech-docs|api-reference|sdk|programming|developer|engineering|compiler|trusted-types)(?:$|\/|[-_.])/i,
    jsonLdTypes: ['TechArticle', 'APIReference', 'SoftwareSourceCode', 'SoftwareApplication'],
    keywords: [
      /\b(typescript|javascript|python|rust|golang|kubernetes|docker|graphql|webassembly|wasm)\b/i,
      /\b(useOptimistic|useEffect|useState|hydration|virtual\s+dom|content-security-policy|trusted\s+types)\b/i,
      /\b(compiler|runtime|mutex|spinlock|microservice|api\s+endpoint|pull\s+request|git\s+commit|cli)\b/i,
      /\b(latency|throughput|concurrency|serialization| memory\s+safety|garbage\s+collection)\b/i,
    ],
  },
  {
    expertId: 'academic',
    domains: [
      'arxiv.org',
      'ar5iv.labs.arxiv.org',
      'openreview.net',
      'nature.com',
      'science.org',
      'ieee.org',
      'acm.org',
      'springer.com',
      'sciencedirect.com',
      'wiley.com',
      'jstor.org',
      'biorxiv.org',
      'medrxiv.org',
      'pnas.org',
      'cell.com',
      'aclanthology.org',
      'semanticscholar.org',
      'researchgate.net',
    ],
    pathRegex: /(?:^|\/|[-_])(arxiv|paper|preprint|scholarly|abstract|proceedings)(?:$|\/|[-_.])/i,
    jsonLdTypes: ['ScholarlyArticle'],
    keywords: [
      /\b(abstract|et\s+al\.|theorem|lemma|corollary|ablation\s+study|methodology)\b/i,
      /\b(statistically\s+significant|confidence\s+interval|95%\s*CI|p\s*<\s*0\.0[15]|arxiv:\d{4}\.)\b/i,
      /\b(empirical\s+evaluation|state-of-the-art|sota|peer-reviewed|supplementary\s+material)\b/i,
    ],
  },
  {
    expertId: 'finance',
    domains: [
      'bloomberg.com',
      'wsj.com',
      'ft.com',
      'economist.com',
      'cnbc.com',
      'marketwatch.com',
      'seekingalpha.com',
      'investopedia.com',
      'barrons.com',
      'forbes.com',
      'fortune.com',
      'morningstar.com',
      'hbr.org',
    ],
    pathRegex: /(?:^|\/|[-_])(markets|finance|earnings|macroeconomics|equities)(?:$|\/|[-_.])/i,
    keywords: [
      /\b(ebitda|yield\s+curve|basis\s+points|\bbps\b|hawkish|dovish|federal\s+reserve|central\s+bank)\b/i,
      /\b(balance\s+sheet|free\s+cash\s+flow|earnings\s+per\s+share|valuation|dividend|fiscal\s+quarter)\b/i,
      /\b(yoy|qoq|sec\s+10-[kq]|treasury\s+bonds|inflation|monetary\s+policy)\b/i,
    ],
  },
  {
    expertId: 'social-x',
    domains: [
      'x.com',
      'twitter.com',
      'reddit.com',
      'threads.net',
      'bsky.app',
      'mastodon.social',
      'quora.com',
    ],
    jsonLdTypes: ['SocialMediaPosting', 'DiscussionForumPosting'],
    keywords: [
      /\b(subreddit|upvote|downvote|retweet|shitpost|tl;dr|aita|eli5)\b/i,
    ],
  },
  {
    expertId: 'medical',
    domains: [
      'ncbi.nlm.nih.gov',
      'mayoclinic.org',
      'webmd.com',
      'thelancet.com',
      'nejm.org',
      'bmj.com',
      'jamanetwork.com',
      'who.int',
      'cdc.gov',
      'fda.gov',
      'healthline.com',
    ],
    jsonLdTypes: ['MedicalWebPage', 'MedicalScholarlyArticle'],
    keywords: [
      /\b(clinical\s+trial|placebo|randomized|pathophysiology|pharmacokinetics|contraindications|dosage)\b/i,
      /\b(cardiovascular|oncology|immunotherapy|cohort\s+study|adverse\s+events|prognosis)\b/i,
    ],
  },
  {
    expertId: 'legal',
    domains: [
      'law.cornell.edu',
      'law.com',
      'law360.com',
      'justia.com',
      'supremecourt.gov',
      'eur-lex.europa.eu',
    ],
    pathRegex: /\/(terms-of-service|terms-and-conditions|privacy-policy|legal-notice|eula)(?:\/|$|\.)/i,
    keywords: [
      /\b(pursuant\s+to|herein|thereof|indemnify|hold\s+harmless|limitation\s+of\s+liability)\b/i,
      /\b(arbitration|governing\s+law|jurisdiction|breach\s+of\s+contract|intellectual\s+property)\b/i,
    ],
  },
  {
    expertId: 'news',
    domains: [
      'nytimes.com',
      'bbc.com',
      'bbc.co.uk',
      'reuters.com',
      'apnews.com',
      'theguardian.com',
      'washingtonpost.com',
      'cnn.com',
      'aljazeera.com',
      'politico.com',
      'axios.com',
      'npr.org',
      'dw.com',
      'france24.com',
      'lemonde.fr',
      'nhk.or.jp',
    ],
    jsonLdTypes: ['NewsArticle', 'ReportageNewsArticle'],
    keywords: [
      /\b(associated\s+press|reuters|white\s+house|prime\s+minister|foreign\s+ministry|spokesperson\s+said)\b/i,
    ],
  },
  {
    expertId: 'literature',
    domains: [
      'archiveofourown.org',
      'gutenberg.org',
      'wattpad.com',
      'royalroad.com',
      'fanfiction.net',
      'goodreads.com',
      'poetryfoundation.org',
    ],
    keywords: [
      /\b(chapter\s+\d+|prologue|epilogue|whispered|murmured|shivered)\b/i,
    ],
  },
  {
    expertId: 'ecommerce',
    domains: [
      'amazon.com',
      'amazon.co.jp',
      'amazon.co.uk',
      'ebay.com',
      'etsy.com',
      'shopify.com',
      'walmart.com',
      'bestbuy.com',
      'aliexpress.com',
    ],
    jsonLdTypes: ['Product'],
    keywords: [
      /\b(add\s+to\s+cart|free\s+shipping|verified\s+purchase|customer\s+reviews|warranty|specifications)\b/i,
    ],
  },
  {
    expertId: 'gaming',
    domains: [
      'store.steampowered.com',
      'steamcommunity.com',
      'ign.com',
      'gamespot.com',
      'kotaku.com',
      'polygon.com',
      'pcgamer.com',
      'eurogamer.net',
      'itch.io',
    ],
    keywords: [
      /\b(gameplay|roguelike| boss\s+fight|framerate|fps|dlc|patch\s+notes|multiplayer|hitbox)\b/i,
    ],
  },
  {
    expertId: 'design-product',
    domains: [
      'figma.com',
      'nngroup.com',
      'smashingmagazine.com',
      'alistapart.com',
      'dezeen.com',
      'archdaily.com',
      'dribbble.com',
      'behance.net',
      'producthunt.com',
    ],
    keywords: [
      /\b(design\s+system|design\s+tokens|typography|affordance|user\s+experience|wireframe|prototyping)\b/i,
    ],
  },
  {
    expertId: 'web3-crypto',
    domains: [
      'coindesk.com',
      'cointelegraph.com',
      'decrypt.co',
      'theblock.co',
      'ethereum.org',
      'solana.com',
      'defillama.com',
    ],
    keywords: [
      /\b(blockchain|smart\s+contract|zk-rollup|liquidity\s+pool|staking|defi|tokenomics|on-chain)\b/i,
    ],
  },
];

/**
 * 阶段 1：0ms 客户端确定性多维启发式专家路由器（零 API 延迟）
 */
export function routeExpertHeuristic(input: RouteExpertInput): RouteExpertResult {
  const customExperts = input.customExperts ?? [];
  const configured = (input.configuredExpertId || 'auto').trim();

  // 1. 用户显式手动锁定专家
  if (configured && configured !== 'auto') {
    const resolved = resolveAiExpert(configured, customExperts);
    return {
      expertId: resolved.id,
      badge: resolved.badge,
      name: resolved.name,
      confidence: 1,
      matchedBy: 'manual',
    };
  }

  const rawUrl = (input.url || '').trim();

  // 2. 用户自定义 AI 专家 URL 通配符规则优先仲裁
  if (rawUrl && customExperts.length > 0) {
    for (const custom of customExperts) {
      if (!custom.urlPatterns || custom.urlPatterns.length === 0) continue;
      for (const pattern of custom.urlPatterns) {
        if (matchUrlPattern(rawUrl, pattern)) {
          return {
            expertId: custom.id,
            badge: custom.badge || custom.name.slice(0, 8),
            name: custom.name,
            confidence: 0.98,
            matchedBy: 'custom-url',
          };
        }
      }
    }
  }

  let hostname = '';
  let pathname = '';
  if (rawUrl) {
    try {
      const parsed = new URL(rawUrl);
      hostname = parsed.hostname.toLowerCase().replace(/^www\./, '');
      pathname = parsed.pathname;
    } catch {
      hostname = normalizeHostname(rawUrl);
      pathname = rawUrl;
    }
  }

  // 3. `docs.*` / `developer.*` 技术子域名强特征
  if (/^(?:docs|developer|developers|api|dev)\./i.test(hostname)) {
    const tech = resolveAiExpert('tech-code', customExperts);
    return {
      expertId: tech.id,
      badge: tech.badge,
      name: tech.name,
      confidence: 0.9,
      matchedBy: 'domain-rule',
    };
  }

  // 4. 内置域名与 URL 路径强规则匹配
  for (const rule of DOMAIN_ROUTING_RULES) {
    if (hostname) {
      const domainHit = rule.domains.some(
        (d) => hostname === d || hostname.endsWith(`.${d}`),
      );
      if (domainHit) {
        const meta = resolveAiExpert(rule.expertId, customExperts);
        return {
          expertId: meta.id,
          badge: meta.badge,
          name: meta.name,
          confidence: 0.94,
          matchedBy: 'domain-rule',
        };
      }
    }
    if (pathname && rule.pathRegex && rule.pathRegex.test(pathname)) {
      const meta = resolveAiExpert(rule.expertId, customExperts);
      return {
        expertId: meta.id,
        badge: meta.badge,
        name: meta.name,
        confidence: 0.89,
        matchedBy: 'domain-rule',
      };
    }
  }

  // 5. Substack / Medium 等泛内容平台 + 本地页面：综合 JSON-LD、DOM 代码/公式密度与词法打分
  const scores = new Map<string, { score: number; reason: RouteExpertResult['matchedBy'] }>();
  const bump = (id: string, delta: number, reason: RouteExpertResult['matchedBy']): void => {
    const prev = scores.get(id);
    if (!prev) {
      scores.set(id, { score: delta, reason });
    } else {
      scores.set(id, {
        score: prev.score + delta,
        reason: delta >= 0.45 ? reason : prev.reason,
      });
    }
  };

  const jsonLdSet = new Set((input.jsonLdTypes ?? []).map((t) => t.trim()));
  for (const rule of DOMAIN_ROUTING_RULES) {
    if (rule.jsonLdTypes?.some((t) => jsonLdSet.has(t))) {
      bump(rule.expertId, 0.65, 'dom-signal');
    }
  }

  const codeDensity = input.codeDensity ?? 0;
  if (codeDensity >= 0.08) {
    bump('tech-code', 0.78, 'dom-signal');
  } else if (codeDensity >= 0.03) {
    bump('tech-code', 0.46, 'dom-signal');
  }

  if (input.hasMath) {
    bump('academic', 0.35, 'dom-signal');
  }

  // Substack 长随笔轻度偏向人文社科，除非正文明显是代码或财经
  if (hostname.endsWith('substack.com')) {
    bump('humanities-essay', 0.28, 'domain-rule');
  }

  const combinedText = [
    input.title ?? '',
    input.metaDescription ?? '',
    ...(input.headings ?? []).slice(0, 12),
    (input.sampleText ?? '').slice(0, 2400),
  ]
    .filter(Boolean)
    .join('\n');

  if (combinedText) {
    for (const rule of DOMAIN_ROUTING_RULES) {
      let hits = 0;
      for (const kw of rule.keywords) {
        const globalRe = new RegExp(kw.source, 'gi');
        const matches = combinedText.match(globalRe);
        if (matches) {
          hits += Math.min(3, matches.length);
        }
      }
      if (hits > 0) {
        bump(rule.expertId, Math.min(0.85, 0.24 * hits), 'lexical');
      }
    }
  }

  let bestId = 'general';
  let bestScore = 0;
  let bestReason: RouteExpertResult['matchedBy'] = 'fallback';

  for (const [id, entry] of scores) {
    if (entry.score > bestScore) {
      bestScore = entry.score;
      bestId = id;
      bestReason = entry.reason;
    }
  }

  if (bestScore >= 0.42) {
    const meta = resolveAiExpert(bestId, customExperts);
    return {
      expertId: meta.id,
      badge: meta.badge,
      name: meta.name,
      confidence: Number(Math.min(0.92, 0.45 + bestScore * 0.45).toFixed(2)),
      matchedBy: bestReason,
    };
  }

  const general = resolveAiExpert('general', customExperts);
  return {
    expertId: general.id,
    badge: general.badge,
    name: general.name,
    confidence: 0.5,
    matchedBy: 'fallback',
  };
}

/** 校验 Pre-Flight LLM 返回的 expertId 是否在合法专家集合内 */
export function isValidRoutableExpertId(
  expertId: string,
  customExperts: readonly CustomAiExpert[] = [],
): boolean {
  if (!expertId || expertId === 'auto') return false;
  if (BUILTIN_DOMAIN_EXPERTS.some((item) => item.id === expertId)) return true;
  return customExperts.some((item) => item.id === expertId);
}
