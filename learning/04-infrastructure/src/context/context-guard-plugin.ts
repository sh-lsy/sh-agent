import type { AgentPlugin, ToolTruncationResult, TrimReport } from '../types.js';
import { createTokenCounter } from './token-counter.js';
import { trimMessagesByBudget } from './budget-trimmer.js';
import { truncateToolOutput } from './truncator.js';

export interface ContextGuardPluginOptions {
  maxTokens: number;
  reserveForOutput?: number;
  /** 单个工具输出允许保留的最大字符数，默认 2000 */
  maxToolOutputChars?: number;
  counter?: ReturnType<typeof createTokenCounter>;
  onTrim?: (report: TrimReport) => void;
  onTruncate?: (toolName: string, result: ToolTruncationResult) => void;
}

const DEFAULT_MAX_TOOL_OUTPUT_CHARS = 2000;

/**
 * 上下文守卫插件：把「裁剪」与「截断」两个防线挂到微内核生命周期上。
 * - beforeModel：超预算时按原子组裁剪历史消息，保住 system 与工具调用配对；
 * - afterTool：单次工具输出超长时做头尾截断，避免一次返回直接撑爆下一轮上下文。
 */
export function createContextGuardPlugin(options: ContextGuardPluginOptions): AgentPlugin {
  const counter = options.counter ?? createTokenCounter();
  const maxToolOutputChars = Math.max(
    0,
    Math.floor(options.maxToolOutputChars ?? DEFAULT_MAX_TOOL_OUTPUT_CHARS)
  );

  return {
    name: 'context-guard',

    beforeModel(_ctx, req) {
      const { messages, report } = trimMessagesByBudget(
        req.messages,
        {
          maxTokens: options.maxTokens,
          ...(options.reserveForOutput === undefined
            ? {}
            : { reserveForOutput: options.reserveForOutput }),
        },
        counter
      );
      if (report.droppedCount > 0 || report.beforeTokens !== report.afterTokens) {
        options.onTrim?.(report);
      }
      return { action: 'continue', request: { ...req, messages } };
    },

    afterTool(_ctx, call, result) {
      const truncation = truncateToolOutput(result.output, { maxChars: maxToolOutputChars });
      if (!truncation.truncated) return undefined;
      options.onTruncate?.(call.name, truncation);
      return { ...result, output: truncation.output };
    },
  };
}
