import { describe, expect, it } from 'vitest';
import type { ChatCompletionMessageParam } from 'openai/resources/chat/completions';
import { createAgent } from '@framework/core/create-agent.js';
import { createInMemoryStore } from '@framework/memory/in-memory-store.js';
import {
  createTraceTool,
  scriptedComplete,
  toolCall,
} from '@framework/testing/fake-llm.js';
import type {
  ContextCandidate,
  ToolTruncationResult,
  TrimReport,
} from '../src/types.js';
import { createTokenCounter } from '../src/context/token-counter.js';
import { truncateToolOutput } from '../src/context/truncator.js';
import { trimMessagesByBudget } from '../src/context/budget-trimmer.js';
import { createContextBuilder } from '../src/context/context-builder.js';
import { createNoteStore, createNoteTools } from '../src/context/note-store.js';
import { createContextGuardPlugin } from '../src/context/context-guard-plugin.js';

function toolCallingAssistant(callIds: string[]): ChatCompletionMessageParam {
  return {
    role: 'assistant',
    content: null,
    tool_calls: callIds.map((id, index) => ({
      id,
      type: 'function' as const,
      function: { name: 'lookup', arguments: JSON.stringify({ q: String.fromCharCode(65 + index) }) },
    })),
  };
}

describe('context/token-counter：js-tiktoken 本地计数', () => {
  it('统计文本、单条消息（含 role 与 tool_calls 开销）与消息数组总数', () => {
    const counter = createTokenCounter();
    expect(counter.encoding).toBe('cl100k_base');
    expect(counter.countText('')).toBe(0);
    expect(counter.countText('hello world')).toBeGreaterThan(0);
    expect(counter.countText('hello world '.repeat(10))).toBeGreaterThan(
      counter.countText('hello world')
    );

    const userMessage: ChatCompletionMessageParam = { role: 'user', content: '你好，上下文工程' };
    expect(counter.countMessage(userMessage)).toBeGreaterThan(
      counter.countText('你好，上下文工程')
    );

    const plainAssistant: ChatCompletionMessageParam = { role: 'assistant', content: '调用工具' };
    const toolAssistant: ChatCompletionMessageParam = {
      role: 'assistant',
      content: null,
      tool_calls: [
        {
          id: 'call-1',
          type: 'function',
          function: { name: 'lookup', arguments: '{"topic":"mcp"}' },
        },
      ],
    };
    expect(counter.countMessage(toolAssistant)).toBeGreaterThan(
      counter.countMessage(plainAssistant)
    );
    const messages = [userMessage, toolAssistant];
    expect(counter.countMessages(messages)).toBe(
      counter.countMessage(userMessage) + counter.countMessage(toolAssistant)
    );

    const oCounter = createTokenCounter('o200k_base');
    expect(oCounter.encoding).toBe('o200k_base');
    expect(oCounter.countText('上下文工程与 MCP 协议')).toBeGreaterThan(0);
  });
});

describe('context/truncator：工具输出头尾截断', () => {
  it('未超限原样返回，超限时保留头尾并插入省略提示', () => {
    const short = truncateToolOutput('short output', { maxChars: 100 });
    expect(short).toEqual({
      output: 'short output',
      truncated: false,
      originalChars: 'short output'.length,
      keptChars: 'short output'.length,
    });

    const long = `HEAD-${'x'.repeat(500)}-TAIL`;
    const result = truncateToolOutput(long, { maxChars: 120, headRatio: 0.65 });
    expect(result.truncated).toBe(true);
    expect(result.originalChars).toBe(long.length);
    expect(result.keptChars).toBe(result.output.length);
    expect(result.output.length).toBeLessThanOrEqual(120);
    expect(result.output.startsWith('HEAD-')).toBe(true);
    expect(result.output.endsWith('-TAIL')).toBe(true);
    expect(result.output).toContain('已省略中间');
    expect(result.output).toContain(String(long.length));

    const headHeavy = truncateToolOutput(long, { maxChars: 120, headRatio: 0.8 });
    const tailHeavy = truncateToolOutput(long, { maxChars: 120, headRatio: 0.2 });
    expect(headHeavy.output.length).toBeLessThanOrEqual(120);
    expect(tailHeavy.output.length).toBeLessThanOrEqual(120);
    expect(headHeavy.output.indexOf('已省略')).toBeGreaterThan(
      tailHeavy.output.indexOf('已省略')
    );
    expect(headHeavy.output.endsWith('-TAIL')).toBe(true);
    expect(tailHeavy.output.startsWith('HEAD-')).toBe(true);

    expect(truncateToolOutput('abc', { maxChars: 0 })).toEqual({
      output: '',
      truncated: true,
      originalChars: 3,
      keptChars: 0,
    });
  });
});

describe('context/budget-trimmer：预算裁剪与原子配对', () => {
  const counter = createTokenCounter();
  const system: ChatCompletionMessageParam = { role: 'system', content: '你是一个严谨的助手。' };
  const oldUser: ChatCompletionMessageParam = {
    role: 'user',
    content: `旧问题：${'旧历史问题内容。'.repeat(40)}`,
  };
  const oldAssistant: ChatCompletionMessageParam = {
    role: 'assistant',
    content: `旧回答：${'旧历史回答内容。'.repeat(40)}`,
  };
  const recentUser: ChatCompletionMessageParam = { role: 'user', content: '请查询最新数据。' };
  const toolAssistant = toolCallingAssistant(['call-a', 'call-b']);
  const toolA: ChatCompletionMessageParam = { role: 'tool', tool_call_id: 'call-a', content: '工具结果甲：42' };
  const toolB: ChatCompletionMessageParam = { role: 'tool', tool_call_id: 'call-b', content: '工具结果乙：43' };

  it('保留 system 与最近轮次，整组保留 assistant(tool_calls)+tool 并如实统计报告', () => {
    const messages = [system, oldUser, oldAssistant, recentUser, toolAssistant, toolA, toolB];
    const kept = [system, recentUser, toolAssistant, toolA, toolB];
    const budgetTokens = Math.max(64, counter.countMessages(kept) + 2);

    const { messages: trimmed, report } = trimMessagesByBudget(
      messages,
      { maxTokens: budgetTokens, reserveForOutput: 0, keepRecentTurns: 1 },
      counter
    );

    expect(report.budgetTokens).toBe(budgetTokens);
    expect(report.beforeTokens).toBe(counter.countMessages(messages));
    expect(report.afterTokens).toBe(counter.countMessages(trimmed));
    expect(report.afterTokens).toBeLessThanOrEqual(budgetTokens);
    expect(report.droppedCount).toBe(2);
    expect(report.summarizedCount).toBe(0);
    expect(report.preservedToolPairs).toBe(1);
    expect(trimmed).toEqual(kept);
    expect(trimmed[0]!.role).toBe('system');

    // 无孤立 tool：每条 tool 消息之前都必须存在带对应 tool_call id 的 assistant
    const firstToolIndex = trimmed.findIndex((message) => message.role === 'tool');
    const assistant = trimmed
      .slice(0, firstToolIndex)
      .reverse()
      .find((message) => message.role === 'assistant');
    const callIds =
      assistant && assistant.role === 'assistant' && assistant.tool_calls
        ? assistant.tool_calls.map((call) => call.id)
        : [];
    expect(trimmed.filter((message) => message.role === 'tool').map((message) => message.tool_call_id)).toEqual([
      'call-a',
      'call-b',
    ]);
    expect(callIds).toEqual(['call-a', 'call-b']);
  });

  it('旧工具组被淘汰时整组消失，不产生孤立 tool 或缺失结果的 tool_calls', () => {
    const oldToolAssistant = toolCallingAssistant(['call-old']);
    const oldToolResult: ChatCompletionMessageParam = {
      role: 'tool',
      tool_call_id: 'call-old',
      content: `旧工具结果：${'很长的旧结果。'.repeat(80)}`,
    };
    const finalAssistant: ChatCompletionMessageParam = { role: 'assistant', content: '最新回答' };
    const messages = [system, oldUser, oldToolAssistant, oldToolResult, recentUser, finalAssistant];
    const kept = [system, recentUser, finalAssistant];
    const budgetTokens = Math.max(64, counter.countMessages(kept) + 5);

    const { messages: trimmed, report } = trimMessagesByBudget(
      messages,
      { maxTokens: budgetTokens, reserveForOutput: 0, keepRecentTurns: 1 },
      counter
    );

    expect(report.preservedToolPairs).toBe(0);
    expect(report.droppedCount).toBe(3);
    expect(trimmed.some((message) => message.role === 'tool')).toBe(false);
    expect(
      trimmed.some(
        (message) =>
          message.role === 'assistant' &&
          Array.isArray((message as { tool_calls?: unknown }).tool_calls) &&
          ((message as { tool_calls?: unknown[] }).tool_calls?.length ?? 0) > 0
      )
    ).toBe(false);
    expect(trimmed).toEqual(kept);
    expect(report.afterTokens).toBeLessThanOrEqual(budgetTokens);
  });

  it('提供 summarizeDropped 时在 system 之后插入摘要并如实统计', () => {
    const messages = [system, oldUser, oldAssistant, recentUser, toolAssistant, toolA, toolB];
    const keptTokens = counter.countMessages([system, recentUser, toolAssistant, toolA, toolB]);
    const budgetTokens = Math.max(64, keptTokens + 40);

    const { messages: trimmed, report } = trimMessagesByBudget(
      messages,
      { maxTokens: budgetTokens, reserveForOutput: 0, keepRecentTurns: 1 },
      counter,
      { summarizeDropped: (dropped) => `已压缩 ${dropped.length} 条旧消息` }
    );

    expect(report.summaryText).toBe('已压缩 2 条旧消息');
    expect(report.droppedCount).toBe(2);
    expect(report.summarizedCount).toBe(2);
    expect(report.preservedToolPairs).toBe(1);
    expect(report.afterTokens).toBeLessThanOrEqual(budgetTokens);
    expect(trimmed[0]).toEqual(system);
    expect(trimmed[1]!.role).toBe('system');
    expect(trimmed[1]!.content).toContain('已压缩 2 条旧消息');
    expect(trimmed).toHaveLength(7 - 2 + 1);
  });

  it('未超预算时原样返回且不产生摘要', () => {
    const small = [system, recentUser];
    const { messages: trimmed, report } = trimMessagesByBudget(
      small,
      { maxTokens: 1000, reserveForOutput: 100 },
      counter
    );
    expect(trimmed).toEqual(small);
    expect(report.droppedCount).toBe(0);
    expect(report.summarizedCount).toBe(0);
    expect(report.beforeTokens).toBe(report.afterTokens);
    expect(report.preservedToolPairs).toBe(0);
  });
});

describe('context/context-builder：GSSC 优先级装填', () => {
  it('按 priority 降序装填预算，超预算与重复项进入 dropped', () => {
    const counter = createTokenCounter();
    const builder = createContextBuilder(counter);
    const systemPrompt = '你是助手。';
    const userInput = '请回答。';
    const baseTokens =
      counter.countMessage({ role: 'system', content: systemPrompt }) +
      counter.countMessage({ role: 'user', content: userInput });

    const candidates: ContextCandidate[] = [
      { id: 'c-low', source: 'history', title: '低优先级', content: '低优先级历史内容', priority: 10, tokens: 30 },
      { id: 'c-high', source: 'memory', title: '高优先级', content: '高优先级记忆内容', priority: 90, tokens: 25 },
      { id: 'c-mid', source: 'rag', title: '中优先级', content: '中优先级知识库内容', priority: 60, tokens: 25 },
      { id: 'c-too-big', source: 'note', title: '超预算', content: '应该被丢弃的超大内容', priority: 100, tokens: 9999 },
    ];

    const result = builder.build({
      systemPrompt,
      userInput,
      candidates,
      maxTokens: baseTokens + 60,
    });

    expect(result.budgetTokens).toBe(baseTokens + 60);
    expect(result.messages[0]!.role).toBe('system');
    expect(result.messages.at(-1)).toEqual({ role: 'user', content: userInput });
    expect(result.selected.map((candidate) => candidate.id)).toEqual(['c-high', 'c-mid']);
    expect(result.dropped.map((candidate) => candidate.id)).toEqual(['c-too-big', 'c-low']);
    expect(result.totalTokens).toBeLessThanOrEqual(result.budgetTokens);
    expect(
      result.messages.some(
        (message) => typeof message.content === 'string' && message.content.includes('高优先级记忆内容')
      )
    ).toBe(true);
    expect(
      result.messages.some(
        (message) => typeof message.content === 'string' && message.content.includes('中优先级知识库内容')
      )
    ).toBe(true);

    const dedup = builder.build({
      systemPrompt: 's',
      userInput: 'u',
      candidates: [
        { id: 'dup-a', source: 'memory', content: '重复内容', priority: 50 },
        { id: 'dup-b', source: 'memory', content: '重复内容', priority: 40 },
      ],
      maxTokens: 1000,
    });
    expect(dedup.selected.map((candidate) => candidate.id)).toEqual(['dup-a']);
    expect(dedup.dropped.map((candidate) => candidate.id)).toEqual(['dup-b']);

    const reserved = builder.build({
      systemPrompt,
      userInput,
      candidates: [],
      maxTokens: 200,
      reserveForOutput: 50,
    });
    expect(reserved.budgetTokens).toBe(150);
    expect(reserved.messages).toHaveLength(2);
  });
});

describe('context/note-store：笔记存储与工具', () => {
  it('create / update / get / list / remove / clear 行为完整', () => {
    const store = createNoteStore();
    const note = store.create({
      title: '任务目标',
      category: 'task_state',
      content: '完成第四章模块',
      tags: ['ch04'],
    });
    expect(note.id).toBeTruthy();
    expect(store.get(note.id)?.title).toBe('任务目标');

    store.create({ title: '决策', category: 'decision', content: '采用 js-tiktoken', tags: [] });
    expect(store.list()).toHaveLength(2);
    expect(store.list('decision')).toHaveLength(1);

    const updated = store.update(note.id, {
      content: '完成第四章模块与测试',
      tags: ['ch04', 'done'],
    });
    expect(updated?.content).toBe('完成第四章模块与测试');
    expect(updated?.tags).toEqual(['ch04', 'done']);
    expect(updated?.createdAt).toBe(note.createdAt);
    expect(store.update('missing', { title: 'x' })).toBeUndefined();

    expect(store.remove(note.id)).toBe(true);
    expect(store.remove(note.id)).toBe(false);
    store.clear();
    expect(store.list()).toHaveLength(0);
  });

  it('save_note / list_notes 工具可执行并支持分类过滤', async () => {
    const store = createNoteStore();
    const tools = createNoteTools(store);
    expect(tools.map((tool) => tool.name).sort()).toEqual(['list_notes', 'save_note']);

    const saveTool = tools.find((tool) => tool.name === 'save_note')!;
    const listTool = tools.find((tool) => tool.name === 'list_notes')!;

    const saved = await saveTool.run({
      title: '阻塞点',
      content: '等待接口联调',
      category: 'blocker',
      tags: ['api'],
    });
    expect(saved.ok).toBe(true);
    expect(store.list('blocker')).toHaveLength(1);

    await saveTool.run({ title: '事实', content: 'Token 计数在本地完成' });
    const listed = await listTool.run({ category: 'blocker' });
    expect(listed.ok).toBe(true);
    expect(listed.output).toContain('等待接口联调');
    expect(listed.output).not.toContain('Token 计数在本地完成');
    const all = await listTool.run({});
    expect(all.output).toContain('Token 计数在本地完成');
  });
});

describe('context/context-guard-plugin：接入第三章微内核', () => {
  it('beforeModel 裁剪旧历史、afterTool 截断超长工具输出', async () => {
    const counter = createTokenCounter();
    const memory = createInMemoryStore();
    await memory.addMessage({
      role: 'user',
      content: `旧问题：${'历史消息内容很长。'.repeat(60)}`,
    });
    await memory.addMessage({
      role: 'assistant',
      content: `旧回答：${'历史回复内容很长。'.repeat(60)}`,
    });

    const longTool = createTraceTool(
      'double',
      () => `输出开头-${'长'.repeat(800)}-输出结尾`
    );
    const trimReports: TrimReport[] = [];
    const truncations: Array<{ toolName: string; result: ToolTruncationResult }> = [];
    const plugin = createContextGuardPlugin({
      maxTokens: 240,
      reserveForOutput: 40,
      maxToolOutputChars: 160,
      counter,
      onTrim: (report) => trimReports.push(report),
      onTruncate: (toolName, result) => truncations.push({ toolName, result }),
    });

    const { complete, requests } = scriptedComplete([
      { toolCalls: [toolCall('double', 'call-guard-1', { value: 21 })] },
      { content: '最终答案：42' },
    ]);
    const agent = createAgent({
      name: 'GuardAgent',
      systemPrompt: '你是上下文守卫测试助手。',
      tools: [longTool],
      memory,
      plugins: [plugin],
      complete,
    });

    const result = await agent.collect('请把 21 翻倍');
    expect(result.answer).toBe('最终答案：42');
    expect(trimReports.length).toBeGreaterThanOrEqual(1);
    const firstReport = trimReports[0]!;
    expect(firstReport.droppedCount).toBeGreaterThan(0);
    expect(firstReport.beforeTokens).toBeGreaterThan(firstReport.afterTokens);

    expect(truncations).toHaveLength(1);
    expect(truncations[0]!.toolName).toBe('double');
    expect(truncations[0]!.result.truncated).toBe(true);
    expect(truncations[0]!.result.output.length).toBeLessThanOrEqual(160);

    const toolResultEvent = result.events.find((event) => event.type === 'tool_result');
    expect(toolResultEvent?.type).toBe('tool_result');
    if (toolResultEvent?.type === 'tool_result') {
      expect(toolResultEvent.output.length).toBeLessThanOrEqual(160);
      expect(toolResultEvent.output).toContain('输出开头');
      expect(toolResultEvent.output).toContain('输出结尾');
    }

    expect(requests).toHaveLength(2);
    for (const request of requests) {
      expect(request.messages[0]!.role).toBe('system');
    }
    const toolMessage = requests[1]!.messages.find((message) => message.role === 'tool');
    expect(typeof toolMessage?.content).toBe('string');
    expect((toolMessage?.content as string).length).toBeLessThanOrEqual(160);
  });
});
