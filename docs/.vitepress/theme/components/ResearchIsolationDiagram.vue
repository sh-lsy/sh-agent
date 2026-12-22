<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue';
import type { ResearchStage } from '@apps/types.js';

interface StageDef {
  id: ResearchStage;
  label: string;
  progress: number;
  detail: string;
  fact: string;
}

const DEFAULT_MAX_SUBTOPICS = 4;
const DEFAULT_MAX_SOURCES = 8;
const DEFAULT_TOKEN_BUDGET = 2400;
const DEFAULT_MAX_DOC_CHARS = 1200;
const SUPPORT_THRESHOLD = 0.25;
const PARTIAL_THRESHOLD = 0.08;

const STAGES: StageDef[] = [
  {
    id: 'decompose',
    label: '拆解子主题',
    progress: 10,
    detail:
      'Orchestrator 按 depth 模板或 live JSON 拆解研究主题，再受 maxSubTopics 硬上限钳制；每个子主题产出 id、标题、研究问题与关键词。',
    fact: `DEPTH: quick=2 / standard=3 / deep=4 · DEFAULT_MAX_SUBTOPICS = ${DEFAULT_MAX_SUBTOPICS}`,
  },
  {
    id: 'search',
    label: '并发检索',
    progress: 25,
    detail:
      'Orchestrator 用 Promise.all 并发派发 Worker，每个 Worker 在隔离上下文中调用 searchResearchSources；单个 Worker 失败不会拖垮整条流水线。',
    fact: `每个 Worker limit = max(1, min(maxSources, ceil(maxSources / 子主题数) + 1)) · DEFAULT_MAX_SOURCES = ${DEFAULT_MAX_SOURCES}`,
  },
  {
    id: 'read',
    label: '隔离阅读',
    progress: 40,
    detail:
      '原始正文经 truncateToolOutput 头尾截断后留在 Worker 局部窗口；Worker 将其压缩成不超过 180 字符的事实笔记，只回传 note + sourceId + 来源元数据。',
    fact: `DEFAULT_MAX_DOC_CHARS = ${DEFAULT_MAX_DOC_CHARS} · headRatio = 0.7 · summarizeResearchContent(content, 180)`,
  },
  {
    id: 'extract',
    label: '预算检查',
    progress: 55,
    detail:
      '主控把 NoteStore 笔记组装成写作上下文，在调用模型前用 trimMessagesByBudget 检查 Token 水位；超出预算时按最旧优先淘汰非 system 消息并发出 context_trim。',
    fact: `DEFAULT_TOKEN_BUDGET = ${DEFAULT_TOKEN_BUDGET} · reserveForOutput = 0 · keepRecentTurns = 0`,
  },
  {
    id: 'verify',
    label: '独立核查',
    progress: 75,
    detail:
      'Maker-Checker 不参与检索与写作：逐条解析 [S#] 引用是否真实存在，计算断言关键词与来源/笔记证据的重叠度，保守给出状态与置信度。',
    fact: `SUPPORT_THRESHOLD = ${SUPPORT_THRESHOLD} · PARTIAL_THRESHOLD = ${PARTIAL_THRESHOLD} · 状态：supported / partially_supported / contradicted / unverified`,
  },
  {
    id: 'synthesize',
    label: '合成研报',
    progress: 90,
    detail:
      '每个子主题只取带来源 ID 的笔记生成章节行，内部 sourceId 按全局来源顺序映射为 [1][2] 引用编号，再拼接执行摘要与参考文献列表。',
    fact: '内部 S1..Sn → Markdown [1]..[n]；编号集中映射，避免正文引用与文末条目错位',
  },
  {
    id: 'complete',
    label: '完成交付',
    progress: 100,
    detail:
      '返回完整 ResearchReport：话题、标题、执行摘要、章节、Markdown、来源列表与核查报告；同时附上 noteStoreCount、truncatedCount 与 trimReport 便于追溯。',
    fact: 'ResearchReport + subtopics + notes + trimReport + events',
  },
];

const WORKERS = [
  { id: 'st-1', title: '协议定位与核心职责', source: 'S1 · S2 · S3' },
  { id: 'st-2', title: 'MCP 工具与上下文接入', source: 'S3 · S4 · S1' },
  { id: 'st-3', title: 'A2A 发现与任务委托', source: 'S2 · S1 · S5' },
  { id: 'st-4', title: '分工边界与演进', source: 'S1 · S2 · S3' },
];

const CLAIM_STATES: Array<{ id: string; label: string; tone: string }> = [
  { id: 'supported', label: 'supported', tone: 'ok' },
  { id: 'partially_supported', label: 'partially_supported', tone: 'warn' },
  { id: 'contradicted', label: 'contradicted', tone: 'danger' },
  { id: 'unverified', label: 'unverified', tone: 'muted' },
];

const stageIdx = ref(0);
const playing = ref(false);
let timer: ReturnType<typeof setInterval> | null = null;

const currentStage = computed<StageDef>(
  () => STAGES[Math.min(stageIdx.value, STAGES.length - 1)] ?? STAGES[0]!
);
const activeStage = computed(() => currentStage.value.id);

type DiagramArea = 'orch' | 'workers' | 'notes' | 'check' | 'report';

const AREA_STAGES: Record<DiagramArea, ResearchStage[]> = {
  orch: ['decompose', 'search', 'complete'],
  workers: ['search', 'read', 'complete'],
  notes: ['read', 'extract', 'synthesize', 'complete'],
  check: ['verify', 'synthesize', 'complete'],
  report: ['synthesize', 'complete'],
};

function areaActive(area: DiagramArea): boolean {
  return AREA_STAGES[area].includes(activeStage.value);
}

function stop() {
  playing.value = false;
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
}

function selectStage(index: number) {
  stop();
  stageIdx.value = index;
}

function resetFlow() {
  stop();
  stageIdx.value = 0;
}

function prevStage() {
  stop();
  stageIdx.value = Math.max(0, stageIdx.value - 1);
}

function nextStage() {
  stop();
  stageIdx.value = Math.min(STAGES.length - 1, stageIdx.value + 1);
}

function togglePlay() {
  if (playing.value) {
    stop();
    return;
  }
  if (stageIdx.value >= STAGES.length - 1) stageIdx.value = 0;
  playing.value = true;
  timer = setInterval(() => {
    if (stageIdx.value < STAGES.length - 1) stageIdx.value += 1;
    else stop();
  }, 1450);
}

onBeforeUnmount(stop);
</script>

<template>
  <div class="rd-wrap sh-no-print">
    <div class="rd-head">
      <div class="rd-head-main">
        <div class="rd-title">Deep Research 上下文隔离与 Maker-Checker 独立核查链路</div>
        <div class="rd-sub">
          Orchestrator-Worker 扇出 / 扇入 · 原始正文留在隔离 Worker · NoteStore 只收结构化笔记 ·
          Maker-Checker 独立验收 · 7 个阶段严格对齐 ResearchStage
        </div>
      </div>
      <div class="rd-caps">
        <span class="rd-cap">maxSubTopics={{ DEFAULT_MAX_SUBTOPICS }}</span>
        <span class="rd-cap">maxSources={{ DEFAULT_MAX_SOURCES }}</span>
        <span class="rd-cap">tokenBudget={{ DEFAULT_TOKEN_BUDGET }}</span>
        <span class="rd-cap">maxDocChars={{ DEFAULT_MAX_DOC_CHARS }}</span>
      </div>
    </div>

    <!-- 7 阶段导航 -->
    <div class="rd-stages">
      <button
        v-for="(stage, index) in STAGES"
        :key="stage.id"
        type="button"
        class="rd-stage sh-focusable"
        :class="{
          active: stageIdx === index,
          passed: index < stageIdx,
          final: stage.id === 'complete',
        }"
        @click="selectStage(index)"
      >
        <span class="rd-stage-num">{{ index + 1 }}</span>
        <span class="rd-stage-id">{{ stage.id }}</span>
        <span class="rd-stage-label">{{ stage.label }}</span>
      </button>
    </div>

    <div class="rd-progress-row">
      <div class="rd-progress-track">
        <div class="rd-progress-fill" :style="{ width: `${currentStage.progress}%` }" />
      </div>
      <div class="rd-progress-meta">
        <span>progress {{ currentStage.progress }}%</span>
        <span class="rd-progress-actions">
          <button type="button" class="rd-btn sh-focusable" @click="resetFlow">重置</button>
          <button type="button" class="rd-btn sh-focusable" :disabled="stageIdx === 0" @click="prevStage">
            上一步
          </button>
          <button
            type="button"
            class="rd-btn sh-focusable"
            :disabled="stageIdx === STAGES.length - 1"
            @click="nextStage"
          >
            下一步
          </button>
          <button type="button" class="rd-btn primary sh-focusable" @click="togglePlay">
            {{ playing ? '暂停' : '自动播放' }}
          </button>
        </span>
      </div>
    </div>

    <!-- 主架构图 -->
    <div class="rd-diagram">
      <!-- Orchestrator -->
      <div class="rd-area rd-orch" :class="{ active: areaActive('orch') }">
        <div class="rd-area-head">
          <div>
            <div class="rd-area-kicker">ORCHESTRATOR · 主控上下文</div>
            <div class="rd-area-title">只保留目标、计划、子主题状态与结构化笔记</div>
          </div>
          <span class="rd-area-tag">token budget {{ DEFAULT_TOKEN_BUDGET }}</span>
        </div>
        <div class="rd-orch-grid">
          <div class="rd-mini-card">
            <div class="rd-mini-title">① 拆解与派发</div>
            <div class="rd-mini-text">
              depth → 2 / 3 / 4 个子主题，受 maxSubTopics={{ DEFAULT_MAX_SUBTOPICS }} 熔断
            </div>
          </div>
          <div class="rd-mini-card">
            <div class="rd-mini-title">② 扇入去重</div>
            <div class="rd-mini-text">
              按原始 id 与 url 合并全局来源 S1..S{{ DEFAULT_MAX_SOURCES }}，同源追加 usedInSubTopics
            </div>
          </div>
          <div class="rd-mini-card">
            <div class="rd-mini-title">③ 汇总前守卫</div>
            <div class="rd-mini-text">
              NoteStore 笔记进入写作上下文前做 Token 水位检查与预算裁剪
            </div>
          </div>
          <div class="rd-mini-card">
            <div class="rd-mini-title">④ 验收与合成</div>
            <div class="rd-mini-text">
              读取独立核查结果，按 [1][2] 引用编号合成执行摘要、章节与参考文献
            </div>
          </div>
        </div>
      </div>

      <!-- 隔离边界 -->
      <div class="rd-boundary">
        <div class="rd-boundary-line" />
        <div class="rd-boundary-banner">
          <span class="rd-lock">🔒</span>
          上下文隔离边界：原始网页 / 调试日志 / 长工具输出留在 Worker 局部窗口，主控只收短笔记与来源元数据
        </div>
        <div class="rd-boundary-line" />
      </div>

      <!-- Workers -->
      <div class="rd-area rd-workers" :class="{ active: areaActive('workers') }">
        <div class="rd-area-head">
          <div>
            <div class="rd-area-kicker">ISOLATED WORKERS · 隔离阅读舱室</div>
            <div class="rd-area-title">runWorker() → searchResearchSources() → summarizeResearchContent()</div>
          </div>
          <span class="rd-area-tag">单篇 ≤ {{ DEFAULT_MAX_DOC_CHARS }} chars → note ≤ 180 chars</span>
        </div>
        <div class="rd-workers-grid">
          <div v-for="worker in WORKERS" :key="worker.id" class="rd-worker">
            <div class="rd-worker-head">
              <code class="rd-worker-id">{{ worker.id }}</code>
              <span class="rd-worker-badge">隔离上下文</span>
            </div>
            <div class="rd-worker-title">{{ worker.title }}</div>
            <div class="rd-worker-flow">
              <span class="rd-step-pill">检索来源</span>
              <span class="rd-arrow">→</span>
              <span class="rd-step-pill">头尾截断 ≤ {{ DEFAULT_MAX_DOC_CHARS }}</span>
              <span class="rd-arrow">→</span>
              <span class="rd-step-pill">摘要 ≤ 180 字</span>
            </div>
            <div class="rd-worker-return">
              <span class="rd-return-label">只回传</span>
              <code>ResearchNoteItem + sourceId</code>
              <span class="rd-worker-src">{{ worker.source }}</span>
            </div>
            <div class="rd-worker-raw">
              <span class="rd-raw-badge">留在局部</span>
              原始正文全文 · 不进入主控上下文
            </div>
          </div>
        </div>
      </div>

      <!-- 扇入 -->
      <div class="rd-fanin">
        <span>扇入：全局去重</span>
        <span class="rd-arrow">→</span>
        <span>统一编号 S1..S{{ DEFAULT_MAX_SOURCES }}</span>
        <span class="rd-arrow">→</span>
        <span>写 NoteStore / 预算检查</span>
      </div>

      <!-- NoteStore + Maker-Checker + Report -->
      <div class="rd-bottom">
        <div class="rd-area rd-notes" :class="{ active: areaActive('notes') }">
          <div class="rd-area-head">
            <div>
              <div class="rd-area-kicker">NOTESTORE</div>
              <div class="rd-area-title">结构化事实笔记</div>
            </div>
            <span class="rd-area-tag">category: fact</span>
          </div>
          <ul class="rd-points">
            <li>每条笔记绑定 <code>subTopicId</code>、<code>sourceId</code>、标签与时间戳</li>
            <li>正文是 Worker 返回的精炼摘要，引用片段来自来源 snippet</li>
            <li>extract 阶段按预算检查消息水位，超限触发 <code>context_trim</code></li>
          </ul>
          <div class="rd-note-demo">
            <span class="rd-note-src">S1</span>
            <span class="rd-note-text">
              MCP 关注能力接入，A2A 关注智能体协作；两者互补形成分层协议栈。
            </span>
          </div>
        </div>

        <div class="rd-area rd-check" :class="{ active: areaActive('check') }">
          <div class="rd-area-head">
            <div>
              <div class="rd-area-kicker">MAKER-CHECKER</div>
              <div class="rd-area-title">独立核查：不参与检索与写作</div>
            </div>
            <span class="rd-area-tag">阈值 0.25 / 0.08</span>
          </div>
          <ul class="rd-points">
            <li>解析 <code>[S1]</code> / <code>[1]</code> 引用是否存在；无法解析判未验证</li>
            <li>分词计算断言与「来源标题 + 摘要 + 对应笔记」关键词重叠率</li>
            <li>输出逐条状态、置信度与支持/矛盾 sourceId，再汇总综合置信度</li>
          </ul>
          <div class="rd-claim-states">
            <span
              v-for="state in CLAIM_STATES"
              :key="state.id"
              class="rd-claim-badge"
              :class="state.tone"
            >
              {{ state.label }}
            </span>
          </div>
        </div>

        <div class="rd-area rd-report" :class="{ active: areaActive('report') }">
          <div class="rd-area-head">
            <div>
              <div class="rd-area-kicker">REPORT</div>
              <div class="rd-area-title">带编号引用的 Markdown 研报</div>
            </div>
            <span class="rd-area-tag">S# → [n]</span>
          </div>
          <ul class="rd-points">
            <li>执行摘要写明子主题数、来源数与 Maker-Checker 统计</li>
            <li>章节只保留带 sourceId 的笔记行，去重后映射为 <code>[1][2]</code></li>
            <li>参考文献按全局来源顺序排列，只列真实使用的来源</li>
          </ul>
          <div class="rd-report-demo">
            <div class="rd-report-title">深度研究报告：MCP 与 A2A 分工演进</div>
            <div class="rd-report-line">
              MCP 位于能力接入层，A2A 位于协作编排层<span class="rd-cite">[1]</span
              ><span class="rd-cite">[2]</span>
            </div>
            <div class="rd-report-foot">
              核查置信度 <strong>97%</strong> · 来源按 S1..Sn 顺序编号
            </div>
          </div>
        </div>
      </div>
    </div>

    <div class="rd-detail">
      <div class="rd-detail-head">
        <span class="rd-detail-id">{{ currentStage.id }}</span>
        <span class="rd-detail-label">{{ currentStage.label }}</span>
        <span class="rd-detail-progress">progress {{ currentStage.progress }}%</span>
      </div>
      <div class="rd-detail-text">{{ currentStage.detail }}</div>
      <div class="rd-detail-fact">{{ currentStage.fact }}</div>
    </div>
  </div>
</template>

<style scoped>
.rd-wrap {
  margin: 20px 0;
  padding: 16px;
  border: 1px solid var(--sh-border);
  border-radius: var(--sh-radius-lg);
  background: var(--sh-surface);
  box-shadow: var(--sh-shadow);
  color: var(--vp-c-text-1);
}
.rd-head {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: flex-start;
  gap: 10px;
  margin-bottom: 12px;
}
.rd-head-main {
  flex: 1 1 320px;
  min-width: 0;
}
.rd-title {
  font-size: 15px;
  font-weight: 700;
  line-height: 1.4;
}
.rd-sub {
  margin-top: 3px;
  font-size: 12.5px;
  line-height: 1.55;
  color: var(--vp-c-text-2);
  word-break: break-word;
}
.rd-caps {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.rd-cap {
  font-family: var(--vp-font-family-mono);
  font-size: 11px;
  padding: 2px 7px;
  border-radius: 99px;
  background: var(--sh-action-bg);
  border: 1px solid var(--sh-action);
  color: var(--sh-action);
  white-space: nowrap;
}
.rd-stages {
  display: grid;
  grid-template-columns: repeat(7, minmax(0, 1fr));
  gap: 6px;
  margin-bottom: 10px;
}
.rd-stage {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 2px;
  padding: 6px 7px;
  border-radius: var(--sh-radius-sm);
  border: 1px solid var(--sh-border);
  background: var(--vp-c-bg-soft);
  color: var(--vp-c-text-1);
  cursor: pointer;
  min-width: 0;
  text-align: left;
  transition:
    border-color 0.18s var(--sh-ease),
    background 0.18s var(--sh-ease);
}
.rd-stage:hover {
  border-color: var(--sh-border-strong);
}
.rd-stage.passed {
  border-color: var(--sh-observe);
}
.rd-stage.active {
  border-color: var(--sh-action);
  background: var(--sh-action-bg);
  transform: translateY(-1px);
}
.rd-stage.final.active {
  border-color: var(--sh-observe);
  background: var(--sh-observe-bg);
}
.rd-stage-num {
  width: 16px;
  height: 16px;
  border-radius: 50%;
  display: grid;
  place-items: center;
  font-family: var(--vp-font-family-mono);
  font-size: 10px;
  font-weight: 700;
  background: var(--sh-surface);
  border: 1px solid var(--sh-border);
}
.rd-stage-id {
  font-family: var(--vp-font-family-mono);
  font-size: 10px;
  color: var(--sh-action);
  overflow-wrap: anywhere;
  line-height: 1.25;
}
.rd-stage.final .rd-stage-id {
  color: var(--sh-observe);
}
.rd-stage-label {
  font-size: 10.5px;
  color: var(--vp-c-text-2);
  line-height: 1.25;
}
.rd-progress-row {
  margin-bottom: 12px;
}
.rd-progress-track {
  height: 7px;
  border-radius: 99px;
  background: var(--sh-surface-3);
  border: 1px solid var(--sh-border);
  overflow: hidden;
}
.rd-progress-fill {
  height: 100%;
  border-radius: 99px;
  background: var(--sh-action);
  transition: width 0.3s var(--sh-ease);
}
.rd-progress-meta {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: center;
  gap: 6px;
  margin-top: 6px;
  font-family: var(--vp-font-family-mono);
  font-size: 11px;
  color: var(--vp-c-text-2);
}
.rd-progress-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
  font-family: inherit;
}
.rd-btn {
  padding: 4px 9px;
  border-radius: var(--sh-radius-sm);
  border: 1px solid var(--sh-border);
  background: var(--vp-c-bg-soft);
  color: var(--vp-c-text-1);
  font-size: 11.5px;
  line-height: 1.4;
  cursor: pointer;
}
.rd-btn:hover:not(:disabled) {
  border-color: var(--sh-border-strong);
}
.rd-btn.primary {
  border-color: var(--sh-action);
  background: var(--sh-action);
  color: var(--sh-surface);
  font-weight: 700;
}
.rd-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
.rd-diagram {
  display: grid;
  gap: 8px;
}
.rd-area {
  padding: 11px;
  border-radius: var(--sh-radius);
  border: 1px solid var(--sh-border);
  background: var(--vp-c-bg-soft);
  min-width: 0;
  transition:
    border-color 0.2s var(--sh-ease),
    background 0.2s var(--sh-ease),
    box-shadow 0.2s var(--sh-ease);
}
.rd-area.active {
  border-color: var(--sh-action);
  background: var(--sh-action-bg);
  box-shadow: 0 0 0 1px var(--sh-action) inset;
}
.rd-area-head {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: flex-start;
  gap: 6px 10px;
  margin-bottom: 8px;
}
.rd-area-kicker {
  font-family: var(--vp-font-family-mono);
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 0.04em;
  color: var(--sh-action);
}
.rd-area-title {
  margin-top: 2px;
  font-size: 12.5px;
  font-weight: 700;
  line-height: 1.45;
}
.rd-area-tag {
  font-family: var(--vp-font-family-mono);
  font-size: 10.5px;
  padding: 1px 6px;
  border-radius: 99px;
  background: var(--sh-surface);
  border: 1px solid var(--sh-border);
  color: var(--vp-c-text-2);
  white-space: nowrap;
}
.rd-orch-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(170px, 1fr));
  gap: 7px;
}
.rd-mini-card {
  padding: 7px 8px;
  border-radius: var(--sh-radius-sm);
  border: 1px solid var(--sh-border);
  background: var(--sh-surface);
  min-width: 0;
}
.rd-mini-title {
  font-size: 11.5px;
  font-weight: 700;
  margin-bottom: 2px;
}
.rd-mini-text {
  font-size: 11px;
  line-height: 1.5;
  color: var(--vp-c-text-2);
  word-break: break-word;
}
.rd-boundary {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.rd-boundary-line {
  flex: 1 1 20px;
  height: 0;
  border-top: 1px dashed var(--sh-action);
  opacity: 0.6;
}
.rd-boundary-banner {
  flex: 0 1 auto;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 5px 9px;
  border-radius: 99px;
  background: var(--sh-surface);
  border: 1px dashed var(--sh-action);
  font-size: 11px;
  line-height: 1.45;
  color: var(--vp-c-text-1);
  word-break: break-word;
}
.rd-lock {
  flex: none;
}
.rd-workers-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 7px;
}
.rd-worker {
  padding: 8px;
  border-radius: var(--sh-radius-sm);
  border: 1px solid var(--sh-border);
  border-style: dashed;
  background: var(--sh-surface);
  display: grid;
  gap: 5px;
  min-width: 0;
}
.rd-worker-head {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: center;
  gap: 4px;
}
.rd-worker-id {
  font-family: var(--vp-font-family-mono);
  font-size: 11px;
  font-weight: 700;
  color: var(--sh-action);
  background: var(--sh-action-bg);
  padding: 1px 5px;
  border-radius: 4px;
}
.rd-worker-badge {
  font-size: 9.5px;
  color: var(--vp-c-text-2);
  border: 1px solid var(--sh-border);
  border-radius: 99px;
  padding: 0 5px;
  white-space: nowrap;
}
.rd-worker-title {
  font-size: 11.5px;
  font-weight: 700;
  line-height: 1.4;
  word-break: break-word;
}
.rd-worker-flow {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 3px;
  font-size: 10px;
  line-height: 1.35;
}
.rd-step-pill {
  padding: 1px 4px;
  border-radius: 4px;
  background: var(--vp-c-bg-soft);
  border: 1px solid var(--sh-border);
  color: var(--vp-c-text-2);
  font-size: 9.5px;
}
.rd-arrow {
  color: var(--vp-c-text-2);
  font-weight: 700;
}
.rd-worker-return {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px;
  font-size: 10px;
  line-height: 1.4;
}
.rd-return-label {
  font-weight: 700;
  color: var(--sh-observe);
}
.rd-worker-return code {
  font-family: var(--vp-font-family-mono);
  font-size: 9.5px;
  color: var(--vp-c-text-1);
}
.rd-worker-src {
  font-family: var(--vp-font-family-mono);
  font-size: 9.5px;
  color: var(--vp-c-text-2);
}
.rd-worker-raw {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px;
  font-size: 10px;
  line-height: 1.4;
  color: var(--vp-c-text-2);
}
.rd-raw-badge {
  font-size: 9.5px;
  font-weight: 700;
  color: var(--sh-danger);
  background: var(--sh-danger-bg);
  border-radius: 4px;
  padding: 1px 4px;
  white-space: nowrap;
}
.rd-fanin {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  align-items: center;
  gap: 6px;
  padding: 5px 9px;
  border-radius: 99px;
  border: 1px solid var(--sh-border);
  background: var(--vp-c-bg-soft);
  font-size: 11px;
  line-height: 1.45;
  color: var(--vp-c-text-2);
  text-align: center;
}
.rd-bottom {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) minmax(0, 1fr);
  gap: 8px;
}
.rd-points {
  margin: 0;
  padding-left: 16px;
  font-size: 11.5px;
  line-height: 1.6;
  color: var(--vp-c-text-2);
  word-break: break-word;
}
.rd-points code {
  font-family: var(--vp-font-family-mono);
  font-size: 10.5px;
  color: var(--vp-c-text-1);
}
.rd-note-demo {
  display: flex;
  gap: 6px;
  margin-top: 8px;
  padding: 7px 8px;
  border-radius: var(--sh-radius-sm);
  border: 1px solid var(--sh-border);
  background: var(--sh-surface);
  font-size: 11px;
  line-height: 1.5;
}
.rd-note-src {
  flex: none;
  font-family: var(--vp-font-family-mono);
  font-size: 10px;
  font-weight: 700;
  color: var(--sh-action);
  background: var(--sh-action-bg);
  border-radius: 4px;
  padding: 1px 5px;
  height: fit-content;
}
.rd-note-text {
  color: var(--vp-c-text-2);
  word-break: break-word;
}
.rd-claim-states {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
  margin-top: 8px;
}
.rd-claim-badge {
  font-family: var(--vp-font-family-mono);
  font-size: 10px;
  font-weight: 700;
  padding: 1px 6px;
  border-radius: 99px;
  border: 1px solid transparent;
  white-space: nowrap;
}
.rd-claim-badge.ok {
  color: var(--sh-observe);
  background: var(--sh-observe-bg);
  border-color: var(--sh-observe);
}
.rd-claim-badge.warn {
  color: var(--sh-final);
  background: var(--sh-final-bg);
  border-color: var(--sh-final);
}
.rd-claim-badge.danger {
  color: var(--sh-danger);
  background: var(--sh-danger-bg);
  border-color: var(--sh-danger);
}
.rd-claim-badge.muted {
  color: var(--vp-c-text-2);
  background: var(--sh-surface);
  border-color: var(--sh-border-strong);
}
.rd-report-demo {
  margin-top: 8px;
  padding: 8px;
  border-radius: var(--sh-radius-sm);
  border: 1px solid var(--sh-border);
  background: var(--sh-surface);
}
.rd-report-title {
  font-size: 11.5px;
  font-weight: 700;
  line-height: 1.45;
}
.rd-report-line {
  margin-top: 3px;
  font-size: 11px;
  line-height: 1.5;
  color: var(--vp-c-text-2);
}
.rd-cite {
  display: inline-block;
  margin-left: 2px;
  padding: 0 3px;
  border-radius: 3px;
  font-family: var(--vp-font-family-mono);
  font-size: 10px;
  font-weight: 700;
  color: var(--sh-action);
  background: var(--sh-action-bg);
}
.rd-report-foot {
  margin-top: 4px;
  font-size: 10.5px;
  color: var(--vp-c-text-2);
}
.rd-report-foot strong {
  color: var(--sh-observe);
}
.rd-detail {
  margin-top: 12px;
  padding: 11px 12px;
  border-radius: var(--sh-radius);
  border: 1px solid var(--sh-border);
  border-left: 4px solid var(--sh-action);
  background: var(--vp-c-bg-soft);
}
.rd-detail-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  margin-bottom: 4px;
}
.rd-detail-id {
  font-family: var(--vp-font-family-mono);
  font-size: 11.5px;
  font-weight: 700;
  color: var(--sh-action);
  background: var(--sh-action-bg);
  padding: 1px 6px;
  border-radius: 4px;
}
.rd-detail-label {
  font-size: 12.5px;
  font-weight: 700;
}
.rd-detail-progress {
  margin-left: auto;
  font-family: var(--vp-font-family-mono);
  font-size: 10.5px;
  color: var(--vp-c-text-2);
}
.rd-detail-text {
  font-size: 12.5px;
  line-height: 1.65;
  color: var(--vp-c-text-2);
  word-break: break-word;
}
.rd-detail-fact {
  margin-top: 6px;
  font-family: var(--vp-font-family-mono);
  font-size: 11px;
  line-height: 1.5;
  color: var(--vp-c-text-1);
  background: var(--sh-surface);
  border: 1px solid var(--sh-border);
  border-radius: var(--sh-radius-sm);
  padding: 5px 8px;
  word-break: break-word;
}
@media (max-width: 860px) {
  .rd-stages {
    grid-template-columns: repeat(4, minmax(0, 1fr));
  }
  .rd-workers-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .rd-bottom {
    grid-template-columns: minmax(0, 1fr);
  }
}
@media (max-width: 560px) {
  .rd-wrap {
    padding: 12px;
  }
  .rd-stages {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .rd-workers-grid {
    grid-template-columns: minmax(0, 1fr);
  }
  .rd-boundary-banner {
    border-radius: var(--sh-radius-sm);
  }
}
</style>
