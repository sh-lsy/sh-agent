import type {
  AgentTrajectory,
  EvalExpectation,
  RewardBreakdown,
  RewardResult,
  WeightedRewardRule,
} from '../types.js';

const DEFAULT_EFFICIENCY_MAX_STEPS = 10;
const DEFAULT_EFFICIENCY_MAX_TOKENS = 8000;

function clampScore(score: number): number {
  if (!Number.isFinite(score)) return 0;
  return Math.max(0, Math.min(1, score));
}

/**
 * 可验证奖励 1：最终答案是否命中必含片段、避开禁止片段。
 * 必含片段按覆盖率给分，出现任一禁止片段则该项归零（硬性违规）。
 */
export function createAnswerMatchReward(weight = 0.4): WeightedRewardRule {
  return {
    name: 'answer-match',
    weight,
    evaluate(trajectory: AgentTrajectory, expected?: EvalExpectation) {
      const answer = trajectory.finalAnswer.toLowerCase();
      const mustInclude = expected?.mustInclude ?? [];
      const mustNotInclude = expected?.mustNotInclude ?? [];

      if (mustInclude.length === 0 && mustNotInclude.length === 0) {
        const hasAnswer = trajectory.finalAnswer.trim().length > 0;
        return {
          score: hasAnswer ? 1 : 0,
          reason: hasAnswer ? '未配置答案约束，按非空最终答案判定通过' : '未配置答案约束，但最终答案为空',
        };
      }

      const matched = mustInclude.filter((fragment) => answer.includes(fragment.toLowerCase()));
      const includeScore = mustInclude.length === 0 ? 1 : matched.length / mustInclude.length;
      const forbidden = mustNotInclude.filter((fragment) => answer.includes(fragment.toLowerCase()));
      const score = clampScore(forbidden.length === 0 ? includeScore : 0);

      const details: string[] = [];
      if (mustInclude.length > 0) details.push(`必含片段命中 ${matched.length}/${mustInclude.length}`);
      const missing = mustInclude.filter((fragment) => !matched.includes(fragment));
      if (missing.length > 0) details.push(`缺失：${missing.join('、')}`);
      if (forbidden.length > 0) details.push(`出现禁止片段：${forbidden.join('、')}`);
      else if (mustNotInclude.length > 0) details.push('未出现禁止片段');

      return { score, reason: details.join('；') };
    },
  };
}

/**
 * 可验证奖励 2：是否调用到期望工具集合（按命中工具覆盖率给分）。
 * 未配置 expectedTools 时，只要发生过工具调用即视为有效工具行为。
 */
export function createToolHitReward(weight = 0.3): WeightedRewardRule {
  return {
    name: 'tool-hit',
    weight,
    evaluate(trajectory: AgentTrajectory, expected?: EvalExpectation) {
      const calledTools = trajectory.steps
        .filter((step) => step.kind === 'tool_call' && typeof step.toolName === 'string')
        .map((step) => step.toolName as string);
      const expectedTools = expected?.expectedTools ?? [];

      if (expectedTools.length === 0) {
        const uniqueCalled = new Set(calledTools);
        const usedTool = uniqueCalled.size > 0;
        return {
          score: usedTool ? 1 : 0,
          reason: usedTool
            ? `未指定期望工具，实际调用：${[...uniqueCalled].join('、')}`
            : '未指定期望工具，且未发生任何工具调用',
        };
      }

      const calledLower = calledTools.map((name) => name.toLowerCase());
      const matched = expectedTools.filter((tool) => calledLower.includes(tool.toLowerCase()));
      const missing = expectedTools.filter((tool) => !matched.includes(tool));
      return {
        score: clampScore(matched.length / expectedTools.length),
        reason:
          `期望工具命中 ${matched.length}/${expectedTools.length}` +
          (missing.length > 0 ? `；未调用：${missing.join('、')}` : ''),
      };
    },
  };
}

/**
 * 可验证奖励 3：效率约束（步数与 Token 双上限）。
 * 未超限得 1；超限按「上限 / 实际值」线性衰减，两个维度相乘。
 */
export function createEfficiencyReward(weight = 0.2): WeightedRewardRule {
  return {
    name: 'efficiency',
    weight,
    evaluate(trajectory: AgentTrajectory, expected?: EvalExpectation) {
      const steps = trajectory.steps.length;
      const tokens = trajectory.usage.totalTokens;
      const maxSteps = Math.max(0, expected?.maxSteps ?? DEFAULT_EFFICIENCY_MAX_STEPS);
      const maxTokens = Math.max(0, expected?.maxTokens ?? DEFAULT_EFFICIENCY_MAX_TOKENS);

      const stepScore = steps <= maxSteps ? 1 : maxSteps / steps;
      const tokenScore = tokens <= maxTokens ? 1 : maxTokens / tokens;
      const score = clampScore(stepScore * tokenScore);

      const reasons = [`步数 ${steps}/${maxSteps}`, `Token ${tokens}/${maxTokens}`];
      if (steps > maxSteps) reasons.push('步数超限');
      if (tokens > maxTokens) reasons.push('Token 超限');
      return { score, reason: reasons.join('；') };
    },
  };
}

/**
 * 可验证奖励 4：运行成功且无错误步骤、无失败工具结果。
 * 二值奖励（0 / 1），对应「无错误」的硬性交付门槛。
 */
export function createNoErrorReward(weight = 0.1): WeightedRewardRule {
  return {
    name: 'no-error',
    weight,
    evaluate(trajectory: AgentTrajectory) {
      if (!trajectory.succeeded) {
        return { score: 0, reason: '运行未成功（succeeded=false）' };
      }
      const errorStep = trajectory.steps.find((step) => step.kind === 'error');
      if (errorStep) {
        return { score: 0, reason: `轨迹中存在错误步骤：${errorStep.content}` };
      }
      const failedTool = trajectory.steps.find(
        (step) => step.kind === 'tool_result' && step.ok === false
      );
      if (failedTool) {
        return { score: 0, reason: `工具 ${failedTool.toolName ?? '未知'} 执行失败` };
      }
      return { score: 1, reason: '运行成功，无错误步骤与失败工具结果' };
    },
  };
}

/**
 * 可验证奖励 5：执行 EvalExpectation.customCheck 自定义规则。
 * 供业务按需注入领域断言；未配置 customCheck 时返回满分以免误伤普通用例。
 */
export function createCustomCheckReward(weight = 0.25): WeightedRewardRule {
  return {
    name: 'custom-check',
    weight,
    evaluate(trajectory: AgentTrajectory, expected?: EvalExpectation) {
      if (!expected?.customCheck) {
        return { score: 1, reason: '未配置 customCheck，默认通过' };
      }
      const outcome = expected.customCheck(trajectory);
      return {
        score: clampScore(outcome.score),
        reason: outcome.reason || 'customCheck 已执行',
      };
    },
  };
}

/**
 * 汇总多条奖励规则：权重归一化后加权求和，结果严格落在 0 ~ 1。
 * 权重全为 0（或非法）时退化为等权平均，避免直接除零。
 * 单条规则抛错按 0 分记录，保证评测套件不会因某条规则崩溃而中断。
 */
export async function evaluateRewards(
  trajectory: AgentTrajectory,
  rules: WeightedRewardRule[],
  expected?: EvalExpectation
): Promise<RewardResult> {
  if (rules.length === 0) return { totalScore: 0, breakdowns: [] };

  const rawWeights = rules.map((rule) =>
    Number.isFinite(rule.weight) && rule.weight > 0 ? rule.weight : 0
  );
  const weightSum = rawWeights.reduce((sum, weight) => sum + weight, 0);
  const effectiveWeights =
    weightSum > 0
      ? rawWeights.map((weight) => weight / weightSum)
      : rules.map(() => 1 / rules.length);

  const breakdowns: RewardBreakdown[] = [];
  let totalScore = 0;

  for (let index = 0; index < rules.length; index++) {
    const rule = rules[index]!;
    let score = 0;
    let reason = '';
    try {
      const outcome = await rule.evaluate(trajectory, expected);
      score = clampScore(outcome.score);
      reason = outcome.reason;
    } catch (err: unknown) {
      score = 0;
      reason = `规则执行异常：${err instanceof Error ? err.message : String(err)}`;
    }
    breakdowns.push({ name: rule.name, weight: rule.weight, score, reason });
    totalScore += effectiveWeights[index]! * score;
  }

  return { totalScore: clampScore(totalScore), breakdowns };
}
