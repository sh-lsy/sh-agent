/**
 * 第四章：基础设施 —— 统一导出入口。
 *
 * 这里只做再导出与 CLI 演示分发；各子模块保持独立，
 * 前端组件可按需 import 所需子模块，不必拖入整套基础设施。
 */
export type * from './types.js';

// memory：记忆系统与 Agentic RAG
export * from './memory/embedder.js';
export * from './memory/vector-memory.js';
export * from './memory/rag.js';
export * from './memory/memory-tools.js';

// context：上下文工程
export * from './context/token-counter.js';
export * from './context/truncator.js';
export * from './context/budget-trimmer.js';
export * from './context/context-builder.js';
export * from './context/note-store.js';
export * from './context/context-guard-plugin.js';

// mcp：MCP 协议实战
export * from './mcp/demo-server.js';
export * from './mcp/mcp-client.js';

// a2a：A2A v1.0 协议路由
export * from './a2a/a2a-router.js';
export * from './a2a/demo-agents.js';

// eval：轨迹、可验证奖励与自动化评估
export * from './eval/trajectory.js';
export * from './eval/rewards.js';
export * from './eval/eval-runner.js';

import type { ChatCompletionMessageParam } from 'openai/resources/chat/completions';
import { createAgent } from '@framework/core/create-agent.js';
import { isDirectRun } from '@framework/cli/entry.js';
import { scriptedComplete, toolCall } from '@framework/testing/fake-llm.js';
import type { EvalCase } from './types.js';
import { createHashEmbedder } from './memory/embedder.js';
import { createVectorMemoryStore } from './memory/vector-memory.js';
import { createMemoryTools } from './memory/memory-tools.js';
import { createTokenCounter } from './context/token-counter.js';
import { trimMessagesByBudget } from './context/budget-trimmer.js';
import { truncateToolOutput } from './context/truncator.js';
import { createDemoMcpServer } from './mcp/demo-server.js';
import { createInMemoryMcpClient, mcpToolsToAgentTools } from './mcp/mcp-client.js';
import { createDemoA2ARouter } from './a2a/demo-agents.js';
import { trajectoryFromEvents } from './eval/trajectory.js';
import { runEvalSuite, formatEvalReport } from './eval/eval-runner.js';

function printSection(title: string): void {
  console.log(`\n${'═'.repeat(72)}\n§ ${title}\n${'═'.repeat(72)}`);
}

/**
 * 第四章离线综合演示：
 * 记忆混合检索 → 上下文预算裁剪/截断 → 真实 MCP Server 接入 createAgent →
 * A2A 发现与委派 → 3 个离线评测用例与 Markdown 报告。
 * 全程零网络请求、零外部服务，结果确定可复现。
 */
export async function runInfraCliDemo(): Promise<void> {
  console.log('第四章基础设施离线演示：哈希嵌入 + 内存 MCP 传输 + 脚本化假模型，零网络请求。');

  // 1. 长期记忆：写入 + 混合检索召回
  printSection('8.x 记忆系统：写入长期记忆并混合检索召回');
  const embedder = createHashEmbedder(128);
  const memoryStore = createVectorMemoryStore(embedder);
  await memoryStore.add({
    id: 'mem-mcp',
    content: 'MCP 2026-07-28 规范采用 Streamable HTTP 与无状态发现机制。',
    kind: 'semantic',
    tags: ['mcp', '协议'],
    importance: 0.9,
  });
  await memoryStore.add({
    id: 'mem-context',
    content: '上下文裁剪必须把 assistant(tool_calls) 与紧随的 tool 消息作为原子组保留。',
    kind: 'procedural',
    tags: ['context', '裁剪'],
    importance: 0.8,
  });
  await memoryStore.add({
    id: 'mem-a2a',
    content: 'A2A v1.0 通过 Agent Card 发现技能，并用 Task 状态机跟踪跨智能体委派。',
    kind: 'semantic',
    tags: ['a2a', '协议'],
    importance: 0.7,
  });
  await memoryStore.add({
    id: 'mem-life',
    content: '周末适合去公园散步，今天天气晴朗。',
    kind: 'episodic',
    tags: ['生活'],
    importance: 0.2,
  });

  const memoryHits = await memoryStore.search('MCP 协议采用什么传输方式', { topK: 3 });
  console.log(`已写入 ${memoryStore.size()} 条记忆；查询「MCP 协议采用什么传输方式」命中 ${memoryHits.length} 条：`);
  for (const hit of memoryHits) {
    console.log(
      `  - [${hit.record.id}] score=${hit.score.toFixed(3)} vector=${hit.vectorScore.toFixed(3)} ` +
        `keyword=${hit.keywordScore.toFixed(3)} recency=${hit.recencyScore.toFixed(3)} :: ${hit.record.content}`
    );
  }

  // 2. 上下文工程：超预算消息裁剪（保 system + 保 tool 配对）+ 工具输出头尾截断
  printSection('9.x 上下文工程：预算裁剪（保 system + 保 tool_call 原子配对）与工具输出截断');
  const counter = createTokenCounter('cl100k_base');
  const longHistory: ChatCompletionMessageParam[] = [
    { role: 'system', content: '你是第四章演示助手。' },
    { role: 'user', content: `旧问题：请完整复述需求文档。${'需求细节。'.repeat(80)}` },
    { role: 'assistant', content: `旧回答：${'这是上一轮冗长的回答内容。'.repeat(80)}` },
    { role: 'user', content: '请通过 MCP 查询第四章知识卡片。' },
    {
      role: 'assistant',
      content: null,
      tool_calls: [
        {
          id: 'call-demo-1',
          type: 'function',
          function: { name: 'lookup_handbook', arguments: '{"topic":"mcp"}' },
        },
      ],
    },
    {
      role: 'tool',
      tool_call_id: 'call-demo-1',
      content: 'MCP 2026-07-28 规范强调 Streamable HTTP 与无状态发现。',
    },
  ];
  const trimmed = trimMessagesByBudget(
    longHistory,
    { maxTokens: 260, reserveForOutput: 90, keepRecentTurns: 1 },
    counter,
    { summarizeDropped: (dropped) => `已压缩 ${dropped.length} 条较早的历史消息（保留最近一轮与工具调用配对）。` }
  );
  console.log(
    `消息裁剪：${trimmed.report.beforeTokens} -> ${trimmed.report.afterTokens} tokens` +
      `（预算 ${trimmed.report.budgetTokens}），丢弃 ${trimmed.report.droppedCount} 条，` +
      `保留工具配对 ${trimmed.report.preservedToolPairs} 组。`
  );
  if (trimmed.report.summaryText) console.log(`  历史摘要：${trimmed.report.summaryText}`);

  const longOutput = `【工具输出头】${'中间日志明细。'.repeat(120)}【工具输出尾：错误码 E_DEMO】`;
  const truncation = truncateToolOutput(longOutput, { maxChars: 160, headRatio: 0.65 });
  console.log(
    `工具输出截断：原始 ${truncation.originalChars} 字符 -> 保留 ${truncation.keptChars} 字符` +
      `（truncated=${truncation.truncated}）。`
  );
  console.log(`  截断结果首尾：${truncation.output.replace(/\n/g, ' ').slice(0, 80)} …`);

  // 3. MCP：InMemoryTransport 启动真实 McpServer 并挂入第三章 createAgent
  printSection('10.x MCP 协议：真实 McpServer + InMemoryTransport 接入 createAgent');
  const mcpServer = createDemoMcpServer();
  const mcpClient = await createInMemoryMcpClient('sh-agent-handbook-mcp', mcpServer);
  try {
    const mcpTools = await mcpToolsToAgentTools(mcpClient, {
      onCall: (info) => {
        console.log(`  [mcp_call] ${info.server}/${info.tool} ok=${info.ok} ${info.durationMs}ms`);
      },
    });
    const resources = await mcpClient.listResources();
    console.log(`MCP 工具：${mcpTools.map((tool) => tool.name).join('、')}`);
    console.log(`MCP 资源：${resources.map((resource) => resource.uri).join('、')}`);

    const mcpComplete = scriptedComplete([
      { toolCalls: [toolCall('lookup_handbook', 'call-mcp-demo', { topic: 'mcp' })] },
      {
        content:
          '根据 MCP 知识卡片：MCP 2026-07-28 强调 Streamable HTTP 与无状态发现，工具经适配后可直接注入 createAgent。',
      },
    ]);
    const mcpAgent = createAgent({
      name: 'InfraMcpAgent',
      systemPrompt: '你是第四章 MCP 演示助手。',
      tools: mcpTools,
      complete: mcpComplete.complete,
    });
    const mcpResult = await mcpAgent.collect('请查询第四章 MCP 知识卡片。');
    const toolResultCount = mcpResult.events.filter((event) => event.type === 'tool_result').length;
    console.log(`Agent 最终答案：${mcpResult.answer}`);
    console.log(
      `本轮统计：${mcpResult.usage.totalTokens} tokens，模型调用 ${mcpResult.usage.modelCalls} 次，工具结果事件 ${toolResultCount} 条。`
    );
  } finally {
    await mcpClient.close();
  }

  // 4. A2A v1.0：Agent Card 发现 → 技能匹配 → 任务委派
  printSection('10.x A2A v1.0：Agent Card 发现、技能匹配与任务委派');
  const router = createDemoA2ARouter();
  const cards = router.discover();
  console.log(
    `已注册 Agent：${cards
      .map((card) => `${card.name}（${card.skills.map((skill) => skill.name).join('/')}）`)
      .join('、')}`
  );
  const matchedAgents = router.findBySkill('技术调研');
  console.log(
    `按技能关键词「技术调研」匹配：${matchedAgents.map((card) => card.name).join('、') || '（无）'}`
  );
  const researchAgent = matchedAgents[0];
  if (researchAgent) {
    const states: string[] = [];
    const task = await router.delegate(
      researchAgent.name,
      '调研 MCP 与 A2A 在 Agent 基础设施中的分工',
      {
        skillId: researchAgent.skills[0]?.id,
        onStateChange: (record) => states.push(record.state),
      }
    );
    console.log(`任务 ${task.id} 状态流转：${states.join(' → ')}`);
    console.log(
      `产出 Artifacts：${task.artifacts
        .map((artifact) => `${artifact.name}（${artifact.mimeType}，${artifact.content.length} 字符）`)
        .join('、')}`
    );
    console.log(`任务记录可回查：${router.getTask(task.id)?.state}`);
  }

  // 5. 评估：3 个离线基准用例 + Markdown 报告
  printSection('12.x 自动化评估：3 个离线基准用例与 Markdown 评测报告');
  const evalMemoryStore = createVectorMemoryStore(embedder);
  await evalMemoryStore.add({
    content: '上下文工程的核心是预算意识。',
    kind: 'semantic',
    tags: ['context'],
    importance: 0.9,
  });
  const evalMemoryTools = createMemoryTools(evalMemoryStore);

  const evalCases: EvalCase[] = [
    {
      id: 'infra-memory-save',
      title: '记忆写入：通过 save_memory 落盘',
      input: '请记住：上下文工程的核心是预算意识。',
      expected: {
        mustInclude: ['预算'],
        expectedTools: ['save_memory'],
        maxSteps: 4,
        maxTokens: 200,
      },
    },
    {
      id: 'infra-memory-search',
      title: '混合检索：通过 search_memory 召回',
      input: '请回忆关于预算意识的记忆。',
      expected: {
        mustInclude: ['预算'],
        expectedTools: ['search_memory'],
        maxSteps: 4,
        maxTokens: 200,
      },
    },
    {
      id: 'infra-gssc-answer',
      title: 'GSSC 四阶段直答',
      input: 'GSSC 包含哪四个阶段？',
      expected: {
        mustInclude: ['Gather', 'Select', 'Structure', 'Compress'],
        mustNotInclude: ['不知道'],
        maxSteps: 4,
        maxTokens: 200,
      },
    },
  ];

  const caseReplies: Record<string, Parameters<typeof scriptedComplete>[0]> = {
    'infra-memory-save': [
      {
        toolCalls: [
          toolCall('save_memory', 'call-save-demo', {
            content: '上下文工程的核心是预算意识。',
            kind: 'semantic',
            tags: ['context'],
          }),
        ],
      },
      { content: '已记住：上下文工程的核心是预算意识。' },
    ],
    'infra-memory-search': [
      {
        toolCalls: [toolCall('search_memory', 'call-search-demo', { query: '预算意识' })],
      },
      { content: '根据记忆检索：上下文工程的核心是预算意识。' },
    ],
    'infra-gssc-answer': [
      {
        content:
          'GSSC 四阶段：Gather（收集）、Select（选择）、Structure（结构化）、Compress（压缩）。',
      },
    ],
  };

  const report = await runEvalSuite({
    suiteName: '第四章基础设施离线基准',
    cases: evalCases,
    passThreshold: 0.6,
    runCase: async (evalCase) => {
      const script = scriptedComplete(caseReplies[evalCase.id] ?? [{ content: '（无脚本回复）' }]);
      const caseAgent = createAgent({
        name: `Eval-${evalCase.id}`,
        systemPrompt: '你是第四章评测用例助手，按需调用工具并简洁作答。',
        tools: evalMemoryTools,
        complete: script.complete,
      });
      const collected = await caseAgent.collect(evalCase.input);
      return trajectoryFromEvents({
        runId: `eval-${evalCase.id}`,
        caseId: evalCase.id,
        input: evalCase.input,
        events: collected.events,
        usage: collected.usage,
        durationMs: collected.durationMs,
        succeeded: !collected.events.some((event) => event.type === 'error') && collected.answer.length > 0,
      });
    },
  });

  console.log(formatEvalReport(report));
  console.log('\n🎉 第四章离线演示结束：全程零网络请求、零外部服务。\n');
}

if (isDirectRun(process.argv[1], import.meta.url)) {
  await runInfraCliDemo();
}
