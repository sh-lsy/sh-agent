import type { ChatCompletionMessageParam } from 'openai/resources/chat/completions';
import type {
  ContextBuildResult,
  ContextCandidate,
  TokenCounter,
} from '../types.js';

export interface ContextBuildParams {
  systemPrompt: string;
  userInput: string;
  candidates: ContextCandidate[];
  maxTokens: number;
  reserveForOutput?: number;
}

export interface ContextBuilder {
  build(params: ContextBuildParams): ContextBuildResult;
}

const SOURCE_LABELS: Record<ContextCandidate['source'], string> = {
  system: '系统约束',
  memory: '长期记忆',
  rag: '知识库检索',
  note: '笔记',
  history: '历史对话',
};

function normalizeContent(content: string): string {
  // Compress：折叠多余空行与首尾空白，去掉对模型无信息量的格式噪声
  return content.replace(/\r\n?/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

function candidateToMessage(candidate: ContextCandidate): ChatCompletionMessageParam {
  const label = SOURCE_LABELS[candidate.source];
  const title = candidate.title?.trim();
  const header = title ? `【${label}｜${title}】` : `【${label}】`;
  return { role: 'system', content: `${header}\n${normalizeContent(candidate.content)}` };
}

/**
 * GSSC 上下文装配器：
 * - Gather：调用方已收集候选（记忆、RAG、笔记、历史）；
 * - Select：按 priority 降序贪心装填预算，装不下的进入 dropped；
 * - Structure：system + 选中的上下文消息 + 当前用户输入；
 * - Compress：规范化空白内容，并剔除重复内容（同文本只保留优先级最高的一条）。
 */
export function createContextBuilder(counter: TokenCounter): ContextBuilder {
  return {
    build(params: ContextBuildParams): ContextBuildResult {
      const reserveForOutput = Math.max(0, params.reserveForOutput ?? 0);
      const budgetTokens = Math.max(
        0,
        Math.floor((Number.isFinite(params.maxTokens) ? params.maxTokens : 0) - reserveForOutput)
      );

      const systemMessage: ChatCompletionMessageParam = {
        role: 'system',
        content: params.systemPrompt,
      };
      const userMessage: ChatCompletionMessageParam = {
        role: 'user',
        content: params.userInput,
      };
      const baseTokens = counter.countMessage(systemMessage) + counter.countMessage(userMessage);

      // 稳定排序：priority 越高越靠前；同优先级保持调用方传入顺序
      const ranked = params.candidates
        .map((candidate, order) => ({ candidate, order }))
        .sort((a, b) => b.candidate.priority - a.candidate.priority || a.order - b.order);

      const selected: ContextCandidate[] = [];
      const dropped: ContextCandidate[] = [];
      const seenContent = new Set<string>();
      let usedTokens = baseTokens;

      for (const { candidate } of ranked) {
        const normalizedContent = normalizeContent(candidate.content);
        if (normalizedContent.length === 0) {
          dropped.push(candidate);
          continue;
        }
        // Compress：完全重复的内容不再重复占用预算
        const dedupeKey = `${candidate.source}:${normalizedContent}`;
        if (seenContent.has(dedupeKey)) {
          dropped.push(candidate);
          continue;
        }

        const message = candidateToMessage({ ...candidate, content: normalizedContent });
        const declaredTokens =
          candidate.tokens !== undefined && Number.isFinite(candidate.tokens) && candidate.tokens >= 0
            ? Math.ceil(candidate.tokens)
            : undefined;
        const messageTokens = counter.countMessage(message);
        const cost = declaredTokens !== undefined ? Math.max(declaredTokens, messageTokens) : messageTokens;

        if (usedTokens + cost <= budgetTokens) {
          selected.push({ ...candidate, content: normalizedContent });
          seenContent.add(dedupeKey);
          usedTokens += cost;
        } else {
          dropped.push(candidate);
        }
      }

      const selectedMessages = selected.map(candidateToMessage);
      const messages: ChatCompletionMessageParam[] = [
        systemMessage,
        ...selectedMessages,
        userMessage,
      ];

      return {
        messages,
        // totalTokens 始终以真实消息计数口径报告，便于调用方与供应商账单对齐
        totalTokens: counter.countMessages(messages),
        budgetTokens,
        selected,
        dropped,
      };
    },
  };
}
