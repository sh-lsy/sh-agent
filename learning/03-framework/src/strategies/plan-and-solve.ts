import type { ChatCompletionMessageParam } from 'openai/resources/chat/completions';
import { z } from 'zod';
import type { ModelRole } from '@fundamentals/llm-client.js';
import { formatZodIssues } from '@paradigms/tools.js';
import type { PlanStep } from '@paradigms/types.js';
import type { AgentContext, AgentStrategy, FrameworkEvent, StrategyRuntime } from '../types.js';
import {
  abortMessage,
  emitUsage,
  getMessage,
  resolveRole,
  runToolRound,
  toToolCallInputs,
} from './shared.js';

/**
 * 计划 schema：单一真理源。
 * 原版用 ```python 代码块 + ast.literal_eval；这里换成 Zod 校验的 JSON。
 * 步数上限 10 是成本护栏：计划爆炸就是上下文与 token 爆炸。
 */
export const frameworkPlanSchema = z.object({
  steps: z
    .array(z.object({ task: z.string().min(1).describe('一个独立可执行的子任务描述') }))
    .min(1)
    .max(10),
});
export type FrameworkPlan = z.infer<typeof frameworkPlanSchema>;

const PLANNER_SYSTEM_PROMPT = `你是一个顶级的任务规划专家。请把用户的复杂问题拆解成有序、独立可执行的子任务。
要求：
1. 每个步骤都必须具体、可独立执行，并按逻辑顺序排列；
2. 步骤数量尽量少（通常 2~6 步），不要编造不必要的步骤；
3. 只输出一个 JSON 对象，不要任何其他文字，格式如下：
{"steps": [{"task": "步骤描述"}, {"task": "步骤描述"}]}`;

const SOLVER_SYSTEM_PROMPT = `你是一位严谨的任务执行专家。请严格按给定计划逐步解决问题。
你会收到：原始问题、完整计划、已完成步骤的结果、当前步骤。
只专注解决「当前步骤」，仅输出该步骤的结果，不要额外的客套或解释。
需要计算或事实数据时，优先调用工具，不要凭空编造。`;

const SUMMARIZER_SYSTEM_PROMPT = `你是一位擅长整合信息的分析师。请基于原始问题与各步骤的执行结果，给出最终答案。
只输出最终答案本身；不要复述步骤过程，不要提及"根据计划"之类的内部细节。`;

export interface PlanAndSolveStrategyOptions {
  /** 规划角色：拆解需要慢思考，默认 reasoning */
  plannerRole?: ModelRole;
  /** 执行/汇总角色：单步执行高频简单，默认 fast */
  solverRole?: ModelRole;
  /** 每个步骤内允许的工具调用轮数（默认 1，置 0 表示步骤内禁用工具） */
  maxSteps?: number;
  /** 步骤内工具轮数的补充上限（显式表达「默认 1」的语义） */
  maxToolRoundsPerStep?: number;
  /** 规划输出的最大尝试次数（含首次），默认 2 */
  maxPlanAttempts?: number;
}

/**
 * 把模型输出解析成计划。
 * 容忍 markdown 代码围栏，并优先从文本中截取第一个 JSON 对象：
 * 规划模型偶尔会加一句「以下是计划」，为此整轮失败不值得。
 */
function parsePlanText(text: string): { ok: true; steps: PlanStep[] } | { ok: false; error: string } {
  const trimmed = text.trim().replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/i, '$1');
  const candidates = [trimmed];
  const start = trimmed.indexOf('{');
  const end = trimmed.lastIndexOf('}');
  if (start >= 0 && end > start) candidates.push(trimmed.slice(start, end + 1));

  let lastError = '输出不是合法 JSON';
  for (const candidate of candidates) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(candidate);
    } catch {
      continue;
    }
    const result = frameworkPlanSchema.safeParse(parsed);
    if (result.success) return { ok: true, steps: result.data.steps };
    lastError = formatZodIssues(result.error);
  }
  return { ok: false, error: lastError };
}

/**
 * Plan-and-Solve 策略：先规划，再逐步执行，最后汇总。
 *
 * 执行一步的上下文 = 原始问题 + 完整计划 + 历史结果 + 当前步骤，
 * 目标聚焦、上下文小，这正是它相比长链 ReAct 省 token、少迷航的原因。
 * 与原版的差异：步骤内可以选择性地调用工具（经由 runtime，因此受插件约束）。
 */
export function createPlanAndSolveStrategy(options: PlanAndSolveStrategyOptions = {}): AgentStrategy {
  const plannerRole = options.plannerRole ?? 'reasoning';
  const solverRole = options.solverRole ?? 'fast';
  const maxSteps = Math.max(1, Math.floor(options.maxSteps ?? 10));
  const maxToolRounds = Math.max(0, Math.floor(options.maxToolRoundsPerStep ?? 1));
  const maxPlanAttempts = Math.max(1, Math.floor(options.maxPlanAttempts ?? 2));

  return {
    name: 'plan-and-solve',
    async *execute(ctx: AgentContext, runtime: StrategyRuntime): AsyncGenerator<FrameworkEvent> {
      const question = ctx.input;

      if (ctx.signal?.aborted) {
        yield { type: 'error', message: abortMessage('客户端断开或超时') };
        return;
      }

      // ① 规划：结构化输出 + Zod 校验 + 错误回灌重试
      const plannerModel = resolveRole(plannerRole, 'reasoning');
      const planMessages: ChatCompletionMessageParam[] = [
        { role: 'system', content: PLANNER_SYSTEM_PROMPT },
        { role: 'user', content: `问题：${question}\n请输出计划 JSON。` },
      ];

      let steps: PlanStep[] | undefined;
      let lastError = '未知错误';
      for (let attempt = 1; attempt <= maxPlanAttempts; attempt++) {
        if (ctx.signal?.aborted) {
          yield { type: 'error', message: abortMessage('规划阶段'), round: attempt };
          return;
        }
        const res = await runtime.complete({ model: plannerModel, messages: planMessages, signal: ctx.signal });
        yield* emitUsage(ctx, res);

        const text = getMessage(res)?.content ?? '';
        const parsed = parsePlanText(text);
        if (parsed.ok) {
          steps = parsed.steps;
          break;
        }

        lastError = parsed.error;
        if (attempt < maxPlanAttempts) {
          // 把「原始输出 + 可读错误」一起回灌，模型才能针对性地修正
          planMessages.push({ role: 'assistant', content: text });
          planMessages.push({
            role: 'user',
            content: `上面的输出不符合约定（${lastError}）。请只输出一个符合 {"steps":[...]} 结构的合法 JSON 对象。`,
          });
        }
      }

      if (!steps) {
        yield { type: 'error', message: `规划失败：${maxPlanAttempts} 次尝试后仍无法得到合法计划（${lastError}）。` };
        return;
      }

      // 规划模型可能给出超出策略预算的长计划：截断，而不是让成本失控
      if (steps.length > maxSteps) steps = steps.slice(0, maxSteps);
      yield { type: 'plan', steps };

      // ② 逐步执行
      const results: { step: number; task: string; output: string }[] = [];
      const tools = maxToolRounds > 0 && ctx.tools.list().length > 0 ? ctx.tools.toOpenAITools() : undefined;

      for (const [index, step] of steps.entries()) {
        const stepNo = index + 1;
        if (ctx.signal?.aborted) {
          yield { type: 'error', message: abortMessage('步骤执行前'), round: stepNo };
          return;
        }
        yield { type: 'step_start', step: stepNo, task: step.task, round: stepNo };

        const historyText =
          results.length > 0
            ? results.map((r) => `步骤 ${r.step}: ${r.task}\n结果: ${r.output}`).join('\n\n')
            : '无';
        const messages: ChatCompletionMessageParam[] = [
          { role: 'system', content: SOLVER_SYSTEM_PROMPT },
          {
            role: 'user',
            content: [
              `# 原始问题:\n${question}`,
              `# 完整计划:\n${steps.map((s, i) => `${i + 1}. ${s.task}`).join('\n')}`,
              `# 历史步骤与结果:\n${historyText}`,
              `# 当前步骤:\n第 ${stepNo} 步: ${step.task}`,
              '请仅输出针对「当前步骤」的结果:',
            ].join('\n\n'),
          },
        ];

        let stepOutput = '';
        for (let toolRound = 1; toolRound <= maxToolRounds + 1; toolRound++) {
          const exposeTools = toolRound <= maxToolRounds ? tools : undefined;
          const res = await runtime.complete({
            model: resolveRole(solverRole, 'fast'),
            messages,
            tools: exposeTools,
            signal: ctx.signal,
          });
          yield* emitUsage(ctx, res, stepNo);

          const message = getMessage(res);
          if (!message) {
            yield { type: 'error', message: `第 ${stepNo} 步返回空消息，计划执行中断。`, round: stepNo };
            return;
          }

          if (exposeTools && message.tool_calls?.length) {
            const outcome = yield* runToolRound(runtime, message, toToolCallInputs(message), stepNo);
            messages.push(...outcome.messages);
            if (ctx.signal?.aborted) {
              yield { type: 'error', message: abortMessage('步骤工具执行后'), round: stepNo };
              return;
            }
            continue;
          }

          stepOutput = message.content?.trim() ?? '';
          break;
        }

        if (!stepOutput) {
          yield { type: 'error', message: `第 ${stepNo} 步返回空内容，计划执行中断。`, round: stepNo };
          return;
        }

        yield { type: 'step_result', step: stepNo, task: step.task, output: stepOutput, round: stepNo };
        results.push({ step: stepNo, task: step.task, output: stepOutput });
      }

      // ③ 汇总：原版直接拿最后一步当答案，对多步任务是错的；
      // 这里追加一次汇总调用，把各步结果整合成对原始问题的完整回答
      if (ctx.signal?.aborted) {
        yield { type: 'error', message: abortMessage('汇总阶段') };
        return;
      }

      const summaryMessages: ChatCompletionMessageParam[] = [
        { role: 'system', content: SUMMARIZER_SYSTEM_PROMPT },
        {
          role: 'user',
          content: [
            `# 原始问题:\n${question}`,
            `# 执行结果:\n${results.map((r) => `步骤 ${r.step}（${r.task}）:\n${r.output}`).join('\n\n')}`,
            '请整合以上结果，给出最终答案。',
          ].join('\n\n'),
        },
      ];

      const summary = await runtime.complete({ model: resolveRole(solverRole, 'fast'), messages: summaryMessages, signal: ctx.signal });
      yield* emitUsage(ctx, summary);
      const answer = getMessage(summary)?.content?.trim() || results.at(-1)?.output || '';
      yield { type: 'final_answer', content: answer };
    },
  };
}

/** 默认 Plan-and-Solve 实例 */
export const planAndSolveStrategy: AgentStrategy = createPlanAndSolveStrategy();
