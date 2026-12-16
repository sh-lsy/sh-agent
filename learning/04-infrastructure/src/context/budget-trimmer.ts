import type { ChatCompletionMessageParam } from 'openai/resources/chat/completions';
import type {
  ContextBudgetConfig,
  TokenCounter,
  TrimMessagesResult,
  TrimReport,
} from '../types.js';

const DEFAULT_RESERVE_FOR_OUTPUT = 512;
const DEFAULT_KEEP_RECENT_TURNS = 1;
const MIN_BUDGET_TOKENS = 64;

interface MessageGroup {
  messages: ChatCompletionMessageParam[];
  isToolGroup: boolean;
  tokens: number;
}

export interface TrimMessagesOptions {
  summarizeDropped?: (dropped: ChatCompletionMessageParam[]) => string;
}

function hasToolCalls(message: ChatCompletionMessageParam): boolean {
  if (message.role !== 'assistant') return false;
  const calls = (message as unknown as { tool_calls?: unknown }).tool_calls;
  return Array.isArray(calls) && calls.length > 0;
}

/**
 * 把消息序列切分为原子组：
 * assistant(tool_calls) 与其后紧随的所有 tool 消息必须同生共死，
 * 否则会产生孤立 tool（协议拒绝）或缺失结果的 tool_calls（模型无法继续）。
 */
function groupMessages(
  messages: ChatCompletionMessageParam[],
  counter: TokenCounter
): MessageGroup[] {
  const groups: MessageGroup[] = [];
  let cursor = 0;

  while (cursor < messages.length) {
    const message = messages[cursor]!;
    if (hasToolCalls(message)) {
      const members: ChatCompletionMessageParam[] = [message];
      cursor += 1;
      while (cursor < messages.length && messages[cursor]!.role === 'tool') {
        members.push(messages[cursor]!);
        cursor += 1;
      }
      groups.push({
        messages: members,
        isToolGroup: true,
        tokens: counter.countMessages(members),
      });
    } else {
      groups.push({
        messages: [message],
        isToolGroup: false,
        tokens: counter.countMessage(message),
      });
      cursor += 1;
    }
  }

  return groups;
}

/**
 * 计算受保护区域的起始组下标：至少保留最近 keepRecentTurns 轮（按 user 消息起算）。
 * 若实际 user 消息不足，则从最早一条 user 消息所在组开始保护；完全没有 user 时不保护任何组。
 */
function findProtectedStart(groups: MessageGroup[], keepRecentTurns: number): number {
  if (keepRecentTurns <= 0) return groups.length;

  let userTurns = 0;
  let earliestUserGroup = -1;
  for (let i = groups.length - 1; i >= 0; i--) {
    const userMessages = groups[i]!.messages.filter((message) => message.role === 'user').length;
    if (userMessages === 0) continue;
    earliestUserGroup = i;
    userTurns += userMessages;
    if (userTurns >= keepRecentTurns) return i;
  }
  return earliestUserGroup >= 0 ? earliestUserGroup : groups.length;
}

function buildSummaryMessage(summaryText: string): ChatCompletionMessageParam {
  return { role: 'system', content: `【历史上下文摘要】${summaryText}` };
}

/**
 * 按 Token 预算裁剪消息列表。
 *
 * 三条铁律：
 * 1. 始终保留首条 system 消息（角色与系统约束不可丢）；
 * 2. assistant(tool_calls) + 紧随 tool 消息是原子组，整组保留或整组淘汰；
 * 3. 按 budgetTokens = max(64, maxTokens - reserveForOutput) 从最旧的非 system 组淘汰；
 *    若提供 summarizeDropped 且有淘汰内容，在 system 之后插入一条摘要消息。
 */
export function trimMessagesByBudget(
  messages: ChatCompletionMessageParam[],
  config: ContextBudgetConfig,
  counter: TokenCounter,
  options: TrimMessagesOptions = {}
): TrimMessagesResult {
  const reserveForOutput = config.reserveForOutput ?? DEFAULT_RESERVE_FOR_OUTPUT;
  const keepRecentTurns = Math.max(
    0,
    Math.floor(config.keepRecentTurns ?? DEFAULT_KEEP_RECENT_TURNS)
  );
  const rawBudget = (Number.isFinite(config.maxTokens) ? config.maxTokens : 0) - reserveForOutput;
  const budgetTokens = Math.max(MIN_BUDGET_TOKENS, Math.floor(rawBudget));
  const beforeTokens = counter.countMessages(messages);

  if (messages.length === 0) {
    const report: TrimReport = {
      beforeTokens,
      afterTokens: 0,
      budgetTokens,
      droppedCount: 0,
      summarizedCount: 0,
      preservedToolPairs: 0,
    };
    return { messages: [], report };
  }

  // 找出首条 system 消息作为钉住项，其余消息按原相对顺序参与分组
  const systemIndex = messages.findIndex((message) => message.role === 'system');
  const pinnedSystem = systemIndex >= 0 ? messages[systemIndex] : undefined;
  const remaining = messages.filter((_message, index) => index !== systemIndex);

  const groups = groupMessages(remaining, counter);
  const protectedStart = findProtectedStart(groups, keepRecentTurns);

  let currentTokens = counter.countMessages(pinnedSystem ? [pinnedSystem] : []);
  for (const group of groups) currentTokens += group.tokens;

  let dropCursor = 0;
  const droppedMessages: ChatCompletionMessageParam[] = [];

  // 从最旧的非受保护组开始淘汰，直到回到预算内
  while (currentTokens > budgetTokens && dropCursor < protectedStart) {
    const group = groups[dropCursor]!;
    droppedMessages.push(...group.messages);
    currentTokens -= group.tokens;
    dropCursor += 1;
  }

  let summaryText: string | undefined;
  let summaryMessage: ChatCompletionMessageParam | undefined;

  if (options.summarizeDropped && droppedMessages.length > 0) {
    // 摘要本身也占 Token：若插入后超预算，继续淘汰下一组最旧消息再重算摘要
    while (true) {
      let summary = '';
      try {
        summary = options.summarizeDropped([...droppedMessages]).trim();
      } catch {
        summary = '';
      }
      if (!summary) break;

      const candidateSummaryMessage = buildSummaryMessage(summary);
      const summaryTokens = counter.countMessage(candidateSummaryMessage);
      if (currentTokens + summaryTokens <= budgetTokens || dropCursor >= protectedStart) {
        summaryText = summary;
        summaryMessage = candidateSummaryMessage;
        currentTokens += summaryTokens;
        break;
      }

      const nextGroup = groups[dropCursor]!;
      droppedMessages.push(...nextGroup.messages);
      currentTokens -= nextGroup.tokens;
      dropCursor += 1;
    }
  }

  const keptGroups = groups.slice(dropCursor);
  const keptMessages = keptGroups.flatMap((group) => group.messages);
  const finalMessages: ChatCompletionMessageParam[] = [
    ...(pinnedSystem ? [pinnedSystem] : []),
    ...(summaryMessage ? [summaryMessage] : []),
    ...keptMessages,
  ];

  const afterTokens = counter.countMessages(finalMessages);
  const report: TrimReport = {
    beforeTokens,
    afterTokens,
    budgetTokens,
    droppedCount: droppedMessages.length,
    summarizedCount: summaryMessage ? droppedMessages.length : 0,
    preservedToolPairs: keptGroups.filter((group) => group.isToolGroup).length,
    ...(summaryText === undefined ? {} : { summaryText }),
  };

  return { messages: finalMessages, report };
}
