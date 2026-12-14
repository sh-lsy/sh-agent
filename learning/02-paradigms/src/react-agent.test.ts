import { describe, expect, it } from 'vitest';
import type { ChatCompletion } from 'openai/resources/chat/completions';
import { runReActAgent, type CompleteFn, type LLMRequest } from './react-agent.js';
import type { AgentEvent } from './types.js';

/** 事件类型守卫：让 filter/find 的结果保持可辨识联合的窄类型 */
type EventOf<T extends AgentEvent['type']> = Extract<AgentEvent, { type: T }>;
const findEvent = <T extends AgentEvent['type']>(events: AgentEvent[], type: T): EventOf<T> | undefined =>
  events.find((e): e is EventOf<T> => e.type === type);
const filterEvents = <T extends AgentEvent['type']>(events: AgentEvent[], type: T): EventOf<T>[] =>
  events.filter((e): e is EventOf<T> => e.type === type);

/** 构造最小 ChatCompletion（离线假数据，不发任何网络请求） */
function fakeCompletion(opts: {
  content?: string | null;
  reasoning?: string;
  toolCalls?: { id: string; name: string; args: string }[];
}): ChatCompletion {
  return {
    id: 'chatcmpl-fake',
    object: 'chat.completion',
    created: 0,
    model: 'fake-model',
    choices: [
      {
        index: 0,
        message: {
          role: 'assistant',
          content: opts.content ?? null,
          ...(opts.reasoning ? { reasoning_content: opts.reasoning } : {}),
          ...(opts.toolCalls
            ? {
                tool_calls: opts.toolCalls.map((c) => ({
                  id: c.id,
                  type: 'function' as const,
                  function: { name: c.name, arguments: c.args },
                })),
              }
            : {}),
        },
        finish_reason: opts.toolCalls ? 'tool_calls' : 'stop',
        logprobs: null,
      },
    ],
    usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
  } as ChatCompletion;
}

/** 脚本化 LLM：按顺序返回响应，并记录每次请求供断言消息回灌 */
function scriptedComplete(responses: ChatCompletion[]): { complete: CompleteFn; requests: LLMRequest[] } {
  const requests: LLMRequest[] = [];
  let i = 0;
  const complete: CompleteFn = async (req) => {
    requests.push(req);
    const res = responses[Math.min(i, responses.length - 1)];
    i++;
    return res;
  };
  return { complete, requests };
}

async function collect(events: AsyncGenerator<AgentEvent>): Promise<AgentEvent[]> {
  const out: AgentEvent[] = [];
  for await (const e of events) out.push(e);
  return out;
}

const calcCall = { id: 'call-1', name: 'calculator', args: '{"expression":"24 * 365"}' };

describe('runReActAgent：正常路径', () => {
  it('工具调用 → 观察回灌 → 最终答案', async () => {
    const { complete, requests } = scriptedComplete([
      fakeCompletion({ toolCalls: [calcCall] }),
      fakeCompletion({ content: '答案是 8760。' }),
    ]);
    const events = await collect(runReActAgent('24 乘 365 是多少？', { complete }));

    // 最终回答的 content 会先以 thought 呈现，再以 final_answer 收尾（与第一章语义一致）
    expect(events.map((e) => e.type)).toEqual([
      'round_start', 'usage', 'tool_call', 'tool_result',
      'round_start', 'thought', 'usage', 'final_answer',
    ]);
    expect(findEvent(events, 'tool_result')).toMatchObject({
      tool: 'calculator', ok: true, output: '8760', callId: 'call-1',
    });

    // 第二次请求必须带上 assistant(tool_calls) + tool 观察这对消息
    const second = requests[1].messages;
    expect(second.some((m) => m.role === 'assistant')).toBe(true);
    expect(second.find((m) => m.role === 'tool')).toMatchObject({
      tool_call_id: 'call-1', content: '8760',
    });
  });

  it('思维链与可见思考是两份独立事件', async () => {
    const { complete } = scriptedComplete([
      fakeCompletion({ reasoning: '先想一下', content: '我要用计算器', toolCalls: [calcCall] }),
      fakeCompletion({ content: '完成' }),
    ]);
    const events = await collect(runReActAgent('算一算', { complete }));
    expect(findEvent(events, 'reasoning')?.content).toBe('先想一下');
    expect(findEvent(events, 'thought')?.content).toBe('我要用计算器');
  });

  it('usage 逐轮累计会话消耗', async () => {
    const { complete } = scriptedComplete([
      fakeCompletion({ toolCalls: [calcCall] }),
      fakeCompletion({ content: '完成' }),
    ]);
    const events = await collect(runReActAgent('算一算', { complete }));
    const usages = filterEvents(events, 'usage');
    expect(usages).toHaveLength(2);
    expect(usages[1]).toMatchObject({ sessionTotalTokens: 30 });
  });
});

describe('runReActAgent：防御性执行与自愈', () => {
  it('参数校验失败 → ok=false 错误回灌 → 模型修正后成功', async () => {
    const { complete } = scriptedComplete([
      fakeCompletion({ toolCalls: [{ id: 'c1', name: 'calculator', args: '{"wrong":1}' }] }),
      fakeCompletion({ toolCalls: [{ id: 'c2', name: 'calculator', args: '{"expression":"2+2"}' }] }),
      fakeCompletion({ content: '答案是 4。' }),
    ]);
    const events = await collect(runReActAgent('算 2+2', { complete }));
    const results = filterEvents(events, 'tool_result');
    expect(results.map((r) => r.ok)).toEqual([false, true]);
    expect(results[0].output).toContain('工具参数校验失败');
  });

  it('未注册工具 → 返回可用工具清单', async () => {
    const { complete } = scriptedComplete([
      fakeCompletion({ toolCalls: [{ id: 'c1', name: 'nope', args: '{}' }] }),
      fakeCompletion({ content: '改用计算器' }),
    ]);
    const events = await collect(runReActAgent('你好', { complete }));
    const result = findEvent(events, 'tool_result');
    expect(result?.ok).toBe(false);
    expect(result?.output).toContain('未注册的工具');
    expect(result?.output).toContain('calculator');
  });
});

describe('runReActAgent：三道停止条件', () => {
  it('无进展检测：连续两轮完全相同即提前止损', async () => {
    const same = fakeCompletion({ toolCalls: [calcCall] });
    const { complete, requests } = scriptedComplete([
      same, same, fakeCompletion({ content: '不应到达这里' }),
    ]);
    const events = await collect(runReActAgent('算一算', { complete }));
    expect(requests).toHaveLength(2);
    const last = events[events.length - 1];
    expect(last.type).toBe('error');
    if (last.type === 'error') expect(last.message).toContain('无进展');
  });

  it('轮数上限：maxRounds 轮仍未收敛即终止', async () => {
    const { complete, requests } = scriptedComplete([fakeCompletion({ toolCalls: [calcCall] })]);
    const events = await collect(
      runReActAgent('算一算', { complete, maxRounds: 2, detectNoProgress: false })
    );
    expect(requests).toHaveLength(2);
    const last = events[events.length - 1];
    expect(last.type).toBe('error');
    if (last.type === 'error') expect(last.message).toContain('最大轮数');
  });

  it('中止信号：不再发起任何计费请求', async () => {
    const { complete, requests } = scriptedComplete([fakeCompletion({ content: '不应被调用' })]);
    const events = await collect(
      runReActAgent('算一算', { complete, signal: AbortSignal.abort() })
    );
    expect(requests).toHaveLength(0);
    expect(events[0].type).toBe('error');
  });
});