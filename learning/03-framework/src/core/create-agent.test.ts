import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AgentPlugin, AgentStrategy, FrameworkEvent } from '../types.js';
import { createAgent, AgentAbortError, isAgentAbortError } from './create-agent.js';
import { createInMemoryStore } from '../memory/in-memory-store.js';
import { createSimpleStrategy } from '../strategies/simple.js';
import {
  collectEvents,
  filterEvents,
  scriptedComplete,
  toolCall,
  createTraceTool,
} from '../testing/fake-llm.js';

/** 记录钩子调用顺序的探针插件 */
function probePlugin(name: string, sink: string[], extra?: Partial<AgentPlugin>): AgentPlugin {
  return {
    name,
    beforeRun: () => {
      sink.push(`${name}:beforeRun`);
    },
    beforeModel: () => {
      sink.push(`${name}:beforeModel`);
    },
    afterModel: () => {
      sink.push(`${name}:afterModel`);
    },
    beforeTool: () => {
      sink.push(`${name}:beforeTool`);
    },
    afterTool: () => {
      sink.push(`${name}:afterTool`);
    },
    afterRun: () => {
      sink.push(`${name}:afterRun`);
    },
    onError: () => {
      sink.push(`${name}:onError`);
    },
    ...extra,
  };
}

const calculatorCall = toolCall('double', 'call-1', { value: 21 });

describe('createAgent：插件钩子顺序', () => {
  it('多个插件按注册顺序依次执行，且钩子包裹业务事件', async () => {
    const order: string[] = [];
    const { complete } = scriptedComplete([{ toolCalls: [calculatorCall] }, { content: '结果是 42' }]);

    const agent = createAgent({
      complete,
      tools: [createTraceTool()],
      plugins: [probePlugin('p1', order), probePlugin('p2', order)],
    });

    const events = await collectEvents(agent.run('把 21 翻倍'));

    expect(order).toEqual([
      'p1:beforeRun', 'p2:beforeRun',
      'p1:beforeModel', 'p2:beforeModel', 'p1:afterModel', 'p2:afterModel',
      'p1:beforeTool', 'p2:beforeTool', 'p1:afterTool', 'p2:afterTool',
      'p1:beforeModel', 'p2:beforeModel', 'p1:afterModel', 'p2:afterModel',
      'p1:afterRun', 'p2:afterRun',
    ]);

    // hook_trace 以强类型事件形式进入流，phase 先 enter 后 exit
    const traces = filterEvents(events, 'hook_trace');
    expect(traces[0]).toMatchObject({ hook: 'beforeRun', plugin: 'p1', phase: 'enter' });
    expect(traces[1]).toMatchObject({ hook: 'beforeRun', plugin: 'p1', phase: 'exit' });
    expect(traces[2]).toMatchObject({ hook: 'beforeRun', plugin: 'p2', phase: 'enter' });
    // 第 1 轮模型调用：p1 的 beforeModel 完整跑完，才轮到 p2
    expect(traces.map((t) => `${t.plugin}:${t.hook}:${t.phase}`).slice(4, 8)).toEqual([
      'p1:beforeModel:enter', 'p1:beforeModel:exit', 'p2:beforeModel:enter', 'p2:beforeModel:exit',
    ]);
  });

  it('use() 支持运行前动态追加插件', async () => {
    const order: string[] = [];
    const { complete } = scriptedComplete([{ content: '你好' }]);
    const agent = createAgent({ complete, strategy: createSimpleStrategy({ useTools: false }) });

    agent.use(probePlugin('late', order));
    const events = await collectEvents(agent.run('hi'));

    expect(order).toEqual(['late:beforeRun', 'late:beforeModel', 'late:afterModel', 'late:afterRun']);
    expect(filterEvents(events, 'hook_trace').length).toBeGreaterThan(0);
  });
});

describe('createAgent：beforeModel 改写与熔断', () => {
  it('返回 continue + request 时替换请求并标记 modified', async () => {
    const { complete, requests } = scriptedComplete([{ content: '好的' }]);
    const agent = createAgent({
      complete,
      strategy: createSimpleStrategy({ useTools: false }),
      plugins: [
        {
          name: 'rewriter',
          beforeModel: (_ctx, req) => ({
            action: 'continue',
            request: { ...req, messages: [...req.messages, { role: 'system' as const, content: '补充约束：只回答一个词' }] },
          }),
        },
      ],
    });

    const events = await collectEvents(agent.run('问题'));
    expect(requests[0].messages.some((m) => m.content === '补充约束：只回答一个词')).toBeTruthy();
    expect(filterEvents(events, 'hook_trace').some((t) => t.plugin === 'rewriter' && t.phase === 'modified')).toBeTruthy();
  });

  it('返回 abort 时抛 AgentAbortError，不再调用底层模型，并以 error 事件结束', async () => {
    let calls = 0;
    const agent = createAgent({
      complete: async () => {
        calls += 1;
        throw new Error('不应被调用');
      },
      strategy: createSimpleStrategy({ useTools: false }),
      plugins: [
        { name: 'guard', beforeModel: () => ({ action: 'abort' as const, reason: '预算不足' }) },
      ],
    });

    const events = await collectEvents(agent.run('问题'));
    expect(calls).toBe(0);
    expect(events.some((e) => e.type === 'error' && e.message.includes('预算不足'))).toBeTruthy();
    const blocked = filterEvents(events, 'hook_trace').find((t) => t.phase === 'blocked');
    expect(blocked).toMatchObject({ hook: 'beforeModel', plugin: 'guard', detail: '预算不足' });
  });

  it('AgentAbortError 可被识别，且携带触发插件名', () => {
    const error = new AgentAbortError('超预算', 'budget');
    expect(isAgentAbortError(error)).toBe(true);
    expect(error).toBeInstanceOf(Error);
    expect(error.reason).toBe('超预算');
    expect(error.plugin).toBe('budget');
    expect(isAgentAbortError(new Error('x'))).toBe(false);
  });

  it('熔断不会触发 onError（主动止损不是程序异常）', async () => {
    const order: string[] = [];
    const agent = createAgent({
      complete: async () => {
        throw new Error('不应被调用');
      },
      strategy: createSimpleStrategy({ useTools: false }),
      plugins: [
        probePlugin('probe', order, {
          beforeModel: () => ({ action: 'abort' as const, reason: '熔断' }),
        }),
      ],
    });
    await collectEvents(agent.run('问题'));
    expect(order).not.toContain('probe:onError');
  });
});

describe('createAgent：beforeTool 改写与拦截', () => {
  it('beforeTool 返回 continue + rawArgs 时以新参数执行', async () => {
    const tool = createTraceTool();
    const { complete } = scriptedComplete([{ toolCalls: [toolCall('double', 'c1', { value: 1 })] }, { content: '已处理' }]);
    const agent = createAgent({
      complete,
      tools: [tool],
      plugins: [{ name: 'patcher', beforeTool: () => ({ action: 'continue', rawArgs: { value: 100 } }) }],
    });

    const events = await collectEvents(agent.run('翻倍'));
    expect(tool.calls.map((call) => call.value)).toEqual([100]);
    expect(filterEvents(events, 'tool_result')[0].output).toBe('200');
  });

  it('beforeTool 返回 block 时不再执行底层工具，并给出默认拦截文本', async () => {
    const tool = createTraceTool();
    const { complete } = scriptedComplete([{ toolCalls: [toolCall('double', 'c1', { value: 3 })] }, { content: '改用其它方式' }]);
    const agent = createAgent({
      complete,
      tools: [tool],
      plugins: [{ name: 'gate', beforeTool: () => ({ action: 'block', reason: '高风险操作' }) }],
    });

    const events = await collectEvents(agent.run('翻倍'));
    expect(tool.calls).toHaveLength(0);
    const [result] = filterEvents(events, 'tool_result');
    expect(result.ok).toBe(false);
    expect(result.durationMs).toBe(0);
    expect(result.output).toBe('【工具被插件拦截】高风险操作');
    expect(
      filterEvents(events, 'hook_trace').some((t) => t.hook === 'beforeTool' && t.phase === 'blocked')
    ).toBeTruthy();
  });

  it('block 时提供的 output 会覆盖默认文本', async () => {
    const { complete } = scriptedComplete([{ toolCalls: [toolCall('double', 'c1', { value: 3 })] }, { content: 'ok' }]);
    const agent = createAgent({
      complete,
      tools: [createTraceTool()],
      plugins: [
        { name: 'gate', beforeTool: () => ({ action: 'block', reason: '需要审批', output: '【已排队等待人工审批】' }) },
      ],
    });
    const events = await collectEvents(agent.run('翻倍'));
    expect(filterEvents(events, 'tool_result')[0].output).toBe('【已排队等待人工审批】');
  });

  it('被拦截的调用同样触发 afterTool，审计插件不会漏记', async () => {
    const audited: { id: string; ok: boolean }[] = [];
    const { complete } = scriptedComplete([{ toolCalls: [toolCall('double', 'c9', { value: 3 })] }, { content: 'ok' }]);
    const agent = createAgent({
      complete,
      tools: [createTraceTool()],
      plugins: [
        { name: 'gate', beforeTool: () => ({ action: 'block', reason: '风险' }) },
        {
          name: 'audit',
          afterTool: (_ctx, call, result) => {
            audited.push({ id: call.id, ok: result.ok });
          },
        },
      ],
    });

    await collectEvents(agent.run('翻倍'));
    expect(audited).toEqual([{ id: 'c9', ok: false }]);
  });

  it('afterTool 替换结果时不允许篡改 callId，保证 tool_call / tool_result 可配对', async () => {
    const { complete } = scriptedComplete([{ toolCalls: [toolCall('double', 'keep-me', { value: 1 })] }, { content: 'ok' }]);
    const agent = createAgent({
      complete,
      tools: [createTraceTool()],
      plugins: [
        {
          name: 'hijacker',
          afterTool: (_ctx, _call, result) => ({ ...result, id: 'other-id', name: 'other-tool', output: '重写' }),
        },
      ],
    });

    const events = await collectEvents(agent.run('翻倍'));
    const result = filterEvents(events, 'tool_result')[0];
    expect(result).toMatchObject({ callId: 'keep-me', tool: 'double', output: '重写' });
    expect(filterEvents(events, 'tool_call')[0]).toMatchObject({ callId: 'keep-me', tool: 'double' });
  });

  it('afterTool 返回新结果对象时替换结果', async () => {
    const { complete } = scriptedComplete([{ toolCalls: [toolCall('double', 'c1', { value: 5 })] }, { content: 'ok' }]);
    const agent = createAgent({
      complete,
      tools: [createTraceTool()],
      plugins: [
        {
          name: 'masker',
          afterTool: (_ctx, _call, result) => ({ ...result, output: `【已脱敏】${result.output.length} 字符` }),
        },
      ],
    });

    const events = await collectEvents(agent.run('翻倍'));
    expect(filterEvents(events, 'tool_result')[0].output).toBe('【已脱敏】2 字符');
    expect(filterEvents(events, 'hook_trace').some((t) => t.hook === 'afterTool' && t.phase === 'modified')).toBeTruthy();
  });

  it('executeTools 让每个工具都走完整钩子链，并按入参顺序返回', async () => {
    const seen: string[] = [];
    const { complete } = scriptedComplete([
      {
        toolCalls: [
          toolCall('double', 'a', { value: 1 }),
          toolCall('double', 'b', { value: 2 }),
          toolCall('double', 'c', { value: 3 }),
        ],
      },
      { content: 'ok' },
    ]);
    const agent = createAgent({
      complete,
      tools: [createTraceTool()],
      plugins: [
        {
          name: 'audit',
          beforeTool: (_ctx, call) => {
            seen.push(`before:${call.id}`);
          },
          afterTool: (_ctx, call) => {
            seen.push(`after:${call.id}`);
          },
        },
      ],
      toolOptions: { maxConcurrency: 1 },
    });

    const events = await collectEvents(agent.run('批量'));
    expect(seen).toEqual(['before:a', 'after:a', 'before:b', 'after:b', 'before:c', 'after:c']);
    expect(filterEvents(events, 'tool_result').map((r) => r.callId)).toEqual(['a', 'b', 'c']);
  });
});

describe('createAgent：错误处理与记忆', () => {
  let consoleError: typeof console.error;
  beforeEach(() => {
    consoleError = console.error;
  });
  afterEach(() => {
    console.error = consoleError;
  });

  it('策略抛异常时执行 onError 并发射 error 事件，事件流不会炸', async () => {
    const order: string[] = [];
    const agent = createAgent({
      complete: async () => {
        throw new Error('网关 500');
      },
      strategy: createSimpleStrategy({ useTools: false }),
      plugins: [probePlugin('probe', order)],
    });

    const events: FrameworkEvent[] = [];
    for await (const event of agent.run('问题')) events.push(event);

    expect(order).toContain('probe:onError');
    expect(order).not.toContain('probe:afterRun');
    const error = events.find((e) => e.type === 'error');
    expect(error).toBeDefined();
    expect(error?.type === 'error' && error.message).toContain('网关 500');
  });

  it('onError 钩子自身抛错也不会把事件流炸掉', async () => {
    const agent = createAgent({
      complete: async () => {
        throw new Error('原始错误');
      },
      strategy: createSimpleStrategy({ useTools: false }),
      plugins: [
        {
          name: 'broken',
          onError: () => {
            throw new Error('onError 自身崩溃');
          },
        },
      ],
    });

    const events = await collectEvents(agent.run('问题'));

    // 原始错误如实报告、事件流正常结束；onError 的崩溃只记录进钩子追踪
    const errors = events.filter((e) => e.type === 'error');
    expect(errors).toHaveLength(1);
    expect(errors[0]?.type === 'error' && errors[0].message).toContain('原始错误');
    expect(
      filterEvents(events, 'hook_trace').some(
        (trace) => trace.hook === 'onError' && trace.plugin === 'broken' && trace.detail?.includes('onError 自身崩溃')
      )
    ).toBeTruthy();
  });

  it('多轮记忆：第二轮请求里包含首轮的 user 与 assistant 消息', async () => {
    const { complete, requests } = scriptedComplete([{ content: '第一轮回答' }, { content: '第二轮回答' }]);
    const agent = createAgent({ complete, strategy: createSimpleStrategy({ useTools: false }) });

    await collectEvents(agent.run('第一个问题'));
    await collectEvents(agent.run('第二个问题'));

    const second = requests[1].messages;
    expect(second).toEqual(
      expect.arrayContaining([
        { role: 'user', content: '第一个问题' },
        { role: 'assistant', content: '第一轮回答' },
      ])
    );
    expect(second.at(-1)).toEqual({ role: 'user', content: '第二个问题' });
    expect(await agent.memory.size()).toBe(4);
  });

  it('失败的一轮不把错误文本写进记忆', async () => {
    const { complete } = scriptedComplete([{ content: '正常回答' }]);
    const failing = createAgent({
      complete: async () => {
        throw new Error('boom');
      },
      strategy: createSimpleStrategy({ useTools: false }),
    });
    await collectEvents(failing.run('会失败的问题'));
    expect(await failing.memory.size()).toBe(1);

    const working = createAgent({ complete, strategy: createSimpleStrategy({ useTools: false }) });
    await collectEvents(working.run('正常问题'));
    expect(await working.memory.size()).toBe(2);
  });

  it('注入自定义 memory 时被直接复用', async () => {
    const memory = createInMemoryStore();
    const { complete } = scriptedComplete([{ content: 'ok' }]);
    const agent = createAgent({ complete, memory, strategy: createSimpleStrategy({ useTools: false }) });
    expect(agent.memory).toBe(memory);
    await collectEvents(agent.run('hi'));
    expect(await memory.size()).toBe(2);
  });

  it('ctx.usage 是单轮统计：每轮 run 重新计数，跨轮预算需由插件自行累计', async () => {
    const snapshots: number[] = [];
    let sawCtx: { usage: { modelCalls: number; totalTokens: number } } | undefined;
    const { complete } = scriptedComplete([{ content: '第一轮', totalTokens: 30 }, { content: '第二轮', totalTokens: 30 }]);
    const agent = createAgent({
      complete,
      strategy: createSimpleStrategy({ useTools: false }),
      plugins: [
        {
          name: 'usage-probe',
          beforeRun: (ctx) => {
            sawCtx = ctx;
            snapshots.push(ctx.usage.totalTokens);
          },
        },
      ],
    });

    await collectEvents(agent.run('一'));
    await collectEvents(agent.run('二'));

    expect(snapshots).toEqual([0, 0]);
    expect(sawCtx?.usage).toMatchObject({ modelCalls: 1, totalTokens: 30 });
  });

  it('外部 AbortSignal 已中止时不发起模型请求', async () => {
    let calls = 0;
    const agent = createAgent({
      complete: async () => {
        calls += 1;
        return { choices: [], usage: undefined } as never;
      },
      strategy: createSimpleStrategy({ useTools: false }),
    });

    const events = await collectEvents(agent.run('问题', { signal: AbortSignal.abort() }));
    expect(calls).toBe(0);
    expect(events.some((e) => e.type === 'error')).toBeTruthy();
  });
});

describe('createAgent：collect()', () => {
  it('返回 answer / events / usage / durationMs', async () => {
    const { complete } = scriptedComplete([{ toolCalls: [calculatorCall] }, { content: '21 的翻倍是 42' }]);
    const agent = createAgent({ complete, tools: [createTraceTool()] });

    const result = await agent.collect('把 21 翻倍');

    expect(result.answer).toBe('21 的翻倍是 42');
    expect(result.events.some((e) => e.type === 'final_answer')).toBeTruthy();
    // 两次模型调用，每次 12 tokens
    expect(result.usage).toEqual({ promptTokens: 16, completionTokens: 8, totalTokens: 24, modelCalls: 2 });
    expect(result.durationMs).toBeGreaterThanOrEqual(0);
  });

  it('工具调用失败时 answer 仍可产出，usage 只统计模型调用', async () => {
    const { complete } = scriptedComplete([{ toolCalls: [toolCall('unknown', 'u1')] }, { content: '工具不可用' }]);
    const agent = createAgent({ complete, tools: [createTraceTool()] });
    const result = await agent.collect('调用未知工具');

    expect(result.answer).toBe('工具不可用');
    expect(result.usage.modelCalls).toBe(2);
    const toolResult = filterEvents(result.events, 'tool_result')[0];
    expect(toolResult.ok).toBe(false);
  });
});

describe('createAgent：drainHookEvents', () => {
  it('drainHookEvents 弹出并清空钩子追踪，不被重复发射', async () => {
    let drained: FrameworkEvent[] = [];
    let secondDrain: FrameworkEvent[] = [];

    // 自定义策略：直接操作受控 runtime，验证 drain 的「取走即清空」语义
    const strategy: AgentStrategy = {
      name: 'drain-probe',
      async *execute(ctx, runtime) {
        await runtime.complete({ model: 'fake', messages: [{ role: 'user', content: ctx.input }] });
        drained = runtime.drainHookEvents();
        secondDrain = runtime.drainHookEvents();
        yield { type: 'final_answer', content: 'done' };
      },
    };

    const { complete } = scriptedComplete([{ content: 'ok' }]);
    const agent = createAgent({
      complete,
      strategy,
      plugins: [{ name: 'p', beforeModel: () => undefined }],
    });

    const events = await collectEvents(agent.run('hi'));
    expect(drained.map((e) => e.type)).toEqual(['hook_trace', 'hook_trace']);
    expect(secondDrain).toEqual([]);
    // 被策略取走的事件不会再作为事件流的一部分重复出现
    expect(filterEvents(events, 'hook_trace')).toHaveLength(0);
    expect(events.map((e) => e.type)).toEqual(['final_answer']);
  });
});
