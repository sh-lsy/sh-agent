import { z } from 'zod';
import { resolveModel } from '@fundamentals/llm-client.js';
import { createDefaultComplete, type CompleteFn } from './complete.js';
import { completeStructured } from './structured.js';
import type { ParadigmEvent } from './types.js';

/**
 * 评审意见 schema：取代原版「无需改进」子串匹配。
 * 注意 refine 编码了一条跨字段语义不变量：passed=true 时 issues 必须为空——
 * Zod 不仅能校验字段类型，还能校验字段之间的逻辑关系。
 */
export const critiqueSchema = z
  .object({
    passed: z.boolean().describe('是否达到验收标准；仅当无需任何改进时为 true'),
    issues: z.array(z.string()).describe('具体问题列表；passed=true 时必须为空'),
    suggestions: z.array(z.string()).describe('可执行的改进建议列表；passed=true 时为空'),
  })
  .refine((c) => !c.passed || c.issues.length === 0, {
    message: 'passed 为 true 时 issues 必须为空（不能一边说通过一边列问题）',
    path: ['issues'],
  });
export type Critique = z.infer<typeof critiqueSchema>;

/** 类型化轨迹记忆：取代原版 Memory 类的字符串拼接 */
export type TrajectoryRecord =
  | { kind: 'draft'; iteration: number; content: string }
  | { kind: 'critique'; iteration: number; critique: Critique };

const GENERATOR_SYSTEM_PROMPT = `你是一位资深 TypeScript 程序员。请根据任务要求编写代码。
要求：完整的函数签名、文档注释，遵循 TypeScript 严格模式。
只输出代码本身，不要任何额外解释。`;

const CRITIC_SYSTEM_PROMPT = `你是一位极其严格的代码评审专家，对算法效率与正确性有极致要求。
请审查给定代码是否满足原始任务，重点分析时间复杂度，寻找算法层面更优的解法。
只输出一个 JSON 对象，不要任何其他文字，格式如下：
{"passed": false, "issues": ["具体问题"], "suggestions": ["可执行的改进建议"]}
只有当代码在算法层面已无需改进时，才输出 passed=true 且 issues/suggestions 为空数组。`;

const REFINER_SYSTEM_PROMPT = `你是一位资深 TypeScript 程序员。请根据评审专家的反馈优化你的代码。
只输出优化后的完整代码（含函数签名与文档注释），不要任何额外解释。`;

export interface ReflectionOptions {
  /** 最多评审轮数（不含初始生成），默认 2 */
  maxIterations?: number;
  /** 生成/修正角色：高频产出，默认 fast */
  generatorModel?: string;
  /** 评审角色：挑刺需要慢思考，默认 reasoning（须与网关能力对齐） */
  criticModel?: string;
  signal?: AbortSignal;
  complete?: CompleteFn;
}

/**
 * Reflection：生成 → 评审 → 修正闭环。
 *
 * 与原版 Reflection.py 的对照：
 * - 停止条件：「无需改进」子串匹配 → 结构化 Critique.passed（跨字段不变量由 Zod 保证）；
 * - 记忆：字符串拼接 → 类型化轨迹记录（draft / critique）；
 * - 角色：单一模型 → generator=fast / critic=reasoning 角色路由；
 * - 输出：print → AsyncGenerator<ParadigmEvent>（draft / critique 为范式专属事件）；
 * - 成本：usage 全程计量（含评审重试），中止信号随时止损。
 *
 * 成本提醒：每轮至少两次计费调用，且上下文携带完整草稿与反馈——
 * Reflection 是三个范式里最贵的，只用于有明确验收标准的高价值输出。
 */
export async function* runReflection(
  task: string,
  options: ReflectionOptions = {}
): AsyncGenerator<ParadigmEvent> {
  const {
    maxIterations = 2,
    generatorModel = resolveModel('fast'),
    criticModel = resolveModel('reasoning'),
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
  const trajectory: TrajectoryRecord[] = [];

  // ① 初始生成
  let draft: string;
  try {
    const response = await complete({
      model: generatorModel,
      messages: [
        { role: 'system', content: GENERATOR_SYSTEM_PROMPT },
        { role: 'user', content: `任务：${task}` },
      ],
      signal,
    });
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
        round: 0,
      };
    }
    draft = response.choices[0]?.message?.content?.trim() ?? '';
    if (!draft) {
      yield { type: 'error', message: '初始生成返回空内容，任务终止。' };
      return;
    }
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    yield { type: 'error', message: `初始生成失败（LLM 通信错误）：${msg}` };
    return;
  }
  yield { type: 'draft', iteration: 0, content: draft };
  trajectory.push({ kind: 'draft', iteration: 0, content: draft });

  // ② 评审-修正循环
  let lastCritique: Critique | null = null;
  for (let i = 1; i <= maxIterations; i++) {
    if (signal?.aborted) {
      yield { type: 'error', message: '运行已中止（客户端断开或超时），不再发起新的计费请求。', round: i };
      return;
    }

    // a. 结构化评审（复用 structured.ts：校验失败回灌重试）
    const retries: string[] = [];
    const criticUsage = { promptTokens: 0, completionTokens: 0, totalTokens: 0 };
    let critique: Critique;
    try {
      critique = await completeStructured({
        complete,
        model: criticModel,
        schema: critiqueSchema,
        systemPrompt: CRITIC_SYSTEM_PROMPT,
        userPrompt: `# 原始任务：\n${task}\n\n# 待审查的代码：\n${draft}\n\n请输出评审 JSON。`,
        signal,
        onRetry: ({ attempt, error }) => retries.push(`第 ${attempt} 次尝试校验失败：${error}`),
        onUsage: (u) => {
          criticUsage.promptTokens += u.promptTokens;
          criticUsage.completionTokens += u.completionTokens;
          criticUsage.totalTokens += u.totalTokens;
        },
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      yield { type: 'error', message: `评审失败（第 ${i} 轮）：${msg}`, round: i };
      return;
    }

    sessionPromptTokens += criticUsage.promptTokens;
    sessionTotalTokens += criticUsage.totalTokens;
    if (criticUsage.totalTokens > 0) {
      yield { type: 'usage', ...criticUsage, sessionPromptTokens, sessionTotalTokens, round: i };
    }
    if (retries.length > 0) {
      yield { type: 'thought', content: `评审输出经历了 ${retries.length} 次校验重试：\n${retries.join('\n')}`, round: i };
    }
    yield {
      type: 'critique',
      iteration: i,
      passed: critique.passed,
      issues: critique.issues,
      suggestions: critique.suggestions,
      round: i,
    };
    trajectory.push({ kind: 'critique', iteration: i, critique });
    lastCritique = critique;

    if (critique.passed) break;
    if (i === maxIterations) break; // 轮数用尽：返回最后一版，并如实说明未通过

    // b. 按反馈修正：上下文 = 原始任务 + 上一版草稿 + 结构化反馈
    try {
      const response = await complete({
        model: generatorModel,
        messages: [
          { role: 'system', content: REFINER_SYSTEM_PROMPT },
          {
            role: 'user',
            content: [
              `# 原始任务：\n${task}`,
              `# 你上一轮的代码：\n${draft}`,
              `# 评审员反馈：\n问题：${critique.issues.join('；')}\n建议：${critique.suggestions.join('；')}`,
              '请输出优化后的完整代码。',
            ].join('\n\n'),
          },
        ],
        signal,
      });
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
          round: i,
        };
      }
      const refined = response.choices[0]?.message?.content?.trim() ?? '';
      if (!refined) {
        yield { type: 'error', message: `第 ${i} 轮修正返回空内容，任务终止。`, round: i };
        return;
      }
      draft = refined;
      yield { type: 'draft', iteration: i, content: draft };
      trajectory.push({ kind: 'draft', iteration: i, content: draft });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      yield { type: 'error', message: `第 ${i} 轮修正失败（LLM 通信错误）：${msg}`, round: i };
      return;
    }
  }

  // ③ 收尾：如实说明评审状态，绝不把「未通过」包装成「完成」
  if (lastCritique && !lastCritique.passed) {
    yield {
      type: 'thought',
      content: `已达到最大反思轮数（${maxIterations}），评审仍未通过，返回最后一版。遗留问题：${lastCritique.issues.join('；')}`,
    };
  }
  yield { type: 'final_answer', content: draft };
}