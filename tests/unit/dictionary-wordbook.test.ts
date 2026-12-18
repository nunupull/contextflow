import 'fake-indexeddb/auto';
import { JSDOM } from 'jsdom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  enrichWordWithLlmContext,
  extractConciseWordGloss,
  extractSurroundingSentence,
  extractWordAtOffset,
  formatWordbookAsAnkiTsv,
  formatWordbookAsCsv,
  formatWordbookAsJson,
  formatWordbookAsMarkdown,
  mergeDictionaryEntries,
  normalizeLookupWord,
  scanTranslatableBlocks,
  serializeParagraphWithMasks,
} from '../../src/core';
import {
  clearAudioDataUrlCacheForTest,
  fetchWordAudioDataUrl,
  lookupAuthoritativeDictionary,
  parseFreeDictionaryPayload,
  parseYoudaoJsonPayload,
  stripHtmlTags,
} from '../../src/providers';
import type { DictionaryEntry, LlmProviderAdapter } from '../../src/shared/types';
import {
  clearAllCache,
  clearWordbook,
  deleteWordbookEntry,
  getWordbookStats,
  importWordbookEntries,
  listWordbookEntries,
  resetCacheDbConnectionForTest,
  resetWordbookMemoryForTest,
  setCachedDictionaryEntry,
  setCachedParagraphsBatch,
  updateSettings,
  updateWordbookMeta,
  upsertWordbookEntry,
} from '../../src/storage';

// Stub WXT global macros before importing entrypoints
(globalThis as Record<string, unknown>).defineBackground = (fn: () => void) => fn;
(globalThis as Record<string, unknown>).defineContentScript = (cfg: unknown) => cfg;

const SAMPLE_YOUDAO_AGENCY_PAYLOAD = {
  ec: {
    exam_type: ['CET4', 'CET6', '考研', 'IELTS', 'TOEFL'],
    word: [
      {
        ukphone: 'ˈeɪdʒənsi',
        usphone: 'ˈeɪdʒənsi',
        ukspeech: 'agency&type=1',
        usspeech: 'agency&type=2',
        'return-phrase': { l: { i: 'agency' } },
        trs: [
          {
            tr: [
              {
                l: {
                  i: ['n. 代理，中介；（政府的）专门机构；主体能动性，作用力'],
                },
              },
            ],
          },
        ],
        wfs: [{ wf: { name: '复数', value: 'agencies' } }],
      },
    ],
  },
  collins: {
    collins_entries: [
      {
        star: '4',
        headword: 'agency',
        entries: {
          entry: [
            {
              tran_entry: [
                {
                  pos_entry: { pos: 'N-UNCOUNT', pos_tips: '不可数名词' },
                  tran: 'If someone has <b>agency</b>, they have the capacity to act independently and make free choices. 能动性；自主作用',
                  exam_sents: {
                    sent: [
                      {
                        eng_sent: 'Distributed <b>agency</b> reshapes planetary governance &amp; ethics.',
                        chn_sent: '分布式主体能动性重塑了行星治理与伦理。',
                      },
                    ],
                  },
                },
              ],
            },
          ],
        },
      },
    ],
  },
  blng_sents_part: {
    'sentence-pair': [
      {
        'sentence-eng': 'Human <b>agency</b> remains central in &quot;AI&quot; systems.',
        'sentence-translation': '在“人工智能”系统中，人类的主体能动性依然处于核心地位。',
        source: '<i>The New Yorker</i>',
      },
    ],
  },
  etym: {
    etyms: {
      zh: [{ value: '源自拉丁语 agere（行动、驱动），强调施动者的自主行动力量。' }],
    },
  },
  syno: {
    synos: [{ syno: { pos: 'n.', ws: [{ w: 'organization' }, { w: 'autonomy' }] } }],
  },
};

describe('Dictionary Provider, NLP Core, Wordbook Storage, Background & In-Page Micro-HUD/Card', () => {
  const originalChrome = (globalThis as Record<string, unknown>).chrome;
  const originalWindow = (globalThis as Record<string, unknown>).window;
  const originalDocument = (globalThis as Record<string, unknown>).document;

  beforeEach(async () => {
    clearAudioDataUrlCacheForTest();
    resetWordbookMemoryForTest();
    await resetCacheDbConnectionForTest();
    await clearWordbook();
  });

  afterEach(async () => {
    vi.useRealTimers();
    (globalThis as Record<string, unknown>).chrome = originalChrome;
    (globalThis as Record<string, unknown>).window = originalWindow;
    (globalThis as Record<string, unknown>).document = originalDocument;
    await resetCacheDbConnectionForTest();
  });

  it('strips HTML tags and decodes entities purely via regex without unsafe DOM parsers', () => {
    expect(
      stripHtmlTags('Distributed <b>agency</b> &amp; <i>autonomy</i> in &quot;Noema&quot;&#39;s essay'),
    ).toBe('Distributed agency & autonomy in "Noema"\'s essay');

    const parsed = parseYoudaoJsonPayload('agencies', SAMPLE_YOUDAO_AGENCY_PAYLOAD);
    expect(parsed).not.toBeNull();
    expect(parsed?.lemma).toBe('agency');
    expect(parsed?.ukPhonetic).toBe('ˈeɪdʒənsi');
    expect(parsed?.ukAudioQuery).toBe('agency');
    expect(parsed?.collinsStar).toBe(4);
    expect(parsed?.examTags).toContain('IELTS');
    expect(parsed?.meanings[0]?.pos).toBe('n.');
    expect(parsed?.meanings[0]?.defZh).toContain('主体能动性');
    expect(parsed?.meanings[0]?.defEn).toContain('If someone has agency');
    expect(parsed?.wordForms).toEqual([{ label: '复数', value: 'agencies' }]);
    expect(parsed?.examples[0]?.sourceText).toBe(
      'Distributed agency reshapes planetary governance & ethics.',
    );
    expect(parsed?.examples[1]?.origin).toBe('The New Yorker');
    expect(parsed?.etymology).toContain('agere');
  });

  it('falls back to Free Dictionary API and caches base64 MP3 audio in 120-item LRU', async () => {
    const freeDictPayload = [
      {
        word: 'epistemic',
        phonetics: [
          {
            text: '/ˌɛpɪˈstiːmɪk/',
            audio: 'https://api.dictionaryapi.dev/media/pronunciations/en/epistemic-us.mp3',
          },
        ],
        meanings: [
          {
            partOfSpeech: 'adjective',
            definitions: [
              {
                definition: 'Relating to knowledge or to the degree of its validation.',
                example: 'epistemic humility in complex systems',
              },
            ],
          },
        ],
      },
    ];

    const parsedFree = parseFreeDictionaryPayload('epistemic', freeDictPayload);
    expect(parsedFree?.usPhonetic).toBe('ˌɛpɪˈstiːmɪk');
    expect(parsedFree?.usAudioUrl).toContain('epistemic-us.mp3');
    expect(parsedFree?.meanings[0]?.pos).toBe('adj.');

    const fetchMock = vi.fn(async (url: string | URL | Request) => {
      const href = String(url);
      if (href.includes('/youdao?q=')) {
        return new Response(JSON.stringify({}), { status: 200 });
      }
      if (href.includes('/dictapi/')) {
        return new Response(JSON.stringify(freeDictPayload), { status: 200 });
      }
      // Fake 64-byte MP3 payload
      const mp3Bytes = new Uint8Array(64).fill(0x49);
      return new Response(mp3Bytes, {
        status: 200,
        headers: { 'content-type': 'audio/mpeg' },
      });
    });

    const combined = await lookupAuthoritativeDictionary('epistemic', {
      baseOverride: 'http://127.0.0.1:19999',
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    expect(combined?.meanings[0]?.defEn).toContain('Relating to knowledge');

    const audio1 = await fetchWordAudioDataUrl({
      word: 'agency',
      accent: 'us',
      audioQuery: 'agency&type=2',
      baseOverride: 'http://127.0.0.1:19999',
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    expect(audio1.dataUrl).toMatch(/^data:audio\/mpeg;base64,/);
    expect(audio1.fallbackLang).toBe('en-US');

    const callsAfterFirst = fetchMock.mock.calls.length;
    const audio2 = await fetchWordAudioDataUrl({
      word: 'agency',
      accent: 'us',
      audioQuery: 'agency&type=2',
      baseOverride: 'http://127.0.0.1:19999',
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    expect(audio2.dataUrl).toBe(audio1.dataUrl);
    // Second audio request hits in-memory LRU with 0 extra network calls!
    expect(fetchMock.mock.calls.length).toBe(callsAfterFirst);
  });

  it('normalizes lookup words, extracts word at offset & surrounding sentence, enriches via LLM and exports 4 formats', async () => {
    expect(normalizeLookupWord('  “State-of-the-Art,” ')).toBe('state-of-the-art');
    expect(normalizeLookupWord("'Don’t!'")).toBe("don't");
    expect(normalizeLookupWord('«épistémologique»')).toBe('épistémologique');
    expect(normalizeLookupWord('コンテキスト')).toBe('コンテキスト');
    expect(normalizeLookupWord('2026')).toBe('');
    expect(normalizeLookupWord('https://noemamag.com/agency')).toBe('');
    expect(normalizeLookupWord('editor@noemamag.com')).toBe('');
    expect(normalizeLookupWord('a')).toBe('');
    expect(normalizeLookupWord('two words')).toBe('');

    const paragraph =
      'Dr. Smith argued earlier that traditional models fail. Philosophical reflection on state-of-the-art agency, e.g. across the planetary commons, demands humility! Next sentence follows.';
    const targetIdx = paragraph.indexOf('state-of-the-art') + 6;
    const token = extractWordAtOffset(paragraph, targetIdx);
    expect(token).toEqual({
      word: 'state-of-the-art',
      rawWord: 'state-of-the-art',
      startOffset: paragraph.indexOf('state-of-the-art'),
      endOffset: paragraph.indexOf('state-of-the-art') + 'state-of-the-art'.length,
    });

    const sentence = extractSurroundingSentence(paragraph, targetIdx);
    expect(sentence).toBe(
      'Philosophical reflection on state-of-the-art agency, e.g. across the planetary commons, demands humility!',
    );
    expect(sentence.length).toBeLessThanOrEqual(280);

    const mockAdapter: LlmProviderAdapter = {
      id: 'deepseek',
      profile: {
        id: 'deepseek',
        name: 'DeepSeek',
        kind: 'openai-compatible',
        baseUrl: 'https://api.deepseek.com/v1',
        apiKey: 'mock-token',
        model: 'deepseek-chat',
      },
      healthCheck: vi.fn(),
      chat: vi.fn(async () => ({
        content: JSON.stringify({
          lemma: 'agency',
          contextualPos: 'n.',
          contextualMeaning: '（哲学与社会学）行动者的自主主体能动性',
          meanings: [],
          examples: [],
        }),
        inputTokens: 90,
        outputTokens: 35,
        cachedTokens: 0,
        model: 'deepseek-chat',
        latencyMs: 120,
      })),
    };

    const base = parseYoudaoJsonPayload('agency', SAMPLE_YOUDAO_AGENCY_PAYLOAD);
    const enriched = await enrichWordWithLlmContext({
      adapter: mockAdapter,
      word: 'agency',
      sentence,
      pageTitle: 'Noema Essay',
      targetLang: 'zh-CN',
      expertBadge: '人文社科',
      hasAuthoritativeBase: true,
    });
    const merged = mergeDictionaryEntries(base, enriched.patch, 'agency');
    expect(merged.providerSource).toBe('authoritative+ai');
    expect(merged.contextualMeaning).toBe('（哲学与社会学）行动者的自主主体能动性');
    expect(merged.collinsStar).toBe(4);

    const wbItem = await upsertWordbookEntry(merged, {
      sentence,
      sentenceTranslation: '对行星公共域中前沿主体能动性的哲学反思需要谦逊！',
      pageTitle: 'The Future of Agency — Noema',
      pageUrl: 'https://www.noemamag.com/the-future-of-agency/',
      hostname: 'noemamag.com',
      capturedAt: Date.now(),
    });

    const csv = formatWordbookAsCsv([wbItem]);
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv).toContain('agency');
    expect(csv).toContain('主体能动性');

    const tsv = formatWordbookAsAnkiTsv([wbItem]);
    expect(tsv).toContain('#separator:tab');
    expect(tsv).toContain('agency\t');

    const md = formatWordbookAsMarkdown([wbItem]);
    expect(md).toContain('## 1. agency ★★★★');
    expect(md).toContain('AI 本文语境定意');

    const json = formatWordbookAsJson([wbItem]);
    expect(JSON.parse(json)).toHaveLength(1);
  });

  it('persists wordbook entries in shared IndexedDB v2 and NEVER deletes wordbook on clearAllCache()', async () => {
    const sampleEntry: DictionaryEntry = {
      word: 'agencies',
      lemma: 'agency',
      ukPhonetic: 'ˈeɪdʒənsi',
      usPhonetic: 'ˈeɪdʒənsi',
      collinsStar: 4,
      examTags: ['CET6', 'IELTS'],
      meanings: [{ pos: 'n.', defZh: '专门机构；主体能动性' }],
      examples: [{ sourceText: 'Human agency matters.', targetText: '人的能动性至关重要。' }],
      providerSource: 'authoritative',
      fetchedAt: Date.now(),
    };

    const first = await upsertWordbookEntry(sampleEntry, {
      sentence: 'First context sentence on Noema.',
      pageTitle: 'Noema 1',
      pageUrl: 'https://www.noemamag.com/p1',
      hostname: 'noemamag.com',
      capturedAt: 1000,
    });
    expect(first.id).toBe('agency');
    expect(first.lookupCount).toBe(1);

    // Repeat lookup on duplicate sentence + URL deduplicates context while incrementing lookupCount
    const second = await upsertWordbookEntry(sampleEntry, {
      sentence: 'First context sentence on Noema.',
      pageTitle: 'Noema 1',
      pageUrl: 'https://www.noemamag.com/p1',
      hostname: 'noemamag.com',
      capturedAt: 2000,
    });
    expect(second.lookupCount).toBe(2);
    expect(second.contexts).toHaveLength(1);

    // AI stage enrichment with incrementCount: false keeps lookupCount === 2!
    const enriched = await upsertWordbookEntry(
      { ...sampleEntry, contextualMeaning: '主体能动性（本文特指）' },
      {
        sentence: 'Second distinct sentence on Aeon.',
        pageTitle: 'Aeon Essay',
        pageUrl: 'https://aeon.co/essays/agency',
        hostname: 'aeon.co',
        capturedAt: 3000,
      },
      { incrementCount: false },
    );
    expect(enriched.lookupCount).toBe(2);
    expect(enriched.contextualMeaning).toBe('主体能动性（本文特指）');
    expect(enriched.contexts).toHaveLength(2);
    expect(enriched.contexts[0]?.hostname).toBe('aeon.co');

    // Populate paragraph & dictionary caches, then run clearAllCache()
    await setCachedParagraphsBatch([
      { key: 'p1', translation: '译文1', expertId: 'general', targetLang: 'zh-CN' },
    ]);
    await setCachedDictionaryEntry('agency', sampleEntry, 'zh-CN');

    const clearRes = await clearAllCache();
    expect(clearRes.stats.entryCount).toBe(0);

    // Wordbook MUST remain 100% untouched!
    const remaining = await listWordbookEntries();
    expect(remaining).toHaveLength(1);
    expect(remaining[0]?.id).toBe('agency');
    expect(remaining[0]?.lookupCount).toBe(2);

    const metaUpdated = await updateWordbookMeta('agency', {
      starred: true,
      status: 'mastered',
      note: '哲学高频多义核心词',
      markReviewed: true,
    });
    expect(metaUpdated?.starred).toBe(true);
    expect(metaUpdated?.status).toBe('mastered');
    expect(metaUpdated?.note).toBe('哲学高频多义核心词');
    expect(metaUpdated?.lastReviewedAt).toBeTypeOf('number');

    const stats = await getWordbookStats();
    expect(stats.totalCount).toBe(1);
    expect(stats.frequentCount).toBe(1);
    expect(stats.starredCount).toBe(1);
    expect(stats.masteredCount).toBe(1);

    expect(await deleteWordbookEntry('agency')).toBe(true);
    expect((await getWordbookStats()).totalCount).toBe(0);

    const imported = await importWordbookEntries([metaUpdated!]);
    expect(imported).toBe(1);
    expect((await getWordbookStats()).totalCount).toBe(1);
  });

  it('handles OPEN_OPTIONS ?tab=wordbook and two-stage LOOKUP_WORD without double-counting lookups', async () => {
    const storageMap: Record<string, unknown> = {};
    const createdTabs: string[] = [];

    (globalThis as Record<string, unknown>).chrome = {
      storage: {
        local: {
          get: vi.fn(async (key: string) => ({ [key]: storageMap[key] })),
          set: vi.fn(async (obj: Record<string, unknown>) => Object.assign(storageMap, obj)),
        },
      },
      tabs: {
        create: vi.fn(async (props: { url: string }) => {
          createdTabs.push(props.url);
          return {};
        }),
        query: vi.fn(async () => []),
      },
      runtime: {
        openOptionsPage: vi.fn(async () => undefined),
        getURL: (p: string) => `chrome-extension://abcdefghijklmnopabcdefghijklmnop/${p}`,
        sendMessage: vi.fn(async () => undefined),
      },
    };

    const originalFetch = globalThis.fetch;
    globalThis.fetch = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes('/youdao?q=agency')) {
        return new Response(JSON.stringify(SAMPLE_YOUDAO_AGENCY_PAYLOAD), { status: 200 });
      }
      if (url.includes('/dictapi/agency')) {
        return new Response(JSON.stringify([]), { status: 404 });
      }
      return new Response(JSON.stringify({}), { status: 404 });
    }) as unknown as typeof fetch;

    try {
      await updateSettings({
        dictionary: {
          apiBaseUrlOverride: 'http://127.0.0.1:18888',
          autoSaveToWordbook: true,
          aiContextEnrich: true,
        },
      });

      const { handleClientMessage } = await import('../../entrypoints/background');

      // 1. Verify OPEN_OPTIONS opens ?tab=wordbook instead of #wordbook
      await handleClientMessage({ type: 'OPEN_OPTIONS', tab: 'wordbook' });
      expect(createdTabs[0]).toBe(
        'chrome-extension://abcdefghijklmnopabcdefghijklmnop/options.html?tab=wordbook',
      );

      // 2. Stage 'fast' + Stage 'ai-context' (with unconfigured LLM) -> graceful return & lookupCount === 1
      const fastRes = await handleClientMessage({
        type: 'LOOKUP_WORD',
        word: 'agency',
        sentence: 'Distributed agency across planetary systems.',
        pageUrl: 'https://www.noemamag.com/essay',
        pageTitle: 'Noema',
        stage: 'fast',
      });
      expect(fastRes.ok).toBe(true);

      const aiResUnconfigured = await handleClientMessage({
        type: 'LOOKUP_WORD',
        word: 'agency',
        sentence: 'Distributed agency across planetary systems.',
        pageUrl: 'https://www.noemamag.com/essay',
        pageTitle: 'Noema',
        stage: 'ai-context',
      });
      expect(aiResUnconfigured.ok).toBe(true);
      if (aiResUnconfigured.ok) {
        const data = aiResUnconfigured.data as {
          entry: DictionaryEntry;
          wordbookEntry?: { lookupCount: number };
          savedInWordbook: boolean;
        };
        expect(data.entry.meanings.length).toBeGreaterThan(0);
        expect(data.savedInWordbook).toBe(true);
        // MUST be 1, NOT double-counted as 2!
        expect(data.wordbookEntry?.lookupCount).toBe(1);
      }
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('collapses status pill on × without restoring DOM, restores on [还原], and triggers dictionary card only within ±4px char hit-box', async () => {
    vi.useFakeTimers();

    const dom = new JSDOM(
      `<!DOCTYPE html><html><body>
        <article>
          <p id="p1">Distributed agency shapes planetary governance. <a id="lnk" href="#x">Read more</a></p>
        </article>
      </body></html>`,
      { url: 'https://www.noemamag.com/essay' },
    );

    (globalThis as Record<string, unknown>).window = dom.window;
    (globalThis as Record<string, unknown>).document = dom.window.document;

    const p1 = dom.window.document.getElementById('p1')!;
    const textNode = p1.firstChild as Text;
    const agencyStart = textNode.data.indexOf('agency');

    // Mock caretPositionFromPoint + Range.prototype.getBoundingClientRect for surgical ±4px hit-test
    (dom.window.document as unknown as Record<string, unknown>).caretPositionFromPoint = (
      x: number,
      _y: number,
    ) => {
      if (x >= 100 && x <= 320) {
        return { offsetNode: textNode, offset: agencyStart + 2 };
      }
      return null;
    };

    dom.window.Range.prototype.getBoundingClientRect = function () {
      // Word / character bounding box sits strictly at x=[110..158], y=[40..58]
      return {
        x: 110,
        y: 40,
        left: 110,
        right: 158,
        top: 40,
        bottom: 58,
        width: 48,
        height: 18,
        toJSON: () => ({}),
      } as DOMRect;
    };

    type ListenerFn = (
      msg: unknown,
      sender: unknown,
      sendResponse: (resp: unknown) => void,
    ) => boolean;
    const listeners: ListenerFn[] = [];

    (globalThis as Record<string, unknown>).chrome = {
      runtime: {
        onMessage: {
          addListener: (fn: ListenerFn) => listeners.push(fn),
        },
        sendMessage: vi.fn(
          async (msg: {
            type: string;
            stage?: string;
            word?: string;
            items?: Array<{ id: string; text: string }>;
          }) => {
            if (msg.type === 'GET_SETTINGS') {
              const { createDefaultSettings } = await import('../../src/shared/constants');
              const s = createDefaultSettings();
              s.llm.profiles[0].apiKey = 'mock-ready-token';
              return { ok: true, data: s };
            }
            if (msg.type === 'WEBPAGE_PREFLIGHT') {
              return {
                ok: true,
                data: {
                  expertId: 'humanities-essay',
                  domainBadge: '人文社科',
                  confidence: 0.95,
                  globalSummary: 'Essay on agency',
                  styleRegister: 'Philosophical',
                  glossary: [{ source: 'agency', target: '主体能动性' }],
                  generatedBy: 'llm',
                  createdAt: Date.now(),
                },
              };
            }
            if (msg.type === 'WEBPAGE_TRANSLATE_BATCH') {
              const translations: Record<string, string> = {};
              for (const item of msg.items ?? []) {
                translations[item.id] = '分布式主体能动性塑造行星治理。 <x1>阅读更多</x1>';
              }
              return {
                ok: true,
                data: {
                  translations,
                  resolvedExpertId: 'humanities-essay',
                  resolvedExpertBadge: '人文社科',
                  cachedParagraphHits: 0,
                  inputTokens: 50,
                  outputTokens: 20,
                  cachedTokens: 0,
                },
              };
            }
          if (msg.type === 'LOOKUP_WORD') {
            const entry = parseYoudaoJsonPayload('agency', SAMPLE_YOUDAO_AGENCY_PAYLOAD)!;
            if (msg.stage === 'ai-context') {
              entry.contextualMeaning = '（本文语境）分布式行动者的自主主体能动性';
              entry.contextualPos = 'n.';
            }
            return {
              ok: true,
              data: {
                entry,
                wordbookEntry: {
                  id: 'agency',
                  word: 'agency',
                  examTags: ['CET6'],
                  meanings: entry.meanings,
                  examples: entry.examples,
                  contexts: [],
                  lookupCount: 1,
                  starred: false,
                  status: 'learning',
                  createdAt: Date.now(),
                  updatedAt: Date.now(),
                },
                savedInWordbook: true,
                wordbookTotal: 1,
              },
            };
          }
          if (msg.type === 'WORDBOOK_STATS') {
            return {
              ok: true,
              data: {
                totalCount: 1,
                todayCount: 1,
                frequentCount: 0,
                starredCount: 0,
                learningCount: 1,
                masteredCount: 0,
              },
            };
          }
          return { ok: true, data: { ok: true } };
        }),
      },
    };

    vi.resetModules();
    const { mountContextFlowWebpageEngine } = await import(
      '../../entrypoints/webpage.content/index'
    );
    mountContextFlowWebpageEngine();
    await vi.advanceTimersByTimeAsync(20);

    // Start full-page translation
    listeners[0]({ type: 'WEBPAGE_TOGGLE_COMMAND', forceAction: 'start' }, {}, () => {});
    await vi.advanceTimersByTimeAsync(50);

    const pill = dom.window.document.querySelector('[data-testid="cf-web-status-pill"]')!;
    expect(pill).not.toBeNull();
    expect(pill.getAttribute('data-phase')).toBe('ready');
    expect(dom.window.document.querySelectorAll('font.cf-web-trans[data-cf-injected="1"]').length).toBe(1);

    // Clicking × MUST collapse the status bubble WITHOUT restoring translated DOM!
    const closeBtn = dom.window.document.querySelector(
      '[data-testid="cf-web-pill-close"]',
    ) as HTMLButtonElement;
    closeBtn.click();
    expect(pill.getAttribute('data-collapsed')).toBe('1');
    expect(dom.window.document.querySelectorAll('font.cf-web-trans[data-cf-injected="1"]').length).toBe(1);

    // Hovering floating ball sets data-peek="1" on collapsed status pill
    const floatBall = dom.window.document.querySelector(
      '[data-testid="cf-web-float-ball"]',
    ) as HTMLButtonElement;
    floatBall.dispatchEvent(new dom.window.MouseEvent('mouseenter'));
    expect(pill.getAttribute('data-peek')).toBe('1');
    floatBall.dispatchEvent(new dom.window.MouseEvent('mouseleave'));
    await vi.advanceTimersByTimeAsync(650);
    expect(pill.getAttribute('data-peek')).toBeNull();

    // Clicking blank margin (clientX = 260, >4px outside charRect.right=158) MUST NOT open dict card!
    p1.dispatchEvent(
      new dom.window.MouseEvent('click', { bubbles: true, button: 0, clientX: 260, clientY: 48 }),
    );
    expect(dom.window.document.querySelector('[data-testid="cf-web-dict-card"]')).toBeNull();

    // Clicking inside <a href="#x"> MUST NOT open dict card!
    const lnk = dom.window.document.getElementById('lnk')!;
    lnk.dispatchEvent(
      new dom.window.MouseEvent('click', { bubbles: true, button: 0, clientX: 125, clientY: 48 }),
    );
    expect(dom.window.document.querySelector('[data-testid="cf-web-dict-card"]')).toBeNull();

    // Clicking directly on "agency" character (clientX = 125, clientY = 48) opens dict card & loads AI context!
    p1.dispatchEvent(
      new dom.window.MouseEvent('click', { bubbles: true, button: 0, clientX: 125, clientY: 48 }),
    );
    await vi.advanceTimersByTimeAsync(50);

    const dictCard = dom.window.document.querySelector('[data-testid="cf-web-dict-card"]');
    expect(dictCard).not.toBeNull();
    expect(
      dom.window.document.querySelector('[data-testid="cf-dict-word"]')?.textContent,
    ).toBe('agency');
    expect(
      dom.window.document.querySelector('[data-testid="cf-dict-wordbook-btn"]')?.textContent,
    ).toContain('已入单词本 · 1次');
    expect(
      dom.window.document.querySelector('[data-testid="cf-dict-ai-context"]')?.textContent,
    ).toContain('分布式行动者的自主主体能动性');
    expect(
      dom.window.document.querySelectorAll('[data-testid="cf-dict-examples"] strong').length,
    ).toBeGreaterThan(0);

    // Clicking [还原] ([data-testid="cf-web-pill-restore"]) restores original DOM cleanly while preserving word lookup trace!
    expect(dom.window.document.querySelectorAll('[data-cf-trace="1"]').length).toBe(1);
    const restoreBtn = dom.window.document.querySelector(
      '[data-testid="cf-web-pill-restore"]',
    ) as HTMLButtonElement;
    restoreBtn.click();
    expect(dom.window.document.querySelectorAll('font.cf-web-trans[data-cf-injected="1"]').length).toBe(0);
    expect(dom.window.document.querySelectorAll('[data-cf-trace="1"]').length).toBe(1);
  });

  it('extracts surgical concise word glosses and strips [data-cf-gloss="1"] transparently during DOM mask serialization', async () => {
    // 1. Priority 1: explicit contextualGloss
    expect(
      extractConciseWordGloss({
        contextualGloss: '「主体能动性」',
        contextualMeaning: '在本文语境中指代理机构',
        meanings: [{ pos: 'n.', defZh: '代理，中介' }],
      }),
    ).toBe('主体能动性');

    // 2. Priority 2: Chinese quotes inside contextualMeaning
    expect(
      extractConciseWordGloss({
        contextualMeaning: '在本文人文社科语境中指「主体能动性 / 自主行动权」',
      }),
    ).toBe('主体能动性');
    expect(
      extractConciseWordGloss({
        contextualMeaning: '此处意为“行星公共域”，强调跨物种生态关系网络',
      }),
    ).toBe('行星公共域');

    // 3. Priority 2b: stripping boilerplate & parenthetical tags in contextualMeaning
    expect(
      extractConciseWordGloss({
        contextualMeaning: '在本文哲学语境中指主体能动性；而非商业代理机构',
      }),
    ).toBe('主体能动性');
    expect(
      extractConciseWordGloss({
        contextualMeaning: '（本文语境）分布式行动者的自主主体能动性',
      }),
    ).toBe('自主主体能动性');

    // 4. Priority 3: authoritative meanings[0].defZh / defEn without stripping English headword
    expect(
      extractConciseWordGloss({
        meanings: [{ pos: 'n.', defZh: 'n. （政府的）专门机构；代理，中介' }],
      }),
    ).toBe('专门机构');
    expect(
      extractConciseWordGloss({
        meanings: [
          {
            pos: 'adj.',
            defZh: '',
            defEn: 'Relating to knowledge or to the degree of its validation.',
          },
        ],
      }),
    ).toBe('Relating');

    // 5. LLM enrichment & Wordbook persistence of contextualGloss
    const mockAdapter: LlmProviderAdapter = {
      id: 'deepseek',
      profile: {
        id: 'deepseek',
        name: 'DeepSeek',
        kind: 'openai-compatible',
        baseUrl: 'https://api.deepseek.com/v1',
        apiKey: 'mock-token',
        model: 'deepseek-chat',
      },
      healthCheck: vi.fn(),
      chat: vi.fn(async () => ({
        content: JSON.stringify({
          lemma: 'agency',
          contextualPos: 'n.',
          contextualGloss: '主体能动性',
          contextualMeaning: '在本文人文社科语境中指「主体能动性 / 自主行动权」',
          meanings: [],
          examples: [],
        }),
        inputTokens: 80,
        outputTokens: 32,
        cachedTokens: 0,
        model: 'deepseek-chat',
        latencyMs: 95,
      })),
    };
    const base = parseYoudaoJsonPayload('agency', SAMPLE_YOUDAO_AGENCY_PAYLOAD);
    const enriched = await enrichWordWithLlmContext({
      adapter: mockAdapter,
      word: 'agency',
      sentence: 'When contemporary philosophers speak of distributed agency in the planetary commons.',
      targetLang: 'zh-CN',
      hasAuthoritativeBase: true,
    });
    expect(enriched.patch.contextualGloss).toBe('主体能动性');
    const merged = mergeDictionaryEntries(base, enriched.patch, 'agency');
    expect(merged.contextualGloss).toBe('主体能动性');
    const savedWb = await upsertWordbookEntry(merged);
    expect(savedWb.contextualGloss).toBe('主体能动性');

    // 6. DOM Masker & Block Scanner zero-pollution verification with [data-cf-trace="1"] + [data-cf-gloss="1"]
    const dom = new JSDOM(`<!DOCTYPE html><html lang="en"><body><article><p id="traced-p"></p></article></body></html>`);
    const doc = dom.window.document;
    const p = doc.getElementById('traced-p')!;

    p.appendChild(doc.createTextNode('When contemporary philosophers speak of distributed '));
    const traceSpan = doc.createElement('span');
    traceSpan.className = 'cf-word-trace';
    traceSpan.setAttribute('data-cf-trace', '1');
    traceSpan.setAttribute('data-testid', 'cf-word-trace');
    traceSpan.setAttribute('data-cf-word', 'agency');
    traceSpan.setAttribute('data-cf-surface', 'light');
    traceSpan.setAttribute('data-cf-trace-style', 'inline-pill');
    traceSpan.appendChild(doc.createTextNode('agency'));

    const glossSpan = doc.createElement('span');
    glossSpan.className = 'cf-word-gloss notranslate';
    glossSpan.setAttribute('data-cf-gloss', '1');
    glossSpan.setAttribute('data-testid', 'cf-word-gloss');
    glossSpan.setAttribute('translate', 'no');
    glossSpan.textContent = '主体能动性';
    traceSpan.appendChild(glossSpan);
    p.appendChild(traceSpan);
    p.appendChild(doc.createTextNode(' in the planetary '));
    const link = doc.createElement('a');
    link.setAttribute('href', '#commons');
    link.textContent = 'commons';
    p.appendChild(link);
    p.appendChild(doc.createTextNode('.'));

    const serialized = serializeParagraphWithMasks(p);
    expect(serialized.maskedText).toBe(
      'When contemporary philosophers speak of distributed agency in the planetary <x1>commons</x1>.',
    );
    expect(serialized.plainText).toBe(
      'When contemporary philosophers speak of distributed agency in the planetary commons.',
    );
    expect(serialized.wrapperCount).toBe(1);
    expect(serialized.voidCount).toBe(0);
    expect(serialized.maskedText).not.toContain('主体能动性');

    const blocks = scanTranslatableBlocks(doc, { targetLang: 'zh-CN' });
    expect(blocks).toHaveLength(1);
    expect(blocks[0]?.plainText).toBe(
      'When contemporary philosophers speak of distributed agency in the planetary commons.',
    );
  });

  it('manages full in-page word trace lifecycle: two-stage upgrade, clean batch translation after lookup, re-click gloss, wordbook unwrap/re-add, live style switch & autoTraceWordbook', async () => {
    vi.useFakeTimers();

    const dom = new JSDOM(
      `<!DOCTYPE html><html><body style="color: rgb(236, 242, 248)">
        <article>
          <p id="p1">When contemporary philosophers speak of distributed agency in the planetary commons, epistemic humility matters.</p>
        </article>
      </body></html>`,
      { url: 'https://www.noemamag.com/planetary-agency' },
    );

    (globalThis as Record<string, unknown>).window = dom.window;
    (globalThis as Record<string, unknown>).document = dom.window.document;

    const p1 = dom.window.document.getElementById('p1')!;
    const originalParagraphText = p1.textContent!;

    (dom.window.document as unknown as Record<string, unknown>).caretPositionFromPoint = (
      x: number,
      _y: number,
    ) => {
      if (x >= 100 && x <= 180) {
        // Locate current text node containing "agency"
        const walker = dom.window.document.createTreeWalker(p1, 4);
        let node: Node | null;
        while ((node = walker.nextNode())) {
          const t = node as Text;
          const idx = t.data.indexOf('agency');
          if (idx >= 0) {
            return { offsetNode: t, offset: idx + 2 };
          }
        }
      }
      return null;
    };

    dom.window.Range.prototype.getBoundingClientRect = function () {
      return {
        x: 110,
        y: 40,
        left: 110,
        right: 158,
        top: 40,
        bottom: 58,
        width: 48,
        height: 18,
        toJSON: () => ({}),
      } as DOMRect;
    };

    type ListenerFn = (
      msg: unknown,
      sender: unknown,
      sendResponse: (resp: unknown) => void,
    ) => boolean;
    const listeners: ListenerFn[] = [];
    const sentBatchItems: Array<{ id: string; text: string }> = [];

    let resolveAiStage: ((val: unknown) => void) | null = null;
    let firstLookupDelayed = true;

    const { createDefaultSettings } = await import('../../src/shared/constants');
    const liveSettings = createDefaultSettings();
    liveSettings.llm.profiles[0].apiKey = 'mock-ready-token';
    liveSettings.dictionary.wordTrace = true;
    liveSettings.dictionary.traceStyle = 'inline-pill';
    liveSettings.dictionary.autoTraceWordbook = true;

    (globalThis as Record<string, unknown>).chrome = {
      runtime: {
        onMessage: {
          addListener: (fn: ListenerFn) => listeners.push(fn),
        },
        sendMessage: vi.fn(
          async (msg: {
            type: string;
            stage?: string;
            word?: string;
            patch?: { dictionary?: { wordTrace?: boolean } };
            items?: Array<{ id: string; text: string }>;
          }) => {
            if (msg.type === 'GET_SETTINGS') {
              return { ok: true, data: structuredClone(liveSettings) };
            }
            if (msg.type === 'UPDATE_SETTINGS') {
              if (msg.patch?.dictionary?.wordTrace !== undefined) {
                liveSettings.dictionary.wordTrace = msg.patch.dictionary.wordTrace;
              }
              return { ok: true, data: structuredClone(liveSettings) };
            }
            if (msg.type === 'WORDBOOK_LIST') {
              return {
                ok: true,
                data: {
                  entries: [
                    {
                      id: 'epistemic',
                      word: 'epistemic',
                      examTags: [],
                      contextualGloss: '认识论的',
                      meanings: [{ pos: 'adj.', defZh: '认识论的' }],
                      examples: [],
                      contexts: [],
                      lookupCount: 2,
                      starred: true,
                      status: 'learning',
                      createdAt: Date.now(),
                      updatedAt: Date.now(),
                    },
                    {
                      id: 'commons',
                      word: 'commons',
                      examTags: [],
                      contextualGloss: '公共域',
                      meanings: [{ pos: 'n.', defZh: '公共域' }],
                      examples: [],
                      contexts: [],
                      lookupCount: 3,
                      starred: false,
                      status: 'mastered',
                      createdAt: Date.now(),
                      updatedAt: Date.now(),
                    },
                  ],
                  stats: {
                    totalCount: 2,
                    todayCount: 2,
                    frequentCount: 2,
                    starredCount: 1,
                    learningCount: 1,
                    masteredCount: 1,
                  },
                },
              };
            }
            if (msg.type === 'LOOKUP_WORD') {
              const entry = parseYoudaoJsonPayload('agency', SAMPLE_YOUDAO_AGENCY_PAYLOAD)!;
              if (msg.stage === 'fast') {
                return {
                  ok: true,
                  data: {
                    entry,
                    wordbookEntry: {
                      id: 'agency',
                      word: 'agency',
                      examTags: ['CET6'],
                      meanings: entry.meanings,
                      examples: entry.examples,
                      contexts: [],
                      lookupCount: 1,
                      starred: false,
                      status: 'learning',
                      createdAt: Date.now(),
                      updatedAt: Date.now(),
                    },
                    savedInWordbook: true,
                    wordbookTotal: 2,
                  },
                };
              }
              if (msg.stage === 'ai-context') {
                const aiPayload = {
                  ok: true,
                  data: {
                    entry: {
                      ...entry,
                      contextualGloss: '主体能动性',
                      contextualMeaning: '在本文人文社科语境中指「主体能动性 / 自主行动权」',
                      contextualPos: 'n.',
                    },
                    wordbookEntry: {
                      id: 'agency',
                      word: 'agency',
                      examTags: ['CET6'],
                      contextualGloss: '主体能动性',
                      contextualMeaning: '在本文人文社科语境中指「主体能动性 / 自主行动权」',
                      meanings: entry.meanings,
                      examples: entry.examples,
                      contexts: [],
                      lookupCount: 1,
                      starred: false,
                      status: 'learning',
                      createdAt: Date.now(),
                      updatedAt: Date.now(),
                    },
                    savedInWordbook: true,
                    wordbookTotal: 2,
                  },
                };
                if (firstLookupDelayed) {
                  firstLookupDelayed = false;
                  return new Promise((resolve) => {
                    resolveAiStage = resolve;
                  });
                }
                return aiPayload;
              }
            }
            if (msg.type === 'WORDBOOK_DELETE') {
              return {
                ok: true,
                data: {
                  deleted: true,
                  stats: {
                    totalCount: 1,
                    todayCount: 1,
                    frequentCount: 1,
                    starredCount: 1,
                    learningCount: 1,
                    masteredCount: 0,
                  },
                },
              };
            }
            if (msg.type === 'WORDBOOK_UPSERT') {
              return {
                ok: true,
                data: {
                  entry: {
                    id: 'agency',
                    word: 'agency',
                    examTags: ['CET6'],
                    contextualGloss: '主体能动性',
                    meanings: [],
                    examples: [],
                    contexts: [],
                    lookupCount: 1,
                    starred: false,
                    status: 'learning',
                    createdAt: Date.now(),
                    updatedAt: Date.now(),
                  },
                  stats: {
                    totalCount: 2,
                    todayCount: 2,
                    frequentCount: 1,
                    starredCount: 1,
                    learningCount: 2,
                    masteredCount: 0,
                  },
                },
              };
            }
            if (msg.type === 'WEBPAGE_PREFLIGHT') {
              return {
                ok: true,
                data: {
                  expertId: 'humanities-essay',
                  domainBadge: '人文社科',
                  confidence: 0.96,
                  globalSummary: 'Essay on distributed agency',
                  styleRegister: 'Philosophical',
                  glossary: [{ source: 'agency', target: '主体能动性' }],
                  generatedBy: 'llm',
                  createdAt: Date.now(),
                },
              };
            }
            if (msg.type === 'WEBPAGE_TRANSLATE_BATCH') {
              sentBatchItems.push(...(msg.items ?? []));
              const translations: Record<string, string> = {};
              for (const item of msg.items ?? []) {
                translations[item.id] = '当代哲学家谈论行星公共域中的分布式主体能动性时，认识论谦逊至关重要。';
              }
              return {
                ok: true,
                data: {
                  translations,
                  resolvedExpertId: 'humanities-essay',
                  resolvedExpertBadge: '人文社科',
                  cachedParagraphHits: 0,
                  inputTokens: 60,
                  outputTokens: 28,
                  cachedTokens: 0,
                },
              };
            }
            return { ok: true, data: { ok: true } };
          },
        ),
      },
    };

    vi.resetModules();
    const { mountContextFlowWebpageEngine } = await import(
      '../../entrypoints/webpage.content/index'
    );
    mountContextFlowWebpageEngine();
    await vi.advanceTimersByTimeAsync(30);

    // 1. autoTraceWordbook annotated 'learning' word ("epistemic" -> "认识论的") while skipping 'mastered' ("commons")!
    const initialTraces = dom.window.document.querySelectorAll('[data-cf-trace="1"]');
    expect(initialTraces.length).toBe(1);
    expect(initialTraces[0]?.getAttribute('data-cf-word')).toBe('epistemic');
    expect(initialTraces[0]?.getAttribute('data-cf-surface')).toBe('dark');
    expect(initialTraces[0]?.querySelector('[data-cf-gloss="1"]')?.textContent).toBe('认识论的');

    // 2. User clicks "agency" -> Stage 1 ('fast') trace appears immediately ("代理"), then Stage 2 ('ai-context') upgrades in-place to "主体能动性"!
    p1.dispatchEvent(
      new dom.window.MouseEvent('click', { bubbles: true, button: 0, clientX: 125, clientY: 48 }),
    );
    await vi.advanceTimersByTimeAsync(10);

    const agencyTrace = dom.window.document.querySelector(
      '[data-cf-trace="1"][data-cf-word="agency"]',
    ) as HTMLElement;
    expect(agencyTrace).not.toBeNull();
    expect(agencyTrace.getAttribute('data-cf-trace-style')).toBe('inline-pill');
    expect(agencyTrace.querySelector('[data-cf-gloss="1"]')?.textContent).toBe('代理');

    // Resolve Stage 2 ('ai-context')
    expect(resolveAiStage).not.toBeNull();
    resolveAiStage!({
      ok: true,
      data: {
        entry: {
          ...parseYoudaoJsonPayload('agency', SAMPLE_YOUDAO_AGENCY_PAYLOAD)!,
          contextualGloss: '主体能动性',
          contextualMeaning: '在本文人文社科语境中指「主体能动性 / 自主行动权」',
          contextualPos: 'n.',
        },
        savedInWordbook: true,
        wordbookTotal: 2,
      },
    });
    await vi.advanceTimersByTimeAsync(10);
    expect(agencyTrace.querySelector('[data-cf-gloss="1"]')?.textContent).toBe('主体能动性');
    expect(agencyTrace.getAttribute('data-cf-contextual')).toBe('1');

    // 3. Now trigger full-page translation (Alt+A / WEBPAGE_TOGGLE_COMMAND) AFTER word traces exist!
    listeners[0]({ type: 'WEBPAGE_TOGGLE_COMMAND', forceAction: 'start' }, {}, () => {});
    await vi.advanceTimersByTimeAsync(60);

    // LLM MUST receive 100% pure original English sentence with ZERO Chinese gloss leak and ZERO <xN> wrappers!
    expect(sentBatchItems).toHaveLength(1);
    expect(sentBatchItems[0]?.text).toBe(originalParagraphText);
    expect(sentBatchItems[0]?.text).not.toContain('主体能动性');
    expect(sentBatchItems[0]?.text).not.toContain('认识论的');
    expect(sentBatchItems[0]?.text).not.toMatch(/<x\d+>/);

    // Restoring full-page translation removes [data-cf-injected="1"] while keeping both word traces alive!
    listeners[0]({ type: 'WEBPAGE_TOGGLE_COMMAND', forceAction: 'restore' }, {}, () => {});
    expect(dom.window.document.querySelectorAll('[data-cf-injected="1"]').length).toBe(0);
    expect(dom.window.document.querySelectorAll('[data-cf-trace="1"]').length).toBe(2);

    // 4. Close card, then click directly on the `.cf-word-gloss` badge -> re-opens card without double-wrapping!
    (dom.window.document.querySelector('[data-testid="cf-dict-close"]') as HTMLButtonElement).click();
    expect(dom.window.document.querySelector('[data-testid="cf-web-dict-card"]')).toBeNull();

    const glossBadge = agencyTrace.querySelector('[data-cf-gloss="1"]') as HTMLElement;
    glossBadge.dispatchEvent(
      new dom.window.MouseEvent('click', { bubbles: true, button: 0, clientX: 0, clientY: 0 }),
    );
    await vi.advanceTimersByTimeAsync(20);
    expect(dom.window.document.querySelector('[data-testid="cf-web-dict-card"]')).not.toBeNull();
    expect(
      dom.window.document.querySelectorAll('[data-cf-trace="1"][data-cf-word="agency"]').length,
    ).toBe(1);

    // 5. Removing from Wordbook unwraps the trace; re-adding to Wordbook re-applies the trace!
    const wbBtn = dom.window.document.querySelector(
      '[data-testid="cf-dict-wordbook-btn"]',
    ) as HTMLButtonElement;
    wbBtn.click();
    await vi.advanceTimersByTimeAsync(20);
    expect(
      dom.window.document.querySelector('[data-cf-trace="1"][data-cf-word="agency"]'),
    ).toBeNull();

    wbBtn.click();
    await vi.advanceTimersByTimeAsync(20);
    expect(
      dom.window.document.querySelector('[data-cf-trace="1"][data-cf-word="agency"]'),
    ).not.toBeNull();

    // 6. Live SETTINGS_UPDATED switching traceStyle to 'ruby-above' updates all active traces!
    liveSettings.dictionary.traceStyle = 'ruby-above';
    listeners[0]({ type: 'SETTINGS_UPDATED', settings: structuredClone(liveSettings) }, {}, () => {});
    const allRubyTraces = Array.from(dom.window.document.querySelectorAll('[data-cf-trace="1"]'));
    expect(allRubyTraces.length).toBe(2);
    expect(allRubyTraces.every((el) => el.getAttribute('data-cf-trace-style') === 'ruby-above')).toBe(
      true,
    );

    // 7. Clicking [data-testid="cf-dict-trace-btn"] toggles wordTrace off and cleanly unwraps ALL traces to byte-identical original DOM!
    const cardTraceToggleBtn = dom.window.document.querySelector(
      '[data-testid="cf-dict-trace-btn"]',
    ) as HTMLButtonElement;
    expect(cardTraceToggleBtn.textContent).toBe('✓ 留痕');
    cardTraceToggleBtn.click();
    expect(cardTraceToggleBtn.textContent).toBe('留痕');
    expect(dom.window.document.querySelectorAll('[data-cf-trace="1"]').length).toBe(0);
    expect(p1.childNodes.length).toBe(1);
    expect(p1.textContent).toBe(originalParagraphText);
  });
});
