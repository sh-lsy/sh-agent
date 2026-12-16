import type {
  AddMemoryInput,
  Embedder,
  MemoryKind,
  MemoryRecord,
  MemorySearchOptions,
  ScoredMemory,
  VectorMemoryStore,
} from '../types.js';
import { cosineSimilarity, scoreKeywordMatch } from './embedder.js';

/** 时间衰减半衰期：7 天未访问的记忆，时效得分衰减到 0.5 */
const RECENCY_HALF_LIFE_MS = 7 * 24 * 60 * 60 * 1000;

const DEFAULT_TOP_K = 5;
const DEFAULT_MIN_SCORE = 0.05;
const DEFAULT_ALPHA = 0.65;

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

function createMemoryId(): string {
  return `memory-${globalThis.crypto.randomUUID()}`;
}

function recencyDecay(lastAccessedAt: number, now: number): number {
  const ageMs = Math.max(0, now - lastAccessedAt);
  return Math.pow(0.5, ageMs / RECENCY_HALF_LIFE_MS);
}

/**
 * 带混合检索的内存向量库。
 *
 * 检索得分不是单纯比相似度：
 * relevance  = alpha * vectorScore + (1 - alpha) * keywordScore
 * score      = relevance * (0.8 + 0.2 * importance) * (0.8 + 0.2 * recencyScore)
 *
 * 这样语义词面相关性决定基本盘，重要度与新鲜度只做温和修正，
 * 不会让一条「很重要但完全不相关」的记忆压过正确答案。
 */
export function createVectorMemoryStore(embedder: Embedder): VectorMemoryStore {
  const entries = new Map<string, { record: MemoryRecord; vector: number[] }>();

  const store: VectorMemoryStore = {
    async add(input: AddMemoryInput): Promise<MemoryRecord> {
      const createdAt = input.createdAt ?? Date.now();
      const record: MemoryRecord = {
        id: input.id ?? createMemoryId(),
        content: input.content,
        kind: input.kind ?? 'semantic',
        tags: [...(input.tags ?? [])],
        importance: clamp01(input.importance ?? 0.5),
        createdAt,
        lastAccessedAt: createdAt,
        accessCount: 0,
        ...(input.metadata ? { metadata: { ...input.metadata } } : {}),
      };
      const vector = await embedder.embed(input.content);
      entries.set(record.id, { record, vector });
      return record;
    },

    async search(query: string, options: MemorySearchOptions = {}): Promise<ScoredMemory[]> {
      const topK = Math.max(0, Math.floor(options.topK ?? DEFAULT_TOP_K));
      if (topK === 0 || entries.size === 0) return [];

      const minScore = options.minScore ?? DEFAULT_MIN_SCORE;
      const alpha = clamp01(options.alpha ?? DEFAULT_ALPHA);
      const now = options.now ?? Date.now();
      const kinds = options.kinds;
      const tags = options.tags;
      const queryVector = await embedder.embed(query);

      const scored: ScoredMemory[] = [];
      for (const { record, vector } of entries.values()) {
        if (kinds && kinds.length > 0 && !kinds.includes(record.kind)) continue;
        if (tags && tags.length > 0 && !tags.some((tag) => record.tags.includes(tag))) continue;

        const vectorScore = clamp01(cosineSimilarity(queryVector, vector));
        const haystack = record.tags.length > 0 ? `${record.content}\n${record.tags.join(' ')}` : record.content;
        const keywordScore = scoreKeywordMatch(query, haystack);
        const recencyScore = recencyDecay(record.lastAccessedAt, now);

        const relevance = alpha * vectorScore + (1 - alpha) * keywordScore;
        const importanceFactor = 0.8 + 0.2 * clamp01(record.importance);
        const recencyFactor = 0.8 + 0.2 * recencyScore;
        const score = clamp01(relevance * importanceFactor * recencyFactor);

        if (score < minScore) continue;
        scored.push({ record, score, vectorScore, keywordScore, recencyScore });
      }

      scored.sort(
        (a, b) =>
          b.score - a.score ||
          b.record.createdAt - a.record.createdAt ||
          a.record.id.localeCompare(b.record.id)
      );

      const hits = scored.slice(0, topK);
      for (const hit of hits) {
        hit.record.lastAccessedAt = now;
        hit.record.accessCount += 1;
      }
      return hits;
    },

    get(id: string): MemoryRecord | undefined {
      return entries.get(id)?.record;
    },

    remove(id: string): boolean {
      return entries.delete(id);
    },

    list(kind?: MemoryKind): MemoryRecord[] {
      const records = [...entries.values()].map((entry) => entry.record);
      return kind ? records.filter((record) => record.kind === kind) : records;
    },

    clear(): void {
      entries.clear();
    },

    size(): number {
      return entries.size;
    },
  };

  return store;
}
