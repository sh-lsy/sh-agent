import { describe, expect, it } from 'vitest';
import type { ChatCompletion } from 'openai/resources/chat/completions';
import { runReflection } from './reflection-agent.js';
import type { CompleteFn, LLMRequest } from './complete.js';
import type { ParadigmEvent } from './types.js';

function completion(content: string): ChatCompletion {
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

async function collect(gen: AsyncGenerator<ParadigmEvent>): Promise<ParadigmEvent[]> {
  const out: ParadigmEvent[] = [];
  for await (const e of gen) out.push(e);
  return out;
}

const passJson = '{"passed":true,"issues":[],"suggestions":[]}';
const failJson = '{"passed":false,"issues":["试除法效率低"],"suggestions":["改用埃氏筛"]}';

describe('runReflection：正常路径', () => {
  it('草稿 → 评审通过 → 直接收尾', async () => {
    const { complete, requests } = scripted([completion('v1 代码'), completion(passJson)]);
    const events = await collect(runReflection('写素数函数', { complete }));
    expect(requests).toHaveLength(2);
    const critique = events.find((e) => e.type === 'critique');
    expect(critique?.type === 'critique' && critique.passed).toBe(true);
    const final = events[events.length - 1];
    expect(final.type === 'final_answer' && final.content).toBe('v1 代码');
  });

  it('评审未通过 → 按反馈修正 → 二审通过', async () => {
    const { complete, requests } = scripted([
      completion('v1 代码'), completion(failJson),
      completion('v2 筛法代码'), completion(passJson),
    ]);
    const events = await collect(runReflection('写素数函数', { complete }));
    expect(requests).toHaveLength(4);
    const drafts = events.filter((e) => e.type === 'draft');
    expect(drafts).toHaveLength(2);
    const final = events[events.length - 1];
    expect(final.type === 'final_answer' && final.content).toBe('v2 筛法代码');
    // 修正请求必须携带上一版草稿与结构化反馈
    const refineUser = requests[2].messages.find((m) => m.role === 'user');
    expect(refineUser && typeof refineUser.content === 'string' && refineUser.content).toContain('v1 代码');
    expect(refineUser && typeof refineUser.content === 'string' && refineUser.content).toContain('试除法效率低');
    expect(refineUser && typeof refineUser.content === 'string' && refineUser.content).toContain('改用埃氏筛');
  });
});

describe('runReflection：停止与防御', () => {
  it('轮数用尽仍未通过 → 如实说明并返回最后一版', async () => {
    const { complete, requests } = scripted([completion('v1 代码'), completion(failJson)]);
    const events = await collect(runReflection('写素数函数', { complete, maxIterations: 1 }));
    expect(requests).toHaveLength(2);
    const thought = events.find((e) => e.type === 'thought');
    expect(thought?.type === 'thought' && thought.content).toContain('最大反思轮数');
    const final = events[events.length - 1];
    expect(final.type === 'final_answer' && final.content).toBe('v1 代码');
  });

  it('语义不变量：passed=true 却带 issues → 校验拒绝并回灌重试', async () => {
    const badJson = '{"passed":true,"issues":["还有问题"],"suggestions":[]}';
    const { complete, requests } = scripted([
      completion('v1 代码'), completion(badJson), completion(passJson),
    ]);
    const events = await collect(runReflection('写素数函数', { complete }));
    expect(requests).toHaveLength(3);
    const thought = events.find((e) => e.type === 'thought');
    expect(thought?.type === 'thought' && thought.content).toContain('校验重试');
    const critique = events.find((e) => e.type === 'critique');
    expect(critique?.type === 'critique' && critique.passed).toBe(true);
  });

  it('评审输出持续不合法 → error 事件', async () => {
    const { complete } = scripted([completion('v1 代码'), completion('not json')]);
    const events = await collect(runReflection('写素数函数', { complete }));
    const last = events[events.length - 1];
    expect(last.type).toBe('error');
    expect(last.type === 'error' && last.message).toContain('评审失败');
  });

  it('中止信号 → 不发任何请求', async () => {
    const { complete, requests } = scripted([completion('v1 代码')]);
    const events = await collect(runReflection('写素数函数', { complete, signal: AbortSignal.abort() }));
    expect(requests).toHaveLength(0);
    expect(events[0].type).toBe('error');
  });

  it('usage 全程累计（生成 + 评审 + 修正）', async () => {
    const { complete } = scripted([
      completion('v1'), completion(failJson), completion('v2'), completion(passJson),
    ]);
    const events = await collect(runReflection('写素数函数', { complete }));
    const usages = events.filter((e) => e.type === 'usage');
    expect(usages).toHaveLength(4);
    const last = usages[usages.length - 1];
    expect(last.type === 'usage' && last.sessionTotalTokens).toBe(60);
  });
});