import { z } from 'zod';
import { defineTool } from '@paradigms/tools.js';
import type { ExecutableTool } from '../types.js';

/** 演示：模拟转账（用于展示审批闸门拦截高危操作，不接触任何真实资金系统） */
export const transferMoneyTool = defineTool({
  name: 'transfer_money',
  description: '向指定账户转账（教学演示用的模拟工具，不执行真实资金操作）',
  schema: z.object({
    account: z.string().describe('收款账户'),
    amount: z.number().positive().describe('转账金额（元）'),
  }),
  execute: ({ account, amount }) => `已模拟向 ${account} 转账 ${amount} 元（演示数据，未发生真实资金变动）`,
});

/** 演示：环境很慢的查询工具（用于展示 executeOne 的超时保护） */
export function createSlowTool(delayMs = 200): ExecutableTool {
  return defineTool({
    name: 'slow_lookup',
    description: `模拟一个需要 ${delayMs}ms 才能返回的查询（用于演示超时保护）`,
    schema: z.object({ query: z.string() }),
    execute: async ({ query }) => {
      await new Promise((resolve) => setTimeout(resolve, delayMs));
      return `查询结果：${query}`;
    },
  });
}
