/**
 * 第二部分：经典智能体范式 —— 共享类型契约（纯类型模块）。
 *
 * 两条纪律（与第一章 events.ts 对齐）：
 * 1. 本文件零运行时依赖：所有 import 都是 type-only，
 *    浏览器 Vue 组件引入它不会把 zod / openai / Node 运行时带进 bundle；
 * 2. 事件契约统一到 @fundamentals/events.js —— 旧版 02 私有 AgentEvent
 *    （只有 5 种、缺 round / ok / durationMs / callId）已废弃，
 *    终端 CLI 与文档站前端从此消费同一份事件方言。
 *
 * plan / critique 等范式专属事件将在 2.3 / 2.4 以 ParadigmEvent 超集扩展，
 * 不修改第一章已稳定的契约。
 */
import type { ZodTypeAny, TypeOf } from 'zod';
import type { ChatCompletionTool } from 'openai/resources/chat/completions';
import type { AgentEvent, AgentEventBase } from '@fundamentals/events.js';

export type { AgentEvent, AgentEventBase, MetaEvent, PlaygroundEvent } from '@fundamentals/events.js';

/** 工具定义：Zod schema 是单一真理源（编译期提示 + 运行时校验） */
export interface ToolDefinition<TParams extends ZodTypeAny = ZodTypeAny> {
  name: string;
  description: string;
  schema: TParams;
  /**
   * 注意用方法签名而非函数属性：strictFunctionTypes 下函数属性参数是逆变的，
   * 会让 ExecutableTool<具体Schema> 无法赋给 ExecutableTool<ZodTypeAny>（工具数组就装不进去）；
   * 方法签名是双变的，容器场景才能协变通过。
   */
  execute(args: TypeOf<TParams>): Promise<string> | string;
}

/** 一次工具执行的结构化结果：ok 让事件流能标注成败，而不只有一段文本 */
export interface ToolRunResult {
  output: string;
  ok: boolean;
}

/** defineTool 包装后的可执行工具 */
export interface ExecutableTool<TParams extends ZodTypeAny = ZodTypeAny> {
  name: string;
  description: string;
  schema: TParams;
  execute(args: TypeOf<TParams>): Promise<string> | string;
  /** 导出 OpenAI / DeepSeek 原生 Function Calling 定义（已剥离 $schema） */
  toOpenAITool: () => ChatCompletionTool;
  /** 防御性执行：解析 → Zod 校验 → 执行，任何失败都转为可读文本，绝不抛出 */
  run: (rawArgs: string | Record<string, unknown>) => Promise<ToolRunResult>;
  /** 纯文本包装：output（含错误文本）可直接作为 Observation 回灌 */
  runSafe: (rawArgs: string | Record<string, unknown>) => Promise<string>;
}

// ==============================================================================
// 范式专属事件：以超集扩展，不修改第一章已稳定的契约
// ==============================================================================

/** 计划中的单个子任务（Zod schema 在 plan-and-solve.ts，这里是它的纯类型投影） */
export interface PlanStep {
  task: string;
}

/**
* 第二部分事件超集：核心事件 + 范式专属事件。
* CLI 渲染器与（未来的）SSE 适配器消费同一份联合；浏览器侧引入依旧零运行时依赖。
*/
export type ParadigmEvent =
  | AgentEvent
  | (AgentEventBase &
      (
        | { type: 'plan'; steps: PlanStep[] }
        | { type: 'step_start'; step: number; task: string }
        | { type: 'step_result'; step: number; task: string; output: string }
        | { type: 'draft'; iteration: number; content: string }
        | { type: 'critique'; iteration: number; passed: boolean; issues: string[]; suggestions: string[] }
      ));
