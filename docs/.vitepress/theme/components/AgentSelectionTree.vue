<script setup lang="ts">
import { computed, ref } from 'vue';

type TaskAnswer = 'fixed' | 'open';
type ReasoningAnswer = 'simple' | 'toolful';
type CollabAnswer = 'single' | 'multi' | 'protocol';
type UiAnswer = 'stream' | 'batch';

interface Answers {
  task: TaskAnswer;
  reasoning: ReasoningAnswer;
  collab: CollabAnswer;
  ui: UiAnswer;
}

type ArchId =
  | 'deterministic-script'
  | 'workflow'
  | 'single-agent-contextguard'
  | 'orchestrator-worker'
  | 'multi-agent-a2a';

interface FrameworkRec {
  name: string;
  role: string;
  reason: string;
}

interface ArchSpec {
  label: string;
  badge: string;
  summary: (answers: Answers) => string;
  why: (answers: Answers) => string[];
  frameworks: (answers: Answers) => FrameworkRec[];
  guardrails: string[];
}

interface OptionDef {
  value: string;
  label: string;
  hint: string;
}

interface DimensionDef {
  key: keyof Answers;
  num: string;
  title: string;
  subtitle: string;
  options: OptionDef[];
}

const DIMENSIONS: DimensionDef[] = [
  {
    key: 'task',
    num: '01',
    title: '任务确定性',
    subtitle: '步骤与分支能不能事先枚举？',
    options: [
      {
        value: 'fixed',
        label: '步骤固定、规则可枚举',
        hint: '输入输出稳定，用 if/else、固定流水线或显式节点图就能收敛。',
      },
      {
        value: 'open',
        label: '目标开放、路径不确定',
        hint: '需要模型根据观察动态决定下一步，允许探索与多轮修正。',
      },
    ],
  },
  {
    key: 'reasoning',
    num: '02',
    title: '多步工具与反思',
    subtitle: '是否需要观察纠错、自我评估或修订？',
    options: [
      {
        value: 'simple',
        label: '单轮 / 少量工具即可',
        hint: '一次调用或很短的工具链就能得到结果，不需要反思闭环。',
      },
      {
        value: 'toolful',
        label: '多步工具 + 观察纠错 / 反思',
        hint: '需要 ReAct 循环、上下文预算、评估修订或证据核查。',
      },
    ],
  },
  {
    key: 'collab',
    num: '03',
    title: '多角色协作 / 跨系统协议',
    subtitle: '是一个角色完成，还是多个独立 Agent 协作？',
    options: [
      {
        value: 'single',
        label: '单角色完成',
        hint: '一个 Agent 或一段流程就能覆盖全部职责，无需任务委托。',
      },
      {
        value: 'multi',
        label: '多个专职 Agent 分工',
        hint: '拆解、检索、写作、审查等角色需要上下文隔离与扇出 / 扇入。',
      },
      {
        value: 'protocol',
        label: '跨系统 / 跨组织协作（A2A）',
        hint: '独立 Agent 通过 Agent Card 发现并委派任务，同时用 MCP 接工具与数据。',
      },
    ],
  },
  {
    key: 'ui',
    num: '04',
    title: '前端流式 UI 诉求',
    subtitle: '用户是否需要实时看到生成过程与富交互？',
    options: [
      {
        value: 'stream',
        label: '需要流式输出 / Generative UI',
        hint: '浏览器端实时 token、工具进度、图表或生成式组件渲染。',
      },
      {
        value: 'batch',
        label: '后台批处理 / 定时任务',
        hint: '不要求前端实时流式，更关注吞吐、重试与可恢复执行。',
      },
    ],
  },
];

const ARCH_LIST: Array<{ id: ArchId; label: string; short: string }> = [
  { id: 'deterministic-script', label: '确定性脚本', short: '规则可枚举' },
  { id: 'workflow', label: 'Workflow', short: '显式状态图 / 流水线' },
  { id: 'single-agent-contextguard', label: '单 Agent + ContextGuard', short: '工具循环 + 上下文守卫' },
  { id: 'orchestrator-worker', label: 'Orchestrator-Worker', short: '隔离上下文扇出 / 扇入' },
  { id: 'multi-agent-a2a', label: '多 Agent + A2A', short: '跨系统任务委托' },
];

const SCENARIOS: Array<{ label: string; hint: string; answers: Answers }> = [
  {
    label: '固定规则脚本',
    hint: '固定步骤 · 单轮 · 单角色 · 后台批处理',
    answers: { task: 'fixed', reasoning: 'simple', collab: 'single', ui: 'batch' },
  },
  {
    label: '审批长流程',
    hint: '固定流程 · 多步工具/反思 · 单角色 · 流式 UI',
    answers: { task: 'fixed', reasoning: 'toolful', collab: 'single', ui: 'stream' },
  },
  {
    label: '单 Agent 助手',
    hint: '开放目标 · 多步工具/反思 · 单角色 · 流式 UI',
    answers: { task: 'open', reasoning: 'toolful', collab: 'single', ui: 'stream' },
  },
  {
    label: '深度研究编排',
    hint: '开放目标 · 多步工具/反思 · 多角色分工 · 流式 UI',
    answers: { task: 'open', reasoning: 'toolful', collab: 'multi', ui: 'stream' },
  },
  {
    label: '跨系统协作',
    hint: '开放目标 · 多步工具/反思 · 跨系统协议 · 流式 UI',
    answers: { task: 'open', reasoning: 'toolful', collab: 'protocol', ui: 'stream' },
  },
];

const ARCH_SPECS: Record<ArchId, ArchSpec> = {
  'deterministic-script': {
    label: '确定性脚本',
    badge: '规则与计算留在代码里',
    summary: () =>
      '把流程写成可测试的 TypeScript 纯函数：规则、数据校验与预算计算全部留在程序里，稳定、可复现、成本最低。',
    why: (answers) => {
      const reasons = [
        '任务步骤固定且规则可枚举，不需要模型来决定控制流。',
        '单轮即可完成、单角色覆盖，既不需要多步工具循环，也没有多角色协作与跨系统协议诉求。',
      ];
      reasons.push(
        answers.ui === 'stream'
          ? '前端需要流式时，只用流式 UI 外壳承接展示，核心规则仍不交给模型算账。'
          : '后台批处理不需要流式 UI，原生 TypeScript 的直接调用更省资源、也更容易做离线回归测试。'
      );
      return reasons;
    },
    frameworks: (answers) => {
      const list: FrameworkRec[] = [
        {
          name: '原生 TypeScript',
          role: '核心规则与数据管道',
          reason: '规则、数值校验与预算计算写成纯函数，便于单测与审计；无需为确定性步骤引入 Agent 框架。',
        },
      ];
      if (answers.ui === 'stream') {
        list.push({
          name: 'Vercel AI SDK',
          role: '流式 UI 外壳',
          reason: '只负责浏览器端流式展示与工具结果渲染，不参与确定性规则计算。',
        });
      } else {
        list.push({
          name: 'Mastra',
          role: '仅当需要持久化 Workflow',
          reason: '如果后续出现定时、重试、可观测与持久化编排诉求，再用 Mastra Workflow 承接外层。',
        });
      }
      return list;
    },
    guardrails: [
      '能用 if/else 与 Schema 校验确定的规则，不要改写成提示词碰运气。',
      '即便引入 LLM 做文本润色，也要限制输出格式并提供离线回退。',
      '把黄金用例写成回归测试，确保规则调整不会悄悄改变关键数值。',
    ],
  },
  workflow: {
    label: 'Workflow（显式流程 / 状态图）',
    badge: '控制流在代码里，模型只填节点',
    summary: () =>
      '节点、分支、重试与人工审批由代码显式定义；模型只在需要推理的节点内工作，流程可控、可恢复、可观测。',
    why: (answers) => {
      const reasons = [
        answers.reasoning === 'toolful'
          ? '任务路径固定，但节点内包含多步工具调用、观察纠错或反思，用显式流程约束最稳。'
          : '任务路径固定且步骤简单，显式流程可以避免把确定性逻辑交给模型自由发挥。',
        answers.collab === 'multi'
          ? '虽有多角色分工，但步骤可预先编排，优先用 Workflow 固定协作顺序与交接契约。'
          : '单角色即可覆盖职责，无需把每个步骤都做成自治 Agent。',
        '状态、重试、人工中断与恢复由状态图管理，模型不负责控制流。',
      ];
      reasons.push(
        answers.ui === 'stream'
          ? '前端需要流式 UI 时，在流程节点外挂流式展示层即可。'
          : '后台执行更关注可恢复与可审计，Checkpointer 与人工审批节点比前端流式更关键。'
      );
      return reasons;
    },
    frameworks: (answers) => {
      const list: FrameworkRec[] = [
        {
          name: 'LangGraph.js',
          role: '有环状态图 / Checkpointer',
          reason: '适合显式节点、条件边、人工中断与恢复执行；把控制流从提示词里拿出来。',
        },
        {
          name: 'Mastra',
          role: 'TS 全栈 Workflow / 观测',
          reason: '希望用一个 TypeScript 框架覆盖工作流、记忆与可观测时，可作为一体化选择。',
        },
      ];
      if (answers.ui === 'stream') {
        list.push({
          name: 'Vercel AI SDK',
          role: '前端流式 UI 层',
          reason: '前端流式渲染与节点进度展示交给它，状态机仍在后端运行。',
        });
      }
      if (answers.reasoning === 'toolful' || answers.collab !== 'single') {
        list.push({
          name: 'MCP + A2A',
          role: '工具接入 / 跨系统协作',
          reason: '外部工具与数据走 MCP；若后续节点需要调用独立 Agent，再用 A2A 做任务委派。',
        });
      }
      return list;
    },
    guardrails: [
      '状态 schema、条件边与检查点迁移要显式建模，避免把业务判断塞进提示词。',
      '固定流程不需要为了“看起来像多 Agent”而拆成多个自治 Agent。',
      '节点内模型调用同样要限制最大步数、Token 预算与失败回退。',
    ],
  },
  'single-agent-contextguard': {
    label: '单 Agent + ContextGuard',
    badge: '工具循环 + 上下文预算守卫',
    summary: () =>
      '一个 Agent 在 ReAct 工具循环中根据观察推进，ContextGuard 负责上下文预算、历史裁剪与超长工具输出截断，先把单 Agent 做扎实。',
    why: (answers) => {
      const reasons = [
        '目标开放、路径不确定，需要模型根据工具观察决定下一步。',
        answers.reasoning === 'toolful'
          ? '确实需要多步工具调用与反思，但单角色即可完成，没必要为协作而拆多 Agent。'
          : '工具链较短，用单 Agent 循环就能覆盖，不需要额外编排层。',
        '用 ContextGuard 守住 Token 预算与工具输出长度，比增加更多 Agent 更直接。',
      ];
      reasons.push(
        answers.ui === 'stream'
          ? '前端需要流式输出时，用流式 UI SDK 承接 token、工具进度与生成式组件。'
          : '后台运行无需前端流式，重点放在循环上限、日志与失败回退。'
      );
      return reasons;
    },
    frameworks: (answers) => {
      const list: FrameworkRec[] = [
        {
          name: 'OpenAI Agents SDK',
          role: '轻量 Agent / Guardrails / Tracing',
          reason: '原语简洁，适合快速搭好 Agent 循环、护栏与链路追踪，再到小规模生产。',
        },
      ];
      if (answers.ui === 'stream') {
        list.push({
          name: 'Vercel AI SDK',
          role: '流式 UI + 工具调用渲染',
          reason: '浏览器端流式输出、Generative UI 与工具结果渲染的事实标准，与后端 Agent 解耦。',
        });
      }
      list.push({
        name: 'Mastra',
        role: '记忆 / RAG / 可观测一体化',
        reason: '当需要长期记忆、检索增强与一体化观测时，用 Mastra 承接平台层，避免自己拼基础设施。',
      });
      if (answers.reasoning === 'toolful') {
        list.push({
          name: 'MCP + A2A',
          role: '工具与数据接入（A2A 暂缓）',
          reason: '外部工具与数据源统一用 MCP 接入；单 Agent 阶段无需 A2A，保留未来跨 Agent 协作的扩展位。',
        });
      }
      return list;
    },
    guardrails: [
      '先把工具注册表、ContextGuard 与离线回归测试搭好，再考虑拆多 Agent。',
      '工具返回先做头尾截断或摘要再回灌，避免长文本挤爆上下文。',
      '为 Agent 循环设置最大步数、Token 预算、超时与降级路径。',
    ],
  },
  'orchestrator-worker': {
    label: 'Orchestrator-Worker',
    badge: '隔离上下文扇出 / 扇入',
    summary: () =>
      '主控拆解任务、并发派发隔离上下文的 Worker 并扇入结构化笔记；Worker 只回传摘要与来源 ID，主控负责核查与最终合成。',
    why: (answers) => {
      const reasons = [
        '目标开放且需要多角色分工，适合把子任务扇出到隔离上下文的 Worker。',
        answers.reasoning === 'toolful'
          ? '多步工具与反思会产生大量中间过程，隔离 Worker 能把原始材料留在局部窗口，控制主控上下文水位。'
          : '即便单步推导较短，多角色并行也能缩短端到端耗时，但需要清晰汇总契约。',
        '扇出与扇入必须有硬上限与结构化回传，否则递归派发与来源膨胀会让成本失控。',
      ];
      reasons.push(
        answers.ui === 'stream'
          ? '前端需要流式展示子任务进度、笔记扇入与最终报告。'
          : '后台批处理可将 Worker 进度写入任务日志，重点是重试、幂等与结果核验。'
      );
      return reasons;
    },
    frameworks: (answers) => {
      const list: FrameworkRec[] = [
        {
          name: 'Mastra',
          role: 'Agent Network / Workflow / 观测',
          reason: '在 TypeScript 内统一编排主控与 Worker、记忆与可观测，减少自建调度与追踪成本。',
        },
        {
          name: 'LangGraph.js',
          role: 'Supervisor 状态图 / 持久化',
          reason: '需要显式监督图、Checkpoint 与人工中断恢复时，用状态图固定扇出与扇入边界。',
        },
        {
          name: 'MCP + A2A',
          role: '工具接入 / Worker 协作',
          reason: 'Worker 的工具与数据源走 MCP；跨进程或跨团队 Worker 再用 A2A 委托任务。',
        },
      ];
      if (answers.ui === 'stream') {
        list.push({
          name: 'Vercel AI SDK',
          role: '前端流式进度与报告渲染',
          reason: '把子任务进度、结构化笔记与流式研报呈现给浏览器用户。',
        });
      }
      return list;
    },
    guardrails: [
      '给子主题数、来源数、单篇字符数与汇总 Token 预算设置硬上限，防止递归扇出失控。',
      'Worker 只回传结构化摘要与 sourceId，不要把原始全文回灌主控。',
      '核查器要独立于生成过程，避免 Maker 自己给自己打分。',
    ],
  },
  'multi-agent-a2a': {
    label: '多 Agent + A2A',
    badge: '协议化发现、委派与产物交换',
    summary: () =>
      '多个独立 Agent 通过 A2A Agent Card 发现能力、委托任务并交换产物；MCP 负责各自纵向的工具与数据接入，两者互补而非替代。',
    why: (answers) => [
      '涉及跨系统或跨角色协作，自治 Agent 之间需要标准的发现、任务委托与状态机。',
      'A2A 描述 Agent 能力与任务生命周期，MCP 负责工具、资源与提示模板接入，边界清晰。',
      '跨组织协作不应共享内部提示词与全部原始记忆，只交换最小必要的任务输入与结构化产物。',
      answers.ui === 'stream'
        ? '前端需要流式展示任务进度与跨 Agent 产物时，用流式 UI 层聚合 A2A 状态更新。'
        : '后台协作更应关注超时取消、幂等重试、产物校验与任务轨迹审计。',
    ],
    frameworks: (answers) => {
      const list: FrameworkRec[] = [
        {
          name: 'MCP + A2A',
          role: '协议层核心',
          reason: 'A2A 负责 Agent 间发现与任务委托，MCP 负责 Agent 到工具/数据的接入；不要用一个协议硬兼两职。',
        },
        {
          name: 'OpenAI Agents SDK',
          role: '轻量 Agent / Handoff / Tracing',
          reason: '快速实现单个 Agent 的工具调用、护栏与追踪，再通过 A2A 暴露能力。',
        },
        {
          name: 'Mastra',
          role: 'TS 全栈 Agent 平台',
          reason: '需要统一编排、记忆、观测与部署时，用 Mastra 承载各 Agent 的运行时。',
        },
      ];
      if (answers.ui === 'stream') {
        list.push({
          name: 'Vercel AI SDK',
          role: '前端流式 UI 与进度聚合',
          reason: '把跨 Agent 的任务进度、流式消息与最终产物渲染到浏览器端。',
        });
      } else {
        list.push({
          name: 'LangGraph.js',
          role: '主控侧状态机 / 人工审批',
          reason: '后台长任务需要人工审批、检查点与可恢复执行时，用状态图管理主控流程。',
        });
      }
      return list;
    },
    guardrails: [
      'MCP 不是远程 Agent 对话协议，A2A 也不是数据库连接器，别让两者互相越界。',
      '为 A2A 任务设置超时、幂等、取消与产物校验，记录 taskId 便于回查与追责。',
      '跨组织只传最小必要输入与结构化产物，敏感记忆留在各自边界内。',
    ],
  },
};

function pickArch(answers: Answers): ArchId {
  if (answers.collab === 'protocol') return 'multi-agent-a2a';
  if (answers.collab === 'multi' && answers.task === 'open') return 'orchestrator-worker';
  if (answers.task === 'fixed' && answers.reasoning === 'simple' && answers.collab === 'single') {
    return 'deterministic-script';
  }
  if (answers.task === 'fixed') return 'workflow';
  return 'single-agent-contextguard';
}

const answers = ref<Answers>({
  task: 'open',
  reasoning: 'toolful',
  collab: 'single',
  ui: 'stream',
});

const archId = computed(() => pickArch(answers.value));
const result = computed(() => {
  const current = answers.value;
  const spec = ARCH_SPECS[archId.value];
  return {
    id: archId.value,
    label: spec.label,
    badge: spec.badge,
    summary: spec.summary(current),
    why: spec.why(current),
    frameworks: spec.frameworks(current),
    guardrails: spec.guardrails,
  };
});

const currentProfile = computed(() =>
  DIMENSIONS.map((dimension) => {
    const selected = dimension.options.find(
      (option) => option.value === answers.value[dimension.key]
    );
    return {
      key: dimension.key,
      num: dimension.num,
      title: dimension.title,
      label: selected?.label ?? '',
    };
  })
);

function setAnswer(key: keyof Answers, value: string) {
  if (key === 'task') answers.value.task = value as TaskAnswer;
  else if (key === 'reasoning') answers.value.reasoning = value as ReasoningAnswer;
  else if (key === 'collab') answers.value.collab = value as CollabAnswer;
  else answers.value.ui = value as UiAnswer;
}

function isSelected(key: keyof Answers, value: string): boolean {
  return answers.value[key] === value;
}

function applyScenario(scenario: { answers: Answers }) {
  answers.value = { ...scenario.answers };
}

function matchesScenario(scenario: { answers: Answers }): boolean {
  const current = answers.value;
  const target = scenario.answers;
  return (
    current.task === target.task &&
    current.reasoning === target.reasoning &&
    current.collab === target.collab &&
    current.ui === target.ui
  );
}

function resetAnswers() {
  answers.value = { task: 'open', reasoning: 'toolful', collab: 'single', ui: 'stream' };
}
</script>

<template>
  <div class="as-wrap sh-no-print">
    <div class="as-head">
      <div class="as-head-main">
        <div class="as-title">Agent 架构选型决策树：从 4 个约束维度反推架构与 TypeScript 框架</div>
        <div class="as-sub">
          不做年份式站队，也不按“功能多少”排序：只根据任务确定性、多步工具与反思、多角色协作 / 跨系统协议、前端流式
          UI 四个约束即时映射推荐形态。
        </div>
      </div>
      <div class="as-actions">
        <button
          v-for="scenario in SCENARIOS"
          :key="scenario.label"
          type="button"
          class="as-scenario sh-focusable"
          :class="{ active: matchesScenario(scenario) }"
          :title="scenario.hint"
          @click="applyScenario(scenario)"
        >
          {{ scenario.label }}
        </button>
        <button type="button" class="as-reset sh-focusable" @click="resetAnswers">恢复默认</button>
      </div>
    </div>

    <div class="as-grid">
      <!-- 左侧：4 个维度点选 -->
      <div class="as-questions">
        <div
          v-for="dimension in DIMENSIONS"
          :key="dimension.key"
          class="as-question"
        >
          <div class="as-question-head">
            <span class="as-question-num">{{ dimension.num }}</span>
            <div class="as-question-titles">
              <div class="as-question-title">{{ dimension.title }}</div>
              <div class="as-question-sub">{{ dimension.subtitle }}</div>
            </div>
          </div>
          <div class="as-options" :class="{ compact: dimension.options.length >= 3 }">
            <button
              v-for="option in dimension.options"
              :key="option.value"
              type="button"
              class="as-option sh-focusable"
              :class="{ active: isSelected(dimension.key, option.value) }"
              :aria-pressed="isSelected(dimension.key, option.value)"
              @click="setAnswer(dimension.key, option.value)"
            >
              <span class="as-option-radio" />
              <span class="as-option-body">
                <strong>{{ option.label }}</strong>
                <small>{{ option.hint }}</small>
              </span>
            </button>
          </div>
        </div>
      </div>

      <!-- 右侧：推荐结果 -->
      <div class="as-result-col">
        <div class="as-result-card" :class="`arch-${result.id}`">
          <div class="as-result-top">
            <span class="as-result-kicker">推荐架构形态</span>
            <span class="as-result-badge">{{ result.badge }}</span>
          </div>
          <div class="as-result-title">{{ result.label }}</div>
          <div class="as-result-summary">{{ result.summary }}</div>

          <div class="as-arch-spectrum">
            <div
              v-for="item in ARCH_LIST"
              :key="item.id"
              class="as-arch-item"
              :class="{ active: archId === item.id }"
            >
              <span class="as-arch-dot" />
              <div class="as-arch-body">
                <strong>{{ item.label }}</strong>
                <small>{{ item.short }}</small>
              </div>
            </div>
          </div>
        </div>

        <div class="as-card">
          <div class="as-card-title">决策路径</div>
          <div class="as-profile-chips">
            <span
              v-for="row in currentProfile"
              :key="row.key"
              class="as-profile-chip"
              :title="row.title"
            >
              <code>{{ row.num }}</code>
              {{ row.label }}
            </span>
          </div>
          <div class="as-why-list">
            <div v-for="(reason, index) in result.why" :key="reason" class="as-why-item">
              <span class="as-why-index">{{ index + 1 }}</span>
              <span>{{ reason }}</span>
            </div>
          </div>
        </div>

        <div class="as-card">
          <div class="as-card-title">
            TypeScript 生产框架建议
            <span class="as-card-sub">按当前约束映射，不是固定排名</span>
          </div>
          <div class="as-frameworks">
            <div
              v-for="framework in result.frameworks"
              :key="framework.name"
              class="as-framework"
            >
              <div class="as-framework-top">
                <strong>{{ framework.name }}</strong>
                <span>{{ framework.role }}</span>
              </div>
              <div class="as-framework-reason">{{ framework.reason }}</div>
            </div>
          </div>
        </div>

        <div class="as-card as-guard-card">
          <div class="as-card-title">选型护栏与常见反模式</div>
          <ul class="as-guard-list">
            <li v-for="rule in result.guardrails" :key="rule">{{ rule }}</li>
          </ul>
        </div>

        <div class="as-card as-protocol-card">
          <div class="as-card-title">协议边界速记</div>
          <div class="as-protocol-grid">
            <div class="as-protocol-item">
              <code>MCP</code>
              <span>纵向：智能体 ↔ 工具 / 数据 / 提示模板</span>
            </div>
            <div class="as-protocol-item">
              <code>A2A</code>
              <span>横向：独立智能体 ↔ 独立智能体的任务委托与产物交换</span>
            </div>
            <div class="as-protocol-item wide">
              <code>选择原则</code>
              <span>
                能用状态图显式表达的控制流，不交给提示词碰运气；能用协议解决的集成问题，不绑定到某个框架的私有
                API。
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.as-wrap {
  margin: 20px 0;
  padding: 16px;
  border: 1px solid var(--sh-border);
  border-radius: var(--sh-radius-lg);
  background: var(--sh-surface);
  box-shadow: var(--sh-shadow);
  color: var(--vp-c-text-1);
}
.as-head {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: flex-start;
  gap: 10px;
  margin-bottom: 12px;
}
.as-head-main {
  flex: 1 1 360px;
  min-width: 0;
}
.as-title {
  font-size: 15.5px;
  font-weight: 700;
  line-height: 1.4;
}
.as-sub {
  margin-top: 3px;
  font-size: 12.5px;
  line-height: 1.55;
  color: var(--vp-c-text-2);
  word-break: break-word;
}
.as-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
}
.as-scenario,
.as-reset {
  padding: 5px 9px;
  border-radius: var(--sh-radius-sm);
  border: 1px solid var(--sh-border);
  background: var(--vp-c-bg-soft);
  color: var(--vp-c-text-1);
  font-size: 11.5px;
  line-height: 1.4;
  cursor: pointer;
  transition:
    border-color 0.18s var(--sh-ease),
    background 0.18s var(--sh-ease);
}
.as-scenario:hover,
.as-reset:hover {
  border-color: var(--sh-border-strong);
}
.as-scenario.active {
  border-color: var(--sh-action);
  background: var(--sh-action-bg);
  color: var(--sh-action);
  font-weight: 700;
}
.as-reset {
  color: var(--vp-c-text-2);
}
.as-grid {
  display: grid;
  grid-template-columns: minmax(0, 1.1fr) minmax(0, 1fr);
  gap: 12px;
  align-items: start;
}
.as-questions {
  display: grid;
  gap: 9px;
  min-width: 0;
}
.as-question {
  padding: 11px;
  border-radius: var(--sh-radius);
  border: 1px solid var(--sh-border);
  background: var(--vp-c-bg-soft);
  min-width: 0;
}
.as-question-head {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  margin-bottom: 8px;
}
.as-question-num {
  width: 22px;
  height: 22px;
  border-radius: 50%;
  display: grid;
  place-items: center;
  flex: none;
  background: var(--sh-action-bg);
  border: 1px solid var(--sh-action);
  color: var(--sh-action);
  font-family: var(--vp-font-family-mono);
  font-size: 10.5px;
  font-weight: 700;
}
.as-question-titles {
  min-width: 0;
}
.as-question-title {
  font-size: 13px;
  font-weight: 700;
  line-height: 1.4;
}
.as-question-sub {
  margin-top: 1px;
  font-size: 11.5px;
  line-height: 1.45;
  color: var(--vp-c-text-2);
}
.as-options {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 6px;
}
.as-options.compact {
  grid-template-columns: minmax(0, 1fr);
}
.as-option {
  display: flex;
  align-items: flex-start;
  gap: 7px;
  padding: 7px 8px;
  border-radius: var(--sh-radius-sm);
  border: 1px solid var(--sh-border);
  background: var(--sh-surface);
  color: var(--vp-c-text-1);
  cursor: pointer;
  text-align: left;
  min-width: 0;
  transition:
    border-color 0.18s var(--sh-ease),
    background 0.18s var(--sh-ease);
}
.as-option:hover {
  border-color: var(--sh-border-strong);
}
.as-option.active {
  border-color: var(--sh-action);
  background: var(--sh-action-bg);
  box-shadow: 0 0 0 1px var(--sh-action) inset;
}
.as-option-radio {
  flex: none;
  width: 13px;
  height: 13px;
  margin-top: 2px;
  border-radius: 50%;
  border: 1.5px solid var(--sh-border-strong);
  background: var(--sh-surface);
  position: relative;
}
.as-option.active .as-option-radio {
  border-color: var(--sh-action);
}
.as-option.active .as-option-radio::after {
  content: '';
  position: absolute;
  inset: 2px;
  border-radius: 50%;
  background: var(--sh-action);
}
.as-option-body {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}
.as-option-body strong {
  font-size: 11.5px;
  font-weight: 700;
  line-height: 1.45;
  word-break: break-word;
}
.as-option-body small {
  font-size: 10.5px;
  line-height: 1.45;
  color: var(--vp-c-text-2);
  word-break: break-word;
}
.as-result-col {
  display: grid;
  gap: 10px;
  min-width: 0;
}
.as-result-card {
  padding: 12px;
  border-radius: var(--sh-radius);
  border: 1px solid var(--sh-border);
  border-left: 5px solid var(--sh-observe);
  background: var(--vp-c-bg-soft);
  min-width: 0;
}
.as-result-card.arch-deterministic-script {
  border-left-color: var(--sh-observe);
}
.as-result-card.arch-workflow {
  border-left-color: var(--sh-action);
}
.as-result-card.arch-single-agent-contextguard {
  border-left-color: var(--sh-thought);
}
.as-result-card.arch-orchestrator-worker {
  border-left-color: var(--sh-final);
}
.as-result-card.arch-multi-agent-a2a {
  border-left-color: var(--sh-danger);
}
.as-result-top {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: center;
  gap: 5px;
  margin-bottom: 5px;
}
.as-result-kicker {
  font-family: var(--vp-font-family-mono);
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 0.04em;
  color: var(--vp-c-text-2);
}
.as-result-badge {
  font-size: 10px;
  padding: 1px 6px;
  border-radius: 99px;
  border: 1px solid var(--sh-border);
  background: var(--sh-surface);
  color: var(--vp-c-text-2);
  white-space: nowrap;
}
.as-result-title {
  font-size: 18px;
  font-weight: 800;
  line-height: 1.35;
  word-break: break-word;
}
.as-result-summary {
  margin-top: 5px;
  font-size: 12px;
  line-height: 1.6;
  color: var(--vp-c-text-2);
  word-break: break-word;
}
.as-arch-spectrum {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(128px, 1fr));
  gap: 5px;
  margin-top: 10px;
}
.as-arch-item {
  display: flex;
  align-items: flex-start;
  gap: 5px;
  padding: 5px 6px;
  border-radius: var(--sh-radius-sm);
  border: 1px solid var(--sh-border);
  background: var(--sh-surface);
  opacity: 0.72;
  min-width: 0;
  transition:
    border-color 0.18s var(--sh-ease),
    background 0.18s var(--sh-ease),
    opacity 0.18s var(--sh-ease);
}
.as-arch-item.active {
  border-color: var(--sh-action);
  background: var(--sh-action-bg);
  opacity: 1;
  box-shadow: 0 0 0 1px var(--sh-action) inset;
}
.as-arch-dot {
  flex: none;
  width: 7px;
  height: 7px;
  margin-top: 4px;
  border-radius: 50%;
  background: var(--sh-border-strong);
}
.as-arch-item.active .as-arch-dot {
  background: var(--sh-action);
}
.as-arch-body {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
}
.as-arch-body strong {
  font-size: 10.5px;
  font-weight: 700;
  line-height: 1.35;
  word-break: break-word;
}
.as-arch-body small {
  font-size: 9px;
  line-height: 1.3;
  color: var(--vp-c-text-2);
}
.as-card {
  padding: 11px 12px;
  border-radius: var(--sh-radius);
  border: 1px solid var(--sh-border);
  background: var(--vp-c-bg-soft);
  min-width: 0;
}
.as-card-title {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 5px;
  font-size: 12.5px;
  font-weight: 700;
  line-height: 1.4;
  margin-bottom: 7px;
}
.as-card-sub {
  font-size: 10.5px;
  font-weight: 400;
  color: var(--vp-c-text-2);
}
.as-profile-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
  margin-bottom: 8px;
}
.as-profile-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 6px;
  border-radius: 5px;
  border: 1px solid var(--sh-border);
  background: var(--sh-surface);
  font-size: 10.5px;
  line-height: 1.45;
  color: var(--vp-c-text-1);
  word-break: break-word;
}
.as-profile-chip code {
  font-family: var(--vp-font-family-mono);
  font-size: 9px;
  color: var(--sh-action);
}
.as-why-list {
  display: grid;
  gap: 5px;
}
.as-why-item {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  font-size: 11.5px;
  line-height: 1.55;
  color: var(--vp-c-text-2);
  word-break: break-word;
}
.as-why-index {
  flex: none;
  width: 16px;
  height: 16px;
  margin-top: 1px;
  border-radius: 50%;
  display: grid;
  place-items: center;
  font-family: var(--vp-font-family-mono);
  font-size: 9px;
  font-weight: 700;
  color: var(--sh-action);
  background: var(--sh-action-bg);
  border: 1px solid var(--sh-action);
}
.as-frameworks {
  display: grid;
  gap: 6px;
}
.as-framework {
  padding: 8px 9px;
  border-radius: var(--sh-radius-sm);
  border: 1px solid var(--sh-border);
  background: var(--sh-surface);
  min-width: 0;
}
.as-framework-top {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  justify-content: space-between;
  gap: 3px 8px;
  margin-bottom: 3px;
}
.as-framework-top strong {
  font-size: 12px;
  font-weight: 800;
  color: var(--sh-action);
  word-break: break-word;
}
.as-framework-top span {
  font-size: 10px;
  color: var(--vp-c-text-2);
  border: 1px solid var(--sh-border);
  border-radius: 99px;
  padding: 0 5px;
  line-height: 1.5;
  word-break: break-word;
}
.as-framework-reason {
  font-size: 11px;
  line-height: 1.55;
  color: var(--vp-c-text-2);
  word-break: break-word;
}
.as-guard-card {
  border-left: 3px solid var(--sh-danger);
}
.as-guard-list {
  margin: 0;
  padding-left: 17px;
  font-size: 11.5px;
  line-height: 1.6;
  color: var(--vp-c-text-2);
  word-break: break-word;
}
.as-guard-list li + li {
  margin-top: 3px;
}
.as-protocol-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 6px;
}
.as-protocol-item {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 6px 7px;
  border-radius: var(--sh-radius-sm);
  border: 1px solid var(--sh-border);
  background: var(--sh-surface);
  font-size: 10.5px;
  line-height: 1.5;
  color: var(--vp-c-text-2);
  min-width: 0;
}
.as-protocol-item.wide {
  grid-column: 1 / -1;
}
.as-protocol-item code {
  font-family: var(--vp-font-family-mono);
  font-size: 10px;
  font-weight: 700;
  color: var(--sh-action);
}
@media (max-width: 880px) {
  .as-grid {
    grid-template-columns: minmax(0, 1fr);
  }
}
@media (max-width: 640px) {
  .as-wrap {
    padding: 12px;
  }
  .as-options {
    grid-template-columns: minmax(0, 1fr);
  }
  .as-protocol-grid {
    grid-template-columns: minmax(0, 1fr);
  }
  .as-protocol-item.wide {
    grid-column: auto;
  }
}
</style>
