<script setup lang="ts">
import { ref, onMounted, onBeforeUnmount } from 'vue';
import type { InfraEvent } from '@infra/types.js';
import type { MetaEvent } from '@fundamentals/events.js';

type InfraScenario = 'memory_rag' | 'context_guard' | 'mcp_bridge' | 'a2a_eval';

interface DisplayItem {
  id: number;
  badge: string;
  tone: 'info' | 'hook' | 'action' | 'observe' | 'final' | 'danger';
  title: string;
  detail?: string;
}

const SCENARIOS: Record<InfraScenario, { label: string; prompt: string; desc: string }> = {
  memory_rag: {
    label: '4.1 记忆与 RAG',
    prompt: '帮我检索记忆库里关于 MCP 传输方式和上下文裁剪铁律的笔记，并总结要点。',
    desc: '真实 VectorMemoryStore 混合召回 + search_memory 工具调用 + 轨迹自动评分',
  },
  context_guard: {
    label: '4.2 上下文预算守卫',
    prompt: '基于历史长日志，帮我定位上下文裁剪与超长工具输出截断的效果。',
    desc: '注入冗长历史后触发 ContextGuardPlugin 自动裁剪与 afterTool 头尾截断',
  },
  mcp_bridge: {
    label: '4.3 MCP 工具桥接',
    prompt: '请调用 MCP 知识工具查询 mcp 主题，并估算 1200 输入 / 400 输出 token 的 fast 档成本。',
    desc: '同进程启动真实 McpServer + InMemoryTransport，将 MCP 工具无感挂入 createAgent',
  },
  a2a_eval: {
    label: '4.4/4.5 A2A 委派 + 评测',
    prompt: '请将「对比 MCP 与 A2A 边界」委派给合适技能的 Agent，并对本次运行做可验证奖励打分。',
    desc: 'A2A Router 按 Agent Card 匹配技能、驱动 Task 状态机并输出可验证奖励评分',
  },
};

const scenario = ref<InfraScenario>('mcp_bridge');
const prompt = ref(SCENARIOS.mcp_bridge.prompt);
const useLive = ref(false);
const hasApiKey = ref(false);
const modelLabel = ref('deepseek-chat');
const maxTokens = ref(360);
const maxToolOutputChars = ref(240);

const running = ref(false);
const items = ref<DisplayItem[]>([]);
const metaNotice = ref('');
const evalSummary = ref('');

let controller: AbortController | null = null;
let seq = 0;

function selectScenario(key: InfraScenario) {
  scenario.value = key;
  prompt.value = SCENARIOS[key].prompt;
}

function pushItem(item: Omit<DisplayItem, 'id'>) {
  items.value.push({ ...item, id: ++seq });
}

function handleEvent(ev: InfraEvent | MetaEvent) {
  if (ev.type === 'meta') {
    metaNotice.value =
      ev.mode === 'live'
        ? `真实 API 模式 · 模型 ${ev.model}`
        : `离线仿真模式（真实第四章基础设施 + 脚本化假模型）${ev.reason ? ` · ${ev.reason}` : ''}`;
    return;
  }

  switch (ev.type) {
    case 'memory_recall':
      pushItem({
        badge: 'MEMORY',
        tone: 'info',
        title: `混合检索命中 ${ev.hits} 条（最高分 ${ev.topScore.toFixed(2)}）`,
        detail: ev.summary,
      });
      break;
    case 'context_trim':
      pushItem({
        badge: 'CONTEXT',
        tone: 'hook',
        title: ev.truncatedOutputs
          ? `工具输出截断：${ev.beforeTokens} → ${ev.afterTokens} 字符`
          : `Token 预算裁剪：${ev.beforeTokens} → ${ev.afterTokens} tokens（淘汰 ${ev.droppedCount} 条）`,
      });
      break;
    case 'mcp_call':
      pushItem({
        badge: `MCP · ${ev.transport}`,
        tone: ev.ok ? 'action' : 'danger',
        title: `${ev.server} / ${ev.tool}（${ev.durationMs}ms）`,
        detail: ev.ok ? 'JSON-RPC 调用成功，结果已回灌微内核' : ev.detail,
      });
      break;
    case 'a2a_task':
      pushItem({
        badge: `A2A · ${ev.state}`,
        tone: ev.state === 'failed' ? 'danger' : ev.state === 'completed' ? 'observe' : 'info',
        title: `委派给 ${ev.targetAgent}（${ev.taskId.slice(0, 18)}…）`,
        detail: ev.summary,
      });
      break;
    case 'eval_score':
      evalSummary.value = `${ev.passed ? '✅ PASS' : '❌ FAIL'} · 综合奖励分 ${ev.totalScore.toFixed(3)}（${ev.summary}）`;
      pushItem({
        badge: 'EVAL',
        tone: ev.passed ? 'observe' : 'danger',
        title: `${ev.caseId} 综合得分 ${ev.totalScore.toFixed(3)}`,
        detail: ev.summary,
      });
      break;
    case 'tool_call':
      pushItem({
        badge: 'TOOL CALL',
        tone: 'action',
        title: `调用工具 ${ev.tool}`,
        detail: JSON.stringify(ev.input),
      });
      break;
    case 'tool_result':
      pushItem({
        badge: ev.ok ? 'TOOL OK' : 'TOOL ERR',
        tone: ev.ok ? 'observe' : 'danger',
        title: `${ev.tool} 返回结果`,
        detail: ev.output.slice(0, 260),
      });
      break;
    case 'hook_trace':
      pushItem({
        badge: `HOOK · ${ev.hook}`,
        tone: 'hook',
        title: `${ev.plugin} → ${ev.phase}`,
        detail: ev.detail,
      });
      break;
    case 'final_answer':
      pushItem({
        badge: 'FINAL',
        tone: 'final',
        title: '最终输出',
        detail: ev.content,
      });
      break;
    case 'error':
      pushItem({
        badge: 'ERROR',
        tone: 'danger',
        title: '运行异常',
        detail: ev.message,
      });
      break;
    default:
      break;
  }
}

function runStaticFallback() {
  metaNotice.value = '纯静态页面预览模式（如需连接本地真实 MCP/Agent 运行时，请运行 pnpm run docs:learn）';
  const s = scenario.value;
  if (s === 'mcp_bridge') {
    handleEvent({ type: 'mcp_call', server: 'sh-agent-handbook-mcp', tool: 'lookup_handbook', transport: 'in-memory', ok: true, durationMs: 3 });
    handleEvent({ type: 'final_answer', content: '已通过 MCP 适配器查询到 MCP 2026-07-28 规范要点并完成 Token 成本估算。' });
    handleEvent({ type: 'eval_score', caseId: 'infra-lab-mcp_bridge', totalScore: 0.96, passed: true, summary: 'answer-match=1.00 · tool-hit=1.00 · efficiency=0.90 · no-error=1.00' });
  } else if (s === 'a2a_eval') {
    handleEvent({ type: 'a2a_task', taskId: 'a2a-static-demo', targetAgent: 'research-specialist', state: 'submitted', summary: '任务已提交' });
    handleEvent({ type: 'a2a_task', taskId: 'a2a-static-demo', targetAgent: 'research-specialist', state: 'completed', summary: '交付 research-report.md' });
    handleEvent({ type: 'eval_score', caseId: 'infra-lab-a2a', totalScore: 1.0, passed: true, summary: 'answer-match=1.00 · tool-hit=1.00 · efficiency=1.00 · no-error=1.00' });
  } else if (s === 'context_guard') {
    handleEvent({ type: 'context_trim', beforeTokens: 920, afterTokens: 265, droppedCount: 2, summarizedCount: 0 });
    handleEvent({ type: 'final_answer', content: 'ContextGuardPlugin 已在预算内自动裁剪旧历史并截断超长工具输出。' });
  } else {
    handleEvent({ type: 'memory_recall', query: prompt.value, hits: 2, topScore: 0.42, summary: 'mem-mcp(0.42) / mem-trim(0.28)' });
    handleEvent({ type: 'final_answer', content: '混合向量检索召回 2 条长期记忆并完成要点总结。' });
  }
}

async function runLab() {
  if (running.value) return;
  running.value = true;
  items.value = [];
  evalSummary.value = '';
  controller = new AbortController();

  try {
    const resp = await fetch('/api/agent/run', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        paradigm: 'infra',
        prompt: prompt.value,
        mock: !useLive.value,
        infra: {
          scenario: scenario.value,
          maxTokens: maxTokens.value,
          maxToolOutputChars: maxToolOutputChars.value,
        },
      }),
      signal: controller.signal,
    });

    if (!resp.ok || !resp.body) {
      runStaticFallback();
      return;
    }

    const reader = resp.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith('data:')) continue;
        const data = trimmed.slice(5).trim();
        if (!data || data === '[DONE]') continue;
        try {
          handleEvent(JSON.parse(data) as InfraEvent | MetaEvent);
        } catch {
          // 忽略非 JSON 心跳行
        }
      }
    }
  } catch (err: unknown) {
    if ((err as { name?: string })?.name !== 'AbortError') {
      runStaticFallback();
    }
  } finally {
    running.value = false;
    controller = null;
  }
}

function stopLab() {
  controller?.abort();
  running.value = false;
}

onMounted(async () => {
  try {
    const res = await fetch('/api/agent/status');
    if (res.ok) {
      const json = (await res.json()) as { hasApiKey?: boolean; model?: string };
      hasApiKey.value = Boolean(json.hasApiKey);
      if (json.model) modelLabel.value = json.model;
    }
  } catch {
    // 静态构建下无后端接口，静默降级为离线模式
  }
});

onBeforeUnmount(() => controller?.abort());
</script>

<template>
  <div class="il-wrap sh-no-print">
    <div class="il-head">
      <div>
        <div class="il-title">第四章双模基础设施实验台（InfraLab）</div>
        <div class="il-sub">{{ SCENARIOS[scenario].desc }}</div>
      </div>
      <label class="il-live" :title="hasApiKey ? `已检测到 API Key（${modelLabel}）` : '未检测到 API Key，默认离线仿真'">
        <input v-model="useLive" type="checkbox" :disabled="!hasApiKey" />
        <span>真实 API 模式 {{ hasApiKey ? `(${modelLabel})` : '(未配置 Key)' }}</span>
      </label>
    </div>

    <div class="il-tabs">
      <button
        v-for="(s, k) in SCENARIOS"
        :key="k"
        type="button"
        class="il-btn sh-focusable"
        :class="{ active: scenario === k }"
        @click="selectScenario(k as InfraScenario)"
      >
        {{ s.label }}
      </button>
    </div>

    <div class="il-config" v-if="scenario === 'context_guard'">
      <label>
        <span>Token 预算上限：<strong>{{ maxTokens }}</strong></span>
        <input v-model.number="maxTokens" type="range" min="200" max="800" step="20" />
      </label>
      <label>
        <span>工具输出最大字符：<strong>{{ maxToolOutputChars }}</strong></span>
        <input v-model.number="maxToolOutputChars" type="range" min="120" max="600" step="20" />
      </label>
    </div>

    <div class="il-input-row">
      <input v-model="prompt" type="text" class="il-input" placeholder="输入测试指令…" />
      <button v-if="!running" type="button" class="il-run sh-focusable" @click="runLab">运行演练</button>
      <button v-else type="button" class="il-stop sh-focusable" @click="stopLab">中止</button>
    </div>

    <div v-if="metaNotice" class="il-meta">{{ metaNotice }}</div>
    <div v-if="evalSummary" class="il-eval">{{ evalSummary }}</div>

    <div v-if="items.length === 0" class="il-empty">
      点击「运行演练」，实时观测第四章基础设施事件流（记忆召回 / 预算裁剪 / MCP 调用 / A2A 委派 / 轨迹评分）。
    </div>

    <div v-else class="il-feed">
      <div v-for="it in items" :key="it.id" class="il-item" :class="`tone-${it.tone}`">
        <div class="il-item-top">
          <span class="il-badge">{{ it.badge }}</span>
          <span class="il-item-title">{{ it.title }}</span>
        </div>
        <div v-if="it.detail" class="il-item-detail">{{ it.detail }}</div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.il-wrap {
  margin: 20px 0;
  padding: 16px;
  border: 1px solid var(--sh-border);
  border-radius: var(--sh-radius-lg);
  background: var(--sh-surface);
  box-shadow: var(--sh-shadow);
}
.il-head {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: flex-start;
  gap: 10px;
  margin-bottom: 12px;
}
.il-title { font-weight: 700; font-size: 15.5px; }
.il-sub { font-size: 12.5px; color: var(--vp-c-text-2); margin-top: 2px; }
.il-live { display: flex; align-items: center; gap: 6px; font-size: 12px; color: var(--vp-c-text-2); }
.il-tabs { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 10px; }
.il-btn {
  padding: 6px 11px;
  border-radius: var(--sh-radius-sm);
  border: 1px solid var(--sh-border);
  background: var(--sh-surface-2);
  font-size: 12.5px;
  cursor: pointer;
}
.il-btn.active {
  border-color: var(--sh-action);
  background: var(--sh-action-bg);
  color: var(--sh-action);
  font-weight: 600;
}
.il-config {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
  gap: 10px;
  padding: 9px 12px;
  border-radius: var(--sh-radius);
  background: var(--sh-surface-2);
  margin-bottom: 10px;
  font-size: 12px;
}
.il-config label { display: flex; flex-direction: column; gap: 4px; }
.il-input-row { display: flex; gap: 8px; margin-bottom: 10px; }
.il-input {
  flex: 1;
  padding: 8px 11px;
  border-radius: var(--sh-radius-sm);
  border: 1px solid var(--sh-border);
  background: var(--sh-surface-2);
  font-size: 13px;
}
.il-run, .il-stop {
  padding: 8px 15px;
  border-radius: var(--sh-radius-sm);
  border: none;
  font-weight: 600;
  font-size: 13px;
  cursor: pointer;
}
.il-run { background: var(--sh-action); color: #fff; }
.il-stop { background: var(--sh-danger); color: #fff; }
.il-meta {
  font-size: 12px;
  color: var(--vp-c-text-2);
  padding: 6px 10px;
  border-radius: var(--sh-radius-sm);
  background: var(--sh-surface-2);
  margin-bottom: 8px;
}
.il-eval {
  font-size: 12.5px;
  font-weight: 600;
  padding: 7px 11px;
  border-radius: var(--sh-radius-sm);
  background: var(--sh-observe-bg);
  color: var(--sh-observe);
  margin-bottom: 10px;
}
.il-empty {
  padding: 20px;
  text-align: center;
  font-size: 13px;
  color: var(--vp-c-text-2);
  border: 1px dashed var(--sh-border);
  border-radius: var(--sh-radius);
}
.il-feed { display: grid; gap: 8px; max-height: 420px; overflow-y: auto; }
.il-item {
  padding: 9px 12px;
  border-radius: var(--sh-radius-sm);
  border: 1px solid var(--sh-border);
  background: var(--sh-surface-2);
  border-left: 4px solid var(--sh-border-strong);
}
.tone-info { border-left-color: var(--sh-thought); }
.tone-hook { border-left-color: var(--sh-thought); }
.tone-action { border-left-color: var(--sh-action); }
.tone-observe { border-left-color: var(--sh-observe); }
.tone-final { border-left-color: var(--sh-final); background: var(--sh-final-bg); }
.tone-danger { border-left-color: var(--sh-danger); background: var(--sh-danger-bg); }
.il-item-top { display: flex; align-items: center; gap: 8px; font-size: 13px; }
.il-badge {
  font-family: var(--vp-font-family-mono);
  font-size: 11px;
  font-weight: 700;
  padding: 1px 6px;
  border-radius: 4px;
  background: var(--sh-surface);
  border: 1px solid var(--sh-border);
}
.il-item-title { font-weight: 600; }
.il-item-detail {
  margin-top: 4px;
  font-size: 12px;
  color: var(--vp-c-text-2);
  white-space: pre-wrap;
  word-break: break-word;
}
</style>
