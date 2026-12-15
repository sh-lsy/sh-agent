<script setup lang="ts">
import { ref, computed, onMounted, onBeforeUnmount } from 'vue';
import type { FrameworkEvent } from '@framework/types.js';
import type { MetaEvent } from '@fundamentals/events.js';

type StrategyMode = 'react' | 'plan' | 'reflection' | 'simple';

interface DisplayItem {
  id: number;
  kind: string;
  badge: string;
  tone: 'info' | 'hook' | 'action' | 'observe' | 'final' | 'danger';
  title: string;
  detail?: string;
}

const strategy = ref<StrategyMode>('react');
const useLive = ref(false);
const hasApiKey = ref(false);
const modelLabel = ref('deepseek-chat');

const enableLogger = ref(true);
const enableBudgetGuard = ref(false);
const maxTotalTokens = ref(200);
const enableApprovalGate = ref(true);
const approveDangerous = ref(false);
const triggerDangerousTool = ref(false);
const showHookTrace = ref(true);

const prompt = ref('帮我查一下北京天气，并计算 24 * 365 是多少小时。');
const running = ref(false);
const items = ref<DisplayItem[]>([]);
const metaNotice = ref('');
const totalTokens = ref(0);
const hookCount = ref(0);
const elapsedMs = ref(0);

let controller: AbortController | null = null;
let seq = 0;

const PRESETS: { label: string; apply: () => void }[] = [
  {
    label: '并行工具（ReAct）',
    apply: () => {
      strategy.value = 'react';
      triggerDangerousTool.value = false;
      enableBudgetGuard.value = false;
      enableApprovalGate.value = true;
      prompt.value = '帮我查一下北京天气，并计算 24 * 365 是多少小时。';
    },
  },
  {
    label: '高危转账拦截',
    apply: () => {
      strategy.value = 'react';
      triggerDangerousTool.value = true;
      enableBudgetGuard.value = false;
      enableApprovalGate.value = true;
      approveDangerous.value = false;
      prompt.value = '帮我向账户 ACME-001 转账 9999 元。';
    },
  },
  {
    label: '预算熔断演练',
    apply: () => {
      strategy.value = 'plan';
      triggerDangerousTool.value = false;
      enableBudgetGuard.value = true;
      maxTotalTokens.value = 180;
      prompt.value = '帮我拆分三个步骤：分析一年有多少小时、计算 24*365 并给出结论。';
    },
  },
  {
    label: '自我评审修订',
    apply: () => {
      strategy.value = 'reflection';
      triggerDangerousTool.value = false;
      enableBudgetGuard.value = false;
      prompt.value = '请写一段 3 句话的 TypeScript 组合式 Agent 微内核简介，并做自我评审修订。';
    },
  },
];

const visibleItems = computed(() =>
  showHookTrace.value ? items.value : items.value.filter((it) => it.kind !== 'hook_trace')
);

function pushItem(item: Omit<DisplayItem, 'id'>) {
  items.value.push({ ...item, id: ++seq });
}

function handleEvent(ev: FrameworkEvent | MetaEvent) {
  if (ev.type === 'meta') {
    metaNotice.value =
      ev.mode === 'live'
        ? `真实 API 模式 · 模型 ${ev.model}`
        : `离线仿真模式（真实微内核 + 脚本化假 LLM）${ev.reason ? ` · ${ev.reason}` : ''}`;
    return;
  }

  switch (ev.type) {
    case 'hook_trace':
      hookCount.value += 1;
      pushItem({
        kind: 'hook_trace',
        badge: `HOOK · ${ev.hook}`,
        tone: ev.phase === 'blocked' ? 'danger' : 'hook',
        title: `${ev.plugin} → ${ev.phase}`,
        detail: ev.detail,
      });
      break;
    case 'approval_required':
      pushItem({
        kind: 'approval_required',
        badge: ev.approved ? '审批通过' : '审批拦截',
        tone: ev.approved ? 'final' : 'danger',
        title: `高危工具 ${ev.tool}(${JSON.stringify(ev.args)})`,
        detail: ev.reason,
      });
      break;
    case 'round_start':
      pushItem({
        kind: 'round_start',
        badge: `第 ${ev.round} 轮`,
        tone: 'info',
        title: '开始新一轮推理',
      });
      break;
    case 'thought':
      pushItem({
        kind: 'thought',
        badge: 'Thought',
        tone: 'info',
        title: ev.content,
      });
      break;
    case 'tool_call':
      pushItem({
        kind: 'tool_call',
        badge: 'Tool Call',
        tone: 'action',
        title: `${ev.name}(${JSON.stringify(ev.args)})`,
      });
      break;
    case 'tool_result':
      pushItem({
        kind: 'tool_result',
        badge: ev.ok ? 'Tool OK' : 'Tool 失败',
        tone: ev.ok ? 'observe' : 'danger',
        title: `${ev.name} · ${ev.durationMs}ms`,
        detail: ev.output,
      });
      break;
    case 'plan':
      pushItem({
        kind: 'plan',
        badge: 'Plan',
        tone: 'info',
        title: `生成 ${ev.steps.length} 步计划`,
        detail: ev.steps.map((s, i) => `${i + 1}. ${s.task}`).join(' ｜ '),
      });
      break;
    case 'step_start':
      pushItem({
        kind: 'step_start',
        badge: `步骤 ${ev.step}`,
        tone: 'action',
        title: ev.task,
      });
      break;
    case 'step_result':
      pushItem({
        kind: 'step_result',
        badge: `步骤 ${ev.step} 完成`,
        tone: 'observe',
        title: ev.output,
      });
      break;
    case 'draft':
      pushItem({
        kind: 'draft',
        badge: `草稿 #${ev.iteration}`,
        tone: 'info',
        title: ev.content,
      });
      break;
    case 'critique':
      pushItem({
        kind: 'critique',
        badge: ev.passed ? '评审通过' : '评审未过',
        tone: ev.passed ? 'final' : 'danger',
        title: ev.passed ? '通过所有检查项' : `发现问题：${ev.issues.join('；')}`,
        detail: ev.suggestions.length ? `建议：${ev.suggestions.join('；')}` : undefined,
      });
      break;
    case 'usage':
      totalTokens.value = ev.sessionTotalTokens;
      break;
    case 'final_answer':
      pushItem({
        kind: 'final_answer',
        badge: 'Final Answer',
        tone: 'final',
        title: ev.content,
      });
      break;
    case 'error':
      pushItem({
        kind: 'error',
        badge: '终止 / Error',
        tone: 'danger',
        title: ev.message,
      });
      break;
  }
}

async function runLab() {
  if (running.value) return;
  items.value = [];
  totalTokens.value = 0;
  hookCount.value = 0;
  elapsedMs.value = 0;
  metaNotice.value = '';
  running.value = true;

  const startedAt = Date.now();
  controller = new AbortController();

  try {
    const res = await fetch('/api/agent/run', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        paradigm: 'framework',
        prompt: prompt.value,
        mock: !useLive.value,
        framework: {
          strategy: strategy.value,
          enableLogger: enableLogger.value,
          enableBudgetGuard: enableBudgetGuard.value,
          maxTotalTokens: maxTotalTokens.value,
          enableApprovalGate: enableApprovalGate.value,
          approveDangerous: approveDangerous.value,
          triggerDangerousTool: triggerDangerousTool.value,
        },
      }),
    });

    if (!res.ok || !res.body) {
      throw new Error(`服务不可用（HTTP ${res.status}），请在本地通过 pnpm run docs:learn 启动后体验实时实验台。`);
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = '';

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      const lines = buf.split('\n\n');
      buf = lines.pop() ?? '';
      for (const block of lines) {
        const line = block.trim();
        if (!line.startsWith('data:')) continue;
        const raw = line.slice(5).trim();
        if (raw === '[DONE]') continue;
        try {
          handleEvent(JSON.parse(raw) as FrameworkEvent | MetaEvent);
        } catch {
          // 忽略非 JSON 心跳帧
        }
      }
    }
  } catch (err: unknown) {
    if (controller?.signal.aborted) {
      pushItem({ kind: 'error', badge: '已中止', tone: 'danger', title: '已由用户主动中止本次运行。' });
    } else {
      const msg = err instanceof Error ? err.message : String(err);
      pushItem({ kind: 'error', badge: '运行失败', tone: 'danger', title: msg });
    }
  } finally {
    elapsedMs.value = Date.now() - startedAt;
    running.value = false;
    controller = null;
  }
}

function abortLab() {
  controller?.abort();
}

onMounted(async () => {
  try {
    const res = await fetch('/api/agent/status');
    if (res.ok) {
      const data = (await res.json()) as { hasApiKey?: boolean; model?: string };
      hasApiKey.value = Boolean(data.hasApiKey);
      if (data.model) modelLabel.value = data.model;
    }
  } catch {
    hasApiKey.value = false;
  }
});

onBeforeUnmount(() => controller?.abort());
</script>

<template>
  <div class="fl-wrap sh-no-print">
    <div class="fl-head">
      <div>
        <div class="fl-title">FrameworkLab · 微内核双模交互实验台</div>
        <div class="fl-sub">
          自由组合策略与插件，实时观察 <code>hook_trace</code>、审批闸门拦截与预算熔断（默认离线仿真，零 Token 消耗）
        </div>
      </div>
      <div class="fl-mode">
        <label class="fl-toggle">
          <input v-model="useLive" type="checkbox" :disabled="!hasApiKey" />
          <span>真实 API（{{ hasApiKey ? modelLabel : '未配置 Key' }}）</span>
        </label>
      </div>
    </div>

    <div class="fl-presets">
      <span class="fl-preset-label">快捷演练：</span>
      <button v-for="p in PRESETS" :key="p.label" type="button" class="fl-chip sh-focusable" @click="p.apply()">
        {{ p.label }}
      </button>
    </div>

    <div class="fl-panel">
      <div class="fl-row">
        <span class="fl-label">策略插槽</span>
        <div class="fl-radios">
          <button
            v-for="s in (['react', 'plan', 'reflection', 'simple'] as const)"
            :key="s"
            type="button"
            class="fl-chip sh-focusable"
            :class="{ on: strategy === s }"
            @click="strategy = s"
          >
            {{ s }}
          </button>
        </div>
      </div>

      <div class="fl-row">
        <span class="fl-label">插件组合</span>
        <div class="fl-checks">
          <label><input v-model="enableLogger" type="checkbox" /> Logger</label>
          <label><input v-model="enableBudgetGuard" type="checkbox" /> BudgetGuard</label>
          <label v-if="enableBudgetGuard" class="fl-inline-num">
            上限
            <input v-model.number="maxTotalTokens" type="number" min="60" max="5000" step="20" />
            tokens
          </label>
          <label><input v-model="enableApprovalGate" type="checkbox" /> ApprovalGate</label>
          <label v-if="enableApprovalGate && triggerDangerousTool">
            <input v-model="approveDangerous" type="checkbox" /> 允许高危转账
          </label>
          <label><input v-model="showHookTrace" type="checkbox" /> 显示 hook_trace</label>
        </div>
      </div>

      <div class="fl-input-row">
        <input v-model="prompt" type="text" class="fl-input" placeholder="输入测试任务..." @keydown.enter="runLab" />
        <button v-if="!running" type="button" class="fl-run sh-focusable" @click="runLab">运行微内核 ▶</button>
        <button v-else type="button" class="fl-stop sh-focusable" @click="abortLab">中止 ■</button>
      </div>
    </div>

    <div v-if="metaNotice || items.length" class="fl-bill">
      <span>{{ metaNotice || '执行中...' }}</span>
      <span class="fl-metrics">
        Tokens: <strong>{{ totalTokens }}</strong> · Hooks: <strong>{{ hookCount }}</strong> · 耗时:
        <strong>{{ elapsedMs }}ms</strong>
      </span>
    </div>

    <div class="fl-feed">
      <div v-if="!visibleItems.length" class="fl-empty">
        点击上方「快捷演练」或「运行微内核 ▶」，即可观察真实 <code>createAgent</code> 的完整插件与事件流。
      </div>
      <div v-for="it in visibleItems" :key="it.id" class="fl-item" :class="`fl-item--${it.tone}`">
        <span class="fl-badge">{{ it.badge }}</span>
        <div class="fl-body">
          <div class="fl-item-title">{{ it.title }}</div>
          <div v-if="it.detail" class="fl-item-detail">{{ it.detail }}</div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.fl-wrap {
  margin: 1.5rem 0;
  padding: 1.15rem 1.25rem;
  border: 1px solid var(--sh-border-strong);
  border-radius: var(--sh-r-lg);
  background: var(--sh-surface-1);
}
.fl-head {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: 0.75rem;
  margin-bottom: 0.8rem;
}
.fl-title {
  font-size: 1rem;
  font-weight: 700;
  color: var(--vp-c-text-1);
}
.fl-sub {
  font-size: 0.82rem;
  color: var(--vp-c-text-2);
  margin-top: 2px;
}
.fl-toggle {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 0.8rem;
  color: var(--vp-c-text-2);
}
.fl-presets {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  margin-bottom: 0.75rem;
}
.fl-preset-label,
.fl-label {
  font-size: 0.78rem;
  font-weight: 700;
  color: var(--vp-c-text-3);
  min-width: 62px;
}
.fl-panel {
  display: flex;
  flex-direction: column;
  gap: 0.65rem;
  padding: 0.85rem;
  border-radius: var(--sh-r-md);
  background: var(--sh-surface-2);
  border: 1px solid var(--sh-border);
}
.fl-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.6rem;
}
.fl-radios,
.fl-checks {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  font-size: 0.82rem;
  color: var(--vp-c-text-1);
}
.fl-inline-num input {
  width: 68px;
  padding: 2px 6px;
  border: 1px solid var(--sh-border-strong);
  border-radius: 5px;
  background: var(--sh-surface-1);
  color: var(--vp-c-text-1);
}
.fl-chip {
  padding: 4px 10px;
  font-size: 0.78rem;
  font-weight: 600;
  border-radius: var(--sh-r-sm);
  border: 1px solid var(--sh-border);
  background: var(--sh-surface-1);
  color: var(--vp-c-text-2);
  cursor: pointer;
}
.fl-chip.on {
  background: var(--sh-thought-bg);
  border-color: var(--sh-thought);
  color: var(--sh-thought);
}
.fl-input-row {
  display: flex;
  gap: 8px;
}
.fl-input {
  flex: 1;
  min-width: 0;
  padding: 7px 11px;
  border-radius: var(--sh-r-sm);
  border: 1px solid var(--sh-border-strong);
  background: var(--sh-surface-1);
  color: var(--vp-c-text-1);
  font-size: 0.86rem;
}
.fl-run,
.fl-stop {
  padding: 7px 14px;
  border-radius: var(--sh-r-sm);
  font-size: 0.84rem;
  font-weight: 700;
  border: none;
  cursor: pointer;
}
.fl-run {
  background: var(--sh-final);
  color: #fff;
}
.fl-stop {
  background: var(--sh-danger);
  color: #fff;
}
.fl-bill {
  margin-top: 0.75rem;
  padding: 0.5rem 0.75rem;
  border-radius: var(--sh-r-sm);
  background: var(--sh-surface-2);
  border: 1px solid var(--sh-border);
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: 0.5rem;
  font-size: 0.78rem;
  color: var(--vp-c-text-2);
}
.fl-feed {
  margin-top: 0.75rem;
  max-height: 390px;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.fl-empty {
  padding: 1.5rem 1rem;
  text-align: center;
  font-size: 0.84rem;
  color: var(--vp-c-text-3);
  border: 1px dashed var(--sh-border);
  border-radius: var(--sh-r-md);
}
.fl-item {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 0.52rem 0.72rem;
  border-radius: var(--sh-r-sm);
  border: 1px solid var(--sh-border);
  background: var(--sh-surface-2);
  font-size: 0.82rem;
}
.fl-item--hook {
  opacity: 0.86;
  padding: 0.36rem 0.65rem;
}
.fl-item--final {
  border-color: var(--sh-final);
  background: var(--sh-final-bg);
}
.fl-item--danger {
  border-color: var(--sh-danger);
  background: var(--sh-danger-bg);
}
.fl-badge {
  flex-shrink: 0;
  font-size: 0.7rem;
  font-weight: 700;
  font-family: var(--vp-font-family-mono);
  padding: 2px 7px;
  border-radius: 5px;
  background: var(--sh-surface-1);
  border: 1px solid var(--sh-border);
  color: var(--vp-c-text-2);
}
.fl-body {
  min-width: 0;
  flex: 1;
}
.fl-item-title {
  color: var(--vp-c-text-1);
  font-weight: 600;
  word-break: break-word;
}
.fl-item-detail {
  margin-top: 2px;
  font-size: 0.78rem;
  color: var(--vp-c-text-2);
  word-break: break-word;
}
</style>
