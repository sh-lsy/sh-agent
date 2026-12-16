<script setup lang="ts">
import { ref, computed } from 'vue';

type TrajectoryKey = 'ideal' | 'inefficient' | 'tool_error';

interface TrajectorySample {
  title: string;
  summary: string;
  scores: {
    answer: number;
    toolHit: number;
    efficiency: number;
    noError: number;
  };
  notes: {
    answer: string;
    toolHit: string;
    efficiency: string;
    noError: string;
  };
}

const SAMPLES: Record<TrajectoryKey, TrajectorySample> = {
  ideal: {
    title: '轨迹 A：精准命中',
    summary: '调用 search_memory 一次命中，24 tokens、3 步内给出完整答案。',
    scores: { answer: 1.0, toolHit: 1.0, efficiency: 1.0, noError: 1.0 },
    notes: {
      answer: '必含关键词 2/2 全部命中，无禁止词',
      toolHit: '期望工具 search_memory 命中 1/1',
      efficiency: '步数 3/5，Token 24/200',
      noError: '全程零错误步骤',
    },
  },
  inefficient: {
    title: '轨迹 B：答对但绕路',
    summary: '最终答案正确，但反复试错调用 7 步、消耗 380 tokens 超出预算。',
    // 按 rewards.ts 真实公式：(5/7) * (200/380) ≈ 0.376
    scores: { answer: 1.0, toolHit: 1.0, efficiency: (5 / 7) * (200 / 380), noError: 1.0 },
    notes: {
      answer: '最终结论命中 2/2',
      toolHit: '调用了期望工具',
      efficiency: '步数 7/5（5/7）× Token 380/200（200/380）≈ 0.376',
      noError: '未抛出工具错误',
    },
  },
  tool_error: {
    title: '轨迹 C：工具未命中且报错',
    summary: '未调用期望工具且参数校验失败，仅靠猜测回答了一半要点。',
    // 未超过步数/Token 上限时，efficiency 按 rewards.ts 为 1.00
    scores: { answer: 0.5, toolHit: 0.0, efficiency: 1.0, noError: 0.0 },
    notes: {
      answer: '必含关键词仅命中 1/2',
      toolHit: '未调用期望工具 search_memory',
      efficiency: '步数 3/5、Token 90/200 均未超限（得 1.00）',
      noError: '存在 1 次 tool_result ok=false 错误',
    },
  },
};

const selected = ref<TrajectoryKey>('inefficient');
const passThreshold = ref(0.75);
const wAnswer = ref(40);
const wTool = ref(30);
const wEff = ref(20);
const wNoErr = ref(10);

const sample = computed(() => SAMPLES[selected.value]);

const calc = computed(() => {
  const sumW = Math.max(1, wAnswer.value + wTool.value + wEff.value + wNoErr.value);
  const rows = [
    { name: 'answer-match', label: '答案规则匹配', weight: wAnswer.value / sumW, score: sample.value.scores.answer, note: sample.value.notes.answer },
    { name: 'tool-hit', label: '期望工具命中', weight: wTool.value / sumW, score: sample.value.scores.toolHit, note: sample.value.notes.toolHit },
    { name: 'efficiency', label: '步数与 Token 效率', weight: wEff.value / sumW, score: sample.value.scores.efficiency, note: sample.value.notes.efficiency },
    { name: 'no-error', label: '零报错合规', weight: wNoErr.value / sumW, score: sample.value.scores.noError, note: sample.value.notes.noError },
  ];
  const total = rows.reduce((acc, r) => acc + r.weight * r.score, 0);
  return {
    rows,
    total,
    passed: total >= passThreshold.value,
  };
});
</script>

<template>
  <div class="ev-wrap sh-no-print">
    <div class="ev-head">
      <div>
        <div class="ev-title">可验证奖励（Verifiable Rewards）多维打分模拟器</div>
        <div class="ev-sub">{{ sample.summary }}</div>
      </div>
      <div class="ev-tabs">
        <button
          v-for="(s, k) in SAMPLES"
          :key="k"
          type="button"
          class="ev-btn sh-focusable"
          :class="{ active: selected === k }"
          @click="selected = k as TrajectoryKey"
        >
          {{ s.title }}
        </button>
      </div>
    </div>

    <div class="ev-summary-bar" :class="{ pass: calc.passed, fail: !calc.passed }">
      <div>
        <span class="ev-verdict">{{ calc.passed ? '✅ PASS（通过阈值）' : '❌ FAIL（未达阈值）' }}</span>
        <span class="ev-th">当前阈值 {{ passThreshold.toFixed(2) }}</span>
      </div>
      <div class="ev-total">{{ calc.total.toFixed(3) }}</div>
    </div>

    <div class="ev-rows">
      <div v-for="r in calc.rows" :key="r.name" class="ev-row">
        <div class="ev-row-top">
          <span><strong>{{ r.label }}</strong> <code>{{ r.name }}</code> · 归一化权重 {{ (r.weight * 100).toFixed(0) }}%</span>
          <span class="ev-row-score">{{ r.score.toFixed(2) }}</span>
        </div>
        <div class="ev-track"><div class="ev-fill" :style="{ width: `${r.score * 100}%` }" /></div>
        <div class="ev-note">{{ r.note }}</div>
      </div>
    </div>

    <div class="ev-sliders">
      <label><span>答案权重 {{ wAnswer }}</span><input v-model.number="wAnswer" type="range" min="0" max="100" step="5" /></label>
      <label><span>工具权重 {{ wTool }}</span><input v-model.number="wTool" type="range" min="0" max="100" step="5" /></label>
      <label><span>效率权重 {{ wEff }}</span><input v-model.number="wEff" type="range" min="0" max="100" step="5" /></label>
      <label><span>通过阈值 {{ passThreshold.toFixed(2) }}</span><input v-model.number="passThreshold" type="range" min="0.5" max="0.95" step="0.05" /></label>
    </div>
  </div>
</template>

<style scoped>
.ev-wrap {
  margin: 18px 0;
  padding: 16px;
  border: 1px solid var(--sh-border);
  border-radius: var(--sh-radius-lg);
  background: var(--sh-surface);
  box-shadow: var(--sh-shadow);
}
.ev-head {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: 10px;
  margin-bottom: 12px;
}
.ev-title { font-weight: 700; font-size: 15px; }
.ev-sub { font-size: 12.5px; color: var(--vp-c-text-2); margin-top: 2px; }
.ev-tabs { display: flex; flex-wrap: wrap; gap: 6px; }
.ev-btn {
  padding: 5px 10px;
  border-radius: var(--sh-radius-sm);
  border: 1px solid var(--sh-border);
  background: var(--sh-surface-2);
  font-size: 12px;
  cursor: pointer;
}
.ev-btn.active {
  border-color: var(--sh-thought);
  background: var(--sh-thought-bg);
  color: var(--sh-thought);
  font-weight: 600;
}
.ev-summary-bar {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 10px 14px;
  border-radius: var(--sh-radius);
  margin-bottom: 12px;
}
.ev-summary-bar.pass { background: var(--sh-observe-bg); border: 1px solid var(--sh-observe); }
.ev-summary-bar.fail { background: var(--sh-danger-bg); border: 1px solid var(--sh-danger); }
.ev-verdict { font-weight: 700; font-size: 13.5px; margin-right: 10px; }
.ev-th { font-size: 12px; color: var(--vp-c-text-2); }
.ev-total { font-family: var(--vp-font-family-mono); font-size: 20px; font-weight: 800; }
.ev-rows { display: grid; gap: 9px; margin-bottom: 12px; }
.ev-row {
  padding: 9px 11px;
  border-radius: var(--sh-radius-sm);
  background: var(--sh-surface-2);
  border: 1px solid var(--sh-border);
}
.ev-row-top {
  display: flex;
  justify-content: space-between;
  font-size: 12.5px;
  margin-bottom: 5px;
}
.ev-row-score { font-family: var(--vp-font-family-mono); font-weight: 700; }
.ev-track {
  height: 6px;
  border-radius: 99px;
  background: var(--sh-border);
  overflow: hidden;
  margin-bottom: 4px;
}
.ev-fill {
  height: 100%;
  border-radius: 99px;
  background: var(--sh-action);
  transition: width 0.22s var(--sh-ease);
}
.ev-note { font-size: 11.5px; color: var(--vp-c-text-2); }
.ev-sliders {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
  gap: 10px;
  padding: 10px 12px;
  border-radius: var(--sh-radius);
  background: var(--sh-surface-2);
  font-size: 12px;
}
.ev-sliders label { display: flex; flex-direction: column; gap: 4px; }
</style>
