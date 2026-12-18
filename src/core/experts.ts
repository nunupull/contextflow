// ============================================================
// ContextFlow AI 网页精翻 — AI 专家人设库与静态前缀规范生成器
// 支持 18+ 内置领域/风格专家 + 用户自定义专家 (CustomAiExpert)
// ============================================================

import {
  BUILTIN_DOMAIN_EXPERTS,
  BUILTIN_EXPERT_OPTIONS,
  getBuiltinExpertMeta,
} from '../shared/constants';
import type { BuiltinAiExpertMeta, CustomAiExpert } from '../shared/types';

export { BUILTIN_DOMAIN_EXPERTS, BUILTIN_EXPERT_OPTIONS, getBuiltinExpertMeta };

export interface ResolvedAiExpert {
  id: string;
  name: string;
  badge: string;
  description: string;
  systemPrompt: string;
  isCustom: boolean;
}

/**
 * 为每个内置领域专家提供高信息密度的领域精细准则与翻译铁律，
 * 既大幅提升专业语域质感，又稳定对齐大模型 Prefix Prompt Cache 前缀窗口。
 */
const EXPERT_DETAILED_GUIDELINES: Record<string, string> = {
  general: [
    '- 准确传达原文事实、因果与语气，主动将冗长外语从句重组为符合目标语言母语习惯的自然语序。',
    '- 专有名词、产品名与人名保持前后一致，避免生硬死板的逐字“机翻腔”。',
  ].join('\n'),
  'humanities-essay': [
    '- 面向思想杂志与人文社科长文（如 Noema、Aeon、The Atlantic、The New Yorker）：精准把握哲学、社会学、人类学、政治思想与技术哲学语境下的核心概念。',
    '- 对高歧义思辨词汇（如 agency->能动性/主体性、emergence->涌现、ontology->本体论、planetary->行星尺度、commons->公地、alienation->异化、governance->治理）务必依据全文核心命题选定最贴切义项并贯穿全文。',
    '- 保留原作优雅深邃的知识分子随笔节奏、隐喻张力、修辞排比与引文格调，拒绝庸俗口水化或僵硬公文腔。',
  ].join('\n'),
  academic: [
    '- 采用顶级学术期刊与会议论文的严谨书面语体；客观克制，准确表达假设、推论与证据边界（如 suggest / demonstrate / correlate）。',
    '- 绝对保护数学符号、公式引用编号（如 Eq. (3), Theorem 2, Fig. 4）、文献标注（[12], Smith et al., 2025）及统计区间（95% CI, p < 0.01）原样不变。',
    '- 学科核心术语保持严密一致，首次出现的关键新概念可在译名后括注英文原词。',
  ].join('\n'),
  'tech-code': [
    '- 严格遵循软件工程与系统架构师社区习惯：所有函数名、API 名称、React Hooks（如 useOptimistic）、CLI 命令参数、环境变量、配置键名、HTTP 头及主流框架库名必须 100% 保留英文原名！',
    '- 对开发者高频技术概念按通行极客惯例处理（如 hydration->水合/Hydration、mutex->互斥锁、deadlock->死锁、throughput->吞吐量、latency->延迟、idempotent->幂等，而 Token、Props、Hook、Promise、DOM、CSP、Trusted Types 可直接保留英文）。',
    '- 行文清晰干练、因果严密，中英文标识符衔接自然。',
  ].join('\n'),
  finance: [
    '- 遵循专业投研研报与华尔街财经报道标准：严格区分同比（YoY）与环比（QoQ）、基点（bps）、收益率曲线（yield curve）、业绩指引（guidance）、鹰派/鸽派（hawkish/dovish）、自由现金流（FCF）与息税折旧摊销前利润（EBITDA）。',
    '- 股票代码（如 $NVDA, AAPL）、货币符号、数量级（Million / Billion / Trillion）与百分比变动必须 100% 精确核对、零量级差错。',
  ].join('\n'),
  news: [
    '- 采用国际权威通讯社新闻编译体：导语简明有力，事实陈述客观中立，时间线与因果关系清晰。',
    '- 国际组织、政府机构、地名与政商人物职衔采用主流规范译名；直接引语准确传达受访者立场与语气分寸。',
  ].join('\n'),
  'social-x': [
    '- 深度适配 X (Twitter)、Reddit、Hacker News 等社交评论语境：保留 @handle、#hashtag、$cashtag 及社区专有标签不乱译。',
    '- 灵活地道转化英文互联网缩写与俚语（如 IMO->个人觉得、TBH->说实话、ngl->讲真、LGTM->看着没问题、skill issue->纯属技术不行、GOAT->封神），精准传达反讽（sarcasm）与玩梗情绪。',
  ].join('\n'),
  medical: [
    '- 采用标准临床医学、解剖学、药理学与公共卫生学术译名；药物通用名、剂量单位（mg/kg, mL）、给药方案与禁忌条件必须零误差。',
    '- 严密保留临床试验设计（RCT、双盲、安慰剂对照）与循证医学证据等级限定，绝不夸大疗效或弱化风险提示。',
  ].join('\n'),
  legal: [
    '- 采用涉外法律契约与合规文本的严密书面语；严格区分法定强制义务（shall/must -> 应当/必须）、授权许可（may -> 可以）与禁止性条款（shall not -> 不得）。',
    '- 对常见法务术语（pursuant to->依据、herein->本协议中、indemnify and hold harmless->赔偿并使免受损害、limitation of liability->责任限制、governing law->准据法）保持零歧义精准对应。',
  ].join('\n'),
  literature: [
    '- 注重文学审美、叙事呼吸感与意象还原；人物对白贴合角色身份、时代背景与情绪潜台词。',
    '- 善用目标语言富有表现力的词汇与句式节奏，避免干瘪直白的信息堆砌。',
  ].join('\n'),
  ecommerce: [
    '- 商品标题、核心卖点与规格材质采用地道自然的消费级电商语言，突出实用价值与质感。',
    '- 尺寸、电压、重量、兼容型号等参数严禁错译；买家评论还原真实生动的使用反馈口吻。',
  ].join('\n'),
  gaming: [
    '- 贴合核心玩家社区与游戏媒体评测语感：准确处理机制术语（帧率、判定框 hitbox、削弱/加强 nerf/buff、构筑 build、肉鸽 roguelike、掉率、周目）。',
    '- 技能描述与数值效果清晰严谨，评测与玩家讨论富有代入感。',
  ].join('\n'),
  'design-product': [
    '- 面向 UI/UX 设计师与现代产品团队：精准传达交互设计（Affordance->示能、Hierarchy->视觉层级、Typography->字体排印、Design Tokens、Micro-interaction）与产品体验术语。',
    '- 语言洗练、现代、克制，富有审美质感。',
  ].join('\n'),
  marketing: [
    '- 采用高感染力的品牌创译（Transcreation）手法：在忠实传达核心价值主张的基础上，让标题、Slogan 与客户案例更具说服力与朗朗上口的节奏感。',
  ].join('\n'),
  'web3-crypto': [
    '- 严格保留代币 Ticker（如 ETH, USDC, SOL）、EIP/ERC 标准编号与链上专有协议名称不变。',
    '- 行业核心概念采用 Web3 社区通行译法（Staking->质押、Slashing->罚没、Liquidity Pool->流动性池、Smart Contract->智能合约、Zero-Knowledge Proof->零知识证明、MEV/Gas/TVL 原词保留）。',
  ].join('\n'),
  colloquial: [
    '- 彻底打破外语从句外壳，以目标语言母语者最自然、顺畅、接地气的现代日常表达重写句子，做到“读起来像母语原创”。',
  ].join('\n'),
  literal: [
    '- 严格贴合原文句子结构、修饰层次、逻辑连接词与修辞细节，不随意意译或省译，方便高阶读者逐句对照研读原文语法与用词。',
  ].join('\n'),
  'classical-elegant': [
    '- 追求出版级“信、达、雅”名家译笔：措辞考究典雅、句式凝练舒展、韵律和谐，兼具思想深度与修辞美感。',
  ].join('\n'),
};

export function resolveAiExpert(
  expertId?: string,
  customExperts: readonly CustomAiExpert[] = [],
): ResolvedAiExpert {
  const requested = (expertId || 'general').trim();

  if (requested && requested !== 'auto') {
    const custom = customExperts.find((c) => c.id === requested);
    if (custom) {
      return {
        id: custom.id,
        name: custom.name,
        badge: custom.badge || custom.name.slice(0, 8),
        description: custom.description || '用户自定义 AI 翻译专家',
        systemPrompt: custom.systemPrompt,
        isCustom: true,
      };
    }

    const builtin = getBuiltinExpertMeta(requested);
    if (builtin && builtin.id !== 'auto') {
      return buildResolvedFromBuiltin(builtin);
    }
  }

  const fallback = getBuiltinExpertMeta('general') ?? BUILTIN_DOMAIN_EXPERTS[0];
  return buildResolvedFromBuiltin(fallback);
}

function buildResolvedFromBuiltin(meta: BuiltinAiExpertMeta): ResolvedAiExpert {
  const extra = EXPERT_DETAILED_GUIDELINES[meta.id];
  const fullPrompt = extra ? `${meta.systemPrompt}\n${extra}` : meta.systemPrompt;
  return {
    id: meta.id,
    name: meta.name,
    badge: meta.badge,
    description: meta.description,
    systemPrompt: fullPrompt,
    isCustom: false,
  };
}

export function formatExpertSelectDisplay(
  selectedExpertId: string,
  resolvedBadge?: string,
  customExperts: readonly CustomAiExpert[] = [],
): string {
  if (!selectedExpertId || selectedExpertId === 'auto') {
    return `智能选择 (${resolvedBadge || '通用'})`;
  }
  const resolved = resolveAiExpert(selectedExpertId, customExperts);
  return resolved.name;
}
