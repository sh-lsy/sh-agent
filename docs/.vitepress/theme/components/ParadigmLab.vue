<script setup lang="ts">
import { computed, onMounted, onBeforeUnmount, ref } from 'vue';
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
const running = ref<boolean>(false);
const runtimeOnline = ref<boolean>(false);
const hasApiKey = ref<boolean>(false);
const modelName = ref<string>('');
const metaInfo = ref<MetaEvent | null>(null);
const events = ref<ParadigmEvent[]>([]);
const visibleCount = ref<number>(0);

let abortCtrl: AbortController | null = null;
let replayTimer: ReturnType<typeof setInterval> | null = null;

const shownEvents = computed(() => events.value.slice(0, visibleCount.value));

const totalUsage = computed(() => {
  for (let i = shownEvents.value.length - 1; i >= 0; i--) {
    const e = shownEvents.value[i];
    if (e.type === 'usage') return e;
  }
  return null;
});

function clearReplay() {
  if (replayTimer) {
    clearInterval(replayTimer);
    replayTimer = null;
  }
}

function switchTab(tab: TabKey) {
  stopRun();
  activeTab.value = tab;
  prompt.value = TABS[tab].defaultPrompt;
  events.value = [];
  visibleCount.value = 0;
  metaInfo.value = null;
}

function stopRun() {
  clearReplay();
  if (abortCtrl) {
    abortCtrl.abort();
    abortCtrl = null;
  }
  running.value = false;
}

function stepForward() {
  clearReplay();
  if (visibleCount.value < events.value.length) visibleCount.value++;
}

function showAll() {
  clearReplay();
  visibleCount.value = events.value.length;
}

function replayAll() {
  clearReplay();
  if (events.value.length === 0) return;
  visibleCount.value = 1;
  replayTimer = setInterval(() => {
    if (visibleCount.value >= events.value.length) {
      clearReplay();
    } else {
      visibleCount.value++;
    }
  }, 420);
}

async function run() {
  stopRun();
  events.value = [];
  visibleCount.value = 0;
  metaInfo.value = null;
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
      events.value.push({ type: 'error', message: `本地运行时不可用（HTTP ${res.status}），请通过 pnpm run docs:learn 启动文档站。` });
      visibleCount.value = events.value.length;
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
              visibleCount.value = events.value.length;
            }
          }
        } catch {
          // 忽略残缺帧
        }
      }
    }

    if (useMock.value && events.value.length > 0) {
      replayAll();
    } else {
      visibleCount.value = events.value.length;
    }
  } catch (err: unknown) {
    if ((err as { name?: string })?.name !== 'AbortError') {
      events.value.push({
        type: 'error',
        message: '未连接到本地 VitePress 运行时中间件（静态构建预览下仅展示界面，请运行 pnpm run docs:learn 体验实时与仿真流）。',
      });
      visibleCount.value = events.value.length;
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

    <div class="plab__controls">
      <textarea v-model="prompt" rows="2" class="plab__input" aria-label="测试任务输入"></textarea>
      <div class="plab__bar">
        <label class="plab__toggle">
          <input v-model="useMock" type="checkbox" :disabled="!hasApiKey" />
          <span>离线仿真（零 token）{{ !hasApiKey ? ' · 未检测到 API Key' : '' }}</span>
        </label>

        <div class="plab__actions">
          <button v-if="!running" type="button" class="plab__btn plab__btn--primary sh-focusable" @click="run">
            {{ useMock ? '▶ 运行离线仿真' : '⚡ 实测真实模型（消耗 token）' }}
          </button>
          <button v-else type="button" class="plab__btn plab__btn--danger sh-focusable" @click="stopRun">
            ■ 中止运行
          </button>
          <button
            v-if="events.length > 0 && visibleCount < events.length"
            type="button"
            class="plab__btn sh-focusable"
            @click="stepForward"
          >
            单步 +1
          </button>
          <button
            v-if="events.length > 0 && visibleCount < events.length"
            type="button"
            class="plab__btn sh-focusable"
            @click="showAll"
          >
            全部展开
          </button>
          <button
            v-if="events.length > 0 && !running && visibleCount >= events.length"
            type="button"
            class="plab__btn sh-focusable"
            @click="replayAll"
          >
            ↻ 重播轨迹
          </button>
        </div>
      </div>
      <div class="plab__hint">{{ TABS[activeTab].hint }}</div>
    </div>

    <div v-if="metaInfo || totalUsage" class="plab__meta">
      <span v-if="metaInfo" class="sh-badge" :class="metaInfo.mode === 'live' ? 'sh-badge--final' : 'sh-badge--observe'">
        {{ metaInfo.mode === 'live' ? `Live · ${metaInfo.model}` : 'Simulation 离线仿真' }}
      </span>
      <span v-if="totalUsage" class="plab__usage">
        累计 Token：<strong>{{ totalUsage.sessionTotalTokens }}</strong>（Prompt {{ totalUsage.sessionPromptTokens }}）
      </span>
      <span v-if="events.length > 0" class="plab__progress">事件进度：{{ visibleCount }} / {{ events.length }}</span>
    </div>

    <div class="plab__stream">
      <div v-if="shownEvents.length === 0" class="plab__empty">
        点击上方「运行离线仿真」即可零成本查看 <code>ParadigmEvent</code> 实时事件流；配置 <code>.env</code> 后可取消勾选切到真实模型。
      </div>

      <div v-for="(evt, idx) in shownEvents" :key="idx" class="plab__evt" :class="`plab__evt--${evt.type}`">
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
  margin-bottom: 12px;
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
  padding: 6px 12px;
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
  padding: 10px 12px;
  border: 1px solid var(--sh-border-strong);
  border-radius: var(--sh-radius);
  background: var(--sh-surface-2);
  color: var(--vp-c-text-1);
  font-size: 13px;
  line-height: 1.5;
  resize: vertical;
}

.plab__bar {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: center;
  gap: 10px;
  margin-top: 10px;
}

.plab__toggle {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12.5px;
  color: var(--vp-c-text-2);
  cursor: pointer;
}

.plab__actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.plab__btn {
  padding: 6px 12px;
  border-radius: var(--sh-radius-sm);
  border: 1px solid var(--sh-border-strong);
  background: var(--sh-surface-2);
  color: var(--vp-c-text-1);
  font-size: 12.5px;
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

.plab__hint {
  margin-top: 8px;
  font-size: 12px;
  color: var(--vp-c-text-3);
}

.plab__meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px;
  margin-top: 12px;
  padding: 8px 12px;
  background: var(--sh-surface-2);
  border: 1px solid var(--sh-border);
  border-radius: var(--sh-radius);
  font-size: 12px;
  color: var(--vp-c-text-2);
}

.plab__progress {
  margin-left: auto;
  font-family: var(--vp-font-family-mono);
}

.plab__stream {
  margin-top: 12px;
  display: flex;
  flex-direction: column;
  gap: 8px;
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
  padding: 10px 12px;
  background: var(--sh-surface-2);
  border: 1px solid var(--sh-border);
  border-radius: var(--sh-radius);
}

.plab__evt--round_start,
.plab__evt--usage {
  padding: 4px 10px;
  background: transparent;
  border: 0;
}

.plab__divider {
  font-size: 12px;
  font-weight: 700;
  color: var(--vp-c-text-3);
  border-bottom: 1px dashed var(--sh-border-strong);
  padding-bottom: 4px;
}

.plab__text {
  margin: 6px 0 0;
  font-size: 13px;
  line-height: 1.6;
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
  margin: 6px 0 0;
  padding-left: 18px;
  font-size: 13px;
  line-height: 1.6;
  color: var(--vp-c-text-1);
}

.plab__pre {
  margin: 8px 0 0;
  padding: 10px 12px;
  background: var(--sh-surface);
  border: 1px solid var(--sh-border);
  border-radius: var(--sh-radius-sm);
  overflow-x: auto;
  font-size: 12px;
  line-height: 1.5;
}

.plab__usage-line {
  font-size: 12px;
  font-family: var(--vp-font-family-mono);
  color: var(--vp-c-text-3);
}
</style>
