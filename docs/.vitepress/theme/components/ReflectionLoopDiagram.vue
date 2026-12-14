<script setup lang="ts">
import { ref } from 'vue';

const view = ref<'loop' | 'roi'>('loop');
</script>

<template>
  <div class="rfl-wrap sh-no-print">
    <div class="rfl-head">
      <div>
        <div class="rfl-title">Reflection：双角色对抗闭环与成本收益账</div>
        <div class="rfl-sub">结构化 Critique + 跨字段不变量，杜绝「口是心非」的虚假通过</div>
      </div>
      <div class="rfl-tabs" role="tablist" aria-label="Reflection 视图切换">
        <button
          type="button"
          role="tab"
          class="rfl-tab sh-focusable"
          :class="{ on: view === 'loop' }"
          :aria-selected="view === 'loop'"
          @click="view = 'loop'"
        >
          对抗闭环与不变量
        </button>
        <button
          type="button"
          role="tab"
          class="rfl-tab sh-focusable"
          :class="{ on: view === 'roi' }"
          :aria-selected="view === 'roi'"
          @click="view = 'roi'"
        >
          4.3× 实测成本账
        </button>
      </div>
    </div>

    <div class="rfl-stage">
      <svg v-if="view === 'loop'" class="rfl-svg" viewBox="0 0 820 268" role="img" aria-label="Reflection 生成评审修正闭环图">
        <defs>
          <marker id="rfl-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
            <path d="M0,1 L8,5 L0,9 z" fill="var(--vp-c-text-3)" />
          </marker>
          <marker id="rfl-arrow-ok" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
            <path d="M0,1 L8,5 L0,9 z" fill="var(--sh-observe)" />
          </marker>
        </defs>

        <!-- Task -->
        <rect x="16" y="76" width="96" height="58" rx="10" fill="var(--sh-surface-2)" stroke="var(--sh-border-strong)" />
        <text x="64" y="102" text-anchor="middle" font-size="13" font-weight="700" fill="var(--vp-c-text-1)">Task</text>
        <text x="64" y="120" text-anchor="middle" font-size="11" fill="var(--vp-c-text-3)">含验收标准</text>

        <line x1="112" y1="105" x2="146" y2="105" stroke="var(--vp-c-text-3)" stroke-width="1.8" marker-end="url(#rfl-arrow)" />

        <!-- Generator -->
        <rect x="150" y="62" width="166" height="86" rx="12" fill="var(--sh-action-bg)" stroke="var(--sh-action)" stroke-width="1.5" />
        <text x="233" y="88" text-anchor="middle" font-size="13" font-weight="700" fill="var(--sh-action)">Generator（fast）</text>
        <text x="233" y="109" text-anchor="middle" font-size="11.5" fill="var(--vp-c-text-2)">产出草稿 v0 / 按反馈重写 v1</text>
        <text x="233" y="128" text-anchor="middle" font-size="10.5" fill="var(--vp-c-text-3)">写入 TrajectoryRecord[]</text>

        <line x1="316" y1="105" x2="354" y2="105" stroke="var(--vp-c-text-3)" stroke-width="1.8" marker-end="url(#rfl-arrow)" />

        <!-- Critic + Zod Invariant -->
        <rect x="358" y="42" width="234" height="126" rx="12" fill="var(--sh-thought-bg)" stroke="var(--sh-thought)" stroke-width="1.5" />
        <text x="475" y="68" text-anchor="middle" font-size="13" font-weight="700" fill="var(--sh-thought)">Critic（reasoning 慢思考）</text>
        <text x="475" y="88" text-anchor="middle" font-size="11.5" fill="var(--vp-c-text-2)">输出 { passed, issues, suggestions }</text>
        <rect x="374" y="102" width="202" height="50" rx="8" fill="var(--sh-surface)" stroke="var(--sh-danger)" stroke-dasharray="4 2" />
        <text x="475" y="122" text-anchor="middle" font-size="11" font-weight="700" fill="var(--sh-danger)">Zod refine 跨字段不变量</text>
        <text x="475" y="140" text-anchor="middle" font-size="10.5" fill="var(--vp-c-text-2)">passed=true 时 issues 必空，否则作废回灌重试</text>

        <!-- passed = true -> 交付 -->
        <line x1="592" y1="84" x2="656" y2="84" stroke="var(--sh-observe)" stroke-width="1.8" marker-end="url(#rfl-arrow-ok)" />
        <text x="624" y="74" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--sh-observe)">passed</text>
        <rect x="660" y="54" width="144" height="60" rx="12" fill="var(--sh-observe-bg)" stroke="var(--sh-observe)" stroke-width="1.5" />
        <text x="732" y="80" text-anchor="middle" font-size="13" font-weight="700" fill="var(--sh-observe)">达标交付</text>
        <text x="732" y="99" text-anchor="middle" font-size="11" fill="var(--vp-c-text-2)">Final Answer</text>

        <!-- 轮数用尽 -> 诚实收尾 -->
        <line x1="592" y1="138" x2="656" y2="138" stroke="var(--sh-final)" stroke-width="1.6" stroke-dasharray="4 3" marker-end="url(#rfl-arrow)" />
        <rect x="660" y="122" width="144" height="52" rx="10" fill="var(--sh-final-bg)" stroke="var(--sh-final)" />
        <text x="732" y="144" text-anchor="middle" font-size="12" font-weight="700" fill="var(--sh-final)">轮数用尽诚实收尾</text>
        <text x="732" y="162" text-anchor="middle" font-size="10.5" fill="var(--vp-c-text-2)">明示未通过 + 遗留问题</text>

        <!-- passed = false -> 回环 -->
        <path
          d="M 475 168 L 475 232 L 233 232 L 233 152"
          fill="none"
          stroke="var(--vp-c-text-3)"
          stroke-width="1.8"
          stroke-dasharray="5 3"
          marker-end="url(#rfl-arrow)"
        />
        <rect x="262" y="218" width="184" height="26" rx="13" fill="var(--sh-surface-2)" stroke="var(--sh-border)" />
        <text x="354" y="235" text-anchor="middle" font-size="11" font-weight="600" fill="var(--vp-c-text-2)">passed=false：带 issues 重写</text>
      </svg>

      <div v-else class="rfl-roi">
        <div class="rfl-roi__row">
          <div class="rfl-roi__label">
            <strong>单次生成（v0 已是最优筛法）</strong>
            <span class="rfl-roi__num">1,323 tokens（1.0×）</span>
          </div>
          <div class="rfl-roi__track">
            <div class="rfl-roi__bar" style="width: 23.4%; background: var(--sh-action)"></div>
          </div>
        </div>
        <div class="rfl-roi__row">
          <div class="rfl-roi__label">
            <strong>Reflection 全程（含 Critic 思维链 3,666 completion）</strong>
            <span class="rfl-roi__num" style="color: var(--sh-danger)">5,643 tokens（4.3×）</span>
          </div>
          <div class="rfl-roi__track">
            <div class="rfl-roi__bar" style="width: 100%; background: linear-gradient(90deg, var(--sh-action) 0%, var(--sh-action) 23.4%, var(--sh-thought) 23.4%, var(--sh-thought) 100%)"></div>
          </div>
        </div>
        <p class="rfl-roi__note">
          2.4 实测启示：当强模型第一稿已达最优时，Reflection 花了 <strong>4.3 倍成本换来零改进</strong>。它只适合「生成者与任务存在能力差」且「错误代价高」的场景，且必须设置 <code>maxIterations</code> 上限。
        </p>
      </div>
    </div>
  </div>
</template>

<style scoped>
.rfl-wrap {
  margin: 20px 0 24px;
  padding: 18px;
  background: var(--sh-surface);
  border: 1px solid var(--sh-border);
  border-radius: var(--sh-radius-lg);
  box-shadow: var(--sh-shadow);
}

.rfl-head {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
  margin-bottom: 14px;
}

.rfl-title {
  font-size: 14px;
  font-weight: 700;
  color: var(--vp-c-text-1);
}

.rfl-sub {
  font-size: 12px;
  color: var(--vp-c-text-3);
  margin-top: 2px;
}

.rfl-tabs {
  display: inline-flex;
  padding: 3px;
  background: var(--sh-surface-2);
  border: 1px solid var(--sh-border);
  border-radius: var(--sh-radius);
  gap: 4px;
}

.rfl-tab {
  padding: 5px 10px;
  border: 0;
  border-radius: var(--sh-radius-sm);
  background: transparent;
  font-size: 12px;
  font-weight: 600;
  color: var(--vp-c-text-2);
  cursor: pointer;
}

.rfl-tab.on {
  background: var(--sh-surface);
  color: var(--vp-c-brand-1);
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.08);
}

.rfl-stage {
  overflow-x: auto;
}

.rfl-svg {
  width: 100%;
  min-width: 640px;
  height: auto;
  display: block;
}

.rfl-roi {
  padding: 14px 16px;
  background: var(--sh-surface-2);
  border: 1px solid var(--sh-border);
  border-radius: var(--sh-radius);
}

.rfl-roi__row {
  margin-bottom: 14px;
}

.rfl-roi__label {
  display: flex;
  justify-content: space-between;
  gap: 8px;
  font-size: 12.5px;
  margin-bottom: 6px;
  color: var(--vp-c-text-1);
}

.rfl-roi__num {
  font-family: var(--vp-font-family-mono);
  font-weight: 700;
}

.rfl-roi__track {
  height: 14px;
  background: var(--sh-surface-3);
  border-radius: 999px;
  overflow: hidden;
}

.rfl-roi__bar {
  height: 100%;
  border-radius: 999px;
}

.rfl-roi__note {
  margin: 0;
  font-size: 12.5px;
  line-height: 1.6;
  color: var(--vp-c-text-2);
}
</style>
