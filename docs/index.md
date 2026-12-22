---
layout: home

hero:
  name: "sh-agent"
  text: "前端开发者的 Agent 系统学习手册"
  tagline: "基于 Datawhale Hello-Agents 教程的 TypeScript 实践与工程重构"
  image:
    src: /images/art/hero-loop.png
    alt: 智能体循环：模型在环中反复推理与行动
    width: 694
    height: 687
  actions:
    - theme: brand
      text: 开始学习 🚀
      link: /01-fundamentals
    - theme: alt
      text: 查看经典范式 (ReAct)
      link: /02-paradigms
    - theme: alt
      text: 查看官方原版参考 📖
      link: http://localhost:3000

features:
  - title: 🎨 前端工程师视角
    details: 面向 Vue 3 / 前端开发者，打破 Python 生态垄断，从状态驱动到 Agent 循环驱动，彻底理解 AI 大脑与工具协同本质。
  - title: 🛡️ TypeScript 严格类型
    details: 使用 ESM 模块标准，结合 Zod 实现 100% 强类型工具调用参数校验与结构化输出，告别 Python 松散字典。
  - title: 📖 双版本文档同屏对照
    details: 支持同时启动官方 Hello-Agents 原版教程（Docsify 3000 端口）与自主实战手册（VitePress 5173 端口），对照学习更高效。
  - title: 🔒 密钥防泄漏安全机制
    details: 内置 Git Pre-Commit 正则扫描拦截器，杜绝 API Key 与私密配置误提交至 GitHub 公开仓库。
---

## 🗺️ 学习进展与核心模块

| 章节模块 | 原著内容对照 | 实践与 TS 重构重点 | 状态 |
| :--- | :--- | :--- | :--- |
| **01. 基础认知** | Hello-Agents Ch 1（骨架对齐 + 现代实践补注） | 7 节子页 + 可回放 Agent Loop 实验台、协议栈、PEAS、12 题自测；侧栏折叠 / 大屏宽版心 | 🟢 已完成 |
| **🎬 配套视频·第01集** | 1.1 什么是智能体（视频化重构） | Act 1–3 全集按 v4 3D 运镜 × 1.2s 刀光斩击 × 龙安灵心终版完成合片归档（`332.1s` / `54.96 MB`，`video/archive/ep01/ep01_final.mp4`） | 🟢 已完成 |
| **🎬 配套视频·第02集** | 1.2 三类分类维度与双系统 | 千问 `longanlingxin_v3.1` 全集终版已成片归档（`ep02_final.mp4`，`457.9s` / `52.8 MB`） | 🟢 已完成 |
| **02. 经典范式** | Hello-Agents Ch 4~5 | ReAct / Plan-and-Solve / Reflection 三范式 + 5 个交互图解 + 双模实验台 + 12 道自测；51 条离线单测 | 🟢 已完成 |
| **03. 自研框架** | Hello-Agents Ch 6~7 | 组合式 Agent 微内核（7 钩子插件 / ToolRegistry / MemoryStore / 四策略插槽）+ 6 个交互图解 + 双模 FrameworkLab + 4 张插图 + 12 道自测；113 条新增离线单测 | 🟢 已完成 |
| **04. 基础设施** | Hello-Agents Ch 8~12 | 记忆与 Agentic RAG / 上下文预算裁剪（原子 tool_call 保护）/ MCP & A2A v1.0 协议 / 轨迹、可验证奖励与自动化评估 + 6 个交互图解 + 双模 InfraLab + 5 张插图 + 12 道自测；40 条新增离线单测 | 🟢 已完成 |
| **05. 综合实战** | Hello-Agents Ch 13~16 | 智能旅行助手（StateGraph + Open-Meteo + 奖励自修正）/ Deep Research（上下文隔离 + Maker-Checker + Wikipedia）/ 赛博小镇（VectorMemory + A2A）/ 实战起步包与生产选型 + 3 个可视体验实验台 + 4 个架构图解 + 5 张配图 + 12 道自测；31 条新增离线单测 | 🟢 已完成 |
