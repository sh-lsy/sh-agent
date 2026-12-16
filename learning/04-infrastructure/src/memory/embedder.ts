import OpenAI from 'openai';
import type { Embedder, EmbeddingVector } from '../types.js';

const DEFAULT_OPENAI_EMBEDDING_MODEL = 'text-embedding-3-small';
const DEFAULT_DIMENSIONS = 128;

const CJK_RUN_RE = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]+/g;
const LATIN_WORD_RE = /[a-z0-9]+(?:[-_'][a-z0-9]+)*/g;

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

/**
 * 余弦相似度。
 *
 * 维度不一致或存在零向量时直接返回 0，而不是抛错：
 * 检索链路里一条脏数据不应让整次召回失败。
 */
export function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length === 0 || a.length !== b.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    const x = a[i];
    const y = b[i];
    if (!Number.isFinite(x) || !Number.isFinite(y)) return 0;
    dot += x * y;
    normA += x * x;
    normB += y * y;
  }
  if (normA === 0 || normB === 0) return 0;
  const similarity = dot / (Math.sqrt(normA) * Math.sqrt(normB));
  return Math.max(-1, Math.min(1, similarity));
}

function cjkBigrams(run: string): string[] {
  if (run.length <= 2) return [run];
  const terms: string[] = [];
  for (let i = 0; i < run.length - 1; i++) {
    terms.push(run.slice(i, i + 2));
  }
  return terms;
}

/**
 * 抽取用于关键词覆盖度计算的检索词。
 *
 * 英文按单词切分；中文按 2-gram 切分（单字/双字短语整体保留），
 * 这样无需中文分词词典也能让「向量检索」与「语义检索」共享「检索」词面。
 */
export function extractSearchTerms(text: string): string[] {
  const lower = text.toLowerCase();
  const seen = new Set<string>();
  const terms: string[] = [];
  const push = (term: string) => {
    if (!term || seen.has(term)) return;
    seen.add(term);
    terms.push(term);
  };

  for (const match of lower.matchAll(LATIN_WORD_RE)) push(match[0]);
  for (const match of lower.matchAll(CJK_RUN_RE)) {
    for (const term of cjkBigrams(match[0])) push(term);
  }
  return terms;
}

/**
 * 无词典关键词覆盖率：查询词在目标文本中的命中比例（0 ~ 1）。
 * 目标是「词面重叠」而非语言学分词，因此对中英文混合查询天然友好。
 */
export function scoreKeywordMatch(query: string, haystack: string): number {
  const terms = extractSearchTerms(query);
  const lower = haystack.toLowerCase();
  if (terms.length === 0) return 0;

  let matched = 0;
  for (const term of terms) {
    if (lower.includes(term)) matched += 1;
  }
  let score = matched / terms.length;

  const phrase = query.trim().toLowerCase();
  if (phrase.length > 0 && lower.includes(phrase)) score = 1;
  return clamp01(score);
}

/**
 * FNV-1a 32 位哈希：跨运行完全确定，不依赖 Math.random / 进程种子。
 * 第二组种子用于生成符号位，等价于 signed hashing trick，
 * 能把不同特征尽量均匀地摊到固定维度上，降低哈希碰撞带来的伪相似。
 */
function hashString(text: string, seed: number): number {
  let hash = (0x811c9dc5 ^ seed) >>> 0;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

function collectEmbeddingFeatures(text: string): Array<{ feature: string; weight: number }> {
  const lower = text.toLowerCase();
  const weights = new Map<string, number>();
  const add = (feature: string, weight: number) => {
    weights.set(feature, (weights.get(feature) ?? 0) + weight);
  };

  for (const term of extractSearchTerms(lower)) add(`term:${term}`, 1);

  // 中文单字作为低权重特征：能容忍「数据库」与「数据」这类部分重叠
  for (const match of lower.matchAll(CJK_RUN_RE)) {
    for (const char of match[0]) add(`char:${char}`, 0.25);
  }

  // 英文词内 3-gram：让 retrieve / retrieval 这类同根词获得额外相似度
  for (const match of lower.matchAll(LATIN_WORD_RE)) {
    const word = match[0];
    if (word.length < 4) continue;
    for (let i = 0; i < word.length - 2; i++) {
      add(`gram:${word.slice(i, i + 3)}`, 0.15);
    }
  }

  return [...weights.entries()].map(([feature, weight]) => ({ feature, weight }));
}

function embedText(text: string, dimensions: number): EmbeddingVector {
  const vector = new Array<number>(dimensions).fill(0);
  const features = collectEmbeddingFeatures(text);
  if (features.length === 0) return vector;

  for (const { feature, weight } of features) {
    const index = hashString(feature, 0x9e3779b1) % dimensions;
    const sign = (hashString(feature, 0x85ebca6b) & 1) === 0 ? 1 : -1;
    vector[index] = (vector[index] ?? 0) + sign * weight;
  }

  let normSquared = 0;
  for (const value of vector) normSquared += value * value;
  if (normSquared === 0) return vector;

  const norm = Math.sqrt(normSquared);
  for (let i = 0; i < vector.length; i++) vector[i] = (vector[i] ?? 0) / norm;
  return vector;
}

/**
 * 纯 TS 确定性哈希嵌入器（零外部依赖、零网络）。
 *
 * 它不是语义模型，但通过「中英文词/2-gram + 字级特征 + 带符号哈希投影 + L2 归一化」，
 * 能让词面重叠的句子显著靠近、无关句子远离，适合离线单测与本地演示。
 * 需要真实语义能力时在在线模式下换用 createOpenAIEmbedder。
 */
export function createHashEmbedder(dimensions = DEFAULT_DIMENSIONS): Embedder {
  const dims = Number.isFinite(dimensions) && dimensions > 0 ? Math.floor(dimensions) : DEFAULT_DIMENSIONS;

  return {
    name: 'hash-embedder',
    dimensions: dims,
    async embed(text: string): Promise<EmbeddingVector> {
      return embedText(text, dims);
    },
    async embedBatch(texts: string[]): Promise<EmbeddingVector[]> {
      return texts.map((text) => embedText(text, dims));
    },
  };
}

export interface OpenAIEmbedderOptions {
  model?: string;
  apiKey?: string;
  baseURL?: string;
}

/**
 * OpenAI 兼容向量接口适配器：只在真实在线模式使用，单测绝不触发网络请求。
 * 客户端懒创建，避免仅 import 模块时因缺少 OPENAI_API_KEY 而启动失败。
 */
export function createOpenAIEmbedder(options: OpenAIEmbedderOptions = {}): Embedder {
  const model = options.model ?? DEFAULT_OPENAI_EMBEDDING_MODEL;
  let client: OpenAI | undefined;

  const getClient = (): OpenAI => {
    if (client) return client;
    const apiKey = options.apiKey ?? process.env.OPENAI_API_KEY;
    if (!apiKey || apiKey === 'your_api_key_here') {
      throw new Error(
        '【配置提示】未检测到有效的 OPENAI_API_KEY，请通过 options.apiKey 传入或在 .env 中配置。参考 .env.example'
      );
    }
    const baseURL = options.baseURL ?? process.env.OPENAI_BASE_URL;
    client = new OpenAI({ apiKey, ...(baseURL ? { baseURL } : {}) });
    return client;
  };

  return {
    name: 'openai-embedder',
    // text-embedding-3-small 默认维度；若使用自定义模型，以接口返回向量维度为准
    dimensions: 1536,
    async embed(text: string): Promise<EmbeddingVector> {
      const response = await getClient().embeddings.create({ model, input: text });
      const embedding = response.data[0]?.embedding;
      if (!embedding) throw new Error('[openai-embedder] 向量接口未返回数据。');
      return embedding;
    },
    async embedBatch(texts: string[]): Promise<EmbeddingVector[]> {
      if (texts.length === 0) return [];
      const response = await getClient().embeddings.create({ model, input: texts });
      // 接口允许乱序返回，按 index 还原与入参一一对应的顺序
      return [...response.data]
        .sort((a, b) => a.index - b.index)
        .map((item) => item.embedding);
    },
  };
}
