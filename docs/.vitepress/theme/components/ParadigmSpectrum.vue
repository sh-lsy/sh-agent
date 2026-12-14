<script setup lang="ts">
import { computed, ref } from 'vue';

interface ParadigmItem {
  key: 'workflow' | 'react' | 'plan' | 'reflection';
  label: string;
  en: string;
  control: string;
  planTime: string;
  correction: string;
  cost: string;
  summary: string;
  example: string;
  color: string;
  bg: string;
}

const items: ParadigmItem[] = [
  {
    key: 'workflow',
    label: '固定工作流',
    en: 'Workflow',
    control: '代码写死',
    planTime: '设计时',
    correction: '人工排查',
    cost: '最低、可预测',
    summary: '步骤和分支完全确定，模型只负责单点抽取或生成，不拥有控制流。',
    example: '每日定时拉报表 → 算同比 → 发群通知',
    color: 'var(--vp-c-text-2)',
    bg: 'var(--sh-surface-3)',
  },
  {
    key: 'react',
    label: 'ReAct',
    en: 'Reason + Act',
    control: '模型每轮临场决定',
    planTime: '边想边做',
    correction: '工具 Observation 反馈',
    cost: '轮数 × 逐轮膨胀的上下文',
    summary: '想一步、调工具、看结果再决定下一步，遇到报错把错误文本回灌自愈。',
    example: '开放式问答、实时检索、多工具交叉查询',
    color: 'var(--sh-action)',
    bg: 'var(--sh-action-bg)',
  },
  {
    key: 'plan',
    label: 'Plan-and-Solve',
    en: 'Planner + Executor',
    control: '先全局规划、后逐项执行',
    planTime: '开工前一次性规划',
    correction: '计划结构 + 分步结果隔离',
    cost: '多 1 次规划调用，每步上下文更小',
    summary: '用多条短推理链替代一条长推理链，避免长任务在中途迷航。',
    example: '多阶段数学计算、固定框架的调研分析',
    color: 'var(--sh-observe)',
    bg: 'var(--sh-observe-bg)',
  },
  {
    key: 'reflection',
    label: 'Reflection',
    en: 'Generate → Critique → Refine',
    control: '双角色对抗循环',
    planTime: '按验收标准评审',
    correction: '独立 Critic 挑刺 + 轨迹记忆',
    cost: '最高（每轮至少 2 次计费调用）',
    summary: '用第二个认知模式审查产出，直到结构化 passed=true 或达到轮数上限。',
    example: '生产级代码生成、严格规格的公文与报告',
    color: 'var(--sh-thought)',
    bg: 'var(--sh-thought-bg)',
  },
];

const activeKey = ref<ParadigmItem['key']>('react');
const current = computed(() => items.find((i) => i.key === activeKey.value) ?? items[1]);
</script>

<template>
  <div class="ps-wrap sh-no-print">
    <div class="ps-head">
      <span class="ps-title">控制流光谱：点击切换四个档位</span>
      <span class="ps-hint">从左到右：代码控制权递减，模型自主性与成本递增</span>
    </div>

    <div class="ps-track" role="tablist" aria-label="智能体范式控制流光谱">
      <svg class="ps-svg" viewBox="0 0 800 72" preserveAspectRatio="none" aria-hidden="true">
        <defs>
          <linearGradient id="sh-spectrum-grad" x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stop-color="var(--vp-c-text-3)" stop-opacity="0.45" />
            <stop offset="35%" stop-color="var(--sh-action)" stop-opacity="0.7" />
            <stop offset="68%" stop-color="var(--sh-observe)" stop-opacity="0.7" />
            <stop offset="100%" stop-color="var(--sh-thought)" stop-opacity="0.85" />
          </linearGradient>
        </defs>
        <line x1="60" y1="36" x2="740" y2="36" stroke="url(#sh-spectrum-grad)" stroke-width="6" stroke-linecap="round" />
        <polygon points="748,36 734,29 734,43" fill="var(--sh-thought)" opacity="0.85" />
      </svg>

      <div class="ps-nodes">
        <button
          v-for="item in items"
          :key="item.key"
          type="button"
          role="tab"
          class="ps-node sh-focusable"
          :class="{ 'is-active': activeKey === item.key }"
          :aria-selected="activeKey === item.key"
          :style="activeKey === item.key ? { borderColor: item.color, background: item.bg } : undefined"
          @click="activeKey = item.key"
        >
          <span class="ps-node__dot" :style="{ background: item.color }"></span>
          <span class="ps-node__name">{{ item.label }}</span>
          <span class="ps-node__en">{{ item.en }}</span>
        </button>
      </div>
    </div>

    <div class="ps-detail" role="tabpanel">
      <div class="ps-detail__top">
        <strong class="ps-detail__title" :style="{ color: current.color }">{{ current.label }}</strong>
        <span class="ps-detail__summary">{{ current.summary }}</span>
      </div>
      <div class="ps-grid">
        <div class="ps-cell">
          <span class="ps-cell__k">控制权在谁手里</span>
          <span class="ps-cell__v">{{ current.control }}</span>
        </div>
        <div class="ps-cell">
          <span class="ps-cell__k">何时规划</span>
          <span class="ps-cell__v">{{ current.planTime }}</span>
        </div>
        <div class="ps-cell">
          <span class="ps-cell__k">靠什么纠错</span>
          <span class="ps-cell__v">{{ current.correction }}</span>
        </div>
        <div class="ps-cell">
          <span class="ps-cell__k">成本形态</span>
          <span class="ps-cell__v">{{ current.cost }}</span>
        </div>
      </div>
      <div class="ps-example">
        <span class="ps-example__tag">典型场景</span>
        <span>{{ current.example }}</span>
      </div>
    </div>
  </div>
</template>

<style scoped>
.ps-wrap {
  margin: 20px 0 24px;
  padding: 18px;
  background: var(--sh-surface);
  border: 1px solid var(--sh-border);
  border-radius: var(--sh-radius-lg);
  box-shadow: var(--sh-shadow);
}

.ps-head {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: baseline;
  gap: 8px;
  margin-bottom: 14px;
}

.ps-title {
  font-size: 14px;
  font-weight: 700;
  color: var(--vp-c-text-1);
}

.ps-hint {
  font-size: 12px;
  color: var(--vp-c-text-3);
}

.ps-track {
  position: relative;
  margin-bottom: 14px;
}

.ps-svg {
  width: 100%;
  height: 36px;
  display: block;
}

.ps-nodes {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 10px;
  margin-top: 4px;
}

.ps-node {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 3px;
  padding: 10px 12px;
  background: var(--sh-surface-2);
  border: 1.5px solid var(--sh-border);
  border-radius: var(--sh-radius);
  cursor: pointer;
  text-align: left;
  transition: transform 0.16s var(--sh-ease), border-color 0.16s var(--sh-ease);
}

.ps-node:hover {
  transform: translateY(-1px);
  border-color: var(--sh-border-strong);
}

.ps-node__dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
}

.ps-node__name {
  font-size: 13px;
  font-weight: 700;
  color: var(--vp-c-text-1);
}

.ps-node__en {
  font-size: 11px;
  color: var(--vp-c-text-3);
  font-family: var(--vp-font-family-mono);
}

.ps-detail {
  padding: 14px 16px;
  background: var(--sh-surface-2);
  border: 1px solid var(--sh-border);
  border-radius: var(--sh-radius);
}

.ps-detail__top {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 10px;
  margin-bottom: 12px;
}

.ps-detail__title {
  font-size: 15px;
}

.ps-detail__summary {
  font-size: 13px;
  color: var(--vp-c-text-2);
}

.ps-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 10px;
  margin-bottom: 10px;
}

.ps-cell {
  padding: 8px 10px;
  background: var(--sh-surface);
  border: 1px solid var(--sh-border);
  border-radius: var(--sh-radius-sm);
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.ps-cell__k {
  font-size: 11px;
  color: var(--vp-c-text-3);
}

.ps-cell__v {
  font-size: 12.5px;
  font-weight: 600;
  color: var(--vp-c-text-1);
}

.ps-example {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 12.5px;
  color: var(--vp-c-text-2);
}

.ps-example__tag {
  padding: 1px 7px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 600;
  background: var(--sh-surface-3);
  color: var(--vp-c-text-1);
}

@media (max-width: 720px) {
  .ps-nodes,
  .ps-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
</style>
