import type {
  AgentPlugin,
  AgentTrajectory,
  FrameworkEvent,
  TokenUsageSummary,
  TrajectoryStep,
} from '../types.js';

export interface TrajectoryFromEventsParams {
  runId: string;
  caseId?: string;
  input: string;
  events: FrameworkEvent[];
  usage: TokenUsageSummary;
  durationMs: number;
  succeeded?: boolean;
}

function parseArgsForStep(rawArgs: string | Record<string, unknown>): Record<string, unknown> {
  if (typeof rawArgs !== 'string') return rawArgs;
  try {
    const parsed: unknown = JSON.parse(rawArgs);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return { raw: rawArgs };
  } catch {
    return { raw: rawArgs };
  }
}

/**
 * 把一次运行的事件流投影为结构化轨迹。
 * 只保留有评估价值的步骤（推理、工具调用/结果、最终答案、错误），
 * usage / round_start / hook_trace 等运行辅助事件不进入 steps。
 */
export function trajectoryFromEvents(params: TrajectoryFromEventsParams): AgentTrajectory {
  const steps: TrajectoryStep[] = [];
  const baseTimestamp = Date.now();
  let finalAnswer = '';
  let hasError = false;

  const pushStep = (step: Omit<TrajectoryStep, 'index' | 'timestamp'>) => {
    steps.push({
      index: steps.length,
      timestamp: baseTimestamp + steps.length,
      ...step,
    });
  };

  for (const event of params.events) {
    switch (event.type) {
      case 'thought':
      case 'reasoning':
        pushStep({ kind: 'thought', content: event.content });
        break;
      case 'tool_call':
        pushStep({
          kind: 'tool_call',
          content: `调用工具 ${event.tool}`,
          toolName: event.tool,
          toolArgs: event.input,
        });
        break;
      case 'tool_result':
        pushStep({
          kind: 'tool_result',
          content: event.output,
          toolName: event.tool,
          ok: event.ok,
          durationMs: event.durationMs,
        });
        break;
      case 'final_answer':
        finalAnswer = event.content;
        pushStep({ kind: 'answer', content: event.content });
        break;
      case 'error':
        hasError = true;
        pushStep({ kind: 'error', content: event.message, ok: false });
        break;
      default:
        break;
    }
  }

  const succeeded = params.succeeded ?? (!hasError && finalAnswer.trim().length > 0);

  return {
    runId: params.runId,
    ...(params.caseId === undefined ? {} : { caseId: params.caseId }),
    input: params.input,
    finalAnswer,
    steps,
    usage: { ...params.usage },
    durationMs: params.durationMs,
    succeeded,
  };
}

interface ActiveRun {
  runId: string;
  input: string;
  startedAt: number;
  steps: TrajectoryStep[];
  failed: boolean;
}

export interface TrajectoryRecorder {
  plugin: AgentPlugin;
  getTrajectories(): AgentTrajectory[];
  getLatest(): AgentTrajectory | undefined;
  clear(): void;
}

/**
 * 无侵入轨迹记录插件：只监听生命周期钩子，不改写任何请求或工具结果。
 * 同时覆盖成功路径（afterRun）与抛出异常路径（onError 后内核不会调用 afterRun），
 * 确保失败运行同样留下可诊断的轨迹。
 */
export function createTrajectoryRecorder(): TrajectoryRecorder {
  const trajectories: AgentTrajectory[] = [];
  const active = new Map<string, ActiveRun>();

  const pushStep = (run: ActiveRun, step: Omit<TrajectoryStep, 'index' | 'timestamp'>) => {
    run.steps.push({
      index: run.steps.length,
      timestamp: Date.now(),
      ...step,
    });
  };

  const finalize = (
    ctx: { runId: string; usage: TokenUsageSummary; startedAt: number },
    finalAnswer: string,
    succeeded: boolean
  ) => {
    const run = active.get(ctx.runId);
    if (!run) return;
    active.delete(ctx.runId);
    trajectories.push({
      runId: run.runId,
      input: run.input,
      finalAnswer,
      steps: run.steps,
      usage: { ...ctx.usage },
      durationMs: Math.max(0, Date.now() - ctx.startedAt),
      succeeded,
    });
  };

  const plugin: AgentPlugin = {
    name: 'trajectory-recorder',

    beforeRun(ctx) {
      active.set(ctx.runId, {
        runId: ctx.runId,
        input: ctx.input,
        startedAt: ctx.startedAt,
        steps: [],
        failed: false,
      });
    },

    beforeTool(ctx, call) {
      const run = active.get(ctx.runId);
      if (!run) return;
      pushStep(run, {
        kind: 'tool_call',
        content: `调用工具 ${call.name}`,
        toolName: call.name,
        toolArgs: parseArgsForStep(call.rawArgs),
      });
    },

    afterTool(ctx, call, result) {
      const run = active.get(ctx.runId);
      if (!run) return;
      pushStep(run, {
        kind: 'tool_result',
        content: result.output,
        toolName: call.name,
        ok: result.ok,
        durationMs: result.durationMs,
      });
    },

    onError(ctx, error) {
      const run = active.get(ctx.runId);
      if (!run) return;
      run.failed = true;
      const message = error instanceof Error ? error.message : String(error);
      pushStep(run, { kind: 'error', content: message, ok: false });
      finalize(ctx, '', false);
    },

    afterRun(ctx, finalAnswer) {
      const run = active.get(ctx.runId);
      if (!run) return;
      pushStep(run, { kind: 'answer', content: finalAnswer, ok: true });
      finalize(ctx, finalAnswer, !run.failed && finalAnswer.trim().length > 0);
    },
  };

  return {
    plugin,
    getTrajectories: () => trajectories.slice(),
    getLatest: () => trajectories[trajectories.length - 1],
    clear: () => {
      trajectories.length = 0;
      active.clear();
    },
  };
}
