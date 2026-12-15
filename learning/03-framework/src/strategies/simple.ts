import type { ChatCompletionMessageParam } from 'openai/resources/chat/completions';
import type { AgentContext, AgentStrategy, FrameworkEvent, StrategyRuntime } from '../types.js';
import { abortMessage, emitUsage, getMessage, resolveRole, runToolRound, toToolCallInputs } from './shared.js';

export interface SimpleStrategyOptions {
  /** 是否允许执行一轮工具（默认 true；无工具注册时会自动跳过） */
  useTools?: boolean;
}

/**
 * Simple 策略：一次直答，必要时补一轮工具。
 *
 * 适合意图明确、无需多步推理的请求（问答、摘要、单次查询）。
 * 只允许一轮工具：能一次工具调用解决的事，不值得用 ReAct 的循环成本；
 * 一轮之后仍不收敛，说明问题本身就复杂，应当换策略而不是继续硬磨。
 */
export function createSimpleStrategy(options: SimpleStrategyOptions = {}): AgentStrategy {
  const { useTools = true } = options;

  return {
    name: 'simple',
    async *execute(ctx: AgentContext, runtime: StrategyRuntime): AsyncGenerator<FrameworkEvent> {
      if (ctx.signal?.aborted) {
        yield { type: 'error', message: abortMessage('客户端断开或超时'), round: 1 };
        return;
      }

      const model = resolveRole(ctx.modelRole, 'fast');
      const messages: ChatCompletionMessageParam[] = [
        { role: 'system', content: ctx.systemPrompt },
        ...(await ctx.memory.getMessages()),
      ];
      const toolsEnabled = useTools && ctx.tools.list().length > 0;
      const tools = toolsEnabled ? ctx.tools.toOpenAITools() : undefined;

      yield { type: 'round_start', round: 1 };

      const first = await runtime.complete({ model, messages, tools, signal: ctx.signal });
      yield* emitUsage(ctx, first, 1);

      const message = getMessage(first);
      if (!message) {
        yield { type: 'error', message: '大模型返回了空消息。', round: 1 };
        return;
      }

      const reasoning = message.reasoning_content ?? message.reasoning;
      if (typeof reasoning === 'string' && reasoning.trim()) {
        yield { type: 'reasoning', content: reasoning.trim(), round: 1 };
      }
      if (typeof message.content === 'string' && message.content.trim()) {
        yield { type: 'thought', content: message.content.trim(), round: 1 };
      }

      // 不需要工具：直接收工
      if (!message.tool_calls?.length) {
        yield { type: 'final_answer', content: message.content?.trim() || '任务完成，但模型没有返回文字内容。', round: 1 };
        return;
      }

      // 需要工具：执行一轮并回灌观察
      const outcome = yield* runToolRound(runtime, message, toToolCallInputs(message), 1);
      messages.push(...outcome.messages);

      if (ctx.signal?.aborted) {
        yield { type: 'error', message: abortMessage('工具执行完成前'), round: 1 };
        return;
      }

      // 汇总回答：不再向模型暴露 tools，从协议层面阻止第二轮工具调用
      yield { type: 'round_start', round: 2 };
      const final = await runtime.complete({ model, messages, signal: ctx.signal });
      yield* emitUsage(ctx, final, 2);

      const finalMessage = getMessage(final);
      if (!finalMessage) {
        yield { type: 'error', message: '大模型返回了空消息。', round: 2 };
        return;
      }
      const finalReasoning = finalMessage.reasoning_content ?? finalMessage.reasoning;
      if (typeof finalReasoning === 'string' && finalReasoning.trim()) {
        yield { type: 'reasoning', content: finalReasoning.trim(), round: 2 };
      }
      if (finalMessage.tool_calls?.length) {
        yield {
          type: 'thought',
          content: 'Simple 策略只允许一轮工具调用，已忽略模型在汇总阶段新增的工具请求；如需多轮请改用 ReAct 策略。',
          round: 2,
        };
      }
      // 汇总阶段模型偶发只回 tool_calls 不回文本：退回到工具观察本身，绝不把空串当成答案写进记忆
      const lastObservation = outcome.results.at(-1)?.output ?? '';
      yield {
        type: 'final_answer',
        content: finalMessage.content?.trim() || lastObservation || '任务完成，但模型没有返回文字内容。',
        round: 2,
      };
    },
  };
}

/** 默认 Simple 实例 */
export const simpleStrategy: AgentStrategy = createSimpleStrategy();
