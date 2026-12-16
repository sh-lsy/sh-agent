import type {
  AgentTrajectory,
  EvalCase,
  EvalCaseResult,
  EvalSuiteReport,
  WeightedRewardRule,
} from '../types.js';
import {
  createAnswerMatchReward,
  createCustomCheckReward,
  createEfficiencyReward,
  createNoErrorReward,
  createToolHitReward,
  evaluateRewards,
} from './rewards.js';

export interface RunEvalSuiteOptions {
  suiteName: string;
  cases: EvalCase[];
  runCase: (evalCase: EvalCase) => Promise<AgentTrajectory>;
  rules?: WeightedRewardRule[];
  /** 单用例通过阈值（0 ~ 1），默认 0.6 */
  passThreshold?: number;
}

function createDefaultRules(): WeightedRewardRule[] {
  return [
    createAnswerMatchReward(0.4),
    createToolHitReward(0.3),
    createEfficiencyReward(0.2),
    createNoErrorReward(0.1),
  ];
}

function createFailedTrajectory(evalCase: EvalCase, error: unknown, durationMs: number): AgentTrajectory {
  const message = error instanceof Error ? error.message : String(error);
  return {
    runId: `eval-${evalCase.id}`,
    caseId: evalCase.id,
    input: evalCase.input,
    finalAnswer: '',
    steps: [
      {
        index: 0,
        kind: 'error',
        content: `用例执行异常：${message}`,
        ok: false,
        timestamp: Date.now(),
      },
    ],
    usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0, modelCalls: 0 },
    durationMs,
    succeeded: false,
  };
}

/**
 * 运行离线评测套件：逐用例执行 → 计算加权奖励 → 汇总通过率/平均分/Token/耗时。
 * runCase 抛出异常不会中断套件，而是落成一条失败轨迹继续参与评分，
 * 这样一次套件运行能完整暴露所有失败用例而非只看到第一个异常。
 */
export async function runEvalSuite(options: RunEvalSuiteOptions): Promise<EvalSuiteReport> {
  const hasCustomRules = Boolean(options.rules && options.rules.length > 0);
  const baseRules = hasCustomRules ? (options.rules as WeightedRewardRule[]) : createDefaultRules();
  const rawThreshold = options.passThreshold ?? 0.6;
  const passThreshold = Number.isFinite(rawThreshold)
    ? Math.max(0, Math.min(1, rawThreshold))
    : 0.6;

  const results: EvalCaseResult[] = [];

  for (const evalCase of options.cases) {
    const startedAt = Date.now();
    let trajectory: AgentTrajectory;
    try {
      const rawTrajectory = await options.runCase(evalCase);
      trajectory =
        rawTrajectory.caseId === evalCase.id
          ? rawTrajectory
          : { ...rawTrajectory, caseId: evalCase.id };
    } catch (err: unknown) {
      trajectory = createFailedTrajectory(evalCase, err, Date.now() - startedAt);
    }

    // 默认规则集下，若用例显式配置了 expected.customCheck，则自动纳入评分，避免契约字段静默失效
    const caseRules =
      !hasCustomRules && evalCase.expected.customCheck
        ? [...baseRules, createCustomCheckReward(0.25)]
        : baseRules;
    const reward = await evaluateRewards(trajectory, caseRules, evalCase.expected);
    const passed = reward.totalScore >= passThreshold;
    results.push({
      caseId: evalCase.id,
      title: evalCase.title,
      passed,
      passThreshold,
      reward,
      trajectory,
    });
  }

  const totalCases = results.length;
  const passedCases = results.filter((result) => result.passed).length;
  const passRate = totalCases === 0 ? 0 : passedCases / totalCases;
  const averageScore =
    totalCases === 0
      ? 0
      : results.reduce((sum, result) => sum + result.reward.totalScore, 0) / totalCases;
  const totalTokens = results.reduce(
    (sum, result) => sum + result.trajectory.usage.totalTokens,
    0
  );
  const totalDurationMs = results.reduce((sum, result) => sum + result.trajectory.durationMs, 0);

  return {
    suiteName: options.suiteName,
    totalCases,
    passedCases,
    passRate,
    averageScore,
    totalTokens,
    totalDurationMs,
    results,
  };
}

function escapeCell(value: string): string {
  return value.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ').trim();
}

/**
 * 把评测报告渲染为 Markdown：总览指标 + 用例明细表 + 每条用例的奖励分解。
 */
export function formatEvalReport(report: EvalSuiteReport): string {
  const lines: string[] = [
    `# 评测报告：${report.suiteName}`,
    '',
    `- 用例总数：${report.totalCases}`,
    `- 通过用例：${report.passedCases}`,
    `- 通过率：${(report.passRate * 100).toFixed(1)}%`,
    `- 平均分：${report.averageScore.toFixed(3)}`,
    `- 总 Token：${report.totalTokens}`,
    `- 总耗时：${report.totalDurationMs}ms`,
    '',
    '## 用例明细',
    '',
    '| 用例 ID | 标题 | 结果 | 总分 | Token | 耗时(ms) |',
    '| --- | --- | --- | ---: | ---: | ---: |',
  ];

  if (report.results.length === 0) {
    lines.push('| - | 暂无评测用例 | - | 0.000 | 0 | 0 |');
  } else {
    for (const result of report.results) {
      lines.push(
        `| ${escapeCell(result.caseId)} | ${escapeCell(result.title)} | ${
          result.passed ? '✅ 通过' : '❌ 未通过'
        } | ${result.reward.totalScore.toFixed(3)} | ${result.trajectory.usage.totalTokens} | ${
          result.trajectory.durationMs
        } |`
      );
    }
  }

  lines.push('', '## 奖励分解', '');

  if (report.results.length === 0) {
    lines.push('暂无奖励明细。');
  } else {
    for (const result of report.results) {
      lines.push(
        `### ${result.passed ? '✅' : '❌'} ${result.caseId} · ${result.title}（总分 ${result.reward.totalScore.toFixed(3)}，阈值 ${result.passThreshold.toFixed(2)}）`,
        ''
      );
      for (const breakdown of result.reward.breakdowns) {
        lines.push(
          `- **${breakdown.name}**（权重 ${breakdown.weight}）：${breakdown.score.toFixed(3)} — ${escapeCell(breakdown.reason)}`
        );
      }
      lines.push('');
    }
  }

  return lines.join('\n').trimEnd() + '\n';
}
