import { describe, expect, it, vi } from 'vitest';
import type { AppEvent, ResearchNoteItem, ResearchSource } from '../types.js';
import { searchOfflineCorpus } from './corpus.js';
import {
  DEFAULT_MAX_SOURCES,
  DEFAULT_MAX_SUBTOPICS,
  runDeepResearch,
  streamDeepResearch,
  type DeepResearchResult,
} from './research-engine.js';
import { searchResearchSources } from './search-adapter.js';
import { verifyResearchClaims } from './verifier.js';

function createWikiFetchMock(items: unknown[]) {
  return vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => {
    return {
      ok: true,
      status: 200,
      json: async () => ({ query: { search: items } }),
    } as unknown as Response;
  });
}

describe('deep-research/corpus 离线语料检索', () => {
  it('按关键词稳定召回相关主题文档，并在无命中时兜底 top-N', () => {
    const protocolDocs = searchOfflineCorpus('MCP 与 A2A 分工演进', 3);
    expect(protocolDocs).toHaveLength(3);
    expect(
      protocolDocs.some((doc) =>
        `${doc.title}${doc.snippet}${doc.tags.join(' ')}`.toLowerCase().includes('a2a')
      )
    ).toBe(true);
    expect(protocolDocs[0]!.credibility).toBeGreaterThan(0);

    const contextDocs = searchOfflineCorpus('GSSC 上下文工程与 Token 预算', 2);
    expect(contextDocs).toHaveLength(2);
    expect(
      contextDocs.some((doc) =>
        `${doc.title}${doc.tags.join(' ')}`.toLowerCase().includes('gssc')
      )
    ).toBe(true);

    const fallbackDocs = searchOfflineCorpus('zzzz-no-match-query', 2);
    expect(fallbackDocs).toHaveLength(2);
    expect(searchOfflineCorpus('任意查询', 0)).toHaveLength(0);
  });
});

describe('deep-research/research-engine 离线完整流程', () => {
  it('流式发出全部阶段与细粒度事件，并生成带引用与参考文献的 Markdown', async () => {
    const events: AppEvent[] = [];
    const generator = streamDeepResearch({
      topic: 'AI Agent 通信协议：MCP 与 A2A 分工演进',
      depth: 'standard',
      mode: 'offline',
    });
    let finalResult: DeepResearchResult | undefined;
    while (true) {
      const next = await generator.next();
      if (next.done) {
        finalResult = next.value;
        break;
      }
      events.push(next.value);
    }

    expect(finalResult).toBeDefined();
    const stages = events.flatMap((event) =>
      event.type === 'research_stage' ? [event.stage] : []
    );
    expect(stages).toEqual([
      'decompose',
      'search',
      'read',
      'extract',
      'verify',
      'synthesize',
      'complete',
    ]);

    const eventTypes = new Set<string>(events.map((event) => event.type));
    for (const expectedType of [
      'research_subtopics',
      'research_source',
      'research_note',
      'research_claim_verification',
      'research_verification_report',
      'research_report',
    ]) {
      expect(eventTypes.has(expectedType)).toBe(true);
    }

    const report = finalResult!.report;
    expect(report.markdown).toContain('[1]');
    expect(report.markdown).toContain('## 参考文献');
    expect(report.executiveSummary.length).toBeGreaterThan(0);
    expect(report.sections.length).toBe(3);
    expect(report.sources.length).toBeGreaterThan(0);
    expect(report.wordCount).toBeGreaterThan(0);
    expect(finalResult!.noteStoreCount).toBeGreaterThan(0);
    expect(finalResult!.noteStoreCount).toBe(finalResult!.notes.length);
    expect(report.verification.totalClaims).toBeGreaterThan(0);
    expect(report.verification.overallConfidence).toBeGreaterThan(0);
    expect(finalResult!.events.length).toBe(events.length);
  });

  it('严格受 maxSubTopics 与 maxSources 硬上限熔断', async () => {
    const limited = await runDeepResearch({
      topic: '多智能体编排与 Deep Research',
      depth: 'deep',
      mode: 'offline',
      maxSubTopics: 2,
      maxSources: 3,
    });
    expect(limited.subtopics).toHaveLength(2);
    expect(limited.report.sources.length).toBeLessThanOrEqual(3);
    expect(limited.report.sections).toHaveLength(2);

    const veryLimited = await runDeepResearch({
      topic: 'Agent 上下文工程与长期记忆',
      depth: 'deep',
      mode: 'offline',
      maxSubTopics: 1,
      maxSources: 1,
    });
    expect(veryLimited.subtopics).toHaveLength(1);
    expect(veryLimited.report.sources).toHaveLength(1);
    expect(veryLimited.report.sections).toHaveLength(1);

    const hardCapped = await runDeepResearch(
      {
        topic: 'AI Agent 通信协议：MCP 与 A2A 分工演进',
        depth: 'deep',
        mode: 'offline',
      },
      { maxSubTopics: 99, maxSources: 99 }
    );
    expect(hardCapped.subtopics.length).toBeLessThanOrEqual(DEFAULT_MAX_SUBTOPICS);
    expect(hardCapped.report.sources.length).toBeLessThanOrEqual(DEFAULT_MAX_SOURCES);
    const sourceEvents = hardCapped.events.filter((event) => event.type === 'research_source');
    expect(sourceEvents.length).toBeLessThanOrEqual(DEFAULT_MAX_SOURCES);
  });

  it('超长文档被 truncateToolOutput 截断，极小 tokenBudget 触发 context_trim', async () => {
    const adapterResult = await searchResearchSources('MCP 协议', {
      mode: 'offline',
      limit: 1,
      maxCharsPerDoc: 100,
    });
    expect(adapterResult.provider).toBe('offline-corpus');
    expect(adapterResult.sources).toHaveLength(1);
    expect(adapterResult.sources[0]!.truncated).toBe(true);
    expect(adapterResult.sources[0]!.content.length).toBeLessThanOrEqual(100);

    const result = await runDeepResearch(
      {
        topic: 'Agent 上下文工程与长期记忆',
        depth: 'quick',
        mode: 'offline',
        maxSubTopics: 1,
        maxSources: 2,
      },
      { maxCharsPerDoc: 120, tokenBudget: 80 }
    );
    expect(result.truncatedCount).toBeGreaterThan(0);
    expect(result.trimReport.droppedCount).toBeGreaterThan(0);
    const trimEvents = result.events.filter((event) => event.type === 'context_trim');
    expect(trimEvents.length).toBeGreaterThan(0);
    expect(
      result.events.some(
        (event) => event.type === 'research_note' && event.note.content.length <= 120
      )
    ).toBe(true);
    expect(result.report.markdown).toContain('参考文献');
  });
});

describe('deep-research/verifier Maker-Checker 独立核查', () => {
  const sources: ResearchSource[] = [
    {
      id: 'S1',
      title: 'MCP 协议全景',
      url: 'https://offline.agent-research.example/protocols/mcp-foundation',
      domain: 'offline.agent-research.example',
      snippet: 'MCP 用统一协议连接模型与外部工具、资源与提示模板。',
      credibility: 0.9,
    },
    {
      id: 'S2',
      title: 'MCP 与 A2A 的分工边界',
      url: 'https://offline.agent-research.example/protocols/mcp-a2a-boundary',
      domain: 'offline.agent-research.example',
      snippet: 'MCP 负责工具接入，A2A 负责智能体协作，两者互补而非替代。',
      credibility: 0.95,
    },
  ];
  const notes: ResearchNoteItem[] = [
    {
      id: 'n1',
      sourceId: 'S1',
      subTopicId: 'st-1',
      content: 'MCP 用统一协议连接模型与外部工具和资源。',
      kind: 'fact',
      tags: ['MCP', '工具'],
    },
    {
      id: 'n2',
      sourceId: 'S2',
      subTopicId: 'st-2',
      content: 'MCP 与 A2A 互补而非替代，分别负责工具接入与智能体协作。',
      kind: 'fact',
      tags: ['MCP', 'A2A'],
    },
  ];

  it('有真实引用且证据重叠的断言判 supported，虚构无来源断言判 unverified', () => {
    const report = verifyResearchClaims(
      [
        'MCP 用统一协议连接外部工具与资源 [S1]',
        '火星已经建成永久性殖民城市 [S9]',
        '量子计算将在所有场景取代经典计算机',
      ],
      notes,
      sources
    );
    expect(report.totalClaims).toBe(3);
    expect(report.claims[0]!.status).toBe('supported');
    expect(report.claims[0]!.confidence).toBeGreaterThanOrEqual(0.55);
    expect(report.claims[0]!.supportingSourceIds).toContain('S1');
    expect(report.claims[0]!.evidence?.length).toBeGreaterThan(0);
    expect(report.claims[1]!.status).toBe('unverified');
    expect(report.claims[2]!.status).toBe('unverified');
    expect(report.supportedClaims).toBe(1);
    expect(report.unverifiedClaims).toBe(2);
    expect(report.overallConfidence).toBeGreaterThan(0);
    expect(report.overallConfidence).toBeLessThanOrEqual(1);
  });

  it('明显替代/互补冲突判 contradicted，引用部分失效判 partially_supported', () => {
    const report = verifyResearchClaims(
      ['MCP 将取代 A2A [S2]', 'MCP 用统一协议连接外部工具 [S1][S9]'],
      notes,
      sources
    );
    expect(report.claims[0]!.status).toBe('contradicted');
    expect(report.claims[0]!.contradictingSourceIds).toContain('S2');
    expect(report.claims[1]!.status).toBe('partially_supported');
    expect(report.claims[1]!.supportingSourceIds).toContain('S1');
  });
});

describe('deep-research/search-adapter live Wikipedia 适配与降级', () => {
  it('使用 mock fetchImpl 正常解析 Wikipedia 响应并清洗 HTML', async () => {
    const fetchMock = createWikiFetchMock([
      {
        title: '模型上下文协议',
        snippet: '<span class="searchmatch">MCP</span> 是&nbsp;模型上下文协议，用于连接工具与资源。',
        pageid: 12345,
        timestamp: '2026-01-02T03:04:05Z',
      },
    ]);
    const result = await searchResearchSources('MCP', {
      mode: 'live',
      limit: 2,
      maxCharsPerDoc: 1200,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    expect(result.provider).toBe('wikipedia');
    expect(result.sources).toHaveLength(1);
    expect(result.sources[0]!.id).toBe('wiki-12345');
    expect(result.sources[0]!.title).toBe('模型上下文协议');
    expect(result.sources[0]!.domain).toBe('zh.wikipedia.org');
    expect(result.sources[0]!.url).toContain('zh.wikipedia.org/wiki/');
    expect(result.sources[0]!.content).toContain('MCP');
    expect(result.sources[0]!.content).not.toContain('<span');
    expect(result.sources[0]!.content).toContain('MCP 是 模型上下文协议');
    expect(result.sources[0]!.publishedAt).toBe('2026-01-02T03:04:05Z');
    expect(result.sources[0]!.truncated).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const calledUrl = String(fetchMock.mock.calls[0]?.[0]);
    expect(calledUrl).toContain('zh.wikipedia.org/w/api.php');
    expect(calledUrl).toContain('srsearch=MCP');
    expect(fetchMock.mock.calls[0]?.[1]?.signal).toBeInstanceOf(AbortSignal);
  });

  it('live 长摘要同样经过 truncateToolOutput 截断保护', async () => {
    const fetchMock = createWikiFetchMock([
      {
        title: '长文档',
        snippet: '长'.repeat(500),
        pageid: 7,
      },
    ]);
    const result = await searchResearchSources('长文档', {
      mode: 'live',
      limit: 1,
      maxCharsPerDoc: 80,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    expect(result.provider).toBe('wikipedia');
    expect(result.sources[0]!.truncated).toBe(true);
    expect(result.sources[0]!.content.length).toBeLessThanOrEqual(80);
  });

  it('网络异常、非 200 与零结果均优雅降级为 offline-corpus 并记录原因', async () => {
    const networkErrorFetch = vi.fn(async () => {
      throw new Error('network down');
    });
    const networkResult = await searchResearchSources('MCP 协议', {
      mode: 'live',
      limit: 2,
      fetchImpl: networkErrorFetch as unknown as typeof fetch,
    });
    expect(networkResult.provider).toBe('offline-corpus');
    expect(networkResult.sources.length).toBeGreaterThan(0);
    expect(networkResult.note).toContain('降级');
    expect(networkResult.note).toContain('network down');

    const httpErrorFetch = vi.fn(async () => {
      return { ok: false, status: 500, json: async () => ({}) } as unknown as Response;
    });
    const httpResult = await searchResearchSources('MCP 协议', {
      mode: 'live',
      fetchImpl: httpErrorFetch as unknown as typeof fetch,
    });
    expect(httpResult.provider).toBe('offline-corpus');
    expect(httpResult.sources.length).toBeGreaterThan(0);
    expect(httpResult.note).toContain('HTTP 500');

    const zeroResultFetch = createWikiFetchMock([]);
    const zeroResult = await searchResearchSources('MCP 协议', {
      mode: 'live',
      fetchImpl: zeroResultFetch as unknown as typeof fetch,
    });
    expect(zeroResult.provider).toBe('offline-corpus');
    expect(zeroResult.sources.length).toBeGreaterThan(0);
    expect(zeroResult.note).toContain('零结果');
  });
});
