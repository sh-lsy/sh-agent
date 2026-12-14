import { defaultTools, getOpenAITools } from './tools.js';
import { runReActAgent } from './react-agent.js';
import { runPlanAndSolve } from './plan-and-solve.js';
import { runReflection } from './reflection-agent.js';
import { renderEvents } from './cli-render.js';
import { resolveModel } from '@fundamentals/llm-client.js';

/**
 * dev:02 入口。
 * 用法：
 *   pnpm run dev:02            # 默认运行 ReAct 实测（消耗 token）
 *   pnpm run dev:02 react      # 同上
 *   pnpm run dev:02 plan       # Plan-and-Solve 实测（消耗 token）
 *   pnpm run dev:02 reflection # Reflection 实测（消耗 token）
 *   pnpm run dev:02 tools      # 离线的工具体系验证（不消耗 token）
 */

const DEMO_QUESTION =
  '请查询北京和上海当前的天气，然后用计算器算出两座城市的气温差（上海气温减去北京气温）。';

const PLAN_DEMO_QUESTION =
  '一个水果店周一卖出了15个苹果。周二卖出的苹果数量是周一的两倍。周三卖出的数量比周二少了5个。请问这三天总共卖出了多少个苹果？';

const REFLECTION_DEMO_TASK =
  '编写一个 TypeScript 函数 findPrimes(n: number): number[]，返回 1 到 n 之间（含 n）的所有素数。要求包含完整的函数签名与文档注释。';

async function toolsDemo(): Promise<void> {
  console.log('='.repeat(60));
  console.log('🧩 sh-agent 第二部分：现代工具定义体系 (defineTool 验证)');
  console.log('='.repeat(60));

  console.log('\n[1] 验证工具注册与描述：');
  for (const tool of defaultTools) {
    console.log(`  🔧 工具 [${tool.name}]: ${tool.description}`);
  }

  console.log('\n[2] 验证大模型原生 Function Calling Schema 导出 (toOpenAITool)：');
  const openAITools = getOpenAITools();
  console.log(JSON.stringify(openAITools[0], null, 2));

  console.log('\n[3] 验证正常调用 (runSafe)：');
  const calc = defaultTools.find((t) => t.name === 'calculator')!;
  const goodRes = await calc.runSafe(JSON.stringify({ expression: '52 * 7 * 24' }));
  console.log(`  👉 算式计算结果: 52 * 7 * 24 = ${goodRes}`);

  console.log('\n[4] 验证防御性自愈拦截 (传入错误格式或空参数)：');
  const badRes = await calc.runSafe('{"invalid_param": 123}');
  console.log(`  🛡️ 拦截异常输出 (可直接作为 Observation 回传给大模型自愈):\n  ${badRes}`);

  console.log('\n✅ defineTool 现代化工具体系验证完毕！');
}

async function reactDemo(): Promise<void> {
  console.log('\n' + '='.repeat(64));
  console.log('🤖【02-paradigms】ReAct 推理循环实测');
  console.log('📖 对照 Hello-Agents 4.2：Thought → Action → Observation 交替');
  console.log('⚡ 架构：原生 Function Calling + AsyncGenerator 事件流 + 三道停止条件');
  console.log('='.repeat(64));
  console.log(`\n👤 用户提问："${DEMO_QUESTION}"`);
  await renderEvents(runReActAgent(DEMO_QUESTION));
}

async function planDemo(): Promise<void> {
  // 角色路由必须与网关能力对齐：未配置 MODEL_REASONING 时，
  // 默认 deepseek-reasoner 可能不存在于非 DeepSeek 网关，退回默认模型做规划。
  const plannerModel = process.env.MODEL_REASONING ? resolveModel('reasoning') : resolveModel('fast');
  console.log('\n' + '='.repeat(64));
  console.log('🤖【02-paradigms】Plan-and-Solve 实测');
  console.log('📖 对照 Hello-Agents 4.3：Planner 拆解 → Executor 逐项求解');
  console.log(`⚡ 角色路由：planner=${plannerModel} / executor=${resolveModel('fast')}`);
  console.log('='.repeat(64));
  console.log(`\n👤 用户提问："${PLAN_DEMO_QUESTION}"`);
  await renderEvents(runPlanAndSolve(PLAN_DEMO_QUESTION, { plannerModel }));
}

async function reflectionDemo(): Promise<void> {
  // 与 planDemo 同理：评审角色必须与网关能力对齐，未配 MODEL_REASONING 时回退默认模型
  const criticModel = process.env.MODEL_REASONING ? resolveModel('reasoning') : resolveModel('fast');
  console.log('\n' + '='.repeat(64));
  console.log('🤖【02-paradigms】Reflection 生成-评审-修正闭环实测');
  console.log('📖 对照 Hello-Agents 4.4：Generator 草稿 → Critic 挑刺 → 按反馈修正');
  console.log(`⚡ 角色路由：generator=${resolveModel('fast')} / critic=${criticModel}`);
  console.log('='.repeat(64));
  console.log(`\n👤 任务："${REFLECTION_DEMO_TASK}"`);
  await renderEvents(runReflection(REFLECTION_DEMO_TASK, { criticModel }));
}

async function main(): Promise<void> {
  const mode = process.argv[2] ?? 'react';
  if (mode === 'tools') return toolsDemo();
  if (mode === 'react') return reactDemo();
  if (mode === 'plan') return planDemo();
  if (mode === 'reflection') return reflectionDemo();
  console.error(`未知模式 "${mode}"，可用：react（默认）| plan | reflection | tools（离线）`);
  process.exitCode = 1;
}

main();
