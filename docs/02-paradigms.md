---
title: 本章导读与学习地图
---

# 第二部分：经典智能体范式

> 对应 Hello-Agents **第四章 智能体经典范式构建**、**第五章 基于低代码平台的智能体搭建**。
> 骨架沿用原书（4.1 工具 → 4.2 ReAct → 4.3 Plan-and-Solve → 4.4 Reflection → 小结），
> 但把正则解析、`Finish[答案]` 文本协议等过渡方案替换为**原生 Function Calling + Zod**，
> 并补齐原书没有的停止条件、token 计量、中止信号与离线单测。
> 第五章的平台操作无法在 TS 仓库复刻，沉淀为「平台 vs 手写 harness」的对照分析（2.5）。

::: info 内容基线
本手册的表述与示例校准于 **2026 年 12 月**。

- 之后若有协议版本或产品形态变化，**以官方文档为准**；
- 正文只在引用规范版本时标注日期，不再逐节强调年份；
- 读旧文章时先看它引用的规范日期，没有日期的描述基本可以跳过。
:::

<figure class="sh-art sh-art--lift">
  <img src="/images/art/ch02-hero.jpg" alt="蓝图表面并列的三座发光几何雕塑：蓝色螺旋循环、青绿色阶梯路径与紫色镜像双环" loading="lazy" />
  <figcaption>三种经典范式的空间隐喻：边想边做的循环（ReAct）、先拆后解的阶梯（Plan-and-Solve）、镜像审视的双环（Reflection）。</figcaption>
</figure>

## 这一章要回答的 5 个问题

1. ReAct、Plan-and-Solve、Reflection 在「控制流光谱」上差在哪？什么任务选什么？
2. 为什么原生 Function Calling 淘汰了正则解析 + Finish 文本协议？
3. Agent 循环为什么至少要三道停止条件？「无进展检测」凭什么比轮数上限更重要？
4. 「计划」和「评审意见」如何从自由文本变成 Zod 校验的结构化数据？
5. 低代码平台（Coze / Dify / FastGPT / n8n）到底替你封装了手写 harness 的哪几层？

## 学习地图

| # | 小节 | 你会得到什么 | 对应原书 |
| :-- | :--- | :--- | :--- |
| 2.1 | [范式总览与统一基座](/02-paradigms/2.1-paradigm-foundations) | 控制流光谱、统一事件契约、安全计算器、首批离线单测 | 4.1 |
| 2.2 | [ReAct：想与做交替](/02-paradigms/2.2-react) | 原生 tool_calls 推理循环、三道停止条件、真实轨迹与成本账 | 4.2 |
| 2.3 | [Plan-and-Solve：先规划后执行](/02-paradigms/2.3-plan-and-solve) | Zod 校验的结构化计划、reasoning 规划 + fast 执行 | 4.3 |
| 2.4 | [Reflection：生成-评审-修正](/02-paradigms/2.4-reflection) | 结构化 Critique、轨迹记忆、成本收益分析 | 4.4 |
| 2.5 | [范式选型与低代码对照](/02-paradigms/2.5-selection-and-lowcode) | 决策表、组合模式、平台封装层次分析 | 第五章 |
| 2.6 | [小结与自测](/02-paradigms/2.6-summary) | 知识地图 + 12 道自测 + 综合练习 | 4.5、习题 |

## 三条阅读约定

::: tip 约定一：代码只在本仓库的 learning/ 里
文档里的代码片段都能在 `learning/02-paradigms/src/` 找到对应实现。
`pnpm run dev:02 tools` 离线复现工具体系；`pnpm run dev:02` 实测 ReAct（消耗 token）。
:::

::: tip 约定二：不绑定模型型号，只谈角色路由
正文用 `resolveModel('fast')` / `resolveModel('reasoning')` 描述**能力角色**：
高频工具调用走 fast，规划与评审走 reasoning。型号会换代，角色分工不会。
:::

::: tip 约定三：每个范式都带离线单测
循环逻辑通过可注入的 `CompleteFn` 用脚本化假 LLM 验证，`pnpm run test` 不花一分钱 token。
真实模型只在 CLI 演示与你的主动实验里出场。
:::

## 前置准备

```bash
# 1. 安装依赖并配置模型（第一章已完成可跳过）
pnpm install
cp .env.example .env   # 填入你的 OPENAI_API_KEY

# 2. 离线验证（不消耗 token）
pnpm run dev:02 tools
pnpm run test

# 3. 实测 ReAct（消耗 token）
pnpm run dev:02
```

## 学完你应该能

- [ ] 画出 ReAct / Plan-and-Solve / Reflection 的控制流差异，并为给定任务选型
- [ ] 说清「没有 tool_calls 就是最终答案」为什么优于 Finish 文本协议
- [ ] 给任何 Agent 循环补上三道停止条件，并解释无进展检测的指纹怎么算
- [ ] 用 Zod 把计划、评审意见变成结构化数据，而不是解析自由文本
- [ ] 用注入假 LLM 的方式为 Agent 循环写离线单测
- [ ] 判断一个需求该手写 harness 还是上低代码平台
