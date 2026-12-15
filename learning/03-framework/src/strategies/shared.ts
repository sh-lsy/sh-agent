import type { ChatCompletion, ChatCompletionMessage, ChatCompletionMessageParam } from 'openai/resources/chat/completions';
import { resolveModel, type ModelRole } from '@fundamentals/llm-client.js';
import type {
  AgentContext,
  FrameworkEvent,
  StrategyRuntime,
  ToolCallExecutionResult,
  ToolCallInput,
} from '../types.js';

/**
 * 策略共享的少量运行时辅助。
 *
 * 放在这里而不是 types.ts：types.ts 是纯类型模块，
 * 前端引用它不能连带把 resolveModel 及其背后的 openai 客户端拖进浏览器 bundle。
 */

/** 推理供应商附带、但不在标准类型里的思维链字段 */
export type MessageWithReasoning = ChatCompletionMessage & {
  reasoning_content?: string;
  reasoning?: string;
};

/** 策略主动终止（如要求先规划却拿不到合法计划），由调用方转成 error 事件 */
export class StrategyAbortError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'StrategyAbortError';
  }
}

export function now(): number {
  return Date.now();
}

export function getMessage(res: ChatCompletion): MessageWithReasoning | undefined {
  return res.choices[0]?.message as MessageWithReasoning | undefined;
}

export function resolveRole(role: ModelRole | undefined, fallback: ModelRole): string {
  return resolveModel(role ?? fallback);
}

/** 发射单次调用的 usage 事件；累计值直接读 ctx.usage，和内核保持同一口径 */
export function* emitUsage(ctx: AgentContext, res: ChatCompletion, round?: number): Generator<FrameworkEvent> {
  const u = res.usage;
  if (!u) return;
  yield {
    type: 'usage',
    promptTokens: u.prompt_tokens ?? 0,
    completionTokens: u.completion_tokens ?? 0,
    totalTokens: u.total_tokens ?? 0,
    sessionPromptTokens: ctx.usage.promptTokens,
    sessionTotalTokens: ctx.usage.totalTokens,
    ...(round === undefined ? {} : { round }),
  };
}

/**
 * 把模型返回的 tool_calls 转成内核的 ToolCallInput。
 * 参数保持原始 JSON 字符串：非法 JSON 交给 defineTool 的 Zod 校验
 * 变成「参数格式错误」的自愈文本，而不是在这里提前崩掉。
 */
export function toToolCallInputs(message: MessageWithReasoning): ToolCallInput[] {
  return (message.tool_calls ?? []).map((call) => ({
    id: call.id,
    name: call.function.name,
    rawArgs: call.function.arguments,
  }));
}

/** 事件里展示的参数：parse 失败时保留原文，方便前端排查模型幻觉 */
export function parseArgsForDisplay(rawArgs: string | Record<string, unknown>): Record<string, unknown> {
  if (typeof rawArgs !== 'string') return rawArgs;
  try {
    const parsed: unknown = JSON.parse(rawArgs);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : { raw: rawArgs };
  } catch {
    return { raw: rawArgs };
  }
}

export interface ToolRoundOutcome {
  /** assistant(tool_calls) + 若干 tool 观察消息，调用方按顺序追加进会话 */
  messages: ChatCompletionMessageParam[];
  /** 本轮的「工具 + 参数 + 输出」指纹，用于无进展检测 */
  fingerprint: string;
  /** 与本轮 calls 一一对应的执行结果，调用方可直接取观察文本 */
  results: ToolCallExecutionResult[];
}

/**
 * 执行一轮工具调用并派发事件。
 * Simple 与 ReAct 都要「调用工具 → 回灌观察」，走同一条实现才能保证自愈语义一致。
 */
export async function* runToolRound(
  runtime: StrategyRuntime,
  assistantMessage: MessageWithReasoning,
  calls: ToolCallInput[],
  round?: number
): AsyncGenerator<FrameworkEvent, ToolRoundOutcome> {
  const roundOnly = round === undefined ? {} : { round };

  for (const call of calls) {
    yield { type: 'tool_call', tool: call.name, input: parseArgsForDisplay(call.rawArgs), callId: call.id, ...roundOnly };
  }

  // 经由内核批量执行：逐个走插件钩子，并发受 maxConcurrency 约束，顺序与 calls 一致
  const results = await runtime.executeTools(calls);

  const messages: ChatCompletionMessageParam[] = [assistantMessage as ChatCompletionMessageParam];
  const fingerprints: string[] = [];

  for (const [index, result] of results.entries()) {
    const call = calls[index];
    yield {
      type: 'tool_result',
      tool: result.name,
      output: result.output,
      ok: result.ok,
      durationMs: result.durationMs,
      callId: result.id,
      ...roundOnly,
    };
    messages.push({ role: 'tool', tool_call_id: call.id, content: result.output });
    fingerprints.push(`${call.name}(${JSON.stringify(parseArgsForDisplay(call.rawArgs))})=>${result.output}`);
  }

  return { messages, fingerprint: fingerprints.join('|'), results };
}

/** 当前是否应停止计费（外部中止） */
export function abortMessage(where: string): string {
  return `运行已中止（${where}），不再发起新的计费请求。`;
}
