/**
 * 第三部分：自研轻量级 TS Agent 框架 —— 核心类型契约（纯类型模块）。
 *
 * 设计纪律（与 01/02 保持一致）：
 * 1. 本文件零运行时依赖：所有 import 均为 type-only，
 *    前端 Vue 组件（如未来的 FrameworkLab）引用本文件不会把 openai / zod / Node 依赖带进浏览器 bundle；
 * 2. 事件契约以超集 FrameworkEvent 向上兼容 ParadigmEvent / AgentEvent，
 *    不破坏前两章已稳定的事件联合与渲染器；
 * 3. 组合优先于继承：用 Plugin（生命周期钩子）+ Strategy（推理策略插槽）+ ToolRegistry + MemoryStore
 *    替代重度类继承体系。
 */
import type {
  ChatCompletion,
  ChatCompletionMessageParam,
  ChatCompletionTool,
} from 'openai/resources/chat/completions';
import type { ModelRole } from '@fundamentals/llm-client.js';
import type {
  AgentEvent,
  AgentEventBase,
  ExecutableTool,
  ParadigmEvent,
  ToolRunResult,
} from '@paradigms/types.js';
import type { CompleteFn, LLMRequest } from '@paradigms/complete.js';

export type {
  AgentEvent,
  AgentEventBase,
  CompleteFn,
  ExecutableTool,
  LLMRequest,
  ModelRole,
  ParadigmEvent,
  ToolRunResult,
};

// ==============================================================================
// 1. 框架事件契约（在 ParadigmEvent 基础上增量扩展）
// ==============================================================================

export type HookName =
  | 'beforeRun'
  | 'beforeModel'
  | 'afterModel'
  | 'beforeTool'
  | 'afterTool'
  | 'onError'
  | 'afterRun';

/** 框架级事件超集：涵盖基础事件、范式事件以及插件/编排追踪事件 */
export type FrameworkEvent =
  | ParadigmEvent
  | (AgentEventBase &
      (
        | {
            type: 'hook_trace';
            hook: HookName;
            plugin: string;
            phase: 'enter' | 'exit' | 'blocked' | 'modified';
            detail?: string;
            durationMs?: number;
          }
        | {
            type: 'handoff';
            from: string;
            to: string;
            reason?: string;
          }
        | {
            type: 'approval_required';
            tool: string;
            args: Record<string, unknown>;
            approved: boolean;
            reason?: string;
          }
      ));

// ==============================================================================
// 2. 会话与记忆抽象（MemoryStore）
// ==============================================================================

/**
 * 记忆存储抽象接口。
 * 第三章默认提供内存滑窗实现（InMemoryStore），
 * 第四章将无缝扩展为持久化存储、语义检索（RAG）与 Token 预算裁剪器。
 */
export interface MemoryStore {
  /** 读取当前上下文消息列表（返回浅拷贝，避免外部意外原地修改） */
  getMessages(): Promise<ChatCompletionMessageParam[]> | ChatCompletionMessageParam[];
  /** 追加单条消息 */
  addMessage(message: ChatCompletionMessageParam): Promise<void> | void;
  /** 批量追加消息 */
  addMessages(messages: ChatCompletionMessageParam[]): Promise<void> | void;
  /** 清空会话历史 */
  clear(): Promise<void> | void;
  /** 返回当前消息条数 */
  size(): Promise<number> | number;
}

// ==============================================================================
// 3. 工具注册表与执行管线（ToolRegistry）
// ==============================================================================

export interface ToolCallInput {
  id: string;
  name: string;
  rawArgs: string | Record<string, unknown>;
}

export interface ToolCallExecutionResult extends ToolRunResult {
  id: string;
  name: string;
  durationMs: number;
  timedOut?: boolean;
}

export interface ToolExecutionOptions {
  /** 单次工具执行超时（毫秒），默认 15_000 */
  timeoutMs?: number;
  /** 批量并发执行时的最大并发数，默认 4 */
  maxConcurrency?: number;
  /** 外部中止信号 */
  signal?: AbortSignal;
}

export interface ToolRegistry {
  /** 注册一个工具；同名工具默认覆盖（或按配置拒绝） */
  register(tool: ExecutableTool): this;
  /** 批量注册工具 */
  registerAll(tools: ExecutableTool[]): this;
  /** 按名称注销工具，返回是否原本存在 */
  unregister(name: string): boolean;
  /** 查询单个工具 */
  get(name: string): ExecutableTool | undefined;
  /** 判断工具是否已注册 */
  has(name: string): boolean;
  /** 列出全部已注册工具 */
  list(): ExecutableTool[];
  /** 导出 OpenAI / DeepSeek 原生 Function Calling 定义数组 */
  toOpenAITools(): ChatCompletionTool[];
  /** 防御性执行单个工具（带超时与异常兜底，永不抛出未捕获异常） */
  executeOne(
    call: ToolCallInput,
    options?: ToolExecutionOptions
  ): Promise<ToolCallExecutionResult>;
  /** 并发执行一批工具调用，返回顺序与入参一致 */
  executeBatch(
    calls: ToolCallInput[],
    options?: ToolExecutionOptions
  ): Promise<ToolCallExecutionResult[]>;
}

// ==============================================================================
// 4. 运行上下文与插件生命周期钩子（AgentPlugin）
// ==============================================================================

export interface TokenUsageSummary {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  modelCalls: number;
}

/** 单次 agent.run() 的共享可变上下文，贯穿策略与所有插件 */
export interface AgentContext {
  readonly runId: string;
  readonly agentName: string;
  readonly input: string;
  readonly systemPrompt: string;
  readonly modelRole: ModelRole;
  readonly startedAt: number;
  readonly tools: ToolRegistry;
  readonly memory: MemoryStore;
  readonly signal?: AbortSignal;
  /** 本次运行累计的 Token 与模型调用统计 */
  usage: TokenUsageSummary;
  /** 插件间共享的轻量键值元数据 */
  metadata: Record<string, unknown>;
}

/** beforeTool 钩子的返回控制：可放行、修改参数、或直接拦截并返回替代输出 */
export type BeforeToolResult =
  | void
  | { action: 'continue'; rawArgs?: string | Record<string, unknown> }
  | { action: 'block'; reason: string; output?: string };

/** beforeModel 钩子的返回控制：可修改请求体，或直接熔断（如超出预算） */
export type BeforeModelResult =
  | void
  | { action: 'continue'; request?: LLMRequest }
  | { action: 'abort'; reason: string };

/**
 * 组合式插件接口（类 Vite / Rollup 插件心智）。
 * 所有钩子均为可选，按注册顺序依次执行。
 */
export interface AgentPlugin {
  readonly name: string;
  beforeRun?(ctx: AgentContext): Promise<void> | void;
  beforeModel?(ctx: AgentContext, req: LLMRequest): Promise<BeforeModelResult> | BeforeModelResult;
  afterModel?(ctx: AgentContext, res: ChatCompletion, durationMs: number): Promise<void> | void;
  beforeTool?(
    ctx: AgentContext,
    call: ToolCallInput
  ): Promise<BeforeToolResult> | BeforeToolResult;
  afterTool?(
    ctx: AgentContext,
    call: ToolCallInput,
    result: ToolCallExecutionResult
  ): Promise<ToolCallExecutionResult | void> | ToolCallExecutionResult | void;
  onError?(ctx: AgentContext, error: unknown): Promise<void> | void;
  afterRun?(ctx: AgentContext, finalAnswer: string): Promise<void> | void;
}

// ==============================================================================
// 5. 策略插槽与运行内核（AgentStrategy & AgentInstance）
// ==============================================================================

/**
 * 引擎暴露给 Strategy 的受控运行时能力。
 * Strategy 不直接调裸 LLM 或裸工具，而是经由 runtime 统一触发插件钩子与事件流。
 */
export interface StrategyRuntime {
  /** 调用模型（自动触发 beforeModel / afterModel 钩子与 usage 累计） */
  complete(req: LLMRequest): Promise<ChatCompletion>;
  /** 执行工具（自动触发 beforeTool / afterTool 钩子与超时保护） */
  executeTool(
    call: ToolCallInput,
    options?: ToolExecutionOptions
  ): Promise<ToolCallExecutionResult>;
  /** 批量并发执行工具（逐个触发钩子，保持结果顺序） */
  executeTools(
    calls: ToolCallInput[],
    options?: ToolExecutionOptions
  ): Promise<ToolCallExecutionResult[]>;
  /** 取出当前周期内由钩子产生的 hook_trace / approval_required 等待发射事件 */
  drainHookEvents(): FrameworkEvent[];
}

export interface AgentStrategy {
  readonly name: string;
  execute(ctx: AgentContext, runtime: StrategyRuntime): AsyncGenerator<FrameworkEvent>;
}

export interface CreateAgentOptions {
  name?: string;
  systemPrompt?: string;
  /** 模型能力角色（默认 'fast'） */
  model?: ModelRole;
  /** 推理策略插槽（默认 reactStrategy） */
  strategy?: AgentStrategy;
  /** 初始注册的工具列表或自定义 ToolRegistry */
  tools?: ExecutableTool[] | ToolRegistry;
  /** 会话记忆实现（默认 InMemoryStore） */
  memory?: MemoryStore;
  /** 插件列表（日志、预算守卫、审批拦截等） */
  plugins?: AgentPlugin[];
  /** 可注入的模型调用函数（生产走默认网关，离线单测注入假 LLM） */
  complete?: CompleteFn;
  /** 工具执行默认选项（超时、并发上限） */
  toolOptions?: ToolExecutionOptions;
}

export interface RunOptions {
  signal?: AbortSignal;
  /** 单次运行可临时覆盖策略 */
  strategy?: AgentStrategy;
  /** 初始注入的额外元数据 */
  metadata?: Record<string, unknown>;
}

export interface AgentCollectResult {
  answer: string;
  events: FrameworkEvent[];
  usage: TokenUsageSummary;
  durationMs: number;
}

export interface AgentInstance {
  readonly name: string;
  readonly tools: ToolRegistry;
  readonly memory: MemoryStore;
  /** 动态追加插件，支持链式调用 */
  use(plugin: AgentPlugin): this;
  /** 核心流式执行入口：返回强类型 AsyncGenerator<FrameworkEvent> */
  run(input: string, options?: RunOptions): AsyncGenerator<FrameworkEvent>;
  /** 便捷收集方法：消费完事件流并汇总最终答案与用量 */
  collect(input: string, options?: RunOptions): Promise<AgentCollectResult>;
}

// ==============================================================================
// 6. 3.1 节零依赖编排原语类型（极简 StateGraph / 双角色协作 / Handoffs）
// ==============================================================================

export const GRAPH_END = '__END__' as const;
export type GraphEnd = typeof GRAPH_END;

export type GraphNodeFn<TState> = (state: TState) => Promise<Partial<TState>> | Partial<TState>;
export type GraphRouterFn<TState> = (state: TState) => string | GraphEnd;

export interface StateGraphStep<TState> {
  step: number;
  node: string;
  state: TState;
}
