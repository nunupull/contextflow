// ============================================================
// ContextFlow AI 网页精翻 — 无损克隆嫁接行内标签掩码引擎 (Clone-and-Graft DOM Masker)
// 100% 纯 DOM API 序列化与栈式反序列化：零不安全字符串赋值，100% 兼容严格 CSP Trusted Types！
// ============================================================

const ELEMENT_NODE = 1;
const TEXT_NODE = 3;

export interface MaskedNodeRegistry {
  /** 成对可译包裹标签外壳 (<x1>...</x1>) -> 浅克隆 Element */
  wrappers: Map<number, Element>;
  /** 原子冻结孤岛节点 (<v1/>) -> 深克隆 Node（如 .katex 公式、短代码标识符、SVG 图标） */
  voids: Map<number, Node>;
}

export interface SerializedParagraph {
  /** 发送给 LLM 的紧凑掩码文本（如 "See <x1>W3C Spec</x1> and call <v1/>."） */
  maskedText: string;
  /** 可见自然语言纯文本（用于语种检测与候选术语提取） */
  plainText: string;
  /** 用于无损还原真实 DOM 节点的克隆注册表 */
  registry: MaskedNodeRegistry;
  wrapperCount: number;
  voidCount: number;
}

const ATOMIC_VOID_TAGS = new Set([
  'math',
  'mjx-container',
  'svg',
  'img',
  'kbd',
  'var',
  'samp',
  'picture',
  'video',
  'audio',
  'canvas',
  'iframe',
  'object',
  'input',
  'select',
  'textarea',
  'button',
]);

const PAIRED_INLINE_TAGS = new Set([
  'a',
  'strong',
  'b',
  'em',
  'i',
  'mark',
  'u',
  's',
  'del',
  'ins',
  'sub',
  'sup',
  'small',
  'abbr',
  'cite',
  'q',
  'dfn',
  'time',
  'font',
  'span',
  'label',
  'code',
]);

const SKIP_SUBTREE_TAGS = new Set(['script', 'style', 'noscript', 'template']);

const ATOMIC_CLASS_NAMES = [
  'notranslate',
  'katex',
  'katex-display',
  'katex-mathml',
  'katex-html',
  'MathJax',
  'MathJax_Display',
  'MathJax_Preview',
  'MathJax_SVG',
  'MathJax_SVG_Display',
  'MathJax_CHTML',
  'mjx-chtml',
  'mjx-container',
  'mjx-math',
  'monaco-editor',
  'cm-editor',
];

const ATOMIC_CLASS_RE =
  /(?:^|\s)(?:notranslate|katex|katex-display|katex-mathml|katex-html|MathJax|MathJax_Display|MathJax_Preview|MathJax_SVG|MathJax_SVG_Display|MathJax_CHTML|mjx-chtml|mjx-container|mjx-math|monaco-editor|cm-editor)(?:\s|$)/;

const CF_OWN_CLASS_RE = /(?:^|\s)(?:cf-web-trans|cf-word-gloss)(?:\s|$)/;

export function hasClassName(el: Element, className: string): boolean {
  const raw = el.getAttribute?.('class');
  if (!raw) return false;
  if (raw === className) return true;
  return raw.split(/\s+/).includes(className);
}

const EMPTY_ATTR_NAMES: ReadonlyArray<string> = [];

export function getFastAttrNames(el: Element): ReadonlyArray<string> {
  if (typeof el.hasAttributes === 'function' && !el.hasAttributes()) {
    return EMPTY_ATTR_NAMES;
  }
  if (typeof el.getAttributeNames === 'function') {
    return el.getAttributeNames();
  }
  return listAttributeNames(el);
}

export function getFastClassName(el: Element): string {
  const prop = (el as HTMLElement).className;
  if (typeof prop === 'string') return prop;
  return el.getAttribute?.('class') ?? '';
}

/** 识别 ContextFlow 自身注入的双语节点与悬浮控件，确保永不自我递归扫描 */
export function isContextFlowOwnElement(el: Element): boolean {
  const rawTag = el.tagName;
  if (rawTag === 'CONTEXTFLOW-WEB-UI' || rawTag === 'contextflow-web-ui') {
    return true;
  }
  const names = getFastAttrNames(el);
  if (names.length === 0) return false;
  for (let i = 0; i < names.length; i++) {
    const n = names[i];
    if (
      n === 'data-cf-injected' ||
      n === 'data-cf-host' ||
      n === 'data-contextflow-web' ||
      n === 'data-cf-gloss'
    ) {
      return true;
    }
    if (n === 'class') {
      const cls = getFastClassName(el);
      if (cls && CF_OWN_CLASS_RE.test(cls)) return true;
    } else if (n === 'data-testid') {
      const tid = el.getAttribute?.('data-testid');
      if (tid && tid.startsWith('cf-web-')) return true;
    }
  }
  return false;
}

const CLI_OR_CODE_HEAD_WORDS = new Set([
  'npm',
  'npx',
  'pnpm',
  'yarn',
  'bun',
  'node',
  'deno',
  'git',
  'gh',
  'docker',
  'kubectl',
  'cargo',
  'rustc',
  'pip',
  'uv',
  'python',
  'python3',
  'pytest',
  'go',
  'java',
  'mvn',
  'gradle',
  'make',
  'cmake',
  'gcc',
  'clang',
  'curl',
  'wget',
  'ssh',
  'sudo',
  'apt',
  'brew',
  'cd',
  'ls',
  'mkdir',
  'rm',
  'cp',
  'mv',
  'cat',
  'grep',
  'wxt',
  'tsc',
  'vitest',
  'const',
  'let',
  'var',
  'async',
  'await',
  'return',
  'yield',
  'throw',
  'typeof',
  'keyof',
  'instanceof',
  'import',
  'export',
  'default',
  'function',
  'class',
  'interface',
  'type',
  'enum',
  'struct',
  'impl',
  'trait',
  'fn',
  'pub',
  'def',
  'void',
  'null',
  'true',
  'false',
  'string',
  'number',
  'boolean',
]);

/**
 * 判断行内 `<code>` 是否为无需翻译的纯代码标识符/API 调用/CLI 命令（<= 40 字符），
 * 如 `useOptimistic()`、`require-trusted-types-for`、`prompt_cache_hit_tokens`、`npm test`。
 */
export function isShortPureCodeToken(rawText: string): boolean {
  const trimmed = rawText.trim();
  if (!trimmed || trimmed.length > 40) return false;

  if (!/\s/.test(trimmed)) {
    return true;
  }
  if (/[()[\]{}<>=/+*&_$#@~^|\\:;`.\-0-9]/.test(trimmed)) {
    return true;
  }
  if (/[a-z][A-Z]/.test(trimmed) || /[A-Za-z0-9]_[A-Za-z0-9]/.test(trimmed)) {
    return true;
  }
  if (/^[A-Z0-9_\s-]+$/.test(trimmed)) {
    return true;
  }
  const words = trimmed.split(/\s+/);
  if (words.length <= 4 && CLI_OR_CODE_HEAD_WORDS.has(words[0].toLowerCase())) {
    return true;
  }
  return false;
}

/** 判断行内元素是否应作为原子冻结孤岛 `<vN/>` 原封不动保留 */
export function isAtomicInlineElement(
  el: Element,
  memo?: WeakMap<Element, boolean>,
): boolean {
  if (memo) {
    const cached = memo.get(el);
    if (cached !== undefined) return cached;
  }
  const tag = el.tagName?.toLowerCase() ?? '';
  if (ATOMIC_VOID_TAGS.has(tag)) {
    memo?.set(el, true);
    return true;
  }

  const names = getFastAttrNames(el);
  for (let i = 0; i < names.length; i++) {
    const n = names[i];
    if (n === 'class') {
      const cls = getFastClassName(el);
      if (cls && ATOMIC_CLASS_RE.test(cls)) {
        memo?.set(el, true);
        return true;
      }
    } else if (n === 'data-no-translate') {
      memo?.set(el, true);
      return true;
    } else if (n === 'translate') {
      if (el.getAttribute?.('translate')?.trim().toLowerCase() === 'no') {
        memo?.set(el, true);
        return true;
      }
    } else if (n === 'contenteditable') {
      const ce = el.getAttribute?.('contenteditable')?.trim().toLowerCase();
      if (ce === 'true' || ce === '') {
        memo?.set(el, true);
        return true;
      }
    }
  }

  if (tag === 'code') {
    const codeText = el.textContent ?? '';
    if (isShortPureCodeToken(codeText)) {
      memo?.set(el, true);
      return true;
    }
  }

  memo?.set(el, false);
  return false;
}

function listAttributeNames(el: Element): string[] {
  if (typeof el.getAttributeNames === 'function') {
    return el.getAttributeNames();
  }
  if (el.attributes) {
    const out: string[] = [];
    for (let i = 0; i < el.attributes.length; i++) {
      const attr = el.attributes[i];
      if (attr?.name) out.push(attr.name);
    }
    return out;
  }
  return [];
}

/**
 * 识别杂志首字下沉（Dropcap）`<span class="dropcap">W</span>hen`：
 * 若单字母大号首字 span 紧贴后续英文词尾（如 `W` + `hen` -> `When`），
 * 序列化时将首字母拆解合并回完整单词，避免 `<x1>W</x1>hen` 导致大模型误读单词残片！
 */
function isSingleLetterDropcapSpan(el: Element, nextSibling: Node | null): boolean {
  const tag = el.tagName?.toLowerCase() ?? '';
  if (tag !== 'span') return false;
  const txt = el.textContent ?? '';
  if (!/^[A-ZÀ-ÖØ-Þ]$/.test(txt)) return false;
  if (!nextSibling || nextSibling.nodeType !== TEXT_NODE) return false;
  const nextVal = nextSibling.nodeValue ?? '';
  // 紧跟无空格的小写词尾，如 `<span class="dropcap">W</span>hen we speak...`
  if (/^[a-zà-öø-ÿ]/.test(nextVal)) {
    return true;
  }
  const cls = (el.getAttribute?.('class') ?? '').toLowerCase();
  return /drop[-_]?cap|first[-_]?letter|initial[-_]?cap/.test(cls);
}

/** 净化克隆节点：移除重复 id、内联 on* 事件属性与危险 javascript: 链接 */
function sanitizeClonedTree(root: Node, deep: boolean): void {
  if (root.nodeType !== ELEMENT_NODE) return;
  const el = root as Element;
  const tag = el.tagName?.toLowerCase() ?? '';

  if (tag !== 'svg') {
    el.removeAttribute?.('id');
  }

  for (const attrName of listAttributeNames(el)) {
    const lower = attrName.toLowerCase();
    if (lower.startsWith('on')) {
      el.removeAttribute?.(attrName);
    } else if ((lower === 'href' || lower === 'src' || lower === 'xlink:href') && tag !== 'img') {
      const val = (el.getAttribute?.(attrName) ?? '').trim();
      if (/^javascript:/i.test(val)) {
        el.removeAttribute?.(attrName);
      }
    }
  }

  if (deep && tag !== 'svg' && el.childNodes) {
    for (let i = 0; i < el.childNodes.length; i++) {
      const child = el.childNodes[i];
      if (child && child.nodeType === ELEMENT_NODE) {
        sanitizeClonedTree(child, true);
      }
    }
  }
}

function hasMeaningfulSpanAttributes(el: Element): boolean {
  for (const name of listAttributeNames(el)) {
    const lower = name.toLowerCase();
    if (lower === 'id') continue;
    const val = el.getAttribute?.(name);
    if (val && val.trim().length > 0) return true;
  }
  return false;
}

function normalizeInlineWhitespace(input: string): string {
  return input.replace(/[\t\r\n ]+/g, ' ');
}

/**
 * 将段落 DOM 节点序列化为紧凑代数占位符 (`<x1>...</x1>`, `<v1/>`) 并建立内存克隆节点映射表。
 */
export function serializeParagraphWithMasks(element: Element): SerializedParagraph {
  const wrappers = new Map<number, Element>();
  const voids = new Map<number, Node>();
  let nextWrapperId = 1;
  let nextVoidId = 1;
  const plainParts: string[] = [];

  const registerVoid = (node: Element): string => {
    const id = nextVoidId++;
    const cloned = node.cloneNode(true);
    sanitizeClonedTree(cloned, true);
    voids.set(id, cloned);
    return `<v${id}/>`;
  };

  const serializeChildren = (parent: Node): string => {
    if (!parent.childNodes || parent.childNodes.length === 0) return '';
    let acc = '';

    for (let i = 0; i < parent.childNodes.length; i++) {
      const child = parent.childNodes[i];
      if (!child) continue;

      if (child.nodeType === TEXT_NODE) {
        const raw = child.nodeValue ?? '';
        if (raw) {
          const norm = normalizeInlineWhitespace(raw);
          acc += norm;
          plainParts.push(norm);
        }
        continue;
      }

      if (child.nodeType !== ELEMENT_NODE) {
        continue;
      }

      const childEl = child as Element;
      if (isContextFlowOwnElement(childEl)) {
        continue;
      }

      const tag = childEl.tagName?.toLowerCase() ?? '';
      if (SKIP_SUBTREE_TAGS.has(tag)) {
        continue;
      }

      if (tag === 'br') {
        acc += '\n';
        plainParts.push('\n');
        continue;
      }

      if (isAtomicInlineElement(childEl)) {
        // 跳过 MathJax v2 空置的隐藏预览占位节点，避免产生多余的空 <vN/> 占位符
        if (hasClassName(childEl, 'MathJax_Preview') && !(childEl.textContent ?? '').trim()) {
          continue;
        }
        acc += registerVoid(childEl);
        if (tag === 'code' || tag === 'kbd') {
          const tokenTxt = (childEl.textContent ?? '').trim();
          if (tokenTxt) plainParts.push(tokenTxt);
        }
        continue;
      }

      // 查词原位留痕包裹节点（`<span class="cf-word-trace" data-cf-trace="1">word<span data-cf-gloss="1">微注</span></span>`）
      // 透明展开为原始单词纯文本，子级 data-cf-gloss 由 isContextFlowOwnElement 自动跳过，零中文泄漏且零多余 <xN> 占位符！
      if (childEl.hasAttribute?.('data-cf-trace') || hasClassName(childEl, 'cf-word-trace')) {
        acc += serializeChildren(childEl);
        continue;
      }

      // 杂志首字下沉 span（如 `<span class="dropcap">W</span>hen`）透明展开为完整单词 `When`
      const nextSibling = parent.childNodes[i + 1] ?? null;
      if (isSingleLetterDropcapSpan(childEl, nextSibling)) {
        acc += serializeChildren(childEl);
        continue;
      }

      if (tag === 'span' && !hasMeaningfulSpanAttributes(childEl)) {
        acc += serializeChildren(childEl);
        continue;
      }

      if (PAIRED_INLINE_TAGS.has(tag)) {
        const id = nextWrapperId++;
        const inner = serializeChildren(childEl);
        if (!inner.trim()) {
          nextWrapperId = id;
          acc += inner;
          continue;
        }

        const leadMatch = /^(\s+)/.exec(inner);
        const trailMatch = /(\s+)$/.exec(inner);
        const lead = leadMatch ? leadMatch[1] : '';
        const trail = trailMatch && inner.length > lead.length ? trailMatch[1] : '';
        const core = inner.slice(lead.length, inner.length - trail.length);

        const shell = childEl.cloneNode(false) as Element;
        sanitizeClonedTree(shell, false);
        wrappers.set(id, shell);
        acc += `${lead}<x${id}>${core}</x${id}>${trail}`;
        continue;
      }

      acc += serializeChildren(childEl);
    }

    return acc;
  };

  const rawMasked = serializeChildren(element);
  const maskedText = rawMasked
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();

  const plainText = plainParts
    .join('')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();

  return {
    maskedText,
    plainText,
    registry: {
      wrappers,
      voids,
    },
    wrapperCount: wrappers.size,
    voidCount: voids.size,
  };
}

const MASK_TOKEN_RE = /<x(\d+)\s*>|<\/x(\d+)\s*>|<v(\d+)\s*\/?>|<\/v(\d+)\s*>/gi;
const STRAY_MASK_REMNANT_RE = /<\/?(?:x|v)\d+\b[^>]*>|<(?:x|v)\d+$/gi;
const ESCAPED_MASK_PLACEHOLDER_RE = /&lt;(\/?(?:x|v)\d+\s*\/?)&gt;/gi;

function appendTextWithLineBreaks(
  doc: Document,
  target: ParentNode & Node,
  rawSlice: string,
): void {
  if (!rawSlice) return;
  const cleaned = rawSlice.replace(STRAY_MASK_REMNANT_RE, '');
  if (!cleaned) return;

  if (!cleaned.includes('\n')) {
    target.appendChild(doc.createTextNode(cleaned));
    return;
  }

  const lines = cleaned.split('\n');
  for (let i = 0; i < lines.length; i++) {
    if (lines[i]) {
      target.appendChild(doc.createTextNode(lines[i]));
    }
    if (i < lines.length - 1) {
      target.appendChild(doc.createElement('br'));
    }
  }
}

export interface ReconstructDomOptions {
  /** 自动找回被弱模型意外遗漏的 <vN/> 公式/代码原子节点（默认 true） */
  recoverDroppedVoids?: boolean;
}

/**
 * 用 100% 纯 DOM API (`createDocumentFragment` + `createTextNode` + `cloneNode`) 重建译文 DOM 子树：
 * - 天然免疫 XSS 注入与 `require-trusted-types-for 'script'` 报错；
 * - 自动修复未闭合、交叉嵌套或残留的 `<xN>` / `<vN/>` 占位符（0 裸标签泄漏）。
 */
export function reconstructTranslatedDom(
  doc: Document,
  translatedText: string,
  registry: MaskedNodeRegistry,
  options: ReconstructDomOptions = {},
): DocumentFragment {
  const recoverDroppedVoids = options.recoverDroppedVoids ?? true;
  const fragment = doc.createDocumentFragment();
  if (!translatedText && registry.voids.size === 0) {
    return fragment;
  }

  const normalizedInput = (translatedText ?? '').replace(ESCAPED_MASK_PLACEHOLDER_RE, '<$1>');

  const stack: Array<{ id: number; node: ParentNode & Node }> = [];
  const usedVoids = new Set<number>();
  const currentContainer = (): ParentNode & Node =>
    stack.length > 0 ? stack[stack.length - 1].node : fragment;

  MASK_TOKEN_RE.lastIndex = 0;
  let cursor = 0;
  let match: RegExpExecArray | null;

  while ((match = MASK_TOKEN_RE.exec(normalizedInput)) !== null) {
    if (match.index > cursor) {
      appendTextWithLineBreaks(doc, currentContainer(), normalizedInput.slice(cursor, match.index));
    }
    cursor = match.index + match[0].length;

    if (match[1] !== undefined) {
      const id = Number.parseInt(match[1], 10);
      const template = registry.wrappers.get(id);
      if (!template) continue;
      if (stack.some((entry) => entry.id === id)) continue;
      const clonedShell = template.cloneNode(false) as Element;
      currentContainer().appendChild(clonedShell);
      stack.push({ id, node: clonedShell });
      continue;
    }

    if (match[2] !== undefined) {
      const id = Number.parseInt(match[2], 10);
      let foundIdx = -1;
      for (let i = stack.length - 1; i >= 0; i--) {
        if (stack[i].id === id) {
          foundIdx = i;
          break;
        }
      }
      if (foundIdx >= 0) {
        stack.length = foundIdx;
      }
      continue;
    }

    if (match[3] !== undefined) {
      const id = Number.parseInt(match[3], 10);
      const voidTemplate = registry.voids.get(id);
      if (!voidTemplate) continue;
      const clonedVoid = voidTemplate.cloneNode(true);
      currentContainer().appendChild(clonedVoid);
      usedVoids.add(id);
      continue;
    }
  }

  if (cursor < normalizedInput.length) {
    appendTextWithLineBreaks(doc, currentContainer(), normalizedInput.slice(cursor));
  }

  stack.length = 0;

  if (recoverDroppedVoids && registry.voids.size > 0) {
    const sortedIds = Array.from(registry.voids.keys()).sort((a, b) => a - b);
    for (const id of sortedIds) {
      if (usedVoids.has(id)) continue;
      const voidTemplate = registry.voids.get(id);
      if (!voidTemplate) continue;
      const currentText = fragment.textContent ?? '';
      if (currentText.length > 0 && !/\s$/.test(currentText)) {
        fragment.appendChild(doc.createTextNode(' '));
      }
      fragment.appendChild(voidTemplate.cloneNode(true));
    }
  }

  return fragment;
}
