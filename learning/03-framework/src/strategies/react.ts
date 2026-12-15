import type { ChatCompletionMessageParam } from 'openai/resources/chat/completions';
import type { AgentContext, AgentStrategy, FrameworkEvent, StrategyRuntime } from '../types.js';
import { abortMessage, emitUsage, getMessage, resolveRole, runToolRound, toToolCallInputs } from './shared.js';

export interface ReActStrategyOptions {
  /** 停止条件二：最大轮数（默认 6），最后一道防跑飞保险 */
  maxRounds?: number;
  /**
   * 停止条件三：连续多少轮「工具调用指纹完全相同」判定为原地打转（默认 2）。
   * 置 0 关闭该检测——只保留轮数上限时，模型会在上限内把预算烧光。
   */
  maxStagnantRounds?: number;
}

const DEFAULT_MAX_ROUNDS = 6;
const DEFAULT_MAX_STAGNANT_ROUNDS = 2;

/**
 * ReAct 策略（原生 Function Calling 版）。
 *
 * 与原版 ReAct.py 的差异：
 * - 不用正则抠 Thought/Action，也不自造 Finish[答案]：
 *   模型用 tool_calls 表达动作，「没有 tool_calls」就是最终答案；
 * - 三道停止条件：无 tool_calls / maxRounds / 连续无进展；每次模型调用前都检查 AbortSignal；
 * - 与第二章的区别：模型调用与工具执行全部经由 runtime，自动获得插件钩子、超时与计量。
 */
export function createReactStrategy(options: ReActStrategyOptions = {}): AgentStrategy {
  const maxRounds = Math.max(1, Math.floor(options.maxRounds ?? DEFAULT_MAX_ROUNDS));
  const maxStagnant = Math.max(0, Math.floor(options.maxStagnantRounds ?? DEFAULT_MAX_STAGNANT_ROUNDS));

  return {
    name: 'react',
    async *execute(ctx: AgentContext, runtime: StrategyRuntime): AsyncGenerator<FrameworkEvent> {
      const model = resolveRole(ctx.modelRole, 'fast');
      const history = await ctx.memory.getMessages();
      // 本轮用户消息已由内核写入记忆，这里拼上 system 即可得到完整上下文
      const messages: ChatCompletionMessageParam[] = [{ role: 'system', content: ctx.systemPrompt }, ...history];
      const tools = ctx.tools.list().length > 0 ? ctx.tools.toOpenAITools() : undefined;

      let lastFingerprint = '';
      let stagnantRounds = 0;

      for (let round = 1; round <= maxRounds; round++) {
        if (ctx.signal?.aborted) {
          yield { type: 'error', message: abortMessage('客户端断开或超时'), round };
          return;
        }
        yield { type: 'round_start', round };

        const res = await runtime.complete({ model, messages, tools, signal: ctx.signal });
        yield* emitUsage(ctx, res, round);

        const message = getMessage(res);
        if (!message) {
          yield { type: 'error', message: '大模型返回了空消息。', round };
          return;
        }

        const reasoning = message.reasoning_content ?? message.reasoning;
        if (typeof reasoning === 'string' && reasoning.trim()) {
          yield { type: 'reasoning', content: reasoning.trim(), round };
        }
        // 模型决定直接调工具时 content 常为 null，所以 thought 允许缺省
        if (typeof message.content === 'string' && message.content.trim()) {
          yield { type: 'thought', content: message.content.trim(), round };
        }

        const calls = message.tool_calls ?? [];

        // 停止条件一：没有 tool_calls，即模型认为信息已足够
        if (calls.length === 0) {
          yield { type: 'final_answer', content: message.content?.trim() || '任务完成，但模型没有返回文字内容。', round };
          return;
        }

        const outcome = yield* runToolRound(runtime, message, toToolCallInputs(message), round);
        messages.push(...outcome.messages);

        // 停止条件三：本轮与上一轮的工具调用+观察完全相同，说明模型卡住了。
        // 轮数上限只能限制最坏情况，这项检测能在第 2 轮就止损。
        if (outcome.fingerprint === lastFingerprint) {
          stagnantRounds += 1;
        } else {
          stagnantRounds = 0;
          lastFingerprint = outcome.fingerprint;
        }
        if (maxStagnant > 0 && stagnantRounds >= maxStagnant) {
          yield {
            type: 'error',
            message: `无进展检测：连续 ${stagnantRounds + 1} 轮工具调用与结果完全相同，模型可能已卡住。提前终止，避免继续消耗 token。`,
            round,
          };
          return;
        }
      }

      // 停止条件二：轮数用尽仍未收敛
      yield {
        type: 'error',
        message: `已达到最大轮数（${maxRounds} 轮）仍未收敛，已终止。可尝试简化问题、提供更直接的工具，或调大 maxRounds。`,
      };
    },
  };
}

/** 默认 ReAct 实例：createAgent 未指定 strategy 时使用 */
export const reactStrategy: AgentStrategy = createReactStrategy();
