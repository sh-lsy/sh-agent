# sh-agent 🤖

> **前端开发者的 Agent 系统学习之旅** —— 基于 Datawhale 开源教程 [Hello-Agents](https://hello-agents.datawhale.cc/)（《从零开始构建智能体》）的系统化学习笔记、TypeScript 源码重构与工程化实践。

[![License: CC BY-NC-SA 4.0](https://img.shields.io/badge/License-CC_BY--NC--SA_4.0-lightgrey.svg)](https://creativecommons.org/licenses/by-nc-sa/4.0/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.8+-blue.svg)](https://www.typescriptlang.org/)
[![Node.js](https://img.shields.io/badge/Node.js-22+-green.svg)](https://nodejs.org/)
[![pnpm](https://img.shields.io/badge/pnpm-11+-orange.svg)](https://pnpm.io/)
[![VitePress](https://img.shields.io/badge/VitePress-1.6+-emerald.svg)](https://vitepress.dev/)

---

## 🎯 项目愿景与设计初衷

1. **从前端视角系统掌握 Agent 原理**：许多经典的 AI Agent 教程以 Python 生态为主。作为 Vue 3 前端开发者，通过使用 **TypeScript / ESM** 从零手写 Agent 循环，更深刻地理解 LLM 的思考、规划、工具调用（Function Calling）与异步状态驱动本质。
2. **双版本本地文档同屏对照**：
   * **参考文档**：完整的 Hello-Agents 官方教程（基于 Docsify），本地 3000 端口开箱即读，杜绝网络故障。
   * **学习文档**：基于 **VitePress** 搭建的自主实战手册（本地 5173 端口），契合 Vue 3 开发者习惯，沉淀笔记与交互式 Agent 组件。
   * 支持一键双开，左右分屏高效对照。
3. **零踩坑跨电脑无缝同步**：提供一键环境初始化脚本与明确的 AI / 开发者引导，在新电脑上克隆后一键补齐所有子模块与缺失配置。
4. **硬核 API Key 防泄漏安全机制**：内置 Git Pre-commit 钩子，每次提交自动扫描暂存区敏感 Token（如 `sk-xxxx`），彻底杜绝密钥意外推送到 GitHub 公开仓库。

---

## 📂 仓库整体架构与目录约定

```text
sh-agent/
├── references/                 # [只读镜像] 第三方参考资料
│   ├── README.md               # 教程来源、版权声明 (CC BY-NC-SA 4.0) 及全章节索引
│   └── hello-agents/           # Git Submodule 挂载的 Hello-Agents 官方仓库
│       ├── docs/               # 官方 Markdown 教程全文 (基于 Docsify)
│       └── code/               # 官方 Python 原版示例源码 (chapter1 ~ chapter16)
│
├── learning/                   # [核心自主目录] 学习笔记、练习与 TypeScript 重构
│   ├── 01-fundamentals/        # 第一部分：智能体与大模型基础 (Ch 1~3)
│   ├── 02-paradigms/           # 第二部分：经典范式构建 (ReAct/Plan-Solve/Reflection) (Ch 4~5)
│   ├── 03-framework/           # 第三部分：从零构建 TypeScript Agent 框架 (Ch 6~7)
│   ├── 04-infrastructure/      # 第四部分：高级基础设施 (记忆/上下文/MCP通信/评估) (Ch 8~12)
│   └── 05-applications/        # 第五部分：实战进阶与毕业设计 (旅行助手/Deep Research) (Ch 13~16)
│
├── docs/                       # [自主学习站点] 基于 VitePress 构建的学习实战手册
│   ├── .vitepress/config.mts   # VitePress 导航、侧边栏与主题配置
│   └── index.md                # 学习站点首页与章节导航
│
├── scripts/                    # 工程与自动化运维脚本
│   ├── check-secrets.mjs       # Git Pre-commit API Key 敏感信息扫描拦截器
│   └── setup.mjs               # 跨电脑一键初始化与环境对齐脚本
│
├── .env.example                # 环境变量模板 (包含 DeepSeek/通义/硅基流动/OpenAI 等配置)
├── AGENT.md                    # 针对 AI 编辑器与协同 Agent 的架构上下文与编码规范
├── package.json                # 项目依赖与双文档启动脚本 (pnpm 管理)
├── tsconfig.json               # TypeScript ESM 严格配置
└── README.md                   # 仓库主说明文档
```

---

## ⚡ 首次拉取与跨电脑初始化指南 (重要)

当你（或 AI 编程助手）在一台新电脑上初次拉取本仓库时，请按以下步骤操作：

### 方案 A：标准自动化流程（推荐）

```bash
# 1. 递归克隆主仓库与子模块
git clone --recurse-submodules https://github.com/sh-lsy/sh-agent.git
cd sh-agent

# 2. 安装项目依赖
pnpm install

# 3. 运行一键初始化脚本 (自动补齐子模块、生成 .env、安装 Pre-commit 安全钩子)
pnpm run setup
```

运行 `pnpm run setup` 会自动完成：
1. 检查 `references/hello-agents` 是否为空，若为空自动执行 `git submodule update --init --recursive`。
2. 检查本地是否存在 `.env`，若缺失则自动从 `.env.example` 复制生成（**不会覆盖已有配置**）。
3. 自动将 `scripts/check-secrets.mjs` 安装到 `.git/hooks/pre-commit`，激活敏感密钥防泄漏保护。

### 方案 B：纯手动分步执行（适合排错或无脚本环境）

```bash
# 若克隆时忘记加 --recurse-submodules，手动拉取子模块
git submodule update --init --recursive

# 手动复制环境变量模板
cp .env.example .env    # Linux / macOS
Copy-Item .env.example .env # Windows PowerShell

# 手动编辑 .env 文件，填入你的 OPENAI_API_KEY
```

---

## 🔒 密钥防泄漏安全机制 (API Key Protection)

为了保护你的个人财产与 API 额度，本项目部署了**双层防护**：

1. **第一层（忽略层）**：`.gitignore` 严格忽略 `.env`、`.env.local` 及所有包含私密配置的文件。
2. **第二层（拦截层）**：`scripts/check-secrets.mjs` 会在每次 `git commit` 时自动扫描暂存区所有变更，若发现任何包含真实 `sk-xxxx` 密钥特征或明文赋值，将**强行中断提交并在控制台红色报警**。

> [!CAUTION]
> 绝不要将真实 API Key 写入代码中或提交到公共仓库。若必须在示例中演示，请使用 `your_api_key_here` 或 `sk-xxxx` 等白名单占位符。

---

## 📖 双版本本地文档启动说明

你可以根据需要单独启动某一个版本的文档，或使用一键命令同时打开两个文档对照学习：

| 启动命令 | 文档类型 | 本地访问地址 | 说明 |
| :--- | :--- | :--- | :--- |
| **`pnpm run docs:ref`** | **Hello-Agents 官方教程** | [http://localhost:3000](http://localhost:3000) | 原版教程，Docsify 驱动，适合查看原版概念与思路 |
| **`pnpm run docs:learn`** | **sh-agent 自主学习手册** | [http://localhost:5173](http://localhost:5173) | VitePress 驱动，包含你的笔记、TS 重构思路与组件演示 |
| **`pnpm run docs:all`** | **双文档同时启动 (推荐)** | 3000 + 5173 端口 | 同时启动两个服务，建议左右分屏对照阅读 |

---

## 🔄 多台电脑日常协同工作流备忘

| 操作场景 | 执行命令 |
| :--- | :--- |
| **开机开始学习前（拉取最新进度）** | `git pull origin main` |
| **今日学习提交推送（自动触发防泄漏检查）** | `git add .`<br>`git commit -m "feat(paradigms): 完成 ReAct 循环 TS 实现"`<br>`git push origin main` |
| **上游 Hello-Agents 官方教程更新时** | `git submodule update --remote --merge` |

---

## 🗺️ 学习路线与进度看板

* [x] **基础设施搭建**：Git 仓库初始化、子模块挂载、TS/pnpm 环境配置、AI 开发规范设定。
* [x] **双版本文档站点**：官方 Docsify 本地镜像 (3000) + 自主 VitePress 学习手册 (5173)。
* [x] **多端环境对齐与防泄漏拦截**：`pnpm run setup` 一键同步 + Pre-commit 密钥拦截。
* [x] **第一部分：智能体基础认知**（1 导读 + 7 子页）
  * [x] 通用 LLM 客户端与连通性验证 (`learning/01-fundamentals/src/llm-client.ts`)
  * [x] 1.1 什么是智能体：四要素 → Model/Tools/Context/Loop、Harness ([笔记](docs/01-fundamentals/1.1-agent-essence.md))
  * [x] 1.2 三类分类维度与双系统（含推理模型 `reasoning_content` 实测）([笔记](docs/01-fundamentals/1.2-agent-types.md))
  * [x] 1.3 任务环境与 PEAS（补"上下文即环境""工具返回不可信"）([笔记](docs/01-fundamentals/1.3-environment.md))
  * [x] 1.4 Agent Loop 与上下文预算 + 可回放实验台 ([笔记](docs/01-fundamentals/1.4-agent-loop.md))
  * [x] 1.5 手写第一个智能体：Zod + 原生 Function Calling ([笔记](docs/01-fundamentals/1.5-first-agent.md))
  * [x] 1.6 协议栈与适用边界：MCP 2026-07-28 / A2A / WebMCP / Workflow vs Agent ([笔记](docs/01-fundamentals/1.6-protocols-and-boundary.md))
  * [x] 1.7 小结与 12 道自测 ([笔记](docs/01-fundamentals/1.7-summary.md))
  * [x] 文档站体验：侧栏整体折叠、大屏宽版心、实验台动画与中止安全打磨 ([主题](docs/.vitepress/theme/index.ts))
  * [x] **配套视频第 01 集（全集完结）**：Act 1（`91.1s`）+ Act 2（`64.4s`）+ Act 3（`176.5s`）全集按 v4 3D 运镜 × 1.2s 刀光斩击 × 龙安灵心（`longanlingxin_v3.1`）终版完成合片归档，成片 `332.1s`（`54.96 MB`）存于 `video/archive/ep01/ep01_final.mp4`
  * [x] **配套视频第 02 集（已成片归档）**：三类分类维度与双系统（对应 `1.2`，千问 `longanlingxin_v3.1` 全集终版 `ep02_final.mp4`，`457.9s` / `52.8 MB`，1080p30）
  * [ ] 提示词工程（Prompt Engineering）与结构化输出（下一步）
* [x] **第二部分：智能体经典范式构建**（导读 + 6 子页）
  * [x] 工具抽象与 Zod 参数校验 (`learning/02-paradigms/src/tools.ts`)
  * [x] 2.1 统一事件契约 + 安全计算器 + 首批离线单测 ([笔记](docs/02-paradigms/2.1-paradigm-foundations.md))
  * [x] ReAct 循环推理机：原生 Function Calling + 三道停止条件 ([笔记](docs/02-paradigms/2.2-react.md))
  * [x] Plan-and-Solve：Zod 结构化计划 + reasoning/fast 角色路由 ([笔记](docs/02-paradigms/2.3-plan-and-solve.md))
  * [x] Reflection：结构化 Critique + 类型化轨迹记忆 ([笔记](docs/02-paradigms/2.4-reflection.md))
  * [x] 2.5 范式选型与低代码平台对照 ([笔记](docs/02-paradigms/2.5-selection-and-lowcode.md))
  * [x] 2.6 小结与 12 道自测 ([笔记](docs/02-paradigms/2.6-summary.md))
  * [x] 视觉与交互升级：5 个交互式 SVG 图解组件 + 双模三范式实验台（51 条离线单测全绿） + 2.6 收尾插图
* [x] **第三部分：构建你的 Agent 框架**（导读 + 6 子页）
  * [x] 核心契约与零依赖编排原语（StateGraph / Role-Play / Handoffs）([笔记](docs/03-framework/3.1-orchestration-primitives.md))
  * [x] 组合式微内核与 7 钩子插件生命周期 (`learning/03-framework/src/core/create-agent.ts`) ([笔记](docs/03-framework/3.2-microkernel-and-plugins.md))
  * [x] `ToolRegistry` 动态注册、超时竞速与受限并发管线 ([笔记](docs/03-framework/3.3-tool-registry-pipeline.md))
  * [x] `MemoryStore` 滑窗抽象与四范式 `Strategy` 插槽 ([笔记](docs/03-framework/3.4-memory-and-strategies.md))
  * [x] 插件组合实战（Logger / BudgetGuard / ApprovalGate）与框架选型 ([笔记](docs/03-framework/3.5-plugins-and-selection.md))
  * [x] 3.6 小结与 12 道自测 ([笔记](docs/03-framework/3.6-summary.md))
  * [x] 视觉与交互升级：6 个交互式动画图解 + 双模 `FrameworkLab` 实验台 + 4 张蓝图艺术插图（113 条新增离线单测，全仓 164 条全绿）
* [x] **第四部分：高级知识扩展与基础设施**（导读 + 6 子页）
  * [x] 4.1 记忆系统与 Agentic RAG：纯 TS 混合向量库（余弦 + 关键词 + 时间衰减）、切片重叠与记忆工具化 ([笔记](docs/04-infrastructure/4.1-memory-and-rag.md))
  * [x] 4.2 上下文工程与 Token 预算：GSSC 流水线、`js-tiktoken` 预算裁剪（保 `tool_call` 原子配对）、头尾截断与结构化笔记 ([笔记](docs/04-infrastructure/4.2-context-engineering.md))
  * [x] 4.3 MCP 协议实战：`McpServer` + `Client` + `InMemoryTransport` 离线测试、微内核工具适配器与 `MCP 2026-07-28` 演进 ([笔记](docs/04-infrastructure/4.3-mcp-protocol.md))
  * [x] 4.4 A2A v1.0 与智能体通信全景：MCP vs A2A vs ANP 边界、Agent Card 发现与 Task 异步路由 ([笔记](docs/04-infrastructure/4.4-a2a-and-protocols.md))
  * [x] 4.5 轨迹、奖励与自动化评估：Agentic-RL 可验证奖励直觉、`TrajectoryRecorder` 插件与离线批量评测报告 ([笔记](docs/04-infrastructure/4.5-trajectory-reward-eval.md))
  * [x] 4.6 小结与 12 道自测 ([笔记](docs/04-infrastructure/4.6-summary.md))
  * [x] 视觉与交互升级：6 个交互式动画图解 + 双模 `InfraLab` 实验台 + 5 张蓝图艺术插图（40 条新增离线单测，全仓 204 条全绿）
* [x] **第五部分：综合案例进阶与毕业设计**（导读 + 5 子页）
  * [x] 5.1 智能旅行助手实战：`StateGraph` 四节点闭环 + Open-Meteo 免费实时天气降级 + 四维可验证奖励与超预算自动修订 ([笔记](docs/05-applications/5.1-travel-assistant.md))
  * [x] 5.2 自动化深度研究智能体 (Deep Research)：Orchestrator-Worker 上下文隔离 + `NoteStore` / `Truncator` / `BudgetTrimmer` + Maker-Checker 独立核查 + Wikipedia 免费 API 降级 ([笔记](docs/05-applications/5.2-deep-research.md))
  * [x] 5.3 赛博小镇多智能体社交模拟：6 地点 2D 地图 + 4 居民独立 `VectorMemory` 混合检索 + `A2ARouter` 跨智能体对话 + 突发事件注入与周期反思 ([笔记](docs/05-applications/5.3-cyber-town.md))
  * [x] 5.4 你的第一个实战项目起步包与生产选型：最小可运行 `capstone-starter` 骨架 + 主流 TS 生产框架选型速查表 + 上线 5 步避坑清单 ([笔记](docs/05-applications/5.4-starter-and-ecosystem.md))
  * [x] 5.5 全书收官总结与 12 道综合自测 ([笔记](docs/05-applications/5.5-summary.md))
  * [x] 视觉与交互升级：3 个可视体验实验台（`TravelLab` / `ResearchLab` / `CyberTownLab`）+ 4 个架构交互图解 + 5 张蓝图配图（31 条新增离线单测，全仓 235 条全绿）

---

## 📜 版权声明与致谢

* 本仓库的核心参考资料源自 Datawhale 社区的开源杰作 **[Hello-Agents](https://github.com/datawhalechina/hello-agents)**，原作者团队享有原教程的全部知识产权。
* 参考材料遵循 **[CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/)** 开源许可证。
* 本仓库中自行编写的 TypeScript 实现代码与学习笔记仅供非商业学习与交流，同样遵循 CC BY-NC-SA 4.0 协议开源。
