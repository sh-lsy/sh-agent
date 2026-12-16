<script setup lang="ts">
import { ref, computed, onBeforeUnmount } from 'vue';

type ScenarioId = 'success' | 'input_needed' | 'failed';

interface StateStep {
  state: 'submitted' | 'working' | 'input-required' | 'completed' | 'failed';
  label: string;
  detail: string;
}

const SCENARIOS: Record<ScenarioId, { title: string; agent: string; skill: string; steps: StateStep[] }> = {
  success: {
    title: '标准跨智能体委派',
    agent: 'research-specialist',
    skill: 'tech-research（技术调研）',
    steps: [
      { state: 'submitted', label: 'submitted', detail: '路由根据 Agent Card 命中 research-specialist，创建 Task 并持久化初始状态。' },
      { state: 'working', label: 'working', detail: '远端智能体异步执行调研与交叉核验，可通过流式事件或 Webhook 汇报进度。' },
      { state: 'completed', label: 'completed', detail: '任务完成并交付标准 Artifact（research-report.md），调用方按 taskId 随时回查。' },
    ],
  },
  input_needed: {
    title: '长任务中途补充输入',
    agent: 'code-reviewer',
    skill: 'code-review（代码审查）',
    steps: [
      { state: 'submitted', label: 'submitted', detail: '主控 Agent 将 PR 审查任务委派给 code-reviewer。' },
      { state: 'working', label: 'working', detail: 'code-reviewer 扫描变更后发现涉及安全边界，需要确认目标运行环境。' },
      { state: 'input-required', label: 'input-required', detail: '任务挂起等待补充参数（不丢状态），人类或主控 Agent 补传信息后继续执行。' },
      { state: 'completed', label: 'completed', detail: '收到补充说明后继续审查并产出 review-report.md 产物。' },
    ],
  },
  failed: {
    title: '执行异常与安全兜底',
    agent: 'code-reviewer',
    skill: 'code-review（代码审查）',
    steps: [
      { state: 'submitted', label: 'submitted', detail: '任务创建成功，分配 taskId。' },
      { state: 'working', label: 'working', detail: '目标 Agent 执行期间触发上游接口超时或内部异常。' },
      { state: 'failed', label: 'failed', detail: 'A2A Router 捕获异常并将任务安全落盘为 failed + error 原因，绝不拖垮主控进程。' },
    ],
  },
};

const scenario = ref<ScenarioId>('success');
const idx = ref(0);
const playing = ref(false);
let timer: ReturnType<typeof setInterval> | null = null;

const curScenario = computed(() => SCENARIOS[scenario.value]);
const curStep = computed(() => curScenario.value.steps[idx.value] ?? curScenario.value.steps[0]);

function stop() {
  playing.value = false;
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
}

function choose(id: ScenarioId) {
  stop();
  scenario.value = id;
  idx.value = 0;
}

function togglePlay() {
  if (playing.value) {
    stop();
    return;
  }
  playing.value = true;
  if (idx.value >= curScenario.value.steps.length - 1) idx.value = 0;
  timer = setInterval(() => {
    if (idx.value < curScenario.value.steps.length - 1) idx.value += 1;
    else stop();
  }, 1150);
}

onBeforeUnmount(stop);
</script>

<template>
  <div class="a2a-wrap sh-no-print">
    <div class="a2a-head">
      <div>
        <div class="a2a-title">A2A v1.0 任务生命周期与 Agent Card 技能路由</div>
        <div class="a2a-sub">命中 Agent：<strong>{{ curScenario.agent }}</strong> · 技能：{{ curScenario.skill }}</div>
      </div>
      <div class="a2a-tabs">
        <button
          v-for="(s, k) in SCENARIOS"
          :key="k"
          type="button"
          class="a2a-btn sh-focusable"
          :class="{ active: scenario === k }"
          @click="choose(k as ScenarioId)"
        >
          {{ s.title }}
        </button>
      </div>
    </div>

    <div class="a2a-track">
      <div
        v-for="(st, i) in curScenario.steps"
        :key="`${scenario}-${st.state}`"
        class="a2a-node"
        :class="[
          `st-${st.state}`,
          { active: i === idx, passed: i < idx },
        ]"
        @click="stop(); idx = i"
      >
        <div class="a2a-step-num">{{ i + 1 }}</div>
        <div class="a2a-step-name">{{ st.label }}</div>
      </div>
    </div>

    <div class="a2a-panel">
      <div class="a2a-panel-top">
        <span class="a2a-badge" :class="`st-${curStep.state}`">当前状态：{{ curStep.label }}</span>
        <button type="button" class="a2a-btn sh-focusable" @click="togglePlay">
          {{ playing ? '暂停' : '演示状态流转' }}
        </button>
      </div>
      <div class="a2a-desc">{{ curStep.detail }}</div>
    </div>
  </div>
</template>

<style scoped>
.a2a-wrap {
  margin: 18px 0;
  padding: 16px;
  border: 1px solid var(--sh-border);
  border-radius: var(--sh-radius-lg);
  background: var(--sh-surface);
  box-shadow: var(--sh-shadow);
}
.a2a-head {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: 10px;
  margin-bottom: 14px;
}
.a2a-title { font-weight: 700; font-size: 15px; }
.a2a-sub { font-size: 12.5px; color: var(--vp-c-text-2); margin-top: 2px; }
.a2a-tabs { display: flex; flex-wrap: wrap; gap: 6px; }
.a2a-btn {
  padding: 5px 10px;
  border-radius: var(--sh-radius-sm);
  border: 1px solid var(--sh-border);
  background: var(--sh-surface-2);
  font-size: 12px;
  cursor: pointer;
}
.a2a-btn.active {
  border-color: var(--sh-action);
  background: var(--sh-action-bg);
  color: var(--sh-action);
  font-weight: 600;
}
.a2a-track {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  margin-bottom: 12px;
}
.a2a-node {
  flex: 1 1 120px;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px 12px;
  border-radius: var(--sh-radius);
  border: 1px solid var(--sh-border);
  background: var(--sh-surface-2);
  cursor: pointer;
  transition: all 0.2s var(--sh-ease);
}
.a2a-node.passed { opacity: 0.72; }
.a2a-node.active {
  border-color: var(--sh-action);
  background: var(--sh-action-bg);
  transform: translateY(-2px);
}
.a2a-node.active.st-completed { border-color: var(--sh-observe); background: var(--sh-observe-bg); }
.a2a-node.active.st-input-required { border-color: var(--sh-final); background: var(--sh-final-bg); }
.a2a-node.active.st-failed { border-color: var(--sh-danger); background: var(--sh-danger-bg); }
.a2a-step-num {
  width: 22px;
  height: 22px;
  border-radius: 99px;
  background: var(--sh-surface);
  border: 1px solid var(--sh-border-strong);
  display: grid;
  place-items: center;
  font-size: 11.5px;
  font-weight: 700;
}
.a2a-step-name {
  font-family: var(--vp-font-family-mono);
  font-size: 12.5px;
  font-weight: 600;
}
.a2a-panel {
  padding: 12px;
  border-radius: var(--sh-radius);
  background: var(--sh-surface-2);
  border: 1px solid var(--sh-border);
}
.a2a-panel-top {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
  margin-bottom: 8px;
}
.a2a-badge {
  font-family: var(--vp-font-family-mono);
  font-size: 12px;
  font-weight: 700;
  padding: 2px 9px;
  border-radius: 99px;
  background: var(--sh-action-bg);
  color: var(--sh-action);
}
.a2a-badge.st-completed { background: var(--sh-observe-bg); color: var(--sh-observe); }
.a2a-badge.st-input-required { background: var(--sh-final-bg); color: var(--sh-final); }
.a2a-badge.st-failed { background: var(--sh-danger-bg); color: var(--sh-danger); }
.a2a-desc { font-size: 13px; line-height: 1.55; }
</style>
