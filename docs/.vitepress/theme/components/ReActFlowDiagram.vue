<script setup lang="ts">
import { ref } from 'vue';

const mode = ref<'modern' | 'legacy'>('modern');
</script>

<template>
  <div class="rf-wrap sh-no-print">
    <div class="rf-head">
      <div>
        <div class="rf-title">ReAct 循环架构：想与做交替</div>
        <div class="rf-sub">切换查看「现代原生 tool_calls」与「原版正则文本协议」的本质差异</div>
      </div>
      <div class="rf-tabs" role="tablist" aria-label="ReAct 协议实现对比">
        <button
          type="button"
          role="tab"
          class="rf-tab sh-focusable"
          :class="{ on: mode === 'modern' }"
          :aria-selected="mode === 'modern'"
          @click="mode = 'modern'"
        >
          现代实现（原生 Function Calling）
        </button>
        <button
          type="button"
          role="tab"
          class="rf-tab sh-focusable"
          :class="{ on: mode === 'legacy' }"
          :aria-selected="mode === 'legacy'"
          @click="mode = 'legacy'"
        >
          原书做法（正则 + Finish）
        </button>
      </div>
    </div>

    <div class="rf-stage">
      <svg v-if="mode === 'modern'" class="rf-svg" viewBox="0 0 820 270" role="img" aria-label="现代 ReAct 循环流程图">
        <defs>
          <marker id="rf-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
            <path d="M0,1 L8,5 L0,9 z" fill="var(--vp-c-text-3)" />
          </marker>
          <marker id="rf-arrow-final" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
            <path d="M0,1 L8,5 L0,9 z" fill="var(--sh-final)" />
          </marker>
        </defs>

        <!-- 顶部三道刹车栏 -->
        <rect x="20" y="12" width="780" height="34" rx="8" fill="var(--sh-danger-bg)" stroke="var(--sh-danger)" stroke-dasharray="4 3" />
        <text x="36" y="33" font-size="12" font-weight="700" fill="var(--sh-danger)">三道停止刹车：</text>
        <text x="136" y="33" font-size="12" fill="var(--vp-c-text-1)">① maxRounds 轮数兜底</text>
        <text x="320" y="33" font-size="12" fill="var(--vp-c-text-1)">② 无进展指纹（第 2 轮止损）</text>
        <text x="548" y="33" font-size="12" fill="var(--vp-c-text-1)">③ AbortSignal 断连即停计费</text>

        <!-- Question -->
        <rect x="20" y="96" width="110" height="58" rx="10" fill="var(--sh-surface-2)" stroke="var(--sh-border-strong)" />
        <text x="75" y="121" text-anchor="middle" font-size="13" font-weight="700" fill="var(--vp-c-text-1)">Question</text>
        <text x="75" y="140" text-anchor="middle" font-size="11" fill="var(--vp-c-text-3)">role: user</text>

        <line x1="130" y1="125" x2="168" y2="125" stroke="var(--vp-c-text-3)" stroke-width="1.8" marker-end="url(#rf-arrow)" />

        <!-- Thought / Model -->
        <rect x="172" y="80" width="176" height="90" rx="12" fill="var(--sh-thought-bg)" stroke="var(--sh-thought)" stroke-width="1.5" />
        <text x="260" y="106" text-anchor="middle" font-size="13" font-weight="700" fill="var(--sh-thought)">Thought（LLM 决策）</text>
        <text x="260" y="127" text-anchor="middle" font-size="11.5" fill="var(--vp-c-text-2)">reasoning_content + content</text>
        <text x="260" y="146" text-anchor="middle" font-size="11" fill="var(--vp-c-text-3)">同时产出 usage 真实计量</text>

        <!-- 分支 1：无 tool_calls -> Final Answer -->
        <line x1="348" y1="102" x2="626" y2="102" stroke="var(--sh-final)" stroke-width="1.8" marker-end="url(#rf-arrow-final)" />
        <rect x="424" y="80" width="150" height="22" rx="11" fill="var(--sh-final-bg)" />
        <text x="499" y="95" text-anchor="middle" font-size="11" font-weight="700" fill="var(--sh-final)">无 tool_calls = Finish</text>

        <rect x="632" y="74" width="168" height="58" rx="12" fill="var(--sh-final-bg)" stroke="var(--sh-final)" stroke-width="1.5" />
        <text x="716" y="100" text-anchor="middle" font-size="13" font-weight="700" fill="var(--sh-final)">Final Answer</text>
        <text x="716" y="119" text-anchor="middle" font-size="11" fill="var(--vp-c-text-2)">无需自造文本结束符</text>

        <!-- 分支 2：有 tool_calls -> Action -->
        <line x1="348" y1="146" x2="404" y2="146" stroke="var(--vp-c-text-3)" stroke-width="1.8" marker-end="url(#rf-arrow)" />
        <rect x="408" y="136" width="194" height="72" rx="12" fill="var(--sh-action-bg)" stroke="var(--sh-action)" stroke-width="1.5" />
        <text x="505" y="160" text-anchor="middle" font-size="13" font-weight="700" fill="var(--sh-action)">Action（原生 tool_calls）</text>
        <text x="505" y="180" text-anchor="middle" font-size="11.5" fill="var(--vp-c-text-2)">支持一轮并行多工具 + callId</text>
        <text x="505" y="197" text-anchor="middle" font-size="11" fill="var(--vp-c-text-3)">Zod 校验 + run() 绝不抛出</text>

        <!-- Action -> Observation -->
        <line x1="602" y1="172" x2="628" y2="172" stroke="var(--vp-c-text-3)" stroke-width="1.8" marker-end="url(#rf-arrow)" />
        <rect x="632" y="146" width="168" height="62" rx="12" fill="var(--sh-observe-bg)" stroke="var(--sh-observe)" stroke-width="1.5" />
        <text x="716" y="172" text-anchor="middle" font-size="13" font-weight="700" fill="var(--sh-observe)">Observation</text>
        <text x="716" y="191" text-anchor="middle" font-size="11" fill="var(--vp-c-text-2)">role: tool + callId 配对回灌</text>

        <!-- Observation 回环回 Thought -->
        <path
          d="M 716 208 L 716 244 L 260 244 L 260 174"
          fill="none"
          stroke="var(--vp-c-text-3)"
          stroke-width="1.8"
          stroke-dasharray="5 3"
          marker-end="url(#rf-arrow)"
        />
        <rect x="394" y="232" width="212" height="22" rx="11" fill="var(--sh-surface-2)" stroke="var(--sh-border)" />
        <text x="500" y="247" text-anchor="middle" font-size="11" fill="var(--vp-c-text-2)">成功结果 / 可读报错文本 → 下一轮</text>
      </svg>

      <svg v-else class="rf-svg" viewBox="0 0 820 220" role="img" aria-label="原版正则 ReAct 协议痛点图">
        <rect x="20" y="42" width="180" height="72" rx="10" fill="var(--sh-surface-2)" stroke="var(--sh-border-strong)" />
        <text x="110" y="72" text-anchor="middle" font-size="13" font-weight="700" fill="var(--vp-c-text-1)">纯文本大 Prompt</text>
        <text x="110" y="94" text-anchor="middle" font-size="11" fill="var(--vp-c-text-3)">历史全部拼接成字符串</text>

        <line x1="200" y1="78" x2="244" y2="78" stroke="var(--sh-danger)" stroke-width="1.8" />
        <rect x="248" y="34" width="250" height="88" rx="10" fill="var(--sh-danger-bg)" stroke="var(--sh-danger)" stroke-dasharray="4 3" />
        <text x="373" y="60" text-anchor="middle" font-size="13" font-weight="700" fill="var(--sh-danger)">脆弱点：re.search 正则抠文本</text>
        <text x="373" y="82" text-anchor="middle" font-size="11.5" fill="var(--vp-c-text-2)">Thought: ... / Action: tool[args]</text>
        <text x="373" y="102" text-anchor="middle" font-size="11" fill="var(--sh-danger)">多换一行、少写括号、改个标点即崩溃</text>

        <line x1="498" y1="78" x2="542" y2="78" stroke="var(--sh-danger)" stroke-width="1.8" />
        <rect x="546" y="42" width="254" height="72" rx="10" fill="var(--sh-surface-2)" stroke="var(--sh-border-strong)" />
        <text x="673" y="72" text-anchor="middle" font-size="13" font-weight="700" fill="var(--vp-c-text-1)">自造 Finish[答案] 协议</text>
        <text x="673" y="94" text-anchor="middle" font-size="11" fill="var(--vp-c-text-3)">一次只能调 1 个工具，无法并行</text>

        <rect x="20" y="148" width="780" height="48" rx="8" fill="var(--sh-surface-2)" stroke="var(--sh-border)" />
        <text x="40" y="177" font-size="12.5" fill="var(--vp-c-text-2)">
          结论：现代实现不抛弃 ReAct 思想，而是把脆弱的「文本协议解析」升级为模型原生「tool_calls 结构化协议」。
        </text>
      </svg>
    </div>
  </div>
</template>

<style scoped>
.rf-wrap {
  margin: 20px 0 24px;
  padding: 18px;
  background: var(--sh-surface);
  border: 1px solid var(--sh-border);
  border-radius: var(--sh-radius-lg);
  box-shadow: var(--sh-shadow);
}

.rf-head {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
  margin-bottom: 14px;
}

.rf-title {
  font-size: 14px;
  font-weight: 700;
  color: var(--vp-c-text-1);
}

.rf-sub {
  font-size: 12px;
  color: var(--vp-c-text-3);
  margin-top: 2px;
}

.rf-tabs {
  display: inline-flex;
  padding: 3px;
  background: var(--sh-surface-2);
  border: 1px solid var(--sh-border);
  border-radius: var(--sh-radius);
  gap: 4px;
}

.rf-tab {
  padding: 5px 10px;
  border: 0;
  border-radius: var(--sh-radius-sm);
  background: transparent;
  font-size: 12px;
  font-weight: 600;
  color: var(--vp-c-text-2);
  cursor: pointer;
}

.rf-tab.on {
  background: var(--sh-surface);
  color: var(--vp-c-brand-1);
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.08);
}

.rf-stage {
  overflow-x: auto;
}

.rf-svg {
  width: 100%;
  min-width: 640px;
  height: auto;
  display: block;
}
</style>
