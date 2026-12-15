<script setup lang="ts">
import { ref, computed, onBeforeUnmount } from 'vue';

type ScenarioKey = 'normal' | 'budget_abort' | 'approval_block';

interface TraceStep {
  node: string;
  label: string;
  phase: 'enter' | 'ok' | 'blocked' | 'abort';
  note: string;
}

const SCENARIOS: Record<ScenarioKey, { title: string; subtitle: string; steps: TraceStep[] }> = {
  normal: {
    title: '正常执行路径',
    subtitle: '7 个钩子按注册顺序依次环绕模型调用与工具执行，最后正常写入记忆并收尾',
    steps: [
      { node: 'beforeRun', label: 'beforeRun', phase: 'enter', note: 'Logger 记录本次 run 开始；用户输入写入 MemoryStore' },
      { node: 'beforeModel', label: 'beforeModel', phase: 'enter', note: 'BudgetGuard 检查用量未超限，放行请求（内核已 stripSignal）' },
      { node: 'model', label: 'LLM 推理', phase: 'ok', note: '返回 tool_calls: calculator("24 * 365")，内核累加 ctx.usage' },
      { node: 'afterModel', label: 'afterModel', phase: 'ok', note: 'Logger 记录模型耗时与本次消耗 Token' },
      { node: 'beforeTool', label: 'beforeTool', phase: 'enter', note: 'ApprovalGate 检查 calculator 不在高危名单，直接放行' },
      { node: 'tool', label: 'ToolRegistry', phase: 'ok', note: '安全求值器返回 "8760"（ok: true）' },
      { node: 'afterTool', label: 'afterTool', phase: 'ok', note: 'Logger 记录工具耗时与结果（id/name 已被内核锁定不可篡改）' },
      { node: 'afterRun', label: 'afterRun', phase: 'ok', note: '最终答案写入 MemoryStore，执行观测收尾（异常会被吞掉防炸流）' },
    ],
  },
  budget_abort: {
    title: '预算熔断（beforeModel abort）',
    subtitle: 'BudgetGuard 在模型计费前返回 abort，直接抛出 AgentAbortError 止损，不触发 onError',
    steps: [
      { node: 'beforeRun', label: 'beforeRun', phase: 'enter', note: '启动运行，加载会话记忆' },
      { node: 'beforeModel', label: 'beforeModel', phase: 'abort', note: 'BudgetGuard 发现已达上限 → 返回 { action: "abort" }，抛出 AgentAbortError' },
      { node: 'afterRun', label: '事件流收尾', phase: 'blocked', note: '内核拦截 AgentAbortError → 仅发 error 事件（不触发 onError），彻底避免下一次计费' },
    ],
  },
  approval_block: {
    title: '高危工具审批拦截（beforeTool block）',
    subtitle: 'ApprovalGate 拦截转账工具，跳过底层执行，但仍走 afterTool 保证审计与日志闭环',
    steps: [
      { node: 'beforeRun', label: 'beforeRun', phase: 'enter', note: '启动运行，用户输入「帮我转账 9999 元」' },
      { node: 'beforeModel', label: 'beforeModel', phase: 'enter', note: '预算检查通过，进入推理' },
      { node: 'model', label: 'LLM 推理', phase: 'ok', note: '模型请求调用 transfer_money(9999)' },
      { node: 'afterModel', label: 'afterModel', phase: 'ok', note: '记录模型响应' },
      { node: 'beforeTool', label: 'beforeTool', phase: 'blocked', note: 'ApprovalGate 拒绝高危工具，写入 metadata.approvals（内核转译为 approval_required 事件），跳过底层 ToolRegistry' },
      { node: 'afterTool', label: 'afterTool', phase: 'ok', note: '关键设计：被拦截的调用仍流经 afterTool，确保 Logger 与审计插件拿到完整记录！' },
      { node: 'afterRun', label: 'afterRun', phase: 'ok', note: '模型收到「工具被拦截」Observation 后礼貌告知用户，任务安全收敛' },
    ],
  },
};

const scenario = ref<ScenarioKey>('approval_block');
const stepIndex = ref(0);
const playing = ref(false);
let timer: ReturnType<typeof setInterval> | null = null;

const activeScenario = computed(() => SCENARIOS[scenario.value]);
const activeStep = computed(() => activeScenario.value.steps[stepIndex.value] ?? activeScenario.value.steps[0]);

function stopPlay() {
  playing.value = false;
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
}

function selectScenario(key: ScenarioKey) {
  stopPlay();
  scenario.value = key;
  stepIndex.value = 0;
}

function togglePlay() {
  if (playing.value) {
    stopPlay();
    return;
  }
  playing.value = true;
  if (stepIndex.value >= activeScenario.value.steps.length - 1) {
    stepIndex.value = 0;
  }
  timer = setInterval(() => {
    if (stepIndex.value < activeScenario.value.steps.length - 1) {
      stepIndex.value += 1;
    } else {
      stopPlay();
    }
  }, 1150);
}

function stepNext() {
  stopPlay();
  stepIndex.value = (stepIndex.value + 1) % activeScenario.value.steps.length;
}

function isHighlighted(nodeId: string) {
  return activeStep.value.node === nodeId;
}

function isVisited(nodeId: string) {
  return activeScenario.value.steps.slice(0, stepIndex.value).some((s) => s.node === nodeId);
}

onBeforeUnmount(stopPlay);
</script>

<template>
  <div class="pl-wrap sh-no-print">
    <div class="pl-head">
      <div>
        <div class="pl-title">微内核 7 钩子生命周期：策略只调 Runtime，插件无缝环绕</div>
        <div class="pl-sub">{{ activeScenario.subtitle }}</div>
      </div>
      <div class="pl-controls">
        <button
          v-for="(s, k) in SCENARIOS"
          :key="k"
          type="button"
          class="pl-btn sh-focusable"
          :class="{ on: scenario === k }"
          @click="selectScenario(k)"
        >
          {{ s.title }}
        </button>
        <button type="button" class="pl-btn pl-btn--primary sh-focusable" @click="togglePlay">
          {{ playing ? '暂停动画' : '自动播放' }}
        </button>
        <button type="button" class="pl-btn sh-focusable" @click="stepNext">下一步 →</button>
      </div>
    </div>

    <div class="pl-stage">
      <svg class="pl-svg" viewBox="0 0 860 220" role="img" aria-label="微内核插件生命周期钩子流程图">
        <defs>
          <marker id="pl-arr" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
            <path d="M0,1 L8,5 L0,9 z" fill="var(--vp-c-text-3)" />
          </marker>
        </defs>

        <!-- 主干连线 -->
        <line x1="112" y1="86" x2="146" y2="86" stroke="var(--vp-c-text-3)" stroke-width="1.6" marker-end="url(#pl-arr)" />
        <line x1="242" y1="86" x2="274" y2="86" stroke="var(--vp-c-text-3)" stroke-width="1.6" marker-end="url(#pl-arr)" />
        <line x1="364" y1="86" x2="394" y2="86" stroke="var(--vp-c-text-3)" stroke-width="1.6" marker-end="url(#pl-arr)" />
        <line x1="484" y1="86" x2="514" y2="86" stroke="var(--vp-c-text-3)" stroke-width="1.6" marker-end="url(#pl-arr)" />
        <line x1="608" y1="86" x2="636" y2="86" stroke="var(--vp-c-text-3)" stroke-width="1.6" marker-end="url(#pl-arr)" />
        <line x1="726" y1="86" x2="754" y2="86" stroke="var(--vp-c-text-3)" stroke-width="1.6" marker-end="url(#pl-arr)" />

        <!-- 审批拦截旁路虚线：beforeTool 跳过 ToolRegistry 直达 afterTool -->
        <path
          d="M560,118 C560,164 680,164 680,118"
          fill="none"
          :stroke="scenario === 'approval_block' ? 'var(--sh-danger)' : 'var(--sh-border-strong)'"
          :stroke-width="scenario === 'approval_block' ? 2.2 : 1.3"
          stroke-dasharray="5 4"
        />
        <text
          x="620"
          y="174"
          text-anchor="middle"
          font-size="10.5"
          :fill="scenario === 'approval_block' ? 'var(--sh-danger)' : 'var(--vp-c-text-3)'"
          font-weight="600"
        >
          beforeTool block：跳过执行，仍走 afterTool 审计
        </text>

        <!-- 预算熔断旁路 -->
        <path
          d="M194,118 C194,196 798,196 798,118"
          fill="none"
          :stroke="scenario === 'budget_abort' ? 'var(--sh-danger)' : 'var(--sh-border)'"
          :stroke-width="scenario === 'budget_abort' ? 2.2 : 1.1"
          stroke-dasharray="4 4"
        />
        <text
          x="335"
          y="206"
          text-anchor="middle"
          font-size="10.5"
          :fill="scenario === 'budget_abort' ? 'var(--sh-danger)' : 'var(--vp-c-text-3)'"
          font-weight="600"
        >
          beforeModel abort：抛出 AgentAbortError 立即止损
        </text>

        <!-- 节点 1..7 -->
        <g v-for="item in [
          { id: 'beforeRun', x: 18, w: 94, title: 'beforeRun', sub: '初始化' },
          { id: 'beforeModel', x: 148, w: 94, title: 'beforeModel', sub: '预算/改参' },
          { id: 'model', x: 276, w: 88, title: 'LLM', sub: 'complete()' },
          { id: 'afterModel', x: 396, w: 88, title: 'afterModel', sub: '计费观测' },
          { id: 'beforeTool', x: 516, w: 92, title: 'beforeTool', sub: '审批拦截' },
          { id: 'tool', x: 638, w: 88, title: 'ToolReg', sub: '超时/并发' },
          { id: 'afterTool', x: 756, w: 88, title: 'afterTool', sub: '审计/脱敏' },
        ]" :key="item.id">
          <rect
            :x="item.x"
            y="54"
            :width="item.w"
            height="64"
            rx="10"
            class="pl-node"
            :class="{
              'is-active': isHighlighted(item.id),
              'is-visited': isVisited(item.id),
              'is-danger': isHighlighted(item.id) && (activeStep.phase === 'blocked' || activeStep.phase === 'abort'),
            }"
          />
          <text :x="item.x + item.w / 2" y="81" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--vp-c-text-1)">
            {{ item.title }}
          </text>
          <text :x="item.x + item.w / 2" y="100" text-anchor="middle" font-size="10" fill="var(--vp-c-text-3)">
            {{ item.sub }}
          </text>
        </g>

        <!-- 底部 afterRun 状态条 -->
        <rect
          x="18"
          y="10"
          width="826"
          height="28"
          rx="7"
          :fill="isHighlighted('afterRun') ? 'var(--sh-final-bg)' : 'var(--sh-surface-1)'"
          :stroke="isHighlighted('afterRun') ? 'var(--sh-final)' : 'var(--sh-border)'"
        />
        <text x="431" y="28" text-anchor="middle" font-size="11.5" font-weight="600" fill="var(--vp-c-text-2)">
          外层内核：afterRun（写回 MemoryStore + 观测收尾） / onError（仅真实异常触发，不与 AgentAbortError 混用）
        </text>
      </svg>
    </div>

    <div class="pl-status" :class="`pl-status--${activeStep.phase}`">
      <span class="pl-badge">步骤 {{ stepIndex + 1 }} / {{ activeScenario.steps.length }} · {{ activeStep.label }}</span>
      <span class="pl-note">{{ activeStep.note }}</span>
    </div>
  </div>
</template>

<style scoped>
.pl-wrap {
  margin: 1.5rem 0;
  padding: 1.15rem 1.25rem;
  border: 1px solid var(--sh-border);
  border-radius: var(--sh-r-lg);
  background: var(--sh-surface-1);
}
.pl-head {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: 0.75rem;
  margin-bottom: 0.9rem;
}
.pl-title {
  font-size: 0.98rem;
  font-weight: 700;
  color: var(--vp-c-text-1);
}
.pl-sub {
  font-size: 0.82rem;
  color: var(--vp-c-text-2);
  margin-top: 2px;
}
.pl-controls {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.pl-btn {
  padding: 5px 10px;
  font-size: 0.78rem;
  font-weight: 600;
  border-radius: var(--sh-r-sm);
  border: 1px solid var(--sh-border);
  background: var(--sh-surface-2);
  color: var(--vp-c-text-2);
  cursor: pointer;
}
.pl-btn.on {
  background: var(--sh-thought-bg);
  border-color: var(--sh-thought);
  color: var(--sh-thought);
}
.pl-btn--primary {
  background: var(--sh-action-bg);
  border-color: var(--sh-action);
  color: var(--sh-action);
}
.pl-stage {
  border: 1px solid var(--sh-border);
  border-radius: var(--sh-r-md);
  background: var(--sh-surface-2);
  padding: 0.5rem;
  overflow-x: auto;
}
.pl-svg {
  width: 100%;
  min-width: 680px;
  height: auto;
  display: block;
}
.pl-node {
  fill: var(--sh-surface-1);
  stroke: var(--sh-border-strong);
  stroke-width: 1.4;
  transition: all 0.22s ease;
}
.pl-node.is-visited {
  fill: var(--sh-observe-bg);
  stroke: var(--sh-observe);
}
.pl-node.is-active {
  fill: var(--sh-thought-bg);
  stroke: var(--sh-thought);
  stroke-width: 2.6;
}
.pl-node.is-danger {
  fill: var(--sh-danger-bg);
  stroke: var(--sh-danger);
  stroke-width: 2.6;
}
.pl-status {
  margin-top: 0.85rem;
  padding: 0.65rem 0.85rem;
  border-radius: var(--sh-r-sm);
  border: 1px solid var(--sh-border);
  background: var(--sh-surface-2);
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.6rem;
}
.pl-status--blocked,
.pl-status--abort {
  border-color: var(--sh-danger);
  background: var(--sh-danger-bg);
}
.pl-badge {
  font-size: 0.76rem;
  font-weight: 700;
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--sh-thought-bg);
  color: var(--sh-thought);
}
.pl-status--blocked .pl-badge,
.pl-status--abort .pl-badge {
  background: var(--sh-danger);
  color: #fff;
}
.pl-note {
  font-size: 0.84rem;
  color: var(--vp-c-text-1);
}
</style>
