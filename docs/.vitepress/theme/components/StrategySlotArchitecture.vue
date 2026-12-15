<script setup lang="ts">
import { ref, computed } from 'vue';

type StrategyKey = 'simple' | 'react' | 'plan' | 'reflection';

const selected = ref<StrategyKey>('react');

const STRATEGIES: Record<
  StrategyKey,
  {
    name: string;
    role: string;
    loop: string;
    events: string[];
    highlight: string;
  }
> = {
  simple: {
    name: 'simpleStrategy',
    role: 'fast（轻量直答）',
    loop: '单轮问答；若触发 tool_calls 最多执行 1 轮后隐藏 tools 汇总作答',
    events: ['round_start', 'tool_call', 'tool_result', 'final_answer'],
    highlight: '适合低延迟客服/FAQ、单步查库，绝不会陷入多轮空转',
  },
  react: {
    name: 'reactStrategy',
    role: 'fast（高频调用）',
    loop: '边想边做循环 + 三道刹车（无 tool_calls / maxRounds / 连续无进展指纹）',
    events: ['round_start', 'thought', 'tool_call', 'tool_result', 'usage', 'final_answer'],
    highlight: '通用探索型默认策略，原生支持同轮并行多工具调用',
  },
  plan: {
    name: 'planAndSolveStrategy',
    role: 'reasoning 规划 + fast 执行',
    loop: 'Zod 校验结构化计划 → 逐步执行（步骤内可调工具）→ 汇总终答',
    events: ['plan', 'step_start', 'tool_call', 'step_result', 'final_answer'],
    highlight: '适合多步骤复杂分析任务，通过 maxSteps 管住成本上限',
  },
  reflection: {
    name: 'reflectionStrategy',
    role: 'fast 生成 + reasoning 评审',
    loop: '生成初稿 → Zod 跨字段校验 Critique → 携带意见修订直到通过',
    events: ['draft', 'critique', 'draft', 'critique', 'final_answer'],
    highlight: '适合高价值代码/方案输出，passed=true 时强制要求 issues 为空',
  },
};

const cur = computed(() => STRATEGIES[selected.value]);
</script>

<template>
  <div class="ss-wrap sh-no-print">
    <div class="ss-head">
      <div>
        <div class="ss-title">Strategy 插槽架构：一套微内核，四种推理引擎热切换</div>
        <div class="ss-sub">切换不同 Strategy，观察底座（Memory / Plugins / ToolRegistry）如何保持零改动复用</div>
      </div>
      <div class="ss-tabs" role="tablist">
        <button
          v-for="(s, k) in STRATEGIES"
          :key="k"
          type="button"
          class="ss-tab sh-focusable"
          :class="{ on: selected === k }"
          @click="selected = k"
        >
          {{ s.name }}
        </button>
      </div>
    </div>

    <div class="ss-grid">
      <!-- 上层：可插拔 Strategy 卡槽 -->
      <div class="ss-slot">
        <div class="ss-slot-badge">可插拔策略插槽 · agent.run(input, &#123; strategy &#125;)</div>
        <div class="ss-slot-name">{{ cur.name }}</div>
        <div class="ss-slot-loop">{{ cur.loop }}</div>
        <div class="ss-meta-row">
          <span class="ss-pill">模型角色：{{ cur.role }}</span>
          <span class="ss-pill ss-pill--ok">{{ cur.highlight }}</span>
        </div>
        <div class="ss-events">
          <span class="ss-ev-label">典型事件流：</span>
          <span v-for="(ev, idx) in cur.events" :key="`${ev}-${idx}`" class="ss-ev-chip">{{ ev }}</span>
        </div>
      </div>

      <!-- 中间桥接：受控 Runtime -->
      <div class="ss-bridge">
        <span>⬇ 仅通过受控 <code>StrategyRuntime</code> 交互（<code>complete()</code> / <code>executeTools()</code> / <code>drainHookEvents()</code>） ⬇</span>
      </div>

      <!-- 底层不变微内核底座 -->
      <div class="ss-base">
        <div class="ss-base-card">
          <div class="ss-base-title">MemoryStore</div>
          <div class="ss-base-desc">统一多轮历史与滑窗裁剪，策略无须关心持久化细节</div>
        </div>
        <div class="ss-base-card">
          <div class="ss-base-title">AgentPlugin[]</div>
          <div class="ss-base-desc">Logger / BudgetGuard / ApprovalGate 自动环绕所有策略</div>
        </div>
        <div class="ss-base-card">
          <div class="ss-base-title">ToolRegistry</div>
          <div class="ss-base-desc">动态工具表 + 超时竞速 + Worker 并发池，永不抛出异常</div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.ss-wrap {
  margin: 1.5rem 0;
  padding: 1.15rem 1.25rem;
  border: 1px solid var(--sh-border);
  border-radius: var(--sh-r-lg);
  background: var(--sh-surface-1);
}
.ss-head {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: 0.75rem;
  margin-bottom: 1rem;
}
.ss-title {
  font-size: 0.98rem;
  font-weight: 700;
  color: var(--vp-c-text-1);
}
.ss-sub {
  font-size: 0.82rem;
  color: var(--vp-c-text-2);
  margin-top: 2px;
}
.ss-tabs {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.ss-tab {
  padding: 5px 10px;
  font-size: 0.78rem;
  font-weight: 600;
  font-family: var(--vp-font-family-mono);
  border-radius: var(--sh-r-sm);
  border: 1px solid var(--sh-border);
  background: var(--sh-surface-2);
  color: var(--vp-c-text-2);
  cursor: pointer;
}
.ss-tab.on {
  background: var(--sh-final-bg);
  border-color: var(--sh-final);
  color: var(--sh-final);
}
.ss-grid {
  display: flex;
  flex-direction: column;
  gap: 0.65rem;
}
.ss-slot {
  padding: 0.95rem 1.05rem;
  border-radius: var(--sh-r-md);
  border: 1.5px solid var(--sh-final);
  background: var(--sh-final-bg);
}
.ss-slot-badge {
  font-size: 0.72rem;
  font-weight: 700;
  color: var(--sh-final);
  margin-bottom: 4px;
}
.ss-slot-name {
  font-size: 1.05rem;
  font-weight: 700;
  font-family: var(--vp-font-family-mono);
  color: var(--vp-c-text-1);
}
.ss-slot-loop {
  margin-top: 4px;
  font-size: 0.85rem;
  color: var(--vp-c-text-1);
}
.ss-meta-row {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 0.65rem;
}
.ss-pill {
  font-size: 0.76rem;
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--sh-surface-1);
  border: 1px solid var(--sh-border);
  color: var(--vp-c-text-2);
}
.ss-pill--ok {
  color: var(--sh-final);
  border-color: var(--sh-final);
}
.ss-events {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 5px;
  margin-top: 0.65rem;
}
.ss-ev-label {
  font-size: 0.75rem;
  color: var(--vp-c-text-3);
}
.ss-ev-chip {
  font-size: 0.72rem;
  font-family: var(--vp-font-family-mono);
  padding: 2px 7px;
  border-radius: 5px;
  background: var(--sh-surface-1);
  border: 1px solid var(--sh-border);
  color: var(--vp-c-text-1);
}
.ss-bridge {
  text-align: center;
  font-size: 0.78rem;
  font-weight: 600;
  color: var(--sh-thought);
  padding: 0.35rem 0.6rem;
  border-radius: var(--sh-r-sm);
  background: var(--sh-thought-bg);
  border: 1px dashed var(--sh-thought);
}
.ss-base {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(210px, 1fr));
  gap: 0.65rem;
}
.ss-base-card {
  padding: 0.75rem 0.85rem;
  border-radius: var(--sh-r-sm);
  border: 1px solid var(--sh-border);
  background: var(--sh-surface-2);
}
.ss-base-title {
  font-size: 0.86rem;
  font-weight: 700;
  font-family: var(--vp-font-family-mono);
  color: var(--vp-c-text-1);
}
.ss-base-desc {
  font-size: 0.78rem;
  color: var(--vp-c-text-2);
  margin-top: 3px;
  line-height: 1.45;
}
</style>
