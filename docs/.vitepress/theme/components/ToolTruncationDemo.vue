<script setup lang="ts">
import { ref, computed } from 'vue';

const RAW_LOG = [
  '[INFO] 启动 pnpm run test (vitest v3.2.7)',
  '[INFO] 正在加载 19 个测试文件...',
  '[PASS] learning/01-fundamentals/src/events.test.ts (12ms)',
  '[PASS] learning/02-paradigms/src/react-agent.test.ts (34ms)',
  '[PASS] learning/03-framework/src/core/create-agent.test.ts (81ms)',
  '... (此处还有 180 行冗长正常日志输出) ...',
  '[DEBUG] chunk#012 indexed, score=0.412, tokens=84',
  '[DEBUG] chunk#013 indexed, score=0.391, tokens=79',
  '[DEBUG] chunk#014 indexed, score=0.355, tokens=92',
  '[DEBUG] chunk#015 indexed, score=0.310, tokens=88',
  '[ERROR] FAIL learning/04-infrastructure/__tests__/context.test.ts',
  'AssertionError: expected 159 to be less than or equal to 120',
  '  at budget-trimmer.ts:188:12',
].join('\n');

const maxChars = ref(260);
// 与 learning/04-infrastructure/src/context/truncator.ts 默认值 0.65 保持一致
const headRatio = ref(0.65);

const result = computed(() => {
  const originalChars = RAW_LOG.length;
  if (originalChars <= maxChars.value) {
    return { text: RAW_LOG, truncated: false, omitted: 0, keptChars: originalChars };
  }
  const buildMarker = (omitted: number) =>
    `\n…【输出过长，已省略中间 ${omitted} 个字符（原长 ${originalChars}）】…\n`;
  const estimatedMarkerLen = buildMarker(originalChars).length;
  const contentBudget = maxChars.value - estimatedMarkerLen;
  if (contentBudget < 2) {
    const hard = maxChars.value <= 1 ? RAW_LOG.slice(0, maxChars.value) : `${RAW_LOG.slice(0, maxChars.value - 1)}…`;
    return { text: hard, truncated: true, omitted: originalChars - hard.length, keptChars: hard.length };
  }
  const headLen = Math.max(1, Math.floor(contentBudget * headRatio.value));
  const tailLen = Math.max(1, contentBudget - headLen);
  const omitted = originalChars - headLen - tailLen;
  const text = `${RAW_LOG.slice(0, headLen)}${buildMarker(omitted)}${RAW_LOG.slice(originalChars - tailLen)}`;
  return {
    text,
    truncated: true,
    omitted,
    keptChars: text.length,
  };
});
</script>

<template>
  <div class="tt-wrap sh-no-print">
    <div class="tt-head">
      <div class="tt-title">工具输出头尾截断器：保住开头上下文与末尾报错堆栈</div>
      <div class="tt-sub">原始长度 {{ RAW_LOG.length }} 字符 · 调整上限与头部比例，对比直接尾部硬切的差异</div>
    </div>

    <div class="tt-controls">
      <label class="tt-slider">
        <span>最大保留字符数：<strong>{{ maxChars }}</strong></span>
        <input v-model.number="maxChars" type="range" min="160" max="620" step="20" />
      </label>
      <label class="tt-slider">
        <span>头部占比：<strong>{{ Math.round(headRatio * 100) }}%</strong>（尾部 {{ Math.round((1 - headRatio) * 100) }}%）</span>
        <input v-model.number="headRatio" type="range" min="0.2" max="0.85" step="0.05" />
      </label>
    </div>

    <pre class="tt-pre">{{ result.text }}</pre>

    <div class="tt-foot">
      <span v-if="result.truncated">✅ 已安全折叠中间 <strong>{{ result.omitted }}</strong> 字符，同时保留了开头任务状态与末尾 <code>AssertionError</code> 定位堆栈。</span>
      <span v-else>当前上限大于原始长度，完整保留输出。</span>
    </div>
  </div>
</template>

<style scoped>
.tt-wrap {
  margin: 18px 0;
  padding: 16px;
  border: 1px solid var(--sh-border);
  border-radius: var(--sh-radius-lg);
  background: var(--sh-surface);
  box-shadow: var(--sh-shadow);
}
.tt-head { margin-bottom: 10px; }
.tt-title { font-weight: 700; font-size: 15px; }
.tt-sub { font-size: 12.5px; color: var(--vp-c-text-2); margin-top: 2px; }
.tt-controls {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
  gap: 12px;
  padding: 10px 12px;
  border-radius: var(--sh-radius);
  background: var(--sh-surface-2);
  margin-bottom: 10px;
  font-size: 12.5px;
}
.tt-slider { display: flex; flex-direction: column; gap: 4px; }
.tt-pre {
  margin: 0;
  padding: 12px;
  border-radius: var(--sh-radius);
  background: var(--sh-surface-2);
  border: 1px solid var(--sh-border);
  font-family: var(--vp-font-family-mono);
  font-size: 12px;
  line-height: 1.55;
  white-space: pre-wrap;
  word-break: break-word;
  max-height: 280px;
  overflow: auto;
}
.tt-foot {
  margin-top: 10px;
  font-size: 12.5px;
  color: var(--sh-observe);
}
</style>
