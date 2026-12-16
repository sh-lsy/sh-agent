import { z } from 'zod';
import { defineTool } from '@paradigms/tools.js';
import type { ExecutableTool } from '../types.js';
import type { MemoryKind, VectorMemoryStore } from '../types.js';

const MEMORY_KINDS = ['episodic', 'semantic', 'procedural', 'working'] as const;

const memoryKindSchema = z.enum(MEMORY_KINDS);

function formatHit(index: number, hit: { record: { id: string; kind: MemoryKind; tags: string[]; content: string }; score: number; vectorScore: number; keywordScore: number; recencyScore: number }): string {
  const tags = hit.record.tags.length > 0 ? ` tags=[${hit.record.tags.join(', ')}]` : '';
  return [
    `${index + 1}. [${hit.record.id}] (${hit.record.kind}${tags})`,
    `   综合=${hit.score.toFixed(3)} 向量=${hit.vectorScore.toFixed(3)} 关键词=${hit.keywordScore.toFixed(3)} 时效=${hit.recencyScore.toFixed(3)}`,
    `   内容：${hit.record.content}`,
  ].join('\n');
}

/**
 * 把长期记忆库包装成第三章微内核可直接注入的两个工具：
 * - search_memory：混合检索召回
 * - save_memory：写入新记忆（含类型、标签、重要度）
 */
export function createMemoryTools(store: VectorMemoryStore): ExecutableTool[] {
  const searchMemoryTool = defineTool({
    name: 'search_memory',
    description: '从长期记忆中检索与查询相关的条目，返回综合得分与内容摘要',
    schema: z.object({
      query: z.string().min(1).describe('检索查询语句，支持中英文混合'),
      topK: z.number().int().positive().max(20).optional().describe('最多返回条数，默认 5'),
      kinds: z.array(memoryKindSchema).optional().describe('按记忆类型过滤：episodic / semantic / procedural / working'),
      tags: z.array(z.string()).optional().describe('按标签过滤，命中任意一个标签即通过'),
      alpha: z.number().min(0).max(1).optional().describe('向量得分权重（0~1），默认 0.65'),
    }),
    execute: async ({ query, topK, kinds, tags, alpha }) => {
      const hits = await store.search(query, {
        ...(topK === undefined ? {} : { topK }),
        ...(kinds === undefined ? {} : { kinds: [...kinds] }),
        ...(tags === undefined ? {} : { tags }),
        ...(alpha === undefined ? {} : { alpha }),
      });
      if (hits.length === 0) return `【记忆检索】未找到与「${query}」相关的记忆。`;
      return [
        `【记忆检索】查询「${query}」命中 ${hits.length} 条：`,
        ...hits.map((hit, index) => formatHit(index, hit)),
      ].join('\n');
    },
  });

  const saveMemoryTool = defineTool({
    name: 'save_memory',
    description: '将一条重要信息写入长期记忆库，供后续跨会话检索复用',
    schema: z.object({
      content: z.string().min(1).describe('要保存的记忆内容'),
      kind: memoryKindSchema.optional().describe('记忆类型，默认 semantic'),
      tags: z.array(z.string()).optional().describe('便于过滤的标签列表'),
      importance: z.number().min(0).max(1).optional().describe('重要度（0~1），默认 0.5'),
    }),
    execute: async ({ content, kind, tags, importance }) => {
      const record = await store.add({
        content,
        ...(kind === undefined ? {} : { kind }),
        ...(tags === undefined ? {} : { tags }),
        ...(importance === undefined ? {} : { importance }),
      });
      const preview = content.length > 60 ? `${content.slice(0, 60)}…` : content;
      return `【记忆已保存】id=${record.id} kind=${record.kind} importance=${record.importance.toFixed(2)} 内容：${preview}`;
    },
  });

  return [searchMemoryTool, saveMemoryTool] as ExecutableTool[];
}
