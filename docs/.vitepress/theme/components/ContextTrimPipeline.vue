<script setup lang="ts">
import { ref, computed } from 'vue';

interface MsgBlock {
  id: string;
  label: string;
  role: 'system' | 'user' | 'assistant' | 'tool_group';
  tokens: number;
  preview: string;
  pinned?: boolean;
  protectedTurn?: boolean;
}

const BLOCKS: MsgBlock[] = [
  {
    id: 'sys',
    label: 'System Prompt',
    role: 'system',
    tokens: 120,
    preview: '你是严谨的 TypeScript Agent 架构助手…（铁律 1：永远钉住）',
    pinned: true,
  },
  {
    id: 't1-u',
    label: '第 1 轮 · User',
    role: 'user',
    tokens: 160,
    preview: '帮我调研一下 Qdrant 和 pgvector 的部署差异…',
  },
  {
    id: 't1-a',
    label: '第 1 轮 · Assistant',
    role: 'assistant',
    tokens: 240,
    preview: 'pgvector 适合复用既有 Postgres，Qdrant 适合独立高性能向量检索…',
  },
  {
    id: 't2-group',
    label: '第 2 轮 · Atomic Tool Group',
    role: 'tool_group',
    tokens: 340,
    preview: 'assistant(tool_calls: search_memory) + tool(result) —— 铁律 2：同生共死不可拆散',
  },
  {
    id: 't3-u',
    label: '最新一轮 · User（受保护）',
    role: 'user',
    tokens: 150,
    preview: '结合上面的结果，给出第四章的混合检索代码方案。',
    protectedTurn: true,
  },
];

const budgetTokens = ref(680);
const enableSummary = ref(true);

const simulation = computed(() => {
  const pinned = BLOCKS[0];
  const rest = BLOCKS.slice(1);
  const protectedIdx = rest.length - 1; // 保护最新一轮
  let current = pinned.tokens + rest.reduce((acc, b) => acc + b.tokens, 0);
  let dropCursor = 0;
  const droppedIds = new Set<string>();

  while (current > budgetTokens.value && dropCursor < protectedIdx) {
    const blk = rest[dropCursor];
    droppedIds.add(blk.id);
    current -= blk.tokens;
    dropCursor += 1;
  }

  const summaryTokens = enableSummary.value && droppedIds.size > 0 ? 55 : 0;
  if (summaryTokens > 0 && current + summaryTokens > budgetTokens.value && dropCursor < protectedIdx) {
    const blk = rest[dropCursor];
    droppedIds.add(blk.id);
    current -= blk.tokens;
    dropCursor += 1;
  }

  const afterTokens = current + summaryTokens;
  const preservedToolGroups = !droppedIds.has('t2-group') ? 1 : 0;

  return {
    beforeTokens: BLOCKS.reduce((s, b) => s + b.tokens, 0),
    afterTokens,
    droppedIds,
    summaryTokens,
    preservedToolGroups,
  };
});
</script>

<template>
  <div class="ct-wrap sh-no-print">
    <div class="ct-head">
      <div>
        <div class="ct-title">Token 预算裁剪模拟器：为什么 tool_calls 与 tool 必须原子成对</div>
        <div class="ct-sub">拖动预算滑块，观察系统如何优先淘汰旧消息、保护原子工具组并插入压缩摘要</div>
      </div>
      <label class="ct-check">
        <input v-model="enableSummary" type="checkbox" />
        <span>淘汰后生成压缩摘要 (+55 tokens)</span>
      </label>
    </div>

    <div class="ct-slider-box">
      <div class="ct-slider-top">
        <span>可用上下文预算：<strong>{{ budgetTokens }} tokens</strong></span>
        <span class="ct-stats">
          裁剪前 {{ simulation.beforeTokens }} → 裁剪后 <strong>{{ simulation.afterTokens }}</strong> tokens ·
          保留工具原子组：<strong>{{ simulation.preservedToolGroups }}</strong>
        </span>
      </div>
      <input v-model.number="budgetTokens" type="range" min="320" max="1100" step="20" />
    </div>

    <div class="ct-blocks">
      <div
        v-for="blk in BLOCKS"
        :key="blk.id"
        class="ct-block"
        :class="[
          `role-${blk.role}`,
          { dropped: simulation.droppedIds.has(blk.id), pinned: blk.pinned || blk.protectedTurn },
        ]"
      >
        <div class="ct-blk-top">
          <div class="ct-blk-title">
            <span class="ct-tag">{{ blk.label }}</span>
            <span v-if="blk.role === 'tool_group'" class="ct-atomic">原子不可拆</span>
            <span v-if="simulation.droppedIds.has(blk.id)" class="ct-dropped-badge">已整组淘汰</span>
            <span v-else class="ct-kept-badge">保留</span>
          </div>
          <span class="ct-tok">{{ blk.tokens }} tok</span>
        </div>
        <div class="ct-preview">{{ blk.preview }}</div>
      </div>

      <div v-if="simulation.summaryTokens > 0" class="ct-summary-box">
        <span class="ct-tag">【历史上下文摘要】自动注入在 System 之后</span>
        <span class="ct-tok">+{{ simulation.summaryTokens }} tok</span>
        <div class="ct-preview">
          已压缩 {{ simulation.droppedIds.size }} 组较早历史：用户曾对比 pgvector 与 Qdrant，并完成早期记忆检索。
        </div>
      </div>
    </div>

    <div class="ct-tip">
      <strong>避坑提醒：</strong>如果把 <code>assistant(tool_calls)</code> 裁掉却留下后面的 <code>tool</code> 消息，OpenAI / DeepSeek 网关会直接返回 <code>400 Bad Request</code>。原子分组裁剪从根本上杜绝孤立工具消息。
    </div>
  </div>
</template>

<style scoped>
.ct-wrap {
  margin: 18px 0;
  padding: 16px;
  border: 1px solid var(--sh-border);
  border-radius: var(--sh-radius-lg);
  background: var(--sh-surface);
  box-shadow: var(--sh-shadow);
}
.ct-head {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: flex-start;
  gap: 10px;
  margin-bottom: 12px;
}
.ct-title { font-weight: 700; font-size: 15px; }
.ct-sub { font-size: 12.5px; color: var(--vp-c-text-2); margin-top: 2px; }
.ct-check { display: flex; align-items: center; gap: 6px; font-size: 12.5px; cursor: pointer; }
.ct-slider-box {
  padding: 10px 12px;
  border-radius: var(--sh-radius);
  background: var(--sh-surface-2);
  margin-bottom: 12px;
}
.ct-slider-top {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: 8px;
  font-size: 12.5px;
  margin-bottom: 6px;
}
.ct-slider-box input[type='range'] { width: 100%; }
.ct-stats { font-family: var(--vp-font-family-mono); color: var(--vp-c-text-2); }
.ct-blocks { display: grid; gap: 8px; }
.ct-block {
  padding: 10px 12px;
  border-radius: var(--sh-radius);
  border: 1px solid var(--sh-border);
  background: var(--sh-surface-2);
  transition: opacity 0.2s var(--sh-ease), border-color 0.2s var(--sh-ease);
}
.ct-block.role-system { border-left: 4px solid var(--sh-thought); }
.ct-block.role-tool_group { border-left: 4px solid var(--sh-action); }
.ct-block.role-user { border-left: 4px solid var(--sh-observe); }
.ct-block.role-assistant { border-left: 4px solid var(--sh-final); }
.ct-block.dropped {
  opacity: 0.42;
  border-style: dashed;
  text-decoration: line-through;
}
.ct-blk-top {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
  margin-bottom: 4px;
}
.ct-blk-title { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; }
.ct-tag { font-weight: 600; font-size: 12.5px; }
.ct-atomic {
  font-size: 11px;
  padding: 1px 6px;
  border-radius: 99px;
  background: var(--sh-action-bg);
  color: var(--sh-action);
  font-weight: 600;
}
.ct-kept-badge {
  font-size: 11px;
  padding: 1px 6px;
  border-radius: 99px;
  background: var(--sh-observe-bg);
  color: var(--sh-observe);
}
.ct-dropped-badge {
  font-size: 11px;
  padding: 1px 6px;
  border-radius: 99px;
  background: var(--sh-danger-bg);
  color: var(--sh-danger);
}
.ct-tok {
  font-family: var(--vp-font-family-mono);
  font-size: 12px;
  color: var(--vp-c-text-2);
}
.ct-preview { font-size: 12.5px; color: var(--vp-c-text-2); }
.ct-summary-box {
  padding: 10px 12px;
  border-radius: var(--sh-radius);
  border: 1px dashed var(--sh-final);
  background: var(--sh-final-bg);
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: 6px;
}
.ct-tip {
  margin-top: 12px;
  font-size: 12.5px;
  padding: 9px 12px;
  border-radius: var(--sh-radius-sm);
  background: var(--sh-danger-bg);
  color: var(--vp-c-text-1);
}
</style>
