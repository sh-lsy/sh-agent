---
title: 本章导读与学习地图
---

# 第四部分：高级知识扩展与基础设施

> 对应 Hello-Agents **第八章 记忆与检索**、**第九章 上下文工程**、**第十章 智能体通信协议（MCP / A2A）**、**第十一章 Agentic-RL**、**第十二章 智能体性能评估**。
>
> 第三章我们用组合式微内核搭出了可扩展的 `createAgent` 骨架，但它还只是「短记忆、孤立工具、靠肉眼验收」的原型机。第四章补齐把原型变成生产系统的四块基础设施：
> 1. **记忆与检索（4.1）**：把原书依赖外部 Docker 的 Qdrant + Neo4j 重构为零外部服务依赖的纯 TypeScript 混合向量库（余弦相似度 + 关键词 + 时间衰减），并将 `search_memory` / `save_memory` 封装为 Agent 自主调用的工具（Agentic RAG）；
> 2. **上下文工程（4.2）**：落地原书 GSSC（Gather / Select / Structure / Compress）流水线，使用 `js-tiktoken` 做精确 Token 预算裁剪（严格保住 `tool_call` 与 `tool` 成对结构）、超长工具输出截断与结构化笔记；
> 3. **通信协议（4.3 ~ 4.4）**：用 `@modelcontextprotocol/sdk` 实现标准 MCP Server / Client 并通过适配器无缝接入第三章微内核，同时横向拆解 A2A v1.0（Agent Card 发现与异步任务委派）如何与 MCP 形成「对内接工具、对外接智能体」的互补；
> 4. **轨迹、奖励与评估（4.5）**：避开 PyTorch / GPU 训练门槛，把原书第十一章（Agentic-RL）最核心的「执行轨迹（Trajectory）+ 可验证奖励函数（Reward）」直觉融入第十二章自动化评估体系，用纯 TypeScript 跑通可复现的离线基准评测。

::: info 内容基线
本手册的表述与示例校准于 **2026 年 12 月**。

- 之后若有 SDK API 或协议规范版本变化，**以官方文档为准**；
- 正文只在引用规范版本（如 `MCP 2025-11-25` / `MCP 2026-07-28`、`A2A v1.0.1`）或架构变更事件时标注时间，不再逐节重复年份；
- 本章所有核心逻辑均支持零外部数据库、零 API Key 的离线 Vitest 单测复现。
:::

<figure class="sh-art sh-art--lift">
  <img src="/images/art/ch04-hero.jpg" alt="等距视角下的 Agent 基础设施蓝图：中央微内核四周由四座发光模块支撑——左上记忆向量库、右上上下文预算漏斗、右下 MCP 与 A2A 通信枢纽、左下轨迹与自动化评估仪表盘" loading="lazy" />
  <figcaption>生产级 Agent 基础设施的四大支柱：<strong>左上</strong>记忆与混合检索、<strong>右上</strong>上下文预算与压缩、<strong>右下</strong> MCP / A2A 标准化通信协议、<strong>左下</strong>轨迹采集与可验证评估闭环。</figcaption>
</figure>

## 这一章要回答的 5 个问题

1. 为什么简单的消息数组滑窗不够用？如何不依赖重型数据库，用纯 TypeScript 实现可解释的长期记忆与 Agentic RAG？
2. 当多轮对话、检索文档和工具返回把上下文塞爆时，如何按 Token 预算安全裁剪，同时绝不破坏 `tool_call` 与 `tool` 的配对结构？
3. MCP（Model Context Protocol）为什么被称为「AI 时代的 USB-C」？如何把标准 MCP Server 暴露的工具无缝挂进第三章的 `createAgent` 微内核？
4. 有了 MCP 之后，为什么还需要 A2A（Agent2Agent）？它们各自负责哪一层边界？
5. 怎么用数据而不是「凭感觉试两句」衡量 Agent 改得好不好？Agentic-RL 的可验证奖励函数为什么和自动化评估同源？

## 学习地图

| # | 小节 | 你会得到什么 | 对应原书 |
| :-- | :--- | :--- | :--- |
| 4.1 | [记忆系统与 Agentic RAG](/04-infrastructure/4.1-memory-and-rag) | 认知记忆四分类、纯 TS 混合向量库（余弦 + 关键词 + 时间衰减）、文档切片与记忆工具化 | 第八章 |
| 4.2 | [上下文工程与 Token 预算](/04-infrastructure/4.2-context-engineering) | GSSC 流水线、`js-tiktoken` 预算裁剪（护航 tool_call 配对）、工具输出截断器与结构化笔记 | 第九章 |
| 4.3 | [MCP 协议实战：标准化工具生态](/04-infrastructure/4.3-mcp-protocol) | 标准 MCP Server / Client、`InMemoryTransport` 离线测试、微内核工具适配器与 `MCP 2026-07-28` 演进 | 第十章（上） |
| 4.4 | [A2A v1.0 与智能体通信全景](/04-infrastructure/4.4-a2a-and-protocols) | MCP vs A2A vs ANP 边界对照、Agent Card 能力发现与异步 Task 委派路由演示 | 第十章（下） |
| 4.5 | [轨迹、奖励与自动化评估](/04-infrastructure/4.5-trajectory-reward-eval) | Agentic-RL 核心直觉、`TrajectoryRecorder` 插件、可验证奖励组合器与离线批量基准评测 | 第十一、十二章 |
| 4.6 | [小结与自测](/04-infrastructure/4.6-summary) | 基础设施全景对照 + 12 道自测 + 综合练习 | 习题与复盘 |

## 三条阅读约定

::: tip 约定一：契约先行，无缝挂载第三章微内核
本章所有共享类型集中定义在 `learning/04-infrastructure/src/types.ts`（纯类型导出，零运行时依赖）。`InfraEvent` 向上兼容 `FrameworkEvent`，记忆、上下文裁剪、MCP 工具与轨迹采集分别对接第三章预留的 `MemoryStore`、`ExecutableTool` 与 `AgentPlugin` 插槽。
:::

::: tip 约定二：离线优先，不强绑 Docker 与云服务
原书第八章需要启动 Qdrant 与 Neo4j 容器，第十一章需要 GPU 环境。本章先用纯 TypeScript 内存实现讲透核心数据结构与算法，同时抽象 `Embedder`、`McpClientAdapter` 等接口，生产环境可平滑替换为 OpenAI Embeddings、pgvector、Qdrant 或远程 Streamable HTTP MCP 服务。
:::

::: tip 约定三：双模验证，可观测可复现
所有核心模块均配备 100% 离线 Vitest 单元测试，`pnpm run test` 零费用运行；同时提供 `pnpm run dev:04` 终端综合演示与文档站 `InfraLab` 双模实验台，既可离线回放每一步指标变化，也可填入 Key 实时调用真实模型。
:::

## 前置准备

```bash
# 1. 确认依赖与类型检查通过
pnpm install
pnpm run typecheck

# 2. 运行全部离线单测（含第四章记忆/上下文/MCP/A2A/评估测试）
pnpm run test

# 3. 运行第四章 CLI 综合演示（纯离线仿真，零网络请求、零 API Key）
pnpm run dev:04
```

## 学完你应该能

- [ ] 用纯 TypeScript 构建支持语义 + 关键词混合检索与时间衰减的长期记忆库，并封装为 Agentic RAG 工具
- [ ] 设计基于 `js-tiktoken` 的 Token 预算裁剪器与超长工具输出截断器，在不破坏工具调用链的前提下控制上下文成本
- [ ] 基于 `@modelcontextprotocol/sdk` 编写标准 MCP Server / Client，并将 MCP 工具适配进自定义 Agent 微内核
- [ ] 清晰区分 MCP 与 A2A v1.0 的职责边界，并实现基于 Agent Card 的轻量跨智能体任务路由
- [ ] 通过 `TrajectoryRecorder` 采集执行轨迹，用可验证奖励函数与 `runEvalSuite` / `formatEvalReport` 量化对比不同策略或提示词的改动效果
