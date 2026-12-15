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

export type PlaygroundParadigm = 'first' | ParadigmMode | 'framework';
export type FrameworkStrategyMode = 'simple' | 'react' | 'plan' | 'reflection';

export interface FrameworkLabConfig {
  strategy?: FrameworkStrategyMode;
  enableLogger?: boolean;
  enableBudgetGuard?: boolean;
  maxTotalTokens?: number;
  enableApprovalGate?: boolean;
  approveDangerous?: boolean;
  triggerDangerousTool?: boolean;
}

export interface PlaygroundRunRequest {
  prompt?: string;
  mock?: boolean;
  /** 不传默认为第一章 first-agent，保持向下兼容 */
  paradigm?: PlaygroundParadigm;
  framework?: FrameworkLabConfig;
}

type StreamEvent = FrameworkEvent | ParadigmEvent | MetaEvent;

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

export async function handlePlaygroundRun(
  payload: PlaygroundRunRequest,
  res: ServerResponse
): Promise<void> {
  const status = getRuntimeStatus();
  const paradigm: PlaygroundParadigm =
    payload.paradigm === 'react' ||
    payload.paradigm === 'plan' ||
    payload.paradigm === 'reflection' ||
    payload.paradigm === 'framework'
      ? payload.paradigm
      : 'first';
  const fwCfg = payload.framework ?? {};
  const fwStrategy: FrameworkStrategyMode =
    fwCfg.strategy === 'simple' || fwCfg.strategy === 'plan' || fwCfg.strategy === 'reflection'
      ? fwCfg.strategy
      : 'react';
  const fallbackPrompt =
    paradigm === 'first'
      ? DEFAULT_PROMPT
      : paradigm === 'framework'
        ? FRAMEWORK_DEFAULT_PROMPTS[fwStrategy]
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
    let stream: AsyncGenerator<FrameworkEvent | ParadigmEvent>;
    if (paradigm === 'framework') {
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
