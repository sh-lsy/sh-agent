<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue';
import type { TravelNodeName } from '@apps/types.js';

type BranchId = 'direct' | 'revise';
type DiagramNode = TravelNodeName | 'end';
type EdgeId =
  | 'gather->draft'
  | 'draft->evaluate'
  | 'evaluate->revise'
  | 'revise->evaluate'
  | 'evaluate->end';

interface NodeBox {
  id: TravelNodeName;
  label: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

interface FlowStep {
  node: DiagramNode;
  edge: EdgeId | null;
  title: string;
  detail: string;
  meta: string[];
}

const TRAVEL_REWARD_WEIGHTS = {
  budget_compliance: 0.35,
  days_coverage: 0.25,
  preference_match: 0.25,
  weather_adaptation: 0.15,
} as const;

const TRAVEL_PASS_THRESHOLD = 0.7;
const TRAVEL_MEAL_COST_PER_DAY = 80;
const TRAVEL_LOCAL_TRANSPORT_COST_PER_DAY = 30;

const NODE_BOXES: NodeBox[] = [
  { id: 'gather_context', label: '并行收集上下文', x: 30, y: 54, w: 168, h: 68 },
  { id: 'draft_itinerary', label: '确定性生成初稿', x: 276, y: 54, w: 168, h: 68 },
  { id: 'evaluate_itinerary', label: '四维奖励评估', x: 540, y: 54, w: 186, h: 68 },
  { id: 'revise_itinerary', label: '自动降本修订', x: 318, y: 238, w: 178, h: 68 },
];

const REWARD_ROWS = Object.entries(TRAVEL_REWARD_WEIGHTS) as Array<
  [keyof typeof TRAVEL_REWARD_WEIGHTS, number]
>;

const BRANCHES: Record<BranchId, { label: string; hint: string; steps: FlowStep[] }> = {
  direct: {
    label: '达标直达 END',
    hint: '预算合规且总分 ≥ 0.7，无修订直接结束',
    steps: [
      {
        node: 'gather_context',
        edge: null,
        title: 'gather_context · 并行调用 3 个工具',
        detail:
          'Promise.all 并行执行 get_city_weather、search_attractions、search_hotels；工具输出与耗时原样写入轨迹，事实只来自工具返回。',
        meta: ['get_city_weather', 'search_attractions', 'search_hotels'],
      },
      {
        node: 'draft_itinerary',
        edge: 'gather->draft',
        title: 'draft_itinerary · 确定性贪心规划',
        detail:
          '按偏好命中数 → 评分 → 票价排序，每天安排 2 个景点（packed 为 3 个）；雨天优先室内。住宿按 max(0, days - 1) 晚计，餐饮与交通按统一口径入账。',
        meta: [
          `餐饮 ¥${TRAVEL_MEAL_COST_PER_DAY}/人/天`,
          `交通 ¥${TRAVEL_LOCAL_TRANSPORT_COST_PER_DAY}/人/天`,
          '偏好含 relaxation 默认选高端酒店',
        ],
      },
      {
        node: 'evaluate_itinerary',
        edge: 'draft->evaluate',
        title: 'evaluate_itinerary · 四维奖励打分',
        detail:
          '纯函数评估预算合规、日程覆盖、偏好匹配与雨天适配。只要 totalCost ≤ budget 且加权总分达到及格线，条件边直接走向 END。',
        meta: [
          `权重 ${REWARD_ROWS.map(([key, weight]) => `${key} ${weight}`).join(' / ')}`,
          `TRAVEL_PASS_THRESHOLD = ${TRAVEL_PASS_THRESHOLD}`,
        ],
      },
      {
        node: 'end',
        edge: 'evaluate->end',
        title: 'END · 无需修订',
        detail:
          '条件边返回 GRAPH_END：初稿预算合规且评估达标，revisions 保持 0，直接交付行程与四维评分。',
        meta: ['revisions = 0', 'maxSteps: 12'],
      },
    ],
  },
  revise: {
    label: '超预算触发修订',
    hint: '超预算或未达标，且 revisions < 1 时进入修订闭环',
    steps: [
      {
        node: 'gather_context',
        edge: null,
        title: 'gather_context · 并行调用 3 个工具',
        detail:
          '先拿到天气、景点与酒店三份事实数据；后续规划与修订只能在工具检索结果里挑选，不允许模型凭空生成价格。',
        meta: ['get_city_weather', 'search_attractions', 'search_hotels'],
      },
      {
        node: 'draft_itinerary',
        edge: 'gather->draft',
        title: 'draft_itinerary · 生成初稿',
        detail:
          '初稿先按当前偏好与酒店档次生成；如果初稿总花费超过预算，或四维总分未达 0.7，下一步评估就会触发条件边。',
        meta: [
          `餐饮 ¥${TRAVEL_MEAL_COST_PER_DAY}/人/天`,
          `交通 ¥${TRAVEL_LOCAL_TRANSPORT_COST_PER_DAY}/人/天`,
        ],
      },
      {
        node: 'evaluate_itinerary',
        edge: 'draft->evaluate',
        title: 'evaluate_itinerary · 初稿评估',
        detail:
          '计算 4 维加权总分与 budgetCompliant。即使总分过线，只要 totalCost > budget，条件边仍会独立触发修订；预算容差只影响打分，不放行超支。',
        meta: [
          `权重 ${REWARD_ROWS.map(([key, weight]) => `${key} ${weight}`).join(' / ')}`,
          `及格线 ${TRAVEL_PASS_THRESHOLD}`,
        ],
      },
      {
        node: 'revise_itinerary',
        edge: 'evaluate->revise',
        title: 'revise_itinerary · 条件边触发自动修订',
        detail:
          '修订分三层：① 酒店逐级降档 premium → standard → budget；② 仍超预算时按门票从高到低替换为更便宜且未使用的景点（雨天保持 indoor）；③ 未超预算但未达标时补齐雨天提醒并优化偏好匹配。',
        meta: ['条件：超预算或未达标 且 revisions < 1', '每次修订立即重算总花费'],
      },
      {
        node: 'evaluate_itinerary',
        edge: 'revise->evaluate',
        title: 'evaluate_itinerary · 修订后复评',
        detail:
          '修订稿回到同一评估节点重新打分；此时 revisions = 1，已经达到自动修订上限，条件边无论结果如何都会结束，避免死循环。',
        meta: ['revisions = 1', '条件边下一跳：GRAPH_END'],
      },
      {
        node: 'end',
        edge: 'evaluate->end',
        title: 'END · 交付修订稿与真实评分',
        detail:
          '最多自动修订 1 轮（state.revisions < 1），运行时再用 maxSteps: 12 兜底。若候选都试过仍超预算，修订会如实记录「未找到可进一步降本或优化的项目」。',
        meta: ['自动修订上限 1 次', 'maxSteps: 12'],
      },
    ],
  },
};

const branch = ref<BranchId>('revise');
const stepIdx = ref(0);
const playing = ref(false);
let timer: ReturnType<typeof setInterval> | null = null;

const sequence = computed(() => BRANCHES[branch.value].steps);
const safeStepIdx = computed(() => Math.min(stepIdx.value, sequence.value.length - 1));
const currentStep = computed<FlowStep>(() => sequence.value[safeStepIdx.value] ?? sequence.value[0]!);
const activeEdge = computed<EdgeId | null>(() => currentStep.value.edge);
const passedNodes = computed(
  () => new Set(sequence.value.slice(0, safeStepIdx.value).map((step) => step.node))
);

function stop() {
  playing.value = false;
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
}

function setBranch(next: BranchId) {
  if (branch.value === next) return;
  stop();
  branch.value = next;
  stepIdx.value = 0;
}

function jumpToNode(id: DiagramNode) {
  stop();
  if (id === 'revise_itinerary' && branch.value === 'direct') {
    branch.value = 'revise';
    stepIdx.value = 3;
    return;
  }
  const idx = sequence.value.findIndex((step) => step.node === id);
  if (idx >= 0) stepIdx.value = idx;
}

function prevStep() {
  stop();
  stepIdx.value = Math.max(0, safeStepIdx.value - 1);
}

function nextStep() {
  stop();
  stepIdx.value = Math.min(sequence.value.length - 1, safeStepIdx.value + 1);
}

function resetFlow() {
  stop();
  stepIdx.value = 0;
}

function togglePlay() {
  if (playing.value) {
    stop();
    return;
  }
  if (safeStepIdx.value >= sequence.value.length - 1) stepIdx.value = 0;
  playing.value = true;
  timer = setInterval(() => {
    if (safeStepIdx.value < sequence.value.length - 1) stepIdx.value += 1;
    else stop();
  }, 1450);
}

function edgeMarker(edge: EdgeId): string {
  return activeEdge.value === edge ? 'url(#tg-arrow-active)' : 'url(#tg-arrow)';
}

onBeforeUnmount(stop);
</script>

<template>
  <div class="tg-wrap sh-no-print">
    <div class="tg-head">
      <div class="tg-head-main">
        <div class="tg-title">旅行助手 StateGraph 编排图解：4 节点 + 单轮自动修订闭环</div>
        <div class="tg-sub">
          createStateGraph&lt;TravelGraphState&gt;() · 节点名严格对齐 TravelNodeName · 条件边最多触发 1 轮
          revise_itinerary
        </div>
      </div>
      <div class="tg-branches">
        <button
          v-for="(b, key) in BRANCHES"
          :key="key"
          type="button"
          class="tg-btn sh-focusable"
          :class="{ active: branch === key }"
          @click="setBranch(key as BranchId)"
        >
          {{ b.label }}
        </button>
      </div>
    </div>

    <div class="tg-branch-hint">
      <span class="tg-branch-dot" :class="branch" />
      <span>{{ BRANCHES[branch].hint }}</span>
    </div>

    <div class="tg-stage">
      <svg
        class="tg-svg"
        viewBox="0 0 920 340"
        role="img"
        aria-label="旅行助手 StateGraph：gather_context、draft_itinerary、evaluate_itinerary、revise_itinerary 四节点状态图"
      >
        <defs>
          <marker
            id="tg-arrow"
            viewBox="0 0 10 10"
            refX="8"
            refY="5"
            markerWidth="7"
            markerHeight="7"
            orient="auto-start-reverse"
          >
            <path d="M 0 0 L 10 5 L 0 10 z" class="tg-arrow-head" />
          </marker>
          <marker
            id="tg-arrow-active"
            viewBox="0 0 10 10"
            refX="8"
            refY="5"
            markerWidth="7"
            markerHeight="7"
            orient="auto-start-reverse"
          >
            <path d="M 0 0 L 10 5 L 0 10 z" class="tg-arrow-head-active" />
          </marker>
        </defs>

        <!-- 条件边：evaluate -> revise -->
        <path
          d="M 612 124 C 590 178 510 204 476 236"
          class="tg-edge"
          :class="{ active: activeEdge === 'evaluate->revise' }"
          :marker-end="edgeMarker('evaluate->revise')"
        />
        <!-- 回流边：revise -> evaluate -->
        <path
          d="M 346 236 C 320 190 390 136 524 108"
          class="tg-edge"
          :class="{ active: activeEdge === 'revise->evaluate' }"
          :marker-end="edgeMarker('revise->evaluate')"
        />
        <!-- 主链路 -->
        <path
          d="M 200 88 L 274 88"
          class="tg-edge"
          :class="{ active: activeEdge === 'gather->draft' }"
          :marker-end="edgeMarker('gather->draft')"
        />
        <path
          d="M 446 88 L 538 88"
          class="tg-edge"
          :class="{ active: activeEdge === 'draft->evaluate' }"
          :marker-end="edgeMarker('draft->evaluate')"
        />
        <path
          d="M 728 88 L 788 88"
          class="tg-edge"
          :class="{ active: activeEdge === 'evaluate->end' }"
          :marker-end="edgeMarker('evaluate->end')"
        />

        <text x="616" y="158" class="tg-edge-label">超预算或未达标</text>
        <text x="616" y="172" class="tg-edge-label">且 revisions &lt; 1</text>
        <text x="212" y="166" class="tg-edge-label">修订后再次评估</text>

        <g
          v-for="node in NODE_BOXES"
          :key="node.id"
          class="tg-node"
          :class="{
            active: currentStep.node === node.id,
            passed: passedNodes.has(node.id),
            muted: node.id === 'revise_itinerary' && branch === 'direct',
          }"
          role="button"
          tabindex="0"
          :aria-label="`查看节点 ${node.id} 说明`"
          @click="jumpToNode(node.id)"
          @keydown.enter.prevent="jumpToNode(node.id)"
          @keydown.space.prevent="jumpToNode(node.id)"
        >
          <title>{{ node.id }} · {{ node.label }}</title>
          <rect :x="node.x" :y="node.y" :width="node.w" :height="node.h" rx="12" />
          <text :x="node.x + node.w / 2" :y="node.y + 29" text-anchor="middle" class="tg-node-name">
            {{ node.id }}
          </text>
          <text :x="node.x + node.w / 2" :y="node.y + 49" text-anchor="middle" class="tg-node-cn">
            {{ node.label }}
          </text>
        </g>

        <g
          class="tg-end-node"
          :class="{ active: currentStep.node === 'end', passed: passedNodes.has('end') }"
          role="button"
          tabindex="0"
          aria-label="查看结束节点说明"
          @click="jumpToNode('end')"
          @keydown.enter.prevent="jumpToNode('end')"
          @keydown.space.prevent="jumpToNode('end')"
        >
          <rect x="790" y="66" width="92" height="44" rx="22" />
          <text x="836" y="93" text-anchor="middle" class="tg-end-text">END</text>
        </g>
      </svg>
    </div>

    <div class="tg-controls">
      <div class="tg-step-count">
        步骤 <strong>{{ safeStepIdx + 1 }}</strong> / {{ sequence.length }}
        <span class="tg-step-node">{{ currentStep.node }}</span>
      </div>
      <div class="tg-actions">
        <button type="button" class="tg-btn sh-focusable" @click="resetFlow">重置</button>
        <button type="button" class="tg-btn sh-focusable" :disabled="safeStepIdx === 0" @click="prevStep">
          上一步
        </button>
        <button
          type="button"
          class="tg-btn sh-focusable"
          :disabled="safeStepIdx === sequence.length - 1"
          @click="nextStep"
        >
          下一步
        </button>
        <button type="button" class="tg-btn primary sh-focusable" @click="togglePlay">
          {{ playing ? '暂停' : '自动播放' }}
        </button>
      </div>
    </div>

    <div class="tg-detail" :class="{ 'node-end': currentStep.node === 'end' }">
      <div class="tg-detail-title">{{ currentStep.title }}</div>
      <div class="tg-detail-text">{{ currentStep.detail }}</div>
      <div class="tg-meta">
        <span v-for="item in currentStep.meta" :key="item" class="tg-meta-chip">{{ item }}</span>
      </div>
    </div>

    <div class="tg-foot">
      <div class="tg-foot-item">
        <span class="tg-foot-key">4 维权重</span>
        <span class="tg-foot-val">
          budget_compliance 0.35 · days_coverage 0.25 · preference_match 0.25 · weather_adaptation 0.15
        </span>
      </div>
      <div class="tg-foot-item">
        <span class="tg-foot-key">硬边界</span>
        <span class="tg-foot-val">
          TRAVEL_PASS_THRESHOLD = 0.7 · 自动修订 revisions &lt; 1 · 运行时 maxSteps = 12
        </span>
      </div>
      <div class="tg-foot-item">
        <span class="tg-foot-key">统一口径</span>
        <span class="tg-foot-val">
          住宿 max(0, days - 1) 晚 · 餐饮 {{ TRAVEL_MEAL_COST_PER_DAY }} 元/人/天 · 市内交通
          {{ TRAVEL_LOCAL_TRANSPORT_COST_PER_DAY }} 元/人/天
        </span>
      </div>
    </div>
  </div>
</template>

<style scoped>
.tg-wrap {
  margin: 20px 0;
  padding: 16px;
  border: 1px solid var(--sh-border);
  border-radius: var(--sh-radius-lg);
  background: var(--sh-surface);
  box-shadow: var(--sh-shadow);
  color: var(--vp-c-text-1);
}
.tg-head {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: flex-start;
  gap: 10px;
}
.tg-head-main {
  min-width: 0;
  flex: 1 1 320px;
}
.tg-title {
  font-weight: 700;
  font-size: 15px;
  line-height: 1.4;
}
.tg-sub {
  margin-top: 3px;
  font-size: 12.5px;
  line-height: 1.5;
  color: var(--vp-c-text-2);
  word-break: break-word;
}
.tg-branches,
.tg-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.tg-btn {
  padding: 5px 10px;
  border-radius: var(--sh-radius-sm);
  border: 1px solid var(--sh-border);
  background: var(--vp-c-bg-soft);
  color: var(--vp-c-text-1);
  font-size: 12px;
  line-height: 1.4;
  cursor: pointer;
  transition:
    border-color 0.18s var(--sh-ease),
    background 0.18s var(--sh-ease),
    color 0.18s var(--sh-ease);
}
.tg-btn:hover:not(:disabled) {
  border-color: var(--sh-border-strong);
}
.tg-btn.active {
  border-color: var(--sh-action);
  background: var(--sh-action-bg);
  color: var(--sh-action);
  font-weight: 600;
}
.tg-btn.primary {
  border-color: var(--sh-action);
  background: var(--sh-action);
  color: var(--sh-surface);
  font-weight: 600;
}
.tg-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
.tg-branch-hint {
  display: flex;
  align-items: center;
  gap: 7px;
  margin-top: 10px;
  padding: 7px 10px;
  border-radius: var(--sh-radius-sm);
  background: var(--vp-c-bg-soft);
  border: 1px solid var(--sh-border);
  font-size: 12px;
  color: var(--vp-c-text-2);
}
.tg-branch-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  flex: none;
  background: var(--sh-observe);
}
.tg-branch-dot.revise {
  background: var(--sh-final);
}
.tg-stage {
  margin: 12px 0 8px;
  border-radius: var(--sh-radius);
  border: 1px solid var(--sh-border);
  background: var(--vp-c-bg-soft);
  overflow: hidden;
}
.tg-svg {
  display: block;
  width: 100%;
  height: auto;
}
.tg-edge {
  fill: none;
  stroke: var(--sh-border-strong);
  stroke-width: 1.6;
  transition: stroke 0.2s var(--sh-ease);
}
.tg-edge.active {
  stroke: var(--sh-action);
  stroke-width: 2.4;
  stroke-dasharray: 7 6;
  animation: tg-dash 0.8s linear infinite;
}
.tg-arrow-head {
  fill: var(--sh-border-strong);
}
.tg-arrow-head-active {
  fill: var(--sh-action);
}
.tg-node {
  cursor: pointer;
  outline: none;
}
.tg-node rect {
  fill: var(--sh-surface);
  stroke: var(--sh-border);
  stroke-width: 1.4;
  transition:
    fill 0.2s var(--sh-ease),
    stroke 0.2s var(--sh-ease);
}
.tg-node:hover rect {
  stroke: var(--sh-border-strong);
}
.tg-node.passed rect {
  stroke: var(--sh-observe);
}
.tg-node.active rect {
  fill: var(--sh-action-bg);
  stroke: var(--sh-action);
  stroke-width: 2.2;
}
.tg-node.muted {
  opacity: 0.55;
}
.tg-node.muted.active {
  opacity: 1;
}
.tg-node:focus-visible rect,
.tg-end-node:focus-visible rect {
  stroke: var(--vp-c-brand-1);
  stroke-width: 2.4;
}
.tg-node-name {
  fill: var(--sh-action);
  font-family: var(--vp-font-family-mono);
  font-size: 11.5px;
  font-weight: 700;
  pointer-events: none;
}
.tg-node-cn {
  fill: var(--vp-c-text-2);
  font-size: 11.5px;
  pointer-events: none;
}
.tg-end-node {
  cursor: pointer;
  outline: none;
}
.tg-end-node rect {
  fill: var(--sh-surface);
  stroke: var(--sh-border);
  stroke-width: 1.4;
  transition:
    fill 0.2s var(--sh-ease),
    stroke 0.2s var(--sh-ease);
}
.tg-end-node.passed rect {
  stroke: var(--sh-observe);
}
.tg-end-node.active rect {
  fill: var(--sh-observe-bg);
  stroke: var(--sh-observe);
  stroke-width: 2.2;
}
.tg-end-text {
  fill: var(--vp-c-text-1);
  font-family: var(--vp-font-family-mono);
  font-size: 13px;
  font-weight: 800;
  pointer-events: none;
}
.tg-edge-label {
  fill: var(--vp-c-text-2);
  font-size: 10.5px;
}
.tg-controls {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
  margin-top: 8px;
}
.tg-step-count {
  font-size: 12px;
  color: var(--vp-c-text-2);
}
.tg-step-count strong {
  color: var(--vp-c-text-1);
  font-family: var(--vp-font-family-mono);
}
.tg-step-node {
  margin-left: 7px;
  padding: 1px 6px;
  border-radius: 99px;
  border: 1px solid var(--sh-border);
  background: var(--vp-c-bg-soft);
  font-family: var(--vp-font-family-mono);
  font-size: 11px;
  color: var(--vp-c-text-1);
}
.tg-detail {
  margin-top: 10px;
  padding: 11px 12px;
  border-radius: var(--sh-radius);
  border: 1px solid var(--sh-border);
  border-left: 4px solid var(--sh-action);
  background: var(--vp-c-bg-soft);
}
.tg-detail.node-end {
  border-left-color: var(--sh-observe);
}
.tg-detail-title {
  font-size: 13px;
  font-weight: 700;
  line-height: 1.5;
}
.tg-detail-text {
  margin-top: 4px;
  font-size: 12.5px;
  line-height: 1.65;
  color: var(--vp-c-text-2);
  word-break: break-word;
}
.tg-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 8px;
}
.tg-meta-chip {
  font-family: var(--vp-font-family-mono);
  font-size: 11px;
  line-height: 1.5;
  padding: 2px 7px;
  border-radius: 5px;
  background: var(--sh-surface);
  border: 1px solid var(--sh-border);
  color: var(--vp-c-text-2);
  word-break: break-word;
}
.tg-foot {
  display: grid;
  gap: 5px;
  margin-top: 10px;
  padding-top: 10px;
  border-top: 1px dashed var(--sh-border);
  font-size: 11.5px;
  line-height: 1.55;
}
.tg-foot-item {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.tg-foot-key {
  flex: none;
  font-weight: 700;
  color: var(--vp-c-text-1);
}
.tg-foot-val {
  min-width: 0;
  color: var(--vp-c-text-2);
  font-family: var(--vp-font-family-mono);
  word-break: break-word;
}
@keyframes tg-dash {
  to {
    stroke-dashoffset: -13;
  }
}
@media (max-width: 640px) {
  .tg-wrap {
    padding: 12px;
  }
  .tg-stage {
    margin-top: 10px;
  }
}
</style>
