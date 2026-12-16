import { describe, expect, it } from 'vitest';
import { createAgent } from '@framework/core/create-agent.js';
import {
  collectEvents,
  filterEvents,
  findEvent,
  scriptedComplete,
  toolCall,
} from '@framework/testing/fake-llm.js';
import { cosineSimilarity, createHashEmbedder } from '../src/memory/embedder.js';
import { createVectorMemoryStore } from '../src/memory/vector-memory.js';
import { chunkText, createRagKnowledgeBase } from '../src/memory/rag.js';
import { createMemoryTools } from '../src/memory/memory-tools.js';

const FIXED_NOW = 1_700_000_000_000;

describe('memory/embedder：余弦相似度与确定性哈希嵌入', () => {
  it('cosineSimilarity 对维度不等与零向量安全返回 0', () => {
    expect(cosineSimilarity([0, 0, 0], [1, 2, 3])).toBe(0);
    expect(cosineSimilarity([], [])).toBe(0);
    expect(cosineSimilarity([1, 0], [1, 0, 0])).toBe(0);
    expect(cosineSimilarity([1, 0], [1, 0])).toBeCloseTo(1, 6);
    expect(cosineSimilarity([1, 0], [0, 1])).toBeCloseTo(0, 6);
    expect(cosineSimilarity([1, 0], [-1, 0])).toBeCloseTo(-1, 6);
  });

  it('哈希嵌入确定性、归一化，且中英文相关句相似度显著高于无关句', async () => {
    const embedder = createHashEmbedder(128);
    expect(embedder.name).toBe('hash-embedder');
    expect(embedder.dimensions).toBe(128);

    const sentence = '向量数据库支持语义检索';
    const first = await embedder.embed(sentence);
    const second = await embedder.embed(sentence);
    expect(first).toHaveLength(128);
    expect(first).toEqual(second);

    const norm = Math.sqrt(first.reduce((sum, value) => sum + value * value, 0));
    expect(norm).toBeCloseTo(1, 5);

    const related = await embedder.embed('语义检索依赖向量数据库');
    const unrelated = await embedder.embed('今天天气很好适合去公园散步');
    const relatedSimilarity = cosineSimilarity(first, related);
    const unrelatedSimilarity = cosineSimilarity(first, unrelated);
    expect(relatedSimilarity).toBeGreaterThan(0.35);
    expect(relatedSimilarity).toBeGreaterThan(unrelatedSimilarity + 0.15);

    const enA = await embedder.embed('context engineering trims messages by token budget');
    const enB = await embedder.embed('token budget trimming for context engineering');
    const enC = await embedder.embed('banana apple orange fruit salad');
    expect(cosineSimilarity(enA, enB)).toBeGreaterThan(cosineSimilarity(enA, enC) + 0.15);

    const batch = await embedder.embedBatch([sentence, '另一句']);
    expect(batch).toHaveLength(2);
    expect(batch[0]).toEqual(first);
    expect(await embedder.embedBatch([])).toEqual([]);
  });
});

describe('memory/vector-memory：混合检索、过滤与时间衰减', () => {
  it('按综合得分排序，并在命中后更新访问记录', async () => {
    const embedder = createHashEmbedder();
    const store = createVectorMemoryStore(embedder);
    const vectorMemory = await store.add({
      content: '向量数据库通过余弦相似度检索语义相近的文档片段',
      kind: 'semantic',
      tags: ['rag', '向量'],
      importance: 0.9,
      createdAt: FIXED_NOW,
    });
    const toolMemory = await store.add({
      content: '工具调用需要 Zod 校验参数并设置超时保护',
      kind: 'procedural',
      tags: ['tools'],
      importance: 0.8,
      createdAt: FIXED_NOW,
    });
    const lifeMemory = await store.add({
      content: '周末去公园散步，天气晴朗',
      kind: 'episodic',
      tags: ['life'],
      importance: 0.3,
      createdAt: FIXED_NOW,
    });

    expect(store.size()).toBe(3);
    expect(store.get(toolMemory.id)?.content).toContain('Zod');
    expect(store.list('semantic').map((record) => record.id)).toEqual([vectorMemory.id]);

    const hits = await store.search('向量数据库语义检索', { topK: 2, now: FIXED_NOW });
    expect(hits).toHaveLength(2);
    expect(hits[0]!.record.id).toBe(vectorMemory.id);
    expect(hits[0]!.score).toBeGreaterThan(hits[1]!.score);
    for (const hit of hits) {
      expect(hit.score).toBeGreaterThanOrEqual(0);
      expect(hit.score).toBeLessThanOrEqual(1);
      expect(hit.vectorScore).toBeGreaterThanOrEqual(0);
      expect(hit.vectorScore).toBeLessThanOrEqual(1);
      expect(hit.keywordScore).toBeGreaterThanOrEqual(0);
      expect(hit.keywordScore).toBeLessThanOrEqual(1);
      expect(hit.recencyScore).toBeGreaterThanOrEqual(0);
      expect(hit.recencyScore).toBeLessThanOrEqual(1);
    }
    expect(vectorMemory.accessCount).toBe(1);
    expect(vectorMemory.lastAccessedAt).toBe(FIXED_NOW);

    const semanticOnly = await store.search('向量 工具 周末', {
      kinds: ['semantic'],
      topK: 5,
      now: FIXED_NOW,
    });
    expect(semanticOnly).toHaveLength(1);
    expect(semanticOnly[0]!.record.kind).toBe('semantic');

    const tagFiltered = await store.search('检索', {
      tags: ['tools'],
      topK: 5,
      minScore: 0,
      now: FIXED_NOW,
    });
    expect(tagFiltered.map((hit) => hit.record.id)).toEqual([toolMemory.id]);

    const vectorHeavy = await store.search('向量数据库语义检索', {
      alpha: 1,
      topK: 1,
      minScore: 0,
      now: FIXED_NOW,
    });
    const keywordHeavy = await store.search('向量数据库语义检索', {
      alpha: 0,
      topK: 1,
      minScore: 0,
      now: FIXED_NOW,
    });
    expect(vectorHeavy[0]!.vectorScore).toBeGreaterThan(0);
    expect(keywordHeavy[0]!.keywordScore).toBeGreaterThan(0);
    expect(vectorHeavy[0]!.score).not.toBeCloseTo(keywordHeavy[0]!.score, 8);

    expect(store.remove(lifeMemory.id)).toBe(true);
    expect(store.remove('missing-id')).toBe(false);
    expect(store.list()).toHaveLength(2);
    store.clear();
    expect(store.size()).toBe(0);
    expect(await store.search('anything')).toEqual([]);
  });

  it('基于 now - lastAccessedAt 的指数衰减让旧记忆排序下降', async () => {
    const embedder = createHashEmbedder();
    const store = createVectorMemoryStore(embedder);
    const staleCreatedAt = FIXED_NOW - 30 * 24 * 60 * 60 * 1000;
    await store.add({ id: 'fresh', content: '时间衰减测试记忆内容', createdAt: FIXED_NOW });
    await store.add({ id: 'stale', content: '时间衰减测试记忆内容', createdAt: staleCreatedAt });

    const hits = await store.search('时间衰减测试记忆内容', {
      topK: 2,
      minScore: 0,
      now: FIXED_NOW,
    });
    expect(hits).toHaveLength(2);
    const freshHit = hits.find((hit) => hit.record.id === 'fresh')!;
    const staleHit = hits.find((hit) => hit.record.id === 'stale')!;
    expect(freshHit.recencyScore).toBeCloseTo(1, 6);
    expect(staleHit.recencyScore).toBeLessThan(0.1);
    expect(freshHit.score).toBeGreaterThan(staleHit.score);
    expect(hits[0]!.record.id).toBe('fresh');
  });
});

describe('memory/rag：文档切片与知识库检索', () => {
  it('chunkText 保持重叠、顺序索引，并钳制过大的 overlapChars 防止死循环', () => {
    const continuous = Array.from({ length: 60 }, (_value, index) => `段落${index}内容甲`).join('');
    const chunks = chunkText('doc-cont', continuous, { maxChars: 50, overlapChars: 10 });
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.map((chunk) => chunk.index)).toEqual(chunks.map((_value, index) => index));
    expect(new Set(chunks.map((chunk) => chunk.id)).size).toBe(chunks.length);
    for (const chunk of chunks) {
      expect(chunk.docId).toBe('doc-cont');
      expect(chunk.content.length).toBeGreaterThan(0);
      expect(chunk.content.length).toBeLessThanOrEqual(50);
    }
    expect(chunks[0]!.content.length).toBe(50);
    expect(chunks[1]!.content.startsWith(chunks[0]!.content.slice(-10))).toBe(true);

    const clamped = chunkText('doc-clamp', '甲乙丙丁戊己庚辛壬癸'.repeat(8), {
      maxChars: 30,
      overlapChars: 100,
    });
    expect(clamped.length).toBeGreaterThan(1);
    expect(clamped.every((chunk) => chunk.content.length <= 30)).toBe(true);
    expect(chunkText('doc-empty', '   \n  ')).toEqual([]);

    const withParagraphs = `${'第一段内容。'.repeat(8)}\n\n${'第二段内容。'.repeat(8)}\n\n${'第三段内容。'.repeat(8)}`;
    const paragraphChunks = chunkText('doc-para', withParagraphs, {
      maxChars: 80,
      overlapChars: 12,
    });
    expect(paragraphChunks.length).toBeGreaterThan(1);
    expect(paragraphChunks.every((chunk) => chunk.content.length <= 80)).toBe(true);
  });

  it('ingest / search / clear / size 支持元数据与同 docId 覆盖', async () => {
    const embedder = createHashEmbedder();
    const kb = createRagKnowledgeBase(embedder);
    const chunks = await kb.ingest(
      'doc-rag',
      '记忆系统使用向量检索召回相关内容。\n\n上下文裁剪需要保留 system 消息与工具调用配对。',
      { source: 'handbook' },
      { maxChars: 40, overlapChars: 5 }
    );
    expect(chunks.length).toBeGreaterThan(0);
    expect(kb.size()).toBe(chunks.length);
    expect(chunks[0]!.metadata).toEqual({ source: 'handbook' });

    await kb.ingest('doc-mcp', 'MCP 通过标准协议暴露工具与资源。', { source: 'protocol' });
    expect(kb.size()).toBe(chunks.length + 1);

    const results = await kb.search('向量检索召回', 2);
    expect(results.length).toBeGreaterThan(0);
    expect(results[0]!.chunk.docId).toBe('doc-rag');
    expect(results[0]!.score).toBeGreaterThanOrEqual(results[1]?.score ?? 0);
    expect(results[0]!.vectorScore).toBeGreaterThanOrEqual(0);
    expect(results[0]!.vectorScore).toBeLessThanOrEqual(1);
    expect(results[0]!.keywordScore).toBeGreaterThanOrEqual(0);
    expect(results[0]!.keywordScore).toBeLessThanOrEqual(1);

    await kb.ingest('doc-mcp', 'MCP 协议更新：无状态发现。', { source: 'protocol' });
    expect(kb.size()).toBe(chunks.length + 1);
    expect(await kb.search('向量检索召回', 0)).toEqual([]);

    kb.clear();
    expect(kb.size()).toBe(0);
    expect(await kb.search('任意查询')).toEqual([]);
  });
});

describe('memory/memory-tools：工具定义与第三章微内核集成', () => {
  it('search_memory / save_memory 可独立执行并处理非法参数', async () => {
    const embedder = createHashEmbedder();
    const store = createVectorMemoryStore(embedder);
    const tools = createMemoryTools(store);
    expect(tools.map((tool) => tool.name).sort()).toEqual(['save_memory', 'search_memory']);

    const saveTool = tools.find((tool) => tool.name === 'save_memory')!;
    const searchTool = tools.find((tool) => tool.name === 'search_memory')!;

    const saveResult = await saveTool.run({
      content: '用户偏好使用 TypeScript 编写 Agent',
      kind: 'semantic',
      tags: ['preference'],
      importance: 0.8,
    });
    expect(saveResult.ok).toBe(true);
    expect(saveResult.output).toContain('记忆已保存');
    expect(store.size()).toBe(1);

    const badArgs = await saveTool.run('{not json');
    expect(badArgs.ok).toBe(false);
    expect(badArgs.output).toContain('参数格式错误');

    const searchResult = await searchTool.run({ query: 'TypeScript Agent 偏好', topK: 3 });
    expect(searchResult.ok).toBe(true);
    expect(searchResult.output).toContain('记忆检索');
    expect(searchResult.output).toContain('TypeScript');
  });

  it('注入 createAgent 后可完成保存与检索两轮工具调用', async () => {
    const embedder = createHashEmbedder();
    const store = createVectorMemoryStore(embedder);
    const tools = createMemoryTools(store);
    const { complete, requests } = scriptedComplete([
      {
        toolCalls: [
          toolCall('save_memory', 'call-save-1', {
            content: '第四章记忆工具集成测试内容',
            kind: 'semantic',
            tags: ['test'],
          }),
        ],
      },
      {
        toolCalls: [
          toolCall('search_memory', 'call-search-1', {
            query: '记忆工具集成测试',
            topK: 3,
          }),
        ],
      },
      { content: '已保存并检索到记忆。' },
    ]);

    const agent = createAgent({
      name: 'MemoryToolAgent',
      systemPrompt: '你是记忆工具集成测试助手。',
      tools,
      complete,
    });
    const events = await collectEvents(agent.run('请保存并检索一条记忆'));
    const toolResults = filterEvents(events, 'tool_result');
    expect(toolResults).toHaveLength(2);
    expect(toolResults.every((result) => result.ok)).toBe(true);
    expect(toolResults[1]!.output).toContain('记忆工具集成测试内容');
    expect(findEvent(events, 'final_answer')?.content).toBe('已保存并检索到记忆。');
    expect(store.size()).toBe(1);
    expect(requests).toHaveLength(3);
    expect(requests[0]!.tools?.map((tool) => tool.function.name)).toEqual(
      expect.arrayContaining(['save_memory', 'search_memory'])
    );
  });
});
