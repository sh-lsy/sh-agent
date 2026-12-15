import type { ChatCompletionMessageParam } from 'openai/resources/chat/completions';
import { z } from 'zod';
import type { ModelRole } from '@fundamentals/llm-client.js';
import { formatZodIssues } from '@paradigms/tools.js';
import type { AgentContext, AgentStrategy, FrameworkEvent, StrategyRuntime } from '../types.js';
import { abortMessage, emitUsage, getMessage, resolveRole } from './shared.js';

/**
 * 评审意见 schema。
 * refine 编码了一条跨字段不变量：passed=true 时 issues / suggestions 必须为空。
 * 否则模型会一边说通过一边列问题，下游无法据此判断是否真的收敛。
 */
export const frameworkCritiqueSchema = z
  .object({
    passed: z.boolean().describe('是否达到验收标准；仅当无需任何改进时为 true'),
    issues: z.array(z.string()).describe('具体问题列表；passed=true 时必须为空'),
    suggestions: z.array(z.string()).describe('可执行的改进建议列表；passed=true 时必须为空'),
  })
  .refine((c) => !c.passed || (c.issues.length === 0 && c.suggestions.length === 0), {
    message: 'passed 为 true 时 issues 与 suggestions 必须为空（不能一边说通过一边列问题）',
    path: ['issues'],
  });
export type FrameworkCritique = z.infer<typeof frameworkCritiqueSchema>;

const GENERATOR_SYSTEM_PROMPT = `你是一位资深中文写作与方案设计专家。请按任务要求给出完整、可直接使用的结果。
只输出结果本身，不要任何额外的解释或客套。`;

const CRITIC_SYSTEM_PROMPT = `你是一位极其严格的评审专家，关注正确性、完整性与可执行性。
请审查给定内容是否满足原始任务要求，指出最关键的不足。
只输出一个 JSON 对象，不要任何其他文字，格式如下：
{"passed": false, "issues": ["具体问题"], "suggestions": ["可执行的改进建议"]}
只有当内容已无需改进时，才输出 passed=true 且 issues/suggestions 为空数组。`;

const REFINER_SYSTEM_PROMPT = `你是一位资深专家。请根据评审反馈优化你的结果，保留原有的正确部分，只针对性修订被指出的问题。
只输出修订后的完整结果，不要只输出改动片段，也不要额外解释。`;

export interface ReflectionStrategyOptions {
  /** 最多评审轮数（不含初始生成），默认 2 */
  maxIterations?: number;
  /** 评审角色：挑错需要慢思考，默认 reasoning */
  criticRole?: ModelRole;
  /** 生成/修订角色，默认沿用 ctx.modelRole */
  generatorRole?: ModelRole;
  /** 评审输出的最大尝试次数（含首次），默认 2 */
  maxCritiqueAttempts?: number;
}

function parseCritiqueText(text: string): { ok: true; critique: FrameworkCritique } | { ok: false; error: string } {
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
    const result = frameworkCritiqueSchema.safeParse(parsed);
    if (result.success) return { ok: true, critique: result.data };
    lastError = formatZodIssues(result.error);
  }
  return { ok: false, error: lastError };
}

/**
 * Reflection 策略：生成 → 评审 → 修订闭环。
 *
 * 与原版 Reflection.py 的差异：
 * - 停止条件：「无需改进」子串匹配 → 结构化 Critique.passed（跨字段不变量由 Zod 保证）；
 * - 每次模型调用都经由 runtime，评审重试同样计入 ctx.usage；
 * - 轮数用尽仍未通过时如实说明，绝不把「未通过」包装成「完成」。
 *
 * 成本提醒：每轮至少两次计费调用，且上下文带着完整草稿，是四种策略里最贵的，
 * 只用于有明确验收标准的高价值输出（方案、代码、文案）。
 */
export function createReflectionStrategy(options: ReflectionStrategyOptions = {}): AgentStrategy {
  const maxIterations = Math.max(1, Math.floor(options.maxIterations ?? 2));
  const criticRole = options.criticRole ?? 'reasoning';
  const generatorRole = options.generatorRole;
  const maxCritiqueAttempts = Math.max(1, Math.floor(options.maxCritiqueAttempts ?? 2));

  return {
    name: 'reflection',
    async *execute(ctx: AgentContext, runtime: StrategyRuntime): AsyncGenerator<FrameworkEvent> {
      const task = ctx.input;
      const draftModel = resolveRole(generatorRole ?? ctx.modelRole, 'fast');
      const critiqueModel = resolveRole(criticRole, 'reasoning');

      if (ctx.signal?.aborted) {
        yield { type: 'error', message: abortMessage('客户端断开或超时') };
        return;
      }

      const taskContext = (await ctx.memory.getMessages()).slice(0, -1);

      // ① 初稿
      const draftMessages: ChatCompletionMessageParam[] = [
        ...taskContext,
        { role: 'system', content: GENERATOR_SYSTEM_PROMPT },
        { role: 'user', content: `任务：${task}` },
      ];
      let draft: string;
      {
        const res = await runtime.complete({ model: draftModel, messages: draftMessages, signal: ctx.signal });
        yield* emitUsage(ctx, res, 0);
        draft = getMessage(res)?.content?.trim() ?? '';
        if (!draft) {
          yield { type: 'error', message: '初始生成返回空内容，任务终止。' };
          return;
        }
      }
      yield { type: 'draft', iteration: 0, content: draft };

      // ② 评审-修订循环
      let lastCritique: FrameworkCritique | undefined;

      for (let i = 1; i <= maxIterations; i++) {
        if (ctx.signal?.aborted) {
          yield { type: 'error', message: abortMessage('评审前'), round: i };
          return;
        }

        // a. 结构化评审：校验失败把错误回灌重试
        const critiqueMessages: ChatCompletionMessageParam[] = [
          { role: 'system', content: CRITIC_SYSTEM_PROMPT },
          { role: 'user', content: `# 原始任务：\n${task}\n\n# 待审查的内容：\n${draft}\n\n请输出评审 JSON。` },
        ];
        let critique: FrameworkCritique | undefined;
        let lastError = '未知错误';
        for (let attempt = 1; attempt <= maxCritiqueAttempts; attempt++) {
          const res = await runtime.complete({
            model: critiqueModel,
            messages: critiqueMessages,
            jsonMode: true,
            signal: ctx.signal,
          });
          yield* emitUsage(ctx, res, i);

          const text = getMessage(res)?.content ?? '';
          const parsed = parseCritiqueText(text);
          if (parsed.ok) {
            critique = parsed.critique;
            break;
          }
          lastError = parsed.error;
          if (attempt < maxCritiqueAttempts) {
            critiqueMessages.push({ role: 'assistant', content: text });
            critiqueMessages.push({
              role: 'user',
              content: `上面的输出不符合约定（${lastError}）。请只输出符合 {"passed":boolean,"issues":string[],"suggestions":string[]} 的合法 JSON。`,
            });
          }
        }

        if (!critique) {
          yield { type: 'error', message: `评审失败（第 ${i} 轮）：${maxCritiqueAttempts} 次尝试后仍无法得到合法评审结果（${lastError}）。`, round: i };
          return;
        }

        lastCritique = critique;
        yield {
          type: 'critique',
          iteration: i,
          passed: critique.passed,
          issues: critique.issues,
          suggestions: critique.suggestions,
          round: i,
        };

        if (critique.passed) break;
        if (i === maxIterations) break;

        // b. 按反馈修订：上下文 = 原始任务 + 上一版 + 结构化反馈
        if (ctx.signal?.aborted) {
          yield { type: 'error', message: abortMessage('修订前'), round: i };
          return;
        }
        const refineMessages: ChatCompletionMessageParam[] = [
          { role: 'system', content: REFINER_SYSTEM_PROMPT },
          {
            role: 'user',
            content: [
              `# 原始任务：\n${task}`,
              `# 你上一轮的产出：\n${draft}`,
              `# 评审反馈：\n问题：${critique.issues.join('；') || '（未列出）'}\n建议：${critique.suggestions.join('；') || '（未列出）'}`,
              '请输出修订后的完整结果。',
            ].join('\n\n'),
          },
        ];
        const res = await runtime.complete({ model: draftModel, messages: refineMessages, signal: ctx.signal });
        yield* emitUsage(ctx, res, i);
        const refined = getMessage(res)?.content?.trim() ?? '';
        if (!refined) {
          yield { type: 'error', message: `第 ${i} 轮修订返回空内容，任务终止。`, round: i };
          return;
        }
        draft = refined;
        yield { type: 'draft', iteration: i, content: draft };
      }

      // ③ 收尾：如实说明评审状态
      if (lastCritique && !lastCritique.passed) {
        yield {
          type: 'thought',
          content: `已达到最大反思轮数（${maxIterations}），评审仍未通过，返回最后一版。遗留问题：${lastCritique.issues.join('；') || '（未列出）'}`,
        };
      }
      yield { type: 'final_answer', content: draft };
    },
  };
}

/** 默认 Reflection 实例 */
export const reflectionStrategy: AgentStrategy = createReflectionStrategy();
