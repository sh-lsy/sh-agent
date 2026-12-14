import { describe, expect, it } from 'vitest';
import type { ChatCompletion } from 'openai/resources/chat/completions';
import { runPlanAndSolve } from './plan-and-solve.js';
import type { CompleteFn, LLMRequest } from './complete.js';
import type { ParadigmEvent } from './types.js';

function completion(content: string): ChatCompletion {
  return {
    id: 'fake', object: 'chat.completion', created: 0, model: 'fake',
    choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop', logprobs: null }],
    usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
  } as ChatCompletion;
}

function scripted(
  responses: ChatCompletion[],
  onRequest?: (req: LLMRequest, index: number) => void
): { complete: CompleteFn; requests: LLMRequest[] } {
  const requests: LLMRequest[] = [];
  let i = 0;
  const complete: CompleteFn = async (req) => {
    onRequest?.(req, i);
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

const planJson = '{"steps":[{"task":"计算周二销量"},{"task":"计算周三销量"},{"task":"求三天总和"}]}';

describe('runPlanAndSolve：正常路径', () => {
  it('计划 → 逐项执行 → 最后一步为最终答案', async () => {
    const { complete, requests } = scripted([
      completion(planJson),
      completion('周二：30 个'),
      completion('周三：25 个'),
      completion('总共 70 个'),
    ]);
    const events = await collect(runPlanAndSolve('苹果问题', { complete }));

    const plan = events.find((e) => e.type === 'plan');
    expect(plan?.type === 'plan' && plan.steps).toHaveLength(3);
    expect(events.filter((e) => e.type === 'step_result')).toHaveLength(3);
    const final = events[events.length - 1];
    expect(final.type).toBe('final_answer');
    expect(final.type === 'final_answer' && final.content).toBe('总共 70 个');

    // 第 3 步的请求必须带上前两步的结果（历史累积）
    const userMsg = requests[3].messages.find((m) => m.role === 'user');
    expect(userMsg && typeof userMsg.content === 'string' && userMsg.content).toContain('周二：30 个');
    expect(userMsg && typeof userMsg.content === 'string' && userMsg.content).toContain('周三：25 个');
  });

  it('计划校验重试可观测（thought 事件）', async () => {
    const { complete } = scripted([
      completion('{"steps":[]}'),
      completion(planJson),
      completion('30'), completion('25'), completion('70'),
    ]);
    const events = await collect(runPlanAndSolve('苹果问题', { complete }));
    const thought = events.find((e) => e.type === 'thought');
    expect(thought?.type === 'thought' && thought.content).toContain('校验重试');
    expect(events.some((e) => e.type === 'plan')).toBe(true);
  });
});

describe('runPlanAndSolve：失败与停止', () => {
  it('计划最终不合法 → error 事件（默认重试 2 次）', async () => {
    const { complete, requests } = scripted([completion('{"steps":[]}')]);
    const events = await collect(runPlanAndSolve('苹果问题', { complete }));
    expect(requests).toHaveLength(2);
    const last = events[events.length - 1];
    expect(last.type).toBe('error');
    expect(last.type === 'error' && last.message).toContain('规划失败');
  });

  it('步骤空输出 → 中断', async () => {
    const { complete } = scripted([completion(planJson), completion('')]);
    const events = await collect(runPlanAndSolve('苹果问题', { complete }));
    const last = events[events.length - 1];
    expect(last.type).toBe('error');
    expect(last.type === 'error' && last.message).toContain('空内容');
  });

  it('中止信号 → 不发任何请求', async () => {
    const { complete, requests } = scripted([completion(planJson)]);
    const events = await collect(runPlanAndSolve('苹果问题', { complete, signal: AbortSignal.abort() }));
    expect(requests).toHaveLength(0);
    expect(events[0].type).toBe('error');
  });

  it('执行中途 abort → 下一步开始前停止计费', async () => {
    const controller = new AbortController();
    const { complete, requests } = scripted(
      [completion(planJson), completion('30'), completion('25'), completion('70')],
      (_req, index) => { if (index === 1) controller.abort(); }
    );
    const events = await collect(runPlanAndSolve('苹果问题', { complete, signal: controller.signal }));
    expect(requests).toHaveLength(2); // 规划 + 第 1 步
    const last = events[events.length - 1];
    expect(last.type).toBe('error');
    expect(last.type === 'error' && last.message).toContain('中止');
  });
});