import { describe, expect, it } from 'vitest';
import {
  BUILTIN_DOMAIN_EXPERTS,
  BUILTIN_EXPERT_OPTIONS,
  PRESET_LLM_PROFILES,
  SOURCE_LANGUAGES,
  TARGET_LANGUAGES,
  isDomainInList,
  isLlmProfileConfigured,
  isRtlLanguage,
  normalizeLanguageCode,
} from '../../src/shared/constants';
import {
  formatExpertSelectDisplay,
  matchUrlPattern,
  resolveAiExpert,
  routeExpertHeuristic,
} from '../../src/core';

describe('Global 34/35 language matrix, BYOK presets & 18+ AI Experts', () => {
  it('exposes 34 target languages and 35 source languages with RTL flags', () => {
    expect(TARGET_LANGUAGES.length).toBe(34);
    expect(SOURCE_LANGUAGES.length).toBe(35);
    expect(SOURCE_LANGUAGES[0].code).toBe('auto');

    expect(isRtlLanguage('ar')).toBe(true);
    expect(isRtlLanguage('fa')).toBe(true);
    expect(isRtlLanguage('he')).toBe(true);
    expect(isRtlLanguage('iw')).toBe(true);
    expect(isRtlLanguage('zh-CN')).toBe(false);
    expect(isRtlLanguage('en')).toBe(false);

    expect(normalizeLanguageCode('zh-Hant-HK')).toBe('zh-TW');
    expect(normalizeLanguageCode('zh_CN')).toBe('zh-CN');
    expect(normalizeLanguageCode('fil')).toBe('tl');
    expect(normalizeLanguageCode('jpn')).toBe('ja');
  });

  it('validates 8 BYOK LLM preset profiles with zero hardcoded keys', () => {
    expect(PRESET_LLM_PROFILES.length).toBe(8);
    for (const profile of PRESET_LLM_PROFILES) {
      expect(profile.apiKey).toBe('');
    }

    const deepseek = PRESET_LLM_PROFILES.find((p) => p.id === 'deepseek')!;
    expect(isLlmProfileConfigured(deepseek)).toBe(false);
    expect(isLlmProfileConfigured({ ...deepseek, apiKey: 'mock-deepseek-token' })).toBe(true);

    // Local Ollama requires no API key
    const ollama = PRESET_LLM_PROFILES.find((p) => p.id === 'ollama')!;
    expect(isLlmProfileConfigured(ollama)).toBe(true);
  });

  it('exposes auto + 18 concrete domain/style experts including humanities-essay', () => {
    expect(BUILTIN_DOMAIN_EXPERTS.length).toBe(18);
    expect(BUILTIN_EXPERT_OPTIONS.length).toBe(19);
    expect(BUILTIN_EXPERT_OPTIONS.some((e) => e.id === 'humanities-essay')).toBe(true);
    expect(formatExpertSelectDisplay('auto', '人文社科')).toBe('智能选择 (人文社科)');
  });

  it('routes Noema Magazine, tech docs, ArXiv, finance, X, and custom wildcard rules accurately', () => {
    const noema = routeExpertHeuristic({
      url: 'https://www.noemamag.com/the-planetary-emergence-of-intelligence/',
      title: 'The Planetary Emergence of Intelligence',
    });
    expect(noema.expertId).toBe('humanities-essay');
    expect(noema.badge).toBe('人文社科');

    const localNoema = routeExpertHeuristic({
      url: 'http://127.0.0.1:49152/noema-essay',
      title: 'The Ontology of Artificial Agency',
    });
    expect(localNoema.expertId).toBe('humanities-essay');
    expect(localNoema.badge).toBe('人文社科');

    const tech = routeExpertHeuristic({
      url: 'http://127.0.0.1:49152/tech-docs',
      title: 'React 19 Concurrency & Trusted Types CSP Guide',
      codeDensity: 0.12,
    });
    expect(tech.expertId).toBe('tech-code');
    expect(tech.badge).toBe('编程技术');

    const arxiv = routeExpertHeuristic({
      url: 'https://arxiv.org/html/2503.00123v1',
      hasMath: true,
    });
    expect(arxiv.expertId).toBe('academic');
    expect(arxiv.badge).toBe('学术论文');

    const finance = routeExpertHeuristic({
      url: 'https://www.bloomberg.com/news/articles/yield-curve',
    });
    expect(finance.expertId).toBe('finance');
    expect(finance.badge).toBe('财经商业');

    const customExperts = [
      {
        id: 'custom-bio',
        name: '合成生物专家',
        badge: '合成生物',
        systemPrompt: '专注基因编辑与蛋白质折叠文献精翻',
        urlPatterns: ['*.synbio.org', '*://127.0.0.1:*/synbio-*'],
      },
    ];

    expect(matchUrlPattern('https://lab.synbio.org/crispr', '*.synbio.org')).toBe(true);
    expect(matchUrlPattern('http://127.0.0.1:8080/synbio-paper', '*://127.0.0.1:*/synbio-*')).toBe(
      true,
    );

    const customRouted = routeExpertHeuristic({
      url: 'http://127.0.0.1:8080/synbio-paper',
      configuredExpertId: 'auto',
      customExperts,
    });
    expect(customRouted.expertId).toBe('custom-bio');
    expect(customRouted.badge).toBe('合成生物');
    expect(customRouted.matchedBy).toBe('custom-url');

    const resolvedCustom = resolveAiExpert('custom-bio', customExperts);
    expect(resolvedCustom.isCustom).toBe(true);
    expect(resolvedCustom.badge).toBe('合成生物');
  });

  it('matches domain whitelist and subdomain rules cleanly', () => {
    expect(isDomainInList('https://www.noemamag.com/essay-1', ['noemamag.com'])).toBe(true);
    expect(isDomainInList('https://sub.aeon.co/ideas', ['aeon.co'])).toBe(true);
    expect(isDomainInList('https://example.org', ['noemamag.com'])).toBe(false);
  });
});
