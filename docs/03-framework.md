---
title: 本章导读与学习地图
---

# 第三部分：自研轻量级 TS Agent 框架

> 对应 Hello-Agents **第六章 框架开发实践**、**第七章 构建你的 Agent 框架**。
> 原书第六章逐个演示了 AutoGen / AgentScope / CAMEL / LangGraph 等 Python 框架，第七章则以类继承体系搭建了 `HelloAgents` 框架。
> 本章保留这两章的完整知识主线，但做两处面向现代前端与 TypeScript 工程的重构：
> 1. **第六章提炼为编排原语全景（3.1）**：不强绑易过时的第三方重型 SDK，而是拆解对话群聊、状态图、双角色协作、工具移交（Handoffs）四种本质原语，并用零依赖 TypeScript 演示看穿底层机制；
> 2. **第七章升级为组合式微内核（3.2 ~ 3.5）**：契合 Vue 3 / Vite 插件心智，用 `createAgent` + `Strategy` 策略插槽 + `Plugin` 生命周期钩子 + `ToolRegistry` + `MemoryStore` 替代深层类继承，无缝复用前两章的客户端、工具定义与事件流。

::: info 内容基线
本手册的表述与示例校准于 **2026 年 12 月**。

- 之后若有框架 API 或协议版本变化，**以官方文档为准**；
- 正文只在引用规范版本或架构变更事件时标注时间，不再逐节强调年份；
- 本章所有核心逻辑均保持零重型外部框架依赖，离线单测可直接复现。
:::

<figure class="sh-art sh-art--lift">
  <img src="/images/art/ch03-hero.jpg" alt="蓝图表面居中悬浮的发光六边形微内核，四侧分别接入左上蓝色插件生命周期环、右上青绿色策略芯片、右下紫色并行工具管线与左下琥珀色记忆堆叠" loading="lazy" />
  <figcaption>组合式 Agent 微内核的空间隐喻：中央内核保持极简，<strong>左上</strong>蓝色插件生命周期环、<strong>右上</strong>青绿色可插拔策略、<strong>右下</strong>紫色并行工具管线与<strong>左下</strong>琥珀色会话记忆沿标准契约接入。</figcaption>
</figure>

## 这一章要回答的 5 个问题

1. 主流 Agent 框架层出不穷，剥掉外层封装后，它们在底层到底对应哪几种「编排原语」？
2. 同样写一个 Agent 框架，为什么在 TypeScript 中「微内核 + 生命周期插件 + 策略插槽」比深层类继承更好扩展、更好测试？
3. 当工具从 2 个涨到 20 个，甚至需要并发调用与超时兜底时，`ToolRegistry` 执行管线应该怎么设计？
4. 如何用同一套微内核统一承载 Simple、ReAct、Plan-and-Solve、Reflection 四种范式，并为下一章的记忆/RAG 与上下文工程预留插槽？
5. 日志追踪、Token 预算熔断、高危工具人工审批这些横切需求，如何在不改核心循环的前提下通过插件组合落地？

## 学习地图

| # | 小节 | 你会得到什么 | 对应原书 |
| :-- | :--- | :--- | :--- |
| 3.1 | [从手写脚本到框架：主流编排原语全景](/03-framework/3.1-orchestration-primitives) | 对话群聊 / 状态图 / 双角色协作 / Handoffs 四原语对照 + 零依赖 TS 演示 | 第六章 |
| 3.2 | [微内核与组合式架构](/03-framework/3.2-microkernel-and-plugins) | `createAgent`、事件契约扩展、Plugin 生命周期钩子与受控 `StrategyRuntime` | 7.1 ~ 7.3 |
| 3.3 | [工具注册表与执行管线](/03-framework/3.3-tool-registry-pipeline) | `ToolRegistry` 动态注册、超时控制、受限并发批量调度与防御性兜底 | 7.5 |
| 3.4 | [会话记忆与范式框架化](/03-framework/3.4-memory-and-strategies) | `MemoryStore` 滑窗抽象 + Simple / ReAct / Plan-Solve / Reflection 策略插件化 | 7.4 |
| 3.5 | [插件组合实战与选型指南](/03-framework/3.5-plugins-and-selection) | 日志 / 预算守卫 / 人工审批三插件联调 + 自研微内核 vs 主流框架决策表 | 6.6、7.5.4 |
| 3.6 | [小结与自测](/03-framework/3.6-summary) | 框架架构全景图 + 12 道自测 + 综合练习 | 7.6、习题 |

## 三条阅读约定

::: tip 约定一：契约先行，前后端零依赖共享
本章所有共享类型集中定义在 `learning/03-framework/src/types.ts`（纯类型导出，零运行时依赖），`FrameworkEvent` 以超集向上兼容前两章的 `AgentEvent` / `ParadigmEvent`，终端 CLI 与文档站交互组件消费同一份事件流。
:::

::: tip 约定二：复用前两章资产，不做无意义重写
模型路由沿用 `@fundamentals/llm-client.js` 的 `resolveModel('fast' | 'reasoning')`，工具定义沿用 `@paradigms/tools.js` 的 `defineTool`，推理策略封装前两章已验证的控制流思路。框架的价值在于**收拢横切关注点**，而不是推倒重来。
:::

::: tip 约定三：核心机制 100% 离线可测
框架内核、插件拦截、工具超时/并发、编排原语全部通过可注入的 `CompleteFn` 与脚本化假 LLM 完成 Vitest 离线单测，`pnpm run test` 不花一分钱 token；真实模型调用仅保留在 `pnpm run dev:03` 与交互实验台的实时模式中。
:::

## 前置准备

```bash
# 1. 确认依赖与类型检查通过
pnpm install
pnpm run typecheck

# 2. 运行全部离线单测（含第三章微内核、插件、工具管线与编排原语测试）
pnpm run test

# 3. 运行第三章 CLI 演示（默认离线仿真，传 live 参数走真实 API）
pnpm run dev:03
```

## 学完你应该能

- [ ] 把任意主流 Agent 框架拆解为对应的编排原语，说清它们的适用场景与边界
- [ ] 用 `createAgent` + `AgentPlugin` + `AgentStrategy` 搭建可扩展的组合式 Agent 微内核
- [ ] 设计带超时控制、并发上限与异常兜底的 `ToolRegistry` 执行管线
- [ ] 通过 `MemoryStore` 抽象解耦多轮会话状态，为后续 RAG 与上下文裁剪留出扩展点
- [ ] 编写日志、Token 预算熔断、高危工具审批等横切插件，而不侵入推理策略核心代码
- [ ] 结合团队与业务复杂度，判断何时使用自研轻量内核、何时引入成熟编排框架
