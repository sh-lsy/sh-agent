import { describe, expect, it, vi } from 'vitest';
import type { AgentTrajectory } from '@infra/types.js';
import type { AppEvent, CompleteFn } from '../types.js';
import { createStarterAgent, runStarterDemo } from './starter.js';

function eventsOfType<T extends AppEvent['type']>(
  events: AppEvent[],
  type: T
): Extract<AppEvent, { type: T }>[] {
  return events.filter((event): event is Extract<AppEvent, { type: T }> => event.type === type);
}

describe('起步模板离线默认运行', () => {
  it('零网络跑通 ReAct 循环，调用两个示例工具并返回标准 StarterResult', async () => {
    const result = await runStarterDemo('帮我核对上线前检查项，并估算这次调用的 Token 成本');

    expect(result.ok).toBe(true);
    expect(result.error).toBeUndefined();
    expect(result.starterId).toBe('capstone-starter');
    expect(result.name).toBe('上线小助手');
    expect(result.output).toContain('上线检查项');
    expect(result.output).toContain('Token 成本');
    expect(result.output).toContain('密钥与配置检查');

    const events = result.events ?? [];
    const toolCalls = eventsOfType(events, 'tool_call');
    expect(toolCalls.map((event) => event.tool)).toEqual(['lookup_checklist', 'estimate_budget']);

    const toolResults = eventsOfType(events, 'tool_result');
    expect(toolResults).toHaveLength(2);
    expect(toolResults.every((event) => event.ok)).toBe(true);

    const checklistOutput = JSON.parse(
      toolResults.find((event) => event.tool === 'lookup_checklist')?.output ?? '{}'
    ) as { count: number; items: Array<{ title: string }> };
    expect(checklistOutput.count).toBeGreaterThan(0);
    expect(checklistOutput.items.length).toBeGreaterThan(0);

    const budgetOutput = JSON.parse(
      toolResults.find((event) => event.tool === 'estimate_budget')?.output ?? '{}'
    ) as { totalTokens: number; estimatedCost: number; currency: string };
    expect(budgetOutput.totalTokens).toBe(3000);
    expect(budgetOutput.estimatedCost).toBeGreaterThan(0);
    expect(budgetOutput.currency).toBe('CNY');

    const finalAnswers = eventsOfType(events, 'final_answer');
    expect(finalAnswers).toHaveLength(1);
    expect(finalAnswers[0]?.content).toBe(result.output);

    // 上下文守卫必须真的挂进内核，事件流里能看到它的钩子追踪
    expect(
      events.some(
        (event) => event.type === 'hook_trace' && event.plugin === 'context-guard'
      )
    ).toBe(true);
  });

  it('自定义 StarterConfig 生效：工具白名单、阶段参数与预算参数都被采纳', async () => {
    const result = await runStarterDemo('帮我复盘上线后的核心指标', {
      id: 'custom-starter',
      name: '发布复盘助手',
      description: '只关注上线后阶段的定制模板',
      category: 'custom',
      mode: 'offline',
      model: 'fast',
      systemPrompt: '你是发布复盘助手，只关注上线后的检查项与成本。',
      tools: ['lookup_checklist', 'estimate_budget'],
      params: {
        stage: 'postlaunch',
        promptTokens: 1000,
        completionTokens: 500,
        modelCalls: 3,
      },
    });

    expect(result.ok).toBe(true);
    expect(result.starterId).toBe('custom-starter');
    expect(result.name).toBe('发布复盘助手');
    expect(result.data?.mode).toBe('offline');
    expect(result.data?.tools).toEqual(['lookup_checklist', 'estimate_budget']);
    expect(result.data?.params).toMatchObject({
      stage: 'postlaunch',
      promptTokens: 1000,
      completionTokens: 500,
      modelCalls: 3,
    });

    const events = result.events ?? [];
    const toolResults = eventsOfType(events, 'tool_result');
    expect(toolResults).toHaveLength(2);

    const checklistOutput = JSON.parse(
      toolResults.find((event) => event.tool === 'lookup_checklist')?.output ?? '{}'
    ) as { stage: string; items: Array<{ stage: string; title: string }> };
    expect(checklistOutput.stage).toBe('postlaunch');
    expect(checklistOutput.items.length).toBeGreaterThan(0);
    expect(checklistOutput.items.every((item) => item.stage === 'postlaunch')).toBe(true);
    expect(checklistOutput.items.map((item) => item.title)).toContain('核心指标巡检');
    expect(result.output).toContain('核心指标巡检');
    expect(result.output).not.toContain('密钥与配置检查');

    const budgetOutput = JSON.parse(
      toolResults.find((event) => event.tool === 'estimate_budget')?.output ?? '{}'
    ) as { totalTokens: number; estimatedCost: number };
    expect(budgetOutput.totalTokens).toBe(4500);
    expect(budgetOutput.estimatedCost).toBeCloseTo(0.018, 6);
    expect(result.output).toContain('4500 Token');
  });

  it('createStarterAgent 支持工具白名单与自定义上下文预算，live 模式复用传入 complete', async () => {
    const agent = createStarterAgent(
      { name: '仅估算助手', tools: ['estimate_budget'], mode: 'offline' },
      { maxContextTokens: 2048 }
    );
    expect(agent.name).toBe('仅估算助手');
    expect(agent.tools.list().map((tool) => tool.name)).toEqual(['estimate_budget']);

    const collected = await agent.collect('估算这次调用的 Token 成本');
    expect(collected.answer).toContain('Token 成本');
    expect(collected.usage.modelCalls).toBe(2);
    expect(collected.usage.totalTokens).toBeGreaterThan(0);
    const agentCalls = eventsOfType(collected.events, 'tool_call');
    expect(agentCalls.map((event) => event.tool)).toEqual(['estimate_budget']);
    expect(
      collected.events.some(
        (event) => event.type === 'hook_trace' && event.plugin === 'context-guard'
      )
    ).toBe(true);

    const completeMock = vi.fn(async () => ({
      id: 'chatcmpl-live',
      object: 'chat.completion' as const,
      created: 0,
      model: 'live-model',
      choices: [
        {
          index: 0,
          message: { role: 'assistant' as const, content: '这是来自 live 模型的回答。' },
          finish_reason: 'stop' as const,
          logprobs: null,
        },
      ],
      usage: { prompt_tokens: 20, completion_tokens: 10, total_tokens: 30 },
    }));
    const liveResult = await runStarterDemo(
      '你好',
      { mode: 'live' },
      { complete: completeMock as unknown as CompleteFn }
    );
    expect(completeMock).toHaveBeenCalledTimes(1);
    expect(liveResult.ok).toBe(true);
    expect(liveResult.output).toContain('live 模型');
    expect(liveResult.usage).toMatchObject({
      promptTokens: 20,
      completionTokens: 10,
      totalTokens: 30,
      modelCalls: 1,
    });

    const failed = await runStarterDemo('你好', { mode: 'live' });
    expect(failed.ok).toBe(false);
    expect(failed.error).toContain('live 模式');
  });
});

describe('起步模板轨迹与用量统计', () => {
  it('trajectoryFromEvents 生成非空步骤，usage 与事件流用量对账一致', async () => {
    const result = await runStarterDemo('检查上线前事项并估算成本');
    const events = result.events ?? [];
    const trajectory = result.data?.trajectory as AgentTrajectory | undefined;

    expect(trajectory).toBeDefined();
    expect(trajectory?.succeeded).toBe(true);
    expect(trajectory?.input).toBe('检查上线前事项并估算成本');
    expect(trajectory?.steps.length).toBeGreaterThanOrEqual(5);

    const stepKinds = trajectory?.steps.map((step) => step.kind) ?? [];
    expect(stepKinds.filter((kind) => kind === 'tool_call')).toHaveLength(2);
    expect(stepKinds.filter((kind) => kind === 'tool_result')).toHaveLength(2);
    expect(stepKinds.filter((kind) => kind === 'answer')).toHaveLength(1);
    expect(
      trajectory?.steps
        .filter((step) => step.kind === 'tool_result')
        .every((step) => step.ok === true)
    ).toBe(true);
    expect(trajectory?.finalAnswer).toBe(result.output);

    expect(result.usage).toBeDefined();
    expect(result.usage?.modelCalls).toBe(3);
    expect(result.usage?.totalTokens).toBeGreaterThan(0);
    expect(result.usage?.promptTokens).toBeGreaterThan(0);
    expect(result.usage?.completionTokens).toBeGreaterThan(0);
    expect(trajectory?.usage).toEqual(result.usage);
    expect(trajectory?.durationMs).toBe(result.durationMs);
    expect(result.durationMs).toBeGreaterThanOrEqual(0);

    const usageEvents = eventsOfType(events, 'usage');
    expect(usageEvents).toHaveLength(result.usage?.modelCalls ?? 0);
    expect(usageEvents.reduce((sum, event) => sum + event.totalTokens, 0)).toBe(
      result.usage?.totalTokens
    );
  });
});
