import type { A2AAgentCard, A2ARouter } from '../types.js';
import { createA2ARouter } from './a2a-router.js';

export const RESEARCH_AGENT_CARD: A2AAgentCard = {
  protocolVersion: '1.0',
  name: 'research-specialist',
  description: '技术调研专家，负责梳理技术方案、对比生态与输出调研报告',
  url: 'https://agents.local/research-specialist',
  capabilities: { streaming: false, pushNotifications: false },
  skills: [
    {
      id: 'tech-research',
      name: '技术调研',
      description: '围绕指定技术主题做结构化调研并产出要点与建议',
      tags: ['research', '技术调研', '调研', '方案对比'],
      examples: ['调研 MCP 与 A2A 协议在 Agent 基础设施中的分工'],
    },
  ],
};

export const CODE_REVIEWER_AGENT_CARD: A2AAgentCard = {
  protocolVersion: '1.0',
  name: 'code-reviewer',
  description: '代码审查专家，关注边界条件、协议契约与潜在回归风险',
  url: 'https://agents.local/code-reviewer',
  capabilities: { streaming: false, pushNotifications: false },
  skills: [
    {
      id: 'code-review',
      name: '代码审查',
      description: '审查 TypeScript 实现的功能正确性、边界条件与可维护性',
      tags: ['review', 'code-review', '代码审查', '审查', '质量'],
      examples: ['审查 trimMessagesByBudget 的 tool_call 原子配对逻辑'],
    },
  ],
};

/**
 * 预置两个协作 Agent 的 A2A 路由，供 CLI 与单测演示跨智能体发现与任务委派。
 * handler 输出完全确定性，不依赖网络与随机数。
 */
export function createDemoA2ARouter(): A2ARouter {
  const router = createA2ARouter();

  router.registerAgent(RESEARCH_AGENT_CARD, async (input) => {
    const topic = input.trim() || '未指定主题';
    return {
      output: `【research-specialist】完成技术调研：${topic}。建议从协议契约、离线可测性与演进成本三方面评估。`,
      artifacts: [
        {
          name: 'research-report.md',
          mimeType: 'text/markdown',
          content: [
            `# 技术调研报告`,
            '',
            `- 主题：${topic}`,
            '- 结论一：协议实现应优先复用标准 SDK，封装适配层隔离传输细节。',
            '- 结论二：离线可复现的测试夹具是长期演进的基础设施。',
            '- 建议：先以最小闭环验证，再逐步接入真实服务。',
          ].join('\n'),
        },
      ],
    };
  });

  router.registerAgent(CODE_REVIEWER_AGENT_CARD, async (input) => {
    const target = input.trim() || '未指定代码';
    return {
      output: `【code-reviewer】完成代码审查：${target}。已检查边界条件、异常兜底与测试覆盖。`,
      artifacts: [
        {
          name: 'review-report.md',
          mimeType: 'text/markdown',
          content: [
            '# 代码审查报告',
            '',
            `- 审查对象：${target}`,
            '- 风险点：确认超长输入/异常输入不会破坏状态机或产生孤立 tool 消息。',
            '- 建议：补充确定性单测覆盖成功、失败与未知目标兜底路径。',
          ].join('\n'),
        },
      ],
    };
  });

  return router;
}
