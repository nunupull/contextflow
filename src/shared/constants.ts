// ============================================================
// ContextFlow AI 网页精翻 — 默认配置、34 语种矩阵、8 大 BYOK 服务与 18+ AI 专家定义
// 所有预置 API Key 均为空字符串（100% BYOK），零硬编码密钥。
// ============================================================

import type {
  BuiltinAiExpertId,
  BuiltinAiExpertMeta,
  LanguageOption,
  LlmProfile,
  UsageTelemetry,
  WebpageThemeMeta,
  WebpageThemePreset,
  WebpageTranslateState,
  WebRefineSettings,
} from './types';

export const APP_NAME = 'ContextFlow AI 网页精翻';
export const APP_SHORT_NAME = 'AI 网页精翻';

export const SCHEMA_VERSION = 2;
export const PROMPT_VERSION = 2;

export const SETTINGS_STORAGE_KEY = 'contextflow_web_settings_v1';
export const TELEMETRY_STORAGE_KEY = 'contextflow_web_telemetry_v1';
export const IDB_NAME = 'contextflow_web_cache_db';
export const IDB_VERSION = 2;

export const AI_REFINE_TOOLTIP_TEXT =
  '开启后，翻译时 AI 会自动关联上下文，深度理解当前语境，翻译质量更优。';

// ============================================================
// 1. 8 大预置 BYOK 大模型服务（零硬编码 API Key）
// ============================================================

export const PRESET_LLM_PROFILES: readonly LlmProfile[] = [
  {
    id: 'deepseek',
    name: 'DeepSeek',
    kind: 'openai-compatible',
    baseUrl: 'https://api.deepseek.com/v1',
    apiKey: '',
    model: 'deepseek-flash',
    availableModels: ['deepseek-flash', 'deepseek-v4-pro'],
    supportsJsonMode: true,
    isPreset: true,
  },
  {
    id: 'openai',
    name: 'OpenAI',
    kind: 'openai-compatible',
    baseUrl: 'https://api.openai.com/v1',
    apiKey: '',
    model: 'gpt-6-luna',
    availableModels: [
      'gpt-6-luna',
      'gpt-6.1-terra',
      'gpt-6.2-sol',
      'gpt-6.3-astra',
      'gpt-5.4-mini',
    ],
    supportsJsonMode: true,
    isPreset: true,
  },
  {
    id: 'gemini',
    name: 'Google Gemini',
    kind: 'gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    apiKey: '',
    model: 'gemini-helium',
    availableModels: [
      'gemini-helium',
      'gemini-4-neon',
      'gemini-4-carbon',
      'gemini-3.5-flash-lite',
    ],
    supportsJsonMode: true,
    thinkingBudget: 0,
    isPreset: true,
  },
  {
    id: 'anthropic-claude',
    name: 'Anthropic Claude',
    kind: 'anthropic',
    baseUrl: 'https://api.anthropic.com/v1',
    apiKey: '',
    model: 'claude-haiku-5-5',
    availableModels: ['claude-haiku-5-5', 'claude-sonnet-5-6', 'claude-opus-5-6'],
    supportsJsonMode: true,
    isPreset: true,
  },
  {
    id: 'siliconflow',
    name: '硅基流动 SiliconFlow',
    kind: 'openai-compatible',
    baseUrl: 'https://api.siliconflow.cn/v1',
    apiKey: '',
    model: 'deepseek-ai/DeepSeek-V4.1-Flash',
    availableModels: [
      'deepseek-ai/DeepSeek-V4.1-Flash',
      'deepseek-ai/DeepSeek-V4-Pro',
      'Qwen/Qwen3.8-27B',
      'zai-org/GLM-5.3-Flash',
    ],
    supportsJsonMode: true,
    isPreset: true,
  },
  {
    id: 'groq-llm',
    name: 'Groq LLM',
    kind: 'openai-compatible',
    baseUrl: 'https://api.groq.com/openai/v1',
    apiKey: '',
    model: 'openai/gpt-oss-120b',
    availableModels: [
      'openai/gpt-oss-120b',
      'openai/gpt-oss-20b',
      'qwen/qwen3.8-27b',
      'llama-3.3-70b-versatile',
    ],
    supportsJsonMode: true,
    isPreset: true,
  },
  {
    id: 'ollama',
    name: 'Ollama (本地)',
    kind: 'openai-compatible',
    baseUrl: 'http://127.0.0.1:11434/v1',
    apiKey: '',
    model: 'qwen3.5:9b',
    availableModels: ['qwen3.5:9b', 'qwen3.8:27b', 'qwen4:35b-a3b', 'gemma3:12b'],
    supportsJsonMode: true,
    isPreset: true,
  },
  {
    id: 'custom-llm',
    name: '自定义 OpenAI 兼容',
    kind: 'openai-compatible',
    baseUrl: '',
    apiKey: '',
    model: '',
    supportsJsonMode: true,
    isPreset: true,
  },
];

export function isLocalhostEndpoint(baseUrl?: string): boolean {
  if (!baseUrl) return false;
  return /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?(\/|$)/i.test(baseUrl.trim());
}

/**
 * 判断指定 LLM Profile 是否已完成必填配置。
 * - 本地 Ollama 或指向 localhost 的自定义兼容网关无需强制填写 API Key；
 * - 云端预置服务（DeepSeek / OpenAI / Gemini / Claude / SiliconFlow / Groq）必须具备非空 API Key。
 */
export function isLlmProfileConfigured(profile?: LlmProfile | null): boolean {
  if (!profile) return false;
  const hasEndpoint = Boolean(profile.baseUrl?.trim() && profile.model?.trim());
  if (!hasEndpoint) return false;
  if (profile.id === 'ollama') return true;
  if (profile.id === 'custom-llm' && isLocalhostEndpoint(profile.baseUrl)) return true;
  return Boolean(profile.apiKey?.trim());
}

export function getActiveLlmProfile(settings: WebRefineSettings): LlmProfile {
  const found = settings.llm.profiles.find((p) => p.id === settings.llm.activeProfileId);
  return found ?? settings.llm.profiles[0] ?? PRESET_LLM_PROFILES[0];
}

export function isHeavyReasoningModel(model?: string): boolean {
  const m = (model || '').trim().toLowerCase();
  if (!m) return false;
  if (
    /^(?:[\w.-]+\/)?(?:o[1-9](?:\b|-)|gpt-6\.[1-9]|gpt-5(?:-pro|-thinking)?$|gpt-5\.\d+-pro|codex-)/i.test(
      m,
    )
  ) {
    return true;
  }
  if (/gemini-(?:4-(?:carbon|neon)|(?:2\.5|3(?:\.\d+)?)-pro)/i.test(m)) {
    return true;
  }
  if (/^(?:[\w.-]+\/)?(?:deepseek-(?:r1|reasoner|v4-pro)|claude-opus-)/i.test(m)) {
    return true;
  }
  if (/thinking/i.test(m) && !/non-?thinking/i.test(m)) {
    return true;
  }
  return false;
}

export function getRecommendedFastModel(profileId: string): string | undefined {
  switch (profileId) {
    case 'openai':
      return 'gpt-6-luna';
    case 'gemini':
      return 'gemini-helium';
    case 'deepseek':
      return 'deepseek-flash';
    case 'anthropic-claude':
      return 'claude-haiku-5-5';
    case 'siliconflow':
      return 'deepseek-ai/DeepSeek-V4.1-Flash';
    case 'groq-llm':
      return 'openai/gpt-oss-120b';
    case 'ollama':
      return 'qwen3.5:9b';
    default:
      return PRESET_LLM_PROFILES.find((p) => p.id === profileId)?.model || undefined;
  }
}

// ============================================================
// 2. 全球 34 目标语种 & 35 源语种矩阵（含 RTL 原生支持）
// ============================================================

export const TARGET_LANGUAGES: readonly LanguageOption[] = [
  { code: 'zh-CN', label: '简体中文', nativeLabel: '简体中文' },
  { code: 'zh-TW', label: '繁体中文', nativeLabel: '繁體中文' },
  { code: 'yue', label: '粤语', nativeLabel: '粵語' },
  { code: 'en', label: '英语', nativeLabel: 'English' },
  { code: 'ja', label: '日语', nativeLabel: '日本語' },
  { code: 'ko', label: '韩语', nativeLabel: '한국어' },
  { code: 'fr', label: '法语', nativeLabel: 'Français' },
  { code: 'de', label: '德语', nativeLabel: 'Deutsch' },
  { code: 'es', label: '西班牙语', nativeLabel: 'Español' },
  { code: 'pt', label: '葡萄牙语', nativeLabel: 'Português' },
  { code: 'ru', label: '俄语', nativeLabel: 'Русский' },
  { code: 'it', label: '意大利语', nativeLabel: 'Italiano' },
  { code: 'nl', label: '荷兰语', nativeLabel: 'Nederlands' },
  { code: 'pl', label: '波兰语', nativeLabel: 'Polski' },
  { code: 'uk', label: '乌克兰语', nativeLabel: 'Українська' },
  { code: 'tr', label: '土耳其语', nativeLabel: 'Türkçe' },
  { code: 'vi', label: '越南语', nativeLabel: 'Tiếng Việt' },
  { code: 'th', label: '泰语', nativeLabel: 'ไทย' },
  { code: 'id', label: '印尼语', nativeLabel: 'Bahasa Indonesia' },
  { code: 'ms', label: '马来语', nativeLabel: 'Bahasa Melayu' },
  { code: 'tl', label: '菲律宾语', nativeLabel: 'Filipino' },
  { code: 'hi', label: '印地语', nativeLabel: 'हिन्दी' },
  { code: 'bn', label: '孟加拉语', nativeLabel: 'বাংলা' },
  { code: 'ar', label: '阿拉伯语', nativeLabel: 'العربية', rtl: true },
  { code: 'fa', label: '波斯语', nativeLabel: 'فارسی', rtl: true },
  { code: 'he', label: '希伯来语', nativeLabel: 'עברית', rtl: true },
  { code: 'sv', label: '瑞典语', nativeLabel: 'Svenska' },
  { code: 'no', label: '挪威语', nativeLabel: 'Norsk' },
  { code: 'da', label: '丹麦语', nativeLabel: 'Dansk' },
  { code: 'fi', label: '芬兰语', nativeLabel: 'Suomi' },
  { code: 'el', label: '希腊语', nativeLabel: 'Ελληνικά' },
  { code: 'cs', label: '捷克语', nativeLabel: 'Čeština' },
  { code: 'hu', label: '匈牙利语', nativeLabel: 'Magyar' },
  { code: 'ro', label: '罗马尼亚语', nativeLabel: 'Română' },
];

export const SOURCE_LANGUAGES: readonly LanguageOption[] = [
  { code: 'auto', label: '自动检测', nativeLabel: 'Auto' },
  ...TARGET_LANGUAGES,
];

// ============================================================
// 3. AI 专家预置矩阵（智能选择 + 18 大垂直领域与风格专家）
// ============================================================

export const BUILTIN_EXPERT_OPTIONS: readonly BuiltinAiExpertMeta[] = [
  {
    id: 'auto',
    name: '智能选择',
    badge: '通用',
    category: 'smart',
    description: '基于域名规则、DOM 结构与全文语义自动匹配最契合的领域翻译专家',
    sampleDomains: ['全网智能路由'],
    systemPrompt:
      '根据文章所属领域自动匹配最恰当的语域、句法与专业术语规范，兼顾准确性与母语可读性。',
  },
  {
    id: 'general',
    name: '通用',
    badge: '通用',
    category: 'domain',
    description: '均衡自然的高质量通用翻译，消除生硬机翻腔，适合日常网页与综合文章',
    sampleDomains: ['wikipedia.org', 'medium.com'],
    systemPrompt:
      '你是一位资深双语编译专家。译文应当准确忠实、行文自然流畅，主动调整外语长定语语序以符合目标语言母语习惯，彻底消除“翻译腔”。',
  },
  {
    id: 'humanities-essay',
    name: '人文社科',
    badge: '人文社科',
    category: 'domain',
    description: '专为思想评论、哲学随笔、社会学与文化深度长文打造（如 Noema、Aeon、The Atlantic、New Yorker）',
    sampleDomains: ['noemamag.com', 'aeon.co', 'theatlantic.com', 'newyorker.com', 'substack.com'],
    systemPrompt:
      '你是一位精通哲学、思想史、社会学与文化评论的人文社科资深译者。请精准辨析多义哲学/思想概念（如 agency、being、emergence、governance、commons、alienation 等）在全文论证脉络中的确切义项，保留作者的思辨张力、修辞节奏与优雅深邃的知识分子随笔文风，切忌庸俗化或公文腔。',
  },
  {
    id: 'academic',
    name: '学术论文',
    badge: '学术论文',
    category: 'domain',
    description: '严谨学术书面语，保护公式引用、统计区间（95% CI, p < 0.05）与学科规范译名',
    sampleDomains: ['arxiv.org', 'nature.com', 'science.org', 'ieee.org', 'sciencedirect.com'],
    systemPrompt:
      '你是一位顶级学术期刊与会议论文专业译者。请采用严谨、克制、精确的学术书面语；妥善拆分复杂被动句与长定语从句；严格保留公式编号、文献引用（如 Eq. (3), [12], et al.）及统计指标格式不变；专业术语保持全文高度统一。',
  },
  {
    id: 'tech-code',
    name: '编程技术',
    badge: '编程技术',
    category: 'domain',
    description: '开发者极客规范，强制保留 API、类名、Hook、CLI 参数与框架专名不乱译',
    sampleDomains: ['github.com', 'stackoverflow.com', 'developer.mozilla.org', 'news.ycombinator.com'],
    systemPrompt:
      '你是一位资深系统架构师与技术文档译者。严禁强行翻译函数名、API 标识符、类名、React Hooks、CLI 参数、文件路径及主流开源框架名（如 Promise、Hook、Props、Token、hydration、mutex 等按开发者惯例保留英文或精准译名）；技术逻辑表达清晰干练。',
  },
  {
    id: 'finance',
    name: '财经商业',
    badge: '财经商业',
    category: 'domain',
    description: '投研与商业报道规范，精准处理宏观金融指标、财报口径、基点与量级换算',
    sampleDomains: ['bloomberg.com', 'ft.com', 'wsj.com', 'economist.com', 'seekingalpha.com'],
    systemPrompt:
      '你是一位华尔街投研分析师与顶级财经媒体主编。请严格遵循金融专业译名（如 bps->基点、YoY->同比、QoQ->环比、guidance->业绩指引、hawkish/dovish->鹰派/鸽派、yield curve->收益率曲线），确保一切货币金额、百分比与财务口径零误差。',
  },
  {
    id: 'news',
    name: '新闻资讯',
    badge: '新闻资讯',
    category: 'domain',
    description: '国际新闻编译体，导语简练客观，机构译名、人物职衔与引语立场高度规范',
    sampleDomains: ['nytimes.com', 'bbc.com', 'reuters.com', 'theguardian.com', 'apnews.com'],
    systemPrompt:
      '你是一位资深国际新闻编译主编。请采用客观、克制、凝练的新闻报道文体；机构名称、地名与官员头衔遵循主流权威译法；直接引语忠实还原说话人语气与分寸。',
  },
  {
    id: 'social-x',
    name: '推文社交',
    badge: '推文社交',
    category: 'domain',
    description: '高网感社区语境，精准还原 X/Twitter、Reddit 缩写黑话、反讽玩梗与鲜活口吻',
    sampleDomains: ['x.com', 'twitter.com', 'reddit.com', 'threads.net', 'bsky.app'],
    systemPrompt:
      '你是一位深谙中外互联网社区文化的社交媒体翻译达人。请保留 @用户名、#话题标签 与 $股票代码 原样不变；准确捕捉推文与评论中的缩写俚语（如 IMO、TBH、ngl、LGTM、skill issue）、反讽（sarcasm）与玩梗情绪，用鲜活自然的社交口语表达。',
  },
  {
    id: 'medical',
    name: '医学健康',
    badge: '医学健康',
    category: 'domain',
    description: '循证医学与生命科学规范，精准传达解剖、药理、剂量条件与临床证据强度',
    sampleDomains: ['ncbi.nlm.nih.gov', 'mayoclinic.org', 'thelancet.com', 'nejm.org'],
    systemPrompt:
      '你是一位医学文献与临床指南资深译者。请严格采用标准医学解剖学、病理学与药理学译名，精准保留药物剂量、给药途径、不良反应概率与循证证据等级限定词，严禁模糊或夸大医学结论。',
  },
  {
    id: 'legal',
    name: '法律合规',
    badge: '法律合规',
    category: 'domain',
    description: '法务契约与隐私条款严谨体，严密区分权利义务助动词（shall/may）与免责限定',
    sampleDomains: ['law.cornell.edu', 'law.com', 'law360.com'],
    systemPrompt:
      '你是一位执业涉外律师与法律文本译者。请使用严密、零歧义的法律书面语，严格区分 shall（应当/必须）、may（可以）、herein、pursuant to、indemnify 等法定权利义务与条件限定，绝不遗漏任何定语或例外条款。',
  },
  {
    id: 'literature',
    name: '文学小说',
    badge: '文学小说',
    category: 'domain',
    description: '注重叙事节奏、人物对话口吻、心理意象与文学审美张力的沉浸式译风',
    sampleDomains: ['gutenberg.org', 'archiveofourown.org', 'wattpad.com', 'royalroad.com'],
    systemPrompt:
      '你是一位文学翻译家。请细腻还原原作的叙事节奏、环境氛围、隐喻意象与人物性格鲜明的对话口吻，注重文字的韵律感与情感张力。',
  },
  {
    id: 'ecommerce',
    name: '跨境电商',
    badge: '跨境电商',
    category: 'domain',
    description: '商品详情、材质规格与买家评论地道化，突出核心卖点与真实消费体验',
    sampleDomains: ['amazon.com', 'ebay.com', 'shopify.com', 'etsy.com'],
    systemPrompt:
      '你是一位跨境电商本地化专家。商品标题与卖点描述应简洁抓人、符合目标市场购物习惯；尺码、材质、型号与包装参数准确清晰；用户评价还原真实买家口吻。',
  },
  {
    id: 'gaming',
    name: '游戏动漫',
    badge: '游戏动漫',
    category: 'domain',
    description: '主机/PC 游戏媒体评测、技能机制、Steam 社区梗与二次元术语本土化',
    sampleDomains: ['store.steampowered.com', 'ign.com', 'gamespot.com', 'kotaku.com', 'pcgamer.com'],
    systemPrompt:
      '你是一位资深游戏本地化译者与核心玩家。请地道处理游戏机制术语（如 roguelike、nerf/buff、DPS、hitbox、build、frame rate 等）、装备技能效果与玩家社区行话，兼顾热血感与机制精确度。',
  },
  {
    id: 'design-product',
    name: '产品设计',
    badge: '产品设计',
    category: 'domain',
    description: 'UI/UX 设计系统、人机交互（HCI）、工业建筑美学与 SaaS 产品方法论',
    sampleDomains: ['figma.com', 'nngroup.com', 'dezeen.com', 'producthunt.com', 'linear.app'],
    systemPrompt:
      '你是一位资深产品设计师（UI/UX）与设计评论译者。请准确传达交互设计、设计系统（Design Tokens、Affordance、Hierarchy、Typography）与产品增长术语，保持克制现代的审美表达。',
  },
  {
    id: 'marketing',
    name: '品牌营销',
    badge: '品牌营销',
    category: 'domain',
    description: 'SaaS 落地页、品牌故事与增长文案创译，兼顾感染力、节奏感与价值主张',
    sampleDomains: ['adweek.com', 'hubspot.com'],
    systemPrompt:
      '你是一位顶尖品牌文案创译专家（Transcreation Specialist）。在忠于核心产品价值主张的前提下，将英文 Slogan、Landing Page 与营销案例转化为富有感染力、朗朗上口的目标语言表达。',
  },
  {
    id: 'web3-crypto',
    name: 'Web3 加密',
    badge: 'Web3 加密',
    category: 'domain',
    description: '区块链协议、白皮书、DeFi/ZK 密码学与链上生态术语精准保留',
    sampleDomains: ['coindesk.com', 'cointelegraph.com', 'decrypt.co', 'ethereum.org'],
    systemPrompt:
      '你是一位区块链协议研究员与 Web3 资深译者。请严格保留代币符号（Ticker）、链上合约术语及行业通用专名（如 Staking->质押、Liquidity Pool->流动性池、ZK-Rollup、MEV、Gas、TVL），绝不生硬汉化专有协议名。',
  },
  {
    id: 'colloquial',
    name: '地道意译',
    badge: '地道意译',
    category: 'style',
    description: '打破原文句壳束缚，按母语读者最自然、最易读的方式重构表达',
    sampleDomains: ['风格专家'],
    systemPrompt:
      '请采用地道意译策略：在完全吃透原文含义的基础上，彻底摆脱外语句式框架，如同目标语言母语作者直接撰写一般自然流畅、通俗易懂。',
  },
  {
    id: 'literal',
    name: '严谨直译',
    badge: '严谨直译',
    category: 'style',
    description: '贴近原文语法结构、意群层次与修辞细节，适合精读对照与外语研习',
    sampleDomains: ['风格专家'],
    systemPrompt:
      '请采用严谨直译策略：尽可能贴合原文的意群层次、修辞细节与逻辑连接关系，不随意删减或过度发挥，便于读者做严密的双语对照研读。',
  },
  {
    id: 'classical-elegant',
    name: '信达雅深译',
    badge: '信达雅深译',
    category: 'style',
    description: '出版级名家译笔，用词考究凝练、节奏舒展典雅，适合深度长文典藏阅读',
    sampleDomains: ['风格专家'],
    systemPrompt:
      '请秉持严复“信、达、雅”之出版级深译标准：理解深透、遣词考究凝练、句式错落有致，兼具思想锐度与文学美感。',
  },
];

/** 除 `auto` 外的 18 个具象领域与风格内置专家 */
export const BUILTIN_DOMAIN_EXPERTS: readonly BuiltinAiExpertMeta[] =
  BUILTIN_EXPERT_OPTIONS.filter((item) => item.id !== 'auto');

export function getBuiltinExpertMeta(id: string): BuiltinAiExpertMeta | undefined {
  return BUILTIN_EXPERT_OPTIONS.find((item) => item.id === id);
}

// ============================================================
// 4. 双语视觉排版主题预设
// ============================================================

export const WEBPAGE_THEME_PRESETS: readonly WebpageThemeMeta[] = [
  {
    id: 'classic-line',
    label: '经典左线对照',
    shortLabel: '左线对照',
    description: '左侧柔和青蓝导引线区分原文与译文，层次分明、耐读护眼',
  },
  {
    id: 'immersive-clean',
    label: '纯净无痕段落',
    shortLabel: '纯净无痕',
    description: '无边框原生书籍质感，译文如原网页排印般自然融入段落下方',
  },
  {
    id: 'dashed-underline',
    label: '柔和虚线标注',
    shortLabel: '虚线标注',
    description: '微细虚线承托译文，适合高密度学术文献与技术文档精读',
  },
  {
    id: 'learning-blur',
    label: '防剧透毛玻璃·悬停显字',
    shortLabel: '悬停显字',
    description: '默认轻度毛玻璃模糊译文辅助外语泛读，鼠标悬停或轻触即刻清晰显字',
  },
];

export const WEBPAGE_THEME_MAP: Record<WebpageThemePreset, WebpageThemeMeta> = {
  'classic-line': WEBPAGE_THEME_PRESETS[0],
  'immersive-clean': WEBPAGE_THEME_PRESETS[1],
  'dashed-underline': WEBPAGE_THEME_PRESETS[2],
  'learning-blur': WEBPAGE_THEME_PRESETS[3],
};

// ============================================================
// 5. 默认配置与空状态工厂
// ============================================================

export const DEFAULT_SETTINGS: WebRefineSettings = {
  schemaVersion: SCHEMA_VERSION,
  llm: {
    activeProfileId: 'deepseek',
    fallbackProfileId: '',
    profiles: PRESET_LLM_PROFILES.map((p) => ({
      ...p,
      availableModels: p.availableModels ? [...p.availableModels] : undefined,
      extraHeaders: p.extraHeaders ? { ...p.extraHeaders } : undefined,
    })),
    temperature: 0.1,
  },
  translation: {
    sourceLang: 'auto',
    targetLang: 'zh-CN',
    concurrency: 4,
    batchSize: 8,
    autoTranslateDomains: [],
    excludedDomains: [],
    customGlossary: [],
  },
  refine: {
    enabled: true,
    expertId: 'auto',
    customExperts: [],
  },
  display: {
    mode: 'bilingual',
    theme: 'classic-line',
    floatingBall: true,
    selectionPopup: true,
    fontScalePercent: 100,
    statusToastMode: 'auto-hide',
    translateUiLabels: 'auto',
  },
  dictionary: {
    enabled: true,
    triggerMode: 'click',
    autoSaveToWordbook: true,
    aiContextEnrich: true,
    pronunciationAccent: 'us',
    autoPronounce: false,
    wordTrace: true,
    traceStyle: 'inline-pill',
    autoTraceWordbook: false,
    apiBaseUrlOverride: '',
  },
  cache: {
    enabled: true,
    maxEntries: 5000,
  },
};

export function createDefaultSettings(): WebRefineSettings {
  return JSON.parse(JSON.stringify(DEFAULT_SETTINGS)) as WebRefineSettings;
}

export function createEmptyTelemetry(now = Date.now()): UsageTelemetry {
  return {
    totalInputTokens: 0,
    totalOutputTokens: 0,
    totalCachedTokens: 0,
    totalRequests: 0,
    cacheHits: 0,
    pagesTranslated: 0,
    paragraphsTranslated: 0,
    estimatedCostUsd: 0,
    byProvider: {},
    lastResetAt: now,
  };
}

export function createIdleTabTranslateState(
  tabId?: number,
  url?: string,
  settings?: Pick<WebRefineSettings, 'display'>,
): WebpageTranslateState {
  let hostname = '';
  if (url) {
    try {
      hostname = new URL(url).hostname;
    } catch {
      hostname = '';
    }
  }
  return {
    tabId,
    url,
    hostname,
    active: false,
    phase: 'idle',
    translatedBlocks: 0,
    totalBlocks: 0,
    cachedBlocks: 0,
    resolvedExpertId: 'general',
    resolvedExpertBadge: '通用',
    termCount: 0,
    displayMode: settings?.display.mode ?? 'bilingual',
    theme: settings?.display.theme ?? 'classic-line',
    updatedAt: Date.now(),
  };
}

// ============================================================
// 6. 语言规范化与 RTL 工具
// ============================================================

const CANONICAL_BASE_LANGS = new Set<string>([
  'yue',
  'ja',
  'ko',
  'fr',
  'de',
  'es',
  'pt',
  'ru',
  'it',
  'nl',
  'pl',
  'uk',
  'tr',
  'vi',
  'th',
  'id',
  'ms',
  'tl',
  'hi',
  'bn',
  'ar',
  'fa',
  'he',
  'sv',
  'no',
  'da',
  'fi',
  'el',
  'cs',
  'hu',
  'ro',
]);

const LEGACY_ISO_ALIASES: Record<string, string> = {
  fil: 'tl',
  tag: 'tl',
  iw: 'he',
  heb: 'he',
  in: 'id',
  ind: 'id',
  nb: 'no',
  nn: 'no',
  nob: 'no',
  nno: 'no',
  nor: 'no',
  jpn: 'ja',
  kor: 'ko',
  fra: 'fr',
  fre: 'fr',
  deu: 'de',
  ger: 'de',
  spa: 'es',
  por: 'pt',
  rus: 'ru',
  ita: 'it',
  nld: 'nl',
  dut: 'nl',
  pol: 'pl',
  ukr: 'uk',
  tur: 'tr',
  vie: 'vi',
  tha: 'th',
  msa: 'ms',
  may: 'ms',
  hin: 'hi',
  ben: 'bn',
  ara: 'ar',
  fas: 'fa',
  per: 'fa',
  swe: 'sv',
  dan: 'da',
  fin: 'fi',
  ell: 'el',
  gre: 'el',
  ces: 'cs',
  cze: 'cs',
  hun: 'hu',
  ron: 'ro',
  rum: 'ro',
  eng: 'en',
};

const RTL_LANG_CODES = new Set<string>(['ar', 'fa', 'he', 'ur', 'yi', 'ps', 'sd', 'ug']);

export function normalizeLanguageCode(code?: string): string {
  if (!code) return 'auto';
  const trimmed = code.trim().replace(/_/g, '-');
  if (!trimmed) return 'auto';
  const lower = trimmed.toLowerCase();
  if (lower === 'auto') return 'auto';

  const parts = lower.split('-').filter(Boolean);
  const primary = parts[0] ?? '';

  if (primary === 'yue' || parts.includes('yue')) {
    return 'yue';
  }

  if (primary === 'zh' || primary === 'cmn' || primary === 'zho' || primary === 'chi') {
    if (
      parts.includes('hant') ||
      parts.includes('tw') ||
      parts.includes('hk') ||
      parts.includes('mo')
    ) {
      return 'zh-TW';
    }
    return 'zh-CN';
  }

  const aliased = LEGACY_ISO_ALIASES[primary] ?? primary;
  if (CANONICAL_BASE_LANGS.has(aliased)) {
    return aliased;
  }

  if (aliased === 'en') {
    return 'en';
  }

  const region = parts[1];
  return region ? `${aliased}-${region.toUpperCase()}` : aliased;
}

export function isRtlLanguage(code?: string): boolean {
  if (!code) return false;
  const normalized = normalizeLanguageCode(code);
  const base = normalized.split('-')[0]?.toLowerCase() ?? '';
  return RTL_LANG_CODES.has(base);
}

export function getLanguageLabel(code?: string): string {
  const normalized = normalizeLanguageCode(code);
  const exact = SOURCE_LANGUAGES.find((item) => item.code === normalized);
  if (exact) return exact.label;
  const base = normalized.split('-')[0]?.toLowerCase() ?? '';
  const byBase = SOURCE_LANGUAGES.find((item) => item.code.toLowerCase() === base);
  if (byBase) return byBase.label;
  return code?.trim() || '自动检测';
}

export function normalizeHostname(input?: string): string {
  if (!input) return '';
  const raw = input.trim().toLowerCase();
  if (!raw) return '';
  try {
    if (raw.includes('://')) {
      return new URL(raw).hostname.toLowerCase().replace(/^www\./, '');
    }
  } catch {
    // ignore malformed URL
  }
  return raw.replace(/^[*.]+/, '').split('/')[0]?.replace(/^www\./, '') ?? '';
}

export function isDomainInList(hostnameOrUrl: string, domainList: readonly string[]): boolean {
  const host = normalizeHostname(hostnameOrUrl);
  if (!host) return false;
  for (const item of domainList) {
    const target = normalizeHostname(item);
    if (!target) continue;
    if (host === target || host.endsWith(`.${target}`)) {
      return true;
    }
  }
  return false;
}
