import { z } from 'zod';
import type { ChatCompletion } from 'openai/resources/chat/completions';
import { resolveModel } from '@fundamentals/llm-client.js';
import { createDefaultComplete, type CompleteFn } from './complete.js';
import { completeStructured } from './structured.js';
import type { ParadigmEvent } from './types.js';

/**
 * 计划 schema：单一真理源。
 * 原版输出 ```python 代码块 + ast.literal_eval；现在是 Zod 校验的 JSON 对象。
 * 步数约束 1~10：防止模型「洋洋洒洒」——计划爆炸就是成本爆炸。
 */
export const planSchema = z.object({
  steps: z
    .array(
      z.object({
        task: z.string().min(1).describe('一个独立可执行的子任务描述'),
      })
    )
    .min(1)
    .max(10),
});
export type Plan = z.infer<typeof planSchema>;

const PLANNER_SYSTEM_PROMPT = `你是一个顶级的任务规划专家。请把用户的复杂问题分解成有序、独立可执行的子任务列表。
要求：
1. 每个步骤必须是具体、可独立执行的子任务，按逻辑顺序排列；
2. 步骤数量尽量少（通常 2~6 步），不要编造不必要的步骤；
3. 只输出一个 JSON 对象，不要任何其他文字，格式如下：
{"steps": [{"task": "步骤描述"}, {"task": "步骤描述"}]}`;

const EXECUTOR_SYSTEM_PROMPT = `你是一位顶级的任务执行专家。请严格按照给定的计划，一步步解决问题。
你将收到：原始问题、完整计划、已完成步骤的结果、当前步骤。
请只专注解决「当前步骤」，仅输出该步骤的结果，不要任何额外解释或对话。`;

export interface PlanAndSolveOptions {
  /** 规划者角色：任务拆解需要慢思考，默认 reasoning（须与网关能力对齐） */
  plannerModel?: string;
  /** 执行者角色：单步执行高频简单，默认 fast */
  executorModel?: string;
  signal?: AbortSignal;
  complete?: CompleteFn;
}

/**
 * Plan-and-Solve：先规划，后执行。
 *
 * 与原版 Plan_and_solve.py 的对照：
 * - 计划：```python 代码块 + ast.literal_eval → Zod 校验的结构化 JSON（失败回灌错误重试）；
 * - 角色路由：Planner 用 reasoning（拆解需要慢思考），Executor 用 fast（单步高频简单）；
 * - 输出：print → AsyncGenerator<ParadigmEvent>（plan / step_start / step_result 为范式专属事件）；
 * - 停止：中止信号 + 步数上限（schema 约束）+ 空结果中断；usage 全程计量。
 *
 * 已知边界（与原版一致，留作练习）：
 * - Executor 纯聊天、不带工具（练习：步骤内嵌小 ReAct）；
 * - 无重规划（练习：步骤失败时重新生成剩余计划）；
 * - 最终答案 = 最后一步结果（练习：追加汇总步）。
 */
export async function* runPlanAndSolve(
  question: string,
  options: PlanAndSolveOptions = {}
): AsyncGenerator<ParadigmEvent> {
  const {
    plannerModel = resolveModel('reasoning'),
    executorModel = resolveModel('fast'),
    signal,
  } = options;

  let complete: CompleteFn;
  try {
    complete = options.complete ?? createDefaultComplete();
  } catch (err: unknown) {
    yield { type: 'error', message: err instanceof Error ? err.message : String(err) };
    return;
  }

  if (signal?.aborted) {
    yield { type: 'error', message: '运行已中止，不再发起新的计费请求。' };
    return;
  }

  let sessionPromptTokens = 0;
  let sessionTotalTokens = 0;

  // ① 规划阶段：结构化输出 + Zod 校验 + 错误回灌重试。
  // 重试与计量通过回调收集，成功后统一发事件——重试也花钱，成本必须可见。
  const retries: string[] = [];
  const planUsage = { promptTokens: 0, completionTokens: 0, totalTokens: 0 };
  let plan: Plan;
  try {
    plan = await completeStructured({
      complete,
      model: plannerModel,
      schema: planSchema,
      systemPrompt: PLANNER_SYSTEM_PROMPT,
      userPrompt: `问题：${question}\n请输出计划 JSON。`,
      signal,
      onRetry: ({ attempt, error }) => retries.push(`第 ${attempt} 次尝试校验失败：${error}`),
      onUsage: (u) => {
        planUsage.promptTokens += u.promptTokens;
        planUsage.completionTokens += u.completionTokens;
        planUsage.totalTokens += u.totalTokens;
      },
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    const hint = /model/i.test(msg)
      ? '（请检查规划模型是否存在于当前网关，可用 plannerModel 或 MODEL_REASONING 指定）'
      : '';
    yield { type: 'error', message: `规划失败：${msg}${hint}` };
    return;
  }

  sessionPromptTokens += planUsage.promptTokens;
  sessionTotalTokens += planUsage.totalTokens;
  if (planUsage.totalTokens > 0) {
    yield { type: 'usage', ...planUsage, sessionPromptTokens, sessionTotalTokens };
  }
  if (retries.length > 0) {
    yield { type: 'thought', content: `计划输出经历了 ${retries.length} 次校验重试：\n${retries.join('\n')}` };
  }
  yield { type: 'plan', steps: plan.steps };

  // ② 执行阶段：每步上下文 = 原始问题 + 完整计划 + 历史结果 + 当前步骤。
  // 目标聚焦、上下文小——这正是 Plan-and-Solve 相比长链 ReAct 省 token、少迷航的地方。
  const results: { step: number; task: string; output: string }[] = [];

  for (const [i, step] of plan.steps.entries()) {
    if (signal?.aborted) {
      yield { type: 'error', message: '运行已中止（客户端断开或超时），不再发起新的计费请求。', round: i + 1 };
      return;
    }
    const stepNo = i + 1;
    yield { type: 'step_start', step: stepNo, task: step.task, round: stepNo };

    const historyText = results.length
      ? results.map((r) => `步骤 ${r.step}: ${r.task}\n结果: ${r.output}`).join('\n\n')
      : '无';
    const userPrompt = [
      `# 原始问题:\n${question}`,
      `# 完整计划:\n${plan.steps.map((s, j) => `${j + 1}. ${s.task}`).join('\n')}`,
      `# 历史步骤与结果:\n${historyText}`,
      `# 当前步骤:\n第 ${stepNo} 步: ${step.task}`,
      '请仅输出针对「当前步骤」的回答:',
    ].join('\n\n');

    let response: ChatCompletion;
    try {
      response = await complete({
        model: executorModel,
        messages: [
          { role: 'system', content: EXECUTOR_SYSTEM_PROMPT },
          { role: 'user', content: userPrompt },
        ],
        signal,
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      yield { type: 'error', message: `第 ${stepNo} 步执行失败（LLM 通信错误）：${msg}`, round: stepNo };
      return;
    }

    const usage = response.usage;
    if (usage) {
      sessionPromptTokens += usage.prompt_tokens ?? 0;
      sessionTotalTokens += usage.total_tokens ?? 0;
      yield {
        type: 'usage',
        promptTokens: usage.prompt_tokens ?? 0,
        completionTokens: usage.completion_tokens ?? 0,
        totalTokens: usage.total_tokens ?? 0,
        sessionPromptTokens,
        sessionTotalTokens,
        round: stepNo,
      };
    }

    const output = response.choices[0]?.message?.content?.trim() ?? '';
    if (!output) {
      yield { type: 'error', message: `第 ${stepNo} 步返回空内容，计划执行中断。`, round: stepNo };
      return;
    }

    yield { type: 'step_result', step: stepNo, task: step.task, output, round: stepNo };
    results.push({ step: stepNo, task: step.task, output });
  }

  // ③ 最终答案 = 最后一步结果（与原版同一约定）。
  // 改进空间：追加一个「汇总步」把所有结果整合成对原始问题的完整回答（见练习）。
  const last = results[results.length - 1];
  yield { type: 'final_answer', content: last.output };
}