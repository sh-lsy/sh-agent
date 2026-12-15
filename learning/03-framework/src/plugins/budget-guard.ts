import type { AgentContext, AgentPlugin, BeforeModelResult, BeforeToolResult, TokenUsageSummary } from '../types.js';

export interface BudgetGuardOptions {
  /** 累计 Token 上限（prompt + completion），未设置则该维度不限制 */
  maxTotalTokens?: number;
  /** 模型调用次数上限，未设置则该维度不限制 */
  maxModelCalls?: number;
  /**
   * 跨 run 共享的用量累计器。
   *
   * 内核的 ctx.usage 每轮 run 都会重置，只适合「单轮预算」；
   * 会话级预算（一个用户一天最多花多少）需要把用量累加到一个外部对象上，
   * 这里读写 <strong>同一形状</strong> 的 TokenUsageSummary，避免再定义一套口径。
   */
  tracker?: TokenUsageSummary;
}

/**
 * 预算守卫：在 beforeModel 检查已消耗用量，超限即熔断。
 *
 * 为什么放在 beforeModel 而不是 afterModel：
 * 熔断的意义是「不再产生下一次计费」。等到调用返回再检查，
 * 超支的那一次已经花出去了——所以上限应当留有余量，而不是卡在精确数字上。
 *
 * 同时提供两档能力：
 * - beforeModel：超预算即 abort，阻止下一次模型调用；
 * - beforeTool：超预算即 block，阻止工具产生副作用（转账、写库都不可撤回）。
 */
export function createBudgetGuardPlugin(options: BudgetGuardOptions): AgentPlugin {
  const { maxTotalTokens, maxModelCalls, tracker } = options;

  if (maxTotalTokens !== undefined && maxTotalTokens <= 0) {
    throw new Error('[budget-guard] maxTotalTokens 必须为正数');
  }
  if (maxModelCalls !== undefined && maxModelCalls <= 0) {
    throw new Error('[budget-guard] maxModelCalls 必须为正数');
  }

  /** 每个 run 的起始快照（按 runId）：tracker 已含本轮增量，不能与 ctx.usage 直接相加，否则重复计数 */
  let baseline: Record<string, { totalTokens: number; modelCalls: number }> = {};

  /** 选择本次检查依据的用量：配置了 tracker 就用「tracker + 本轮增量」 */
  const usageOf = (ctx: AgentContext): { totalTokens: number; modelCalls: number } => {
    if (!tracker) return { totalTokens: ctx.usage.totalTokens, modelCalls: ctx.usage.modelCalls };
    baseline[ctx.runId] ??= { totalTokens: ctx.usage.totalTokens, modelCalls: ctx.usage.modelCalls };
    const start = baseline[ctx.runId];
    return {
      totalTokens: tracker.totalTokens + (ctx.usage.totalTokens - start.totalTokens),
      modelCalls: tracker.modelCalls + (ctx.usage.modelCalls - start.modelCalls),
    };
  };

  const exceeded = (ctx: AgentContext): string | undefined => {
    const { totalTokens, modelCalls } = usageOf(ctx);
    if (maxModelCalls !== undefined && modelCalls >= maxModelCalls) {
      return `模型调用已达上限（${modelCalls}/${maxModelCalls} 次），已停止继续计费。`;
    }
    if (maxTotalTokens !== undefined && totalTokens >= maxTotalTokens) {
      return `Token 预算已用尽（${totalTokens}/${maxTotalTokens}），已停止继续计费。`;
    }
    return undefined;
  };

  return {
    name: 'budget-guard',

    beforeModel(ctx): BeforeModelResult {
      // 每轮 run 开始时清掉旧快照，避免长期运行下 runId 映射无限增长
      if (!baseline[ctx.runId] && Object.keys(baseline).length > 128) baseline = {};
      const reason = exceeded(ctx);
      return reason ? { action: 'abort', reason } : undefined;
    },

    beforeTool(ctx): BeforeToolResult {
      const reason = exceeded(ctx);
      if (!reason) return undefined;
      return { action: 'block', reason, output: `【预算不足】${reason}工具调用已跳过，请基于已有信息作答。` };
    },

    afterModel(_ctx, res) {
      // 跨 run 累计必须在下一次 beforeModel 之前落到 tracker 上
      if (!tracker) return;
      tracker.modelCalls += 1;
      tracker.promptTokens += res.usage?.prompt_tokens ?? 0;
      tracker.completionTokens += res.usage?.completion_tokens ?? 0;
      tracker.totalTokens += res.usage?.total_tokens ?? 0;
    },
  };
}
