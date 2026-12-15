import { describe, expect, it } from 'vitest';
import type { FrameworkEvent } from '../types.js';
import { createAgent } from '../core/create-agent.js';
import { createSimpleStrategy } from '../strategies/simple.js';
import { createReactStrategy } from '../strategies/react.js';
import { createLoggerPlugin, formatLogEntry, summarizeEvent, type LogEntry } from './logger.js';
import { createBudgetGuardPlugin } from './budget-guard.js';
import { createApprovalGatePlugin } from './approval-gate.js';
import {
  collectEvents,
  filterEvents,
  findEvent,
  fakeCompletion,
  scriptedComplete,
  createTraceTool,
  toolCall,
} from '../testing/fake-llm.js';

/** 高危工具：转账（教学演示，不接触真实资金系统） */
function createTransferTool() {
  return createTraceTool('transfer_money', (value) => `已转账 ${value} 元`);
}

/** 静默捕获 stdout / console.log，用于断言「插件默认不污染输出」 */
async function withCapturedOutput<T>(fn: () => Promise<T>): Promise<{ result: T; writes: unknown[] }> {
  const writes: unknown[] = [];
  const originalLog = console.log;
  const originalWrite = process.stdout.write.bind(process.stdout);
  console.log = (...args: unknown[]) => {
    writes.push(args);
  };
  process.stdout.write = ((chunk: unknown) => {
    writes.push(chunk);
    return true;
  }) as typeof process.stdout.write;
  try {
    return { result: await fn(), writes };
  } finally {
    console.log = originalLog;
    process.stdout.write = originalWrite;
  }
}

describe('Logger 插件', () => {
  it('记录 run / model / tool 关键节点，且默认不写 console', async () => {
    const logger = createLoggerPlugin();
    const { complete } = scriptedComplete([{ toolCalls: [toolCall('double', 'c1', { value: 2 })] }, { content: '完成' }]);

    const { writes } = await withCapturedOutput(async () => {
      const agent = createAgent({ complete, tools: [createTraceTool()], plugins: [logger] });
      await collectEvents(agent.run('翻倍'));
    });

    const scopes = logger.getLogs().map((entry) => entry.scope);
    expect(scopes).toContain('run');
    expect(scopes).toContain('model');
    expect(scopes).toContain('tool');
    expect(writes).toHaveLength(0);
  });

  it('onLog 回调逐条推送，序号单调递增，模型耗时被记录', async () => {
    const pushed: LogEntry[] = [];
    const logger = createLoggerPlugin({ onLog: (entry) => pushed.push(entry) });
    const { complete } = scriptedComplete([{ content: '你好' }]);
    const agent = createAgent({ complete, strategy: createSimpleStrategy({ useTools: false }), plugins: [logger] });

    await collectEvents(agent.run('hi'));

    // beforeRun + beforeModel + afterModel + afterRun
    expect(pushed.length).toBe(4);
    expect(pushed.map((entry) => entry.scope)).toEqual(['run', 'model', 'model', 'run']);
    expect(pushed.map((entry) => entry.seq)).toEqual(pushed.map((_, index) => index + 1));
    expect(pushed.some((entry) => entry.scope === 'model' && typeof entry.durationMs === 'number')).toBeTruthy();
    const last = pushed.at(-1);
    expect(last?.scope).toBe('run');
    expect(last?.detail).toMatchObject({ modelCalls: 1, totalTokens: 12 });
  });

  it('失败的工具记为 warn，运行异常记为 error', async () => {
    const logger = createLoggerPlugin();
    const { complete } = scriptedComplete([{ toolCalls: [toolCall('missing', 'm1')] }, { content: 'ok' }]);
    const agent = createAgent({ complete, tools: [createTraceTool()], plugins: [logger] });
    await collectEvents(agent.run('调用未知工具'));

    const toolLog = logger.getLogs().find((entry) => entry.scope === 'tool' && entry.message.includes('失败'));
    expect(toolLog?.level).toBe('warn');
    expect(logger.getLogs().filter((entry) => entry.scope === 'error')).toHaveLength(0);

    logger.clearLogs();
    const crashing = createAgent({
      complete: async () => {
        throw new Error('网络错误');
      },
      strategy: createSimpleStrategy({ useTools: false }),
      plugins: [logger],
    });
    await collectEvents(crashing.run('hi'));
    expect(logger.getLogs().some((entry) => entry.scope === 'error' && entry.level === 'error')).toBeTruthy();
  });

  it('缓冲上限生效：只保留最新的 maxEntries 条', async () => {
    const logger = createLoggerPlugin({ maxEntries: 3 });
    const { complete } = scriptedComplete([{ content: 'ok' }]);
    const agent = createAgent({ complete, strategy: createSimpleStrategy({ useTools: false }), plugins: [logger] });
    await collectEvents(agent.run('hi'));

    expect(logger.getLogs()).toHaveLength(3);
    expect(logger.getLogs().at(-1)?.message).toBe('运行结束');
  });

  it('formatLogEntry / summarizeEvent 输出可读文本', () => {
    const line = formatLogEntry({
      seq: 1,
      timestamp: Date.UTC(2025, 0, 1, 12, 0, 0),
      level: 'warn',
      scope: 'tool',
      message: '工具失败',
      durationMs: 12,
    });
    expect(line).toContain('WARN');
    expect(line).toContain('[tool]');
    expect(line).toContain('(12ms)');
    expect(summarizeEvent({ type: 'handoff', from: 'a', to: 'b' })).toBe('移交 a → b');
  });
});

describe('BudgetGuard 插件', () => {
  it('模型调用次数达到上限后熔断', async () => {
    let calls = 0;
    const agent = createAgent({
      complete: async () => {
        calls += 1;
        return fakeCompletion({ toolCalls: [toolCall('double', `c${calls}`, { value: calls })] });
      },
      tools: [createTraceTool()],
      strategy: createReactStrategy({ maxRounds: 5 }),
      plugins: [createBudgetGuardPlugin({ maxModelCalls: 1 })],
    });

    const events = await collectEvents(agent.run('一直调用工具'));

    expect(calls).toBe(1);
    const error = events.find((event) => event.type === 'error');
    expect(error?.type === 'error' && error.message).toContain('模型调用已达上限');
  });

  it('Token 总量超限后熔断，并在钩子追踪里标记 blocked', async () => {
    let calls = 0;
    const agent = createAgent({
      complete: async () => {
        calls += 1;
        return fakeCompletion({ toolCalls: [toolCall('double', `c${calls}`, { value: calls })], totalTokens: 100 });
      },
      tools: [createTraceTool()],
      strategy: createReactStrategy({ maxRounds: 5 }),
      plugins: [createBudgetGuardPlugin({ maxTotalTokens: 50 })],
    });

    const events = await collectEvents(agent.run('一直调用工具'));

    expect(calls).toBe(1);
    expect(events.some((event) => event.type === 'error' && event.message.includes('Token 预算已用尽'))).toBeTruthy();
    expect(filterEvents(events, 'hook_trace').some((trace) => trace.phase === 'blocked' && trace.plugin === 'budget-guard')).toBe(
      true
    );
  });

  it('未超限时放行', async () => {
    const { complete } = scriptedComplete([{ content: 'ok' }]);
    const agent = createAgent({
      complete,
      strategy: createSimpleStrategy({ useTools: false }),
      plugins: [createBudgetGuardPlugin({ maxModelCalls: 5, maxTotalTokens: 1_000 })],
    });
    const events = await collectEvents(agent.run('hi'));
    expect(findEvent(events, 'final_answer')?.content).toBe('ok');
  });

  it('非法上限在构造时即报错：配置错误不应潜伏到运行期', () => {
    expect(() => createBudgetGuardPlugin({ maxModelCalls: 0 })).toThrow(/maxModelCalls/);
    expect(() => createBudgetGuardPlugin({ maxTotalTokens: -1 })).toThrow(/maxTotalTokens/);
  });

  it('跨轮共享预算：不传 tracker 时每轮从零开始（文档化的边界）', async () => {
    let calls = 0;
    const shared = { promptTokens: 0, completionTokens: 0, totalTokens: 0, modelCalls: 0 };
    const agent = createAgent({
      complete: async () => {
        calls += 1;
        return fakeCompletion({ content: 'ok', totalTokens: 10 });
      },
      strategy: createSimpleStrategy({ useTools: false }),
      plugins: [createBudgetGuardPlugin({ maxModelCalls: 1, tracker: shared })],
    });

    // 第二次运行在共享用量上继续累加，因此会立刻被熔断
    await collectEvents(agent.run('第一次'));
    const second = await collectEvents(agent.run('第二次'));
    expect(calls).toBe(1);
    expect(second.some((event) => event.type === 'error' && event.message.includes('模型调用已达上限'))).toBeTruthy();
    expect(shared).toMatchObject({ modelCalls: 1, totalTokens: 10 });
  });
});

describe('ApprovalGate 插件', () => {
  it('批准时工具正常执行，并发射 approved=true 的审批事件', async () => {
    const tool = createTransferTool();
    let asked = 0;
    const { complete } = scriptedComplete([{ toolCalls: [toolCall('transfer_money', 't1', { value: 10 })] }, { content: 'ok' }]);
    const agent = createAgent({
      complete,
      tools: [tool],
      plugins: [
        createApprovalGatePlugin({
          dangerousTools: ['transfer_money'],
          approve: () => {
            asked += 1;
            return true;
          },
        }),
      ],
    });

    const events = await collectEvents(agent.run('转账 10 元'));
    expect(asked).toBe(1);
    expect(tool.calls).toHaveLength(1);
    expect(filterEvents(events, 'tool_result')[0].ok).toBe(true);
    expect(findEvent(events, 'approval_required')).toMatchObject({ tool: 'transfer_money', approved: true });
  });

  it('拒绝时以 block 拦截：工具不执行，审批事件标记 approved=false', async () => {
    const tool = createTransferTool();
    const { complete } = scriptedComplete([{ toolCalls: [toolCall('transfer_money', 't1', { value: 9999 })] }, { content: 'ok' }]);
    const agent = createAgent({
      complete,
      tools: [tool],
      plugins: [createApprovalGatePlugin({ dangerousTools: ['transfer_money'], approve: () => false })],
    });

    const events = await collectEvents(agent.run('转账 9999 元'));
    expect(tool.calls).toHaveLength(0);
    const result = filterEvents(events, 'tool_result')[0];
    expect(result.ok).toBe(false);
    expect(result.output).toContain('未获得批准');
    expect(findEvent(events, 'approval_required')?.approved).toBe(false);
  });

  it('非高危工具不触发审批', async () => {
    let asked = 0;
    const { complete } = scriptedComplete([{ toolCalls: [toolCall('double', 'd1', { value: 2 })] }, { content: 'ok' }]);
    const agent = createAgent({
      complete,
      tools: [createTraceTool()],
      plugins: [
        createApprovalGatePlugin({
          dangerousTools: ['transfer_money'],
          approve: () => {
            asked += 1;
            return true;
          },
        }),
      ],
    });

    const events = await collectEvents(agent.run('翻倍'));
    expect(asked).toBe(0);
    expect(filterEvents(events, 'approval_required')).toHaveLength(0);
  });

  it('异步审批器可用；审批器抛错视为拒绝（宁可拒绝也不默认执行高危操作）', async () => {
    const tool = createTransferTool();
    const { complete } = scriptedComplete([{ toolCalls: [toolCall('transfer_money', 't1', { value: 5 })] }, { content: 'ok' }]);
    const agent = createAgent({
      complete,
      tools: [tool],
      plugins: [
        createApprovalGatePlugin({
          dangerousTools: ['transfer_money'],
          approve: async () => {
            throw new Error('审批服务不可用');
          },
        }),
      ],
    });

    const events = await collectEvents(agent.run('转账'));
    expect(tool.calls).toHaveLength(0);
    expect(filterEvents(events, 'tool_result')[0].ok).toBe(false);
    expect(findEvent(events, 'approval_required')?.reason).toContain('审批服务不可用');
  });
});

describe('三插件组合联调：Logger + BudgetGuard + ApprovalGate', () => {
  it('一次运行里三者各自生效且互不干扰', async () => {
    const logger = createLoggerPlugin();
    const tool = createTransferTool();
    const blockedAmounts: number[] = [];
    let modelRound = 0;

    const amountOf = (rawArgs: string | Record<string, unknown>) =>
      Number((typeof rawArgs === 'string' ? JSON.parse(rawArgs) : rawArgs).value ?? 0);

    const agent = createAgent({
      tools: [tool],
      strategy: createReactStrategy({ maxRounds: 5 }),
      plugins: [
        logger,
        createBudgetGuardPlugin({ maxModelCalls: 4, maxTotalTokens: 10_000 }),
        createApprovalGatePlugin({
          dangerousTools: ['transfer_money'],
          approve: (call) => {
            const amount = amountOf(call.rawArgs);
            if (amount > 100) {
              blockedAmounts.push(amount);
              return false;
            }
            return true;
          },
        }),
      ],
      complete: async () => {
        modelRound += 1;
        if (modelRound === 1) return fakeCompletion({ toolCalls: [toolCall('transfer_money', 'a1', { value: 10 })] });
        if (modelRound === 2) return fakeCompletion({ toolCalls: [toolCall('transfer_money', 'a2', { value: 500 })] });
        return fakeCompletion({ content: '已处理：一笔放行、一笔被拦截。' });
      },
    });

    const events: FrameworkEvent[] = await collectEvents(agent.run('处理两笔转账'));

    expect(blockedAmounts).toEqual([500]);
    expect(tool.calls.map((call) => call.value)).toEqual([10]);
    expect(filterEvents(events, 'tool_result').map((result) => result.ok)).toEqual([true, false]);
    expect(filterEvents(events, 'approval_required').map((approval) => approval.approved)).toEqual([true, false]);

    const logs = logger.getLogs();
    expect(logs.filter((entry) => entry.scope === 'model')).toHaveLength(6);
    expect(logs.filter((entry) => entry.scope === 'tool' && entry.level === 'warn')).toHaveLength(1);
    expect(logs.at(-1)?.detail).toMatchObject({ modelCalls: 3, totalTokens: 36 });
    expect(findEvent(events, 'final_answer')?.content).toContain('一笔放行');
  });

  it('预算守卫先于模型调用熔断整轮，且熔断不写 error 级日志', async () => {
    const logger = createLoggerPlugin();
    let calls = 0;
    const agent = createAgent({
      tools: [createTraceTool()],
      strategy: createReactStrategy({ maxRounds: 5, maxStagnantRounds: 0 }),
      plugins: [logger, createBudgetGuardPlugin({ maxModelCalls: 1 })],
      complete: async () => {
        calls += 1;
        // 始终请求工具：只有预算守卫能终止这个循环
        return fakeCompletion({ toolCalls: [toolCall('double', `c${calls}`, { value: calls })], totalTokens: 2 });
      },
    });

    const events = await collectEvents(agent.run('一直调用工具'));

    expect(calls).toBe(1);
    expect(events.some((event) => event.type === 'error' && event.message.includes('模型调用已达上限'))).toBeTruthy();
    // 熔断是主动止损，不应污染 error 级日志（否则告警会被大量熔断刷屏）
    expect(logger.getLogs().filter((entry) => entry.scope === 'error')).toHaveLength(0);
  });
});
