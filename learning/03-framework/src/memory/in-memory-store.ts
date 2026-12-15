import type { ChatCompletionMessageParam } from 'openai/resources/chat/completions';
import type { MemoryStore } from '../types.js';

export interface InMemoryStoreOptions {
  /**
   * 保留的最大消息条数（滑窗）。
   * 上下文是付费资源：只增不减的记忆最终会被网关的上下文上限硬性截断，
   * 裁在哪里由我们自己决定，至少能保证「切掉的是最旧、最不相关的那部分」。
   */
  maxMessages?: number;
}

/**
 * 内存滑窗记忆实现（第三章默认 MemoryStore）。
 *
 * 刻意保持极简：只做「存 + 取 + 裁剪」，不做摘要或向量化。
 * 那些是第四章（持久化 / RAG / Token 预算裁剪器）的职责，
 * 本章先固定接口，保证上层策略无需感知存储实现。
 */
export function createInMemoryStore(options: InMemoryStoreOptions = {}): MemoryStore {
  const { maxMessages } = options;
  // 非正数上限会让滑窗退化成「永远为空」，直接视为未配置
  const limit = maxMessages !== undefined && maxMessages > 0 ? Math.floor(maxMessages) : Infinity;

  const messages: ChatCompletionMessageParam[] = [];

  /**
   * 滑窗裁剪。
   * 首条 system 消息承载人格与全局约束，一旦被淘汰，后续多轮都会「失忆」，
   * 因此优先保留它，只裁掉它之后最旧的对话轮次。
   */
  const trim = () => {
    if (messages.length <= limit) return;

    const first = messages[0];
    if (first?.role === 'system') {
      // 保留 1 条 system + 最新 (limit - 1) 条；limit 为 1 时只留 system
      messages.splice(1, messages.length - limit);
    } else {
      messages.splice(0, messages.length - limit);
    }
  };

  return {
    // 浅拷贝：调用方拿到的数组不能成为绕过 addMessage 直接篡改历史的后门
    getMessages: () => messages.slice(),
    addMessage: (message) => {
      messages.push(message);
      trim();
    },
    addMessages: (batch) => {
      messages.push(...batch);
      trim();
    },
    clear: () => {
      messages.length = 0;
    },
    size: () => messages.length,
  };
}
