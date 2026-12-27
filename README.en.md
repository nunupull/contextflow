<div align="center">
  <img src="public/icon/128.png" width="72" height="72" alt="">
  <h1>ContextFlow</h1>
  <p>Document-aware bilingual web page translation extension for Chrome and Edge (BYOK), with formula preservation, click-word contextual dictionary, inline word glosses, and a local wordbook.</p>
  <p><a href="./README.md">简体中文</a> · <a href="https://nunupull.github.io/contextflow/">Interactive Preview</a> · <a href="https://github.com/nunupull/contextflow/releases">Download Releases</a> · <a href="./llms.txt">llms.txt</a> · <a href="#why-this-project-exists">Why ContextFlow</a> · <a href="#quick-install">Quick Install</a> · <a href="#supported-providers">Providers</a></p>
</div>

ContextFlow is an open-source (MIT), local-first Manifest V3 browser extension for Chrome and Microsoft Edge built with WXT, React 19, and TypeScript. It translates long-form web articles using full-document context and locked terminology directly through your own API key (DeepSeek, OpenAI, Gemini, Claude, Groq, SiliconFlow) or local Ollama—without accounts, proxy servers, or subscription paywalls.

<table>
  <tr>
    <th width="50%">Before · Page with MathJax Formulas & Interactive Option Cards</th>
    <th width="50%">After · Bilingual Layout, Preserved Formulas & Inline Glosses</th>
  </tr>
  <tr>
    <td><a href="docs/images/before-stem-cards.png"><img src="docs/images/before-stem-cards.png" alt="Original English page containing inline and display math formulas, short text input stems, and clickable topic cards"></a></td>
    <td><a href="docs/images/after-stem-cards.png"><img src="docs/images/after-stem-cards.png" alt="Translated page preserving all math formulas and input controls while adding bilingual text and concise inline glosses on clicked words"></a></td>
  </tr>
  <tr>
    <th width="50%">Long-Form Reading · Click-Word Contextual Dictionary</th>
    <th width="50%">Local Wordbook · Source Sentence Snapshots & Exports</th>
  </tr>
  <tr>
    <td><a href="docs/images/click-word-dictionary.png"><img src="docs/images/click-word-dictionary.png" alt="Clicking a word opens a contextual dictionary card displaying phonetics, audio playback, Collins/Youdao definitions, and the exact sense in the current sentence"></a></td>
    <td><a href="docs/images/wordbook.png"><img src="docs/images/wordbook.png" alt="Local wordbook listing lookup counts, contextual definitions, bilingual source sentence snapshots, flashcards, and Anki/Markdown/CSV/JSON export controls"></a></td>
  </tr>
</table>

Screenshots above are captured directly from the running extension. You can also try an interactive no-install preview on the [project website](https://nunupull.github.io/contextflow/).

## Why This Project Exists

Reading dense long-form essays, humanities reviews, academic surveys, or engineering docs in a browser usually forces people to juggle two or three disconnected tools:

1. **Conventional paragraph translation lacks document-level memory.** Built-in browser translation overwrites the original text so you cannot compare side by side. Standard segment-by-segment plugins send isolated sentences to the model, causing key terms (such as philosophical `agency` or domain-specific terminology) to drift across the beginning and end of an article.
2. **Commercial extensions often place document context and genre prompts behind a monthly paywall.** Even when users supply their own DeepSeek or OpenAI API key, full-context refinement is commonly gated behind paid memberships. Many all-in-one plugins also bundle video subtitles, PDF widgets, and persistent floating sidebars into the same interface, cluttering ordinary reading pages.
3. **Reading and vocabulary retention are split across separate tools.** Looking up a word requires another hover-dictionary extension. Once its popup closes, no reading trace remains on the page, and saved word lists strip away the exact sentence and article where the word appeared.

ContextFlow narrows its scope strictly to web reading—connecting **document-aware bilingual translation -> click-word contextual lookup with subtle inline glosses -> local wordbook with original bilingual sentence snapshots** inside one low-distraction extension. It intentionally excludes video/audio capture permissions and unrelated widgets.

### How It Compares

| Dimension | Built-in Browser Translate | Subscription Bilingual Extensions | Standalone Hover Dictionary Extensions | ContextFlow |
| --- | --- | --- | --- | --- |
| Document summary & cross-paragraph terminology lock | Overwrites original page | Frequently restricted to paid plans even with BYOK | Single-word or single-sentence only | Enabled directly with your own API key; fixed system-prompt prefix maximizes server-side Prefix Cache hits |
| Genre-specific prompts | Single generic engine | Domain experts often locked to paid tiers | No document genre routing | 18 built-in genre prompts (humanities, software engineering, papers, news, finance) plus per-domain custom rules |
| Click-word lookup & inline glosses | Not supported | Mostly phrase translation without bilingual dictionary or wordbook | No trace after closing popup, or highlights every unfamiliar word across the screen | Click any word for Collins/Youdao definitions plus exact sentence sense; leaves a short gloss only beside words you clicked |
| Wordbook & context review | None | Basic favorites or none | Often stores isolated words without context | Saves lookup count, bilingual sentence snapshot, article title and URL; built-in flashcards + Anki (`.tsv`), Markdown, CSV, JSON export |
| Complex DOM, formulas & strict CSP | Frequently corrupts code or math | May skip interactive option cards | Does not reflow whole pages | Preserves links, drop caps (`float: left`), inline code, MathJax/KaTeX/`<math>`, interactive stems, and strict CSP/Trusted Types pages |
| Visual footprint | Address bar icon | Persistent floating dock and multi-module menus | Always-on floating widget | Web-reading only; progress toast auto-hides after 2s, edge button tucks cleanly and can be dismissed with `x` |

## Key Capabilities

- **Full-document context & Prefix Cache efficiency.** Before translating segments, ContextFlow extracts the article's theme and terminology table. Subsequent segment calls share an identical static system-prompt prefix so providers (DeepSeek, OpenAI, Anthropic `cache_control`, Gemini) hit server-side prompt caching and keep long-article API costs low.
- **Context-fingerprinted local caching (`p2:` / `d2:`).** Cached paragraph translations and contextual word lookups in IndexedDB are keyed by document context fingerprint (`docSummary` + `docTerms`), model, and prompt. Refreshing the same article hits 100% local cache, while ambiguous sentences (such as `"They approached the bank."`) never leak cached translations across unrelated domains.
- **Lossless typography & formula protection.** Preserves inline links, italics, bold spans, inline code, and math formulas while skipping fenced code blocks. Switch between bilingual and translation-only display, choose from four visual styles (left rule, clean paragraph, dashed underline, hover reveal), or press `Alt+A` to toggle back to the original page.
- **Click-word contextual dictionary & inline glosses.** Click an English word for bilingual definitions, UK/US phonetics, audio playback, and a contextual gloss tailored to the current sentence. Optionally pin a compact inline tag or ruby annotation beside the clicked word and record it automatically in your local wordbook.
- **Local wordbook with Anki & Markdown export.** Tracks repeat lookups, source sentences, translations, and source URLs in local IndexedDB. Supports search, starring, mastery filters, two-sided flashcards, and export to Anki `.tsv`, Markdown `.md`, Excel-compatible `.csv`, or `.json` backup.

## Quick Install

Requires **Chrome** or **Microsoft Edge** (Manifest V3).

### Option 1: Prebuilt Package (No Node.js Required)

1. Download the latest `contextflow-v*-chrome-mv3.zip` from [GitHub Releases](https://github.com/nunupull/contextflow/releases) and extract it to a local folder.
2. Open `chrome://extensions` (or `edge://extensions`) and enable **Developer mode**.
3. Click **Load unpacked** and select the extracted folder containing `manifest.json`.

### Option 2: Build from Source

Requires Node.js 22.12+ (Node.js 24 LTS recommended):

```bash
git clone https://github.com/nunupull/contextflow.git
cd contextflow
npm ci && npm run build
```

Then load **`.output/chrome-mv3`** via **Load unpacked** in Chrome or Edge.

### Configure & Start Reading

1. Click the ContextFlow toolbar icon, enter your API key (DeepSeek is selected by default; local Ollama requires no key), and save.
2. Open any foreign-language article and press `Alt+A` or click the tucked edge trigger button. Tabs that were already open before installation work immediately without reloading.

## Supported Providers

ContextFlow ships with no backend or relay server. Requests go directly from the extension background Service Worker to your configured endpoint:

| Provider | Default Endpoint | Example Models | Notes |
| --- | --- | --- | --- |
| DeepSeek | `https://api.deepseek.com/v1` | `deepseek-flash`, `deepseek-v4-pro` | OpenAI-compatible; server-side Prefix Cache with low-latency non-thinking mode |
| OpenAI | `https://api.openai.com/v1` | `gpt-6-luna`, `gpt-6.1-terra`, `gpt-6.2-sol`, `gpt-6.3-astra`, `gpt-5.4-mini` | Official API with automatic `max_completion_tokens` negotiation and `cached_tokens` accounting |
| Google Gemini | `https://generativelanguage.googleapis.com/v1beta` | `gemini-helium`, `gemini-4-neon`, `gemini-4-carbon`, `gemini-3.5-flash-lite` | Native API; minimizes extra thinking latency for fast translation |
| Anthropic Claude | `https://api.anthropic.com/v1` | `claude-haiku-5-5`, `claude-sonnet-5-6`, `claude-opus-5-6` | Native Messages API with ephemeral `cache_control` |
| SiliconFlow | `https://api.siliconflow.cn/v1` | `deepseek-ai/DeepSeek-V4.1-Flash`, `deepseek-ai/DeepSeek-V4-Pro`, `Qwen/Qwen3.8-27B`, `zai-org/GLM-5.3-Flash` | OpenAI-compatible |
| Groq | `https://api.groq.com/openai/v1` | `openai/gpt-oss-120b`, `openai/gpt-oss-20b`, `qwen/qwen3.8-27b`, `llama-3.3-70b-versatile` | OpenAI-compatible |
| Ollama (Local) | `http://127.0.0.1:11434/v1` | `qwen3.5:9b`, `qwen3.8:27b`, `qwen4:35b-a3b`, `gemma3:12b` | Fully offline local inference; no API key required |
| Custom OpenAI-Compatible | User-specified | Any model ID | Works with OpenRouter, LiteLLM, vLLM, and self-hosted gateways with adaptive parameter fallback |

## FAQ & Troubleshooting

| Question / Symptom | Resolution |
| --- | --- |
| How does ContextFlow preserve MathJax / KaTeX formulas and inline code during web translation? | Inline math nodes, code elements, and links are masked with deterministic placeholders before sending text to the LLM and restored via standard DOM APIs (zero `innerHTML`, compatible with strict CSP and Trusted Types). |
| Why does `Alt+A` not respond on certain pages? | The shortcut may conflict with another extension; reassign it at `chrome://extensions/shortcuts`. Browser internal pages (`chrome://`, `edge://`, extension stores) restrict content script injection by design. |
| How do I fix CORS errors when connecting to local Ollama? | Browser extension requests carry a `chrome-extension://` origin header. Start Ollama with `OLLAMA_ORIGINS=*` set in your environment variables and restart the Ollama service. |
| Why did a clicked word not open the dictionary card? | Verify that Click-Word Lookup is enabled in the popup or Settings -> Layout & Interaction. Links, buttons, inputs, and code blocks are intentionally excluded so normal page interactions remain undisturbed. |
| How do I refresh cached translations for a page? | Segments are cached locally in IndexedDB keyed by model, prompt, and article context fingerprint. Clear the translation cache in Settings -> Cache & Usage to force regeneration. |

## Privacy & Data Handling

API keys, custom prompts, and preferences are stored locally in `chrome.storage.local` (exported settings automatically strip all API keys). Translation caches, lookup history, and your wordbook are stored locally in `IndexedDB`. Page text is sent only from the extension background worker directly to the LLM endpoint you configured. Basic word dictionary definitions and audio use public dictionary endpoints (Youdao / Free Dictionary API), while sentence-specific glosses use your configured model.

## Development & Verification

Built with [WXT](https://wxt.dev/), React 19, and TypeScript (`entrypoints/` for MV3 background, content script, popup, and options; `src/core/` for DOM scanning, inline protection, genre/terminology extraction, translation, and export; `src/providers/` for LLM & dictionary adapters; `tests/` for Vitest unit tests and Playwright E2E checks):

```bash
npm run typecheck
npm test
npm run build
node tests/e2e/verify.mjs
npm run verify:release
```

## Related Local-First Workflow Tools

Part of a focused suite of local-first, BYOK tools connected through open plain-text formats (`.md`, `.tsv`, `.srt`, `.pdf`, `.canvas`), indexed at [nunupull.github.io](https://nunupull.github.io/):

| Workflow Stage | Project | Role |
| --- | --- | --- |
| Online Web Reading | **ContextFlow** (this repo) | Document-aware bilingual web translation, formula preservation & local wordbook (`.tsv` / `.md`) |
| Foreign Video & Lectures | [SubFlow](https://github.com/nunupull/subflow) | Live tab ASR, fragmented auto-caption semantic merging & local media bilingual subtitles |
| Printable Study Handouts | [Foreign Press PDF](https://github.com/nunupull/foreign-press-pdf) | Convert English articles into printable LaTeX bilingual PDFs with page-aligned vocabulary |
| Offline Paper & Book Scanning | [OrthoScan](https://github.com/nunupull/ortho-scan) | Zero-dependency physical-optics 3D desk crop, ARAP flatten, deshadow & spectral unmix to `~34 KB` searchable MRC PDF |
| Spatial Research & Writing | [Cure](https://github.com/nunupull/cure) | Local-first spatial whiteboard synced live with continuous manuscripts on `node:sqlite` & Yjs |
| Desktop Audio Engineering | [Meteor Studio](https://github.com/nunupull/meteor-studio) | 32-stage double-precision PEQ, loudness-matched blind testing & Equalizer APO bridge |

## License

Released under the [MIT License](LICENSE).
