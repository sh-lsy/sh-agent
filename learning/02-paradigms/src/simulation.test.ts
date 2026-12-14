import { describe, it, expect } from 'vitest';
import { runParadigmSimulation, type ParadigmMode } from './simulation.js';
import type { ParadigmEvent } from './types.js';

async function collect(gen: AsyncGenerator<ParadigmEvent>): Promise<ParadigmEvent[]> {
  const events: ParadigmEvent[] = [];
  for await (const e of gen) events.push(e);
  return events;
}

describe('02-paradigms 离线仿真事件流', () => {
  it('react 仿真包含并行 tool_call、callId 配对与 final_answer', async () => {
    const events = await collect(runParadigmSimulation('react'));
    const calls = events.filter((e) => e.type === 'tool_call');
    const results = events.filter((e) => e.type === 'tool_result');
    expect(calls.length).toBe(3);
    expect(results.length).toBe(3);
    expect(calls[0].callId).toBe(results[0].callId);
    expect(events.at(-1)?.type).toBe('final_answer');
  });

  it('plan 仿真包含 plan、3 个 step_result 与 final_answer', async () => {
    const events = await collect(runParadigmSimulation('plan'));
    const planEvt = events.find((e) => e.type === 'plan');
    const stepResults = events.filter((e) => e.type === 'step_result');
    expect(planEvt?.type === 'plan' && planEvt.steps.length).toBe(3);
    expect(stepResults.length).toBe(3);
    expect(events.at(-1)?.type).toBe('final_answer');
  });

  it('reflection 仿真完整演示 v0 → 未通过 → v1 → 通过闭环', async () => {
    const events = await collect(runParadigmSimulation('reflection'));
    const drafts = events.filter((e) => e.type === 'draft');
    const critiques = events.filter((e) => e.type === 'critique');
    expect(drafts.length).toBe(2);
    expect(critiques.length).toBe(2);
    expect(critiques[0].type === 'critique' && critiques[0].passed).toBe(false);
    expect(critiques[1].type === 'critique' && critiques[1].passed).toBe(true);
    expect(events.at(-1)?.type).toBe('final_answer');
  });

  it.each<ParadigmMode>(['react', 'plan', 'reflection'])('%s 仿真携带累计 usage 计量', async (mode) => {
    const events = await collect(runParadigmSimulation(mode));
    const usages = events.filter((e) => e.type === 'usage');
    expect(usages.length).toBeGreaterThan(0);
    const last = usages.at(-1);
    expect(last?.type === 'usage' && last.sessionTotalTokens).toBeGreaterThan(0);
  });
});
