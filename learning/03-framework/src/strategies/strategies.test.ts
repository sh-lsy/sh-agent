import { describe, expect, it } from 'vitest';
import { createAgent } from '../core/create-agent.js';
import { createSimpleStrategy } from './simple.js';
import { createReactStrategy } from './react.js';
import { createPlanAndSolveStrategy } from './plan-and-solve.js';
import { createReflectionStrategy } from './reflection.js';
import {
  collectEvents,
  filterEvents,
  findEvent,
  lastUserText,
  scriptedComplete,
  createTraceTool,
  toolCall,
} from '../testing/fake-llm.js';

const planJson = (steps: string[]) => JSON.stringify({ steps: steps.map((task) => ({ task })) });
const critiqueJson = (passed: boolean, issues: string[] = [], suggestions: string[] = []) =>
  JSON.stringify({ passed, issues, suggestions });

// ==============================================================================
// Simple
// ==============================================================================

describe('Simple 策略', () => {
  it('无需工具时一次直答', async () => {
    const { complete, requests } = scriptedComplete([{ content: '直接回答' }]);
    const agent = createAgent({ complete, strategy: createSimpleStrategy(), tools: [createTraceTool()] });
    const events = await collectEvents(agent.run('你好'));

    expect(requests).toHaveLength(1);
    expect(requests[0].tools).toBeDefined();
    expect(findEvent(events, 'final_answer')?.content).toBe('直接回答');
  });

  it('需要工具时最多执行一轮，汇总阶段不再暴露 tools', async () => {
    const tool = createTraceTool();
    const { complete, requests } = scriptedComplete([
      { content: '我算一下', toolCalls: [toolCall('double', 'c1', { value: 4 })] },
      { content: '结果是 8' },
    ]);
    const agent = createAgent({ complete, strategy: createSimpleStrategy(), tools: [tool] });
    const events = await collectEvents(agent.run('4 的两倍'));

    expect(tool.calls).toHaveLength(1);
    expect(requests).toHaveLength(2);
    expect(requests[1].tools).toBeUndefined();
    expect(requests[1].messages.some((m) => m.role === 'tool' && m.content === '8')).toBeTruthy();
    expect(filterEvents(events, 'round_start').map((e) => e.round)).toEqual([1, 2]);
    expect(findEvent(events, 'final_answer')?.content).toBe('结果是 8');
  });

  it('模型在汇总阶段仍请求工具时被忽略，并给出说明', async () => {
    const tool = createTraceTool();
    const { complete } = scriptedComplete([
      { toolCalls: [toolCall('double', 'c1', { value: 1 })] },
      { content: '再算一次', toolCalls: [toolCall('double', 'c2', { value: 2 })] },
    ]);
    const agent = createAgent({ complete, strategy: createSimpleStrategy(), tools: [tool] });
    const events = await collectEvents(agent.run('翻倍'));

    expect(tool.calls).toHaveLength(1);
    expect(findEvent(events, 'final_answer')?.content).toBe('再算一次');
    expect(events.some((e) => e.type === 'thought' && e.content.includes('只允许一轮工具调用'))).toBeTruthy();
  });

  it('未注册任何工具时不传 tools 字段', async () => {
    const { complete, requests } = scriptedComplete([{ content: 'ok' }]);
    const agent = createAgent({ complete, strategy: createSimpleStrategy() });
    await collectEvents(agent.run('hi'));
    expect(requests[0].tools).toBeUndefined();
  });
});

// ==============================================================================
// ReAct
// ==============================================================================

describe('ReAct 策略：停止条件一 —— 无 tool_calls', () => {
  it('工具调用后模型直接给出最终答案', async () => {
    const { complete } = scriptedComplete([
      { toolCalls: [toolCall('double', 'c1', { value: 6 })] },
      { content: '答案是 12' },
    ]);
    const agent = createAgent({ complete, tools: [createTraceTool()], strategy: createReactStrategy() });
    const events = await collectEvents(agent.run('6 的两倍'));

    expect(findEvent(events, 'final_answer')?.content).toBe('答案是 12');
    expect(findEvent(events, 'tool_result')?.output).toBe('12');
  });
});

describe('ReAct 策略：停止条件二 —— maxRounds 上限', () => {
  it('达到轮数上限仍未收敛即终止，调用次数等于 maxRounds', async () => {
    // 每轮参数都变：指纹不同，因此无进展检测不会抢先触发
    const { complete, requests } = scriptedComplete([
      { toolCalls: [toolCall('double', 'r1', { value: 1 })] },
      { toolCalls: [toolCall('double', 'r2', { value: 2 })] },
      { toolCalls: [toolCall('double', 'r3', { value: 3 })] },
    ]);
    const agent = createAgent({ complete, tools: [createTraceTool()], strategy: createReactStrategy({ maxRounds: 2 }) });
    const events = await collectEvents(agent.run('不断尝试'));

    expect(requests).toHaveLength(2);
    const last = events.at(-1);
    expect(last?.type).toBe('error');
    expect(last?.type === 'error' && last.message).toContain('最大轮数');
  });
});

describe('ReAct 策略：停止条件三 —— 连续无进展', () => {
  it('默认 maxStagnantRounds=2：连续三轮指纹相同即提前止损', async () => {
    const same = { toolCalls: [toolCall('double', 'c1', { value: 3 })] };
    const { complete, requests } = scriptedComplete([same, same, same, { content: '不应到达' }]);
    const agent = createAgent({ complete, tools: [createTraceTool()], strategy: createReactStrategy({ maxRounds: 6 }) });
    const events = await collectEvents(agent.run('卡住'));

    expect(requests).toHaveLength(3);
    const last = events.at(-1);
    expect(last?.type).toBe('error');
    expect(last?.type === 'error' ? last.message : '').toContain('无进展检测');
  });

  it('maxStagnantRounds 可调：设为 3 时多跑一轮才止损', async () => {
    const { complete, requests } = scriptedComplete([{ toolCalls: [toolCall('double', 'c1', { value: 1 })] }]);
    const agent = createAgent({
      complete,
      tools: [createTraceTool()],
      strategy: createReactStrategy({ maxRounds: 10, maxStagnantRounds: 3 }),
    });
    await collectEvents(agent.run('卡住'));
    expect(requests).toHaveLength(4);
  });

  it('maxStagnantRounds=0 关闭检测，只保留轮数上限', async () => {
    const { complete, requests } = scriptedComplete([{ toolCalls: [toolCall('double', 'c1', { value: 1 })] }]);
    const agent = createAgent({
      complete,
      tools: [createTraceTool()],
      strategy: createReactStrategy({ maxRounds: 3, maxStagnantRounds: 0 }),
    });
    const events = await collectEvents(agent.run('卡住'));
    expect(requests).toHaveLength(3);
    expect(events.at(-1)?.type === 'error' && events.at(-1)).toMatchObject({ message: expect.stringContaining('最大轮数') });
  });
});

describe('ReAct 策略：AbortSignal 与事件契约', () => {
  it('中止后不再发起新的计费请求', async () => {
    let calls = 0;
    const agent = createAgent({
      tools: [createTraceTool()],
      strategy: createReactStrategy(),
      complete: async (req) => {
        calls += 1;
        // 模拟「模型调用期间用户断开连接」
        req.signal?.dispatchEvent(new Event('abort'));
        return (await import('../testing/fake-llm.js')).fakeCompletion({
          toolCalls: [toolCall('double', `c${calls}`, { value: calls })],
        });
      },
    });

    const controller = new AbortController();
    const events: Awaited<ReturnType<typeof collectEvents>> = [];
    for await (const event of agent.run('循环', { signal: controller.signal })) {
      events.push(event);
      if (event.type === 'tool_result') controller.abort();
    }

    expect(calls).toBe(1);
    expect(events.at(-1)?.type).toBe('error');
  });

  it('usage 事件逐轮累计，sessionTotalTokens 单调递增', async () => {
    const { complete } = scriptedComplete([
      { toolCalls: [toolCall('double', 'c1', { value: 2 })], totalTokens: 10 },
      { content: '完成', totalTokens: 7 },
    ]);
    const agent = createAgent({ complete, tools: [createTraceTool()], strategy: createReactStrategy() });
    const events = await collectEvents(agent.run('算'));

    expect(filterEvents(events, 'usage').map((u) => u.sessionTotalTokens)).toEqual([10, 17]);
  });
});

// ==============================================================================
// Plan-and-Solve
// ==============================================================================

describe('Plan-and-Solve 策略', () => {
  it('规划 → 逐步执行 → 汇总，事件序列完整', async () => {
    const { complete } = scriptedComplete([
      { content: planJson(['收集数据', '计算结论']) },
      { content: '数据：1, 2' },
      { content: '结论：和为 3' },
      { content: '最终答案：和为 3' },
    ]);
    const agent = createAgent({ complete, strategy: createPlanAndSolveStrategy() });
    const events = await collectEvents(agent.run('求 1+2'));

    expect(events.map((e) => e.type)).toEqual([
      'usage',
      'plan',
      'step_start', 'usage', 'step_result',
      'step_start', 'usage', 'step_result',
      'usage',
      'final_answer',
    ]);
    expect(findEvent(events, 'plan')?.steps).toEqual([{ task: '收集数据' }, { task: '计算结论' }]);
    expect(findEvent(events, 'final_answer')?.content).toBe('最终答案：和为 3');
  });

  it('计划不合法时把错误回灌重试', async () => {
    const { complete, requests } = scriptedComplete([
      { content: '这里没有 JSON' },
      { content: planJson(['唯一一步']) },
      { content: '完成' },
      { content: '最终' },
    ]);
    const agent = createAgent({ complete, strategy: createPlanAndSolveStrategy() });
    const events = await collectEvents(agent.run('任务'));

    expect(requests).toHaveLength(4);
    expect(requests[1].messages.some((m) => typeof m.content === 'string' && m.content.includes('不符合约定'))).toBeTruthy();
    expect(findEvent(events, 'plan')?.steps).toEqual([{ task: '唯一一步' }]);
  });

  it('规划多次失败后以 error 事件结束', async () => {
    const { complete } = scriptedComplete([{ content: '{"steps":[]}' }]);
    const agent = createAgent({ complete, strategy: createPlanAndSolveStrategy({ maxPlanAttempts: 2 }) });
    const events = await collectEvents(agent.run('任务'));

    expect(events.at(-1)?.type).toBe('error');
    expect(events.at(-1)?.type === 'error' && events.at(-1)).toMatchObject({ message: expect.stringContaining('规划失败') });
  });

  it('计划超过 maxSteps 时截断执行', async () => {
    const { complete } = scriptedComplete([
      { content: planJson(['a', 'b', 'c', 'd']) },
      { content: 'done-a' },
      { content: 'done-b' },
      { content: '汇总' },
    ]);
    const agent = createAgent({ complete, strategy: createPlanAndSolveStrategy({ maxSteps: 2 }) });
    const events = await collectEvents(agent.run('任务'));

    expect(findEvent(events, 'plan')?.steps).toHaveLength(2);
    expect(filterEvents(events, 'step_result')).toHaveLength(2);
  });

  it('步骤内可调用工具（maxToolRoundsPerStep）', async () => {
    const tool = createTraceTool();
    const { complete } = scriptedComplete([
      { content: planJson(['计算 21 的两倍']) },
      { toolCalls: [toolCall('double', 's1', { value: 21 })] },
      { content: '计算结果是 42' },
      { content: '答案 42' },
    ]);
    const agent = createAgent({ complete, tools: [tool], strategy: createPlanAndSolveStrategy() });
    const events = await collectEvents(agent.run('任务'));

    expect(tool.calls).toHaveLength(1);
    expect(filterEvents(events, 'tool_result')[0].output).toBe('42');
    expect(findEvent(events, 'step_result')?.output).toBe('计算结果是 42');
  });

  it('plannerRole 影响模型名', async () => {
    const { complete, requests } = scriptedComplete([
      { content: planJson(['一步']) },
      { content: '结果' },
      { content: '最终' },
    ]);
    const agent = createAgent({
      complete,
      strategy: createPlanAndSolveStrategy({ plannerRole: 'reasoning', solverRole: 'fast' }),
    });
    await collectEvents(agent.run('任务'));
    expect(requests[0].model).not.toBe(requests[1].model);
  });

  it('步骤执行上下文包含原始问题与完整计划', async () => {
    const { complete, requests } = scriptedComplete([
      { content: planJson(['第一步']) },
      { content: '结果' },
      { content: '最终' },
    ]);
    const agent = createAgent({ complete, strategy: createPlanAndSolveStrategy() });
    await collectEvents(agent.run('原始问题内容'));
    const stepPrompt = lastUserText(requests[1]);
    expect(stepPrompt).toContain('原始问题内容');
    expect(stepPrompt).toContain('1. 第一步');
  });
});

// ==============================================================================
// Reflection
// ==============================================================================

describe('Reflection 策略', () => {
  it('初稿 → 评审未通过 → 修订 → 评审通过 → 最终答案', async () => {
    const { complete } = scriptedComplete([
      { content: '初稿内容' },
      { content: critiqueJson(false, ['太简短'], ['补充示例']) },
      { content: '修订稿内容' },
      { content: critiqueJson(true) },
    ]);
    const agent = createAgent({ complete, strategy: createReflectionStrategy({ maxIterations: 2 }) });
    const events = await collectEvents(agent.run('写一段说明'));

    expect(events.map((e) => e.type)).toEqual([
      'usage', 'draft',
      'usage', 'critique',
      'usage', 'draft',
      'usage', 'critique',
      'final_answer',
    ]);
    expect(findEvent(events, 'critique')).toMatchObject({ passed: false, issues: ['太简短'] });
    expect(filterEvents(events, 'critique')[1]).toMatchObject({ passed: true, iteration: 2 });
    expect(findEvent(events, 'final_answer')?.content).toBe('修订稿内容');
  });

  it('评审输出不合法时回灌重试', async () => {
    const { complete, requests } = scriptedComplete([
      { content: '初稿' },
      { content: '不是 JSON' },
      { content: critiqueJson(true) },
    ]);
    const agent = createAgent({ complete, strategy: createReflectionStrategy() });
    const events = await collectEvents(agent.run('任务'));

    expect(requests).toHaveLength(3);
    expect(findEvent(events, 'critique')?.passed).toBe(true);
    expect(requests[2].messages.some((m) => typeof m.content === 'string' && m.content.includes('不符合约定'))).toBeTruthy();
  });

  it('Zod 校验跨字段不变量：passed=true 却列出 issues 视为不合法', async () => {
    const { complete } = scriptedComplete([
      { content: '初稿' },
      { content: critiqueJson(true, ['仍有问题']) },
    ]);
    const agent = createAgent({ complete, strategy: createReflectionStrategy({ maxCritiqueAttempts: 1 }) });
    const events = await collectEvents(agent.run('任务'));

    const last = events.at(-1);
    expect(last?.type).toBe('error');
    expect(last?.type === 'error' && last.message).toContain('评审失败');
  });

  it('轮数用尽仍未通过时如实说明，返回最后一版', async () => {
    const { complete } = scriptedComplete([
      { content: '初稿' },
      { content: critiqueJson(false, ['问题仍在']) },
      { content: '第二稿' },
      { content: critiqueJson(false, ['问题仍在']) },
    ]);
    const agent = createAgent({ complete, strategy: createReflectionStrategy({ maxIterations: 2 }) });
    const events = await collectEvents(agent.run('任务'));

    expect(filterEvents(events, 'critique')).toHaveLength(2);
    expect(events.some((e) => e.type === 'thought' && e.content.includes('仍未通过'))).toBeTruthy();
    expect(findEvent(events, 'final_answer')?.content).toBe('第二稿');
  });

  it('criticRole 影响评审调用的模型', async () => {
    const { complete, requests } = scriptedComplete([{ content: '初稿' }, { content: critiqueJson(true) }]);
    const agent = createAgent({ complete, strategy: createReflectionStrategy({ criticRole: 'reasoning' }) });
    await collectEvents(agent.run('任务'));
    expect(requests[0].model).not.toBe(requests[1].model);
  });
});
