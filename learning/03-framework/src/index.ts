/**
 * 第三章：组合式 Agent 微内核 —— 统一导出入口。
 *
 * 这里只做再导出与 CLI 演示分发；真正的逻辑都在各子模块里，
 * 前端组件可以按需 import 具体子模块，而不必拖入整套框架。
 */
// types.ts 是纯类型模块。显式列出清单而不是 `export *`：
// 它在类型检查期会被完全擦除，显式清单才能让「这个包对外暴露了哪些契约」一目了然。
export type {
  AgentCollectResult,
  AgentContext,
  AgentEvent,
  AgentEventBase,
  AgentInstance,
  AgentPlugin,
  AgentStrategy,
  BeforeModelResult,
  BeforeToolResult,
  CompleteFn,
  CreateAgentOptions,
  ExecutableTool,
  FrameworkEvent,
  GraphEnd,
  GraphNodeFn,
  GraphRouterFn,
  HookName,
  LLMRequest,
  MemoryStore,
  ModelRole,
  ParadigmEvent,
  RunOptions,
  StateGraphStep,
  StrategyRuntime,
  TokenUsageSummary,
  ToolCallExecutionResult,
  ToolCallInput,
  ToolExecutionOptions,
  ToolRegistry,
  ToolRunResult,
} from './types.js';
export { GRAPH_END } from './types.js';

// memory
export { createInMemoryStore, type InMemoryStoreOptions } from './memory/in-memory-store.js';

// tools
export { createToolRegistry, type ToolRegistryOptions } from './tools/tool-registry.js';

// core
export {
  createAgent,
  AgentAbortError,
  isAgentAbortError,
  createErrorEvent,
  DEFAULT_AGENT_NAME,
  DEFAULT_FRAMEWORK_SYSTEM_PROMPT,
} from './core/create-agent.js';

// strategies
export { createSimpleStrategy, simpleStrategy, type SimpleStrategyOptions } from './strategies/simple.js';
export { createReactStrategy, reactStrategy, type ReActStrategyOptions } from './strategies/react.js';
export {
  createPlanAndSolveStrategy,
  planAndSolveStrategy,
  frameworkPlanSchema,
  type FrameworkPlan,
  type PlanAndSolveStrategyOptions,
} from './strategies/plan-and-solve.js';
export {
  createReflectionStrategy,
  reflectionStrategy,
  frameworkCritiqueSchema,
  type FrameworkCritique,
  type ReflectionStrategyOptions,
} from './strategies/reflection.js';

// plugins
export {
  createLoggerPlugin,
  formatLogEntry,
  summarizeEvent,
  type LoggerPlugin,
  type LoggerPluginOptions,
  type LogEntry,
  type LogLevel,
} from './plugins/logger.js';
export { createBudgetGuardPlugin, type BudgetGuardOptions } from './plugins/budget-guard.js';
export {
  createApprovalGatePlugin,
  type ApprovalGateOptions,
  type ApprovalInfo,
} from './plugins/approval-gate.js';

// patterns (3.1)
export {
  createStateGraph,
  type StateGraph,
  type CompiledStateGraph,
  type StateGraphOptions,
} from './patterns/state-graph.js';
export { runRolePlay, type RolePlayRole, type RolePlayOptions } from './patterns/role-play.js';
export { runHandoffLoop, type HandoffAgent, type HandoffOptions } from './patterns/handoff.js';

// CLI 演示：仅在作为脚本直接运行时生效，import 本模块零副作用
import { isDirectRun } from './cli/entry.js';
import { runDemo } from './cli/demo.js';

if (isDirectRun(process.argv[1], import.meta.url)) {
  const mode = process.argv.slice(2).find((arg) => !arg.startsWith('-'));
  await runDemo(mode === 'live' ? 'live' : 'offline');
}
