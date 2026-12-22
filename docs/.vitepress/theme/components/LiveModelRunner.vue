<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue';

interface Props {
  paradigm: 'apps_travel' | 'apps_research' | 'apps_town';
  title: string;
  hint: string;
  payload: Record<string, unknown>;
}

interface LiveLogItem {
  id: number;
  tag: string;
  tone: 'cyan' | 'emerald' | 'amber' | 'violet' | 'rose';
  title: string;
  detail: string;
}

const props = defineProps<Props>();

const hasApiKey = ref(false);
const serverOnline = ref(false);
const modelName = ref('');
const running = ref(false);
const errorText = ref('');
const metaBanner = ref('');
const logs = ref<LiveLogItem[]>([]);
let seq = 0;
let abortCtrl: AbortController | null = null;

function pushLog(tag: string, tone: LiveLogItem['tone'], title: string, detail: string) {
  seq += 1;
  logs.value.push({ id: seq, tag, tone, title, detail });
}

function handleEvent(ev: Record<string, unknown>) {
  const type = String(ev.type ?? '');
  if (type === 'meta') {
    const mode = ev.mode === 'live' ? 'LIVE 真实大模型' : '离线仿真';
    metaBanner.value = `${mode} · 模型 ${String(ev.model ?? modelName.value)}${ev.reason ? `（${String(ev.reason)}）` : ''}`;
    return;
  }
  if (type === 'error') {
    errorText.value = String(ev.message ?? '未知错误');
    return;
  }
  if (type === 'travel_node') {
    pushLog('STATE_GRAPH', 'cyan', `节点 ${String(ev.node)}`, String(ev.message ?? '执行中'));
    return;
  }
  if (type === 'travel_weather') {
    const days = Array.isArray(ev.days) ? (ev.days as Array<Record<string, unknown>>) : [];
    const summary = days
      .map((d) => `${String(d.date ?? '').slice(5)} ${String(d.condition ?? '')} ${String(d.minTempC ?? '')}~${String(d.maxTempC ?? '')}°C`)
      .join(' | ');
    pushLog(
      ev.source === 'open-meteo' ? 'OPEN-METEO 实时' : '天气兜底',
      ev.source === 'open-meteo' ? 'emerald' : 'amber',
      `${String(ev.city ?? '')} 天气数据`,
      summary || String(ev.note ?? '')
    );
    return;
  }
  if (type === 'travel_itinerary') {
    const it = (ev.itinerary ?? {}) as Record<string, unknown>;
    const hotel = (it.hotel ?? {}) as Record<string, unknown>;
    const llmReview = typeof it.llmReview === 'string' ? ` | LLM 点评：${it.llmReview}` : '';
    pushLog(
      ev.stage === 'revised' ? '自动修订' : '行程初稿',
      ev.stage === 'revised' ? 'amber' : 'cyan',
      `${String(it.city ?? '')} ${String(it.days ?? '')} 天 · 总花费 ¥${String(it.totalCost ?? '')}`,
      `酒店：${String(hotel.name ?? '未定')}（${String(hotel.tier ?? '-')}）${llmReview}`
    );
    return;
  }
  if (type === 'travel_eval') {
    const e = (ev.evaluation ?? {}) as Record<string, unknown>;
    const score = typeof e.totalScore === 'number' ? e.totalScore.toFixed(3) : '-';
    pushLog(
      e.passed ? 'EVAL PASS' : 'EVAL FAIL',
      e.passed ? 'emerald' : 'rose',
      `四维奖励得分 ${score}`,
      String(e.summary ?? '')
    );
    return;
  }
  if (type === 'travel_note') {
    pushLog('LLM 点评', 'violet', '真实大模型审校意见', String(ev.content ?? ''));
    return;
  }
  if (type === 'research_stage') {
    pushLog('STAGE', 'cyan', `阶段 ${String(ev.stage)} (${String(ev.progress ?? 0)}%)`, String(ev.detail ?? ''));
    return;
  }
  if (type === 'research_subtopics') {
    const list = Array.isArray(ev.subtopics) ? (ev.subtopics as Array<Record<string, unknown>>) : [];
    pushLog(
      'PLANNER',
      'violet',
      `拆解 ${list.length} 个子主题`,
      list.map((s) => String(s.title ?? '')).join(' / ')
    );
    return;
  }
  if (type === 'research_source') {
    const s = (ev.source ?? {}) as Record<string, unknown>;
    pushLog('SOURCE', 'emerald', `[${String(s.id ?? '')}] ${String(s.title ?? '')}`, String(s.domain ?? s.url ?? ''));
    return;
  }
  if (type === 'context_trim') {
    pushLog(
      'CONTEXT_TRIM',
      'amber',
      `Token 裁剪 ${String(ev.beforeTokens)} → ${String(ev.afterTokens)}`,
      `淘汰 ${String(ev.droppedCount ?? 0)} 条，截断输出 ${String(ev.truncatedOutputs ?? 0)} 次`
    );
    return;
  }
  if (type === 'research_verification_report') {
    const r = (ev.report ?? {}) as Record<string, unknown>;
    const conf = typeof r.overallConfidence === 'number' ? `${Math.round(r.overallConfidence * 100)}%` : '-';
    pushLog(
      'MAKER-CHECKER',
      'emerald',
      `核查通过 ${String(r.supportedClaims ?? 0)}/${String(r.totalClaims ?? 0)}（置信度 ${conf}）`,
      String(r.summary ?? '')
    );
    return;
  }
  if (type === 'research_report') {
    const r = (ev.report ?? {}) as Record<string, unknown>;
    pushLog('REPORT', 'violet', String(r.title ?? '深度研究报告'), String(r.executiveSummary ?? ''));
    return;
  }
  if (type === 'town_event_injected') {
    const p = (ev.payload ?? {}) as Record<string, unknown>;
    pushLog('EVENT', 'rose', `注入突发事件：${String(p.title ?? '')}`, String(p.description ?? ''));
    return;
  }
  if (type === 'town_dialogue') {
    const d = (ev.dialogue ?? {}) as Record<string, unknown>;
    pushLog(
      'A2A 真实对话',
      'violet',
      `${String(d.speakerName ?? d.speakerId)} → ${String(d.listenerName ?? d.listenerId)}`,
      String(d.content ?? '')
    );
    return;
  }
  if (type === 'town_tick') {
    const s = (ev.summary ?? {}) as Record<string, unknown>;
    pushLog(
      `TICK ${String(ev.tick)}`,
      'cyan',
      `社会时钟 ${String(s.timeLabel ?? '')} · 对话 ${String(s.dialogueCount ?? 0)} 句`,
      String(s.highlight ?? '')
    );
    return;
  }
}

async function runLive() {
  if (running.value) return;
  errorText.value = '';
  metaBanner.value = '';
  logs.value = [];
  running.value = true;
  abortCtrl = new AbortController();

  try {
    const bodyKey =
      props.paradigm === 'apps_travel'
        ? 'appsTravel'
        : props.paradigm === 'apps_research'
          ? 'appsResearch'
          : 'appsTown';

    const resp = await fetch('/api/agent/run', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        paradigm: props.paradigm,
        mock: false,
        [bodyKey]: props.payload,
      }),
      signal: abortCtrl.signal,
    });
    if (!resp.ok || !resp.body) {
      throw new Error(`HTTP ${resp.status}：请确认正在本地运行 pnpm run docs:learn`);
    }

    const reader = resp.body.getReader();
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
        const raw = line.slice(5).trim();
        if (!raw || raw === '[DONE]') continue;
        try {
          handleEvent(JSON.parse(raw) as Record<string, unknown>);
        } catch {
          // 忽略非 JSON 心跳
        }
      }
    }
  } catch (err: unknown) {
    if (err instanceof Error && err.name === 'AbortError') {
      pushLog('ABORT', 'amber', '已手动中止', '已通知服务端释放本次模型调用。');
    } else {
      errorText.value = err instanceof Error ? err.message : String(err);
    }
  } finally {
    running.value = false;
    abortCtrl = null;
  }
}

function stopLive() {
  abortCtrl?.abort();
}

onMounted(async () => {
  try {
    const res = await fetch('/api/agent/status');
    if (res.ok) {
      const json = (await res.json()) as { hasApiKey?: boolean; model?: string };
      serverOnline.value = true;
      hasApiKey.value = Boolean(json.hasApiKey);
      modelName.value = json.model ?? '';
    }
  } catch {
    serverOnline.value = false;
  }
});

onBeforeUnmount(() => {
  abortCtrl?.abort();
});
</script>

<template>
  <div class="lmr-box">
    <div class="lmr-bar">
      <div class="lmr-info">
        <span class="lmr-dot" :class="{ ready: serverOnline && hasApiKey, active: running }" />
        <strong class="lmr-title">{{ title }}</strong>
        <span v-if="serverOnline && hasApiKey" class="lmr-badge ready">
          本地真模型就绪 · {{ modelName }}
        </span>
        <span v-else-if="serverOnline" class="lmr-badge warn">
          未检测到 .env OPENAI_API_KEY
        </span>
        <span v-else class="lmr-badge muted">
          静态预览模式（本地运行 pnpm run docs:learn 可直连真模型）
        </span>
      </div>
      <div class="lmr-actions">
        <button
          v-if="!running"
          type="button"
          class="lmr-btn primary sh-focusable"
          :disabled="!serverOnline || !hasApiKey"
          @click="runLive"
        >
          ⚡ 用本地真模型实跑当前配置
        </button>
        <button v-else type="button" class="lmr-btn stop sh-focusable" @click="stopLive">
          ■ 停止调用
        </button>
      </div>
    </div>
    <div class="lmr-hint">{{ hint }}</div>

    <div v-if="metaBanner || errorText || logs.length > 0" class="lmr-stream">
      <div v-if="metaBanner" class="lmr-meta">{{ metaBanner }}</div>
      <div v-if="errorText" class="lmr-error">{{ errorText }}</div>
      <div v-if="logs.length > 0" class="lmr-list">
        <div v-for="item in logs" :key="item.id" class="lmr-item" :class="`tone-${item.tone}`">
          <span class="lmr-tag">{{ item.tag }}</span>
          <div class="lmr-body">
            <div class="lmr-item-title">{{ item.title }}</div>
            <div class="lmr-item-detail">{{ item.detail }}</div>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.lmr-box {
  margin-bottom: 14px;
  padding: 12px 14px;
  border-radius: var(--sh-radius-lg);
  border: 1px solid rgba(56, 189, 248, 0.36);
  background:
    radial-gradient(circle at 8% 20%, rgba(16, 185, 129, 0.14), transparent 42%),
    radial-gradient(circle at 92% 80%, rgba(168, 85, 247, 0.14), transparent 44%),
    linear-gradient(145deg, #071326 0%, #0d1f3d 100%);
  color: #f1f5f9;
  box-shadow: 0 8px 22px rgba(2, 6, 23, 0.25);
}
.lmr-bar {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: center;
  gap: 8px 12px;
}
.lmr-info {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}
.lmr-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: #64748b;
}
.lmr-dot.ready {
  background: #34d399;
  box-shadow: 0 0 10px #34d399;
}
.lmr-dot.active {
  background: #38bdf8;
  box-shadow: 0 0 12px #38bdf8;
  animation: lmr-pulse 1s ease-in-out infinite;
}
.lmr-title {
  font-size: 13px;
  font-weight: 700;
  color: #f8fafc;
}
.lmr-badge {
  font-family: var(--vp-font-family-mono);
  font-size: 10.5px;
  padding: 2px 8px;
  border-radius: 99px;
  border: 1px solid rgba(148, 163, 184, 0.35);
}
.lmr-badge.ready {
  border-color: rgba(52, 211, 153, 0.55);
  background: rgba(16, 185, 129, 0.18);
  color: #a7f3d0;
}
.lmr-badge.warn {
  border-color: rgba(251, 191, 36, 0.55);
  background: rgba(245, 158, 11, 0.16);
  color: #fde68a;
}
.lmr-badge.muted {
  color: #94a3b8;
}
.lmr-btn {
  padding: 6px 13px;
  border-radius: 9px;
  font-size: 12px;
  font-weight: 700;
  cursor: pointer;
  border: 1px solid transparent;
  transition: filter 0.18s ease, transform 0.18s ease;
}
.lmr-btn.primary {
  background: linear-gradient(135deg, #10b981 0%, #0ea5e9 100%);
  color: #041022;
  box-shadow: 0 4px 14px rgba(16, 185, 129, 0.35);
}
.lmr-btn.primary:hover:not(:disabled) {
  filter: brightness(1.08);
  transform: translateY(-1px);
}
.lmr-btn.primary:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}
.lmr-btn.stop {
  background: rgba(244, 63, 94, 0.22);
  border-color: #fb7185;
  color: #ffe4e6;
}
.lmr-hint {
  margin-top: 5px;
  font-size: 11.5px;
  line-height: 1.5;
  color: #94a3b8;
}
.lmr-stream {
  margin-top: 10px;
  padding-top: 10px;
  border-top: 1px solid rgba(148, 163, 184, 0.2);
  display: grid;
  gap: 8px;
}
.lmr-meta {
  font-family: var(--vp-font-family-mono);
  font-size: 11px;
  color: #7dd3fc;
}
.lmr-error {
  padding: 7px 10px;
  border-radius: 8px;
  background: rgba(244, 63, 94, 0.18);
  border: 1px solid rgba(251, 113, 133, 0.55);
  color: #fecdd3;
  font-size: 12px;
}
.lmr-list {
  display: grid;
  gap: 6px;
  max-height: 300px;
  overflow-y: auto;
  padding-right: 4px;
}
.lmr-item {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 7px 9px;
  border-radius: 8px;
  background: rgba(15, 23, 42, 0.72);
  border: 1px solid rgba(148, 163, 184, 0.2);
}
.lmr-item.tone-cyan {
  border-left: 3px solid #38bdf8;
}
.lmr-item.tone-emerald {
  border-left: 3px solid #34d399;
}
.lmr-item.tone-amber {
  border-left: 3px solid #fbbf24;
}
.lmr-item.tone-violet {
  border-left: 3px solid #c084fc;
}
.lmr-item.tone-rose {
  border-left: 3px solid #fb7185;
}
.lmr-tag {
  flex: none;
  font-family: var(--vp-font-family-mono);
  font-size: 9.5px;
  font-weight: 700;
  padding: 2px 6px;
  border-radius: 5px;
  background: rgba(56, 189, 248, 0.16);
  color: #bae6fd;
}
.lmr-body {
  min-width: 0;
  flex: 1;
}
.lmr-item-title {
  font-size: 12px;
  font-weight: 700;
  color: #f8fafc;
}
.lmr-item-detail {
  margin-top: 2px;
  font-size: 11.5px;
  line-height: 1.5;
  color: #cbd5e1;
  word-break: break-word;
}
@keyframes lmr-pulse {
  0%, 100% {
    opacity: 1;
  }
  50% {
    opacity: 0.4;
  }
}
</style>
