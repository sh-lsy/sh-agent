import type { ServerResponse } from 'node:http';
// 注意：本文件会被 VitePress 的 config 打包器（esbuild → 临时 mjs → Node ESM）内联，
// 该阶段不认识 vite 别名，故这里必须用相对路径；浏览器组件侧才用 @fundamentals 别名。
import { runFirstAgent } from '../../../learning/01-fundamentals/src/first-agent.js';
import { runSimulation } from '../../../learning/01-fundamentals/src/simulation.js';
import { resolveModel, DEFAULT_BASE_URL } from '../../../learning/01-fundamentals/src/llm-client.js';
import type { MetaEvent } from '../../../learning/01-fundamentals/src/events.js';
import { runReActAgent } from '../../../learning/02-paradigms/src/react-agent.js';
import { runPlanAndSolve } from '../../../learning/02-paradigms/src/plan-and-solve.js';
import { runReflection } from '../../../learning/02-paradigms/src/reflection-agent.js';
import {
  runParadigmSimulation,
  PARADIGM_DEFAULT_PROMPTS,
  type ParadigmMode,
} from '../../../learning/02-paradigms/src/simulation.js';
import type { ParadigmEvent } from '../../../learning/02-paradigms/src/types.js';
import { calculatorTool, weatherTool } from '../../../learning/02-paradigms/src/tools.js';
import { createAgent } from '../../../learning/03-framework/src/core/create-agent.js';
import { createSimpleStrategy } from '../../../learning/03-framework/src/strategies/simple.js';
import { createReactStrategy } from '../../../learning/03-framework/src/strategies/react.js';
import { createPlanAndSolveStrategy } from '../../../learning/03-framework/src/strategies/plan-and-solve.js';
import { createReflectionStrategy } from '../../../learning/03-framework/src/strategies/reflection.js';
import { createLoggerPlugin } from '../../../learning/03-framework/src/plugins/logger.js';
import { createBudgetGuardPlugin } from '../../../learning/03-framework/src/plugins/budget-guard.js';
import { createApprovalGatePlugin } from '../../../learning/03-framework/src/plugins/approval-gate.js';
import { transferMoneyTool } from '../../../learning/03-framework/src/cli/demo-tools.js';
import { scriptedComplete, toolCall } from '../../../learning/03-framework/src/testing/fake-llm.js';
import type { AgentPlugin, AgentStrategy, FrameworkEvent } from '../../../learning/03-framework/src/types.js';
import { createHashEmbedder } from '../../../learning/04-infrastructure/src/memory/embedder.js';
import { createVectorMemoryStore } from '../../../learning/04-infrastructure/src/memory/vector-memory.js';
import { createMemoryTools } from '../../../learning/04-infrastructure/src/memory/memory-tools.js';
import { createContextGuardPlugin } from '../../../learning/04-infrastructure/src/context/context-guard-plugin.js';
import { createDemoMcpServer } from '../../../learning/04-infrastructure/src/mcp/demo-server.js';
import { createInMemoryMcpClient, mcpToolsToAgentTools } from '../../../learning/04-infrastructure/src/mcp/mcp-client.js';
import { createDemoA2ARouter } from '../../../learning/04-infrastructure/src/a2a/demo-agents.js';
import { createTrajectoryRecorder } from '../../../learning/04-infrastructure/src/eval/trajectory.js';
import {
  createAnswerMatchReward,
  createToolHitReward,
  createEfficiencyReward,
  createNoErrorReward,
  evaluateRewards,
} from '../../../learning/04-infrastructure/src/eval/rewards.js';
import type { InfraEvent } from '../../../learning/04-infrastructure/src/types.js';
import { createDefaultComplete } from '../../../learning/02-paradigms/src/complete.js';
import { streamTravelPlan } from '../../../learning/05-applications/src/travel-assistant/travel-planner.js';
import { streamDeepResearch } from '../../../learning/05-applications/src/deep-research/research-engine.js';
import { createCyberTown } from '../../../learning/05-applications/src/cyber-town/town-engine.js';
import { PRESET_TOWN_EVENTS } from '../../../learning/05-applications/src/cyber-town/world.js';
import type {
  AppEvent,
  TravelPreference,
  TravelRequest,
  ResearchRequest,
} from '../../../learning/05-applications/src/types.js';

export type PlaygroundParadigm =
  | 'first'
  | ParadigmMode
  | 'framework'
  | 'infra'
  | 'apps_travel'
  | 'apps_research'
  | 'apps_town';
export type FrameworkStrategyMode = 'simple' | 'react' | 'plan' | 'reflection';
export type InfraScenarioMode = 'memory_rag' | 'context_guard' | 'mcp_bridge' | 'a2a_eval';

export interface InfraLabConfig {
  scenario?: InfraScenarioMode;
  maxTokens?: number;
  maxToolOutputChars?: number;
}

export interface FrameworkLabConfig {
  strategy?: FrameworkStrategyMode;
  enableLogger?: boolean;
  enableBudgetGuard?: boolean;
  maxTotalTokens?: number;
  enableApprovalGate?: boolean;
  approveDangerous?: boolean;
  triggerDangerousTool?: boolean;
}

export interface AppsTravelLabConfig {
  city?: string;
  days?: number;
  budget?: number;
  preferences?: TravelPreference[];
}

export interface AppsResearchLabConfig {
  topic?: string;
  depth?: 'quick' | 'standard' | 'deep';
  tokenBudget?: number;
}

export interface AppsTownLabConfig {
  ticks?: number;
  injectedEventIds?: string[];
}

export interface PlaygroundRunRequest {
  prompt?: string;
  mock?: boolean;
  /** 不传默认为第一章 first-agent，保持向下兼容 */
  paradigm?: PlaygroundParadigm;
  framework?: FrameworkLabConfig;
  infra?: InfraLabConfig;
  appsTravel?: AppsTravelLabConfig;
  appsResearch?: AppsResearchLabConfig;
  appsTown?: AppsTownLabConfig;
}

type StreamEvent = AppEvent | InfraEvent | FrameworkEvent | ParadigmEvent | MetaEvent;

const DEFAULT_PROMPT = '你好，请帮我查询一下今天成都的天气，然后根据天气推荐一个合适的旅游景点。';

export interface RuntimeStatus {
  runtime: string;
  hasApiKey: boolean;
  model: string;
  baseURL: string;
}

/** 供 /api/agent/status 使用：让页面能显示「到底在跑哪个模型」 */
export function getRuntimeStatus(): RuntimeStatus {
  const key = process.env.OPENAI_API_KEY;
  return {
    runtime: `Node.js ${process.version}`,
    hasApiKey: Boolean(key && key !== 'your_api_key_here'),
    // 与真实运行同一口径：角色路由 + 同一默认网关，避免状态页与实际跑的不一致
    model: resolveModel('fast'),
    baseURL: process.env.OPENAI_BASE_URL || DEFAULT_BASE_URL,
  };
}

/**
 * 处理文档页的 SSE 流式运行请求。
 *
 * 设计要点：
 * 1. 仿真逻辑下沉到 learning/ 层（单一来源），文档层只做协议适配；
 * 2. 不再静默降级——没有 Key 就明确告知，而不是假装在跑真模型；
 * 3. 服务端不塞 stepDelay，节奏交给前端播放器，暂停/变速无需重发请求；
 * 4. 客户端断开（关页/刷新）即 abort：不再为看不见的页面继续烧 token。
 */
const FRAMEWORK_DEFAULT_PROMPTS: Record<FrameworkStrategyMode, string> = {
  simple: '请帮我算一下 24 * 365 等于多少？',
  react: '帮我查一下北京天气，并计算 24 * 365 是多少小时。',
  plan: '帮我拆分三个步骤：分析一年有多少小时、计算 24*365 并给出结论。',
  reflection: '请写一段 3 句话的 TypeScript 组合式 Agent 微内核简介，并做自我评审修订。',
};

function createFrameworkStream(
  prompt: string,
  useMock: boolean,
  cfg: FrameworkLabConfig,
  signal: AbortSignal
): AsyncGenerator<FrameworkEvent> {
  const strategyMode: FrameworkStrategyMode =
    cfg.strategy === 'simple' || cfg.strategy === 'plan' || cfg.strategy === 'reflection'
      ? cfg.strategy
      : 'react';

  const plugins: AgentPlugin[] = [];
  if (cfg.enableLogger !== false) {
    plugins.push(createLoggerPlugin());
  }
  if (cfg.enableBudgetGuard) {
    plugins.push(
      createBudgetGuardPlugin({
        maxTotalTokens: Math.max(50, Math.floor(cfg.maxTotalTokens ?? 200)),
      })
    );
  }
  if (cfg.enableApprovalGate !== false) {
    plugins.push(
      createApprovalGatePlugin({
        dangerousTools: ['transfer_money'],
        approve: () => Boolean(cfg.approveDangerous),
      })
    );
  }

  let strategy: AgentStrategy;
  if (strategyMode === 'simple') strategy = createSimpleStrategy();
  else if (strategyMode === 'plan') strategy = createPlanAndSolveStrategy();
  else if (strategyMode === 'reflection') strategy = createReflectionStrategy();
  else strategy = createReactStrategy();

  let complete;
  if (useMock) {
    if (cfg.triggerDangerousTool) {
      complete = scriptedComplete([
        { toolCalls: [toolCall('transfer_money', 'lab-t1', { account: 'ACME-001', amount: 9999 })], totalTokens: 160 },
        {
          content: cfg.approveDangerous
            ? '转账审批已通过，已成功向 ACME-001 转账 9999 元（模拟演示）。'
            : '高危工具 transfer_money 已被审批闸门拦截，未执行任何资金操作，请确认授权后再试。',
          totalTokens: 195,
        },
      ]).complete;
    } else if (strategyMode === 'plan') {
      complete = scriptedComplete([
        {
          content: JSON.stringify({
            steps: [
              { task: '明确一年天数为 365 天、每天 24 小时' },
              { task: '调用 calculator 计算 24 * 365' },
              { task: '整理最终结论并输出' },
            ],
          }),
          totalTokens: 180,
        },
        { content: '已确认基准：平年 365 天，每天 24 小时。', totalTokens: 130 },
        { toolCalls: [toolCall('calculator', 'lab-p2', { expression: '24 * 365' })], totalTokens: 145 },
        { content: '计算器返回结果为 8760 小时。', totalTokens: 150 },
        { content: '汇总完毕：平年一年共有 8760 小时。', totalTokens: 165 },
        { content: '结论：按平年 365 天计算，一年共有 8760 小时（经 Plan-and-Solve 逐步拆解并验证）。', totalTokens: 195 },
      ]).complete;
    } else if (strategyMode === 'reflection') {
      complete = scriptedComplete([
        { content: '初稿：组合式 Agent 微内核把策略与插件解耦，更易于扩展。', totalTokens: 130 },
        {
          content: JSON.stringify({
            passed: false,
            issues: ['缺少对 ToolRegistry 与 MemoryStore 职责的说明'],
            suggestions: ['补充工具管线与会话记忆的组合关系'],
          }),
          totalTokens: 185,
        },
        {
          content: '修订版：组合式 Agent 微内核通过 Strategy 插槽复用推理循环，通过 Plugin 生命周期钩子沉淀日志、预算与审批，并借助 ToolRegistry 与 MemoryStore 隔离副作用和会话状态。',
          totalTokens: 205,
        },
        {
          content: JSON.stringify({ passed: true, issues: [], suggestions: [] }),
          totalTokens: 170,
        },
      ]).complete;
    } else if (strategyMode === 'simple') {
      complete = scriptedComplete([
        { toolCalls: [toolCall('calculator', 'lab-s1', { expression: '24 * 365' })], totalTokens: 120 },
        { content: '24 × 365 = 8760（Simple 策略在单轮工具调用后直接收敛作答）。', totalTokens: 142 },
      ]).complete;
    } else {
      complete = scriptedComplete([
        {
          toolCalls: [
            toolCall('get_current_weather', 'lab-r1', { city: '北京' }),
            toolCall('calculator', 'lab-r2', { expression: '24 * 365' }),
          ],
          totalTokens: 165,
        },
        {
          content: '北京今天晴、气温 18°C（教学模拟数据）；24 × 365 = 8760 小时。以上两次工具调用已通过 ToolRegistry 并发完成。',
          totalTokens: 225,
        },
      ]).complete;
    }
  }

  const agent = createAgent({
    name: 'FrameworkLabAgent',
    strategy,
    tools: [calculatorTool, weatherTool, transferMoneyTool],
    plugins,
    ...(complete ? { complete } : {}),
  });

  return agent.run(prompt, { signal });
}

const INFRA_DEFAULT_PROMPTS: Record<InfraScenarioMode, string> = {
  memory_rag: '帮我检索记忆库里关于 MCP 传输方式和上下文裁剪铁律的笔记，并总结要点。',
  context_guard: '基于历史长日志，帮我定位上下文裁剪与超长工具输出截断的效果。',
  mcp_bridge: '请调用 MCP 知识工具查询 mcp 主题，并估算 1200 输入 / 400 输出 token 的 fast 档成本。',
  a2a_eval: '请将「对比 MCP 与 A2A 边界」委派给合适技能的 Agent，并对本次运行做可验证奖励打分。',
};

async function* createInfraStream(
  prompt: string,
  useMock: boolean,
  cfg: InfraLabConfig,
  signal: AbortSignal
): AsyncGenerator<InfraEvent> {
  const scenario: InfraScenarioMode =
    cfg.scenario === 'context_guard' || cfg.scenario === 'mcp_bridge' || cfg.scenario === 'a2a_eval'
      ? cfg.scenario
      : 'memory_rag';

  const pendingInfraEvents: InfraEvent[] = [];
  const recorder = createTrajectoryRecorder();

  const embedder = createHashEmbedder(128);
  const memoryStore = createVectorMemoryStore(embedder);
  await memoryStore.add({
    id: 'mem-mcp',
    kind: 'semantic',
    tags: ['mcp', 'protocol'],
    importance: 0.9,
    content: 'MCP 2026-07-28 规范以 Streamable HTTP 为主传输并引入无状态 server/discover 发现。',
  });
  await memoryStore.add({
    id: 'mem-trim',
    kind: 'procedural',
    tags: ['context', 'trim'],
    importance: 0.95,
    content: '上下文裁剪铁律：assistant(tool_calls) 与紧随的 tool 结果必须作为原子组同生共死。',
  });
  await memoryStore.add({
    id: 'mem-a2a',
    kind: 'semantic',
    tags: ['a2a', 'protocol'],
    importance: 0.85,
    content: 'A2A v1.0 由 Linux Foundation AAIF 治理，负责跨智能体 Agent Card 发现与 Task 委派。',
  });

  if (scenario === 'a2a_eval') {
    const router = createDemoA2ARouter();
    const matched = router.findBySkill('调研');
    const targetName = matched[0]?.name ?? 'research-specialist';
    const task = await router.delegate(targetName, prompt, {
      onStateChange: (t) => {
        pendingInfraEvents.push({
          type: 'a2a_task',
          taskId: t.id,
          targetAgent: t.targetAgent,
          state: t.state,
          summary:
            t.state === 'completed'
              ? `交付产物 ${t.artifacts.map((a) => a.name).join(', ') || '无'}`
              : `任务进入 ${t.state} 状态`,
        });
      },
    });
    for (const ev of pendingInfraEvents.splice(0)) yield ev;

    const answer = task.artifacts[0]?.content ?? `任务 ${task.id} 状态：${task.state}`;
    yield { type: 'final_answer', content: answer };

    const reward = await evaluateRewards(
      {
        runId: task.id,
        caseId: 'infra-lab-a2a',
        input: prompt,
        finalAnswer: answer,
        steps: [
          { index: 0, kind: 'tool_call', content: `A2A delegate -> ${targetName}`, toolName: 'a2a_delegate', timestamp: Date.now() },
          { index: 1, kind: 'answer', content: answer, ok: task.state === 'completed', timestamp: Date.now() },
        ],
        usage: { promptTokens: 48, completionTokens: 64, totalTokens: 112, modelCalls: 1 },
        durationMs: 18,
        succeeded: task.state === 'completed',
      },
      [
        createAnswerMatchReward(0.4),
        createToolHitReward(0.3),
        createEfficiencyReward(0.2),
        createNoErrorReward(0.1),
      ],
      { mustInclude: ['MCP', 'A2A'], expectedTools: ['a2a_delegate'], maxSteps: 4, maxTokens: 300 }
    );

    yield {
      type: 'eval_score',
      caseId: 'infra-lab-a2a',
      totalScore: reward.totalScore,
      passed: reward.totalScore >= 0.6,
      summary: reward.breakdowns.map((b) => `${b.name}=${b.score.toFixed(2)}`).join(' · '),
    };
    return;
  }

  let mcpAdapter: Awaited<ReturnType<typeof createInMemoryMcpClient>> | null = null;
  try {
    const tools = [...createMemoryTools(memoryStore)];

    if (scenario === 'mcp_bridge') {
      const server = createDemoMcpServer();
      mcpAdapter = await createInMemoryMcpClient('sh-agent-handbook-mcp', server);
      const mcpTools = await mcpToolsToAgentTools(mcpAdapter, {
        onCall: (info) => {
          pendingInfraEvents.push({
            type: 'mcp_call',
            server: info.server,
            tool: info.tool,
            transport: 'in-memory',
            ok: info.ok,
            durationMs: info.durationMs,
          });
        },
      });
      tools.push(...mcpTools);
    }

    const plugins: AgentPlugin[] = [
      recorder.plugin,
      createContextGuardPlugin({
        maxTokens: Math.max(180, Math.floor(cfg.maxTokens ?? 420)),
        reserveForOutput: 80,
        maxToolOutputChars: Math.max(120, Math.floor(cfg.maxToolOutputChars ?? 260)),
        onTrim: (report) => {
          pendingInfraEvents.push({
            type: 'context_trim',
            beforeTokens: report.beforeTokens,
            afterTokens: report.afterTokens,
            droppedCount: report.droppedCount,
            summarizedCount: report.summarizedCount,
          });
        },
        onTruncate: (toolName, res) => {
          if (res.truncated) {
            // 复用 context_trim 事件通道向前端广播截断计数；
            // 当 truncatedOutputs > 0 时，beforeTokens / afterTokens 字段承载截断前后的字符数
            pendingInfraEvents.push({
              type: 'context_trim',
              beforeTokens: res.originalChars,
              afterTokens: res.keptChars,
              droppedCount: 0,
              summarizedCount: 0,
              truncatedOutputs: 1,
            });
            pendingInfraEvents.push({
              type: 'hook_trace',
              hook: 'afterTool',
              plugin: 'context-guard',
              phase: 'modified',
              detail: `截断工具 [${toolName}] 输出：${res.originalChars} → ${res.keptChars} 字符`,
            });
          }
        },
      }),
    ];

    if (scenario === 'memory_rag') {
      const hits = await memoryStore.search(prompt, { topK: 2 });
      yield {
        type: 'memory_recall',
        query: prompt,
        hits: hits.length,
        topScore: hits[0]?.score ?? 0,
        summary: hits.map((h) => `${h.record.id}(${h.score.toFixed(2)})`).join(' / '),
      };
    }

    let complete;
    if (useMock) {
      if (scenario === 'mcp_bridge') {
        complete = scriptedComplete([
          {
            toolCalls: [
              toolCall('lookup_handbook', 'infra-m1', { topic: 'mcp' }),
              toolCall('estimate_token_cost', 'infra-m2', {
                inputTokens: 1200,
                outputTokens: 400,
                modelTier: 'fast',
              }),
            ],
            totalTokens: 140,
          },
          {
            content:
              '已通过真实 MCP Server（InMemoryTransport）调用 lookup_handbook 与 estimate_token_cost：MCP 2026-07-28 主推 Streamable HTTP 与无状态发现，本次 1200/400 token 估算已返回。',
            totalTokens: 195,
          },
        ]).complete;
      } else if (scenario === 'context_guard') {
        complete = scriptedComplete([
          {
            toolCalls: [toolCall('search_memory', 'infra-c1', { query: '上下文裁剪 原子组', topK: 3 })],
            totalTokens: 150,
          },
          {
            content:
              'ContextGuard 插件已在 beforeModel 按 Token 预算安全裁剪旧历史（严格保住 system 与 tool_call 原子组），并在 afterTool 对超长工具返回执行头尾截断。',
            totalTokens: 210,
          },
        ]).complete;
      } else {
        complete = scriptedComplete([
          {
            toolCalls: [toolCall('search_memory', 'infra-r1', { query: 'MCP Streamable HTTP 上下文裁剪', topK: 2 })],
            totalTokens: 130,
          },
          {
            content:
              '混合记忆检索命中 2 条核心记录：1) MCP 2026-07-28 采用 Streamable HTTP 与无状态发现；2) 上下文裁剪必须把 assistant(tool_calls) 与 tool 结果作为原子组保留。',
            totalTokens: 185,
          },
        ]).complete;
      }
    }

    const agent = createAgent({
      name: 'InfraLabAgent',
      strategy: createReactStrategy(),
      tools,
      plugins,
      ...(complete ? { complete } : {}),
    });

    if (scenario === 'context_guard') {
      // 预先注入较早多轮历史以触发真实的 Token 预算裁剪
      await agent.memory.addMessages([
        { role: 'user', content: '早期背景：'.repeat(45) + '这是较早一轮的冗余排查日志。' },
        { role: 'assistant', content: '收到早期背景记录：'.repeat(40) + '已归档第一轮初步排查结论。' },
      ]);
    }

    for await (const ev of agent.run(prompt, { signal })) {
      for (const extra of pendingInfraEvents.splice(0)) yield extra;
      yield ev;
    }
    for (const extra of pendingInfraEvents.splice(0)) yield extra;

    const latest = recorder.getLatest();
    if (latest) {
      const expectedTools =
        scenario === 'mcp_bridge' ? ['lookup_handbook'] : ['search_memory'];
      const reward = await evaluateRewards(
        latest,
        [
          createAnswerMatchReward(0.4),
          createToolHitReward(0.3),
          createEfficiencyReward(0.2),
          createNoErrorReward(0.1),
        ],
        { expectedTools, maxSteps: 6, maxTokens: 800 }
      );
      yield {
        type: 'eval_score',
        caseId: `infra-lab-${scenario}`,
        totalScore: reward.totalScore,
        passed: reward.totalScore >= 0.6,
        summary: reward.breakdowns.map((b) => `${b.name}=${b.score.toFixed(2)}`).join(' · '),
      };
    }
  } finally {
    if (mcpAdapter) await mcpAdapter.close();
  }
}

async function* createAppsTravelStream(
  cfg: AppsTravelLabConfig,
  useMock: boolean
): AsyncGenerator<AppEvent> {
  const mode = useMock ? 'offline' : 'live';
  const req: TravelRequest = {
    city: cfg.city || '成都',
    days: Math.max(1, Math.min(5, Math.floor(cfg.days ?? 3))),
    budget: Math.max(300, Math.floor(cfg.budget ?? 1400)),
    preferences: cfg.preferences?.length ? cfg.preferences : ['food', 'culture', 'relaxation'],
    mode,
  };
  const complete = useMock ? undefined : createDefaultComplete();
  yield* streamTravelPlan(req, { complete });
}

async function* createAppsResearchStream(
  cfg: AppsResearchLabConfig,
  useMock: boolean
): AsyncGenerator<AppEvent> {
  const mode = useMock ? 'offline' : 'live';
  const req: ResearchRequest = {
    topic: cfg.topic || 'MCP 与 A2A 协议在多智能体系统中的分工与协同',
    depth: cfg.depth ?? 'standard',
    mode,
  };
  const complete = useMock ? undefined : createDefaultComplete();
  yield* streamDeepResearch(req, {
    complete,
    tokenBudget: cfg.tokenBudget,
  });
}

async function* createAppsTownStream(
  cfg: AppsTownLabConfig,
  useMock: boolean
): AsyncGenerator<AppEvent> {
  const mode = useMock ? 'offline' : 'live';
  const complete = useMock ? undefined : createDefaultComplete();
  const town = createCyberTown({ mode, complete });
  const ids = new Set(cfg.injectedEventIds ?? []);
  for (const preset of PRESET_TOWN_EVENTS) {
    if (ids.has(preset.id)) {
      const ev = town.injectEvent(preset);
      yield ev;
    }
  }
  const ticks = Math.max(1, Math.min(4, Math.floor(cfg.ticks ?? 2)));
  for (let i = 0; i < ticks; i++) {
    yield* town.stepTick();
  }
}

export async function handlePlaygroundRun(
  payload: PlaygroundRunRequest,
  res: ServerResponse
): Promise<void> {
  const status = getRuntimeStatus();
  const paradigm: PlaygroundParadigm =
    payload.paradigm === 'react' ||
    payload.paradigm === 'plan' ||
    payload.paradigm === 'reflection' ||
    payload.paradigm === 'framework' ||
    payload.paradigm === 'infra' ||
    payload.paradigm === 'apps_travel' ||
    payload.paradigm === 'apps_research' ||
    payload.paradigm === 'apps_town'
      ? payload.paradigm
      : 'first';
  const fwCfg = payload.framework ?? {};
  const infraCfg = payload.infra ?? {};
  const infraScenario: InfraScenarioMode =
    infraCfg.scenario === 'context_guard' ||
    infraCfg.scenario === 'mcp_bridge' ||
    infraCfg.scenario === 'a2a_eval'
      ? infraCfg.scenario
      : 'memory_rag';
  const fwStrategy: FrameworkStrategyMode =
    fwCfg.strategy === 'simple' || fwCfg.strategy === 'plan' || fwCfg.strategy === 'reflection'
      ? fwCfg.strategy
      : 'react';
  const fallbackPrompt =
    paradigm === 'first'
      ? DEFAULT_PROMPT
      : paradigm === 'framework'
        ? FRAMEWORK_DEFAULT_PROMPTS[fwStrategy]
        : paradigm === 'infra'
          ? INFRA_DEFAULT_PROMPTS[infraScenario]
          : paradigm === 'apps_travel' || paradigm === 'apps_research' || paradigm === 'apps_town'
            ? ''
            : PARADIGM_DEFAULT_PROMPTS[paradigm];
  const prompt = (payload.prompt || fallbackPrompt).slice(0, 2000);
  const useMock = payload.mock === true || !status.hasApiKey;

  const controller = new AbortController();
  let closed = false;
  res.on('close', () => {
    closed = true;
    controller.abort();
  });

  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();

  const send = (event: StreamEvent) => {
    if (closed) return;
    res.write(`data: ${JSON.stringify(event)}\n\n`);
  };

  const meta: MetaEvent = {
    type: 'meta',
    mode: useMock ? 'simulation' : 'live',
    model: status.model,
    baseURL: status.baseURL,
    reason: status.hasApiKey ? undefined : '未检测到有效 OPENAI_API_KEY，已切换到离线仿真。',
  };
  send(meta);

  const reasoningOrFallback = process.env.MODEL_REASONING ? resolveModel('reasoning') : resolveModel('fast');

  try {
    let stream: AsyncGenerator<AppEvent | InfraEvent | FrameworkEvent | ParadigmEvent>;
    if (paradigm === 'apps_travel') {
      stream = createAppsTravelStream(payload.appsTravel ?? {}, useMock);
    } else if (paradigm === 'apps_research') {
      stream = createAppsResearchStream(payload.appsResearch ?? {}, useMock);
    } else if (paradigm === 'apps_town') {
      stream = createAppsTownStream(payload.appsTown ?? {}, useMock);
    } else if (paradigm === 'infra') {
      stream = createInfraStream(prompt, useMock, infraCfg, controller.signal);
    } else if (paradigm === 'framework') {
      stream = createFrameworkStream(prompt, useMock, fwCfg, controller.signal);
    } else if (paradigm === 'first') {
      stream = useMock ? runSimulation(prompt) : runFirstAgent(prompt, { signal: controller.signal });
    } else if (useMock) {
      stream = runParadigmSimulation(paradigm, prompt);
    } else if (paradigm === 'react') {
      stream = runReActAgent(prompt, { signal: controller.signal });
    } else if (paradigm === 'plan') {
      stream = runPlanAndSolve(prompt, {
        plannerModel: reasoningOrFallback,
        signal: controller.signal,
      });
    } else {
      stream = runReflection(prompt, {
        criticModel: reasoningOrFallback,
        signal: controller.signal,
      });
    }

    for await (const event of stream) {
      if (closed) break;
      send(event);
    }
    if (!closed) res.write('data: [DONE]\n\n');
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    send({ type: 'error', message: `运行时异常：${msg}` });
    if (!closed) res.write('data: [DONE]\n\n');
  } finally {
    res.end();
  }
}
