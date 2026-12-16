<script setup lang="ts">
import { ref, computed } from 'vue';

interface SampleMemory {
  id: string;
  kind: 'episodic' | 'semantic' | 'procedural' | 'working';
  kindLabel: string;
  content: string;
  daysAgo: number;
  importance: number;
  vectorScores: Record<QueryKey, number>;
  keywordScores: Record<QueryKey, number>;
}

type QueryKey = 'mcp' | 'trim' | 'pref';

const QUERIES: Record<QueryKey, { label: string; text: string }> = {
  mcp: { label: 'MCP 传输方式', text: 'MCP 协议采用什么传输方式？' },
  trim: { label: '上下文裁剪规则', text: 'tool_calls 裁剪时如何避免报错？' },
  pref: { label: '用户偏好回忆', text: '记住用户的输出语言和代码风格偏好' },
};

const MEMORIES: SampleMemory[] = [
  {
    id: 'mem-mcp',
    kind: 'semantic',
    kindLabel: '语义记忆',
    content: 'MCP 2026-07-28 规范采用 Streamable HTTP 与无状态发现机制，替代旧 HTTP+SSE。',
    daysAgo: 1,
    importance: 0.9,
    vectorScores: { mcp: 0.88, trim: 0.21, pref: 0.14 },
    keywordScores: { mcp: 0.82, trim: 0.05, pref: 0.0 },
  },
  {
    id: 'mem-trim',
    kind: 'procedural',
    kindLabel: '程序记忆',
    content: '裁剪消息时必须把 assistant(tool_calls) 与紧随的 tool 结果打包为原子组，禁止拆散。',
    daysAgo: 3,
    importance: 0.95,
    vectorScores: { mcp: 0.19, trim: 0.91, pref: 0.18 },
    keywordScores: { mcp: 0.0, trim: 0.86, pref: 0.08 },
  },
  {
    id: 'mem-pref',
    kind: 'episodic',
    kindLabel: '情景记忆',
    content: '上周对话中用户提到：默认使用中文回复、偏好 TypeScript 函数式组合风格。',
    daysAgo: 10,
    importance: 0.85,
    vectorScores: { mcp: 0.12, trim: 0.15, pref: 0.87 },
    keywordScores: { mcp: 0.0, trim: 0.0, pref: 0.72 },
  },
  {
    id: 'mem-work',
    kind: 'working',
    kindLabel: '工作记忆',
    content: '当前正在调试第四章离线单测，目标端口 5173，禁止引入重型 Docker 依赖。',
    daysAgo: 0,
    importance: 0.65,
    vectorScores: { mcp: 0.34, trim: 0.38, pref: 0.31 },
    keywordScores: { mcp: 0.12, trim: 0.15, pref: 0.18 },
  },
];

const queryKey = ref<QueryKey>('mcp');
const alpha = ref(0.65); // 向量权重（关键词权重 = 1 - alpha）
const enableRecency = ref(true);

const ranked = computed(() => {
  const q = queryKey.value;
  return MEMORIES.map((m) => {
    const vec = m.vectorScores[q];
    const kw = m.keywordScores[q];
    // 7 天半衰期时间衰减
    const recency = enableRecency.value ? Math.pow(0.5, m.daysAgo / 7) : 1;
    const relevance = vec * alpha.value + kw * (1 - alpha.value);
    // 与 learning/04-infrastructure/src/memory/vector-memory.ts 保持 100% 一致：
    // 重要度与新鲜度只做 0.8 ~ 1.0 倍温和乘法修正，避免「很重要但不相关」的记忆翻盘
    const importanceFactor = 0.8 + 0.2 * m.importance;
    const recencyFactor = 0.8 + 0.2 * recency;
    const total = Math.max(0, Math.min(1, relevance * importanceFactor * recencyFactor));
    return {
      ...m,
      vec,
      kw,
      recency,
      total,
    };
  }).sort((a, b) => b.total - a.total);
});
</script>

<template>
  <div class="hm-wrap sh-no-print">
    <div class="hm-head">
      <div>
        <div class="hm-title">混合检索打分演示：语义向量 × 关键词 × 时间衰减</div>
        <div class="hm-sub">公式对齐源码：score = [α·向量 + (1-α)·关键词] × (0.8 + 0.2·重要度) × (0.8 + 0.2·新鲜度)</div>
      </div>
      <div class="hm-queries">
        <button
          v-for="(q, key) in QUERIES"
          :key="key"
          type="button"
          class="hm-btn sh-focusable"
          :class="{ active: queryKey === key }"
          @click="queryKey = key as QueryKey"
        >
          {{ q.label }}
        </button>
      </div>
    </div>

    <div class="hm-controls">
      <label class="hm-slider-label">
        <span>语义向量权重 α = <strong>{{ alpha.toFixed(2) }}</strong>（关键词权重 {{ (1 - alpha).toFixed(2) }}）</span>
        <input v-model.number="alpha" type="range" min="0" max="1" step="0.05" />
      </label>
      <label class="hm-check">
        <input v-model="enableRecency" type="checkbox" />
        <span>启用 7 天半衰期时间衰减</span>
      </label>
    </div>

    <div class="hm-query-bar">
      <span class="hm-q-badge">Query</span>
      <span>{{ QUERIES[queryKey].text }}</span>
    </div>

    <div class="hm-list">
      <div
        v-for="(item, idx) in ranked"
        :key="item.id"
        class="hm-card"
        :class="{ top1: idx === 0 }"
      >
        <div class="hm-card-top">
          <div class="hm-left">
            <span class="hm-rank">#{{ idx + 1 }}</span>
            <span class="hm-kind" :class="`kind-${item.kind}`">{{ item.kindLabel }}</span>
            <span class="hm-meta">{{ item.daysAgo === 0 ? '刚刚' : `${item.daysAgo} 天前` }} · 重要度 {{ item.importance.toFixed(2) }}</span>
          </div>
          <div class="hm-score">{{ item.total.toFixed(3) }}</div>
        </div>
        <div class="hm-content">{{ item.content }}</div>
        <div class="hm-bars">
          <div class="hm-bar-row">
            <span class="hm-bar-label">向量 {{ item.vec.toFixed(2) }}</span>
            <div class="hm-track"><div class="hm-fill vec" :style="{ width: `${item.vec * 100}%` }" /></div>
          </div>
          <div class="hm-bar-row">
            <span class="hm-bar-label">关键词 {{ item.kw.toFixed(2) }}</span>
            <div class="hm-track"><div class="hm-fill kw" :style="{ width: `${item.kw * 100}%` }" /></div>
          </div>
          <div class="hm-bar-row">
            <span class="hm-bar-label">新鲜度 {{ item.recency.toFixed(2) }}</span>
            <div class="hm-track"><div class="hm-fill rec" :style="{ width: `${item.recency * 100}%` }" /></div>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.hm-wrap {
  margin: 18px 0;
  padding: 16px;
  border: 1px solid var(--sh-border);
  border-radius: var(--sh-radius-lg);
  background: var(--sh-surface);
  box-shadow: var(--sh-shadow);
}
.hm-head {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 12px;
}
.hm-title {
  font-weight: 700;
  font-size: 15px;
}
.hm-sub {
  font-size: 12.5px;
  color: var(--vp-c-text-2);
  margin-top: 2px;
}
.hm-queries {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.hm-btn {
  padding: 5px 11px;
  border-radius: var(--sh-radius-sm);
  border: 1px solid var(--sh-border);
  background: var(--sh-surface-2);
  font-size: 12.5px;
  cursor: pointer;
  transition: all 0.16s var(--sh-ease);
}
.hm-btn.active {
  border-color: var(--sh-action);
  background: var(--sh-action-bg);
  color: var(--sh-action);
  font-weight: 600;
}
.hm-controls {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 12px;
  border-radius: var(--sh-radius);
  background: var(--sh-surface-2);
  margin-bottom: 10px;
  font-size: 12.5px;
}
.hm-slider-label {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 240px;
  flex: 1;
}
.hm-check {
  display: flex;
  align-items: center;
  gap: 6px;
  cursor: pointer;
}
.hm-query-bar {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
  padding: 8px 12px;
  border-radius: var(--sh-radius-sm);
  border: 1px dashed var(--sh-border-strong);
  margin-bottom: 12px;
}
.hm-q-badge {
  font-size: 11px;
  font-weight: 700;
  padding: 2px 7px;
  border-radius: 99px;
  background: var(--sh-thought-bg);
  color: var(--sh-thought);
}
.hm-list {
  display: grid;
  gap: 10px;
}
.hm-card {
  padding: 11px 13px;
  border-radius: var(--sh-radius);
  border: 1px solid var(--sh-border);
  background: var(--sh-surface-2);
  transition: border-color 0.2s var(--sh-ease), transform 0.2s var(--sh-ease);
}
.hm-card.top1 {
  border-color: var(--sh-observe);
  background: var(--sh-observe-bg);
}
.hm-card-top {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
  margin-bottom: 6px;
}
.hm-left {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 7px;
}
.hm-rank {
  font-weight: 700;
  font-size: 12.5px;
  color: var(--vp-c-text-1);
}
.hm-kind {
  font-size: 11px;
  font-weight: 600;
  padding: 1px 7px;
  border-radius: 99px;
}
.kind-semantic { background: var(--sh-action-bg); color: var(--sh-action); }
.kind-procedural { background: var(--sh-thought-bg); color: var(--sh-thought); }
.kind-episodic { background: var(--sh-final-bg); color: var(--sh-final); }
.kind-working { background: var(--sh-observe-bg); color: var(--sh-observe); }
.hm-meta {
  font-size: 11.5px;
  color: var(--vp-c-text-2);
}
.hm-score {
  font-family: var(--vp-font-family-mono);
  font-weight: 700;
  font-size: 14px;
  color: var(--sh-observe);
}
.hm-content {
  font-size: 13px;
  line-height: 1.5;
  margin-bottom: 8px;
}
.hm-bars {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
  gap: 8px;
}
.hm-bar-row {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 11.5px;
  color: var(--vp-c-text-2);
}
.hm-bar-label {
  min-width: 72px;
  font-family: var(--vp-font-family-mono);
}
.hm-track {
  flex: 1;
  height: 6px;
  border-radius: 99px;
  background: var(--sh-border);
  overflow: hidden;
}
.hm-fill {
  height: 100%;
  border-radius: 99px;
  transition: width 0.25s var(--sh-ease);
}
.hm-fill.vec { background: var(--sh-action); }
.hm-fill.kw { background: var(--sh-thought); }
.hm-fill.rec { background: var(--sh-observe); }
</style>
