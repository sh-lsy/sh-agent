/**
 * 第四部分：高级知识扩展与基础设施 —— 核心类型契约（纯类型模块）。
 *
 * 设计纪律（与 01/02/03 保持一致）：
 * 1. 本文件零运行时依赖：所有 import 均为 type-only，
 *    前端 Vue 组件（如 InfraLab 与各交互图解）引用本文件不会把 openai / zod / MCP SDK / js-tiktoken 带进浏览器 bundle；
 * 2. 事件契约以超集 InfraEvent 向上兼容 FrameworkEvent / ParadigmEvent / AgentEvent；
 * 3. 与第三章微内核无缝衔接：记忆检索、上下文裁剪、MCP 工具接入与轨迹采集均可通过
 *    MemoryStore / ExecutableTool / AgentPlugin 标准插槽接入 createAgent。
 */
import type { ChatCompletionMessageParam } from 'openai/resources/chat/completions';
import type {
  AgentEvent,
  AgentEventBase,
  AgentPlugin,
  CompleteFn,
  ExecutableTool,
  FrameworkEvent,
  MemoryStore,
  ModelRole,
  ParadigmEvent,
  TokenUsageSummary,
  ToolRunResult,
} from '@framework/types.js';

export type {
  AgentEvent,
  AgentEventBase,
  AgentPlugin,
  CompleteFn,
  ExecutableTool,
  FrameworkEvent,
  MemoryStore,
  ModelRole,
  ParadigmEvent,
  TokenUsageSummary,
  ToolRunResult,
};

// ==============================================================================
// 1. 基础设施事件契约（在 FrameworkEvent 基础上增量扩展）
// ==============================================================================

export type McpTransportKind = 'in-memory' | 'stdio' | 'streamable-http';

export type A2ATaskState =
  | 'submitted'
  | 'working'
  | 'input-required'
  | 'completed'
  | 'failed'
  | 'canceled';

/** 第四章事件超集：涵盖基础、范式、框架事件及记忆/上下文/MCP/A2A/评估追踪事件 */
export type InfraEvent =
  | FrameworkEvent
  | (AgentEventBase &
      (
        | {
            type: 'memory_recall';
            query: string;
            hits: number;
            topScore: number;
            summary: string;
          }
        | {
            type: 'memory_save';
            recordId: string;
            kind: MemoryKind;
            contentPreview: string;
          }
        | {
            type: 'context_trim';
            beforeTokens: number;
            afterTokens: number;
            droppedCount: number;
            summarizedCount: number;
            truncatedOutputs?: number;
          }
        | {
            type: 'mcp_call';
            server: string;
            tool: string;
            transport: McpTransportKind;
            ok: boolean;
            durationMs: number;
            detail?: string;
          }
        | {
            type: 'a2a_task';
            taskId: string;
            targetAgent: string;
            state: A2ATaskState;
            summary: string;
          }
        | {
            type: 'eval_score';
            caseId: string;
            totalScore: number;
            passed: boolean;
            summary: string;
          }
      ));

// ==============================================================================
// 2. 记忆与检索（Memory & Agentic RAG）
// ==============================================================================

/** 对应认知科学记忆分类：情景记忆 / 语义记忆 / 程序记忆 / 工作记忆 */
export type MemoryKind = 'episodic' | 'semantic' | 'procedural' | 'working';

export type EmbeddingVector = number[];

export interface Embedder {
  readonly name: string;
  readonly dimensions: number;
  embed(text: string): Promise<EmbeddingVector>;
  embedBatch(texts: string[]): Promise<EmbeddingVector[]>;
}

export interface MemoryRecord {
  readonly id: string;
  readonly content: string;
  readonly kind: MemoryKind;
  readonly tags: string[];
  /** 重要度评分（0 ~ 1），影响召回排序与遗忘策略 */
  readonly importance: number;
  readonly createdAt: number;
  lastAccessedAt: number;
  accessCount: number;
  readonly metadata?: Record<string, unknown>;
}

export interface AddMemoryInput {
  id?: string;
  content: string;
  kind?: MemoryKind;
  tags?: string[];
  importance?: number;
  createdAt?: number;
  metadata?: Record<string, unknown>;
}

export interface MemorySearchOptions {
  /** 返回最多条数，默认 5 */
  topK?: number;
  /** 最低综合得分阈值（0 ~ 1），默认 0.05 */
  minScore?: number;
  /** 按记忆类型过滤 */
  kinds?: MemoryKind[];
  /** 按标签过滤（命中任意标签即通过） */
  tags?: string[];
  /** 混合检索中语义向量得分权重（0 ~ 1），默认 0.65；关键词得分权重为 1 - alpha */
  alpha?: number;
  /** 当前时间戳（毫秒），用于可复现的时间衰减计算 */
  now?: number;
}

export interface ScoredMemory {
  record: MemoryRecord;
  /** 综合得分（语义 + 关键词 + 时间衰减/重要度） */
  score: number;
  vectorScore: number;
  keywordScore: number;
  recencyScore: number;
}

export interface VectorMemoryStore {
  add(input: AddMemoryInput): Promise<MemoryRecord>;
  search(query: string, options?: MemorySearchOptions): Promise<ScoredMemory[]>;
  get(id: string): MemoryRecord | undefined;
  remove(id: string): boolean;
  list(kind?: MemoryKind): MemoryRecord[];
  clear(): void;
  size(): number;
}

export interface ChunkOptions {
  /** 每块目标最大字符数，默认 320 */
  maxChars?: number;
  /** 相邻切片重叠字符数，默认 48 */
  overlapChars?: number;
}

export interface DocumentChunk {
  readonly id: string;
  readonly docId: string;
  readonly index: number;
  readonly content: string;
  readonly metadata?: Record<string, unknown>;
}

export interface RagSearchResult {
  chunk: DocumentChunk;
  score: number;
  vectorScore: number;
  keywordScore: number;
}

// ==============================================================================
// 3. 上下文工程（Context Engineering: GSSC / Token 预算 / 截断 / 笔记）
// ==============================================================================

export interface TokenCounter {
  readonly encoding: string;
  countText(text: string): number;
  countMessage(message: ChatCompletionMessageParam): number;
  countMessages(messages: ChatCompletionMessageParam[]): number;
}

export interface ContextBudgetConfig {
  /** 本次请求允许送入模型的最大上下文 Token 数 */
  maxTokens: number;
  /** 为模型输出预留的 Token 空间，默认 512 */
  reserveForOutput?: number;
  /** 裁剪后至少保留的最近对话轮数（按 user 消息起算），默认 1 */
  keepRecentTurns?: number;
}

export interface TrimReport {
  beforeTokens: number;
  afterTokens: number;
  budgetTokens: number;
  droppedCount: number;
  summarizedCount: number;
  /** 严格成对保留的 assistant(tool_calls) + tool 消息组数 */
  preservedToolPairs: number;
  summaryText?: string;
}

export interface TrimMessagesResult {
  messages: ChatCompletionMessageParam[];
  report: TrimReport;
}

export interface ToolTruncationOptions {
  /** 允许保留的最大字符数，默认 2000 */
  maxChars?: number;
  /** 保留头部比例（0 ~ 1），剩余给尾部，默认 0.65 */
  headRatio?: number;
}

export interface ToolTruncationResult {
  output: string;
  truncated: boolean;
  originalChars: number;
  keptChars: number;
}

export type ContextSourceKind = 'system' | 'memory' | 'rag' | 'note' | 'history';

export interface ContextCandidate {
  id: string;
  source: ContextSourceKind;
  title?: string;
  content: string;
  /** 优先级（0 ~ 100），越高越先入选上下文 */
  priority: number;
  tokens?: number;
}

export interface ContextBuildResult {
  messages: ChatCompletionMessageParam[];
  totalTokens: number;
  budgetTokens: number;
  selected: ContextCandidate[];
  dropped: ContextCandidate[];
}

export interface NoteEntry {
  readonly id: string;
  title: string;
  category: 'task_state' | 'decision' | 'blocker' | 'fact';
  content: string;
  tags: string[];
  readonly createdAt: number;
  updatedAt: number;
}

export interface NoteStore {
  create(input: Omit<NoteEntry, 'id' | 'createdAt' | 'updatedAt'> & { id?: string }): NoteEntry;
  update(
    id: string,
    patch: Partial<Pick<NoteEntry, 'title' | 'category' | 'content' | 'tags'>>
  ): NoteEntry | undefined;
  get(id: string): NoteEntry | undefined;
  list(category?: NoteEntry['category']): NoteEntry[];
  remove(id: string): boolean;
  clear(): void;
}

// ==============================================================================
// 4. MCP 协议（Model Context Protocol）
// ==============================================================================

export interface McpToolInfo {
  name: string;
  description?: string;
  inputSchema: Record<string, unknown>;
}

export interface McpResourceInfo {
  uri: string;
  name: string;
  description?: string;
  mimeType?: string;
}

export interface McpPromptInfo {
  name: string;
  description?: string;
  arguments?: Array<{
    name: string;
    description?: string;
    required?: boolean;
  }>;
}

export interface McpCallResult {
  ok: boolean;
  text: string;
  isError: boolean;
  durationMs: number;
}

export interface McpClientAdapter {
  readonly serverName: string;
  readonly transport: McpTransportKind;
  listTools(): Promise<McpToolInfo[]>;
  callTool(name: string, args?: Record<string, unknown>): Promise<McpCallResult>;
  listResources(): Promise<McpResourceInfo[]>;
  readResource(uri: string): Promise<string>;
  close(): Promise<void>;
}

// ==============================================================================
// 5. A2A 协议（Agent2Agent v1.0 轻量契约）
// ==============================================================================

export interface A2AAgentSkill {
  id: string;
  name: string;
  description: string;
  tags?: string[];
  examples?: string[];
}

export interface A2AAgentCard {
  readonly protocolVersion: '1.0';
  readonly name: string;
  readonly description: string;
  readonly url: string;
  readonly capabilities: {
    streaming: boolean;
    pushNotifications: boolean;
  };
  readonly skills: A2AAgentSkill[];
}

export interface A2ATaskArtifact {
  name: string;
  mimeType: string;
  content: string;
}

export interface A2ATaskRecord {
  readonly id: string;
  readonly targetAgent: string;
  readonly skillId?: string;
  readonly input: string;
  state: A2ATaskState;
  readonly createdAt: number;
  updatedAt: number;
  artifacts: A2ATaskArtifact[];
  error?: string;
}

export interface A2AHandlerResult {
  output: string;
  artifacts?: A2ATaskArtifact[];
}

export type A2AAgentHandler = (
  input: string,
  task: Readonly<A2ATaskRecord>
) => Promise<A2AHandlerResult> | A2AHandlerResult;

export interface A2ARouter {
  registerAgent(card: A2AAgentCard, handler: A2AAgentHandler): void;
  discover(): A2AAgentCard[];
  findBySkill(keyword: string): A2AAgentCard[];
  delegate(
    targetAgent: string,
    input: string,
    options?: { skillId?: string; onStateChange?: (task: A2ATaskRecord) => void }
  ): Promise<A2ATaskRecord>;
  getTask(taskId: string): A2ATaskRecord | undefined;
}

// ==============================================================================
// 6. 轨迹采集、可验证奖励与自动化评估（Trajectory / Reward / Evaluation）
// ==============================================================================

export type TrajectoryStepKind = 'thought' | 'tool_call' | 'tool_result' | 'answer' | 'error';

export interface TrajectoryStep {
  readonly index: number;
  readonly kind: TrajectoryStepKind;
  readonly content: string;
  readonly toolName?: string;
  readonly toolArgs?: Record<string, unknown>;
  readonly ok?: boolean;
  readonly durationMs?: number;
  readonly timestamp: number;
}

export interface AgentTrajectory {
  readonly runId: string;
  readonly caseId?: string;
  readonly input: string;
  readonly finalAnswer: string;
  readonly steps: TrajectoryStep[];
  readonly usage: TokenUsageSummary;
  readonly durationMs: number;
  readonly succeeded: boolean;
}

export interface EvalExpectation {
  /** 最终答案必须包含的关键片段（大小写不敏感） */
  mustInclude?: string[];
  /** 最终答案不得包含的禁止片段 */
  mustNotInclude?: string[];
  /** 期望至少调用到的工具名列表 */
  expectedTools?: string[];
  /** 允许的最大推理/工具步数 */
  maxSteps?: number;
  /** 允许的最大总 Token 消耗 */
  maxTokens?: number;
  /** 可选的自定义规则校验 */
  customCheck?: (trajectory: AgentTrajectory) => { score: number; reason: string };
}

export interface RewardBreakdown {
  readonly name: string;
  readonly weight: number;
  /** 归一化单项得分（0 ~ 1） */
  readonly score: number;
  readonly reason: string;
}

export interface RewardResult {
  /** 加权归一化总分（0 ~ 1） */
  readonly totalScore: number;
  readonly breakdowns: RewardBreakdown[];
}

export interface WeightedRewardRule {
  readonly name: string;
  readonly weight: number;
  evaluate(
    trajectory: AgentTrajectory,
    expected?: EvalExpectation
  ): Promise<{ score: number; reason: string }> | { score: number; reason: string };
}

export interface EvalCase {
  readonly id: string;
  readonly title: string;
  readonly input: string;
  readonly expected: EvalExpectation;
  readonly tags?: string[];
}

export interface EvalCaseResult {
  readonly caseId: string;
  readonly title: string;
  readonly passed: boolean;
  readonly passThreshold: number;
  readonly reward: RewardResult;
  readonly trajectory: AgentTrajectory;
}

export interface EvalSuiteReport {
  readonly suiteName: string;
  readonly totalCases: number;
  readonly passedCases: number;
  readonly passRate: number;
  readonly averageScore: number;
  readonly totalTokens: number;
  readonly totalDurationMs: number;
  readonly results: EvalCaseResult[];
}
