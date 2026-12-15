import { describe, expect, it } from 'vitest';
import { GRAPH_END, type LLMRequest, type StateGraphStep } from '../types.js';
import { createStateGraph } from './state-graph.js';
import { runRolePlay } from './role-play.js';
import { runHandoffLoop } from './handoff.js';
import { collectEvents, dynamicComplete, findEvent } from '../testing/fake-llm.js';

async function collectSteps<T>(generator: AsyncGenerator<StateGraphStep<T>>): Promise<StateGraphStep<T>[]> {
  const steps: StateGraphStep<T>[] = [];
  for await (const step of generator) steps.push(step);
  return steps;
}

// ==============================================================================
// StateGraph
// ==============================================================================

interface CounterState {
  count: number;
  log: string[];
}

describe('StateGraph：条件路由', () => {
  it('条件边按状态决定出口，直到 GRAPH_END', async () => {
    const graph = createStateGraph<CounterState>()
      .addNode('increment', (state) => ({ count: state.count + 1, log: [...state.log, `+1→${state.count + 1}`] }))
      .addConditionalEdge('increment', (state) => (state.count >= 3 ? GRAPH_END : 'increment'))
      .setEntryPoint('increment')
      .compile();

    const steps = await collectSteps(graph.run({ count: 0, log: [] }));

    expect(steps.map((s) => s.step)).toEqual([1, 2, 3]);
    expect(steps.map((s) => s.state.count)).toEqual([1, 2, 3]);
    expect(steps.at(-1)?.state.log).toEqual(['+1→1', '+1→2', '+1→3']);
  });

  it('节点返回的局部状态被合并而不是替换', async () => {
    const graph = createStateGraph<CounterState>()
      .addNode('a', () => ({ count: 10 }))
      .addEdge('a', 'b')
      .addNode('b', () => ({ log: ['b'] }))
      .addEdge('b', GRAPH_END)
      .setEntryPoint('a')
      .compile();

    const steps = await collectSteps(graph.run({ count: 0, log: ['start'] }));
    expect(steps.at(-1)?.state).toEqual({ count: 10, log: ['b'] });
  });

  it('支持自定义 reducer（例如数组追加语义）', async () => {
    const graph = createStateGraph<CounterState>()
      .addNode('append', () => ({ log: ['x'] }))
      .addEdge('append', GRAPH_END)
      .setEntryPoint('append')
      .compile({
        reducer: (prev, patch) => ({ ...prev, ...patch, log: [...prev.log, ...(patch.log ?? [])] }),
      });

    const steps = await collectSteps(graph.run({ count: 0, log: ['a', 'b'] }));
    expect(steps[0].state.log).toEqual(['a', 'b', 'x']);
  });
});

describe('StateGraph：步数上限', () => {
  it('超过 maxSteps 时抛出清晰的死循环错误', async () => {
    const graph = createStateGraph<CounterState>()
      .addNode('spin', (state) => ({ count: state.count + 1 }))
      .addEdge('spin', 'spin')
      .setEntryPoint('spin')
      .compile();

    let message = '';
    try {
      await collectSteps(graph.run({ count: 0, log: [] }, { maxSteps: 5 }));
    } catch (err) {
      message = err instanceof Error ? err.message : String(err);
    }
    expect(message).toContain('死循环保护');
    expect(message).toContain('执行 5 步');
  });

  it('默认上限为 20 步', async () => {
    const graph = createStateGraph<CounterState>()
      .addNode('spin', (state) => ({ count: state.count + 1 }))
      .addEdge('spin', 'spin')
      .setEntryPoint('spin')
      .compile();

    let message = '';
    try {
      await collectSteps(graph.run({ count: 0, log: [] }));
    } catch (err) {
      message = err instanceof Error ? err.message : String(err);
    }
    expect(message).toContain('执行 20 步');
  });

  it('恰好 maxSteps 步内到达终点时正常结束', async () => {
    const graph = createStateGraph<CounterState>()
      .addNode('step', (state) => ({ count: state.count + 1 }))
      .addConditionalEdge('step', (state) => (state.count >= 2 ? GRAPH_END : 'step'))
      .setEntryPoint('step')
      .compile();

    const steps = await collectSteps(graph.run({ count: 0, log: [] }, { maxSteps: 2 }));
    expect(steps).toHaveLength(2);
  });
});

describe('StateGraph：编译期校验', () => {
  it('未设置入口点即报错', () => {
    const graph = createStateGraph<CounterState>().addNode('a', () => ({ count: 1 }));
    expect(() => graph.compile()).toThrow(/入口点/);
  });

  it('边指向未注册节点即报错', () => {
    const graph = createStateGraph<CounterState>()
      .addNode('a', () => ({ count: 1 }))
      .addEdge('a', 'ghost')
      .setEntryPoint('a');
    expect(() => graph.compile()).toThrow(/未注册/);
  });

  it('toJSON 描述拓扑，便于调试与文档生成', () => {
    const graph = createStateGraph<CounterState>()
      .addNode('a', () => ({ count: 1 }))
      .addNode('b', () => ({ count: 2 }))
      .addEdge('a', 'b')
      .addEdge('b', GRAPH_END)
      .setEntryPoint('a')
      .compile();

    expect(graph.toJSON()).toEqual({ entry: 'a', nodes: { a: ['b'], b: [GRAPH_END] } });
  });
});

// ==============================================================================
// RolePlay
// ==============================================================================

describe('RolePlay：双角色协作', () => {
  const roles = [
    { name: 'Architect', systemPrompt: '你是 Architect，负责提出方案。' },
    { name: 'Reviewer', systemPrompt: '你是 Reviewer，负责挑错。' },
  ];

  it('两个角色按顺序交替发言，提示词里带着各自人格与共享历史', async () => {
    const { complete, requests } = dynamicComplete((req) => {
      const system = req.messages.find((m) => m.role === 'system');
      const isArchitect = typeof system?.content === 'string' && system.content.includes('Architect');
      return { content: isArchitect ? '方案 A' : '方案 A 的风险：并发' };
    });

    const events = await collectEvents(runRolePlay({ complete, topic: '设计缓存', roles, maxTurns: 2 }));

    expect(requests).toHaveLength(2);
    expect(requests[0].messages.some((m) => m.content === '设计缓存')).toBeTruthy();
    // 第二个角色能看到第一个角色的发言
    expect(requests[1].messages.some((m) => typeof m.content === 'string' && m.content.includes('[Architect] 方案 A'))).toBeTruthy();
    expect(findEvent(events, 'final_answer')?.content).toBe('方案 A 的风险：并发');
  });

  it('任意角色发出结束词即结束，并且不再调用模型', async () => {
    const { complete, requests } = dynamicComplete((req) => {
      const system = req.messages.find((m) => m.role === 'system');
      const isReviewer = typeof system?.content === 'string' && system.content.includes('Reviewer');
      return { content: isReviewer ? '结论：可以上线 <DONE>' : '给出方案' };
    });

    const events = await collectEvents(runRolePlay({ complete, topic: '评审', roles, maxTurns: 6 }));

    expect(requests).toHaveLength(2);
    expect(findEvent(events, 'final_answer')?.content).toBe('结论：可以上线');
  });

  it('未达成共识时按 maxTurns 截断，轮次严格受限', async () => {
    const { complete, requests } = dynamicComplete(() => ({ content: '继续讨论' }));
    const events = await collectEvents(runRolePlay({ complete, topic: '话题', roles, maxTurns: 3 }));

    expect(requests).toHaveLength(3);
    expect(findEvent(events, 'final_answer')).toBeDefined();
  });

  it('自定义结束词生效', async () => {
    const { complete, requests } = dynamicComplete(() => ({ content: '同意，[FINISH]' }));
    await collectEvents(runRolePlay({ complete, topic: '话题', roles, maxTurns: 6, terminationToken: '[FINISH]' }));
    expect(requests).toHaveLength(1);
  });

  it('角色不足两个时立即报错（配置错误早暴露）', async () => {
    const { complete } = dynamicComplete(() => ({ content: 'x' }));
    await expect(collectEvents(runRolePlay({ complete, topic: 'x', roles: [roles[0]] }))).rejects.toThrow(/两个角色/);
  });

  it('中止信号让协作立即停止', async () => {
    const { complete, requests } = dynamicComplete(() => ({ content: '继续' }));
    const events = await collectEvents(
      runRolePlay({ complete, topic: 'x', roles, maxTurns: 6, signal: AbortSignal.abort() })
    );
    expect(requests).toHaveLength(0);
    expect(events[0]?.type).toBe('error');
  });
});

// ==============================================================================
// Handoff
// ==============================================================================

describe('Handoffs：分诊 → 专家移交', () => {
  const baseAgents = [
    { name: 'triage', description: '理解诉求并分诊', systemPrompt: '你是分诊台。', isTriage: true },
    { name: 'billing_expert', description: '账单与退款', systemPrompt: '你是账单专家，处理已收到的工单。' },
    { name: 'tech_expert', description: '登录与接口故障', systemPrompt: '你是技术专家，处理已收到的工单。' },
  ];

  const systemOf = (req: LLMRequest) =>
    req.messages.map((m) => (m.role === 'system' && typeof m.content === 'string' ? m.content : '')).join('\n');

  it('分诊 Agent 输出 HANDOFF 后移交，专家给出最终答案', async () => {
    const { complete, requests } = dynamicComplete((req) => {
      const system = systemOf(req);
      if (system.includes('你是分诊台')) return { content: 'HANDOFF: billing_expert | 用户在咨询扣费' };
      return { content: 'ANSWER: 已为你申请退款。' };
    });

    const events = await collectEvents(runHandoffLoop({ complete, entry: 'triage', agents: baseAgents }));

    expect(requests).toHaveLength(2);
    // 分诊 prompt 里列出了移交对象
    expect(systemOf(requests[0])).toContain('billing_expert');
    expect(findEvent(events, 'handoff')).toMatchObject({ from: 'triage', to: 'billing_expert', reason: '用户在咨询扣费' });
    expect(findEvent(events, 'final_answer')?.content).toBe('已为你申请退款。');
    // 移交时对话历史一并带过去
    expect(requests[1].messages.some((m) => typeof m.content === 'string' && m.content.includes('HANDOFF'))).toBeTruthy();
  });

  it('分诊 Agent 直接 ANSWER 时不发生移交', async () => {
    const { complete, requests } = dynamicComplete(() => ({ content: 'ANSWER: 一般咨询，直接回答。' }));
    const events = await collectEvents(runHandoffLoop({ complete, entry: 'triage', agents: baseAgents }));

    expect(requests).toHaveLength(1);
    expect(findEvent(events, 'handoff')).toBeUndefined();
    expect(findEvent(events, 'final_answer')?.content).toBe('一般咨询，直接回答。');
  });

  it('移交到无效对象时报错结束', async () => {
    const { complete } = dynamicComplete(() => ({ content: 'HANDOFF: ghost_expert | 随便' }));
    const events = await collectEvents(runHandoffLoop({ complete, entry: 'triage', agents: baseAgents }));

    expect(events.at(-1)?.type).toBe('error');
    expect(events.at(-1)?.type === 'error' && events.at(-1)).toMatchObject({
      message: expect.stringContaining('无效'),
    });
  });

  it('maxHandoffs 限制移交次数，防止来回踢皮球', async () => {
    // 两个分诊 Agent 互相推诿：第 2 次移交必须被拒绝
    const agents = [
      { name: 'triage', description: '一级分诊', systemPrompt: '你是分诊台。', isTriage: true },
      { name: 'triage_backup', description: '二级分诊', systemPrompt: '你是分诊台。', isTriage: true },
      { name: 'tech_expert', description: '技术故障', systemPrompt: '你是技术专家，处理已收到的工单。' },
    ];
    const { complete, requests } = dynamicComplete(() => ({ content: 'HANDOFF: triage_backup | 我不确定' }));

    const events = await collectEvents(runHandoffLoop({ complete, entry: 'triage', agents, maxHandoffs: 1 }));

    // 分诊 Agent 不能被移交（会无限接力），因此第一次移交目标就必须是专家
    expect(requests).toHaveLength(1);
    expect(findEvent(events, 'handoff')).toBeUndefined();
    expect(events.at(-1)?.type).toBe('error');
  });

  it('移交次数用尽后终止', async () => {
    // 专家回复 HANDOFF 不被识别，但分诊 → 专家 → 专家（专家回答）只会走一次移交；
    // 用两次 Expert 之间的交接验证 maxHandoffs=0 时任何移交都被拒绝
    const { complete, requests } = dynamicComplete(() => ({ content: 'HANDOFF: tech_expert | 需要技术' }));
    const events = await collectEvents(runHandoffLoop({ complete, entry: 'triage', agents: baseAgents, maxHandoffs: 0 }));

    expect(requests).toHaveLength(1);
    expect(events.at(-1)?.type === 'error' && events.at(-1)).toMatchObject({
      message: expect.stringContaining('最大移交次数'),
    });
  });

  it('入口必须是分诊 Agent', async () => {
    const { complete } = dynamicComplete(() => ({ content: 'ANSWER: x' }));
    await expect(collectEvents(runHandoffLoop({ complete, entry: 'billing_expert', agents: baseAgents }))).rejects.toThrow(
      /必须标记 isTriage/
    );
  });
});
