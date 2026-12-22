<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue';

interface LoopStep {
  id: string;
  num: number;
  title: string;
  short: string;
  events: string[];
  detail: string;
  facts: string[];
}

const DEFAULT_EMBEDDING_DIMENSIONS = 128;
const DEFAULT_REFLECTION_INTERVAL = 2;
const DEFAULT_MAX_RECENT_DIALOGUES = 12;
const REFLECTION_IMPORTANCE = 0.85;

// 与 learning/05-applications/src/cyber-town/world.ts 一致
const LOCATIONS = [
  { id: 'plaza', name: '中央广场', kind: 'outdoor', x: 50, y: 50 },
  { id: 'cafe', name: '晨光咖啡馆', kind: 'commercial', x: 26, y: 34 },
  { id: 'library', name: '静思图书馆', kind: 'public', x: 74, y: 30 },
  { id: 'park', name: '河畔公园', kind: 'outdoor', x: 22, y: 72 },
  { id: 'office', name: '创客工作室', kind: 'commercial', x: 76, y: 70 },
  { id: 'market', name: '街角市集', kind: 'outdoor', x: 52, y: 84 },
] as const;

const RESIDENTS = [
  {
    id: 'lin-shen',
    name: '林深',
    occupation: '系统架构师',
    traits: ['理性', '克制', '条理清晰', '慢热'],
    openness: 0.62,
    seedCount: 4,
  },
  {
    id: 'su-wan',
    name: '苏晚',
    occupation: '晨光咖啡馆主理人',
    traits: ['热情', '细致', '善于倾听', '爱操心'],
    openness: 0.78,
    seedCount: 4,
  },
  {
    id: 'zhou-ming',
    name: '周明',
    occupation: '独立产品设计师',
    traits: ['好奇', '跳脱', '爱观察', '点子多'],
    openness: 0.93,
    seedCount: 4,
  },
  {
    id: 'chen-che',
    name: '陈澈',
    occupation: '数据研究员',
    traits: ['严谨', '爱观察', '耐心', '慢热'],
    openness: 0.7,
    seedCount: 4,
  },
] as const;

const PRESET_EVENTS = [
  {
    id: 'preset-rain-plaza',
    title: '中央广场突然下起大雨',
    scope: 'global',
    locationId: 'plaza',
    impact: '户外地点暂不适合久留，居民倾向改去咖啡馆、图书馆或工作室避雨。',
  },
  {
    id: 'preset-cafe-pour-over',
    title: '晨光咖啡馆举办手冲新品品鉴会',
    scope: 'location',
    locationId: 'cafe',
    impact: '咖啡馆人气上升，居民聊起手冲新品的风味与包装。',
  },
  {
    id: 'preset-library-outage',
    title: '图书馆临时停电一小时',
    scope: 'location',
    locationId: 'library',
    impact: '图书馆阅览暂停，居民转向咖啡馆或工作室继续手头的事。',
  },
] as const;

const MEMORY_LAYERS = [
  { label: '种子记忆', kind: 'semantic', importance: 0.6, note: '初始化按 12 小时间隔错开 createdAt' },
  { label: '突发事件', kind: 'episodic', importance: 0.8, note: 'knownBy 去重，每位居民只写一次' },
  { label: '对话双写', kind: 'episodic', importance: 0.6, note: '说话者与倾听者各写一条第一人称记忆' },
  { label: '周期反思', kind: 'semantic', importance: REFLECTION_IMPORTANCE, note: '每 2 Tick，带【反思】前缀' },
];

const STEPS: LoopStep[] = [
  {
    id: 'move',
    num: 1,
    title: '作息 / 突发事件驱动移动',
    short: '移动',
    events: ['town_move'],
    detail:
      'routineAt(profile, tick) 先按 formatTickTime(tick) 找到当前作息。decideMove 检查已知的破坏性事件（雨 / 停电 / 关闭 / 闭馆 / 取消 / 故障 / 施工 / 暂停）：若目标地点被阻断，就从当前地点的相邻地点里找室内去处；若目标未被阻断且存在吸引力事件，openness ≥ 0.75 的居民会临时改道。',
    facts: [
      'formatTickTime(0) = 08:00，每 Tick +2 小时',
      '邻接地点优先；找不到室内则回退任意非 outdoor 地点',
      '高开放性：周明 0.93、苏晚 0.78',
    ],
  },
  {
    id: 'perceive',
    num: 2,
    title: '感知地点、同处居民与未处理事件',
    short: '感知',
    events: ['town_event_injected'],
    detail:
      '居民感知当前地点、同处一地的居民以及尚未处理的事件。global 事件所有居民可见；location 事件只在该地点可见；resident 事件按 targetResidentIds 定向。首次感知时补写一条 episodic 事件记忆（importance: 0.8），写入内容形如【突发事件】标题：描述（影响：…）。',
    facts: [
      '事件作用域：global / location / resident',
      '注入时受影响居民 currentGoal = 关注「事件标题」',
      '同一事件每位居民只写一次事件记忆',
    ],
  },
  {
    id: 'retrieve',
    num: 3,
    title: '个人 VectorMemoryStore Top-3 检索',
    short: '记忆检索',
    events: ['town_memory_hit'],
    detail:
      '每位居民拥有独立的 createVectorMemoryStore(createHashEmbedder(128))。查询词由地点、正在做的事、同行的人、相关突发事件与「回忆相关的小镇经历」拼成；混合打分融合 0.65 向量 + 0.35 关键词，再乘重要度与时间衰减因子，取 Top-3 写入 state.memoryHits。',
    facts: [
      'score = relevance × (0.8 + 0.2·importance) × (0.8 + 0.2·recency)',
      'α = 0.65，topK = 3，minScore = 0.05',
      '冒泡排序依据：score ↓ / createdAt ↓ / id ↑',
    ],
  },
  {
    id: 'dialogue',
    num: 4,
    title: '同地点居民经 A2A 委派对话',
    short: 'A2A 对话',
    events: ['a2a_task', 'town_dialogue'],
    detail:
      '按地点分组，同地点人数 ≥ 2 才触发对话。每 Tick 按 currentTick 轮流选出发起者与回应者，经 createA2ARouter() 的 town-dialogue 技能委派 2 轮：第 1 轮发起者说、回应者听；第 2 轮互换身份并带上 partnerLastLine。每句台词同时给说话者与倾听者写入第一人称 episodic 记忆（importance: 0.6）。',
    facts: [
      '每位居民注册一张 A2A Agent Card（protocolVersion: 1.0）',
      '两个技能：town-dialogue / resident-expertise',
      '离线模板按「居民 × 事件类型」分桶；live 失败自动回退',
    ],
  },
  {
    id: 'reflect',
    num: 5,
    title: '每 2 Tick 周期性反思',
    short: '反思',
    events: ['memory_save'],
    detail:
      '当 currentTick % reflectionInterval === 0（默认每 2 Tick）时，每位居民都会生成一条语义反思：拼接当 Tick 的对话、经历或相关事件与 Top-1 记忆命中，再接上一句该居民的固定洞察，以【反思】开头写入 semantic 记忆，importance 固定为 0.85，并把 mood 设为「若有所思」。',
    facts: [
      'kind = semantic · importance = 0.85',
      'tags = [reflection, semantic, residentId]',
      'metadata = { tick, reflection: true }',
    ],
  },
  {
    id: 'snapshot',
    num: 6,
    title: '汇总 Tick 摘要与完整快照',
    short: '快照',
    events: ['town_tick', 'town_snapshot'],
    detail:
      '每个 Tick 结束时汇总摘要：对话数、活跃居民、亮点列表与注入事件 ID；getSnapshot() 返回 tick、timeLabel、6 个地点（含坐标与邻接）、4 位居民状态与 memoryHits、最近 12 条对话、注入事件与 lastSummary。',
    facts: [
      'maxRecentDialogues = 12',
      'event 流：town_move / town_memory_hit / a2a_task / town_dialogue / memory_save / town_tick / town_snapshot',
      '完整快照保持确定性，可供前端直接回放',
    ],
  },
];

const LOOP_NODES = [
  { id: 'move', x: 290, y: 24, w: 180, h: 62 },
  { id: 'perceive', x: 550, y: 112, w: 180, h: 62 },
  { id: 'dialogue', x: 550, y: 272, w: 180, h: 62 },
  { id: 'snapshot', x: 290, y: 360, w: 180, h: 62 },
  { id: 'reflect', x: 30, y: 272, w: 180, h: 62 },
  { id: 'retrieve', x: 30, y: 112, w: 180, h: 62 },
];

const LOOP_EDGES = [
  'M 470 62 C 505 70 520 92 548 116',
  'M 640 174 L 640 270',
  'M 550 326 C 520 340 500 360 472 378',
  'M 290 392 C 260 376 238 352 212 330',
  'M 120 272 L 120 176',
  'M 212 124 C 238 96 262 74 288 62',
];

const TICK_SAMPLES = [0, 1, 2, 3, 8].map((tick) => ({
  tick,
  label: formatTickTime(tick),
}));

function formatTickTime(tick: number): string {
  const safeTick = Number.isFinite(tick) ? Math.floor(tick) : 0;
  const hour = (((8 + safeTick * 2) % 24) + 24) % 24;
  return `${String(hour).padStart(2, '0')}:00`;
}

const stepIdx = ref(0);
const playing = ref(false);
let timer: ReturnType<typeof setInterval> | null = null;

const currentStep = computed<LoopStep>(
  () => STEPS[Math.min(stepIdx.value, STEPS.length - 1)] ?? STEPS[0]!
);
const activeStepId = computed(() => currentStep.value.id);
const activeEdgeIndex = computed(() => stepIdx.value % STEPS.length);
const showLocations = computed(
  () => activeStepId.value === 'move' || activeStepId.value === 'snapshot'
);
const showResidents = computed(
  () =>
    activeStepId.value === 'move' ||
    activeStepId.value === 'perceive' ||
    activeStepId.value === 'retrieve' ||
    activeStepId.value === 'dialogue' ||
    activeStepId.value === 'reflect'
);

function stepById(id: string): LoopStep {
  return STEPS.find((step) => step.id === id) ?? STEPS[0]!;
}

function stop() {
  playing.value = false;
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
}

function selectStep(index: number) {
  stop();
  stepIdx.value = Math.max(0, Math.min(STEPS.length - 1, index));
}

function selectStepById(id: string) {
  const index = STEPS.findIndex((step) => step.id === id);
  if (index >= 0) selectStep(index);
}

function resetFlow() {
  stop();
  stepIdx.value = 0;
}

function prevStep() {
  stop();
  stepIdx.value = Math.max(0, stepIdx.value - 1);
}

function nextStep() {
  stop();
  stepIdx.value = Math.min(STEPS.length - 1, stepIdx.value + 1);
}

function togglePlay() {
  if (playing.value) {
    stop();
    return;
  }
  if (stepIdx.value >= STEPS.length - 1) stepIdx.value = 0;
  playing.value = true;
  timer = setInterval(() => {
    if (stepIdx.value < STEPS.length - 1) stepIdx.value += 1;
    else stop();
  }, 1450);
}

onBeforeUnmount(stop);
</script>

<template>
  <div class="tc-wrap sh-no-print">
    <div class="tc-head">
      <div class="tc-head-main">
        <div class="tc-title">赛博小镇认知循环图解：移动 → 感知 → 检索 → A2A 对话 → 反思 → 快照</div>
        <div class="tc-sub">
          6 个地点 · 4 位居民 · 3 个预设事件 · 默认 {{ DEFAULT_EMBEDDING_DIMENSIONS }} 维哈希嵌入 ·
          {{ DEFAULT_REFLECTION_INTERVAL }} Tick 反思一次（importance {{ REFLECTION_IMPORTANCE }}）· 最近
          {{ DEFAULT_MAX_RECENT_DIALOGUES }} 条对话
        </div>
      </div>
      <div class="tc-clock-card">
        <div class="tc-clock-label">formatTickTime(tick)</div>
        <div class="tc-clock-samples">
          <span v-for="sample in TICK_SAMPLES" :key="sample.tick">
            <code>{{ sample.tick }}</code> → {{ sample.label }}
          </span>
        </div>
      </div>
    </div>

    <div class="tc-diagram-wrap">
      <svg
        class="tc-svg"
        viewBox="0 0 760 440"
        role="img"
        aria-label="赛博小镇六步认知循环：移动、感知、记忆检索、A2A 对话、反思、快照"
      >
        <defs>
          <marker
            id="tc-arrow"
            viewBox="0 0 10 10"
            refX="8"
            refY="5"
            markerWidth="7"
            markerHeight="7"
            orient="auto-start-reverse"
          >
            <path d="M 0 0 L 10 5 L 0 10 z" class="tc-arrow-head" />
          </marker>
          <marker
            id="tc-arrow-active"
            viewBox="0 0 10 10"
            refX="8"
            refY="5"
            markerWidth="7"
            markerHeight="7"
            orient="auto-start-reverse"
          >
            <path d="M 0 0 L 10 5 L 0 10 z" class="tc-arrow-head-active" />
          </marker>
        </defs>

        <path
          v-for="(edge, index) in LOOP_EDGES"
          :key="edge"
          :d="edge"
          class="tc-edge"
          :class="{ active: activeEdgeIndex === index }"
          :marker-end="activeEdgeIndex === index ? 'url(#tc-arrow-active)' : 'url(#tc-arrow)'"
        />

        <!-- 中心枢纽 -->
        <circle cx="380" cy="221" r="68" class="tc-hub-circle" />
        <text x="380" y="204" text-anchor="middle" class="tc-hub-kicker">SOCIAL CLOCK</text>
        <text x="380" y="225" text-anchor="middle" class="tc-hub-title">每位居民独立</text>
        <text x="380" y="244" text-anchor="middle" class="tc-hub-title">VectorMemoryStore</text>
        <text x="380" y="263" text-anchor="middle" class="tc-hub-sub">
          hash-embedder · {{ DEFAULT_EMBEDDING_DIMENSIONS }} dims
        </text>

        <g
          v-for="node in LOOP_NODES"
          :key="node.id"
          class="tc-node"
          :class="{ active: activeStepId === node.id }"
          role="button"
          tabindex="0"
          :aria-label="`查看第 ${stepById(node.id).num} 步 ${stepById(node.id).title}`"
          @click="selectStepById(node.id)"
          @keydown.enter.prevent="selectStepById(node.id)"
          @keydown.space.prevent="selectStepById(node.id)"
        >
          <rect :x="node.x" :y="node.y" :width="node.w" :height="node.h" rx="12" />
          <circle :cx="node.x + 20" :cy="node.y + 20" r="10" class="tc-node-num-circle" />
          <text :x="node.x + 20" :y="node.y + 24" text-anchor="middle" class="tc-node-num">
            {{ stepById(node.id).num }}
          </text>
          <text :x="node.x + 37" :y="node.y + 24" class="tc-node-title">
            {{ stepById(node.id).short }}
          </text>
          <text :x="node.x + 14" :y="node.y + 48" class="tc-node-event">
            {{ stepById(node.id).events.join(' / ') }}
          </text>
        </g>
      </svg>

      <div class="tc-controls">
        <div class="tc-step-count">
          步骤 <strong>{{ stepIdx + 1 }}</strong> / {{ STEPS.length }} · {{ currentStep.title }}
        </div>
        <div class="tc-actions">
          <button type="button" class="tc-btn sh-focusable" @click="resetFlow">重置</button>
          <button type="button" class="tc-btn sh-focusable" :disabled="stepIdx === 0" @click="prevStep">
            上一步
          </button>
          <button
            type="button"
            class="tc-btn sh-focusable"
            :disabled="stepIdx === STEPS.length - 1"
            @click="nextStep"
          >
            下一步
          </button>
          <button type="button" class="tc-btn primary sh-focusable" @click="togglePlay">
            {{ playing ? '暂停' : '自动播放' }}
          </button>
        </div>
      </div>
    </div>

    <div class="tc-detail">
      <div class="tc-detail-head">
        <span class="tc-detail-num">{{ currentStep.num }}</span>
        <strong>{{ currentStep.title }}</strong>
        <span v-for="ev in currentStep.events" :key="ev" class="tc-event-chip">{{ ev }}</span>
      </div>
      <div class="tc-detail-text">{{ currentStep.detail }}</div>
      <div class="tc-detail-facts">
        <span v-for="fact in currentStep.facts" :key="fact" class="tc-fact">{{ fact }}</span>
      </div>
    </div>

    <div class="tc-world">
      <div class="tc-world-card" :class="{ active: showLocations }">
        <div class="tc-world-title">6 个地点（坐标对齐 world.ts）</div>
        <div class="tc-world-grid tc-loc-grid">
          <div v-for="loc in LOCATIONS" :key="loc.id" class="tc-loc">
            <div class="tc-loc-top">
              <code>{{ loc.id }}</code>
              <span class="tc-kind" :class="`kind-${loc.kind}`">{{ loc.kind }}</span>
            </div>
            <div class="tc-loc-name">{{ loc.name }}</div>
            <div class="tc-loc-xy">({{ loc.x }}, {{ loc.y }})</div>
          </div>
        </div>
      </div>

      <div class="tc-world-card" :class="{ active: showResidents }">
        <div class="tc-world-title">4 位居民与初始种子记忆</div>
        <div class="tc-world-grid tc-res-grid">
          <div v-for="resident in RESIDENTS" :key="resident.id" class="tc-res">
            <div class="tc-res-top">
              <span class="tc-res-avatar">{{ resident.name.slice(0, 1) }}</span>
              <div>
                <div class="tc-res-name">{{ resident.name }}</div>
                <div class="tc-res-occ">{{ resident.occupation }}</div>
              </div>
            </div>
            <div class="tc-res-traits">
              <span v-for="trait in resident.traits" :key="trait">{{ trait }}</span>
            </div>
            <div class="tc-res-meta">
              openness {{ resident.openness }} · seedMemories {{ resident.seedCount }}
            </div>
          </div>
        </div>
      </div>
    </div>

    <div class="tc-world">
      <div class="tc-world-card">
        <div class="tc-world-title">3 个预设突发事件（PRESET_TOWN_EVENTS）</div>
        <div class="tc-world-grid tc-event-grid">
          <div v-for="event in PRESET_EVENTS" :key="event.id" class="tc-preset-event">
            <div class="tc-preset-top">
              <code>{{ event.id }}</code>
              <span class="tc-kind" :class="event.scope === 'global' ? 'kind-global' : 'kind-location'">
                {{ event.scope }} · {{ event.locationId }}
              </span>
            </div>
            <div class="tc-preset-title">{{ event.title }}</div>
            <div class="tc-preset-impact">{{ event.impact }}</div>
          </div>
        </div>
      </div>

      <div class="tc-world-card">
        <div class="tc-world-title">记忆分层与重要度</div>
        <div class="tc-memory-list">
          <div v-for="layer in MEMORY_LAYERS" :key="layer.label" class="tc-memory-row">
            <span class="tc-memory-label">{{ layer.label }}</span>
            <code>{{ layer.kind }}</code>
            <strong>{{ layer.importance }}</strong>
            <span class="tc-memory-note">{{ layer.note }}</span>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.tc-wrap {
  margin: 20px 0;
  padding: 16px;
  border: 1px solid var(--sh-border);
  border-radius: var(--sh-radius-lg);
  background: var(--sh-surface);
  box-shadow: var(--sh-shadow);
  color: var(--vp-c-text-1);
}
.tc-head {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: flex-start;
  gap: 10px;
  margin-bottom: 10px;
}
.tc-head-main {
  flex: 1 1 360px;
  min-width: 0;
}
.tc-title {
  font-size: 15px;
  font-weight: 700;
  line-height: 1.4;
}
.tc-sub {
  margin-top: 3px;
  font-size: 12.5px;
  line-height: 1.55;
  color: var(--vp-c-text-2);
  word-break: break-word;
}
.tc-clock-card {
  padding: 7px 10px;
  border-radius: var(--sh-radius-sm);
  border: 1px solid var(--sh-border);
  background: var(--vp-c-bg-soft);
  min-width: 0;
}
.tc-clock-label {
  font-family: var(--vp-font-family-mono);
  font-size: 10.5px;
  color: var(--sh-action);
  margin-bottom: 3px;
}
.tc-clock-samples {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 9px;
  font-family: var(--vp-font-family-mono);
  font-size: 10.5px;
  color: var(--vp-c-text-2);
}
.tc-clock-samples code {
  color: var(--vp-c-text-1);
  font-weight: 700;
}
.tc-diagram-wrap {
  padding: 10px;
  border-radius: var(--sh-radius);
  border: 1px solid var(--sh-border);
  background: var(--vp-c-bg-soft);
}
.tc-svg {
  display: block;
  width: 100%;
  height: auto;
}
.tc-edge {
  fill: none;
  stroke: var(--sh-border-strong);
  stroke-width: 1.7;
  transition: stroke 0.2s var(--sh-ease);
}
.tc-edge.active {
  stroke: var(--sh-action);
  stroke-width: 2.4;
  stroke-dasharray: 7 6;
  animation: tc-dash 0.8s linear infinite;
}
.tc-arrow-head {
  fill: var(--sh-border-strong);
}
.tc-arrow-head-active {
  fill: var(--sh-action);
}
.tc-hub-circle {
  fill: var(--sh-surface);
  stroke: var(--sh-border-strong);
  stroke-width: 1.4;
  stroke-dasharray: 4 4;
}
.tc-hub-kicker {
  fill: var(--sh-action);
  font-family: var(--vp-font-family-mono);
  font-size: 9px;
  font-weight: 700;
  letter-spacing: 0.08em;
}
.tc-hub-title {
  fill: var(--vp-c-text-1);
  font-size: 11.5px;
  font-weight: 700;
}
.tc-hub-sub {
  fill: var(--vp-c-text-2);
  font-family: var(--vp-font-family-mono);
  font-size: 9px;
}
.tc-node {
  cursor: pointer;
  outline: none;
}
.tc-node rect {
  fill: var(--sh-surface);
  stroke: var(--sh-border);
  stroke-width: 1.4;
  transition:
    fill 0.2s var(--sh-ease),
    stroke 0.2s var(--sh-ease);
}
.tc-node:hover rect {
  stroke: var(--sh-border-strong);
}
.tc-node.active rect {
  fill: var(--sh-action-bg);
  stroke: var(--sh-action);
  stroke-width: 2.2;
}
.tc-node:focus-visible rect {
  stroke: var(--vp-c-brand-1);
  stroke-width: 2.4;
}
.tc-node-num-circle {
  fill: var(--sh-action-bg);
  stroke: var(--sh-action);
  stroke-width: 1.1;
}
.tc-node-num {
  fill: var(--sh-action);
  font-family: var(--vp-font-family-mono);
  font-size: 10.5px;
  font-weight: 700;
}
.tc-node-title {
  fill: var(--vp-c-text-1);
  font-size: 12px;
  font-weight: 700;
}
.tc-node-event {
  fill: var(--vp-c-text-2);
  font-family: var(--vp-font-family-mono);
  font-size: 9.5px;
}
.tc-controls {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
  margin-top: 6px;
  padding-top: 8px;
  border-top: 1px dashed var(--sh-border);
}
.tc-step-count {
  font-size: 12px;
  color: var(--vp-c-text-2);
  min-width: 0;
  word-break: break-word;
}
.tc-step-count strong {
  color: var(--vp-c-text-1);
  font-family: var(--vp-font-family-mono);
}
.tc-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
}
.tc-btn {
  padding: 4px 9px;
  border-radius: var(--sh-radius-sm);
  border: 1px solid var(--sh-border);
  background: var(--sh-surface);
  color: var(--vp-c-text-1);
  font-size: 11.5px;
  line-height: 1.4;
  cursor: pointer;
}
.tc-btn:hover:not(:disabled) {
  border-color: var(--sh-border-strong);
}
.tc-btn.primary {
  border-color: var(--sh-action);
  background: var(--sh-action);
  color: var(--sh-surface);
  font-weight: 700;
}
.tc-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
.tc-detail {
  margin-top: 10px;
  padding: 11px 12px;
  border-radius: var(--sh-radius);
  border: 1px solid var(--sh-border);
  border-left: 4px solid var(--sh-action);
  background: var(--vp-c-bg-soft);
}
.tc-detail-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  margin-bottom: 5px;
  font-size: 13px;
}
.tc-detail-num {
  width: 22px;
  height: 22px;
  border-radius: 50%;
  display: grid;
  place-items: center;
  background: var(--sh-action-bg);
  border: 1px solid var(--sh-action);
  color: var(--sh-action);
  font-family: var(--vp-font-family-mono);
  font-size: 11px;
  font-weight: 700;
}
.tc-event-chip {
  font-family: var(--vp-font-family-mono);
  font-size: 10px;
  padding: 1px 6px;
  border-radius: 99px;
  border: 1px solid var(--sh-border);
  background: var(--sh-surface);
  color: var(--vp-c-text-2);
}
.tc-detail-text {
  font-size: 12.5px;
  line-height: 1.65;
  color: var(--vp-c-text-2);
  word-break: break-word;
}
.tc-detail-facts {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
  margin-top: 7px;
}
.tc-fact {
  font-family: var(--vp-font-family-mono);
  font-size: 10.5px;
  line-height: 1.45;
  padding: 2px 6px;
  border-radius: 5px;
  background: var(--sh-surface);
  border: 1px solid var(--sh-border);
  color: var(--vp-c-text-1);
  word-break: break-word;
}
.tc-world {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 9px;
  margin-top: 10px;
}
.tc-world-card {
  padding: 10px;
  border-radius: var(--sh-radius);
  border: 1px solid var(--sh-border);
  background: var(--vp-c-bg-soft);
  min-width: 0;
  transition:
    border-color 0.2s var(--sh-ease),
    background 0.2s var(--sh-ease);
}
.tc-world-card.active {
  border-color: var(--sh-action);
  background: var(--sh-action-bg);
}
.tc-world-title {
  font-size: 12px;
  font-weight: 700;
  margin-bottom: 7px;
}
.tc-world-grid {
  display: grid;
  gap: 6px;
}
.tc-loc-grid {
  grid-template-columns: repeat(auto-fit, minmax(125px, 1fr));
}
.tc-res-grid {
  grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
}
.tc-event-grid {
  grid-template-columns: minmax(0, 1fr);
}
.tc-loc,
.tc-res,
.tc-preset-event {
  padding: 6px 7px;
  border-radius: var(--sh-radius-sm);
  border: 1px solid var(--sh-border);
  background: var(--sh-surface);
  min-width: 0;
}
.tc-loc-top,
.tc-res-top,
.tc-preset-top {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 4px;
}
.tc-loc code,
.tc-preset-event code {
  font-family: var(--vp-font-family-mono);
  font-size: 9.5px;
  color: var(--vp-c-text-2);
  overflow-wrap: anywhere;
}
.tc-kind {
  font-family: var(--vp-font-family-mono);
  font-size: 9px;
  font-weight: 700;
  padding: 0 5px;
  border-radius: 99px;
  border: 1px solid transparent;
  white-space: nowrap;
}
.tc-kind.kind-outdoor,
.tc-kind.kind-global {
  color: var(--sh-observe);
  background: var(--sh-observe-bg);
  border-color: var(--sh-observe);
}
.tc-kind.kind-commercial,
.tc-kind.kind-location {
  color: var(--sh-final);
  background: var(--sh-final-bg);
  border-color: var(--sh-final);
}
.tc-kind.kind-public {
  color: var(--sh-action);
  background: var(--sh-action-bg);
  border-color: var(--sh-action);
}
.tc-loc-name {
  margin-top: 3px;
  font-size: 12px;
  font-weight: 700;
}
.tc-loc-xy {
  font-family: var(--vp-font-family-mono);
  font-size: 10px;
  color: var(--vp-c-text-2);
}
.tc-res-avatar {
  width: 26px;
  height: 26px;
  border-radius: 50%;
  display: grid;
  place-items: center;
  flex: none;
  background: var(--sh-action-bg);
  border: 1px solid var(--sh-action);
  color: var(--sh-action);
  font-size: 12px;
  font-weight: 700;
}
.tc-res-top {
  justify-content: flex-start;
  gap: 6px;
}
.tc-res-name {
  font-size: 12px;
  font-weight: 700;
  line-height: 1.3;
}
.tc-res-occ {
  font-size: 10px;
  color: var(--vp-c-text-2);
  line-height: 1.35;
}
.tc-res-traits {
  display: flex;
  flex-wrap: wrap;
  gap: 3px;
  margin-top: 5px;
}
.tc-res-traits span {
  font-size: 9.5px;
  padding: 0 4px;
  border-radius: 3px;
  background: var(--vp-c-bg-soft);
  border: 1px solid var(--sh-border);
  color: var(--vp-c-text-2);
}
.tc-res-meta {
  margin-top: 4px;
  font-family: var(--vp-font-family-mono);
  font-size: 9.5px;
  color: var(--vp-c-text-2);
}
.tc-preset-title {
  margin-top: 4px;
  font-size: 12px;
  font-weight: 700;
  line-height: 1.45;
}
.tc-preset-impact {
  margin-top: 3px;
  font-size: 11px;
  line-height: 1.5;
  color: var(--vp-c-text-2);
  word-break: break-word;
}
.tc-memory-list {
  display: grid;
  gap: 5px;
}
.tc-memory-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 7px;
  font-size: 11px;
  line-height: 1.45;
}
.tc-memory-label {
  font-weight: 700;
}
.tc-memory-row code {
  font-family: var(--vp-font-family-mono);
  font-size: 10px;
  padding: 0 4px;
  border-radius: 3px;
  background: var(--sh-surface-2);
  border: 1px solid var(--sh-border);
  color: var(--vp-c-text-2);
}
.tc-memory-row strong {
  font-family: var(--vp-font-family-mono);
  color: var(--sh-final);
}
.tc-memory-note {
  color: var(--vp-c-text-2);
  font-size: 10.5px;
  flex: 1 1 130px;
}
@keyframes tc-dash {
  to {
    stroke-dashoffset: -13;
  }
}
@media (max-width: 760px) {
  .tc-world {
    grid-template-columns: minmax(0, 1fr);
  }
}
@media (max-width: 640px) {
  .tc-wrap {
    padding: 12px;
  }
  .tc-diagram-wrap {
    padding: 8px;
  }
}
</style>
