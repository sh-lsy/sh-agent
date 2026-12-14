import type { ZodTypeAny, TypeOf } from 'zod';
import type { ChatCompletionMessageParam } from 'openai/resources/chat/completions';
import type { CompleteFn } from './complete.js';
import { formatZodIssues } from './tools.js';

export interface StructuredOptions<T extends ZodTypeAny> {
  complete: CompleteFn;
  model: string;
  schema: T;
  systemPrompt: string;
  userPrompt: string;
  /** 最多尝试次数（含首次）；校验失败把错误回灌给模型重试。默认 2 */
  maxAttempts?: number;
  /** 可选 json_object 模式（网关支持不一；校验-重试循环才是底线保障） */
  jsonMode?: boolean;
  signal?: AbortSignal;
  /** 每次尝试失败的可观测回调（调用方据此发事件） */
  onRetry?: (info: { attempt: number; error: string }) => void;
  /** 每次尝试的真实 token 计量回调（重试也花钱，成本必须可见） */
  onUsage?: (usage: { promptTokens: number; completionTokens: number; totalTokens: number }) => void;
}

/** 容忍模型把 JSON 包进 markdown 代码块：剥掉 ```json 围栏 */
function extractJson(text: string): string {
  const trimmed = text.trim();
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return fenced ? fenced[1] : trimmed;
}

/**
 * 通用「结构化输出」助手：提示词约定 → 模型输出 → JSON.parse → Zod 校验，
 * 校验失败就把「原始输出 + 可读错误」回灌给模型重试，最多 maxAttempts 次。
 *
 * 对照原版 Plan_and_solve.py：不再 split ```python 代码块 + ast.literal_eval——
 * schema 是单一真理源，格式漂移由校验-重试循环兜住，而不是让流程崩溃。
 * 2.4 Reflection 的 Critique 会直接复用本助手。
 */
export async function completeStructured<T extends ZodTypeAny>(
  opts: StructuredOptions<T>
): Promise<TypeOf<T>> {
  const {
    complete, model, schema, systemPrompt, userPrompt,
    maxAttempts = 2, jsonMode, signal, onRetry, onUsage,
  } = opts;

  const messages: ChatCompletionMessageParam[] = [
    { role: 'system', content: systemPrompt },
    { role: 'user', content: userPrompt },
  ];

  let lastError = '未知错误';
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const response = await complete({ model, messages, jsonMode, signal });

    const usage = response.usage;
    if (usage) {
      onUsage?.({
        promptTokens: usage.prompt_tokens ?? 0,
        completionTokens: usage.completion_tokens ?? 0,
        totalTokens: usage.total_tokens ?? 0,
      });
    }

    const text = response.choices[0]?.message?.content ?? '';

    let parsed: unknown;
    try {
      parsed = JSON.parse(extractJson(text));
    } catch {
      lastError = `输出不是合法 JSON："${text.slice(0, 120)}"`;
      onRetry?.({ attempt, error: lastError });
      messages.push({ role: 'assistant', content: text });
      messages.push({ role: 'user', content: `上面的输出不符合约定：${lastError}。请只输出一个合法 JSON 对象，不要任何其他文字。` });
      continue;
    }

    const result = schema.safeParse(parsed);
    if (result.success) return result.data;

    lastError = formatZodIssues(result.error);
    onRetry?.({ attempt, error: lastError });
    messages.push({ role: 'assistant', content: text });
    messages.push({ role: 'user', content: `上面的 JSON 不符合约定 schema：${lastError}。请修正后只输出一个合法 JSON 对象。` });
  }

  throw new Error(`结构化输出在 ${maxAttempts} 次尝试后仍失败：${lastError}`);
}