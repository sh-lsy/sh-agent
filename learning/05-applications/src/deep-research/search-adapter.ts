/**
 * 研究来源适配器：把离线语料库与在线 Wikipedia 统一成同一份来源契约。
 *
 * 所有返回正文都先经过 truncateToolOutput 头尾截断，避免单条网页撑爆主控上下文；
 * live 模式遇到网络异常、非 200、解析失败或零结果时，统一优雅降级到离线语料。
 */
import { truncateToolOutput } from '@infra/context/truncator.js';
import type { ResearchSource } from '../types.js';
import { searchOfflineCorpus } from './corpus.js';

export interface SearchResearchOptions {
  mode?: 'offline' | 'live';
  limit?: number;
  maxCharsPerDoc?: number;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

export type ResearchSourceWithContent = ResearchSource & {
  content: string;
  truncated: boolean;
};

export interface SearchResearchResult {
  provider: 'wikipedia' | 'offline-corpus';
  sources: ResearchSourceWithContent[];
  note?: string;
}

const DEFAULT_LIMIT = 5;
const DEFAULT_MAX_CHARS_PER_DOC = 1200;
const DEFAULT_TIMEOUT_MS = 4000;
const HEAD_RATIO = 0.7;

function normalizeLimit(limit: number | undefined): number {
  if (limit === undefined || !Number.isFinite(limit)) return DEFAULT_LIMIT;
  return Math.max(1, Math.min(20, Math.floor(limit)));
}

function normalizeMaxChars(maxCharsPerDoc: number | undefined): number {
  if (maxCharsPerDoc === undefined || !Number.isFinite(maxCharsPerDoc)) {
    return DEFAULT_MAX_CHARS_PER_DOC;
  }
  return Math.max(0, Math.floor(maxCharsPerDoc));
}

function normalizeTimeout(timeoutMs: number | undefined): number {
  if (timeoutMs === undefined || !Number.isFinite(timeoutMs)) return DEFAULT_TIMEOUT_MS;
  return Math.max(1, Math.floor(timeoutMs));
}

function buildOfflineSources(
  query: string,
  limit: number,
  maxCharsPerDoc: number
): ResearchSourceWithContent[] {
  const fetchedAt = new Date().toISOString();
  return searchOfflineCorpus(query, limit).map((doc) => {
    const truncated = truncateToolOutput(doc.content, {
      maxChars: maxCharsPerDoc,
      headRatio: HEAD_RATIO,
    });
    return {
      id: doc.id,
      title: doc.title,
      url: doc.url,
      domain: doc.domain,
      snippet: doc.snippet,
      fetchedAt,
      credibility: doc.credibility,
      content: truncated.output,
      truncated: truncated.truncated,
    };
  });
}

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

function decodeHtmlEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, entity: string) => {
    if (entity.startsWith('#x') || entity.startsWith('#X')) {
      const code = Number.parseInt(entity.slice(2), 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : match;
    }
    if (entity.startsWith('#')) {
      const code = Number.parseInt(entity.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : match;
    }
    return NAMED_ENTITIES[entity.toLowerCase()] ?? match;
  });
}

function cleanHtmlText(text: string): string {
  return decodeHtmlEntities(text.replace(/<[^>]*>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}

interface WikiSearchItem {
  title?: unknown;
  snippet?: unknown;
  pageid?: unknown;
  timestamp?: unknown;
}

function extractWikiSearchItems(payload: unknown): WikiSearchItem[] {
  if (!payload || typeof payload !== 'object') return [];
  const query = (payload as { query?: unknown }).query;
  if (!query || typeof query !== 'object') return [];
  const search = (query as { search?: unknown }).search;
  if (!Array.isArray(search)) return [];
  return search.filter(
    (item): item is WikiSearchItem => Boolean(item && typeof item === 'object')
  );
}

function mapWikiItems(
  items: WikiSearchItem[],
  maxCharsPerDoc: number
): ResearchSourceWithContent[] {
  const fetchedAt = new Date().toISOString();
  const usedIds = new Set<string>();
  const sources: ResearchSourceWithContent[] = [];

  for (let index = 0; index < items.length; index += 1) {
    const item = items[index]!;
    if (typeof item.title !== 'string') continue;
    const title = cleanHtmlText(item.title);
    if (!title) continue;

    const rawSnippet = typeof item.snippet === 'string' ? item.snippet : '';
    const cleanedSnippet = cleanHtmlText(rawSnippet);
    const body = cleanedSnippet || title;
    const truncated = truncateToolOutput(body, {
      maxChars: maxCharsPerDoc,
      headRatio: HEAD_RATIO,
    });

    const pageId =
      typeof item.pageid === 'number' || typeof item.pageid === 'string'
        ? String(item.pageid)
        : String(index + 1);
    let sourceId = `wiki-${pageId}`;
    let suffix = 2;
    while (usedIds.has(sourceId)) {
      sourceId = `wiki-${pageId}-${suffix}`;
      suffix += 1;
    }
    usedIds.add(sourceId);

    const pageTitle = title.replace(/\s+/g, '_');
    sources.push({
      id: sourceId,
      title,
      url: `https://zh.wikipedia.org/wiki/${encodeURIComponent(pageTitle)}`,
      domain: 'zh.wikipedia.org',
      snippet: cleanedSnippet || title,
      ...(typeof item.timestamp === 'string' ? { publishedAt: item.timestamp } : {}),
      fetchedAt,
      credibility: 0.72,
      content: truncated.output,
      truncated: truncated.truncated,
    });
  }

  return sources;
}

async function searchWikipedia(
  query: string,
  options: {
    limit: number;
    maxCharsPerDoc: number;
    timeoutMs: number;
    fetchImpl: typeof fetch;
  }
): Promise<ResearchSourceWithContent[]> {
  const params = new URLSearchParams({
    action: 'query',
    list: 'search',
    srsearch: query,
    srlimit: String(options.limit),
    srprop: 'snippet|timestamp',
    format: 'json',
    utf8: '1',
  });
  const url = `https://zh.wikipedia.org/w/api.php?${params.toString()}`;
  const response = await options.fetchImpl(url, {
    signal: AbortSignal.timeout(options.timeoutMs),
  });
  const status = typeof response.status === 'number' ? response.status : 200;
  if (response.ok === false || (status !== 200 && status !== 0)) {
    throw new Error(`Wikipedia HTTP ${status}`);
  }
  const payload = (await response.json()) as unknown;
  const items = extractWikiSearchItems(payload);
  if (items.length === 0) {
    throw new Error('Wikipedia 搜索返回零结果');
  }
  const sources = mapWikiItems(items, options.maxCharsPerDoc);
  if (sources.length === 0) {
    throw new Error('Wikipedia 返回结果缺少有效标题');
  }
  return sources;
}

/**
 * 统一研究检索入口。
 *
 * - offline：直接检索内置语料库，零网络请求；
 * - live：调用免费免 Key 的 Wikipedia Search API，超时默认 4 秒；
 *   任何异常或零结果都会降级到 offline-corpus，并在 note 中写明原因。
 */
export async function searchResearchSources(
  query: string,
  options: SearchResearchOptions = {}
): Promise<{
  provider: 'wikipedia' | 'offline-corpus';
  sources: ResearchSourceWithContent[];
  note?: string;
}> {
  const mode = options.mode ?? 'offline';
  const limit = normalizeLimit(options.limit);
  const maxCharsPerDoc = normalizeMaxChars(options.maxCharsPerDoc);
  const safeQuery = String(query ?? '').trim();

  if (mode === 'offline') {
    return {
      provider: 'offline-corpus',
      sources: buildOfflineSources(safeQuery, limit, maxCharsPerDoc),
    };
  }

  if (!safeQuery) {
    return {
      provider: 'offline-corpus',
      sources: buildOfflineSources(safeQuery, limit, maxCharsPerDoc),
      note: '查询词为空，已降级到离线语料库',
    };
  }

  const fetchImpl = options.fetchImpl ?? fetch;
  try {
    const sources = await searchWikipedia(safeQuery, {
      limit,
      maxCharsPerDoc,
      timeoutMs: normalizeTimeout(options.timeoutMs),
      fetchImpl,
    });
    return { provider: 'wikipedia', sources };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      provider: 'offline-corpus',
      sources: buildOfflineSources(safeQuery, limit, maxCharsPerDoc),
      note: `Wikipedia 实时检索失败，已降级为离线语料库：${message}`,
    };
  }
}
