import type { ExecutableTool } from '@paradigms/types.js';
import type { ToolCallExecutionResult, ToolRegistry } from '../types.js';

export interface ToolRegistryOptions {
  /** 同名工具是否允许覆盖（默认 true：便于热替换与测试隔离） */
  allowOverwrite?: boolean;
}

const DEFAULT_TIMEOUT_MS = 15_000;
const DEFAULT_MAX_CONCURRENCY = 4;

/** 超时定时器的上限：Node 的 setTimeout 超过 2^31-1 ms 会立即触发 */
const MAX_TIMER_MS = 2_147_483_647;

function resolveTimeout(timeoutMs: number | undefined): number {
  if (timeoutMs === undefined || !Number.isFinite(timeoutMs) || timeoutMs <= 0) return DEFAULT_TIMEOUT_MS;
  return Math.min(Math.floor(timeoutMs), MAX_TIMER_MS);
}

function resolveConcurrency(maxConcurrency: number | undefined): number {
  if (maxConcurrency === undefined || !Number.isFinite(maxConcurrency)) return DEFAULT_MAX_CONCURRENCY;
  return Math.max(1, Math.floor(maxConcurrency));
}

/** 未注册工具时回给模型的可选清单，让纠偏有据可依 */
function describeAvailable(names: string[]): string {
  return names.length > 0 ? names.join('、') : '（空）';
}

function formatError(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/**
 * 工具注册表 + 防御性执行管线。
 *
 * 设计要点：
 * 1. 注册表只负责「有哪些工具」，超时/并发/异常兜底统一放在这一层，
 *    策略代码与插件都无需再各自写一遍 try/catch；
 * 2. executeOne 契约是「永不抛出」：任何失败都转成 ok=false 的可读文本，
 *    这样上层可以直接把 output 作为 Observation 回灌给模型触发自愈；
 * 3. 并发池按 worker 抢任务而不是按 chunk 切分，慢任务不会拖住后续快任务。
 */
export function createToolRegistry(
  initialTools: ExecutableTool[] = [],
  options: ToolRegistryOptions = {}
): ToolRegistry {
  const { allowOverwrite = true } = options;
  // Map 保留插入顺序：list() / toOpenAITools() 的输出顺序稳定，便于快照断言与提示词缓存
  const tools = new Map<string, ExecutableTool>();

  const registerInternal = (tool: ExecutableTool) => {
    if (!allowOverwrite && tools.has(tool.name)) {
      // 静默覆盖会让「本该生效的工具」被悄悄替换掉，这类问题在运行期极难排查
      throw new Error(`【工具注册冲突】工具 "${tool.name}" 已注册，且 registry 未开启 allowOverwrite。`);
    }
    tools.set(tool.name, tool);
  };

  const registry: ToolRegistry = {
    register(tool) {
      registerInternal(tool);
      return registry;
    },
    registerAll(batch) {
      for (const tool of batch) registerInternal(tool);
      return registry;
    },
    unregister(name) {
      return tools.delete(name);
    },
    get(name) {
      return tools.get(name);
    },
    has(name) {
      return tools.has(name);
    },
    list() {
      return [...tools.values()];
    },
    toOpenAITools() {
      return [...tools.values()].map((tool) => tool.toOpenAITool());
    },

    async executeOne(call, runOptions = {}) {
      const { id, name } = call;
      const startedAt = Date.now();
      const elapsed = () => Date.now() - startedAt;

      // ① 外部已中止：连查找都不必做，直接止损，不再产生副作用
      if (runOptions.signal?.aborted) {
        return {
          id,
          name,
          ok: false,
          output: `【工具已中止】工具 [${name}] 所在任务已被取消，本次调用未执行。`,
          durationMs: 0,
        };
      }

      // ② 未注册：给出可用清单让模型自我纠偏
      const tool = tools.get(name);
      if (!tool) {
        return {
          id,
          name,
          ok: false,
          output: `【工具未注册】不存在的工具 "${name}"。可用工具为：${describeAvailable([...tools.keys()])}。请修正工具名后重试。`,
          durationMs: elapsed(),
        };
      }

      const timeoutMs = resolveTimeout(runOptions.timeoutMs);
      const signal = runOptions.signal;

      // ③ 正常路径：与超时赛跑；无论哪方先结束都必须清掉定时器与监听器
      const timeoutError = Symbol('tool-timeout');
      let timer: ReturnType<typeof setTimeout> | undefined;
      let onAbort: (() => void) | undefined;

      const timeoutPromise = new Promise<typeof timeoutError>((resolve) => {
        timer = setTimeout(() => resolve(timeoutError), timeoutMs);
      });

      const abortPromise = new Promise<typeof timeoutError>((resolve) => {
        if (!signal) return;
        onAbort = () => resolve(timeoutError);
        signal.addEventListener('abort', onAbort, { once: true });
      });

      try {
        const ran = tool.run(call.rawArgs);
        // 竞速失败的一方会被 Promise.race 丢弃：若工具最终以拒绝结束，
        // 没有这个占位处理器就会变成 unhandledRejection，拖垮整个进程
        ran.catch(() => undefined);

        const outcome = await Promise.race([ran, timeoutPromise, abortPromise]);

        if (outcome === timeoutError) {
          const aborted = signal?.aborted === true;
          return {
            id,
            name,
            ok: false,
            ...(aborted ? {} : { timedOut: true }),
            output: aborted
              ? `【工具已中止】工具 [${name}] 在 ${elapsed()}ms 后被取消，结果已丢弃。`
              : `【工具执行超时】工具 [${name}] 超过 ${timeoutMs}ms 未返回，已放弃等待。请缩小任务范围或检查工具实现。`,
            durationMs: elapsed(),
          };
        }

        return { id, name, ok: outcome.ok, output: outcome.output, durationMs: elapsed() };
      } catch (err: unknown) {
        // run 的契约本身不抛出，这里是最后一道保险：管线绝不能把异常泄漏给调用方
        return {
          id,
          name,
          ok: false,
          output: `【工具执行错误】工具 [${name}] 执行异常：${formatError(err)}。请调整参数或换一种思路重试。`,
          durationMs: elapsed(),
        };
      } finally {
        if (timer !== undefined) clearTimeout(timer);
        if (signal && onAbort) signal.removeEventListener('abort', onAbort);
      }
    },

    async executeBatch(calls, runOptions = {}) {
      const concurrency = Math.min(resolveConcurrency(runOptions.maxConcurrency), Math.max(calls.length, 1));
      const results = new Array<ToolCallExecutionResult>(calls.length);
      let cursor = 0;

      // worker 池：每个 worker 循环「领取下一个下标 → 执行 → 写回原位」，
      // 结果按入参下标落位，天然保证顺序与 calls 一致
      const worker = async () => {
        while (cursor < calls.length) {
          const index = cursor++;
          results[index] = await registry.executeOne(calls[index], runOptions);
        }
      };

      await Promise.all(Array.from({ length: concurrency }, worker));
      return results;
    },
  };

  registry.registerAll(initialTools);
  return registry;
}
