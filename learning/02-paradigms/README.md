# 第二部分：智能体经典范式构建 (02-Paradigms)

> 对应 Hello-Agents 教程：**第四章 智能体经典范式构建**、**第五章 基于低代码平台的智能体搭建**。
> 参考 Python 源码目录：[`references/hello-agents/code/chapter4/`](../../references/hello-agents/code/chapter4/)（只读对照）
> 学习手册：[`docs/02-paradigms.md`](../../docs/02-paradigms.md) 导读 + `docs/02-paradigms/` 子页。

---

## 1. 核心智能体范式解析

1. **ReAct (Reasoning + Acting)**：`Thought → Action → Observation` 交替迭代，控制流每轮都在模型手里；
2. **Plan-and-Solve**：Planner 先生成全局计划，Executor 逐项执行并累积上下文，适合步骤相对确定的任务；
3. **Reflection**：Generator 生成 → Evaluator 结构化评审 → 按反馈修正，适合有明确验收标准的高精度输出。

三者不是互斥选项，而是「何时想、谁来查」的组合（详见手册 2.1 控制流光谱）。

## 2. Python 原作与 TypeScript 实现映射对照

| 教程 Python 文件 (`chapter4/`) | TypeScript 实现文件 | 核心技术差异与 TS 优势 |
| :--- | :--- | :--- |
| `tools.py` | `src/tools.ts` + `src/expression.ts` | dict 参数 → **Zod** 单一真理源；`Function()` 动态执行 → 手写安全解析器；错误可读化回灌 |
| `llm_client.py` | 复用 `@fundamentals/llm-client.js` + `src/complete.ts` | 统一异步客户端 + `resolveModel('fast' \| 'reasoning')` 角色路由；`CompleteFn` 可注入 |
| `ReAct.py` | `src/react-agent.ts` | **正则 + Finish 文本协议 → 原生 Function Calling**（没有 tool_calls 即最终答案）；AsyncGenerator 事件流；三道停止条件；可注入 `CompleteFn` 离线单测 |
| `Plan_and_solve.py` | `src/plan-and-solve.ts` + `src/structured.ts` | ` ```python ` 代码块 + ast.literal_eval → **Zod 校验的结构化计划**（校验失败回灌重试）；reasoning 规划 + fast 执行；ParadigmEvent 事件超集 |
| `Reflection.py` | `src/reflection-agent.ts` | 「无需改进」子串匹配 → **结构化 Critique**（passed / issues / suggestions + 跨字段不变量）；类型化轨迹记忆；generator=fast / critic=reasoning |

事件契约统一复用 `@fundamentals/events.js`（`src/types.ts` 为纯类型 re-export + `ParadigmEvent` 超集，浏览器可安全引入）。

## 3. 本地代码结构

```text
learning/02-paradigms/
├── README.md
└── src/
    ├── types.ts               # 纯类型契约：统一事件 re-export + ParadigmEvent 超集 + 工具接口
    ├── complete.ts            # 共享 LLM 调用：LLMRequest / CompleteFn / 默认实现
    ├── expression.ts          # 安全数学表达式求值器（递归下降，无动态执行）
    ├── tools.ts               # defineTool + 计算器 / 模拟天气（防御性执行）
    ├── structured.ts          # 通用结构化输出：Zod 校验 + 错误回灌重试
    ├── react-agent.ts         # ReAct 推理循环（AsyncGenerator<AgentEvent>）
    ├── plan-and-solve.ts      # Plan-and-Solve：规划 → 逐项执行
    ├── reflection-agent.ts    # Reflection：生成 → 评审 → 修正闭环
    ├── cli-render.ts          # 终端事件渲染器（与 SSE 适配器消费同一份流）
    ├── index.ts               # dev:02 入口：react（默认）/ plan / tools
    ├── expression.test.ts     # 离线单测：求值器
    ├── tools.test.ts          # 离线单测：defineTool 防御性执行
    ├── react-agent.test.ts    # 离线单测：假 LLM 驱动 ReAct 循环
    ├── structured.test.ts     # 离线单测：结构化输出重试
    ├── plan-and-solve.test.ts # 离线单测：计划执行全链路
    └── reflection.test.ts     # 离线单测：生成-评审-修正闭环
```

## 4. 运行与验证

```bash
pnpm run dev:02          # ReAct 实测（消耗 token）
pnpm run dev:02 plan     # Plan-and-Solve 实测（消耗 token）
pnpm run dev:02 reflection # Reflection 实测（消耗 token）
pnpm run dev:02 tools    # 工具体系离线验证（不消耗 token）
pnpm run test            # 全部离线单测（假 LLM，不消耗 token）
pnpm run typecheck       # 类型检查
```

## 5. 学习进度

- [x] 2.1 范式总览与统一基座（事件契约统一 / 安全计算器 / 首批单测）
- [x] 2.2 ReAct 实现与实测（含真实轨迹与成本账）
- [x] 2.3 Plan-and-Solve（结构化计划 + 角色路由 + 离线单测）
- [x] 2.4 Reflection（结构化 Critique + 类型化轨迹 + 离线单测）
- [x] 2.5 范式选型与低代码平台对照（原版第五章）
- [x] 2.6 小结与自测（12 道 QuizCard + 综合练习）
