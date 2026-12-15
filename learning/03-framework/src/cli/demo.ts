import type { ChatCompletion, ChatCompletionMessageParam } from 'openai/resources/chat/completions';
import type { CompleteFn } from '@paradigms/complete.js';
import { calculatorTool, weatherTool } from '@paradigms/tools.js';
import type { CreateAgentOptions, FrameworkEvent, ToolCallInput } from '../types.js';
import { createAgent } from '../core/create-agent.js';
import { createToolRegistry } from '../tools/tool-registry.js';
import { createSimpleStrategy } from '../strategies/simple.js';
import { createReactStrategy } from '../strategies/react.js';
import { createPlanAndSolveStrategy } from '../strategies/plan-and-solve.js';
import { createReflectionStrategy } from '../strategies/reflection.js';
import { createLoggerPlugin, formatLogEntry } from '../plugins/logger.js';
import { createBudgetGuardPlugin } from '../plugins/budget-guard.js';
import { createApprovalGatePlugin } from '../plugins/approval-gate.js';
import { createStateGraph } from '../patterns/state-graph.js';
import { runRolePlay } from '../patterns/role-play.js';
import { runHandoffLoop } from '../patterns/handoff.js';
import { transferMoneyTool, createSlowTool } from './demo-tools.js';
import { renderEvent, section, note } from './render.js';

// ==============================================================================
// 离线假模型：只依据「最后一条用户消息」决定怎么回，不发送任何网络请求
// ==============================================================================

type FakeReply = { content?: string; toolCalls?: { id: string; name: string; args: string }[] };

function fakeCompletion(reply: FakeReply): ChatCompletion {
  return {
    id: `chatcmpl-demo-${Math.random().toString(36).slice(2, 8)}`,
    object: 'chat.completion',
    created: 0,
    model: 'fake-offline-model',
    choices: [
      {
        index: 0,
        message: {
          role: 'assistant',
          content: reply.content ?? null,
          ...(reply.toolCalls
            ? {
                tool_calls: reply.toolCalls.map((call) => ({
                  id: call.id,
                  type: 'function' as const,
                  function: { name: call.name, arguments: call.args },
                })),
              }
            : {}),
        },
        finish_reason: reply.toolCalls ? 'tool_calls' : 'stop',
        logprobs: null,
      },
    ],
    usage: { prompt_tokens: 120, completion_tokens: 40, total_tokens: 160 },
  } as ChatCompletion;
}

function createOfflineComplete(): CompleteFn {
  const lastUserText = (messages: ChatCompletionMessageParam[]): string => {
    for (let i = messages.length - 1; i >= 0; i--) {
      const m = messages[i];
      if (m.role === 'user' && typeof m.content === 'string') return m.content;
    }
    return '';
  };

  return async (req) => {
    const text = lastUserText(req.messages);
    const system = req.messages.find((m) => m.role === 'system');
    const systemText = system && typeof system.content === 'string' ? system.content : '';
    const toolOutputs = req.messages
      .filter((m) => m.role === 'tool')
      .map((m) => (typeof (m as { content?: unknown }).content === 'string' ? (m as { content: string }).content : ''));

    // 规划：要求输出 steps JSON
    if (text.includes('请输出计划 JSON')) {
      const topic = /问题：(.+)/.exec(text)?.[1]?.split('\n')[0] ?? text;
      return fakeCompletion({
        content: JSON.stringify({
          steps: [
            { task: `分析「${topic.trim().slice(0, 20)}」需要哪些信息` },
            { task: '调用工具获取需要的原始数据' },
            { task: '根据数据给出结论' },
          ],
        }),
      });
    }
    // 汇总：给出最终答案
    if (text.includes('请整合以上结果')) return fakeCompletion({ content: '【汇总】三步计划已完成：结论是「先查数据、再算差异、最后给建议」。' });

    // 评审：结构化 JSON
    if (text.includes('请输出评审 JSON')) {
      const passing = text.includes('待审查的内容：\n（修订版）');
      return fakeCompletion({
        content: JSON.stringify(
          passing
            ? { passed: true, issues: [], suggestions: [] }
            : { passed: false, issues: ['缺少具体数据支撑'], suggestions: ['补充一个真实的计算示例'] }
        ),
      });
    }
    // Plan-and-Solve 的步骤执行：只要针对「当前步骤」作答
    if (text.includes('仅输出针对「当前步骤」')) {
      const step = /第 (\d) 步: (.+)/.exec(text);
      return fakeCompletion({ content: `已完成第 ${step?.[1] ?? '?'} 步「${step?.[2] ?? ''}」。` });
    }
    // Reflection 的修订
    if (text.includes('请输出修订后的完整结果')) {
      return fakeCompletion({ content: '（修订版）已补充真实计算示例：24 × 365 = 8760。' });
    }
    // Reflection 的初稿
    if (text.includes('任务：')) return fakeCompletion({ content: '（初稿）用 24 × 365 估算一年有多少小时。' });

    // 角色扮演：按 system prompt 区分的双角色
    if (systemText.includes('Architect')) {
      return fakeCompletion({ content: '方案：用 Map + worker 池实现工具注册表，超时交给 Promise.race。' });
    }
    if (systemText.includes('Reviewer')) {
      return fakeCompletion({ content: '两点风险：定时器泄漏、并发上限未校验。<DONE>' });
    }
    // 分诊 Agent：system prompt 里带着移交协议；专家只负责回答
    if (systemText.includes('HANDOFF:')) {
      return fakeCompletion({ content: 'HANDOFF: tech_expert | 用户无法登录，属于技术故障' });
    }
    if (systemText.includes('技术专家')) {
      return fakeCompletion({ content: 'ANSWER: 已定位问题并给出处理方案（演示答案）。' });
    }

    // ReAct：模拟「原地打转」——每轮都换新 call id 调同一个工具，轮次在变、指纹不变
    if (text.includes('上海')) {
      const observationCount = req.messages.filter((m) => m.role === 'tool').length;
      return fakeCompletion({
        toolCalls: [{ id: `call-loop-${observationCount}`, name: 'get_current_weather', args: '{"city":"上海"}' }],
      });
    }
    // 多轮：先把工具结果回灌成最终答案
    if (toolOutputs.length > 0) return fakeCompletion({ content: `根据工具结果：${toolOutputs.join('；')}` });

    // 首轮：按问题选工具
    if (text.includes('转账') || text.includes('危险')) {
      return fakeCompletion({ toolCalls: [{ id: 'call-transfer', name: 'transfer_money', args: '{"account":"ACME-001","amount":9999}' }] });
    }
    if (text.includes('算术') || text.includes('计算') || text.includes('乘')) {
      return fakeCompletion({ toolCalls: [{ id: 'call-calc', name: 'calculator', args: '{"expression":"24 * 365"}' }] });
    }
    if (text.includes('天气')) {
      return fakeCompletion({ toolCalls: [{ id: 'call-weather', name: 'get_current_weather', args: '{"city":"北京"}' }] });
    }
    return fakeCompletion({ content: `（离线演示回答）已收到：${text.slice(0, 40)}` });
  };
}

// ==============================================================================
// 演示脚本
// ==============================================================================

const print = (title: string, events: FrameworkEvent[]) => {
  section(title);
  for (const event of events) console.log(renderEvent(event));
};

async function demoOffline(): Promise<void> {
  note('未提供 OPENAI_API_KEY 也无需联网：本演示全部使用脚本化假模型 complete。');
  note('如需真实模型，请运行：pnpm run dev:03 live');

  const complete = createOfflineComplete();
  const logs = createLoggerPlugin();
  const approvals: string[] = [];

  // ① 内核 + 插件组合：日志 / 预算守卫 / 审批闸门
  const agent = createAgent({
    name: 'DemoAgent',
    systemPrompt: '你是第三章的演示助手。',
    tools: [calculatorTool, weatherTool, transferMoneyTool],
    complete,
    plugins: [
      logs,
      createBudgetGuardPlugin({ maxModelCalls: 6 }),
      createApprovalGatePlugin({
        dangerousTools: ['transfer_money'],
        approve: (call) => {
          // 演示：按金额阈值做策略审批——小额自动通过，大额拒绝
          const amount = Number((typeof call.rawArgs === 'string' ? JSON.parse(call.rawArgs) : call.rawArgs).amount ?? 0);
          approvals.push(`${call.name}(${amount})`);
          return amount <= 1000;
        },
      }),
    ],
  });

  print('3.2 内核：ReAct 策略 + 工具调度 + 插件钩子', await drain(agent.run('帮我计算 24 × 365，这属于算术题')));

  const dangerous = await agent.collect('帮我给 ACME 转账 9999 元');
  print('3.5 审批闸门：高危工具被拦截（模型看到拦截原因后继续作答）', dangerous.events);

  note(`插件日志共 ${logs.getLogs().length} 条，节选 tail -3：`);
  for (const entry of logs.getLogs().slice(-3)) console.log(`     ${formatLogEntry(entry)}`);

  // ② 三道停止条件之一：无进展检测
  const loopAgent = createAgent({ name: 'LoopAgent', tools: [weatherTool], complete, strategy: createReactStrategy({ maxRounds: 5 }) });
  print('3.4 停止条件：连续无进展检测提前止损', await drain(loopAgent.run('查询上海天气，模型反复调用同一个工具')));

  // ③ 预算守卫熔断
  const budgetAgent = createAgent({
    name: 'BudgetAgent',
    tools: [weatherTool],
    complete,
    strategy: createReactStrategy({ maxRounds: 10, maxStagnantRounds: 0 }),
    plugins: [createBudgetGuardPlugin({ maxModelCalls: 2 })],
  });
  print('3.5 预算守卫：达到调用上限即熔断（beforeModel 直接 abort）', await drain(budgetAgent.run('查询上海天气，暂时关闭无进展检测')));

  // ④ 工具注册表：动态注册、未知工具、超时保护、并发上限
  section('3.3 工具注册表：动态注册 / 未知工具兜底 / 超时保护 / 并发上限');
  const registry = createToolRegistry([calculatorTool]);
  const noTool = await registry.executeOne({ id: 'c-unknown', name: 'rm_rf', rawArgs: '{}' });
  console.log(renderEvent({ type: 'tool_result', tool: noTool.name, output: noTool.output, ok: noTool.ok, durationMs: noTool.durationMs }));
  console.log(`  注册耗时工具 slow_lookup 并设置 timeoutMs=50 →`);
  registry.register(createSlowTool(150));
  const timedOut = await registry.executeOne({ id: 'c-slow', name: 'slow_lookup', rawArgs: '{"query":"x"}' }, { timeoutMs: 50 });
  console.log(renderEvent({ type: 'tool_result', tool: timedOut.name, output: timedOut.output, ok: timedOut.ok, durationMs: timedOut.durationMs }));

  const parallel = createToolRegistry([createSlowTool(60)]);
  const batch = [
    { id: 'a', name: 'slow_lookup', rawArgs: '{"query":"A"}' },
    { id: 'b', name: 'slow_lookup', rawArgs: '{"query":"B"}' },
    { id: 'c', name: 'slow_lookup', rawArgs: '{"query":"C"}' },
    { id: 'd', name: 'slow_lookup', rawArgs: '{"query":"D"}' },
  ] satisfies ToolCallInput[];
  const startedAt = Date.now();
  const results = await parallel.executeBatch(batch, { maxConcurrency: 4 });
  note(`4 个 60ms 工具并发执行耗时 ${Date.now() - startedAt}ms，返回顺序：${results.map((r) => r.id).join(' → ')}`);

  // ⑤ 剩余三种策略
  const strategyCases: { title: string; factory: () => CreateAgentOptions }[] = [
    { title: '3.4 Simple 策略：一轮工具后直接汇总', factory: () => ({ strategy: createSimpleStrategy() }) },
    { title: '3.4 Plan-and-Solve 策略：Zod 校验计划后逐步执行', factory: () => ({ strategy: createPlanAndSolveStrategy() }) },
    { title: '3.4 Reflection 策略：初稿 → 结构化评审 → 修订', factory: () => ({ strategy: createReflectionStrategy(), model: 'fast' }) },
  ];
  const strategyInputs = ['今天的天气如何？', '帮我估算一年有多少小时', '写一句估算公式'];
  for (const [index, item] of strategyCases.entries()) {
    const strategyAgent = createAgent({ name: 'StrategyAgent', tools: [calculatorTool, weatherTool], complete, ...item.factory() });
    print(item.title, await drain(strategyAgent.run(strategyInputs[index])));
  }

  // ⑥ 多轮记忆
  section('3.4 多轮记忆：同一 agent 连续两轮对话，历史自动累积');
  const memoryAgent = createAgent({ name: 'MemoryAgent', complete, strategy: createSimpleStrategy({ useTools: false }) });
  await drain(memoryAgent.run('第一轮：我叫小明'));
  await drain(memoryAgent.run('第二轮：刚才我说了什么？'));
  note(`memory 中现在有 ${await memoryAgent.memory.size()} 条消息（user / assistant 交替；用 getMessages() 读取完整内容）`);

  // ⑦ 3.1 编排原语
  section('3.1 StateGraph：条件路由 + 步数上限');
  type DraftState = { text: string; score: number; rounds: number };
  const graph = createStateGraph<DraftState>()
    .addNode('draft', (s) => ({ text: `${s.text}·`, rounds: s.rounds + 1, score: (s.rounds + 1) * 3 }))
    .addConditionalEdge('draft', (s) => (s.score >= 6 ? '__END__' : 'draft'))
    .setEntryPoint('draft')
    .compile();
  for await (const step of graph.run({ text: 'v1', score: 0, rounds: 0 })) {
    console.log(`  步骤 ${step.step}: 节点 ${step.node} → ${JSON.stringify(step.state)}`);
  }
  const looping = createStateGraph<DraftState>()
    .addNode('spin', (s) => ({ rounds: s.rounds + 1 }))
    .addEdge('spin', 'spin')
    .setEntryPoint('spin')
    .compile();
  try {
    for await (const _ of looping.run({ text: '', score: 0, rounds: 0 }, { maxSteps: 5 })) void _;
  } catch (err: unknown) {
    console.log(`  死循环保护：${err instanceof Error ? err.message : String(err)}`);
  }

  section('3.1 双角色协作：Architect × Reviewer');
  for await (const event of runRolePlay({
    complete,
    topic: '设计一个工具注册表',
    roles: [
      { name: 'Architect', systemPrompt: '你是 Architect，负责给出实现方案。' },
      { name: 'Reviewer', systemPrompt: '你是 Reviewer，负责指出风险。' },
    ],
    maxTurns: 4,
  })) {
    console.log(renderEvent(event));
  }

  section('3.1 Handoffs：分诊 Agent → 专家 Agent');
  for await (const event of runHandoffLoop({
    complete,
    entry: 'triage',
    maxHandoffs: 2,
    agents: [
      { name: 'triage', description: '负责理解诉求并分诊', systemPrompt: '你是技术支持的分诊台。', isTriage: true },
      { name: 'billing_expert', description: '处理账单、退款与计费问题', systemPrompt: '你是账单专家，处理已收到的工单。' },
      { name: 'tech_expert', description: '处理登录、接口等技术故障', systemPrompt: '你是技术专家，处理已收到的工单。' },
    ],
  })) {
    console.log(renderEvent(event));
  }

  note(`审批闸门共收到 ${approvals.length} 次审批请求：${approvals.join('，')}`);
  console.log('\n🎉 离线演示结束（全程零网络请求、零 Token 消耗）。\n');
}

async function drain(generator: AsyncGenerator<FrameworkEvent>): Promise<FrameworkEvent[]> {
  const events: FrameworkEvent[] = [];
  for await (const event of generator) events.push(event);
  return events;
}

async function demoLive(): Promise<void> {
  section('LIVE 模式：调用真实模型（需要 .env 中的 OPENAI_API_KEY）');
  const agent = createAgent({
    name: 'LiveAgent',
    tools: [calculatorTool, weatherTool],
    plugins: [createLoggerPlugin({ onLog: (entry) => console.log(`     ${formatLogEntry(entry)}`) })],
  });
  const result = await agent.collect('北京现在天气怎么样？顺便算一下 24 * 365。');
  for (const event of result.events) console.log(renderEvent(event));
  note(`耗时 ${result.durationMs}ms；tokens ${JSON.stringify(result.usage)}`);
}

export async function runDemo(mode: 'offline' | 'live' = 'offline'): Promise<void> {
  if (mode === 'live') {
    await demoLive();
    return;
  }
  await demoOffline();
}
