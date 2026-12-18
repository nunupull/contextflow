// ============================================================
// ContextFlow AI 网页精翻 — 纯 JS 高速哈希（FNV-1a 64-bit + SHA-256）
// 零 Node crypto 依赖，用于段落级译文缓存键与网页骨架指纹
// ============================================================

const SHARED_ENCODER = new TextEncoder();

/** 同步 FNV-1a 64-bit 十六进制哈希（16 位 hex，零额外堆分配快速路径） */
export function hashFnv1aSync(input: string): string {
  let hi = 0xcbf29ce4;
  let lo = 0x84222325;
  const len = input.length;

  let asciiOnly = true;
  for (let i = 0; i < len; i++) {
    if (input.charCodeAt(i) >= 0x80) {
      asciiOnly = false;
      break;
    }
  }

  if (asciiOnly) {
    for (let i = 0; i < len; i++) {
      lo = (lo ^ input.charCodeAt(i)) >>> 0;
      const prodLo = lo * 0x1b3;
      const carry = Math.floor(prodLo / 0x100000000);
      hi = (Math.imul(hi, 0x1b3) + (lo << 8) + carry) >>> 0;
      lo = prodLo >>> 0;
    }
  } else {
    const bytes = SHARED_ENCODER.encode(input);
    for (let i = 0; i < bytes.length; i++) {
      lo = (lo ^ bytes[i]) >>> 0;
      const prodLo = lo * 0x1b3;
      const carry = Math.floor(prodLo / 0x100000000);
      hi = (Math.imul(hi, 0x1b3) + (lo << 8) + carry) >>> 0;
      lo = prodLo >>> 0;
    }
  }

  return hi.toString(16).padStart(8, '0') + lo.toString(16).padStart(8, '0');
}

/** 异步 SHA-256 十六进制哈希（缺失 crypto.subtle 时平滑回退双段 FNV-1a） */
export async function sha256Hex(input: string): Promise<string> {
  const subtle = typeof globalThis !== 'undefined' ? globalThis.crypto?.subtle : undefined;
  if (subtle) {
    const data = SHARED_ENCODER.encode(input);
    const digest = await subtle.digest('SHA-256', data);
    const view = new Uint8Array(digest);
    let hex = '';
    for (let i = 0; i < view.length; i++) {
      hex += view[i].toString(16).padStart(2, '0');
    }
    return hex;
  }
  return `${hashFnv1aSync(input)}${hashFnv1aSync(`contextflow:${input}`)}`;
}

export function shortHashSync(input: string, length = 12): string {
  return hashFnv1aSync(input).slice(0, Math.max(4, Math.min(16, length)));
}
