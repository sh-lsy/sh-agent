import type { ChatCompletion } from 'openai/resources/chat/completions';
import { z } from 'zod';
import { defineTool } from '@paradigms/tools.js';
import type { CompleteFn, ExecutableTool, FrameworkEvent, LLMRequest } from '../types.js';

/**
 * 离线测试夹具：脚本化假模型 + 可控工具。
 *
 * 全部单测都通过注入 CompleteFn 运行，不读取 OPENAI_API_KEY、不发任何网络请求——
 * 这样测试验证的是循环与钩子逻辑本身，而不是模型的不确定性。
 */

export interface FakeToolCall {
  id: string;
  name: string;
  args: string;
}

export interface FakeReply {
  content?: string | null;
  toolCalls?: FakeToolCall[];
  totalTokens?: number;
}

/** 构造最小合法 ChatCompletion */
export function fakeCompletion(reply: FakeReply): ChatCompletion {
  return {
    id: 'chatcmpl-fake',
    object: 'chat.completion',
    created: 0,
    model: 'fake-model',
    choices: [
      {
        index: 0,
        message: {
          role: 'assistant',
          content: reply.content ?? null,
          ...(reply.toolCalls
            ? {
                tool_calls: reply.toolCalls.map((call) => ({
                  id: call.id,
                  type: 'function' as const,
                  function: { name: call.name, arguments: call.args },
                })),
              }
            : {}),
        },
        finish_reason: reply.toolCalls?.length ? 'tool_calls' : 'stop',
        logprobs: null,
      },
    ],
    usage: { prompt_tokens: 8, completion_tokens: 4, total_tokens: reply.totalTokens ?? 12 },
  } as ChatCompletion;
}

export interface ScriptedComplete {
  complete: CompleteFn;
  requests: LLMRequest[];
}

/** 按顺序返回响应；脚本用尽后重复最后一条，避免测试因越界报错而掩盖真正的断言失败 */
export function scriptedComplete(replies: FakeReply[]): ScriptedComplete {
  const requests: LLMRequest[] = [];
  let index = 0;
  const complete: CompleteFn = async (req) => {
    requests.push(req);
    const reply = replies[Math.min(index, replies.length - 1)];
    index += 1;
    return fakeCompletion(reply);
  };
  return { complete, requests };
}

/** 按请求内容动态决定回答（用于多轮/多角色场景） */
export function dynamicComplete(pick: (req: LLMRequest, callIndex: number) => FakeReply): ScriptedComplete {
  const requests: LLMRequest[] = [];
  const complete: CompleteFn = async (req) => {
    requests.push(req);
    return fakeCompletion(pick(req, requests.length - 1));
  };
  return { complete, requests };
}

/** 取最后一次用户消息文本 */
export function lastUserText(req: LLMRequest): string {
  for (let i = req.messages.length - 1; i >= 0; i--) {
    const message = req.messages[i];
    if (message.role === 'user' && typeof message.content === 'string') return message.content;
  }
  return '';
}

/** 收集整个事件流 */
export async function collectEvents(generator: AsyncGenerator<FrameworkEvent>): Promise<FrameworkEvent[]> {
  const events: FrameworkEvent[] = [];
  for await (const event of generator) events.push(event);
  return events;
}

type EventOf<T extends FrameworkEvent['type']> = Extract<FrameworkEvent, { type: T }>;

export function findEvent<T extends FrameworkEvent['type']>(
  events: FrameworkEvent[],
  type: T
): EventOf<T> | undefined {
  return events.find((event): event is EventOf<T> => event.type === type);
}

export function filterEvents<T extends FrameworkEvent['type']>(events: FrameworkEvent[], type: T): EventOf<T>[] {
  return events.filter((event): event is EventOf<T> => event.type === type);
}

/** 追踪型工具：记录入参并返回可控文本 */
export interface TraceTool extends ExecutableTool {
  calls: { value: number; delayMs?: number }[];
}

export function createTraceTool(name = 'double', result?: (value: number) => string): TraceTool {
  const calls: { value: number; delayMs?: number }[] = [];
  const tool = defineTool({
    name,
    description: '把输入数字翻倍，可选择人为延迟（毫秒）以模拟慢工具',
    schema: z.object({
      value: z.number(),
      delayMs: z.number().int().nonnegative().optional(),
    }),
    execute: async ({ value, delayMs }) => {
      calls.push({ value, delayMs });
      if (delayMs) await new Promise((resolve) => setTimeout(resolve, delayMs));
      return result ? result(value) : String(value * 2);
    },
  }) as unknown as TraceTool;
  tool.calls = calls;
  return tool;
}

/** 记录工具调用时序的辅助 */
export function toolCall(name: string, id = `call-${name}`, args: Record<string, unknown> = {}): FakeToolCall {
  return { id, name, args: JSON.stringify(args) };
}

export const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
