# 第五部分：综合实战进阶与应用 (05-Applications)

> 对应 Hello-Agents 教程：
> * **第十三章 智能旅行助手** (Travel Assistant)
> * **第十四章 自动化深度研究智能体** (Automated Deep Research)
> * **第十五章 构建赛博小镇** (Cyber Town 多智能体社交模拟)
> * **第十六章 毕业设计与未来展望** (Starter 模板与生产选型)
>
> 配套学习手册：[`docs/05-applications.md`](../../docs/05-applications.md)（导读 + 5.1 ~ 5.5）

---

## 1. 已实现模块结构

```text
learning/05-applications/
├── README.md
└── src/
    ├── types.ts                              # 纯类型共享契约（零运行时依赖，供 Vue 组件复用）
    ├── index.ts                              # 统一导出与双模 CLI（pnpm run dev:05 [-- live]）
    ├── travel-assistant/                     # 5.1 智能旅行助手（StateGraph + Open-Meteo + 4 维奖励）
    │   ├── data/cities.ts
    │   ├── weather-adapter.ts
    │   ├── travel-tools.ts
    │   ├── travel-eval.ts
    │   ├── travel-planner.ts
    │   └── travel-assistant.test.ts          # 13 个离线单测
    ├── deep-research/                        # 5.2 自动化深度研究（上下文隔离 + Maker-Checker + Wikipedia）
    │   ├── corpus.ts
    │   ├── search-adapter.ts
    │   ├── verifier.ts
    │   ├── research-engine.ts
    │   └── deep-research.test.ts             # 9 个离线单测
    ├── cyber-town/                           # 5.3 赛博小镇（VectorMemory + A2ARouter + 周期反思）
    │   ├── world.ts
    │   ├── town-engine.ts
    │   └── cyber-town.test.ts                # 5 个离线单测
    └── capstone-starter/                     # 5.4 你的第一个实战项目起步包
        ├── starter.ts
        └── starter.test.ts                   # 4 个离线单测
```

---

## 2. 快速运行与验证

```bash
# 类型检查
pnpm run typecheck

# 运行第五章全部 31 条离线单测
npx vitest run learning/05-applications/src/

# 运行第五章综合 CLI 演示（默认离线零费用）
pnpm run dev:05

# 使用本地 .env 模型与免费 Open-Meteo / Wikipedia API 运行 Live 模式（带自动降级）
pnpm run dev:05 -- live
```
