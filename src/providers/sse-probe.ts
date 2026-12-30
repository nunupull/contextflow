// ============================================================
// ContextFlow AI 网页精翻 — 流式首包（TTFT）连接探测解析器
// 收到首个合法 SSE 事件即校验错误并立即 reader.cancel()，避免连接测试干等尾包与收尾统计；
// 若兼容网关忽略 stream 参数直接返回 JSON，则无缝回退至标准 JSON 校验。
// ============================================================

import { ProviderError } from './errors';

export type HealthProbeKind = 'openai' | 'gemini' | 'anthropic';

export function extractPayloadErrorDetail(errVal: unknown): string {
  if (typeof errVal === 'string') return errVal;
  if (errVal && typeof errVal === 'object') {
    const rec = errVal as Record<string, unknown>;
    if (typeof rec.message === 'string' && rec.message.trim()) {
      return rec.message.trim();
    }
    try {
      return JSON.stringify(errVal);
    } catch {
      return String(errVal);
    }
  }
  return String(errVal);
}

function isValidFirstProbeFrame(parsed: Record<string, unknown>, kind: HealthProbeKind): boolean {
  switch (kind) {
    case 'gemini':
      return Array.isArray(parsed.candidates);
    case 'anthropic':
      return (
        parsed.type === 'message_start' ||
        parsed.type === 'content_block_start' ||
        parsed.type === 'content_block_delta' ||
        Array.isArray(parsed.content)
      );
    case 'openai':
    default:
      return Array.isArray(parsed.choices) || typeof parsed.id === 'string';
  }
}

function inspectDataLine(
  rawLine: string,
  providerName: string,
  kind: HealthProbeKind,
): 'matched' | 'done' | 'ignore' {
  const trimmed = rawLine.trim();
  if (!trimmed || trimmed.startsWith(':')) return 'ignore';
  if (!trimmed.startsWith('data:')) return 'ignore';

  const payload = trimmed.slice(5).trim();
  if (!payload) return 'ignore';
  if (payload === '[DONE]') return 'done';

  let parsed: unknown;
  try {
    parsed = JSON.parse(payload);
  } catch {
    return 'ignore';
  }

  if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
    const rec = parsed as Record<string, unknown>;
    if ('error' in rec && rec.error) {
      throw new ProviderError({
        code: 'LLM_BAD_RESPONSE',
        message: `${providerName} 流式响应返回错误。`,
        detail: extractPayloadErrorDetail(rec.error),
        retryable: true,
      });
    }
    if (isValidFirstProbeFrame(rec, kind)) {
      return 'matched';
    }
  }
  return 'ignore';
}

export async function consumeFirstValidSseOrJsonHealthResponse(
  response: Response,
  providerName: string,
  kind: HealthProbeKind,
): Promise<void> {
  const contentType = (response.headers?.get('content-type') || '').toLowerCase();
  const isEventStream = contentType.includes('text/event-stream');

  if (isEventStream && response.body && typeof response.body.getReader === 'function') {
    const reader = response.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buffer = '';
    let receivedValidFrame = false;

    try {
      while (true) {
        const { value, done } = await reader.read();
        if (value) {
          buffer += decoder.decode(value, { stream: !done });
        } else if (done) {
          buffer += decoder.decode();
        }

        const lines = buffer.split(/\r?\n/);
        buffer = done ? '' : (lines.pop() ?? '');

        for (const line of lines) {
          const outcome = inspectDataLine(line, providerName, kind);
          if (outcome === 'matched' || outcome === 'done') {
            receivedValidFrame = true;
            await reader.cancel().catch(() => {});
            return;
          }
        }

        if (done) {
          if (buffer.trim()) {
            const outcome = inspectDataLine(buffer, providerName, kind);
            if (outcome === 'matched' || outcome === 'done') {
              receivedValidFrame = true;
              return;
            }
          }
          break;
        }
      }
    } catch (err) {
      await reader.cancel().catch(() => {});
      throw err;
    }

    if (!receivedValidFrame) {
      throw new ProviderError({
        code: 'LLM_BAD_RESPONSE',
        message: `${providerName} 返回了空的流式响应。`,
        retryable: true,
      });
    }
    return;
  }

  // 非流式 JSON 回退路径（兼容自定义静态代理与 E2E Mock Server）
  let data: unknown;
  try {
    data = await response.json();
  } catch (err) {
    throw new ProviderError({
      code: 'LLM_BAD_RESPONSE',
      message: `${providerName} 返回了非法的 JSON 响应。`,
      retryable: true,
      detail: err instanceof Error ? err.message : String(err),
    });
  }

  if (data && typeof data === 'object' && !Array.isArray(data)) {
    const rec = data as Record<string, unknown>;
    if ('error' in rec && rec.error) {
      throw new ProviderError({
        code: 'LLM_BAD_RESPONSE',
        message: `${providerName} 返回了业务错误响应。`,
        detail: extractPayloadErrorDetail(rec.error),
        retryable: true,
      });
    }
  }
}

/**
 * 通用 UTF-8 分块安全 SSE `data:` 行流式消费器，兼容跨 TCP 包拆分的字符与换行边界。
 */
export async function readSseDataEvents(
  response: Response,
  onData: (payload: string) => void,
): Promise<void> {
  if (!response.body || typeof response.body.getReader !== 'function') {
    return;
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';

  const dispatchLine = (rawLine: string): boolean => {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith(':') || !trimmed.startsWith('data:')) {
      return false;
    }
    const payload = trimmed.slice(5).trim();
    if (!payload) return false;
    if (payload === '[DONE]') return true;
    onData(payload);
    return false;
  };

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (value) {
        buffer += decoder.decode(value, { stream: !done });
      } else if (done) {
        buffer += decoder.decode();
      }

      const lines = buffer.split(/\r?\n/);
      buffer = done ? '' : (lines.pop() ?? '');

      for (const line of lines) {
        if (dispatchLine(line)) {
          await reader.cancel().catch(() => {});
          return;
        }
      }

      if (done) {
        if (buffer.trim()) {
          dispatchLine(buffer);
        }
        break;
      }
    }
  } catch (err) {
    await reader.cancel().catch(() => {});
    throw err;
  }
}
