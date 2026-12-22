/**
 * Deep Research 编排引擎。
 *
 * 核心流水线：
 * decompose（拆解子主题）→ search（Orchestrator 并发派发 Worker）
 * → read（Worker 隔离阅读、提炼笔记）→ extract（Token 预算检查与裁剪）
 * → verify（Maker-Checker 独立核查）→ synthesize（合成结构化报告）
 * → complete（完成并返回完整结果）。
 *
 * 所有扇出与外部返回都受硬上限约束：子主题数、来源总数、单篇字符数与上下文 Token 预算；
 * Worker 只把精炼笔记与来源标识回传主控，原始正文不进入主控上下文。
 */
import { z } from 'zod';
import type { ChatCompletionMessageParam } from 'openai/resources/chat/completions';
import { resolveModel } from '@fundamentals/llm-client.js';
import type { CompleteFn } from '@framework/types.js';
import { createNoteStore } from '@infra/context/note-store.js';
import { createTokenCounter } from '@infra/context/token-counter.js';
import { trimMessagesByBudget } from '@infra/context/budget-trimmer.js';
import type { TrimReport } from '@infra/types.js';
import type {
  AppEvent,
  ResearchNoteItem,
  ResearchReport,
  ResearchReportSection,
  ResearchRequest,
  ResearchSource,
  ResearchSubTopic,
  ResearchVerificationReport,
} from '../types.js';
import {
  searchResearchSources,
  type ResearchSourceWithContent,
} from './search-adapter.js';
import { verifyResearchClaims } from './verifier.js';

export const DEFAULT_MAX_SUBTOPICS = 4;
export const DEFAULT_MAX_SOURCES = 8;
export const DEFAULT_TOKEN_BUDGET = 2400;
export const DEFAULT_MAX_DOC_CHARS = 1200;

export interface DeepResearchOptions {
  mode?: 'offline' | 'live';
  maxSubTopics?: number;
  maxSources?: number;
  tokenBudget?: number;
  /** tokenBudget 的别名，便于上层按预算口径传参 */
  budgetTokens?: number;
  maxCharsPerDoc?: number;
  /** maxCharsPerDoc 的别名 */
  maxDocChars?: number;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  /** live 模式下可注入的模型调用函数，用于生成 JSON 子主题 */
  complete?: CompleteFn;
  model?: string;
  signal?: AbortSignal;
}

export interface DeepResearchResult {
  report: ResearchReport;
  subtopics: ResearchSubTopic[];
  notes: ResearchNoteItem[];
  /** NoteStore 中沉淀的结构化笔记数量 */
  noteStoreCount: number;
  /** noteStoreCount 的别名 */
  noteCount: number;
  /** 被 truncateToolOutput 截断的来源文档数 */
  truncatedCount: number;
  /** extract 阶段上下文预算裁剪报告 */
  trimReport: TrimReport;
  /** trimReport 的别名 */
  budgetTrimReport: TrimReport;
  events: AppEvent[];
}

const DEPTH_SUBTOPIC_COUNT: Record<'quick' | 'standard' | 'deep', number> = {
  quick: 2,
  standard: 3,
  deep: 4,
};

const llmSubtopicItemSchema = z.object({
  title: z.string().trim().min(1),
  question: z.string().trim().min(1),
  keywords: z.array(z.string()).optional().default([]),
});

const llmSubtopicsObjectSchema = z.object({
  subtopics: z.array(llmSubtopicItemSchema).min(1),
});

const llmSubtopicsArraySchema = z.array(llmSubtopicItemSchema).min(1);

interface SubtopicTemplate {
  title: string;
  question: string;
  keywords: string[];
}

type TopicDomain = 'protocol' | 'context' | 'research' | 'generic';

function normalizeText(text: string): string {
  return String(text ?? '').toLowerCase();
}

function detectTopicDomain(topic: string): TopicDomain {
  const normalized = normalizeText(topic);
  const scores: Record<Exclude<TopicDomain, 'generic'>, number> = {
    protocol: 0,
    context: 0,
    research: 0,
  };

  const protocolTerms = ['mcp', 'a2a', '通信协议', 'agent protocol', '模型上下文协议', 'agent2agent', 'json-rpc'];
  const contextTerms = ['上下文工程', 'context engineering', 'gssc', '长期记忆', '记忆', 'token 预算', 'token', '混合检索', 'rag', '截断', '笔记'];
  const researchTerms = ['deep research', 'deep-research', 'orchestrator', 'maker-checker', '多智能体', '编排', '深度研究', '智能体评估', '奖励', '工作流'];

  for (const term of protocolTerms) if (normalized.includes(term)) scores.protocol += 1;
  for (const term of contextTerms) if (normalized.includes(term)) scores.context += 1;
  for (const term of researchTerms) if (normalized.includes(term)) scores.research += 1;

  let best: Exclude<TopicDomain, 'generic'> | null = null;
  let bestScore = 0;
  for (const key of ['protocol', 'context', 'research'] as const) {
    if (scores[key] > bestScore) {
      best = key;
      bestScore = scores[key];
    }
  }
  return bestScore > 0 && best ? best : 'generic';
}

function buildTemplates(domain: TopicDomain, topic: string): SubtopicTemplate[] {
  if (domain === 'protocol') {
    return [
      {
        title: '协议定位与核心职责',
        question: 'MCP 与 A2A 各自解决什么问题，边界在哪里？',
        keywords: ['MCP', 'A2A', '协议', '分工', '工具', '协作'],
      },
      {
        title: 'MCP 工具与上下文接入',
        question: 'MCP 如何通过工具、资源与提示原语接入外部能力？',
        keywords: ['MCP', '工具', '资源', '提示', '上下文', 'JSON-RPC'],
      },
      {
        title: 'A2A 发现与任务委托',
        question: 'A2A 如何通过 Agent Card 发现协作方并完成任务委托？',
        keywords: ['A2A', 'Agent Card', '任务', '委托', '互操作', '状态机'],
      },
      {
        title: '分工边界与演进',
        question: 'MCP 与 A2A 的分工边界为何是互补而非替代？',
        keywords: ['MCP', 'A2A', '边界', '互补', '演进', '协议栈'],
      },
    ];
  }
  if (domain === 'context') {
    return [
      {
        title: 'GSSC 上下文流水线',
        question: 'GSSC 的 Gather、Select、Structure、Compress 四阶段如何协同？',
        keywords: ['GSSC', 'Gather', 'Select', 'Structure', 'Compress', '上下文工程'],
      },
      {
        title: 'Token 预算与预算裁剪',
        question: '如何用 Token 计数与预算裁剪控制上下文水位？',
        keywords: ['Token', '预算', '裁剪', 'trimMessagesByBudget', 'cl100k_base', 'reserveForOutput'],
      },
      {
        title: '截断保护与结构化笔记',
        question: '超长工具输出如何截断并沉淀为带 sourceId 的结构化笔记？',
        keywords: ['截断', 'truncateToolOutput', '笔记', 'note-store', 'sourceId', '上下文'],
      },
      {
        title: '长期记忆与混合检索',
        question: '长期记忆分层与混合检索如何提升召回质量？',
        keywords: ['长期记忆', '混合检索', '向量', '关键词', '召回', '遗忘'],
      },
    ];
  }
  if (domain === 'research') {
    return [
      {
        title: 'Orchestrator-Worker 架构',
        question: 'Orchestrator-Worker 如何扇出与扇入深度研究任务？',
        keywords: ['Orchestrator', 'Worker', 'Deep Research', '扇出', '扇入', '上下文隔离'],
      },
      {
        title: 'Maker-Checker 独立核查',
        question: 'Maker-Checker 如何独立验证断言、引用与证据？',
        keywords: ['Maker-Checker', '核查', '断言', '引用', '可信度', '证据'],
      },
      {
        title: '引用追踪与报告合成',
        question: '如何把结构化笔记合成为带编号引用的研究报告？',
        keywords: ['引用', '参考文献', '报告', 'Markdown', '合成', '来源'],
      },
      {
        title: '评估奖励与硬上限',
        question: '如何评估研究质量并用硬上限与降级策略防止失控？',
        keywords: ['评估', '奖励', '硬上限', '熔断', '降级', '失败兜底'],
      },
    ];
  }
  return [
    {
      title: '核心概念与背景',
      question: `「${topic}」的核心概念、背景与问题边界是什么？`,
      keywords: ['核心概念', '背景', '定义', '问题'],
    },
    {
      title: '关键技术机制',
      question: `围绕「${topic}」有哪些关键技术机制与实现路径？`,
      keywords: ['机制', '架构', '实现', '流程'],
    },
    {
      title: '实践案例与挑战',
      question: `「${topic}」在落地时有哪些案例、风险与约束？`,
      keywords: ['实践', '案例', '挑战', '风险', '约束'],
    },
    {
      title: '趋势与结论',
      question: `「${topic}」的演进趋势与结论是什么？`,
      keywords: ['趋势', '结论', '演进', '评估'],
    },
  ];
}

function deterministicSubtopicItems(
  request: ResearchRequest,
  count: number
): Array<{ title: string; question: string; keywords: string[] }> {
  const topic = request.topic.trim() || '未命名主题';
  const domain = detectTopicDomain(topic);
  const templates = buildTemplates(domain, topic);
  const overrideQuestions = (request.questions ?? [])
    .map((question) => question.trim())
    .filter(Boolean);

  const items: Array<{ title: string; question: string; keywords: string[] }> = [];
  for (let index = 0; index < count; index += 1) {
    const template = templates[index % templates.length]!;
    const override = overrideQuestions[index];
    items.push({
      title: template.title,
      question: override ?? template.question,
      keywords: [...template.keywords],
    });
  }
  return items;
}

function extractJsonText(text: string): string {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = (fenced?.[1] ?? text).trim();
  const objectStart = candidate.indexOf('{');
  const arrayStart = candidate.indexOf('[');
  if (objectStart >= 0 && (arrayStart < 0 || objectStart < arrayStart)) {
    const end = candidate.lastIndexOf('}');
    if (end > objectStart) return candidate.slice(objectStart, end + 1);
  } else if (arrayStart >= 0) {
    const end = candidate.lastIndexOf(']');
    if (end > arrayStart) return candidate.slice(arrayStart, end + 1);
  }
  return candidate;
}

async function generateSubtopics(
  request: ResearchRequest,
  options: DeepResearchOptions,
  mode: 'offline' | 'live',
  depth: 'quick' | 'standard' | 'deep',
  count: number
): Promise<Array<{ title: string; question: string; keywords: string[] }>> {
  const fallback = deterministicSubtopicItems(request, count);
  if (mode !== 'live' || !options.complete) return fallback;

  try {
    const topic = request.topic.trim() || '未命名主题';
    const completion = await options.complete({
      model: options.model ?? resolveModel('fast'),
      messages: [
        {
          role: 'system',
          content:
            '你是深度研究规划助手。请把研究主题拆解为互不重叠的子主题，输出严格 JSON 对象：' +
            '{"subtopics":[{"title":"子主题标题","question":"待回答的研究问题","keywords":["关键词"]}]}。' +
            `子主题数量不超过 ${count} 个；不要输出 JSON 以外的解释。`,
        },
        {
          role: 'user',
          content: JSON.stringify({
            topic,
            depth,
            maxSubTopics: count,
            questions: request.questions ?? [],
            notes: request.notes ?? '',
          }),
        },
      ],
      jsonMode: true,
      signal: options.signal,
    });
    const content = completion.choices[0]?.message?.content;
    if (typeof content !== 'string' || content.trim().length === 0) {
      throw new Error('模型未返回子主题 JSON');
    }
    const rawJson = JSON.parse(extractJsonText(content)) as unknown;
    const items = Array.isArray(rawJson)
      ? llmSubtopicsArraySchema.parse(rawJson)
      : llmSubtopicsObjectSchema.parse(rawJson).subtopics;
    const normalized = items
      .slice(0, count)
      .map((item) => ({
        title: item.title.trim(),
        question: item.question.trim(),
        keywords: item.keywords.map((keyword) => keyword.trim()).filter(Boolean),
      }))
      .filter((item) => item.title.length > 0 && item.question.length > 0);
    if (normalized.length === 0) throw new Error('模型返回的子主题为空');
    return normalized;
  } catch {
    return fallback;
  }
}

function buildSubtopics(
  items: Array<{ title: string; question: string; keywords: string[] }>
): ResearchSubTopic[] {
  return items.map((item, index) => ({
    id: `st-${index + 1}`,
    title: item.title,
    question: item.question,
    keywords: [...item.keywords],
    status: 'pending' as const,
  }));
}

function normalizeCap(
  value: number | undefined,
  fallback: number,
  hardMax: number
): number {
  if (value === undefined || !Number.isFinite(value)) {
    return Math.max(1, Math.min(hardMax, Math.floor(fallback)));
  }
  return Math.max(1, Math.min(hardMax, Math.floor(value)));
}

function normalizeTokenBudget(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) return DEFAULT_TOKEN_BUDGET;
  return Math.max(1, Math.floor(value));
}

function normalizeMaxChars(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) return DEFAULT_MAX_DOC_CHARS;
  return Math.max(0, Math.floor(value));
}

function summarizeResearchContent(text: string, maxChars = 180): string {
  const cleaned = text.replace(/\s+/g, ' ').trim();
  if (!cleaned) return '';
  if (cleaned.length <= maxChars) return cleaned;

  let summary = '';
  const sentences = cleaned.split(/(?<=[。！？!?])/);
  for (const sentence of sentences) {
    const piece = sentence.trim();
    if (!piece) continue;
    if (summary && summary.length + piece.length > maxChars) break;
    summary += piece;
    if (summary.length >= maxChars) break;
  }
  if (!summary) summary = cleaned;
  if (summary.length > maxChars) {
    summary = `${summary.slice(0, maxChars - 1).trimEnd()}…`;
  }
  return summary;
}

function clipText(text: string, maxChars: number): string {
  const cleaned = text.replace(/\s+/g, ' ').trim();
  if (cleaned.length <= maxChars) return cleaned;
  return `${cleaned.slice(0, maxChars - 1).trimEnd()}…`;
}

interface WorkerSourceMeta extends ResearchSource {
  truncated: boolean;
}

interface PendingNote {
  subTopicId: string;
  rawSourceId: string;
  content: string;
  quote?: string;
  tags: string[];
}

interface WorkerResult {
  subtopic: ResearchSubTopic;
  provider: 'wikipedia' | 'offline-corpus';
  note?: string;
  sources: WorkerSourceMeta[];
  pendingNotes: PendingNote[];
  error?: string;
}

async function runWorker(
  subtopic: ResearchSubTopic,
  request: ResearchRequest,
  options: {
    mode: 'offline' | 'live';
    limit: number;
    maxCharsPerDoc: number;
    timeoutMs?: number;
    fetchImpl?: typeof fetch;
  }
): Promise<WorkerResult> {
  const query = [
    subtopic.question,
    ...(subtopic.keywords ?? []),
    request.topic,
  ]
    .filter(Boolean)
    .join(' ');

  try {
    const result = await searchResearchSources(query, {
      mode: options.mode,
      limit: options.limit,
      maxCharsPerDoc: options.maxCharsPerDoc,
      timeoutMs: options.timeoutMs,
      fetchImpl: options.fetchImpl,
    });

    const sources: WorkerSourceMeta[] = [];
    const pendingNotes: PendingNote[] = [];
    for (const source of result.sources as ResearchSourceWithContent[]) {
      const { content, truncated, ...meta } = source;
      sources.push({ ...meta, truncated });
      const summary = summarizeResearchContent(content || source.snippet || source.title);
      if (!summary) continue;
      pendingNotes.push({
        subTopicId: subtopic.id,
        rawSourceId: source.id,
        content: summary,
        ...(source.snippet ? { quote: clipText(source.snippet, 120) } : {}),
        tags: [
          subtopic.id,
          ...(subtopic.keywords ?? []).slice(0, 2),
        ],
      });
    }

    return {
      subtopic,
      provider: result.provider,
      ...(result.note ? { note: result.note } : {}),
      sources,
      pendingNotes,
    };
  } catch (err: unknown) {
    return {
      subtopic,
      provider: 'offline-corpus',
      sources: [],
      pendingNotes: [],
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

function stripTrailingPunctuation(text: string): string {
  return text.replace(/[。；;，,.\s]+$/g, '');
}

function countWords(markdown: string): number {
  const chineseCharacters = (markdown.match(/[\u4e00-\u9fff]/g) ?? []).length;
  const asciiWords = (markdown.match(/[A-Za-z0-9]+/g) ?? []).length;
  return chineseCharacters + asciiWords;
}

function cloneSubtopic(subtopic: ResearchSubTopic): ResearchSubTopic {
  return {
    ...subtopic,
    ...(subtopic.keywords ? { keywords: [...subtopic.keywords] } : {}),
    ...(subtopic.sourceIds ? { sourceIds: [...subtopic.sourceIds] } : {}),
  };
}

function cloneSource(source: ResearchSource): ResearchSource {
  return {
    ...source,
    ...(source.usedInSubTopics
      ? { usedInSubTopics: [...source.usedInSubTopics] }
      : {}),
  };
}

/**
 * 流式执行深度研究：逐个产出阶段事件与细粒度事件，最终返回完整结果。
 */
export async function* streamDeepResearch(
  request: ResearchRequest,
  options: DeepResearchOptions = {}
): AsyncGenerator<AppEvent, DeepResearchResult> {
  const collectedEvents: AppEvent[] = [];
  const emit = async function* (event: AppEvent): AsyncGenerator<AppEvent> {
    collectedEvents.push(event);
    yield event;
  };

  const topic = request.topic.trim() || '未命名主题';
  const mode = options.mode ?? request.mode ?? 'offline';
  const depth = request.depth ?? 'standard';
  const maxSubTopics = normalizeCap(
    options.maxSubTopics ?? request.maxSubTopics,
    DEFAULT_MAX_SUBTOPICS,
    DEFAULT_MAX_SUBTOPICS
  );
  const maxSources = normalizeCap(
    options.maxSources ?? request.maxSources,
    DEFAULT_MAX_SOURCES,
    DEFAULT_MAX_SOURCES
  );
  const tokenBudget = normalizeTokenBudget(options.tokenBudget ?? options.budgetTokens);
  const maxCharsPerDoc = normalizeMaxChars(
    options.maxCharsPerDoc ?? options.maxDocChars
  );

  // ---------------------------------------------------------------------------
  // 1. decompose：确定性模板或 live LLM JSON 拆解，严格受 maxSubTopics 熔断
  // ---------------------------------------------------------------------------
  yield* emit({
    type: 'research_stage',
    stage: 'decompose',
    detail: `拆解研究主题「${topic}」`,
    progress: 10,
  });

  const requestedCount = DEPTH_SUBTOPIC_COUNT[depth] ?? DEPTH_SUBTOPIC_COUNT.standard;
  const subtopicCount = Math.max(1, Math.min(requestedCount, maxSubTopics));
  const subtopicItems = await generateSubtopics(request, options, mode, depth, subtopicCount);
  const subtopics = buildSubtopics(
    subtopicItems.slice(0, subtopicCount)
  );

  yield* emit({
    type: 'research_subtopics',
    subtopics: subtopics.map(cloneSubtopic),
  });

  // ---------------------------------------------------------------------------
  // 2. search & read：Orchestrator-Worker 扇出/扇入，严格受 maxSources 熔断
  // ---------------------------------------------------------------------------
  yield* emit({
    type: 'research_stage',
    stage: 'search',
    detail: `Orchestrator 并发派发 ${subtopics.length} 个 Worker，来源总上限 ${maxSources}`,
    progress: 25,
  });

  const perWorkerLimit = Math.max(
    1,
    Math.min(maxSources, Math.ceil(maxSources / Math.max(1, subtopics.length)) + 1)
  );
  const workerResults = await Promise.all(
    subtopics.map((subtopic) =>
      runWorker(subtopic, request, {
        mode,
        limit: perWorkerLimit,
        maxCharsPerDoc,
        timeoutMs: options.timeoutMs,
        fetchImpl: options.fetchImpl,
      })
    )
  );

  const globalSources: ResearchSource[] = [];
  const rawToGlobal = new Map<string, string>();
  const urlToGlobal = new Map<string, string>();
  let truncatedCount = 0;

  for (const workerResult of workerResults) {
    for (const rawSource of workerResult.sources) {
      const existingId =
        rawToGlobal.get(rawSource.id) ?? urlToGlobal.get(rawSource.url);
      if (existingId) {
        rawToGlobal.set(rawSource.id, existingId);
        const existing = globalSources.find((source) => source.id === existingId);
        if (existing) {
          const used = existing.usedInSubTopics ?? [];
          if (!used.includes(workerResult.subtopic.id)) {
            used.push(workerResult.subtopic.id);
          }
          existing.usedInSubTopics = used;
        }
        continue;
      }
      if (globalSources.length >= maxSources) continue;

      const globalId = `S${globalSources.length + 1}`;
      rawToGlobal.set(rawSource.id, globalId);
      urlToGlobal.set(rawSource.url, globalId);
      const cleanSource: ResearchSource = {
        id: globalId,
        title: rawSource.title,
        url: rawSource.url,
        ...(rawSource.domain ? { domain: rawSource.domain } : {}),
        ...(rawSource.snippet ? { snippet: rawSource.snippet } : {}),
        ...(rawSource.publishedAt ? { publishedAt: rawSource.publishedAt } : {}),
        ...(rawSource.fetchedAt ? { fetchedAt: rawSource.fetchedAt } : {}),
        ...(rawSource.credibility !== undefined
          ? { credibility: rawSource.credibility }
          : {}),
        usedInSubTopics: [workerResult.subtopic.id],
      };
      globalSources.push(cleanSource);
      if (rawSource.truncated) truncatedCount += 1;
    }
  }

  for (const source of globalSources) {
    yield* emit({ type: 'research_source', source: cloneSource(source) });
  }
  for (const workerResult of workerResults) {
    if (workerResult.error) {
      yield* emit({
        type: 'error',
        message: `子主题「${workerResult.subtopic.title}」检索失败：${workerResult.error}`,
      });
    }
  }

  yield* emit({
    type: 'research_stage',
    stage: 'read',
    detail: 'Worker 在隔离上下文阅读来源并提炼结构化笔记',
    progress: 40,
  });

  const noteStore = createNoteStore();
  const notes: ResearchNoteItem[] = [];
  for (const workerResult of workerResults) {
    for (const pendingNote of workerResult.pendingNotes) {
      const globalSourceId = rawToGlobal.get(pendingNote.rawSourceId);
      if (!globalSourceId) continue;
      const entry = noteStore.create({
        title: `${workerResult.subtopic.title}｜${pendingNote.rawSourceId}`,
        category: 'fact',
        content: pendingNote.content,
        tags: [...pendingNote.tags],
      });
      const note: ResearchNoteItem = {
        id: entry.id,
        subTopicId: pendingNote.subTopicId,
        sourceId: globalSourceId,
        content: entry.content,
        ...(pendingNote.quote ? { quote: pendingNote.quote } : {}),
        kind: 'fact',
        tags: [...entry.tags],
        createdAt: entry.createdAt,
      };
      notes.push(note);
      yield* emit({
        type: 'research_note',
        note: { ...note, tags: [...(note.tags ?? [])] },
      });
    }
  }

  for (const subtopic of subtopics) {
    const subtopicNotes = notes.filter((note) => note.subTopicId === subtopic.id);
    const subtopicSourceIds = Array.from(
      new Set(
        subtopicNotes
          .map((note) => note.sourceId)
          .filter((id): id is string => Boolean(id))
      )
    );
    const workerResult = workerResults.find((item) => item.subtopic.id === subtopic.id);
    subtopic.sourceIds = subtopicSourceIds;
    subtopic.summary =
      summarizeResearchContent(
        subtopicNotes
          .slice(0, 2)
          .map((note) => note.content)
          .join('；'),
        200
      ) || '未检索到可用来源';
    subtopic.status = workerResult?.error
      ? 'failed'
      : subtopicNotes.length > 0
        ? 'done'
        : 'failed';
  }

  // ---------------------------------------------------------------------------
  // 3. extract：汇总前做 Token 预算检查与裁剪
  // ---------------------------------------------------------------------------
  yield* emit({
    type: 'research_stage',
    stage: 'extract',
    detail: '检查汇总前上下文 Token 水位并执行预算裁剪',
    progress: 55,
  });

  const counter = createTokenCounter('cl100k_base');
  const contextMessages: ChatCompletionMessageParam[] = [
    {
      role: 'system',
      content:
        '你是深度研究报告合成器。请仅依据给定的结构化笔记与来源证据写作，' +
        '不要编造未出现的来源；每个关键结论保留引用编号。',
    },
    ...subtopics.map((subtopic) => ({
      role: 'user' as const,
      content: [
        `子主题：${subtopic.title}`,
        `问题：${subtopic.question}`,
        ...notes
          .filter((note) => note.subTopicId === subtopic.id)
          .map((note) => `- ${note.content}（来源 ${note.sourceId ?? '未知'}）`),
      ].join('\n'),
    })),
    {
      role: 'user',
      content:
        `研究主题：${topic}\n共 ${subtopics.length} 个子主题、${notes.length} 条笔记、` +
        `${globalSources.length} 个来源。请生成执行摘要、分节正文与参考文献列表。`,
    },
  ];

  const { report: trimReport } = trimMessagesByBudget(
    contextMessages,
    {
      maxTokens: tokenBudget,
      reserveForOutput: 0,
      keepRecentTurns: 0,
    },
    counter
  );

  if (
    trimReport.droppedCount > 0 ||
    trimReport.beforeTokens > trimReport.budgetTokens
  ) {
    yield* emit({
      type: 'context_trim',
      beforeTokens: trimReport.beforeTokens,
      afterTokens: trimReport.afterTokens,
      droppedCount: trimReport.droppedCount,
      summarizedCount: trimReport.summarizedCount,
      truncatedOutputs: truncatedCount,
    });
  }

  // ---------------------------------------------------------------------------
  // 4. verify：Maker-Checker 独立核查
  // ---------------------------------------------------------------------------
  yield* emit({
    type: 'research_stage',
    stage: 'verify',
    detail: 'Maker-Checker 独立核查关键断言与引用来源',
    progress: 75,
  });

  const claimSpecs: Array<{ id: string; subtopicId: string; text: string }> = [];
  for (const subtopic of subtopics) {
    const subtopicNotes = notes.filter(
      (note) => note.subTopicId === subtopic.id && Boolean(note.sourceId)
    );
    const chosenNote = subtopicNotes[0];
    if (chosenNote && chosenNote.sourceId) {
      claimSpecs.push({
        id: `claim-${subtopic.id}`,
        subtopicId: subtopic.id,
        text: `${stripTrailingPunctuation(chosenNote.content)} [${chosenNote.sourceId}]`,
      });
    } else {
      claimSpecs.push({
        id: `claim-${subtopic.id}`,
        subtopicId: subtopic.id,
        text: `子主题「${subtopic.title}」尚未检索到可用来源`,
      });
    }
  }

  const rawVerification = verifyResearchClaims(
    claimSpecs.map((claim) => claim.text),
    notes,
    globalSources
  );
  const verification: ResearchVerificationReport = {
    ...rawVerification,
    claims: rawVerification.claims.map((claimVerification, index) => ({
      ...claimVerification,
      id: claimSpecs[index]?.id ?? claimVerification.id,
    })),
  };

  for (const claimVerification of verification.claims) {
    yield* emit({
      type: 'research_claim_verification',
      verification: claimVerification,
    });
  }
  yield* emit({
    type: 'research_verification_report',
    report: verification,
  });

  // ---------------------------------------------------------------------------
  // 5. synthesize & complete：生成结构化报告与 Markdown
  // ---------------------------------------------------------------------------
  yield* emit({
    type: 'research_stage',
    stage: 'synthesize',
    detail: '整合笔记、引用编号与核查结果生成研究报告',
    progress: 90,
  });

  const generatedAt = new Date().toISOString();
  const citationIndex = new Map(globalSources.map((source, index) => [source.id, index + 1]));
  const sections: ResearchReportSection[] = subtopics.map((subtopic, index) => {
    const subtopicNotes = notes.filter((note) => note.subTopicId === subtopic.id);
    const seen = new Set<string>();
    const lines: string[] = [];
    const sourceIds = new Set<string>();
    for (const note of subtopicNotes) {
      if (!note.sourceId) continue;
      const citation = citationIndex.get(note.sourceId);
      if (!citation) continue;
      const key = `${note.sourceId}::${note.content}`;
      if (seen.has(key)) continue;
      seen.add(key);
      sourceIds.add(note.sourceId);
      lines.push(`- ${note.content} [${citation}]`);
    }
    if (lines.length === 0) {
      lines.push('- 本子主题暂未检索到可引用来源，相关结论仍需进一步核实。');
    }
    return {
      id: `section-${index + 1}`,
      title: subtopic.title,
      content: lines.join('\n'),
      subTopicId: subtopic.id,
      sourceIds: [...sourceIds],
    };
  });

  const verificationPercent = Math.round(verification.overallConfidence * 100);
  const title = `深度研究报告：${topic}`;
  const focusTitles = subtopics
    .slice(0, 3)
    .map((subtopic) => subtopic.title)
    .join('、');
  const verifiedSentence =
    verification.contradictedClaims > 0
      ? `其中 ${verification.contradictedClaims} 条存在证据冲突，需谨慎对待。`
      : '所有可核查断言均未发现明显反驳证据。';
  const executiveSummary =
    `本报告围绕「${topic}」展开，拆解为 ${subtopics.length} 个子主题` +
    `${focusTitles ? `（${focusTitles}）` : ''}，综合 ${globalSources.length} 个来源完成证据整理。` +
    `Maker-Checker 共核查 ${verification.totalClaims} 条核心断言：支持 ${verification.supportedClaims} 条、` +
    `未验证 ${verification.unverifiedClaims} 条，综合置信度 ${verificationPercent}%。${verifiedSentence}`;

  const markdownParts: string[] = [
    `# ${title}`,
    `> 生成时间：${generatedAt} ｜ 研究深度：${depth} ｜ 来源数：${globalSources.length} ｜ 核查置信度：${verificationPercent}%`,
    '## 执行摘要',
    executiveSummary,
  ];
  sections.forEach((section, index) => {
    markdownParts.push(`## ${index + 1}. ${section.title}`);
    markdownParts.push(section.content);
  });
  markdownParts.push('## 参考文献');
  if (globalSources.length === 0) {
    markdownParts.push('（本次研究未检索到可用来源）');
  } else {
    globalSources.forEach((source, index) => {
      const domainLabel = source.domain ? `（${source.domain}）` : '';
      markdownParts.push(`[${index + 1}] ${source.title}. ${source.url}${domainLabel}`);
    });
  }
  const markdown = markdownParts.join('\n\n');
  const wordCount = countWords(markdown);

  const report: ResearchReport = {
    topic,
    title,
    executiveSummary,
    sections,
    markdown,
    sources: globalSources.map(cloneSource),
    verification,
    generatedAt,
    wordCount,
  };

  yield* emit({ type: 'research_report', report });
  yield* emit({
    type: 'research_stage',
    stage: 'complete',
    detail: `研究完成：${subtopics.length} 个子主题、${globalSources.length} 个来源、${notes.length} 条笔记`,
    progress: 100,
  });

  const noteStoreCount = noteStore.list().length;
  return {
    report,
    subtopics: subtopics.map(cloneSubtopic),
    notes: notes.map((note) => ({ ...note, ...(note.tags ? { tags: [...note.tags] } : {}) })),
    noteStoreCount,
    noteCount: noteStoreCount,
    truncatedCount,
    trimReport,
    budgetTrimReport: trimReport,
    events: [...collectedEvents],
  };
}

/** 便捷收集函数：消费完整事件流并返回报告、笔记数、截断次数与预算裁剪报告 */
export async function runDeepResearch(
  request: ResearchRequest,
  options: DeepResearchOptions = {}
): Promise<DeepResearchResult> {
  const generator = streamDeepResearch(request, options);
  while (true) {
    const next = await generator.next();
    if (next.done) {
      return next.value;
    }
  }
}
