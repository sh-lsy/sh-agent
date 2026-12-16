import { describe, expect, it } from 'vitest';
import { createAgent } from '@framework/core/create-agent.js';
import {
  collectEvents,
  createTraceTool,
  scriptedComplete,
  toolCall,
} from '@framework/testing/fake-llm.js';
import type {
  AgentTrajectory,
  EvalCase,
  FrameworkEvent,
  TrajectoryStep,
  WeightedRewardRule,
} from '../src/types.js';
import { createTrajectoryRecorder, trajectoryFromEvents } from '../src/eval/trajectory.js';
import {
  createAnswerMatchReward,
  createEfficiencyReward,
  createNoErrorReward,
  createToolHitReward,
  evaluateRewards,
} from '../src/eval/rewards.js';
import { formatEvalReport, runEvalSuite } from '../src/eval/eval-runner.js';

function makeTrajectory(overrides: Partial<AgentTrajectory> = {}): AgentTrajectory {
  const steps: TrajectoryStep[] = overrides.steps ?? [
    { index: 0, kind: 'thought', content: '思考', timestamp: 1 },
    {
      index: 1,
      kind: 'tool_call',
      content: '调用工具 double',
      toolName: 'double',
      toolArgs: { value: 21 },
      timestamp: 2,
    },
    {
      index: 2,
      kind: 'tool_result',
      content: '42',
      toolName: 'double',
      ok: true,
      durationMs: 1,
      timestamp: 3,
    },
    { index: 3, kind: 'answer', content: '结果是 42', timestamp: 4 },
  ];
  return {
    runId: 'run-1',
    input: '把 21 翻倍',
    finalAnswer: '结果是 42',
    steps,
    usage: { promptTokens: 10, completionTokens: 5, totalTokens: 15, modelCalls: 1 },
    durationMs: 12,
    succeeded: true,
    ...overrides,
  };
}

describe('eval/trajectory：事件投影与无侵入记录器', () => {
  it('trajectoryFromEvents 只投影有评估价值的步骤', () => {
    const events: FrameworkEvent[] = [
      { type: 'round_start', round: 1 },
      { type: 'thought', content: '先调用工具', round: 1 },
      { type: 'tool_call', tool: 'double', input: { value: 21 }, callId: 'call-1', round: 1 },
      {
        type: 'tool_result',
        tool: 'double',
        output: '42',
        ok: true,
        durationMs: 3,
        callId: 'call-1',
        round: 1,
      },
      {
        type: 'usage',
        promptTokens: 8,
        completionTokens: 4,
        totalTokens: 12,
        sessionPromptTokens: 8,
        sessionTotalTokens: 12,
        round: 1,
      },
      { type: 'final_answer', content: '结果是 42', round: 2 },
    ];
    const usage = { promptTokens: 8, completionTokens: 4, totalTokens: 12, modelCalls: 1 };
    const trajectory = trajectoryFromEvents({
      runId: 'run-evt',
      caseId: 'case-1',
      input: '21 翻倍',
      events,
      usage,
      durationMs: 25,
    });

    expect(trajectory).toMatchObject({
      runId: 'run-evt',
      caseId: 'case-1',
      input: '21 翻倍',
      finalAnswer: '结果是 42',
      durationMs: 25,
      succeeded: true,
      usage,
    });
    expect(trajectory.steps.map((step) => step.kind)).toEqual([
      'thought',
      'tool_call',
      'tool_result',
      'answer',
    ]);
    expect(trajectory.steps.map((step) => step.index)).toEqual([0, 1, 2, 3]);
    expect(trajectory.steps[1]!.toolName).toBe('double');
    expect(trajectory.steps[1]!.toolArgs).toEqual({ value: 21 });
    expect(trajectory.steps[2]!.ok).toBe(true);
    expect(trajectory.steps[2]!.durationMs).toBe(3);

    const failed = trajectoryFromEvents({
      runId: 'run-err',
      input: 'x',
      events: [{ type: 'error', message: '运行中断' }],
      usage,
      durationMs: 5,
    });
    expect(failed.succeeded).toBe(false);
    expect(failed.finalAnswer).toBe('');
    expect(failed.steps[0]).toMatchObject({ kind: 'error', content: '运行中断' });
  });

  it('TrajectoryRecorder 集成 createAgent 采集成功与失败轨迹', async () => {
    const recorder = createTrajectoryRecorder();
    const traceTool = createTraceTool('double');
    const { complete } = scriptedComplete([
      { toolCalls: [toolCall('double', 'call-double-1', { value: 21 })] },
      { content: '结果是 42' },
    ]);
    const agent = createAgent({
      name: 'RecordedAgent',
      systemPrompt: '你是测试助手。',
      tools: [traceTool],
      plugins: [recorder.plugin],
      complete,
    });
    const events = await collectEvents(agent.run('把 21 翻倍'));
    expect(events.some((event) => event.type === 'final_answer')).toBe(true);
    expect(recorder.getTrajectories()).toHaveLength(1);

    const latest = recorder.getLatest()!;
    expect(latest.input).toBe('把 21 翻倍');
    expect(latest.finalAnswer).toBe('结果是 42');
    expect(latest.succeeded).toBe(true);
    expect(latest.durationMs).toBeGreaterThanOrEqual(0);
    expect(latest.usage.modelCalls).toBe(2);
    expect(latest.usage.totalTokens).toBe(24);
    const kinds = latest.steps.map((step) => step.kind);
    expect(kinds).toContain('tool_call');
    expect(kinds).toContain('tool_result');
    expect(kinds).toContain('answer');
    const callStep = latest.steps.find((step) => step.kind === 'tool_call')!;
    expect(callStep.toolName).toBe('double');
    expect(callStep.toolArgs).toEqual({ value: 21 });
    const resultStep = latest.steps.find((step) => step.kind === 'tool_result')!;
    expect(resultStep.ok).toBe(true);
    expect(resultStep.content).toBe('42');

    const failingAgent = createAgent({
      name: 'FailingAgent',
      complete: async () => {
        throw new Error('模型网关不可用');
      },
      plugins: [recorder.plugin],
    });
    const failedResult = await failingAgent.collect('会失败');
    expect(failedResult.events.some((event) => event.type === 'error')).toBe(true);
    expect(recorder.getTrajectories()).toHaveLength(2);
    const failedTrajectory = recorder.getLatest()!;
    expect(failedTrajectory.succeeded).toBe(false);
    expect(failedTrajectory.finalAnswer).toBe('');
    expect(failedTrajectory.input).toBe('会失败');
    expect(failedTrajectory.steps.some((step) => step.kind === 'error')).toBe(true);
    expect(failedTrajectory.steps.find((step) => step.kind === 'error')?.content).toContain(
      '模型网关不可用'
    );

    recorder.clear();
    expect(recorder.getTrajectories()).toHaveLength(0);
    expect(recorder.getLatest()).toBeUndefined();
  });
});

describe('eval/rewards：4 种可验证奖励与权重归一化', () => {
  it('answer-match 覆盖必含命中、部分命中与禁止片段边界', async () => {
    const rule = createAnswerMatchReward();
    expect(rule.name).toBe('answer-match');
    expect(rule.weight).toBe(0.4);
    expect(createAnswerMatchReward(0.7).weight).toBe(0.7);

    const trajectory = makeTrajectory({ finalAnswer: 'Hello World 42' });
    expect((await rule.evaluate(trajectory, { mustInclude: ['hello', 'world'] })).score).toBe(1);
    expect(
      (await rule.evaluate(trajectory, { mustInclude: ['hello', 'missing'] })).score
    ).toBeCloseTo(0.5);
    expect((await rule.evaluate(trajectory, { mustNotInclude: ['secret'] })).score).toBe(1);
    expect(
      (await rule.evaluate(trajectory, { mustInclude: ['hello'], mustNotInclude: ['world'] })).score
    ).toBe(0);
    expect((await rule.evaluate(trajectory, {})).score).toBe(1);
    expect((await rule.evaluate(makeTrajectory({ finalAnswer: '   ' }), {})).score).toBe(0);
  });

  it('tool-hit 按期望工具覆盖率给分，未配置期望时看是否发生工具调用', async () => {
    const rule = createToolHitReward();
    expect(rule.name).toBe('tool-hit');
    expect(rule.weight).toBe(0.3);
    const trajectory = makeTrajectory({
      steps: [
        { index: 0, kind: 'tool_call', content: '调用 a', toolName: 'a', timestamp: 1 },
        { index: 1, kind: 'tool_call', content: '调用 b', toolName: 'b', timestamp: 2 },
        { index: 2, kind: 'answer', content: 'ok', timestamp: 3 },
      ],
    });
    expect((await rule.evaluate(trajectory, { expectedTools: ['a', 'b'] })).score).toBe(1);
    expect((await rule.evaluate(trajectory, { expectedTools: ['a', 'c'] })).score).toBeCloseTo(0.5);
    expect((await rule.evaluate(trajectory, { expectedTools: ['c'] })).score).toBe(0);
    expect((await rule.evaluate(trajectory, {})).score).toBe(1);
    const noTool = makeTrajectory({
      steps: [{ index: 0, kind: 'answer', content: 'ok', timestamp: 1 }],
    });
    expect((await rule.evaluate(noTool, {})).score).toBe(0);
  });

  it('efficiency 处理步数/Token 在限内、超限与边界相等', async () => {
    const rule = createEfficiencyReward();
    expect(rule.name).toBe('efficiency');
    expect(rule.weight).toBe(0.2);
    const trajectory = makeTrajectory({
      steps: [
        { index: 0, kind: 'thought', content: 't', timestamp: 1 },
        { index: 1, kind: 'thought', content: 't', timestamp: 2 },
        { index: 2, kind: 'answer', content: 'ok', timestamp: 3 },
      ],
      usage: { promptTokens: 60, completionTokens: 40, totalTokens: 100, modelCalls: 1 },
    });
    expect((await rule.evaluate(trajectory, { maxSteps: 5, maxTokens: 200 })).score).toBe(1);
    expect((await rule.evaluate(trajectory, { maxSteps: 2, maxTokens: 200 })).score).toBeCloseTo(
      2 / 3
    );
    expect((await rule.evaluate(trajectory, { maxSteps: 5, maxTokens: 50 })).score).toBeCloseTo(
      0.5
    );
    expect((await rule.evaluate(trajectory, { maxSteps: 2, maxTokens: 50 })).score).toBeCloseTo(
      (2 / 3) * 0.5
    );
    expect((await rule.evaluate(trajectory, {})).score).toBe(1);
    expect((await rule.evaluate(trajectory, { maxTokens: 100 })).score).toBe(1);
    expect(createEfficiencyReward(0.5).weight).toBe(0.5);
  });

  it('no-error 对成功、失败、错误步骤与失败工具结果给出二值边界', async () => {
    const rule = createNoErrorReward();
    expect(rule.name).toBe('no-error');
    expect(rule.weight).toBe(0.1);
    expect((await rule.evaluate(makeTrajectory())).score).toBe(1);
    expect((await rule.evaluate(makeTrajectory({ succeeded: false }))).score).toBe(0);
    expect(
      (
        await rule.evaluate(
          makeTrajectory({
            steps: [
              { index: 0, kind: 'error', content: 'boom', ok: false, timestamp: 1 },
              { index: 1, kind: 'answer', content: 'done', timestamp: 2 },
            ],
          })
        )
      ).score
    ).toBe(0);
    expect(
      (
        await rule.evaluate(
          makeTrajectory({
            steps: [
              {
                index: 0,
                kind: 'tool_result',
                toolName: 'x',
                content: 'err',
                ok: false,
                timestamp: 1,
              },
              { index: 1, kind: 'answer', content: 'done', timestamp: 2 },
            ],
          })
        )
      ).score
    ).toBe(0);
  });

  it('evaluateRewards 权重归一化、默认规则满分、零权重与异常规则兜底', async () => {
    const good = makeTrajectory();
    const expected = {
      mustInclude: ['42'],
      expectedTools: ['double'],
      maxSteps: 4,
      maxTokens: 100,
    };
    const full = await evaluateRewards(
      good,
      [
        createAnswerMatchReward(),
        createToolHitReward(),
        createEfficiencyReward(),
        createNoErrorReward(),
      ],
      expected
    );
    expect(full.totalScore).toBeCloseTo(1);
    expect(full.breakdowns.map((breakdown) => breakdown.name)).toEqual([
      'answer-match',
      'tool-hit',
      'efficiency',
      'no-error',
    ]);
    for (const breakdown of full.breakdowns) {
      expect(breakdown.score).toBeGreaterThanOrEqual(0);
      expect(breakdown.score).toBeLessThanOrEqual(1);
    }

    const weighted = await evaluateRewards(good, [
      { name: 'yes', weight: 1, evaluate: () => ({ score: 1, reason: 'ok' }) },
      { name: 'no', weight: 3, evaluate: () => ({ score: 0, reason: 'bad' }) },
    ]);
    expect(weighted.totalScore).toBeCloseTo(0.25);
    expect(weighted.breakdowns[0]).toMatchObject({ name: 'yes', weight: 1, score: 1 });
    expect(weighted.breakdowns[1]).toMatchObject({ name: 'no', weight: 3, score: 0 });

    const zeroWeights = await evaluateRewards(good, [
      { name: 'a', weight: 0, evaluate: () => ({ score: 1, reason: 'ok' }) },
      { name: 'b', weight: 0, evaluate: () => ({ score: 0, reason: 'bad' }) },
    ]);
    expect(zeroWeights.totalScore).toBeCloseTo(0.5);

    const throwingRule: WeightedRewardRule = {
      name: 'boom',
      weight: 1,
      evaluate: () => {
        throw new Error('规则崩了');
      },
    };
    const withThrow = await evaluateRewards(good, [throwingRule]);
    expect(withThrow.totalScore).toBe(0);
    expect(withThrow.breakdowns[0]!.reason).toContain('规则崩了');

    const overScore = await evaluateRewards(good, [
      { name: 'over', weight: 1, evaluate: () => ({ score: 3, reason: 'clamp' }) },
    ]);
    expect(overScore.totalScore).toBe(1);
    expect((await evaluateRewards(good, [])).totalScore).toBe(0);
  });
});

describe('eval/eval-runner：套件汇总与 Markdown 报告', () => {
  const cases: EvalCase[] = [
    {
      id: 'case-1',
      title: '正确答案',
      input: '题目1',
      expected: { mustInclude: ['42'], expectedTools: ['double'], maxSteps: 4, maxTokens: 100 },
    },
    {
      id: 'case-2',
      title: '缺少工具',
      input: '题目2',
      expected: { mustInclude: ['42'], expectedTools: ['double'], maxSteps: 4, maxTokens: 100 },
    },
    {
      id: 'case-3',
      title: '跑飞失败',
      input: '题目3',
      expected: { mustInclude: ['42'], expectedTools: ['double'], maxSteps: 4, maxTokens: 100 },
    },
  ];
  const trajectories: Record<string, AgentTrajectory> = {
    'case-1': makeTrajectory({
      caseId: 'case-1',
      usage: { promptTokens: 6, completionTokens: 4, totalTokens: 10, modelCalls: 1 },
      durationMs: 10,
    }),
    'case-2': makeTrajectory({
      caseId: 'case-2',
      steps: [{ index: 0, kind: 'answer', content: '结果是 42', timestamp: 1 }],
      usage: { promptTokens: 6, completionTokens: 4, totalTokens: 10, modelCalls: 1 },
      durationMs: 20,
    }),
    'case-3': makeTrajectory({
      caseId: 'case-3',
      succeeded: false,
      finalAnswer: '',
      steps: [{ index: 0, kind: 'error', content: '异常', ok: false, timestamp: 1 }],
      usage: { promptTokens: 20, completionTokens: 10, totalTokens: 30, modelCalls: 1 },
      durationMs: 30,
    }),
  };

  it('汇总通过率、平均分、Token 与耗时，并生成清晰 Markdown 报告', async () => {
    const report = await runEvalSuite({
      suiteName: '离线单测套件',
      cases,
      runCase: async (evalCase) => trajectories[evalCase.id]!,
      passThreshold: 0.8,
    });

    expect(report.suiteName).toBe('离线单测套件');
    expect(report.totalCases).toBe(3);
    expect(report.passedCases).toBe(1);
    expect(report.passRate).toBeCloseTo(1 / 3);
    expect(report.averageScore).toBeCloseTo((1 + 0.7 + 0.2) / 3, 5);
    expect(report.totalTokens).toBe(50);
    expect(report.totalDurationMs).toBe(60);
    expect(report.results.map((result) => result.caseId)).toEqual(['case-1', 'case-2', 'case-3']);
    expect(report.results[0]!.passed).toBe(true);
    expect(report.results[1]!.passed).toBe(false);
    expect(report.results[2]!.passed).toBe(false);
    expect(report.results[0]!.passThreshold).toBe(0.8);
    expect(report.results[0]!.reward.breakdowns).toHaveLength(4);

    const markdown = formatEvalReport(report);
    expect(markdown).toContain('# 评测报告：离线单测套件');
    expect(markdown).toContain('| 用例 ID | 标题 | 结果 | 总分 | Token | 耗时(ms) |');
    expect(markdown).toContain('case-1');
    expect(markdown).toContain('case-2');
    expect(markdown).toContain('正确答案');
    expect(markdown).toContain('✅ 通过');
    expect(markdown).toContain('❌ 未通过');
    expect(markdown).toContain('通过率：33.3%');
    expect(markdown).toContain('平均分：0.633');
    expect(markdown).toContain('answer-match');
    expect(markdown).toContain('tool-hit');
    expect(markdown).not.toContain('undefined');
  });

  it('runCase 抛错时落为失败轨迹继续汇总，不中断套件', async () => {
    const report = await runEvalSuite({
      suiteName: '异常兜底套件',
      cases: [cases[0]!],
      runCase: async () => {
        throw new Error('执行器崩溃');
      },
    });
    expect(report.totalCases).toBe(1);
    expect(report.passedCases).toBe(0);
    expect(report.results).toHaveLength(1);
    const result = report.results[0]!;
    expect(result.caseId).toBe('case-1');
    expect(result.trajectory.succeeded).toBe(false);
    expect(result.trajectory.steps[0]!.kind).toBe('error');
    expect(result.trajectory.steps[0]!.content).toContain('执行器崩溃');
    expect(result.passed).toBe(false);
    expect(result.reward.breakdowns).toHaveLength(4);
  });

  it('空套件也能生成结构完整的报告', async () => {
    const report = await runEvalSuite({
      suiteName: '空套件',
      cases: [],
      runCase: async () => makeTrajectory(),
    });
    expect(report.totalCases).toBe(0);
    expect(report.passRate).toBe(0);
    expect(report.averageScore).toBe(0);
    const markdown = formatEvalReport(report);
    expect(markdown).toContain('# 评测报告：空套件');
    expect(markdown).toContain('暂无奖励明细');
  });

  it('配置 expected.customCheck 时自动纳入默认评估规则并生效', async () => {
    const cases: EvalCase[] = [
      {
        id: 'case-custom',
        title: '自定义规则校验',
        input: '检查 JSON 格式',
        expected: {
          mustInclude: ['42'],
          expectedTools: ['double'],
          customCheck: (traj) => ({
            score: traj.finalAnswer.includes('42') ? 0.5 : 0,
            reason: '命中自定义领域校验（半分解）',
          }),
        },
      },
    ];

    const report = await runEvalSuite({
      suiteName: '自定义规则套件',
      cases,
      passThreshold: 0.8,
      runCase: async () => makeTrajectory(),
    });

    const result = report.results[0]!;
    const customBreakdown = result.reward.breakdowns.find((b) => b.name === 'custom-check');
    expect(customBreakdown).toBeDefined();
    expect(customBreakdown?.score).toBe(0.5);
    expect(customBreakdown?.reason).toContain('自定义领域校验');
    // 默认 4 项满分 (1.0) + customCheck (0.25 * 0.5) 归一化：1.125 / 1.25 = 0.9
    expect(result.reward.totalScore).toBeCloseTo(0.9);
    expect(result.passed).toBe(true);
  });
});
