import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';

export const HANDBOOK_SERVER_NAME = 'sh-agent-handbook-mcp';
export const HANDBOOK_SERVER_VERSION = '1.0.0';
export const HANDBOOK_OVERVIEW_URI = 'handbook://ch04/overview';

export interface HandbookCard {
  topic: string;
  title: string;
  keywords: string[];
  summary: string;
}

/** 内置第四章知识卡片：离线可复现，供 MCP 工具与 CLI 演示查询 */
export const HANDBOOK_CARDS: HandbookCard[] = [
  {
    topic: 'memory',
    title: '记忆系统与 Agentic RAG',
    keywords: ['memory', '记忆', 'rag', '向量', '检索', 'embedding', '召回'],
    summary:
      '长期记忆按 episodic / semantic / procedural / working 分类，混合检索综合向量相似度、关键词覆盖度、时间衰减与重要度；RAG 先把文档按段落/标点切块并保留重叠，再向量化入库支持相似性召回。',
  },
  {
    topic: 'context',
    title: '上下文工程',
    keywords: ['context', '上下文', 'token', '预算', '裁剪', '截断', 'gssc', '摘要'],
    summary:
      '上下文工程以 Token 预算为核心：用 js-tiktoken 本地计数，按 GSSC（Gather/Select/Structure/Compress）装配上下文；裁剪历史时始终保留 system，并把 assistant(tool_calls) 与 tool 消息视为不可拆分的原子组；超长工具输出采用头尾保留的中间省略截断。',
  },
  {
    topic: 'mcp',
    title: 'MCP 协议实战',
    keywords: ['mcp', 'model context protocol', '工具', '资源', 'server', 'client', 'transport'],
    summary:
      'MCP 是模型与外部工具/资源之间的标准协议，规范版本号为 MCP 2026-07-28（Streamable HTTP + 无状态发现）。本项目使用 @modelcontextprotocol/sdk：McpServer 暴露工具与资源，Client 通过 InMemoryTransport（离线）或 HTTP/stdio 连接，并经适配器转成第三章的 ExecutableTool 注入 createAgent。',
  },
  {
    topic: 'a2a',
    title: 'A2A v1.0 智能体协作',
    keywords: ['a2a', 'agent2agent', '协作', 'agent card', '任务', '路由', '委派'],
    summary:
      'A2A v1.0 用 Agent Card 描述智能体的技能与能力，通过发现与技能关键词匹配找到目标 Agent，再以 Task 状态机（submitted → working → input-required / completed / failed / canceled）驱动委派，结果以 Artifacts 返回。',
  },
  {
    topic: 'eval',
    title: '轨迹、可验证奖励与自动化评估',
    keywords: ['eval', '评估', '评测', '轨迹', 'trajectory', 'reward', '奖励', '基准'],
    summary:
      '评估体系把一次运行沉淀为 AgentTrajectory（步骤、用量、耗时、成败），用可验证奖励规则（答案匹配、工具命中、效率、无错误）加权归一化打分，再由 EvalSuite 汇总通过率、平均分与 Markdown 报告。',
  },
];

export const HANDBOOK_OVERVIEW_TEXT = `# 第四章：基础设施概览

本章把前三章的 Agent 能力补齐为可落地的工程基础设施：

1. **记忆与 Agentic RAG（memory）**：混合检索（向量 + 关键词 + 时效 + 重要度）、文本切片与重叠、记忆工具。
2. **上下文工程（context）**：js-tiktoken Token 计数、工具输出头尾截断、保 system 与保 tool_call/tool 原子配对的预算裁剪、GSSC 优先级装配、笔记存储与上下文守卫插件。
3. **MCP 协议实战（mcp）**：基于 @modelcontextprotocol/sdk 的标准 McpServer / Client，工具与资源经 InMemoryTransport 离线联调，再自动适配为 ExecutableTool。
4. **A2A v1.0 协议路由（a2a）**：Agent Card 注册与技能发现、任务状态机委派与 Artifacts 产出。
5. **轨迹与自动化评估（eval）**：无侵入轨迹采集、可验证奖励规则与 EvalSuite Markdown 报告。

遵循 MCP 2026-07-28 与 A2A v1.0 的协议口径；所有演示与单测均可离线运行。`;

function lookupCards(topic: string): HandbookCard[] {
  const keyword = topic.trim().toLowerCase();
  if (!keyword) return [];
  return HANDBOOK_CARDS.filter((card) => {
    if (card.topic.toLowerCase().includes(keyword)) return true;
    if (card.title.toLowerCase().includes(keyword)) return true;
    if (card.summary.toLowerCase().includes(keyword)) return true;
    return card.keywords.some((item) => item.toLowerCase().includes(keyword) || keyword.includes(item.toLowerCase()));
  });
}

const MODEL_TIER_PRICING = {
  fast: { inputPerMillion: 0.27, outputPerMillion: 1.1 },
  reasoning: { inputPerMillion: 0.55, outputPerMillion: 2.19 },
} as const;

/**
 * 创建标准 MCP Server（基于 @modelcontextprotocol/sdk 的 McpServer）。
 * 所有数据均内置且确定性，可在单测与 CLI 中离线复用。
 */
export function createDemoMcpServer(): McpServer {
  const server = new McpServer({
    name: HANDBOOK_SERVER_NAME,
    version: HANDBOOK_SERVER_VERSION,
  });

  server.registerTool(
    'lookup_handbook',
    {
      title: '查询第四章知识卡片',
      description: '按主题关键词查询第四章基础设施知识卡片（记忆、上下文、MCP、A2A、评估）',
      inputSchema: {
        topic: z.string().min(1).describe('要查询的主题，例如 memory / context / mcp / a2a / eval'),
      },
    },
    async ({ topic }) => {
      const cards = lookupCards(topic);
      if (cards.length === 0) {
        return {
          content: [
            {
              type: 'text' as const,
              text: `未找到主题「${topic}」对应的知识卡片。可查询主题：${HANDBOOK_CARDS.map((card) => card.topic).join('、')}。`,
            },
          ],
        };
      }
      const text = cards
        .map((card) => `【${card.title}｜${card.topic}】\n${card.summary}`)
        .join('\n\n');
      return { content: [{ type: 'text' as const, text }] };
    }
  );

  server.registerTool(
    'estimate_token_cost',
    {
      title: '估算模型调用成本',
      description: '根据输入/输出 Token 数与模型档位（fast / reasoning）估算调用成本',
      inputSchema: {
        inputTokens: z.number().int().nonnegative().describe('输入 Token 数'),
        outputTokens: z.number().int().nonnegative().describe('输出 Token 数'),
        modelTier: z.enum(['fast', 'reasoning']).describe('模型档位：fast 或 reasoning'),
      },
    },
    async ({ inputTokens, outputTokens, modelTier }) => {
      const pricing = MODEL_TIER_PRICING[modelTier];
      const cost =
        (inputTokens / 1_000_000) * pricing.inputPerMillion +
        (outputTokens / 1_000_000) * pricing.outputPerMillion;
      return {
        content: [
          {
            type: 'text' as const,
            text: [
              `【成本估算】档位=${modelTier}`,
              `输入 ${inputTokens} tokens × $${pricing.inputPerMillion}/百万 + 输出 ${outputTokens} tokens × $${pricing.outputPerMillion}/百万`,
              `估算成本：$${cost.toFixed(6)}（教学用静态单价，仅供参考）`,
            ].join('\n'),
          },
        ],
      };
    }
  );

  server.registerResource(
    'ch04-overview',
    HANDBOOK_OVERVIEW_URI,
    {
      title: '第四章基础设施概览',
      description: '第四部分核心模块与协议口径总览（Markdown）',
      mimeType: 'text/markdown',
    },
    async (uri) => ({
      contents: [
        {
          uri: uri.href,
          mimeType: 'text/markdown',
          text: HANDBOOK_OVERVIEW_TEXT,
        },
      ],
    })
  );

  return server;
}
