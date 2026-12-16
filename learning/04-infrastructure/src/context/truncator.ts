import type { ToolTruncationOptions, ToolTruncationResult } from '../types.js';

const DEFAULT_MAX_CHARS = 2000;
const DEFAULT_HEAD_RATIO = 0.65;

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, value));
}

/**
 * 工具输出头尾截断器。
 *
 * 为什么保留头尾而不是只留头部：工具输出（日志、JSON、查询结果）的结论与错误码
 * 经常出现在尾部，一刀切掉后半段反而丢失关键信息；中间通常是重复明细。
 * 省略提示本身也计入 maxChars 预算，保证最终字符串长度严格不超上限。
 */
export function truncateToolOutput(
  output: string,
  options: ToolTruncationOptions = {}
): ToolTruncationResult {
  const originalChars = output.length;
  const maxChars = Math.max(0, Math.floor(options.maxChars ?? DEFAULT_MAX_CHARS));

  if (originalChars <= maxChars) {
    return { output, truncated: false, originalChars, keptChars: originalChars };
  }
  if (maxChars === 0) {
    return { output: '', truncated: true, originalChars, keptChars: 0 };
  }

  const headRatio = clamp(options.headRatio ?? DEFAULT_HEAD_RATIO, 0, 1);
  const buildMarker = (omitted: number): string =>
    `\n…【输出过长，已省略中间 ${omitted} 个字符（原长 ${originalChars}）】…\n`;

  // 用原始长度估算 marker 长度：真实省略数位数只会更少，因此 budget 估计偏保守，不会超限
  const estimatedMarkerLength = buildMarker(originalChars).length;
  const contentBudget = maxChars - estimatedMarkerLength;

  // 极端小上限：连省略提示都放不下时退化为硬截断，仍保证长度与可读提示
  if (contentBudget < 2) {
    const hard =
      maxChars <= 1 ? output.slice(0, maxChars) : `${output.slice(0, maxChars - 1)}…`;
    return { output: hard, truncated: true, originalChars, keptChars: hard.length };
  }

  let headChars = Math.floor(contentBudget * headRatio);
  let tailChars = contentBudget - headChars;
  if (headRatio > 0 && headChars === 0) headChars = 1;
  if (headRatio < 1 && tailChars === 0 && contentBudget >= 2) {
    tailChars = 1;
    headChars = contentBudget - tailChars;
  }

  const omitted = originalChars - headChars - tailChars;
  const marker = buildMarker(omitted);
  const head = output.slice(0, headChars);
  const tail = tailChars > 0 ? output.slice(originalChars - tailChars) : '';
  const truncated = `${head}${marker}${tail}`;

  return {
    output: truncated,
    truncated: true,
    originalChars,
    keptChars: truncated.length,
  };
}
