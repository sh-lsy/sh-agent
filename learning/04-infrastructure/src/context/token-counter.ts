import type { ChatCompletionMessageParam } from 'openai/resources/chat/completions';
import { getEncoding } from 'js-tiktoken';
import type { TokenCounter } from '../types.js';

export type SupportedEncoding = 'cl100k_base' | 'o200k_base';

const MESSAGE_FRAMING_TOKENS = 4;

/**
 * 基于 js-tiktoken 的本地 Token 计数器。
 *
 * 消息计费口径（与主流 OpenAI 兼容网关的粗略估算一致）：
 * 每条消息固定 4 Token 框架开销 + role + content + tool_calls/tool_call_id/name 的序列化开销。
 * 它是本地离线预算工具，用于相对裁剪与成本预估，不替代供应商账单。
 */
export function createTokenCounter(encodingName: SupportedEncoding = 'cl100k_base'): TokenCounter {
  const encoder = getEncoding(encodingName);

  const countText = (text: string): number => {
    if (!text) return 0;
    return encoder.encode(text).length;
  };

  const countContent = (content: unknown): number => {
    if (content === null || content === undefined) return 0;
    if (typeof content === 'string') return countText(content);
    // 多模态 content 是结构化数组，序列化后统一计数，避免漏掉 text/image 部分
    try {
      return countText(JSON.stringify(content));
    } catch {
      return 0;
    }
  };

  const countMessage = (message: ChatCompletionMessageParam): number => {
    let tokens = MESSAGE_FRAMING_TOKENS + countText(message.role);
    const record = message as unknown as Record<string, unknown>;

    tokens += countContent(record.content);

    const toolCalls = record.tool_calls;
    if (Array.isArray(toolCalls) && toolCalls.length > 0) {
      try {
        tokens += countText(JSON.stringify(toolCalls));
      } catch {
        // 忽略不可序列化的异常值，计数失败不应打断裁剪流程
      }
    }

    if (typeof record.tool_call_id === 'string') tokens += countText(record.tool_call_id);
    if (typeof record.name === 'string') tokens += countText(record.name);
    return tokens;
  };

  return {
    encoding: encodingName,
    countText,
    countMessage,
    countMessages(messages: ChatCompletionMessageParam[]): number {
      let total = 0;
      for (const message of messages) total += countMessage(message);
      return total;
    },
  };
}
