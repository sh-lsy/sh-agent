import type {
  ChunkOptions,
  DocumentChunk,
  Embedder,
  RagSearchResult,
} from '../types.js';
import { cosineSimilarity, scoreKeywordMatch } from './embedder.js';

const DEFAULT_MAX_CHARS = 320;
const DEFAULT_OVERLAP_CHARS = 48;
const RAG_VECTOR_WEIGHT = 0.65;

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

const BREAK_SEPARATORS = [
  '\n\n',
  '\n',
  '。',
  '！',
  '？',
  '；',
  '.',
  '!',
  '?',
  ';',
  '，',
  ',',
  '、',
  ' ',
];

/**
 * 优先在段落、句子标点、逗号/空格处断开，避免把一句话从中间腰斩。
 * 只在窗口后半段寻找断点：否则遇到密集标点会切出大量碎片块。
 */
function findBreakPoint(text: string, start: number, limit: number): number {
  const minBreak = start + Math.max(1, Math.floor((limit - start) * 0.55));
  for (const separator of BREAK_SEPARATORS) {
    const searchFrom = limit - separator.length;
    if (searchFrom < start) continue;
    const index = text.lastIndexOf(separator, searchFrom);
    if (index >= minBreak) return index + separator.length;
  }
  return limit;
}

/**
 * 文本切片：按段落/标点优先切分，相邻块保留 overlapChars 字符重叠，
 * 让跨块语义（如上一块末尾的主语）在检索时仍可被下一块命中。
 *
 * 防死循环约束：overlapChars 被钳制到 maxChars - 1，且每轮游标保证严格前进。
 */
export function chunkText(docId: string, text: string, options: ChunkOptions = {}): DocumentChunk[] {
  const normalized = text.replace(/\r\n?/g, '\n').trim();
  if (normalized.length === 0) return [];

  const maxChars = Math.max(1, Math.floor(options.maxChars ?? DEFAULT_MAX_CHARS));
  const requestedOverlap = Math.max(0, Math.floor(options.overlapChars ?? DEFAULT_OVERLAP_CHARS));
  const overlapChars = Math.min(requestedOverlap, maxChars - 1);

  const chunks: DocumentChunk[] = [];
  let cursor = 0;
  let index = 0;

  while (cursor < normalized.length) {
    const hardEnd = Math.min(normalized.length, cursor + maxChars);
    const end = hardEnd >= normalized.length ? hardEnd : findBreakPoint(normalized, cursor, hardEnd);
    const content = normalized.slice(cursor, end).trim();

    if (content.length > 0) {
      chunks.push({
        id: `${docId}#chunk-${index}`,
        docId,
        index,
        content,
      });
      index += 1;
    }

    if (end >= normalized.length) break;
    const nextCursor = end - overlapChars;
    // overlapChars < maxChars 时 nextCursor 必然前进；这里仍做兜底，杜绝任何死循环可能
    cursor = nextCursor > cursor ? nextCursor : end;
  }

  return chunks;
}

export interface RagKnowledgeBase {
  ingest(
    docId: string,
    text: string,
    metadata?: Record<string, unknown>,
    options?: ChunkOptions
  ): Promise<DocumentChunk[]>;
  search(query: string, topK?: number): Promise<RagSearchResult[]>;
  clear(): void;
  size(): number;
}

/**
 * 轻量 Agentic RAG 知识库：切片 → 嵌入 → 混合检索（向量 + 关键词）。
 * 同一 docId 重复 ingest 时替换旧切片，避免知识库随迭代无限膨胀。
 */
export function createRagKnowledgeBase(embedder: Embedder): RagKnowledgeBase {
  const entries: Array<{ chunk: DocumentChunk; vector: number[] }> = [];

  return {
    async ingest(
      docId: string,
      text: string,
      metadata?: Record<string, unknown>,
      options?: ChunkOptions
    ): Promise<DocumentChunk[]> {
      for (let i = entries.length - 1; i >= 0; i--) {
        if (entries[i]?.chunk.docId === docId) entries.splice(i, 1);
      }

      const baseChunks = chunkText(docId, text, options);
      if (baseChunks.length === 0) return [];

      const chunks: DocumentChunk[] = baseChunks.map((chunk) => ({
        ...chunk,
        ...(metadata ? { metadata: { ...metadata } } : {}),
      }));
      const vectors = await embedder.embedBatch(chunks.map((chunk) => chunk.content));
      chunks.forEach((chunk, index) => {
        entries.push({ chunk, vector: vectors[index] ?? [] });
      });
      return chunks;
    },

    async search(query: string, topK = 5): Promise<RagSearchResult[]> {
      const limit = Math.max(0, Math.floor(topK));
      if (limit === 0 || entries.length === 0) return [];

      const queryVector = await embedder.embed(query);
      const results: RagSearchResult[] = entries.map(({ chunk, vector }) => {
        const vectorScore = clamp01(cosineSimilarity(queryVector, vector));
        const keywordScore = scoreKeywordMatch(query, chunk.content);
        const score = clamp01(RAG_VECTOR_WEIGHT * vectorScore + (1 - RAG_VECTOR_WEIGHT) * keywordScore);
        return { chunk, score, vectorScore, keywordScore };
      });

      results.sort((a, b) => b.score - a.score || a.chunk.index - b.chunk.index);
      return results.slice(0, limit);
    },

    clear(): void {
      entries.length = 0;
    },

    size(): number {
      return entries.length;
    },
  };
}
