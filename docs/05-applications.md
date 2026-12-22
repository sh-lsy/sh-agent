---
title: 本章导读与学习地图
---

# 第五部分：综合实战与毕业设计

> 对应 Hello-Agents **第十三章 智能旅行助手**、**第十四章 自动化深度研究智能体**、**第十五章 构建赛博小镇**、**第十六章 毕业设计**。
>
> 前四章分别解决了「Agent 是什么」「经典范式怎么跑」「怎么搭一个可扩展的微内核」「怎么把原型变成生产系统」。
> 第五章不再引入新的抽象层，而是把已有的基础设施组装成三个可运行的完整应用，再给出一个最小生产级起步包：
> 用状态图做约束自修正的旅行规划，用上下文隔离与独立核查做深度研究，用向量记忆与 A2A 做多智能体社会模拟，最后把工程纪律收拢成上线前的检查清单与选型地图。

::: info 内容基线
本手册的表述与示例校准于 **2026 年 12 月**。

- 之后若有 SDK API、框架生态或协议规范变化，**以官方文档为准**；
- 正文只在引用规范版本（如 `MCP 2026-07-28`、`A2A v1.0`）或架构变更事件时标注时间，不再逐节重复年份；
- 本章所有核心逻辑均支持零外部数据库、零 API Key 的离线 Vitest 单测复现；`live` 模式只替换外部天气、检索与模型服务，异常时自动优雅降级。
:::

<figure class="sh-art sh-art--lift">
  <img src="/images/art/ch05-hero.jpg" alt="等距视角下的 Agent 综合实战蓝图：左侧状态图节点连接旅行路线，中部隔离的 Worker 舱室向主控回传结构化笔记，右侧赛博小镇的街区、居民与 A2A 通信连线构成社会模拟，底部是一条从原型通向生产起步包的发光路径" loading="lazy" />
  <figcaption>第五章的三条实战主线与一个落点：<strong>左</strong>状态图编排与约束自修正的智能旅行助手、<strong>中</strong>上下文隔离与独立核查的自动化深度研究、<strong>右</strong>向量记忆流与 A2A 驱动的赛博小镇，最终汇入<strong>底部</strong>可复制改造的生产级起步包。</figcaption>
</figure>

## 这一章要回答的 5 个问题

1. 已经拥有状态图、工具注册表与评估体系，怎样把多个工具调用编排成一个「能规划、能打分、超预算能自修正」的真实项目？
2. 当深度研究需要并发拆解、检索并阅读大量来源时，如何阻止原始网页把主控上下文撑爆，并避免生成者「自说自话」地验收自己？
3. 多个 Agent 共享同一个世界时，怎样让居民记住经历过的事、在相遇时彼此对话、并按周期把经历沉淀成更高层的反思？
4. 从零写第一个生产级 Agent，最小骨架到底需要哪几块？怎样只改两行配置就跑通自己的业务场景？
5. 主流 TypeScript Agent 框架与协议该如何取舍？上线前必须守住哪些工程红线？

## 学习地图

| # | 小节 | 你会得到什么 | 对应原书 |
| :-- | :--- | :--- | :--- |
| 5.1 | [智能旅行助手：状态图编排与约束自修正](/05-applications/5.1-travel-assistant) | `createStateGraph` 四节点闭环、结构化行程契约、Open-Meteo 适配与降级、4 维可验证奖励与超预算降本修订 | 第十三章 |
| 5.2 | [自动化深度研究：上下文隔离与独立核查](/05-applications/5.2-deep-research) | Orchestrator-Worker 扇出隔离、NoteStore 结构化笔记、Maker-Checker 独立核查、四重硬上限与 Wikipedia 降级 | 第十四章 |
| 5.3 | [赛博小镇：向量记忆流与 A2A 社会模拟](/05-applications/5.3-cyber-town) | Generative Agents 认知循环、6 地点 4 居民建模、Top-3 记忆检索与周期反思、A2A Agent Card 委派对话 | 第十五章 |
| 5.4 | [你的第一个实战项目起步包与生产选型](/05-applications/5.4-starter-and-ecosystem) | 生产级最小骨架、复制改两行跑通流程、TS 主流框架与协议选型速查表、上线前 5 步避坑清单与周末选题 | 第十六章 |
| 5.5 | [全书收官总结与综合自测](/05-applications/5.5-summary) | 五章知识全景对照表、12 道综合自测题、3 道进阶动手题与下一步工程实践方向 | 结业复盘 |

## 三条阅读约定

::: tip 约定一：契约先行，前端与终端消费同一份事件方言
本章所有共享类型集中在 `learning/05-applications/src/types.ts`（纯类型模块，零运行时依赖）。`AppEvent` 是 `InfraEvent`、`TravelEvent`、`ResearchEvent`、`TownEvent` 的超集；三个应用的 `AsyncGenerator` 事件流既能直接打印到 CLI，也能被 VitePress 的可视实验台 100% 复用。
:::

::: tip 约定二：离线优先，Live 只替换外部依赖
默认 `offline` 模式零网络请求、零 API Key：旅行助手使用内置城市数据与兜底天气，深度研究检索内置语料库，赛博小镇使用脚本化对话与模型，起步包使用确定性脚本模型。切到 `live` 后才接入 Open-Meteo、Wikipedia 与真实大模型；任何外部失败都会降级并留下原因说明，而不是让流程崩溃。
:::

::: tip 约定三：复用而不是重写，每节先标清资产出处
本章不自造框架，只把前三章与第四章的模块接起来：`createStateGraph`、`ExecutableTool` / `createToolRegistry`、`NoteStore` / `truncateToolOutput` / `trimMessagesByBudget` / `createTokenCounter`、`createVectorMemoryStore` / `createHashEmbedder`、`createA2ARouter`、`createContextGuardPlugin` 与 `trajectoryFromEvents`。每节开头都会说明复用了哪些模块，以及真实项目为什么必须这样组合。
:::

## 前置准备

```bash
# 1. 安装依赖并确认类型检查通过
pnpm install
pnpm run typecheck

# 2. 运行全部离线单测（含第五章旅行/研究/小镇/起步包测试）
pnpm run test

# 3. 运行第五章 CLI 综合演示：默认离线，传 live 接入真实模型与免费 API
pnpm run dev:05
pnpm run dev:05 -- live
```

::: tip 关于 `live` 模式
`live` 模式读取仓库根目录的 `.env` 模型配置，并启用免费免 Key 的 Open-Meteo 天气与中文 Wikipedia 检索。未配置模型时会自动回退到离线演示；天气或检索失败时只降级对应数据源，不影响其余流程。
:::

## 学完你应该能

- [ ] 用 `createStateGraph` 把工具收集、确定性规划、可验证评估与条件修订编排成一个有界闭环，并能解释为什么自动修订必须设置次数上限
- [ ] 把外部天气服务封装成带超时、Zod 参数校验与优雅降级的可复用适配器，并用确定性兜底数据保证离线可测
- [ ] 用 Orchestrator-Worker 做上下文隔离，只让结构化笔记与来源 ID 进入主控，并说清四重硬上限各自防住什么失控
- [ ] 设计一个独立于生成过程的 Maker-Checker 核查器，给出断言状态、置信度与可回查的证据片段
- [ ] 用向量记忆流、A2A Agent Card 与周期反思搭出一个小型多智能体社会模拟，并解释记忆类型、重要度与时间衰减的作用
- [ ] 基于 `createAgent` + `createToolRegistry` + `createContextGuardPlugin` + `trajectoryFromEvents` 复制改造出自己的最小生产级 Agent，并完成上线前五项检查
