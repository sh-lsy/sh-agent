import type { ParadigmEvent } from './types.js';

export type ParadigmMode = 'react' | 'plan' | 'reflection';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export const PARADIGM_DEFAULT_PROMPTS: Record<ParadigmMode, string> = {
  react: '请查询北京和上海当前的天气，然后用计算器算出两座城市的气温差（上海气温减去北京气温）。',
  plan: '一个水果店周一卖出了 15 个苹果，周二卖出的苹果数量是周一的两倍，周三比周二少 5 个，三天共卖出多少个苹果？',
  reflection: '编写一个 TypeScript 函数 findPrimes(n: number): number[]，返回 1 到 n 之间（含 n）的所有素数。',
};

/**
 * ReAct 离线仿真：复现 2.2 实测轨迹（并行查天气 + callId 配对 + 温差计算）。
 */
export async function* runReActSimulation(
  _prompt = PARADIGM_DEFAULT_PROMPTS.react,
  stepDelay = 0
): AsyncGenerator<ParadigmEvent> {
  const tick = async () => {
    if (stepDelay > 0) await sleep(stepDelay);
  };

  yield { type: 'round_start', round: 1 };
  await tick();
  yield {
    type: 'reasoning',
    round: 1,
    content: '查询北京与上海的天气相互独立，可以在同一轮并行发出两个 tool_call；温差计算依赖天气结果，必须留到第 2 轮。',
  };
  await tick();
  yield {
    type: 'thought',
    round: 1,
    content: '我先并行获取北京和上海的当前天气，拿到气温后再用计算器算出温差。',
  };
  await tick();
  yield {
    type: 'usage',
    round: 1,
    promptTokens: 406,
    completionTokens: 164,
    totalTokens: 570,
    sessionPromptTokens: 406,
    sessionTotalTokens: 570,
  };
  await tick();
  yield {
    type: 'tool_call',
    round: 1,
    tool: 'get_current_weather',
    input: { city: '北京' },
    callId: 'sim-react-bj',
  };
  await tick();
  yield {
    type: 'tool_result',
    round: 1,
    tool: 'get_current_weather',
    output: '晴，气温 18°C，西北风 2 级，空气质量优（模拟数据，仅供教学演示）',
    ok: true,
    durationMs: 2,
    callId: 'sim-react-bj',
  };
  await tick();
  yield {
    type: 'tool_call',
    round: 1,
    tool: 'get_current_weather',
    input: { city: '上海' },
    callId: 'sim-react-sh',
  };
  await tick();
  yield {
    type: 'tool_result',
    round: 1,
    tool: 'get_current_weather',
    output: '多云转小雨，气温 21°C，东南风 3 级，空气质量良（模拟数据，仅供教学演示）',
    ok: true,
    durationMs: 2,
    callId: 'sim-react-sh',
  };

  await tick();
  yield { type: 'round_start', round: 2 };
  await tick();
  yield {
    type: 'thought',
    round: 2,
    content: '已拿到两地气温（上海 21°C、北京 18°C），调用 calculator 计算上海减去北京的气温差。',
  };
  await tick();
  yield {
    type: 'usage',
    round: 2,
    promptTokens: 629,
    completionTokens: 112,
    totalTokens: 741,
    sessionPromptTokens: 1035,
    sessionTotalTokens: 1311,
  };
  await tick();
  yield {
    type: 'tool_call',
    round: 2,
    tool: 'calculator',
    input: { expression: '21 - 18' },
    callId: 'sim-react-calc',
  };
  await tick();
  yield {
    type: 'tool_result',
    round: 2,
    tool: 'calculator',
    output: '3',
    ok: true,
    durationMs: 1,
    callId: 'sim-react-calc',
  };

  await tick();
  yield { type: 'round_start', round: 3 };
  await tick();
  yield {
    type: 'usage',
    round: 3,
    promptTokens: 747,
    completionTokens: 130,
    totalTokens: 877,
    sessionPromptTokens: 1782,
    sessionTotalTokens: 2188,
  };
  await tick();
  yield {
    type: 'final_answer',
    round: 3,
    content:
      '根据查询结果：北京当前晴、18°C；上海当前多云转小雨、21°C。两座城市的气温差（上海减北京）为 3°C。（注：天气数据为教学用模拟数据，非实时信息。）',
  };
}

/**
 * Plan-and-Solve 离线仿真：复现 2.3 苹果题（Planner 拆解 + Executor 逐项求解）。
 */
export async function* runPlanSimulation(
  _prompt = PARADIGM_DEFAULT_PROMPTS.plan,
  stepDelay = 0
): AsyncGenerator<ParadigmEvent> {
  const tick = async () => {
    if (stepDelay > 0) await sleep(stepDelay);
  };

  const steps = [
    { task: '根据周一卖出的 15 个苹果，计算周二卖出的苹果数量（周一的两倍）' },
    { task: '根据周二的结果，计算周三卖出的苹果数量（比周二少 5 个）' },
    { task: '将周一、周二、周三的销量相加，得出三天总销量' },
  ];

  yield {
    type: 'usage',
    promptTokens: 165,
    completionTokens: 437,
    totalTokens: 602,
    sessionPromptTokens: 165,
    sessionTotalTokens: 602,
  };
  await tick();
  yield { type: 'plan', steps };

  const outputs = [
    '周二卖出的苹果数量：15 × 2 = 30 个',
    '周三卖出的苹果数量：30 - 5 = 25 个',
    '三天总共卖出的苹果数量：15 + 30 + 25 = 70 个苹果',
  ];
  const usages = [
    { promptTokens: 250, completionTokens: 65, totalTokens: 315 },
    { promptTokens: 295, completionTokens: 58, totalTokens: 353 },
    { promptTokens: 340, completionTokens: 62, totalTokens: 402 },
  ];

  let sessionPrompt = 165;
  let sessionTotal = 602;

  for (let i = 0; i < steps.length; i++) {
    const stepNo = i + 1;
    await tick();
    yield { type: 'step_start', step: stepNo, task: steps[i].task, round: stepNo };
    await tick();
    sessionPrompt += usages[i].promptTokens;
    sessionTotal += usages[i].totalTokens;
    yield {
      type: 'usage',
      ...usages[i],
      sessionPromptTokens: sessionPrompt,
      sessionTotalTokens: sessionTotal,
      round: stepNo,
    };
    await tick();
    yield {
      type: 'step_result',
      step: stepNo,
      task: steps[i].task,
      output: outputs[i],
      round: stepNo,
    };
  }

  await tick();
  yield {
    type: 'final_answer',
    round: steps.length,
    content: outputs[outputs.length - 1],
  };
}

/**
 * Reflection 离线仿真：演示完整「v0 试除法 → Critic 挑刺 → v1 埃氏筛 → 二审通过」闭环。
 */
export async function* runReflectionSimulation(
  _prompt = PARADIGM_DEFAULT_PROMPTS.reflection,
  stepDelay = 0
): AsyncGenerator<ParadigmEvent> {
  const tick = async () => {
    if (stepDelay > 0) await sleep(stepDelay);
  };

  const draftV0 = `export function findPrimes(n: number): number[] {
  const primes: number[] = [];
  for (let i = 2; i <= n; i++) {
    let isPrime = true;
    for (let j = 2; j * j <= i; j++) {
      if (i % j === 0) { isPrime = false; break; }
    }
    if (isPrime) primes.push(i);
  }
  return primes;
}`;

  const draftV1 = `/**
 * 使用埃拉托斯特尼筛法返回 1 到 n 之间（含 n）的所有素数。
 * 时间复杂度 O(n log log n)，空间复杂度 O(n)。
 */
export function findPrimes(n: number): number[] {
  if (n < 2) return [];
  const isPrime = new Uint8Array(n + 1).fill(1);
  isPrime[0] = isPrime[1] = 0;
  for (let p = 2; p * p <= n; p++) {
    if (isPrime[p]) {
      for (let m = p * p; m <= n; m += p) isPrime[m] = 0;
    }
  }
  const result: number[] = [];
  for (let i = 2; i <= n; i++) if (isPrime[i]) result.push(i);
  return result;
}`;

  yield {
    type: 'usage',
    round: 0,
    promptTokens: 96,
    completionTokens: 210,
    totalTokens: 306,
    sessionPromptTokens: 96,
    sessionTotalTokens: 306,
  };
  await tick();
  yield { type: 'draft', iteration: 0, content: draftV0, round: 0 };

  await tick();
  yield { type: 'round_start', round: 1 };
  await tick();
  yield {
    type: 'usage',
    round: 1,
    promptTokens: 420,
    completionTokens: 680,
    totalTokens: 1100,
    sessionPromptTokens: 516,
    sessionTotalTokens: 1406,
  };
  await tick();
  yield {
    type: 'critique',
    iteration: 1,
    passed: false,
    issues: ['试除法整体时间复杂度为 O(n√n)，n 较大时性能明显劣化', '缺少函数 JSDoc 注释与 n < 2 显式早退'],
    suggestions: ['改用埃拉托斯特尼筛法（Uint8Array），复杂度降至 O(n log log n)', '补充边界早退与复杂度文档注释'],
    round: 1,
  };

  await tick();
  yield {
    type: 'usage',
    round: 1,
    promptTokens: 610,
    completionTokens: 320,
    totalTokens: 930,
    sessionPromptTokens: 1126,
    sessionTotalTokens: 2336,
  };
  await tick();
  yield { type: 'draft', iteration: 1, content: draftV1, round: 1 };

  await tick();
  yield { type: 'round_start', round: 2 };
  await tick();
  yield {
    type: 'usage',
    round: 2,
    promptTokens: 690,
    completionTokens: 410,
    totalTokens: 1100,
    sessionPromptTokens: 1816,
    sessionTotalTokens: 3436,
  };
  await tick();
  yield {
    type: 'critique',
    iteration: 2,
    passed: true,
    issues: [],
    suggestions: [],
    round: 2,
  };

  await tick();
  yield { type: 'final_answer', round: 2, content: draftV1 };
}

export function runParadigmSimulation(
  mode: ParadigmMode,
  prompt?: string,
  stepDelay = 0
): AsyncGenerator<ParadigmEvent> {
  if (mode === 'react') return runReActSimulation(prompt, stepDelay);
  if (mode === 'plan') return runPlanSimulation(prompt, stepDelay);
  return runReflectionSimulation(prompt, stepDelay);
}
