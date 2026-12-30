// ============================================================
// ContextFlow AI 网页精翻 — 增量 JSON 槽位流式提取器
// 单遍 O(N) 扫描，仅在槽位字符串闭合双引号到达后发射，供 SSE 流式逐段即时上屏。
// ============================================================

interface ScannerFrame {
  kind: 'obj' | 'arr';
  isSlotMap: boolean;
  expecting: 'key_or_end' | 'colon' | 'value' | 'comma_or_end';
  currentKey: string | null;
}

function skipLeadingReasoningAndFences(raw: string): string {
  let s = raw;
  // 剔除位于 JSON 起始花括号前的思考链块（含未闭合思考链）
  while (true) {
    const trimmedStart = s.trimStart();
    const openMatch = /^<(?:think|thought)>/i.exec(trimmedStart);
    if (!openMatch) {
      s = trimmedStart;
      break;
    }
    const closeMatch = /<\/(?:think|thought)>/i.exec(trimmedStart);
    if (!closeMatch) {
      return '';
    }
    s = trimmedStart.slice(closeMatch.index + closeMatch[0].length);
  }
  s = s.replace(/^```(?:json)?\s*/i, '');
  return s;
}

function readCompleteJsonString(
  src: string,
  quoteIdx: number,
): { value: string; endIdx: number } | null {
  const len = src.length;
  let out = '';
  let i = quoteIdx + 1;

  while (i < len) {
    const ch = src[i];
    if (ch === '"') {
      return { value: out, endIdx: i };
    }
    if (ch === '\\') {
      if (i + 1 >= len) return null;
      const esc = src[i + 1];
      switch (esc) {
        case '"':
          out += '"';
          i += 2;
          break;
        case '\\':
          out += '\\';
          i += 2;
          break;
        case '/':
          out += '/';
          i += 2;
          break;
        case 'b':
          out += '\b';
          i += 2;
          break;
        case 'f':
          out += '\f';
          i += 2;
          break;
        case 'n':
          out += '\n';
          i += 2;
          break;
        case 'r':
          out += '\r';
          i += 2;
          break;
        case 't':
          out += '\t';
          i += 2;
          break;
        case 'u': {
          if (i + 5 >= len) return null;
          const hex = src.slice(i + 2, i + 6);
          if (/^[0-9a-fA-F]{4}$/.test(hex)) {
            out += String.fromCharCode(parseInt(hex, 16));
            i += 6;
          } else {
            out += esc;
            i += 2;
          }
          break;
        }
        default:
          out += esc;
          i += 2;
          break;
      }
      continue;
    }
    out += ch;
    i += 1;
  }

  return null;
}

/**
 * 从仍在流式传输中的局部 JSON 文本中提取已经完整闭合的字符串槽位。
 * 兼容顶层 `{"1": "...", "2": "..."}` 与嵌套 `{"translations": {"1": "..."}}`。
 */
export function extractCompletedJsonSlots(rawPartialText: string): Record<string, string> {
  if (!rawPartialText) return {};
  const cleaned = skipLeadingReasoningAndFences(rawPartialText);
  if (!cleaned) return {};

  const startBrace = cleaned.indexOf('{');
  if (startBrace < 0) return {};

  const slots: Record<string, string> = {};
  const stack: ScannerFrame[] = [
    { kind: 'obj', isSlotMap: true, expecting: 'key_or_end', currentKey: null },
  ];

  const len = cleaned.length;
  let i = startBrace + 1;

  while (i < len && stack.length > 0) {
    const ch = cleaned[i];
    if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n') {
      i += 1;
      continue;
    }

    const top = stack[stack.length - 1];

    if (top.kind === 'arr') {
      if (ch === '"') {
        const str = readCompleteJsonString(cleaned, i);
        if (!str) break;
        i = str.endIdx + 1;
      } else if (ch === '{') {
        stack.push({ kind: 'obj', isSlotMap: false, expecting: 'key_or_end', currentKey: null });
        i += 1;
      } else if (ch === '[') {
        stack.push({ kind: 'arr', isSlotMap: false, expecting: 'value', currentKey: null });
        i += 1;
      } else if (ch === ']') {
        stack.pop();
        i += 1;
      } else {
        i += 1;
      }
      continue;
    }

    if (top.expecting === 'key_or_end') {
      if (ch === '}') {
        stack.pop();
        i += 1;
      } else if (ch === ',') {
        i += 1;
      } else if (ch === '"') {
        const str = readCompleteJsonString(cleaned, i);
        if (!str) break;
        top.currentKey = str.value;
        top.expecting = 'colon';
        i = str.endIdx + 1;
      } else {
        break;
      }
    } else if (top.expecting === 'colon') {
      if (ch === ':') {
        top.expecting = 'value';
        i += 1;
      } else {
        break;
      }
    } else if (top.expecting === 'value') {
      if (ch === '"') {
        const str = readCompleteJsonString(cleaned, i);
        if (!str) break;
        if (top.isSlotMap && top.currentKey !== null) {
          const val = str.value.trim();
          if (val.length > 0) {
            slots[top.currentKey] = val;
          }
        }
        top.currentKey = null;
        top.expecting = 'comma_or_end';
        i = str.endIdx + 1;
      } else if (ch === '{') {
        const childIsSlotMap =
          top.isSlotMap && stack.length === 1 && top.currentKey === 'translations';
        top.currentKey = null;
        top.expecting = 'comma_or_end';
        stack.push({
          kind: 'obj',
          isSlotMap: childIsSlotMap,
          expecting: 'key_or_end',
          currentKey: null,
        });
        i += 1;
      } else if (ch === '[') {
        top.currentKey = null;
        top.expecting = 'comma_or_end';
        stack.push({ kind: 'arr', isSlotMap: false, expecting: 'value', currentKey: null });
        i += 1;
      } else {
        let j = i;
        while (
          j < len &&
          cleaned[j] !== ',' &&
          cleaned[j] !== '}' &&
          cleaned[j] !== ']' &&
          cleaned[j] !== ' ' &&
          cleaned[j] !== '\t' &&
          cleaned[j] !== '\r' &&
          cleaned[j] !== '\n'
        ) {
          j += 1;
        }
        if (j === len) break;
        top.currentKey = null;
        top.expecting = 'comma_or_end';
        i = j;
      }
    } else {
      if (ch === ',') {
        top.expecting = 'key_or_end';
        i += 1;
      } else if (ch === '}') {
        stack.pop();
        i += 1;
      } else {
        break;
      }
    }
  }

  return slots;
}
