# 第四部分：高级知识扩展与基础设施 (04-Infrastructure)

> 对应 Hello-Agents 教程：
> * **第八章 记忆与检索** (Memory & RAG)
> * **第九章 上下文工程** (Context Engineering)
> * **第十章 智能体通信协议** (MCP / A2A)
> * **第十一章 Agentic-RL**（核心直觉与可验证奖励函数）
> * **第十二章 智能体性能评估** (Evaluation)
>
> 参考 Python 源码目录：[`references/hello-agents/code/chapter8/`](../../references/hello-agents/code/chapter8/) ~ [`chapter12/`](../../references/hello-agents/code/chapter12/)
> 学习手册页面：[`docs/04-infrastructure.md`](../../docs/04-infrastructure.md)（导读 + 4.1 ~ 4.6 共 6 节）

---

## 1. 已落地目录结构

```text
learning/04-infrastructure/
├── README.md                          # 本章模块说明与验证入口
├── __tests__/                         # 5 个离线单测文件（共 40 条全绿）
│   ├── memory.test.ts
│   ├── context.test.ts
│   ├── mcp.test.ts
│   ├── a2a.test.ts
│   └── eval.test.ts
└── src/
    ├── types.ts                       # 纯类型契约（零运行时依赖，供前端与后端共享）
    ├── index.ts                       # 统一导出 + CLI 综合演示入口 (pnpm run dev:04)
    ├── memory/
    │   ├── embedder.ts                # 余弦相似度、离线哈希嵌入器、OpenAI 兼容嵌入器
    │   ├── vector-memory.ts           # 混合向量记忆库（语义 + 关键词 + 7 天半衰期 + 重要度）
    │   ├── rag.ts                     # 防死循环文档切片与内存 RAG 知识库
    │   └── memory-tools.ts            # search_memory / save_memory 工具化（接入 createAgent）
    ├── context/
    │   ├── token-counter.ts           # 基于 js-tiktoken 的精确消息 Token 计数
    │   ├── truncator.ts               # 超长工具输出头尾截断器
    │   ├── budget-trimmer.ts          # 预算裁剪器（保 system + 保 tool_call/tool 原子组 + 摘要重算）
    │   ├── context-builder.ts         # GSSC（Gather/Select/Structure/Compress）上下文装配器
    │   ├── note-store.ts              # 结构化笔记存储与 save_note / list_notes 工具
    │   └── context-guard-plugin.ts    # 第三章微内核插件（beforeModel 裁剪 + afterTool 截断）
    ├── mcp/
    │   ├── demo-server.ts             # 标准 McpServer（lookup_handbook / estimate_token_cost / overview 资源）
    │   └── mcp-client.ts              # InMemoryTransport 客户端 + mcpToolsToAgentTools 防御性适配器
    ├── a2a/
    │   ├── a2a-router.ts              # A2A v1.0 轻量路由（Agent Card 发现 / 技能匹配 / Task 状态机）
    │   └── demo-agents.ts             # research-specialist / code-reviewer 协作示例
    └── eval/
        ├── trajectory.ts              # TrajectoryRecorder 生命周期插件与事件流投影
        ├── rewards.ts                 # 4 条可验证奖励规则与权重归一化聚合器
        └── eval-runner.ts             # 离线批量评估套件与 Markdown 评测报告生成器
```

---

## 2. 本地验证命令

```bash
# 类型检查
pnpm run typecheck

# 运行第四章离线单测（零网络、零 API Key）
pnpm run test learning/04-infrastructure

# 运行第四章五大模块端到端离线 CLI 演示
pnpm run dev:04
```
