import type { ChatCompletion } from 'openai/resources/chat/completions';
import { z } from 'zod';
import { defineTool } from '@paradigms/tools.js';
import { createAgent } from '@framework/core/create-agent.js';
import { createToolRegistry } from '@framework/tools/tool-registry.js';
import type { AgentInstance, LLMRequest } from '@framework/types.js';
import { createContextGuardPlugin } from '@infra/context/context-guard-plugin.js';
import { trajectoryFromEvents } from '@infra/eval/trajectory.js';
import type { AppEvent, CompleteFn, ExecutableTool, StarterConfig, StarterResult } from '../types.js';

type Stage = 'prelaunch' | 'release' | 'postlaunch';
const CHECKLIST: Array<{ id: string; stage: Stage; title: string; detail: string }> = [
  { id: 'pre-secrets', stage: 'prelaunch', title: '密钥与配置检查', detail: '确认生产环境密钥未写入仓库，且 .env 权限受控。' },
  { id: 'pre-build', stage: 'prelaunch', title: '依赖与构建产物审计', detail: '锁定依赖版本，确认构建产物与预期提交一致。' },
  { id: 'pre-rollback', stage: 'prelaunch', title: '回滚方案确认', detail: '准备可执行的回滚步骤，并确认数据兼容。' },
  { id: 'rel-canary', stage: 'release', title: '灰度发布与监控观察', detail: '先放小流量，盯住错误率与延迟曲线。' },
  { id: 'rel-oncall', stage: 'release', title: '变更公告与值班表', detail: '同步变更窗口，确认值班人与升级路径。' },
  { id: 'post-metrics', stage: 'postlaunch', title: '核心指标巡检', detail: '对照上线前基线检查关键业务指标。' },
  { id: 'post-feedback', stage: 'postlaunch', title: '用户反馈收集与复盘', detail: '收集首批反馈并记录待改进项。' },
];

const DEFAULT_PROMPT =
  '你是“上线小助手”，负责帮开发者核对上线检查项并估算 Token 成本。需要信息时先调用工具，再给出简明结论。';
const BASE_CONFIG: StarterConfig = {
  id: 'capstone-starter', name: '上线小助手', category: 'capstone-starter', mode: 'offline', model: 'fast',
  description: '把上线检查项查询、Token 成本估算、上下文守卫与执行轨迹拼成最小可运行骨架。',
  systemPrompt: DEFAULT_PROMPT,
  tools: ['lookup_checklist', 'estimate_budget'],
  params: { stage: 'prelaunch', promptTokens: 1200, completionTokens: 300, modelCalls: 2 },
};

// 两个示例工具：Zod schema 同时充当运行时校验器与 Function Calling 定义
const TOOLS = new Map<string, ExecutableTool>([
  ['lookup_checklist', defineTool({
    name: 'lookup_checklist',
    description: '按阶段或关键词查询上线检查项清单，返回 JSON：{ stage, keyword, count, items }。',
    schema: z.object({
      stage: z.enum(['prelaunch', 'release', 'postlaunch']).optional().describe('上线前/发布中/上线后'),
      keyword: z.string().optional().describe('关键词，如 回滚、监控、密钥'),
    }),
    execute: ({ stage, keyword }) => {
      const needle = keyword?.trim();
      const items = CHECKLIST.filter(
        (item) => (!stage || item.stage === stage) && (!needle || `${item.title}${item.detail}`.includes(needle))
      );
      return JSON.stringify({ stage: stage ?? 'all', keyword: needle ?? null, count: items.length, items });
    },
  })],
  ['estimate_budget', defineTool({
    name: 'estimate_budget',
    description: '按输入/输出 Token 数与单价估算成本（默认 2 元/百万输入、8 元/百万输出 Token）。',
    schema: z.object({
      promptTokens: z.number().int().nonnegative().describe('单次调用输入 Token 数'),
      completionTokens: z.number().int().nonnegative().describe('单次调用输出 Token 数'),
      modelCalls: z.number().int().positive().default(1),
      pricePerMillionInput: z.number().nonnegative().default(2),
      pricePerMillionOutput: z.number().nonnegative().default(8),
    }),
    execute: ({ promptTokens, completionTokens, modelCalls, pricePerMillionInput, pricePerMillionOutput }) => {
      const prompt = promptTokens * modelCalls;
      const completion = completionTokens * modelCalls;
      const cost = (prompt * pricePerMillionInput + completion * pricePerMillionOutput) / 1_000_000;
      return JSON.stringify({
        modelCalls, promptTokens: prompt, completionTokens: completion, totalTokens: prompt + completion,
        estimatedCost: Number(cost.toFixed(6)), currency: 'CNY',
      });
    },
  })],
]);

/** 构造最小合法 ChatCompletion：离线脚本也要带 usage，才能走通内核计量与轨迹统计 */
function makeCompletion(input: {
  content?: string | null;
  calls?: Array<{ name: string; args: Record<string, unknown> }>;
  promptTokens: number;
  completionTokens: number;
}): ChatCompletion {
  const calls = input.calls?.map((call, index) => ({
    id: `call-${call.name}-${index + 1}`, type: 'function' as const,
    function: { name: call.name, arguments: JSON.stringify(call.args) },
  }));
  return {
    id: `chatcmpl-starter-${globalThis.crypto.randomUUID()}`, object: 'chat.completion',
    created: Math.floor(Date.now() / 1000), model: 'starter-offline-script',
    choices: [{
      index: 0,
      message: { role: 'assistant' as const, content: input.content ?? null, ...(calls?.length ? { tool_calls: calls } : {}) },
      finish_reason: calls?.length ? 'tool_calls' : 'stop', logprobs: null,
    }],
    usage: {
      prompt_tokens: input.promptTokens, completion_tokens: input.completionTokens,
      total_tokens: input.promptTokens + input.completionTokens,
    },
  } as ChatCompletion;
}

/** 把工具 JSON Observation 拼成最终回答，保证离线剧本以真实工具结果收尾 */
function answerFromObservations(messages: LLMRequest['messages']): string {
  const names = new Map<string, string>();
  const parts: string[] = [];
  for (const message of messages) {
    if (message.role === 'assistant' && message.tool_calls) {
      for (const call of message.tool_calls) names.set(call.id, call.function.name);
    } else if (message.role === 'tool') {
      const name = names.get(message.tool_call_id);
      try {
        const data = JSON.parse(typeof message.content === 'string' ? message.content : '') as {
          items?: Array<{ title?: unknown }>; totalTokens?: number; estimatedCost?: number; currency?: string;
        };
        if (name === 'lookup_checklist' && Array.isArray(data.items)) {
          const titles = data.items.map((item) => item.title).filter((title): title is string => typeof title === 'string');
          parts.push(titles.length ? `上线检查项：${titles.join('、')}` : '上线检查项：当前条件下暂无匹配项');
        }
        if (name === 'estimate_budget' && typeof data.totalTokens === 'number') {
          parts.push(`Token 成本：共 ${data.totalTokens} Token，预计 ${String(data.estimatedCost)} ${data.currency ?? 'CNY'}`);
        }
      } catch {
        // 非 JSON 工具输出跳过，不影响其他结果汇总
      }
    }
  }
  return parts.length
    ? `已完成核对：${parts.join('；')}。建议先处理高风险检查项，再按估算控制模型调用次数。`
    : '任务完成：目前没有可汇总的工具结果。';
}

/** 离线脚本化模型：先按计划调工具收集事实，再根据 Observation 作答，全程零网络零费用 */
function createScriptedComplete(config: StarterConfig): CompleteFn {
  const params = config.params ?? {};
  const count = (value: unknown, fallback: number): number =>
    typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.floor(value) : fallback;
  const promptTokens = count(params.promptTokens, 1200);
  const completionTokens = count(params.completionTokens, 300);
  const modelCalls = Math.max(1, count(params.modelCalls, 2));
  const rawStage = params.stage;
  const fixedStage: Stage | undefined =
    rawStage === 'prelaunch' || rawStage === 'release' || rawStage === 'postlaunch' ? rawStage : undefined;

  return async (req) => {
    const available = new Set((req.tools ?? []).map((tool) => tool.function.name));
    const called = new Set<string>();
    for (const message of req.messages) {
      if (message.role === 'assistant') for (const call of message.tool_calls ?? []) called.add(call.function.name);
    }
    const user = [...req.messages].reverse().find((message) => message.role === 'user');
    const text = user && typeof user.content === 'string' ? user.content : '';
    const stage: Stage =
      fixedStage ?? (/上线后|复盘|巡检/.test(text) ? 'postlaunch' : /发布中|灰度/.test(text) ? 'release' : 'prelaunch');
    const plan: Array<{ name: string; args: Record<string, unknown> }> = [];
    if (available.has('lookup_checklist')) plan.push({ name: 'lookup_checklist', args: { stage } });
    if (available.has('estimate_budget')) {
      plan.push({ name: 'estimate_budget', args: { promptTokens, completionTokens, modelCalls } });
    }
    const next = plan.find((step) => !called.has(step.name));
    if (next) return makeCompletion({ calls: [next], promptTokens: 90 + called.size * 20, completionTokens: 28 });
    return makeCompletion({
      content: answerFromObservations(req.messages),
      promptTokens: 120 + called.size * 20,
      completionTokens: 48,
    });
  };
}

function normalizeConfig(config: StarterConfig): StarterConfig {
  return {
    ...BASE_CONFIG,
    ...config,
    id: config.id?.trim() || BASE_CONFIG.id,
    name: config.name?.trim() || BASE_CONFIG.name,
    mode: config.mode ?? BASE_CONFIG.mode,
    model: config.model ?? BASE_CONFIG.model,
    systemPrompt: config.systemPrompt ?? DEFAULT_PROMPT,
    tools: config.tools ?? BASE_CONFIG.tools,
    params: { ...(BASE_CONFIG.params ?? {}), ...(config.params ?? {}) },
  };
}

export interface StarterAgentOptions {
  complete?: CompleteFn;
  maxContextTokens?: number;
}

/** 创建起步 Agent：工具注册表 + 上下文守卫 + ReAct 内核 + 模型调用，返回标准 AgentInstance */
export function createStarterAgent(
  config: StarterConfig,
  options: StarterAgentOptions = {}
): AgentInstance {
  const normalized = normalizeConfig(config);
  const mode = normalized.mode ?? 'offline';
  if (mode === 'live' && !options.complete) {
    throw new Error(
      '【起步模板】live 模式必须通过 options.complete 注入模型调用函数；离线演示请使用 mode: "offline"。'
    );
  }
  // ① 工具注册表：只注册 config.tools 点名的工具，避免无关工具挤占模型注意力
  const tools = createToolRegistry(
    [...new Set(normalized.tools ?? [])]
      .map((name) => TOOLS.get(name))
      .filter((tool): tool is ExecutableTool => tool !== undefined)
  );
  // ② 上下文守卫：模型调用前按 Token 预算裁剪历史，工具输出过长时自动截断
  const contextGuard = createContextGuardPlugin({ maxTokens: options.maxContextTokens ?? 4096 });
  // ③ 推理内核默认 react；离线用脚本化 complete 零费用跑通，live 复用调用方传入的真实 complete
  const complete = mode === 'live' ? options.complete! : createScriptedComplete(normalized);
  return createAgent({
    name: normalized.name,
    systemPrompt: normalized.systemPrompt ?? DEFAULT_PROMPT,
    model: normalized.model ?? 'fast',
    tools,
    plugins: [contextGuard],
    complete,
  });
}

/** 一键运行起步模板：合并配置 → 执行 Agent → trajectoryFromEvents 生成轨迹 → 汇总 StarterResult */
export async function runStarterDemo(
  input: string,
  config: Partial<StarterConfig> = {},
  options: { complete?: CompleteFn } = {}
): Promise<StarterResult> {
  const merged = normalizeConfig({
    ...BASE_CONFIG,
    ...config,
    name: config.name ?? BASE_CONFIG.name,
    params: { ...(BASE_CONFIG.params ?? {}), ...(config.params ?? {}) },
  });
  const startedAt = Date.now();
  try {
    const agent = createStarterAgent(merged, options);
    const collected = await agent.collect(input);
    const durationMs = collected.durationMs ?? Date.now() - startedAt;
    // ④ 轨迹投影：把事件流压缩成可评估的 tool_call / tool_result / answer 步骤
    const trajectory = trajectoryFromEvents({
      runId: `starter-${globalThis.crypto.randomUUID()}`,
      input,
      events: collected.events,
      usage: collected.usage,
      durationMs,
    });
    const errorEvent = collected.events.find(
      (event): event is Extract<AppEvent, { type: 'error' }> => event.type === 'error'
    );
    const ok = trajectory.succeeded && !errorEvent;
    return {
      starterId: merged.id,
      name: merged.name,
      ok,
      output: collected.answer,
      events: collected.events,
      data: {
        mode: merged.mode ?? 'offline',
        tools: agent.tools.list().map((tool) => tool.name),
        params: merged.params ?? {},
        trajectory,
      },
      usage: collected.usage,
      durationMs,
      ...(errorEvent ? { error: errorEvent.message } : {}),
    };
  } catch (error) {
    return {
      starterId: merged.id,
      name: merged.name,
      ok: false,
      output: '',
      events: [],
      data: { mode: merged.mode ?? 'offline' },
      usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0, modelCalls: 0 },
      durationMs: Date.now() - startedAt,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}
