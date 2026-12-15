import type { AgentContext, AgentPlugin, BeforeToolResult, ToolCallInput } from '../types.js';
import { parseArgsForDisplay } from '../strategies/shared.js';
import { APPROVALS_METADATA_KEY } from '../core/create-agent.js';

export interface ApprovalGateOptions {
  /** 需要人工/策略确认的高危工具名 */
  dangerousTools: string[];
  /**
   * 审批器：返回 true 放行，false 拒绝。
   * 允许异步，是因为真实审批可能来自 UI 弹窗、消息队列或另一个人工 Agent。
   */
  approve: (call: ToolCallInput, ctx: AgentContext) => boolean | Promise<boolean>;
  /** 审批事件的通知出口（如推送到前端）；默认不输出 */
  onApproval?: (info: ApprovalInfo) => void;
}

export interface ApprovalInfo {
  tool: string;
  args: Record<string, unknown>;
  approved: boolean;
  reason?: string;
  runId: string;
}

/**
 * 审批闸门：对命中的高危工具在 beforeTool 请求审批，拒绝即以 block 拦截。
 *
 * 拦截而不是抛错：模型需要看到「为什么没执行」，
 * 否则它会以为工具执行了，并在最终答案里编造执行结果。
 *
 * 本插件只返回控制结果，不直接推送事件；内核读取 metadata 中的审批记录，
 * 转成 FrameworkEvent 的 approval_required 分支，前端拿到的永远是声明的联合类型。
 */
export function createApprovalGatePlugin(options: ApprovalGateOptions): AgentPlugin {
  const { approve, onApproval } = options;
  const dangerous = new Set(options.dangerousTools);

  return {
    name: 'approval-gate',

    async beforeTool(ctx, call): Promise<BeforeToolResult> {
      if (!dangerous.has(call.name)) return undefined;

      const args = parseArgsForDisplay(call.rawArgs);

      let approved = false;
      let error: string | undefined;
      try {
        approved = await approve(call, ctx);
      } catch (err: unknown) {
        // 审批器崩溃等同于「拿不到批准」：宁可拒绝也不要默认执行高危操作
        error = err instanceof Error ? err.message : String(err);
        approved = false;
      }

      const reason = approved ? undefined : (error ? `审批器异常：${error}` : '审批被拒绝');
      onApproval?.({ tool: call.name, args, approved, reason, runId: ctx.runId });

      // 审批结论写入 metadata 约定键，由内核统一转成事件
      const log = (ctx.metadata[APPROVALS_METADATA_KEY] as ApprovalInfo[] | undefined) ?? [];
      log.push({ tool: call.name, args, approved, reason, runId: ctx.runId });
      ctx.metadata[APPROVALS_METADATA_KEY] = log;

      if (!approved) {
        return {
          action: 'block',
          reason: reason ?? '审批被拒绝',
          output: `【工具被拦截】高危工具 [${call.name}] 未获得批准：${reason ?? '审批被拒绝'}。请勿重复尝试，改为向用户说明并请求授权。`,
        };
      }
      return undefined;
    },
  };
}
