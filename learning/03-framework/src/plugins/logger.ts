import type { AgentPlugin, FrameworkEvent } from '../types.js';

export type LogLevel = 'info' | 'warn' | 'error';

export interface LogEntry {
  /** 单调递增序号，便于多条并发 run 交错时仍能排序 */
  seq: number;
  timestamp: number;
  level: LogLevel;
  /** 关键节点：run / model / tool / error 等 */
  scope: 'run' | 'model' | 'tool' | 'error' | 'hook';
  message: string;
  /** 本次运行 id，便于把同一轮的日志归组 */
  runId?: string;
  agent?: string;
  durationMs?: number;
  detail?: Record<string, unknown>;
}

export interface LoggerPluginOptions {
  /** 日志出口；默认只写入内存缓冲，避免污染单测 stdout 与其他 CLI 输出 */
  onLog?: (entry: LogEntry) => void;
  /** 内存缓冲上限，超出后丢弃最旧记录，防止长时间运行累积成内存泄漏 */
  maxEntries?: number;
}

export interface LoggerPlugin extends AgentPlugin {
  readonly name: 'logger';
  /** 读取已记录的日志（浅拷贝数组） */
  getLogs(): LogEntry[];
  /** 清空日志缓冲（单测之间隔离用） */
  clearLogs(): void;
}

/**
 * 日志插件：记录 run / model / tool / error 关键节点与耗时。
 *
 * 默认不写 console：插件应当可观测但不喧宾夺主——
 * CLI 有自己的渲染器，单测要把 stdout 留给失败诊断；
 * 需要输出时由使用方通过 onLog 接到自己的日志系统。
 */
export function createLoggerPlugin(options: LoggerPluginOptions = {}): LoggerPlugin {
  const { onLog, maxEntries = 1_000 } = options;
  const buffer: LogEntry[] = [];
  let seq = 0;
  /** 记录每个工具调用的开始时间：afterTool 时据此算真实的端到端耗时（含插件） */
  const toolStartedAt = new Map<string, number>();

  const emit = (entry: Omit<LogEntry, 'seq' | 'timestamp'>) => {
    seq += 1;
    const full: LogEntry = { seq, timestamp: Date.now(), ...entry };
    buffer.push(full);
    if (buffer.length > maxEntries) buffer.splice(0, buffer.length - maxEntries);
    onLog?.(full);
  };

  return {
    name: 'logger',

    beforeRun(ctx) {
      emit({ level: 'info', scope: 'run', message: `开始运行`, runId: ctx.runId, agent: ctx.agentName, detail: { input: ctx.input } });
    },

    beforeModel(ctx) {
      emit({ level: 'info', scope: 'model', message: `请求模型`, runId: ctx.runId, detail: { call: ctx.usage.modelCalls + 1 } });
    },

    afterModel(ctx, res, durationMs) {
      emit({
        level: 'info',
        scope: 'model',
        message: `模型返回`,
        runId: ctx.runId,
        durationMs,
        detail: {
          model: res.model,
          totalTokens: res.usage?.total_tokens ?? 0,
          finishReason: res.choices[0]?.finish_reason ?? 'unknown',
          hasToolCalls: Boolean(res.choices[0]?.message?.tool_calls?.length),
        },
      });
    },

    beforeTool(ctx, call) {
      toolStartedAt.set(call.id, Date.now());
      emit({ level: 'info', scope: 'tool', message: `调用工具 ${call.name}`, runId: ctx.runId, detail: { callId: call.id } });
    },

    afterTool(ctx, call, result) {
      const startedAt = toolStartedAt.get(call.id);
      toolStartedAt.delete(call.id);
      emit({
        level: result.ok ? 'info' : 'warn',
        scope: 'tool',
        message: `工具 ${result.name} ${result.ok ? '完成' : '失败'}${result.timedOut ? '（超时）' : ''}`,
        runId: ctx.runId,
        durationMs: startedAt === undefined ? result.durationMs : Date.now() - startedAt,
        detail: { callId: call.id, ok: result.ok, timedOut: result.timedOut ?? false },
      });
    },

    onError(ctx, error) {
      emit({
        level: 'error',
        scope: 'error',
        message: error instanceof Error ? error.message : String(error),
        runId: ctx.runId,
        detail: { name: error instanceof Error ? error.name : typeof error },
      });
    },

    afterRun(ctx, finalAnswer) {
      emit({
        level: 'info',
        scope: 'run',
        message: '运行结束',
        runId: ctx.runId,
        agent: ctx.agentName,
        durationMs: Date.now() - ctx.startedAt,
        detail: {
          answerLength: finalAnswer.length,
          modelCalls: ctx.usage.modelCalls,
          totalTokens: ctx.usage.totalTokens,
        },
      });
    },

    getLogs: () => buffer.slice(),
    clearLogs: () => {
      buffer.length = 0;
      toolStartedAt.clear();
    },
  };
}

/** 把日志条目格式化成单行文本，便于 CLI 或日志文件直接输出 */
export function formatLogEntry(entry: LogEntry): string {
  const time = new Date(entry.timestamp).toISOString().slice(11, 23);
  const duration = entry.durationMs === undefined ? '' : ` (${entry.durationMs}ms)`;
  const level = entry.level.toUpperCase().padEnd(5);
  return `[${time}] ${level} [${entry.scope}] ${entry.message}${duration}`;
}

/** 把任意框架事件转成一句话摘要（CLI 渲染器可复用） */
export function summarizeEvent(event: FrameworkEvent): string {
  switch (event.type) {
    case 'hook_trace':
      return `hook ${event.hook}:${event.plugin} → ${event.phase}${event.detail ? ` (${event.detail})` : ''}`;
    case 'approval_required':
      return `审批 ${event.tool} → ${event.approved ? '通过' : '拒绝'}`;
    case 'handoff':
      return `移交 ${event.from} → ${event.to}`;
    case 'usage':
      return `usage +${event.totalTokens} tokens`;
    default:
      return event.type;
  }
}
