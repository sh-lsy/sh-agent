<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import type { MetaEvent, ParadigmEvent } from '@paradigms/types.js';

type TabKey = 'react' | 'plan' | 'reflection';

const props = withDefaults(
  defineProps<{
    defaultTab?: TabKey;
  }>(),
  { defaultTab: 'react' }
);

const TABS: Record<TabKey, { label: string; badge: string; defaultPrompt: string; hint: string }> = {
  react: {
    label: 'ReAct',
    badge: '并行工具 + 观察纠错',
    defaultPrompt: '请查询北京和上海当前的天气，然后用计算器算出两座城市的气温差（上海气温减去北京气温）。',
    hint: '观察第 1 轮如何并行发出两个 get_current_weather 调用并通过 callId 配对',
  },
  plan: {
    label: 'Plan-and-Solve',
    badge: 'Zod 计划 + 分步求解',
    defaultPrompt: '一个水果店周一卖出了 15 个苹果，周二卖出的苹果数量是周一的两倍，周三比周二少 5 个，三天共卖出多少个苹果？',
    hint: '观察 Planner 生成结构化计划后，Executor 每步如何在短上下文中依次求解',
  },
  reflection: {
    label: 'Reflection',
    badge: '生成-评审-修正闭环',
    defaultPrompt: '编写一个 TypeScript 函数 findPrimes(n: number): number[]，返回 1 到 n 之间（含 n）的所有素数。',
    hint: '仿真模式完整演示 v0 试除法 → Critic 挑刺 → v1 埃氏筛 → 二审通过的闭环',
  },
};

const activeTab = ref<TabKey>(props.defaultTab);
const prompt = ref<string>(TABS[props.defaultTab].defaultPrompt);
const useMock = ref<boolean>(true);
const showUsageRows = ref<boolean>(false);
const showUsageTable = ref<boolean>(false);
const expandedView = ref<boolean>(false);
const running = ref<boolean>(false);
const playing = ref<boolean>(false);
const runtimeOnline = ref<boolean>(false);
const hasApiKey = ref<boolean>(false);
const modelName = ref<string>('');
const metaInfo = ref<MetaEvent | null>(null);
const events = ref<ParadigmEvent[]>([]);
const visibleCount = ref<number>(0);
const streamEl = ref<HTMLElement | null>(null);
const userScrolledUp = ref<boolean>(false);

let abortCtrl: AbortController | null = null;
let replayTimer: ReturnType<typeof setInterval> | null = null;

/** 过滤后用于展示的事件流（默认隐藏逐轮记账行，减少垂直占位；顶部汇总始终显示） */
const displayEvents = computed(() =>
  showUsageRows.value ? events.value : events.value.filter((e) => e.type !== 'usage')
);

const shownEvents = computed(() => displayEvents.value.slice(0, visibleCount.value));

/** 本次运行截至当前进度的逐次计费明细（真实模型与仿真均实时动态生成） */
const usageHistory = computed(() => {
  if (visibleCount.value === 0) return [];
  const lastShown = shownEvents.value[shownEvents.value.length - 1];
  const rawIndex = lastShown ? events.value.indexOf(lastShown) : -1;
  const limit = rawIndex >= 0 ? rawIndex : events.value.length - 1;
  return events.value
    .slice(0, limit + 1)
    .filter((e): e is Extract<ParadigmEvent, { type: 'usage' }> => e.type === 'usage');
});

/** 根据当前可见进度计算实时累计 Token（即便隐藏 usage 行，顶部汇总依然精确跟随） */
const currentUsage = computed(() => {
  const list = usageHistory.value;
  return list.length > 0 ? list[list.length - 1] : null;
});

/** 顶部白话旁白：一屏内始终看清当前播到哪一步 */
const narration = computed(() => {
  const last = shownEvents.value[shownEvents.value.length - 1];
  if (!last) {
    if (running.value) return '正在连接本地运行时，等待事件流返回…';
    return '点击「运行离线仿真」即可零成本回放；所有事件在下方固定视口内滚动展示，不会撑爆页面。';
  }
  switch (last.type) {
    case 'round_start':
      return `进入第 ${last.round ?? 1} 轮循环…`;
    case 'reasoning':
      return '模型正在进行内部思维链推理（Reasoning）…';
    case 'thought':
      return '模型输出可见思考，准备决定下一步行动。';
    case 'tool_call':
      return `发起原生工具调用：${last.tool}（callId: ${last.callId ?? '—'}）`;
    case 'tool_result':
      return `收到工具 ${last.tool} 观察结果（${last.ok ? '成功' : '错误回灌自愈'}）`;
    case 'plan':
      return `Planner 已生成 ${last.steps.length} 步结构化计划，准备交由 Executor 逐项求解。`;
    case 'step_start':
      return `Executor 开始执行第 ${last.step} 步…`;
    case 'step_result':
      return `第 ${last.step} 步求解完成，结果写入短历史。`;
    case 'draft':
      return `Generator 产出草稿 v${last.iteration}，准备交由 Critic 评审。`;
    case 'critique':
      return last.passed
        ? `Critic 第 ${last.iteration} 轮评审通过（passed=true），准备交付！`
        : `Critic 第 ${last.iteration} 轮发现 ${last.issues.length} 处问题，打回修正…`;
    case 'final_answer':
      return '任务完成，已产出 Final Answer。';
    case 'error':
      return `执行中止或出错：${last.message}`;
    default:
      return '记录本轮 Token 消耗。';
  }
});

function clearReplay() {
  if (replayTimer) {
    clearInterval(replayTimer);
    replayTimer = null;
  }
  playing.value = false;
}

function scrollStreamToBottom() {
  if (userScrolledUp.value || !streamEl.value) return;
  nextTick(() => {
    if (streamEl.value) {
      streamEl.value.scrollTop = streamEl.value.scrollHeight;
    }
  });
}

function onStreamScroll() {
  const el = streamEl.value;
  if (!el) return;
  const distanceToBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
  userScrolledUp.value = distanceToBottom > 40;
}

watch(visibleCount, () => {
  scrollStreamToBottom();
});

watch(showUsageRows, () => {
  // 切换显示逐轮记账时，钳制可见步数避免越界
  if (visibleCount.value > displayEvents.value.length) {
    visibleCount.value = displayEvents.value.length;
  }
});

function switchTab(tab: TabKey) {
  stopRun();
  activeTab.value = tab;
  prompt.value = TABS[tab].defaultPrompt;
  events.value = [];
  visibleCount.value = 0;
  metaInfo.value = null;
  userScrolledUp.value = false;
}

function stopRun() {
  clearReplay();
  if (abortCtrl) {
    abortCtrl.abort();
    abortCtrl = null;
  }
  running.value = false;
}

function stepPrev() {
  clearReplay();
  if (visibleCount.value > 1) {
    visibleCount.value--;
    userScrolledUp.value = false;
  }
}

function stepNext() {
  clearReplay();
  if (visibleCount.value < displayEvents.value.length) {
    visibleCount.value++;
    userScrolledUp.value = false;
  }
}

function togglePlay() {
  if (playing.value) {
    clearReplay();
    return;
  }
  if (displayEvents.value.length === 0) return;
  userScrolledUp.value = false;
  if (visibleCount.value >= displayEvents.value.length) {
    visibleCount.value = 1;
  }
  playing.value = true;
  replayTimer = setInterval(() => {
    if (visibleCount.value >= displayEvents.value.length) {
      clearReplay();
    } else {
      visibleCount.value++;
    }
  }, 650);
}

function showAll() {
  clearReplay();
  userScrolledUp.value = false;
  visibleCount.value = displayEvents.value.length;
}

function onScrub(e: Event) {
  clearReplay();
  const val = Number((e.target as HTMLInputElement).value);
  visibleCount.value = val;
  userScrolledUp.value = false;
}

async function run() {
  stopRun();
  events.value = [];
  visibleCount.value = 0;
  metaInfo.value = null;
  userScrolledUp.value = false;
  running.value = true;
  abortCtrl = new AbortController();

  try {
    const res = await fetch('/api/agent/run', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        paradigm: activeTab.value,
        prompt: prompt.value,
        mock: useMock.value,
      }),
      signal: abortCtrl.signal,
    });

    if (!res.ok || !res.body) {
      events.value.push({
        type: 'error',
        message: `本地运行时不可用（HTTP ${res.status}），请通过 pnpm run docs:learn 启动文档站。`,
      });
      visibleCount.value = displayEvents.value.length;
      return;
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const chunks = buffer.split('\n\n');
      buffer = chunks.pop() ?? '';

      for (const chunk of chunks) {
        const line = chunk.trim();
        if (!line.startsWith('data:')) continue;
        const data = line.slice(5).trim();
        if (data === '[DONE]') continue;
        try {
          const parsed = JSON.parse(data) as ParadigmEvent | MetaEvent;
          if (parsed.type === 'meta') {
            metaInfo.value = parsed;
          } else {
            events.value.push(parsed);
            if (!useMock.value) {
              visibleCount.value = displayEvents.value.length;
            }
          }
        } catch {
          // 忽略残缺帧
        }
      }
    }

    if (useMock.value && displayEvents.value.length > 0) {
      visibleCount.value = 1;
      togglePlay();
    } else {
      visibleCount.value = displayEvents.value.length;
    }
  } catch (err: unknown) {
    if ((err as { name?: string })?.name !== 'AbortError') {
      events.value.push({
        type: 'error',
        message:
          '未连接到本地 VitePress 运行时中间件（静态构建预览下仅展示界面，请运行 pnpm run docs:learn 体验实时与仿真流）。',
      });
      visibleCount.value = displayEvents.value.length;
    }
  } finally {
    running.value = false;
    abortCtrl = null;
  }
}

onMounted(async () => {
  try {
    const res = await fetch('/api/agent/status');
    if (res.ok) {
      const data = (await res.json()) as { hasApiKey?: boolean; model?: string };
      runtimeOnline.value = true;
      hasApiKey.value = Boolean(data.hasApiKey);
      modelName.value = data.model ?? '';
    }
  } catch {
    runtimeOnline.value = false;
  }
});

onBeforeUnmount(() => {
  stopRun();
});
</script>

<template>
  <div class="plab sh-no-print">
    <!-- 顶部：范式 Tab + 运行时状态 -->
    <div class="plab__top">
      <div class="plab__tabs" role="tablist" aria-label="选择要运行的经典范式">
        <button
          v-for="(cfg, key) in TABS"
          :key="key"
          type="button"
          role="tab"
          class="plab__tab sh-focusable"
          :class="{ on: activeTab === key }"
          :aria-selected="activeTab === key"
          @click="switchTab(key as TabKey)"
        >
          <span>{{ cfg.label }}</span>
          <small>{{ cfg.badge }}</small>
        </button>
      </div>
      <div class="plab__status">
        <span class="plab__dot" :class="runtimeOnline ? 'is-ok' : 'is-off'"></span>
        <span>{{ runtimeOnline ? (hasApiKey ? `已就绪 · ${modelName}` : '本地在线 · 未配 Key（仅仿真）') : '静态预览模式' }}</span>
      </div>
    </div>

    <!-- 输入与运行按钮 -->
    <div class="plab__controls">
      <textarea v-model="prompt" rows="2" class="plab__input" aria-label="测试任务输入"></textarea>
      <div class="plab__bar">
        <div class="plab__toggles">
          <label class="plab__toggle">
            <input v-model="useMock" type="checkbox" :disabled="!hasApiKey" />
            <span>离线仿真（零 token）</span>
          </label>
          <label class="plab__toggle">
            <input v-model="showUsageRows" type="checkbox" />
            <span>显示逐轮记账</span>
          </label>
        </div>

        <div class="plab__actions">
          <button v-if="!running" type="button" class="plab__btn plab__btn--primary sh-focusable" @click="run">
            {{ useMock ? '▶ 运行离线仿真' : '⚡ 实测真实模型' }}
          </button>
          <button v-else type="button" class="plab__btn plab__btn--danger sh-focusable" @click="stopRun">
            ■ 中止运行
          </button>
          <button type="button" class="plab__btn sh-focusable" @click="expandedView = !expandedView">
            {{ expandedView ? '收起视口' : '展开全部高度' }}
          </button>
        </div>
      </div>
    </div>

    <!-- 实时旁白 + 回放控制器（始终留在视口顶部，不随事件流滚走） -->
    <div class="plab__narration">
      <div class="plab__narration-text">
        <span v-if="metaInfo" class="sh-badge" :class="metaInfo.mode === 'live' ? 'sh-badge--final' : 'sh-badge--observe'">
          {{ metaInfo.mode === 'live' ? `Live · ${metaInfo.model}` : 'Simulation' }}
        </span>
        <span class="plab__narration-msg">{{ narration }}</span>
      </div>
      <div v-if="currentUsage" class="plab__usage-pill">
        <span>
          {{ metaInfo?.mode === 'live' ? '实时' : '仿真' }}累计 <strong>{{ currentUsage.sessionTotalTokens }}</strong> tokens（Prompt {{ currentUsage.sessionPromptTokens }}）
        </span>
        <button type="button" class="plab__mini-btn sh-focusable" @click="showUsageTable = !showUsageTable">
          {{ showUsageTable ? '收起账单' : '账单明细' }}
        </button>
      </div>
    </div>

    <div v-if="showUsageTable && usageHistory.length > 0" class="plab__bill">
      <div class="plab__bill-head">
        <span>本次运行成本账（{{ metaInfo?.mode === 'live' ? '真实模型实时 usage' : '离线仿真采样 usage' }}）</span>
        <span>共 {{ usageHistory.length }} 次计费调用</span>
      </div>
      <table class="plab__bill-table">
        <thead>
          <tr>
            <th>#</th>
            <th>轮次</th>
            <th>Prompt</th>
            <th>Completion</th>
            <th>本轮合计</th>
            <th>会话累计</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="(u, ui) in usageHistory" :key="ui">
            <td>{{ ui + 1 }}</td>
            <td>{{ u.round !== undefined ? `第 ${u.round} 轮` : '规划' }}</td>
            <td>{{ u.promptTokens }}</td>
            <td>{{ u.completionTokens }}</td>
            <td>{{ u.totalTokens }}</td>
            <td><strong>{{ u.sessionTotalTokens }}</strong></td>
          </tr>
        </tbody>
      </table>
    </div>

    <div v-if="displayEvents.length > 0" class="plab__player">
      <div class="plab__player-btns">
        <button type="button" class="plab__pbtn sh-focusable" :disabled="visibleCount <= 1" @click="stepPrev">◀ 上一步</button>
        <button type="button" class="plab__pbtn plab__pbtn--accent sh-focusable" @click="togglePlay">
          {{ playing ? '⏸ 暂停' : visibleCount >= displayEvents.length ? '↻ 重播' : '▶ 继续' }}
        </button>
        <button type="button" class="plab__pbtn sh-focusable" :disabled="visibleCount >= displayEvents.length" @click="stepNext">
          下一步 ▶
        </button>
        <button
          v-if="visibleCount < displayEvents.length"
          type="button"
          class="plab__pbtn sh-focusable"
          @click="showAll"
        >
          跳至末尾
        </button>
      </div>
      <div class="plab__scrubber">
        <input
          type="range"
          min="1"
          :max="displayEvents.length"
          :value="Math.max(1, visibleCount)"
          aria-label="回放进度"
          @input="onScrub"
        />
        <span class="plab__progress">{{ visibleCount }} / {{ displayEvents.length }}</span>
      </div>
    </div>

    <!-- 固定高度的内部滚动事件流容器 -->
    <div
      ref="streamEl"
      class="plab__stream"
      :class="{ 'is-expanded': expandedView }"
      @scroll="onStreamScroll"
    >
      <div v-if="shownEvents.length === 0" class="plab__empty">
        {{ TABS[activeTab].hint }}
      </div>

      <div
        v-for="(evt, idx) in shownEvents"
        :key="idx"
        class="plab__evt"
        :class="[`plab__evt--${evt.type}`, { 'is-latest': idx === shownEvents.length - 1 }]"
      >
        <template v-if="evt.type === 'round_start'">
          <div class="plab__divider">第 {{ evt.round }} 轮</div>
        </template>

        <template v-else-if="evt.type === 'reasoning'">
          <span class="sh-badge sh-badge--thought">Reasoning 思维链</span>
          <p class="plab__text">{{ evt.content }}</p>
        </template>

        <template v-else-if="evt.type === 'thought'">
          <span class="sh-badge sh-badge--thought">Thought</span>
          <p class="plab__text">{{ evt.content }}</p>
        </template>

        <template v-else-if="evt.type === 'tool_call'">
          <span class="sh-badge sh-badge--action">Action · {{ evt.tool }}</span>
          <code class="plab__code">{{ JSON.stringify(evt.input) }}</code>
          <span v-if="evt.callId" class="plab__callid">callId: {{ evt.callId }}</span>
        </template>

        <template v-else-if="evt.type === 'tool_result'">
          <span class="sh-badge" :class="evt.ok ? 'sh-badge--observe' : 'sh-badge--danger'">
            Observation · {{ evt.tool }} ({{ evt.ok ? 'ok' : 'error' }} · {{ evt.durationMs }}ms)
          </span>
          <p class="plab__text">{{ evt.output }}</p>
        </template>

        <template v-else-if="evt.type === 'plan'">
          <span class="sh-badge sh-badge--thought">Plan 全局计划（{{ evt.steps.length }} 步）</span>
          <ol class="plab__plan">
            <li v-for="(s, si) in evt.steps" :key="si">{{ s.task }}</li>
          </ol>
        </template>

        <template v-else-if="evt.type === 'step_start'">
          <span class="sh-badge sh-badge--action">Step {{ evt.step }} 开始</span>
          <p class="plab__text">{{ evt.task }}</p>
        </template>

        <template v-else-if="evt.type === 'step_result'">
          <span class="sh-badge sh-badge--observe">Step {{ evt.step }} 结果</span>
          <p class="plab__text">{{ evt.output }}</p>
        </template>

        <template v-else-if="evt.type === 'draft'">
          <span class="sh-badge sh-badge--action">Draft 草稿 v{{ evt.iteration }}</span>
          <pre class="plab__pre"><code>{{ evt.content }}</code></pre>
        </template>

        <template v-else-if="evt.type === 'critique'">
          <span class="sh-badge" :class="evt.passed ? 'sh-badge--observe' : 'sh-badge--danger'">
            Critique 第 {{ evt.iteration }} 轮 · {{ evt.passed ? '✅ 通过' : '❌ 需修正' }}
          </span>
          <ul v-if="evt.issues.length > 0" class="plab__list">
            <li v-for="(iss, ii) in evt.issues" :key="`i-${ii}`">问题：{{ iss }}</li>
            <li v-for="(sug, si) in evt.suggestions" :key="`s-${si}`">建议：{{ sug }}</li>
          </ul>
        </template>

        <template v-else-if="evt.type === 'usage'">
          <span class="plab__usage-line">
            📊 Usage：prompt {{ evt.promptTokens }} + completion {{ evt.completionTokens }} = {{ evt.totalTokens }}（累计 {{ evt.sessionTotalTokens }}）
          </span>
        </template>

        <template v-else-if="evt.type === 'final_answer'">
          <span class="sh-badge sh-badge--final">Final Answer</span>
          <pre v-if="evt.content.includes('\n')" class="plab__pre"><code>{{ evt.content }}</code></pre>
          <p v-else class="plab__text plab__text--final">{{ evt.content }}</p>
        </template>

        <template v-else-if="evt.type === 'error'">
          <span class="sh-badge sh-badge--danger">Error</span>
          <p class="plab__text">{{ evt.message }}</p>
        </template>
      </div>
    </div>
  </div>
</template>

<style scoped>
.plab {
  margin: 20px 0 24px;
  padding: 16px;
  background: var(--sh-surface);
  border: 1px solid var(--sh-border);
  border-radius: var(--sh-radius-lg);
  box-shadow: var(--sh-shadow);
}

.plab__top {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: center;
  gap: 10px;
  margin-bottom: 10px;
}

.plab__tabs {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.plab__tab {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  padding: 5px 11px;
  background: var(--sh-surface-2);
  border: 1px solid var(--sh-border);
  border-radius: var(--sh-radius);
  cursor: pointer;
  color: var(--vp-c-text-2);
}

.plab__tab span {
  font-size: 13px;
  font-weight: 700;
}

.plab__tab small {
  font-size: 11px;
  color: var(--vp-c-text-3);
}

.plab__tab.on {
  border-color: var(--vp-c-brand-1);
  background: var(--vp-c-brand-soft);
  color: var(--vp-c-brand-1);
}

.plab__status {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--vp-c-text-2);
}

.plab__dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
}

.plab__dot.is-ok {
  background: var(--sh-observe);
}

.plab__dot.is-off {
  background: var(--vp-c-text-3);
}

.plab__input {
  width: 100%;
  padding: 8px 12px;
  border: 1px solid var(--sh-border-strong);
  border-radius: var(--sh-radius);
  background: var(--sh-surface-2);
  color: var(--vp-c-text-1);
  font-size: 13px;
  line-height: 1.45;
  resize: vertical;
}

.plab__bar {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: center;
  gap: 10px;
  margin-top: 8px;
}

.plab__toggles {
  display: flex;
  flex-wrap: wrap;
  gap: 14px;
}

.plab__toggle {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 12px;
  color: var(--vp-c-text-2);
  cursor: pointer;
}

.plab__actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.plab__btn {
  padding: 5px 11px;
  border-radius: var(--sh-radius-sm);
  border: 1px solid var(--sh-border-strong);
  background: var(--sh-surface-2);
  color: var(--vp-c-text-1);
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}

.plab__btn--primary {
  background: var(--vp-c-brand-1);
  border-color: var(--vp-c-brand-1);
  color: #ffffff;
}

.plab__btn--danger {
  background: var(--sh-danger);
  border-color: var(--sh-danger);
  color: #ffffff;
}

.plab__narration {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
  margin-top: 10px;
  padding: 8px 12px;
  background: var(--sh-surface-2);
  border: 1px solid var(--sh-border);
  border-radius: var(--sh-radius);
  font-size: 12.5px;
}

.plab__narration-text {
  display: flex;
  align-items: center;
  gap: 8px;
  color: var(--vp-c-text-1);
}

.plab__narration-msg {
  font-weight: 500;
}

.plab__usage-pill {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-size: 12px;
  font-family: var(--vp-font-family-mono);
  color: var(--vp-c-text-2);
}

.plab__mini-btn {
  padding: 2px 8px;
  border: 1px solid var(--sh-border-strong);
  border-radius: var(--sh-radius-sm);
  background: var(--sh-surface);
  color: var(--vp-c-brand-1);
  font-family: var(--vp-font-family-base);
  font-size: 11.5px;
  font-weight: 600;
  cursor: pointer;
}

.plab__bill {
  margin-top: 8px;
  padding: 10px 12px;
  background: var(--sh-surface-2);
  border: 1px solid var(--sh-border);
  border-radius: var(--sh-radius);
  overflow-x: auto;
}

.plab__bill-head {
  display: flex;
  justify-content: space-between;
  gap: 8px;
  font-size: 12px;
  font-weight: 600;
  color: var(--vp-c-text-2);
  margin-bottom: 6px;
}

.plab__bill-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 12px;
  font-family: var(--vp-font-family-mono);
  margin: 0 !important;
  display: table !important;
}

.plab__bill-table th,
.plab__bill-table td {
  padding: 4px 8px;
  border: 1px solid var(--sh-border);
  text-align: right;
}

.plab__bill-table th:first-child,
.plab__bill-table td:first-child,
.plab__bill-table th:nth-child(2),
.plab__bill-table td:nth-child(2) {
  text-align: left;
}

.plab__player {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-top: 8px;
  padding: 6px 10px;
  background: var(--sh-surface-2);
  border: 1px solid var(--sh-border);
  border-radius: var(--sh-radius);
}

.plab__player-btns {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.plab__pbtn {
  padding: 3px 9px;
  border: 1px solid var(--sh-border-strong);
  border-radius: var(--sh-radius-sm);
  background: var(--sh-surface);
  color: var(--vp-c-text-1);
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}

.plab__pbtn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.plab__pbtn--accent {
  border-color: var(--vp-c-brand-1);
  color: var(--vp-c-brand-1);
}

.plab__scrubber {
  display: flex;
  align-items: center;
  gap: 8px;
  flex: 1;
  min-width: 160px;
  max-width: 280px;
}

.plab__scrubber input[type='range'] {
  flex: 1;
  accent-color: var(--vp-c-brand-1);
  cursor: pointer;
}

.plab__progress {
  font-size: 12px;
  font-family: var(--vp-font-family-mono);
  color: var(--vp-c-text-2);
  white-space: nowrap;
}

/* 关键优化：默认固定最大高度 + 内部平滑滚动，绝不撑爆页面 */
.plab__stream {
  margin-top: 10px;
  max-height: 360px;
  overflow-y: auto;
  padding-right: 4px;
  display: flex;
  flex-direction: column;
  gap: 8px;
  scroll-behavior: smooth;
  overscroll-behavior: contain;
}

.plab__stream.is-expanded {
  max-height: none;
  overflow-y: visible;
}

.plab__empty {
  padding: 20px;
  text-align: center;
  font-size: 13px;
  color: var(--vp-c-text-3);
  background: var(--sh-surface-2);
  border: 1px dashed var(--sh-border-strong);
  border-radius: var(--sh-radius);
}

.plab__evt {
  padding: 9px 12px;
  background: var(--sh-surface-2);
  border: 1px solid var(--sh-border);
  border-radius: var(--sh-radius);
  transition: border-color 0.2s var(--sh-ease);
}

.plab__evt.is-latest {
  border-color: var(--vp-c-brand-1);
}

.plab__evt--round_start,
.plab__evt--usage {
  padding: 3px 8px;
  background: transparent;
  border: 0;
}

.plab__divider {
  font-size: 12px;
  font-weight: 700;
  color: var(--vp-c-text-3);
  border-bottom: 1px dashed var(--sh-border-strong);
  padding-bottom: 3px;
}

.plab__text {
  margin: 5px 0 0;
  font-size: 13px;
  line-height: 1.55;
  color: var(--vp-c-text-1);
}

.plab__text--final {
  font-weight: 600;
}

.plab__code {
  display: inline-block;
  margin-left: 8px;
  font-size: 12px;
}

.plab__callid {
  display: inline-block;
  margin-left: 8px;
  font-size: 11px;
  font-family: var(--vp-font-family-mono);
  color: var(--vp-c-text-3);
}

.plab__plan,
.plab__list {
  margin: 5px 0 0;
  padding-left: 18px;
  font-size: 13px;
  line-height: 1.55;
  color: var(--vp-c-text-1);
}

.plab__pre {
  margin: 6px 0 0;
  padding: 8px 10px;
  max-height: 160px;
  overflow: auto;
  background: var(--sh-surface);
  border: 1px solid var(--sh-border);
  border-radius: var(--sh-radius-sm);
  font-size: 12px;
  line-height: 1.45;
}

.plab__usage-line {
  font-size: 11.5px;
  font-family: var(--vp-font-family-mono);
  color: var(--vp-c-text-3);
}
</style>
