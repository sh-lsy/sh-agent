import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { ChatCompletionTool } from 'openai/resources/chat/completions';
import { z } from 'zod';
import type {
  ExecutableTool,
  McpCallResult,
  McpClientAdapter,
  McpResourceInfo,
  McpToolInfo,
} from '../types.js';

function formatError(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function extractTextBlocks(content: unknown): string {
  if (!Array.isArray(content)) return '';
  const parts: string[] = [];
  for (const block of content) {
    if (!block || typeof block !== 'object') continue;
    const record = block as { type?: unknown; text?: unknown };
    if (record.type === 'text' && typeof record.text === 'string') {
      parts.push(record.text);
      continue;
    }
    // 非文本内容（图片/嵌入资源等）退化为可读 JSON，避免静默丢信息
    try {
      parts.push(JSON.stringify(block));
    } catch {
      // 忽略无法序列化的块
    }
  }
  return parts.join('\n');
}

function normalizeInputSchema(schema: Record<string, unknown> | undefined): Record<string, unknown> {
  let cloned: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(JSON.stringify(schema ?? {}));
    cloned =
      parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : {};
  } catch {
    cloned = {};
  }
  delete cloned.$schema;
  if (typeof cloned.type !== 'string') cloned.type = 'object';
  if (cloned.type === 'object' && (!cloned.properties || typeof cloned.properties !== 'object')) {
    cloned.properties = {};
  }
  return cloned;
}

/**
 * 通过 InMemoryTransport 连接标准 MCP Client 与 McpServer。
 * 同进程内存传输零网络、零子进程，适合离线单测与 CLI 演示；
 * 生产环境替换 transport 为 Streamable HTTP / stdio 即可复用同一适配器接口。
 */
export async function createInMemoryMcpClient(
  serverName: string,
  server: McpServer
): Promise<McpClientAdapter> {
  const client = new Client(
    { name: 'sh-agent-mcp-client', version: '1.0.0' },
    { capabilities: {} }
  );
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

  const adapter: McpClientAdapter = {
    serverName,
    transport: 'in-memory',

    async listTools(): Promise<McpToolInfo[]> {
      const result = await client.listTools();
      return result.tools.map((tool) => ({
        name: tool.name,
        ...(tool.description === undefined ? {} : { description: tool.description }),
        inputSchema: normalizeInputSchema(tool.inputSchema as Record<string, unknown> | undefined),
      }));
    },

    async callTool(name: string, args: Record<string, unknown> = {}): Promise<McpCallResult> {
      const startedAt = Date.now();
      try {
        const result = await client.callTool({ name, arguments: args });
        const text = extractTextBlocks(result.content);
        const isError = result.isError === true;
        return {
          ok: !isError,
          text: text || (isError ? '（MCP 工具执行失败，未返回错误文本）' : '（MCP 工具返回空内容）'),
          isError,
          durationMs: Date.now() - startedAt,
        };
      } catch (err: unknown) {
        return {
          ok: false,
          text: `【MCP 调用错误】工具 [${name}] 调用异常：${formatError(err)}`,
          isError: true,
          durationMs: Date.now() - startedAt,
        };
      }
    },

    async listResources(): Promise<McpResourceInfo[]> {
      const result = await client.listResources();
      return result.resources.map((resource) => ({
        uri: resource.uri,
        name: resource.name,
        ...(resource.description === undefined ? {} : { description: resource.description }),
        ...(resource.mimeType === undefined ? {} : { mimeType: resource.mimeType }),
      }));
    },

    async readResource(uri: string): Promise<string> {
      const result = await client.readResource({ uri });
      const parts: string[] = [];
      for (const content of result.contents) {
        if ('text' in content && typeof content.text === 'string') {
          parts.push(content.text);
        } else if ('blob' in content && typeof content.blob === 'string') {
          parts.push(`[二进制资源 ${content.uri}，base64 长度 ${content.blob.length}]`);
        }
      }
      return parts.join('\n');
    },

    async close(): Promise<void> {
      // 任一侧关闭失败都不影响另一侧收尾，避免测试 afterEach 因重复 close 失败
      await Promise.allSettled([client.close(), server.close()]);
    },
  };

  return adapter;
}

export interface McpToolsToAgentToolsOptions {
  prefix?: string;
  onCall?: (info: {
    server: string;
    tool: string;
    ok: boolean;
    durationMs: number;
  }) => void;
}

function parseRawArgs(rawArgs: string | Record<string, unknown>): {
  ok: true;
  args: Record<string, unknown>;
} | { ok: false; error: string } {
  let parsed: unknown = rawArgs;
  if (typeof rawArgs === 'string') {
    try {
      parsed = JSON.parse(rawArgs);
    } catch {
      return { ok: false, error: `传入的参数不是合法 JSON 字符串："${rawArgs}"` };
    }
  }
  if (parsed === null || parsed === undefined) return { ok: true, args: {} };
  if (typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, error: 'MCP 工具参数必须是 JSON 对象（key-value 结构）' };
  }
  return { ok: true, args: parsed as Record<string, unknown> };
}

/**
 * 把 MCP 工具批量适配为第三章微内核兼容的 ExecutableTool。
 *
 * 关键契约：
 * - toOpenAITool() 输出合法 OpenAI Function Calling schema（强制 type=object）；
 * - run/runSafe 永不抛出未捕获异常，参数解析错误、传输异常都转成可读文本 + ok=false；
 * - onCall 记录每次 MCP 调用耗时与成败，便于接入观测事件（mcp_call）。
 */
export async function mcpToolsToAgentTools(
  adapter: McpClientAdapter,
  options: McpToolsToAgentToolsOptions = {}
): Promise<ExecutableTool[]> {
  const prefix = options.prefix ?? '';
  const toolInfos = await adapter.listTools();

  return toolInfos.map((info) => {
    const exposedName = `${prefix}${info.name}`;
    const description = info.description ?? `MCP 工具 ${info.name}（来自 ${adapter.serverName}）`;
    const parameters = normalizeInputSchema(info.inputSchema);

    const run = async (rawArgs: string | Record<string, unknown>) => {
      const parsed = parseRawArgs(rawArgs);
      if (!parsed.ok) {
        return {
          ok: false,
          output: `【工具参数格式错误】工具 [${exposedName}]：${parsed.error}。请传入 JSON 对象后重试。`,
        };
      }

      const startedAt = Date.now();
      try {
        const result = await adapter.callTool(info.name, parsed.args);
        const durationMs = Number.isFinite(result.durationMs)
          ? result.durationMs
          : Date.now() - startedAt;
        try {
          options.onCall?.({
            server: adapter.serverName,
            tool: info.name,
            ok: result.ok,
            durationMs,
          });
        } catch {
          // 观测回调异常不应影响工具结果回灌
        }
        return { ok: result.ok, output: result.text };
      } catch (err: unknown) {
        const durationMs = Date.now() - startedAt;
        try {
          options.onCall?.({
            server: adapter.serverName,
            tool: info.name,
            ok: false,
            durationMs,
          });
        } catch {
          // 同上
        }
        return {
          ok: false,
          output: `【MCP 工具执行错误】工具 [${exposedName}] 调用异常：${formatError(err)}。请检查参数或稍后重试。`,
        };
      }
    };

    const tool: ExecutableTool = {
      name: exposedName,
      description,
      // MCP 入参 schema 由远端的 JSON Schema 决定，这里用宽松 Zod 类型占位，
      // 真正的参数校验交给 MCP Server 端完成；run 负责解析与错误格式化。
      schema: z.record(z.unknown()),
      execute: async (args) => {
        const result = await run(args);
        return result.output;
      },
      toOpenAITool(): ChatCompletionTool {
        return {
          type: 'function',
          function: {
            name: exposedName,
            description,
            parameters: parameters as ChatCompletionTool['function']['parameters'],
          },
        };
      },
      run,
      async runSafe(rawArgs: string | Record<string, unknown>): Promise<string> {
        const result = await run(rawArgs);
        return result.output;
      },
    };

    return tool;
  });
}
