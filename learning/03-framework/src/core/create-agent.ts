import type { ChatCompletion } from 'openai/resources/chat/completions';
import type { CompleteFn, LLMRequest } from '@paradigms/complete.js';
import { createDefaultComplete } from '@paradigms/complete.js';
import type {
  AgentCollectResult,
  AgentContext,
  AgentInstance,
  AgentPlugin,
  AgentStrategy,
  CreateAgentOptions,
  FrameworkEvent,
  HookName,
  RunOptions,
  StrategyRuntime,
  TokenUsageSummary,
  ToolCallExecutionResult,
  ToolCallInput,
  ToolExecutionOptions,
  ToolRegistry,
} from '../types.js';
import { createInMemoryStore } from '../memory/in-memory-store.js';
import { createToolRegistry } from '../tools/tool-registry.js';
import { createReactStrategy } from '../strategies/react.js';

export const DEFAULT_AGENT_NAME = 'ComposableAgent';

export const DEFAULT_FRAMEWORK_SYSTEM_PROMPT = `你是一个严谨、务实、善于借助工具的智能助手。
工作方式：
1. 先判断问题是否需要外部信息或计算，需要时调用工具，不要凭空猜测；
2. 工具返回错误时，读懂错误并修正参数或换一种思路；
3. 信息足够后直接给出最终答案，不再调用工具。
回答使用简体中文，结论先行。`;

export const DEFAULT_MAX_CONCURRENCY = 4;

/**
 * 可识别的「运行被主动终止」错误（插件熔断、外部中止）。
 *
 * 单独建类而不是靠字符串前缀区分，是因为 run() 要把「业务上的主动止损」
 * 与「真正的程序异常」分开处理：前者只发一条 error 事件，后者还必须触发 onError 钩子。
 */
export class AgentAbortError extends Error {
  readonly reason: string;
  /** 触发终止的插件名（便于定位是哪条守卫拦下的） */
  readonly plugin?: string;

  constructor(reason: string, plugin?: string) {
    super(reason);
    this.name = 'AgentAbortError';
    // 继承内置 Error 后修正原型，保证跨编译目标下 instanceof 仍然可靠
    Object.setPrototypeOf(this, AgentAbortError.prototype);
    this.reason = reason;
    this.plugin = plugin;
  }
}

export function isAgentAbortError(err: unknown): err is AgentAbortError {
  return err instanceof AgentAbortError;
}

// ==============================================================================
// 内部工具函数
// ==============================================================================

const now = () => Date.now();

function createRunId(): string {
  return globalThis.crypto.randomUUID();
}

function formatError(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/**
 * 剥离 signal：取消语义来自 run 级别，由内核统一注入。
 * 插件若能替换 signal，就能让「已中止的 run」继续发出计费请求。
 */
function stripSignal(req: LLMRequest): LLMRequest {
  const { signal: _ignored, ...rest } = req;
  void _ignored;
  return rest;
}

function accumulateUsage(usage: TokenUsageSummary, res: ChatCompletion): void {
  usage.modelCalls += 1;
  const u = res.usage;
  if (!u) return;
  usage.promptTokens += u.prompt_tokens ?? 0;
  usage.completionTokens += u.completion_tokens ?? 0;
  usage.totalTokens += u.total_tokens ?? 0;
}

function pickHook<K extends HookName>(plugin: AgentPlugin, hook: K) {
  return plugin[hook] as ((...args: never[]) => unknown) | undefined;
}

/**
 * 审批类插件写入 ctx.metadata.approvals 的约定结构。
 *
 * 插件接口（types.ts）里没有「发射事件」的能力，这是刻意的：
 * 事件联合属于内核契约，插件若能随意推事件就无法保证前端渲染的完整性。
 * 因此审批结论走 metadata 上报，由内核统一转成 approval_required 事件。
 */
export const APPROVALS_METADATA_KEY = 'approvals' as const;

export interface ApprovalRecord {
  tool: string;
  args: Record<string, unknown>;
  approved: boolean;
  reason?: string;
}

function readApprovals(ctx: AgentContext): ApprovalRecord[] {
  const raw = ctx.metadata[APPROVALS_METADATA_KEY];
  return Array.isArray(raw) ? (raw as ApprovalRecord[]) : [];
}

// ==============================================================================
// 内核：会话状态 + 受控运行时
// ==============================================================================

interface KernelSession {
  ctx: AgentContext;
  plugins: AgentPlugin[];
  /** 当前周期内累计的钩子追踪事件，由策略通过 drainHookEvents 取走 */
  events: FrameworkEvent[];
  signal?: AbortSignal;
  toolOptions?: ToolExecutionOptions;
}

/**
 * 依次调用某生命周期钩子。
 * 全部钩子共用这一条路径，好处是钩子顺序、trace 打点与异常口径只有一份实现。
 */
async function invokeHook(
  session: Pick<KernelSession, 'plugins' | 'events'>,
  hook: HookName,
  args: unknown[]
): Promise<{ plugin: AgentPlugin; result: unknown }[]> {
  const outputs: { plugin: AgentPlugin; result: unknown }[] = [];
  for (const plugin of session.plugins) {
    const fn = pickHook(plugin, hook);
    if (!fn) continue;
    session.events.push({ type: 'hook_trace', hook, plugin: plugin.name, phase: 'enter' });
    let result: unknown;
    try {
      result = await (fn as (...params: unknown[]) => unknown).apply(plugin, args);
    } catch (err: unknown) {
      session.events.push({
        type: 'hook_trace',
        hook,
        plugin: plugin.name,
        phase: 'exit',
        detail: `钩子异常：${err instanceof Error ? err.message : String(err)}`,
      });
      // 观测类钩子（onError / afterRun）崩溃不应吞掉已经发生的事实：
      // 原始错误已经作为 error 事件发出，这里再抛出只会把事件流炸掉
      if (hook === 'onError' || hook === 'afterRun') continue;
      // 其它钩子必须严格：静默失败会让插件以为自己生效了（例如预算守卫失效）
      throw err;
    }
    session.events.push({ type: 'hook_trace', hook, plugin: plugin.name, phase: 'exit' });
    outputs.push({ plugin, result });
  }
  return outputs;
}

function createRuntime(session: KernelSession, completeFn: CompleteFn): StrategyRuntime {
  const { ctx, plugins, events, signal, toolOptions } = session;

  const trace = (
    hook: HookName,
    plugin: string,
    phase: 'enter' | 'exit' | 'blocked' | 'modified',
    extra: { detail?: string; durationMs?: number } = {}
  ) => {
    events.push({ type: 'hook_trace', hook, plugin, phase, ...extra });
  };

  return {
    async complete(req: LLMRequest): Promise<ChatCompletion> {
      let currentReq = stripSignal(req);

      // ① beforeModel：按注册顺序改写请求；任一插件 abort 立即熔断
      for (const plugin of plugins) {
        if (!plugin.beforeModel) continue;
        trace('beforeModel', plugin.name, 'enter');
        const result = await plugin.beforeModel(ctx, currentReq);

        if (result && result.action === 'abort') {
          trace('beforeModel', plugin.name, 'blocked', { detail: result.reason });
          throw new AgentAbortError(result.reason, plugin.name);
        }
        if (result && result.action === 'continue' && result.request) {
          currentReq = stripSignal(result.request);
          trace('beforeModel', plugin.name, 'modified');
        } else {
          trace('beforeModel', plugin.name, 'exit');
        }
      }

      if (signal?.aborted) throw new AgentAbortError('运行已中止，不再发起新的模型请求。', 'AbortSignal');

      // ② 底层模型调用：计量必须在此处累计，插件与策略都只读 ctx.usage
      const startedAt = now();
      const res = await completeFn({ ...currentReq, signal });
      const durationMs = now() - startedAt;
      accumulateUsage(ctx.usage, res);

      // ③ afterModel：只观察不改写，避免插件篡改各策略共享的统计口径
      for (const plugin of plugins) {
        if (!plugin.afterModel) continue;
        trace('afterModel', plugin.name, 'enter');
        await plugin.afterModel(ctx, res, durationMs);
        trace('afterModel', plugin.name, 'exit', { durationMs });
      }

      return res;
    },

    async executeTool(call: ToolCallInput, options: ToolExecutionOptions = {}): Promise<ToolCallExecutionResult> {
      let currentCall: ToolCallInput = { ...call };
      const mergedOptions: ToolExecutionOptions = { ...toolOptions, ...options };
      if (signal) mergedOptions.signal = signal;
      let currentResult: ToolCallExecutionResult;

      // 插件只返回控制结果、不直接推事件；审批类插件把结论写进 metadata，
      // 由内核转成受强类型约束的 approval_required 事件，前端无需理解插件内部结构
      let approvalsSeen = readApprovals(ctx).length;
      const flushApprovals = () => {
        const records = readApprovals(ctx);
        for (; approvalsSeen < records.length; approvalsSeen++) {
          const record = records[approvalsSeen];
          events.push({
            type: 'approval_required',
            tool: record.tool,
            args: record.args,
            approved: record.approved,
            ...(record.reason ? { reason: record.reason } : {}),
          });
        }
      };

      const runAfterTool = async (): Promise<ToolCallExecutionResult> => {
        for (const plugin of plugins) {
          if (!plugin.afterTool) continue;
          trace('afterTool', plugin.name, 'enter');
          const replacement = await plugin.afterTool(ctx, currentCall, currentResult);
          if (replacement) {
            currentResult = { ...replacement, id: currentCall.id, name: currentCall.name };
            trace('afterTool', plugin.name, 'modified', { durationMs: currentResult.durationMs });
          } else {
            trace('afterTool', plugin.name, 'exit', { durationMs: currentResult.durationMs });
          }
        }
        return currentResult;
      };

      // ① beforeTool：改参数 / 拦截执行 / 直接给出替代输出
      for (const plugin of plugins) {
        if (!plugin.beforeTool) continue;
        trace('beforeTool', plugin.name, 'enter');
        const result = await plugin.beforeTool(ctx, currentCall);
        flushApprovals();

        if (result && result.action === 'block') {
          trace('beforeTool', plugin.name, 'blocked', { detail: result.reason });
          currentResult = {
            id: currentCall.id,
            name: currentCall.name,
            ok: false,
            output: result.output ?? `【工具被插件拦截】${result.reason}`,
            durationMs: 0,
          };
          // 拦截也要过 afterTool：审计与脱敏插件需要看到「被谁、因为什么拦下的」。
          // 否则被拦截的调用就成了观测盲区，而这恰恰是最需要留痕的一类调用。
          return runAfterTool();
        }
        if (result && result.action === 'continue' && result.rawArgs !== undefined) {
          currentCall = { ...currentCall, rawArgs: result.rawArgs };
          trace('beforeTool', plugin.name, 'modified');
        } else {
          trace('beforeTool', plugin.name, 'exit');
        }
      }

      // ② 放行后交给注册表：未知工具、超时、异常兜底都在这一层
      currentResult = await ctx.tools.executeOne(currentCall, mergedOptions);
      flushApprovals();

      // ③ afterTool 只能替换为「同一工具调用」的结果，避免插件串改 id/name 破坏事件配对
      return runAfterTool();
    },

    async executeTools(calls: ToolCallInput[], options: ToolExecutionOptions = {}): Promise<ToolCallExecutionResult[]> {
      if (calls.length === 0) return [];

      // 刻意不走 registry.executeBatch：那条路径跳过钩子，审批与审计会形同虚设。
      // 这里复用同样的 worker 池语义，逐个调用 executeTool，结果按下标落位。
      const mergedOptions: ToolExecutionOptions = { ...toolOptions, ...options };
      const raw = mergedOptions.maxConcurrency;
      const requested = raw !== undefined && Number.isFinite(raw) ? Math.floor(raw) : DEFAULT_MAX_CONCURRENCY;
      const concurrency = Math.max(1, Math.min(requested, calls.length));

      const results = new Array<ToolCallExecutionResult>(calls.length);
      let cursor = 0;
      const worker = async () => {
        while (cursor < calls.length) {
          const index = cursor++;
          results[index] = await this.executeTool(calls[index], mergedOptions);
        }
      };
      await Promise.all(Array.from({ length: concurrency }, worker));
      return results;
    },

    drainHookEvents(): FrameworkEvent[] {
      return session.events.splice(0, session.events.length);
    },
  };
}

/** 由 strategy 发射的 usage 事件推算本轮总用量（策略只能看到单次调用的 usage） */
function usageFromEvents(events: FrameworkEvent[]): TokenUsageSummary {
  const usage: TokenUsageSummary = { promptTokens: 0, completionTokens: 0, totalTokens: 0, modelCalls: 0 };
  for (const event of events) {
    if (event.type !== 'usage') continue;
    usage.modelCalls += 1;
    usage.promptTokens += event.promptTokens;
    usage.completionTokens += event.completionTokens;
    usage.totalTokens += event.totalTokens;
  }
  return usage;
}

/** error 事件：错误统一以事件形式进入流，而不是让未捕获异常炸掉消费方 */
export function createErrorEvent(message: string): FrameworkEvent {
  return { type: 'error', message };
}

// ==============================================================================
// 对外入口
// ==============================================================================

export function createAgent(options: CreateAgentOptions = {}): AgentInstance {
  const name = options.name ?? DEFAULT_AGENT_NAME;
  const systemPrompt = options.systemPrompt ?? DEFAULT_FRAMEWORK_SYSTEM_PROMPT;
  const modelRole = options.model ?? 'fast';
  const memory = options.memory ?? createInMemoryStore();
  const tools: ToolRegistry = Array.isArray(options.tools)
    ? createToolRegistry(options.tools)
    : (options.tools ?? createToolRegistry());
  const defaultStrategy: AgentStrategy = options.strategy ?? createReactStrategy();
  const plugins: AgentPlugin[] = [...(options.plugins ?? [])];

  // 懒加载默认网关：注入假 complete 的离线单测与演示绝不能因为缺少 OPENAI_API_KEY 而启动失败
  let resolvedComplete: CompleteFn | undefined = options.complete;
  const getComplete = (): CompleteFn => {
    if (!resolvedComplete) resolvedComplete = createDefaultComplete();
    return resolvedComplete;
  };

  const agent: AgentInstance = {
    name,
    tools,
    memory,

    use(plugin) {
      plugins.push(plugin);
      return agent;
    },

    async *run(input, runOptions: RunOptions = {}): AsyncGenerator<FrameworkEvent> {
      const signal = runOptions.signal;
      const session: KernelSession = {
        ctx: {
          runId: createRunId(),
          agentName: name,
          input,
          systemPrompt,
          modelRole,
          startedAt: now(),
          tools,
          memory,
          signal,
          usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0, modelCalls: 0 },
          metadata: { ...(runOptions.metadata ?? {}) },
        },
        plugins,
        events: [],
        signal,
        toolOptions: options.toolOptions,
      };
      const runtime = createRuntime(session, getComplete());
      const strategy = runOptions.strategy ?? defaultStrategy;

      /** 把累计的钩子追踪全部冲出，保证事件流里钩子与业务事件的先后顺序可读 */
      function* flush(): Generator<FrameworkEvent> {
        yield* runtime.drainHookEvents();
      }

      let finalAnswer = '';
      let failureMessage: string | undefined;

      try {
        // ① beforeRun：初始化类钩子，失败即整轮中止
        await invokeHook(session, 'beforeRun', [session.ctx]);
        yield* flush();

        if (signal?.aborted) throw new AgentAbortError('运行在开始前已被中止。', 'AbortSignal');

        // ② 输入先落记忆：策略统一从 memory 读上下文，不必各自拼历史
        await memory.addMessage({ role: 'user', content: input });

        // ③ 策略执行：事件边产生边透传，透传前先冲出钩子追踪
        for await (const event of strategy.execute(session.ctx, runtime)) {
          yield* flush();
          if (event.type === 'final_answer') finalAnswer = event.content;
          yield event;
        }
        yield* flush();

        // ④ 只把成功产出的答案写入记忆：错误与熔断消息不是对话内容
        if (finalAnswer) await memory.addMessage({ role: 'assistant', content: finalAnswer });
      } catch (err: unknown) {
        failureMessage = isAgentAbortError(err)
          ? `运行已终止：${err.reason}`
          : `运行失败：${formatError(err)}`;
        // 主动终止是业务预期内的结果，不应触发 onError（否则告警会被熔断刷屏）
        if (!isAgentAbortError(err)) {
          await invokeHook(session, 'onError', [session.ctx, err]);
        }
      }

      if (failureMessage === undefined) {
        await invokeHook(session, 'afterRun', [session.ctx, finalAnswer]);
        yield* flush();
        return;
      }

      yield* flush();
      yield createErrorEvent(failureMessage);
    },

    async collect(input, runOptions) {
      const startedAt = now();
      const events: FrameworkEvent[] = [];
      let answer = '';

      for await (const event of agent.run(input, runOptions)) {
        events.push(event);
        if (event.type === 'final_answer') answer = event.content;
      }

      // usage 由策略逐次发射，这里汇总成单轮总账；模型调用次数以 usage 事件为准
      const usage = usageFromEvents(events);
      return {
        answer,
        events,
        usage,
        durationMs: now() - startedAt,
      } satisfies AgentCollectResult;
    },
  };

  return agent;
}
