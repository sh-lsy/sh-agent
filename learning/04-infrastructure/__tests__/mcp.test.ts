import { afterEach, describe, expect, it } from 'vitest';
import { createAgent } from '@framework/core/create-agent.js';
import {
  collectEvents,
  filterEvents,
  findEvent,
  scriptedComplete,
  toolCall,
} from '@framework/testing/fake-llm.js';
import type { McpClientAdapter } from '../src/types.js';
import {
  createDemoMcpServer,
  HANDBOOK_OVERVIEW_URI,
  HANDBOOK_SERVER_NAME,
} from '../src/mcp/demo-server.js';
import { createInMemoryMcpClient, mcpToolsToAgentTools } from '../src/mcp/mcp-client.js';

const activeAdapters: McpClientAdapter[] = [];

async function setupAdapter(): Promise<McpClientAdapter> {
  const server = createDemoMcpServer();
  const adapter = await createInMemoryMcpClient(HANDBOOK_SERVER_NAME, server);
  activeAdapters.push(adapter);
  return adapter;
}

afterEach(async () => {
  while (activeAdapters.length > 0) {
    await activeAdapters.pop()!.close();
  }
});

describe('mcp：真实 McpServer + Client + InMemoryTransport', () => {
  it('列出工具与资源，并读取第四章概览 Resource', async () => {
    const adapter = await setupAdapter();
    expect(adapter.serverName).toBe(HANDBOOK_SERVER_NAME);
    expect(adapter.transport).toBe('in-memory');

    const tools = await adapter.listTools();
    expect(tools.map((tool) => tool.name).sort()).toEqual([
      'estimate_token_cost',
      'lookup_handbook',
    ]);
    const lookup = tools.find((tool) => tool.name === 'lookup_handbook')!;
    expect(lookup.description).toContain('知识卡片');
    expect(lookup.inputSchema.type).toBe('object');
    expect(
      (lookup.inputSchema.properties as Record<string, unknown> | undefined)?.topic
    ).toBeDefined();

    const resources = await adapter.listResources();
    const overviewResource = resources.find(
      (resource) => resource.uri === HANDBOOK_OVERVIEW_URI
    );
    expect(overviewResource).toBeDefined();
    expect(overviewResource!.name).toBe('ch04-overview');
    expect(overviewResource!.mimeType).toBe('text/markdown');

    const overview = await adapter.readResource(HANDBOOK_OVERVIEW_URI);
    expect(overview).toContain('第四章');
    expect(overview).toContain('MCP');
    expect(overview).toContain('A2A v1.0');
  });

  it('调用工具：知识卡片查询、成本估算、未命中主题与异常兜底', async () => {
    const adapter = await setupAdapter();

    const hit = await adapter.callTool('lookup_handbook', { topic: 'mcp' });
    expect(hit.ok).toBe(true);
    expect(hit.isError).toBe(false);
    expect(hit.text).toContain('MCP');
    expect(hit.text).toContain('2026-07-28');
    expect(hit.durationMs).toBeGreaterThanOrEqual(0);

    const miss = await adapter.callTool('lookup_handbook', { topic: '完全无关主题xyz' });
    expect(miss.ok).toBe(true);
    expect(miss.text).toContain('未找到');

    const fast = await adapter.callTool('estimate_token_cost', {
      inputTokens: 1_000_000,
      outputTokens: 500_000,
      modelTier: 'fast',
    });
    const reasoning = await adapter.callTool('estimate_token_cost', {
      inputTokens: 1_000_000,
      outputTokens: 500_000,
      modelTier: 'reasoning',
    });
    expect(fast.ok).toBe(true);
    expect(reasoning.ok).toBe(true);
    expect(fast.text).toContain('fast');
    expect(reasoning.text).toContain('reasoning');
    expect(fast.text).toContain('$0.820000');
    expect(reasoning.text).toContain('$1.645000');

    const unknownTool = await adapter.callTool('no_such_tool', {});
    expect(unknownTool.ok).toBe(false);
    expect(unknownTool.isError).toBe(true);
    expect(unknownTool.text.length).toBeGreaterThan(0);

    const invalidArgs = await adapter.callTool('estimate_token_cost', {
      inputTokens: -1,
      outputTokens: 0,
      modelTier: 'fast',
    });
    expect(invalidArgs.ok).toBe(false);
    expect(invalidArgs.isError).toBe(true);
  });
});

describe('mcp/mcp-client：mcpToolsToAgentTools 适配器', () => {
  it('构建合法 OpenAI 工具 schema，记录 onCall，参数错误不抛异常', async () => {
    const adapter = await setupAdapter();
    const calls: Array<{ server: string; tool: string; ok: boolean; durationMs: number }> = [];
    const tools = await mcpToolsToAgentTools(adapter, {
      prefix: 'mcp_',
      onCall: (info) => calls.push(info),
    });
    expect(tools.map((tool) => tool.name).sort()).toEqual([
      'mcp_estimate_token_cost',
      'mcp_lookup_handbook',
    ]);

    const lookupTool = tools.find((tool) => tool.name === 'mcp_lookup_handbook')!;
    const openaiTool = lookupTool.toOpenAITool();
    expect(openaiTool.type).toBe('function');
    expect(openaiTool.function.name).toBe('mcp_lookup_handbook');
    expect(openaiTool.function.parameters?.type).toBe('object');
    expect(
      (openaiTool.function.parameters?.properties as Record<string, unknown> | undefined)?.topic
    ).toBeDefined();

    const runResult = await lookupTool.run({ topic: 'a2a' });
    expect(runResult.ok).toBe(true);
    expect(runResult.output).toContain('A2A');
    expect(calls).toHaveLength(1);
    expect(calls[0]!.server).toBe(HANDBOOK_SERVER_NAME);
    expect(calls[0]!.tool).toBe('lookup_handbook');
    expect(calls[0]!.ok).toBe(true);
    expect(calls[0]!.durationMs).toBeGreaterThanOrEqual(0);

    const badJson = await lookupTool.runSafe('{bad json');
    expect(badJson).toContain('参数格式错误');
    expect(calls).toHaveLength(1);

    const contextText = await lookupTool.runSafe({ topic: 'context' });
    expect(contextText).toContain('上下文工程');
    expect(calls).toHaveLength(2);
  });

  it('底层传输抛错时 run/runSafe 永不抛出未捕获异常', async () => {
    const failingAdapter: McpClientAdapter = {
      serverName: 'failing-server',
      transport: 'in-memory',
      async listTools() {
        return [{ name: 'boom', description: '失败工具', inputSchema: { type: 'object' } }];
      },
      async callTool() {
        throw new Error('transport down');
      },
      async listResources() {
        return [];
      },
      async readResource() {
        return '';
      },
      async close() {
        // no-op
      },
    };

    const tools = await mcpToolsToAgentTools(failingAdapter);
    expect(tools).toHaveLength(1);
    const result = await tools[0]!.run({});
    expect(result.ok).toBe(false);
    expect(result.output).toContain('transport down');
    const safeText = await tools[0]!.runSafe({});
    expect(safeText).toContain('transport down');
    expect(safeText).toContain('boom');
  });

  it('经 mcpToolsToAgentTools 挂载第三章 createAgent 完成端到端离线调用', async () => {
    const adapter = await setupAdapter();
    const tools = await mcpToolsToAgentTools(adapter);
    expect(tools.map((tool) => tool.name).sort()).toEqual([
      'estimate_token_cost',
      'lookup_handbook',
    ]);

    const { complete, requests } = scriptedComplete([
      {
        toolCalls: [toolCall('lookup_handbook', 'call-mcp-1', { topic: 'mcp' })],
      },
      { content: '根据 MCP 手册：MCP 2026-07-28 使用 Streamable HTTP。' },
    ]);
    const agent = createAgent({
      name: 'McpAgent',
      systemPrompt: '你是 MCP 演示助手。',
      tools,
      complete,
    });
    const events = await collectEvents(agent.run('查询 MCP 协议要点'));
    const toolResults = filterEvents(events, 'tool_result');
    expect(toolResults).toHaveLength(1);
    expect(toolResults[0]!.ok).toBe(true);
    expect(toolResults[0]!.tool).toBe('lookup_handbook');
    expect(toolResults[0]!.output).toContain('MCP');
    expect(findEvent(events, 'final_answer')?.content).toContain('Streamable HTTP');
    expect(requests[0]!.tools?.map((tool) => tool.function.name)).toContain('lookup_handbook');
    expect(requests[0]!.tools?.every((tool) => tool.function.parameters?.type === 'object')).toBe(
      true
    );
  });
});
