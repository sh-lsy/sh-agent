import { defineConfig } from 'vitepress';
import { fileURLToPath, URL } from 'node:url';
import { resolve, dirname } from 'node:path';
import dotenv from 'dotenv';

// 用绝对路径加载 .env：不再依赖进程 cwd。
// 旧写法是 `import 'dotenv/config'`，从 docs/ 或其它目录启动就读不到仓库根的 .env，
// 结果页面一直显示"仿真模式"，却看不出原因。
const here = dirname(fileURLToPath(import.meta.url));
const rootDir = resolve(here, '../..');
dotenv.config({ path: resolve(rootDir, '.env') });
dotenv.config({ path: resolve(here, '../.env') });

export default defineConfig({
  title: 'sh-agent 学习实战手册',
  description: '前端开发者的 Agent 系统学习之旅 —— 基于 Hello-Agents 的 TypeScript 重构实践',
  base: '/',
  lang: 'zh-CN',
  head: [
    ['link', { rel: 'icon', type: 'image/svg+xml', href: '/favicon.svg' }],
    // 首绘前恢复布局偏好：sh-wide 常置（宽版心覆盖需要它赢特异性），
    // sh-collapsed 来自 localStorage，避免刷新时侧栏先展开再收起的闪烁。
    [
      'script',
      {},
      `try{var d=document.documentElement;d.classList.add('sh-wide');if(localStorage.getItem('sh-sidebar-collapsed')==='1')d.classList.add('sh-collapsed');}catch(e){}`,
    ],
  ],
  vite: {
    resolve: {
      alias: [
        {
          find: '@fundamentals',
          replacement: fileURLToPath(new URL('../../learning/01-fundamentals/src', import.meta.url)),
        },
        {
          find: '@paradigms',
          replacement: fileURLToPath(new URL('../../learning/02-paradigms/src', import.meta.url)),
        },
        {
          find: '@framework',
          replacement: fileURLToPath(new URL('../../learning/03-framework/src', import.meta.url)),
        },
        {
          find: '@infra',
          replacement: fileURLToPath(new URL('../../learning/04-infrastructure/src', import.meta.url)),
        },
        {
          find: '@apps',
          replacement: fileURLToPath(new URL('../../learning/05-applications/src', import.meta.url)),
        },
        {
          find: '@',
          replacement: fileURLToPath(new URL('../../learning', import.meta.url)),
        },
      ],
    },
    plugins: [
      {
        name: 'sh-agent-local-runtime',
        configureServer(server) {
          // 本地 Agent 运行时：让 VitePress 的 5173 端口兼任轻量 Node 服务，
          // 学这一章不必额外启动 Express / Nest。
          // 通过 server.ssrLoadModule 加载，既支持 vite.resolve.alias（@fundamentals/* 等），
          // 又避免 vitepress build 阶段把服务端模块内联进 config.mts。
          const playgroundServicePath = resolve(here, 'server/playground-service.ts');

          server.middlewares.use('/api/agent/status', async (_req, res) => {
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.setHeader('Cache-Control', 'no-store');
            try {
              const { getRuntimeStatus } = await server.ssrLoadModule(playgroundServicePath);
              res.end(JSON.stringify({ status: 'online', ...getRuntimeStatus() }));
            } catch (err: unknown) {
              const msg = err instanceof Error ? err.message : String(err);
              res.statusCode = 500;
              res.end(JSON.stringify({ status: 'error', message: msg }));
            }
          });

          server.middlewares.use('/api/agent/run', async (req, res) => {
            if (req.method !== 'POST') {
              res.statusCode = 405;
              res.end('Method Not Allowed');
              return;
            }

            let body = '';
            req.on('data', (chunk) => {
              body += chunk;
            });
            req.on('end', async () => {
              let payload: Record<string, unknown> = {};
              try {
                if (body) payload = JSON.parse(body);
              } catch {
                payload = {};
              }

              try {
                const { handlePlaygroundRun } = await server.ssrLoadModule(playgroundServicePath);
                await handlePlaygroundRun(payload, res);
              } catch (err: unknown) {
                const msg = err instanceof Error ? err.message : String(err);
                res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
                res.write(`data: ${JSON.stringify({ type: 'error', message: msg })}\n\n`);
                res.write('data: [DONE]\n\n');
                res.end();
              }
            });
          });
        },
      },
    ],
  },
  themeConfig: {
    siteTitle: 'sh-agent 🤖',
    // 导航项控制在 5 个以内：VitePress 在 768px 才收起菜单，
    // 之前 9 项横向排列会把页面撑出 200px 横向滚动条。
    nav: [
      { text: '首页', link: '/' },
      {
        text: '学习手册',
        items: [
          { text: '① 智能体基础认知', link: '/01-fundamentals' },
          { text: '② 经典智能体范式', link: '/02-paradigms' },
          { text: '③ 自研 Agent 框架', link: '/03-framework' },
          { text: '④ 高级基础设施', link: '/04-infrastructure' },
          { text: '⑤ 综合实战', link: '/05-applications' },
        ],
      },
      { text: '2026 蓝图', link: '/roadmap-2026' },
      { text: '参考原版', link: 'http://localhost:3000' },
      { text: 'GitHub', link: 'https://github.com/sh-lsy/sh-agent' },
    ],
    sidebar: [
      {
        text: '📚 学习导航与进度',
        items: [
          { text: '项目概览与设计初衷', link: '/' },
          { text: '2026 现代架构与重构蓝图', link: '/roadmap-2026' },
        ],
      },
      {
        text: '第一部分：智能体基础认知',
        collapsed: false,
        items: [
          { text: '本章导读与学习地图', link: '/01-fundamentals' },
          { text: '1.1 什么是智能体', link: '/01-fundamentals/1.1-agent-essence' },
          { text: '1.2 三类分类维度与双系统', link: '/01-fundamentals/1.2-agent-types' },
          { text: '1.3 任务环境与 PEAS', link: '/01-fundamentals/1.3-environment' },
          { text: '1.4 Agent Loop 与上下文', link: '/01-fundamentals/1.4-agent-loop' },
          { text: '1.5 手写第一个智能体', link: '/01-fundamentals/1.5-first-agent' },
          { text: '1.6 协议栈与适用边界', link: '/01-fundamentals/1.6-protocols-and-boundary' },
          { text: '1.7 小结与自测', link: '/01-fundamentals/1.7-summary' },
        ],
      },
      {
        text: '第二部分：经典智能体范式 (TS 实现)',
        collapsed: false,
        items: [
          { text: '本章导读与学习地图', link: '/02-paradigms' },
          { text: '2.1 范式总览与统一基座', link: '/02-paradigms/2.1-paradigm-foundations' },
          { text: '2.2 ReAct：想与做交替', link: '/02-paradigms/2.2-react' },
          { text: '2.3 Plan-and-Solve：先规划后执行', link: '/02-paradigms/2.3-plan-and-solve' },
          { text: '2.4 Reflection：生成-评审-修正', link: '/02-paradigms/2.4-reflection' },
          { text: '2.5 范式选型与低代码对照', link: '/02-paradigms/2.5-selection-and-lowcode' },
          { text: '2.6 小结与自测', link: '/02-paradigms/2.6-summary' },
        ],
      },
      {
        text: '第三部分：自研轻量级 TS Agent 框架',
        collapsed: false,
        items: [
          { text: '本章导读与学习地图', link: '/03-framework' },
          { text: '3.1 主流编排原语全景', link: '/03-framework/3.1-orchestration-primitives' },
          { text: '3.2 微内核与组合式架构', link: '/03-framework/3.2-microkernel-and-plugins' },
          { text: '3.3 工具注册表与执行管线', link: '/03-framework/3.3-tool-registry-pipeline' },
          { text: '3.4 会话记忆与范式框架化', link: '/03-framework/3.4-memory-and-strategies' },
          { text: '3.5 插件组合实战与选型指南', link: '/03-framework/3.5-plugins-and-selection' },
          { text: '3.6 小结与自测', link: '/03-framework/3.6-summary' },
        ],
      },
      {
        text: '第四部分：高级基础设施',
        collapsed: false,
        items: [
          { text: '本章导读与学习地图', link: '/04-infrastructure' },
          { text: '4.1 记忆系统与 Agentic RAG', link: '/04-infrastructure/4.1-memory-and-rag' },
          { text: '4.2 上下文工程与 Token 预算', link: '/04-infrastructure/4.2-context-engineering' },
          { text: '4.3 MCP 协议实战：标准化工具生态', link: '/04-infrastructure/4.3-mcp-protocol' },
          { text: '4.4 A2A v1.0 与智能体通信全景', link: '/04-infrastructure/4.4-a2a-and-protocols' },
          { text: '4.5 轨迹、奖励与自动化评估', link: '/04-infrastructure/4.5-trajectory-reward-eval' },
          { text: '4.6 小结与自测', link: '/04-infrastructure/4.6-summary' },
        ],
      },
      {
        text: '第五部分：综合实战与应用',
        collapsed: false,
        items: [
          { text: '本章导读与学习地图', link: '/05-applications' },
          { text: '5.1 智能旅行助手', link: '/05-applications/5.1-travel-assistant' },
          { text: '5.2 自动化深度研究', link: '/05-applications/5.2-deep-research' },
          { text: '5.3 赛博小镇多智能体模拟', link: '/05-applications/5.3-cyber-town' },
          { text: '5.4 实战起步包与生产选型', link: '/05-applications/5.4-starter-and-ecosystem' },
          { text: '5.5 全书收官与综合自测', link: '/05-applications/5.5-summary' },
        ],
      },
    ],
    socialLinks: [{ icon: 'github', link: 'https://github.com/sh-lsy/sh-agent' }],
    footer: {
      message: '基于 CC BY-NC-SA 4.0 许可证开源 | 参考 Hello-Agents (Datawhale)',
      copyright: 'Copyright © 2026 sh-lsy',
    },
    outline: {
      level: [2, 3],
      label: '本页目录',
    },
    docFooter: {
      prev: '上一篇',
      next: '下一篇',
    },
    darkModeSwitchLabel: '主题',
    returnToTopLabel: '回到顶部',
    sidebarMenuLabel: '目录',
  },
});
