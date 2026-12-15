# 第三部分：自研轻量级 TS Agent 框架 (03-Framework)

> 对应 Hello-Agents 教程：**第六章 框架开发实践**、**第七章 构建你的 Agent 框架**。
> 参考 Python 源码目录：[`references/hello-agents/code/chapter6/`](../../references/hello-agents/code/chapter6/) 与 [`references/hello-agents/code/chapter7/`](../../references/hello-agents/code/chapter7/)

---

## 1. 为什么需要自研 Agent 微内核？

在第二部分实现 ReAct、Plan-and-Solve、Reflection 后，多个范式之间会出现大量重复的横切逻辑：
* 模型调用前后的日志、耗时统计、Token 预算守卫与统一路由；
* 工具的动态注册、并发批量执行、单次超时控制与高危操作审批拦截；
* 多轮会话历史的统一管理（以及为第四章 RAG / 上下文裁剪预留抽象接口）；
* 同一套框架同时承载不同推理策略（Simple / ReAct / Plan-and-Solve / Reflection）。

因此，第三章的目标是用 **TypeScript 组合式架构（Composition over Inheritance）**，抽象出一套轻量、类型安全、100% 离线可测的自研 Agent 微内核。

---

## 2. 微内核架构一览

```text
┌──────────────────────────────────────────────────────────────────────┐
│                        createAgent(options)                          │
│                  对外暴露 run() / collect() / use()                   │
└───────────────────────────────┬──────────────────────────────────────┘
                                │
        ┌───────────────────────┼───────────────────────┐
        ▼                       ▼                       ▼
┌───────────────┐       ┌───────────────┐       ┌───────────────┐
│ AgentPlugin[] │       │ AgentStrategy │       │  MemoryStore  │
│  beforeModel  │◄─────►│  simple /     │◄─────►│ InMemoryStore │
│  beforeTool   │  受控  │  react /      │       │  (滑窗抽象)    │
│  afterTool    │Runtime│  plan-solve / │       └───────────────┘
│  onError      │       │  reflection   │
└───────────────┘       └───────┬───────┘
                                │
                        ┌───────▼───────┐
                        │ ToolRegistry  │
                        │ 注册 / 超时 /  │
                        │ 并发管线 / 兜底 │
                        └───────────────┘
```

---

## 3. 目录结构

```text
learning/03-framework/
├── README.md                       # 本说明文档
└── src/
    ├── types.ts                    # 纯类型契约（零运行时依赖，含 FrameworkEvent）
    ├── patterns/                   # 3.1 零依赖编排原语（StateGraph / 双角色协作 / Handoffs）
    │   ├── state-graph.ts
    │   ├── role-play.ts
    │   └── handoff.ts
    ├── memory/                     # 3.4 会话记忆抽象与滑窗内存实现
    │   └── in-memory-store.ts
    ├── tools/                      # 3.3 工具注册表与并发/超时执行管线
    │   └── tool-registry.ts
    ├── core/                       # 3.2 微内核引擎与插件运行时调度
    │   └── create-agent.ts
    ├── strategies/                 # 3.4 四种范式策略插槽
    │   ├── simple.ts
    │   ├── react.ts
    │   ├── plan-and-solve.ts
    │   └── reflection.ts
    ├── plugins/                    # 3.5 横切插件库（日志 / 预算守卫 / 审批拦截）
    │   ├── logger.ts
    │   ├── budget-guard.ts
    │   └── approval-gate.ts
    ├── index.ts                    # 框架统一导出 + CLI 演示入口
    └── *.test.ts                   # 全套 Vitest 离线单测
```

---

## 4. 运行与验证

```bash
# 类型检查
pnpm run typecheck

# 离线单元测试（零 token 消耗）
pnpm run test

# 运行第三章 CLI 演示
pnpm run dev:03
```
