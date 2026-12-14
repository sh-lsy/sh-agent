import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { ChatCompletion } from 'openai/resources/chat/completions';
import { completeStructured } from './structured.js';
import type { CompleteFn, LLMRequest } from './complete.js';

function textCompletion(content: string): ChatCompletion {
  return {
    id: 'fake', object: 'chat.completion', created: 0, model: 'fake',
    choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop', logprobs: null }],
    usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
  } as ChatCompletion;
}

function scripted(responses: ChatCompletion[]): { complete: CompleteFn; requests: LLMRequest[] } {
  const requests: LLMRequest[] = [];
  let i = 0;
  const complete: CompleteFn = async (req) => {
    requests.push(req);
    return responses[Math.min(i++, responses.length - 1)];
  };
  return { complete, requests };
}

const schema = z.object({ steps: z.array(z.object({ task: z.string() })).min(1) });
const base = { model: 'm', schema, systemPrompt: 's', userPrompt: 'u' };

describe('completeStructured', () => {
  it('合法 JSON 一次通过', async () => {
    const { complete, requests } = scripted([textCompletion('{"steps":[{"task":"计算"}]}')]);
    const data = await completeStructured({ ...base, complete });
    expect(data.steps[0].task).toBe('计算');
    expect(requests).toHaveLength(1);
  });

  it('容忍 markdown 代码块包裹', async () => {
    const { complete } = scripted([textCompletion('```json\n{"steps":[{"task":"计算"}]}\n```')]);
    const data = await completeStructured({ ...base, complete });
    expect(data.steps).toHaveLength(1);
  });

  it('校验失败 → 错误回灌重试 → 成功，且过程可观测', async () => {
    const { complete, requests } = scripted([
      textCompletion('{"steps":[]}'),
      textCompletion('{"steps":[{"task":"修正后"}]}'),
    ]);
    const retries: { attempt: number; error: string }[] = [];
    const usages: number[] = [];
    const data = await completeStructured({
      ...base, complete,
      onRetry: (info) => retries.push(info),
      onUsage: (u) => usages.push(u.totalTokens),
    });
    expect(data.steps[0].task).toBe('修正后');
    expect(retries).toHaveLength(1);
    expect(retries[0].error).toContain('steps');
    expect(usages).toEqual([15, 15]);
    // 第二次请求必须携带「原始输出 + 修正要求」的回灌消息对
    const second = requests[1].messages;
    expect(second.some((m) => m.role === 'assistant' && typeof m.content === 'string' && m.content.includes('{"steps":[]}'))).toBe(true);
    expect(second[second.length - 1].role).toBe('user');
  });

  it('maxAttempts 次仍失败 → 抛出并携带最后错误', async () => {
    const { complete } = scripted([textCompletion('not json')]);
    await expect(completeStructured({ ...base, complete, maxAttempts: 2 })).rejects.toThrow('2 次尝试');
  });
});