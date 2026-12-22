/**
 * 第五部分：综合实战进阶 —— 统一导出入口与双模 CLI 演示。
 *
 * 各实战子模块保持独立导出，前端 Vue 可视实验台与图解可按需 import 纯类型契约（types.ts）
 * 或具体工具常量，避免拖入不必要的 Node 运行时依赖。
 */
export type * from './types.js';

// 5.1 智能旅行助手
export * from './travel-assistant/data/cities.js';
export * from './travel-assistant/weather-adapter.js';
export * from './travel-assistant/travel-tools.js';
export * from './travel-assistant/travel-eval.js';
export * from './travel-assistant/travel-planner.js';

// 5.2 自动化深度研究智能体
export * from './deep-research/corpus.js';
export * from './deep-research/search-adapter.js';
export * from './deep-research/verifier.js';
export * from './deep-research/research-engine.js';

// 5.3 赛博小镇
export * from './cyber-town/world.js';
export * from './cyber-town/town-engine.js';

// 5.4 你的第一个实战项目起步包
export * from './capstone-starter/starter.js';

import { createDefaultComplete } from '@paradigms/complete.js';
import { isDirectRun } from '@framework/cli/entry.js';
import type { CompleteFn } from './types.js';
import { planTravel } from './travel-assistant/travel-planner.js';
import { runDeepResearch } from './deep-research/research-engine.js';
import { createCyberTown } from './cyber-town/town-engine.js';
import { PRESET_TOWN_EVENTS } from './cyber-town/world.js';
import { runStarterDemo } from './capstone-starter/starter.js';

function printSection(title: string): void {
  console.log(`\n${'═'.repeat(72)}\n§ ${title}\n${'═'.repeat(72)}`);
}

/**
 * 第五章综合实战 CLI 演示：
 * - offline（默认）：零网络请求、零费用完整跑通 5.1 ~ 5.4 全部引擎；
 * - live：读取 .env 大模型配置并启用 Open-Meteo 实时天气与 Wikipedia 检索（网络异常自动优雅降级）。
 */
export async function runAppsCliDemo(mode: 'offline' | 'live' = 'offline'): Promise<void> {
  let liveComplete: CompleteFn | undefined;
  let activeMode: 'offline' | 'live' = mode;

  if (mode === 'live') {
    try {
      liveComplete = createDefaultComplete();
      console.log('第五章综合实战演示 [LIVE 模式]：已加载 .env 模型配置，并启用免费 Open-Meteo / Wikipedia API（带自动降级）。');
    } catch (error) {
      activeMode = 'offline';
      console.log(
        `[提示] 未检测到可用的 .env 模型配置（${error instanceof Error ? error.message : String(error)}），已自动回退为离线演示模式。`
      );
    }
  } else {
    console.log('第五章综合实战演示 [OFFLINE 模式]：零网络请求、零外部密钥，结果 100% 可复现。');
  }

  // 1. 5.1 智能旅行助手
  printSection('5.1 智能旅行助手：StateGraph 状态图 + Open-Meteo 适配 + 超预算自动修订');
  const travelBudget = 1400;
  const travel = await planTravel(
    {
      city: '成都',
      days: 3,
      budget: travelBudget,
      preferences: ['food', 'culture', 'relaxation'],
      mode: activeMode,
    },
    { complete: liveComplete }
  );
  console.log(
    `目的地：${travel.itinerary.city}（${travel.itinerary.days} 天）| 酒店：${travel.itinerary.hotel?.name ?? '未定'}（${travel.itinerary.hotel?.tier ?? '-'}）`
  );
  console.log(
    `总花费：¥${travel.itinerary.totalCost} / 预算 ¥${travelBudget} | 修订次数：${travel.revisions} | 奖励得分：${travel.evaluation.totalScore.toFixed(2)}（${travel.evaluation.passed ? '通过' : '未通过'}）`
  );
  for (const day of travel.itinerary.dailyPlans) {
    const spots = day.activities.map((a) => a.name).join(' → ');
    const weatherText = day.weather
      ? `${day.weather.condition} ${day.weather.minTempC}~${day.weather.maxTempC}°C`
      : '天气未知';
    console.log(`  Day ${day.day}（${weatherText}）：${spots}`);
  }

  // 2. 5.2 自动化深度研究智能体
  printSection('5.2 自动化深度研究：Orchestrator-Worker 上下文隔离 + Maker-Checker 核查');
  const research = await runDeepResearch(
    {
      topic: 'MCP 与 A2A 协议在多智能体系统中的分工与协同',
      depth: 'standard',
      maxSubTopics: 3,
      maxSources: 6,
      mode: activeMode,
    },
    { complete: liveComplete }
  );
  console.log(`研报标题：${research.report.title}`);
  console.log(
    `子主题：${research.subtopics.length} 个 | 来源：${research.report.sources.length} 篇 | NoteStore 笔记：${research.noteStoreCount} 条 | 截断：${research.truncatedCount} 次`
  );
  console.log(
    `Maker-Checker 核查：${research.report.verification.supportedClaims}/${research.report.verification.totalClaims} 条断言获证据支持（综合置信度 ${(research.report.verification.overallConfidence * 100).toFixed(0)}%）`
  );
  console.log(`摘要：${research.report.executiveSummary.slice(0, 110)}...`);

  // 3. 5.3 赛博小镇
  printSection('5.3 赛博小镇：VectorMemory 记忆流 + A2A 居民对话 + 突发事件注入');
  const town = createCyberTown({ mode: activeMode, complete: liveComplete });
  const cards = town.getA2ACards();
  console.log(`已初始化小镇：${town.getSnapshot().locations.length} 个地点，${cards.length} 位居民已注册 A2A Agent Card。`);

  const tick1Events: string[] = [];
  for await (const event of town.stepTick()) {
    if (event.type === 'town_dialogue') {
      tick1Events.push(`${event.dialogue.speakerName ?? event.dialogue.speakerId}：${event.dialogue.content}`);
    }
  }
  console.log(`Tick 1（${town.getSnapshot().timeLabel}）完成，产生对话 ${tick1Events.length} 条。`);

  const rainEvent = PRESET_TOWN_EVENTS[0];
  if (rainEvent) {
    town.injectEvent(rainEvent);
    console.log(`已注入突发事件：「${rainEvent.title}」`);
  }

  let tick2Dialogues = 0;
  for await (const event of town.stepTick()) {
    if (event.type === 'town_dialogue') {
      tick2Dialogues += 1;
      if (tick2Dialogues <= 2) {
        console.log(`  [A2A 对话] ${event.dialogue.speakerName ?? event.dialogue.speakerId}：${event.dialogue.content}`);
      }
    }
  }
  const topMemories = await town.getResidentMemories('lin-shen', '大雨 广场');
  console.log(
    `Tick 2（${town.getSnapshot().timeLabel}）完成，林深检索「大雨 广场」命中 ${topMemories.length} 条记忆（Top1 score=${topMemories[0]?.score.toFixed(3) ?? '0'}）。`
  );

  // 4. 5.4 你的第一个实战项目起步包
  printSection('5.4 实战项目起步包：createAgent + ToolRegistry + ContextGuard + Trajectory');
  const starter = await runStarterDemo(
    '请核对上线前检查项，并按 2 次调用（每次 1200 输入 / 300 输出 Token）估算成本。',
    { mode: activeMode },
    { complete: liveComplete }
  );
  console.log(`运行状态：${starter.ok ? '成功' : '失败'} | 耗时：${starter.durationMs ?? 0}ms | Tokens：${starter.usage?.totalTokens ?? 0}`);
  console.log(`输出摘要：${starter.output.slice(0, 140)}${starter.output.length > 140 ? '...' : ''}`);

  console.log(`\n🎉 第五章综合实战演示结束（mode=${activeMode}）。\n`);
}

if (isDirectRun(process.argv[1], import.meta.url)) {
  const mode = process.argv.slice(2).find((arg) => !arg.startsWith('-'));
  await runAppsCliDemo(mode === 'live' ? 'live' : 'offline');
}
