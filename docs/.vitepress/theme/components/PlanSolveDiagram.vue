<script setup lang="ts">
import { ref } from 'vue';

const view = ref<'arch' | 'cost'>('arch');

// 2.2 与 2.3 文档中的真实实测 prompt token 数据
const reactPrompts = [406, 629, 747];
const psPrompts = [165, 250, 295, 340];
</script>

<template>
  <div class="psd-wrap sh-no-print">
    <div class="psd-head">
      <div>
        <div class="psd-title">Plan-and-Solve：角色路由 + Zod 校验重试 + 上下文隔离</div>
        <div class="psd-sub">对比结构化执行流与每轮 Prompt Token 膨胀曲线</div>
      </div>
      <div class="psd-tabs" role="tablist" aria-label="Plan-and-Solve 视图切换">
        <button
          type="button"
          role="tab"
          class="psd-tab sh-focusable"
          :class="{ on: view === 'arch' }"
          :aria-selected="view === 'arch'"
          @click="view = 'arch'"
        >
          架构与重试闭环
        </button>
        <button
          type="button"
          role="tab"
          class="psd-tab sh-focusable"
          :class="{ on: view === 'cost' }"
          :aria-selected="view === 'cost'"
          @click="view = 'cost'"
        >
          Prompt 膨胀对比（实测）
        </button>
      </div>
    </div>

    <div class="psd-stage">
      <svg v-if="view === 'arch'" class="psd-svg" viewBox="0 0 820 275" role="img" aria-label="Plan-and-Solve 架构与结构化校验重试流程图">
        <defs>
          <marker id="ps-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
            <path d="M0,1 L8,5 L0,9 z" fill="var(--vp-c-text-3)" />
          </marker>
          <marker id="ps-arrow-err" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
            <path d="M0,1 L8,5 L0,9 z" fill="var(--sh-danger)" />
          </marker>
        </defs>

        <!-- 阶段 1 框 -->
        <rect x="16" y="16" width="356" height="242" rx="14" fill="var(--sh-thought-bg)" stroke="var(--sh-thought)" stroke-dasharray="5 3" />
        <text x="34" y="40" font-size="12.5" font-weight="700" fill="var(--sh-thought)">阶段一：Planner 规划（reasoning 慢思考）</text>

        <rect x="34" y="56" width="144" height="58" rx="10" fill="var(--sh-surface)" stroke="var(--sh-thought)" />
        <text x="106" y="81" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--vp-c-text-1)">完整问题输入</text>
        <text x="106" y="100" text-anchor="middle" font-size="11" fill="var(--vp-c-text-3)">生成 JSON 计划</text>

        <line x1="178" y1="85" x2="206" y2="85" stroke="var(--vp-c-text-3)" stroke-width="1.6" marker-end="url(#ps-arrow)" />

        <rect x="210" y="56" width="144" height="58" rx="10" fill="var(--sh-surface)" stroke="var(--sh-action)" />
        <text x="282" y="81" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--sh-action)">structured.ts</text>
        <text x="282" y="100" text-anchor="middle" font-size="11" fill="var(--vp-c-text-3)">剥围栏 → planSchema</text>

        <!-- 校验失败重试环 -->
        <path
          d="M 282 114 L 282 172 L 106 172 L 106 118"
          fill="none"
          stroke="var(--sh-danger)"
          stroke-width="1.6"
          stroke-dasharray="4 3"
          marker-end="url(#ps-arrow-err)"
        />
        <rect x="116" y="158" width="156" height="26" rx="13" fill="var(--sh-surface)" stroke="var(--sh-danger)" />
        <text x="194" y="175" text-anchor="middle" font-size="11" font-weight="600" fill="var(--sh-danger)">失败：回灌可读报错重试</text>

        <rect x="34" y="204" width="320" height="38" rx="8" fill="var(--sh-surface)" stroke="var(--sh-border)" />
        <text x="194" y="227" text-anchor="middle" font-size="11.5" fill="var(--vp-c-text-2)">约束 1~10 步 · 每次重试都计入 usage 事件</text>

        <!-- 跨阶段箭头 -->
        <line x1="372" y1="128" x2="418" y2="128" stroke="var(--sh-observe)" stroke-width="2.2" marker-end="url(#ps-arrow)" />
        <text x="395" y="116" text-anchor="middle" font-size="11" font-weight="700" fill="var(--sh-observe)">Plan</text>

        <!-- 阶段 2 框 -->
        <rect x="424" y="16" width="380" height="242" rx="14" fill="var(--sh-observe-bg)" stroke="var(--sh-observe)" stroke-dasharray="5 3" />
        <text x="442" y="40" font-size="12.5" font-weight="700" fill="var(--sh-observe)">阶段二：Executor 分步求解（fast 快而省）</text>

        <rect x="444" y="56" width="218" height="44" rx="8" fill="var(--sh-surface)" stroke="var(--sh-observe)" />
        <text x="458" y="76" font-size="12" font-weight="700" fill="var(--vp-c-text-1)">步骤 1：计算周二销量</text>
        <text x="458" y="92" font-size="10.5" fill="var(--vp-c-text-3)">上下文 = 问题 + 计划 + 当前步</text>

        <rect x="444" y="114" width="218" height="44" rx="8" fill="var(--sh-surface)" stroke="var(--sh-observe)" />
        <text x="458" y="134" font-size="12" font-weight="700" fill="var(--vp-c-text-1)">步骤 2：计算周三销量</text>
        <text x="458" y="150" font-size="10.5" fill="var(--vp-c-text-3)">仅携带「步骤 1 结果」短历史</text>

        <rect x="444" y="172" width="218" height="44" rx="8" fill="var(--sh-surface)" stroke="var(--sh-observe)" />
        <text x="458" y="192" font-size="12" font-weight="700" fill="var(--vp-c-text-1)">步骤 3：汇总三天总销量</text>
        <text x="458" y="208" font-size="10.5" fill="var(--vp-c-text-3)">携带「步骤 1~2 结果」→ 交付</text>

        <!-- 右侧最终答案 -->
        <line x1="662" y1="194" x2="688" y2="194" stroke="var(--vp-c-text-3)" stroke-width="1.6" marker-end="url(#ps-arrow)" />
        <rect x="692" y="154" width="96" height="80" rx="10" fill="var(--sh-final-bg)" stroke="var(--sh-final)" stroke-width="1.5" />
        <text x="740" y="186" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--sh-final)">Final</text>
        <text x="740" y="204" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--sh-final)">Answer</text>
        <text x="740" y="222" text-anchor="middle" font-size="10.5" fill="var(--vp-c-text-2)">70 个苹果</text>

        <text x="444" y="242" font-size="11.5" fill="var(--vp-c-text-2)">短链隔离：每步只看「当前步骤 + 历史结果」，不易迷航</text>
      </svg>

      <div v-else class="psd-cost">
        <div class="psd-cost__col">
          <div class="psd-cost__title" style="color: var(--sh-action)">ReAct 每轮 Prompt Tokens（2.2 实测）</div>
          <div v-for="(val, idx) in reactPrompts" :key="idx" class="psd-bar-row">
            <span class="psd-bar-label">第 {{ idx + 1 }} 轮</span>
            <div class="psd-bar-track">
              <div class="psd-bar-fill" :style="{ width: `${(val / 800) * 100}%`, background: 'var(--sh-action)' }"></div>
            </div>
            <span class="psd-bar-val">{{ val }}</span>
          </div>
          <p class="psd-cost__note">每轮重发全量对话与工具观察，Prompt 陡峭爬升（406 → 747）。</p>
        </div>

        <div class="psd-cost__col">
          <div class="psd-cost__title" style="color: var(--sh-observe)">Plan-and-Solve 每步 Prompt Tokens（2.3 实测）</div>
          <div v-for="(val, idx) in psPrompts" :key="idx" class="psd-bar-row">
            <span class="psd-bar-label">{{ idx === 0 ? '规划' : `步骤 ${idx}` }}</span>
            <div class="psd-bar-track">
              <div class="psd-bar-fill" :style="{ width: `${(val / 800) * 100}%`, background: 'var(--sh-observe)' }"></div>
            </div>
            <span class="psd-bar-val">{{ val }}</span>
          </div>
          <p class="psd-cost__note">每步独立短上下文，从规划到末步仅平缓增长（165 → 340，含规划共 4 次计费调用），这是省钱的结构性原因。</p>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.psd-wrap {
  margin: 20px 0 24px;
  padding: 18px;
  background: var(--sh-surface);
  border: 1px solid var(--sh-border);
  border-radius: var(--sh-radius-lg);
  box-shadow: var(--sh-shadow);
}

.psd-head {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
  margin-bottom: 14px;
}

.psd-title {
  font-size: 14px;
  font-weight: 700;
  color: var(--vp-c-text-1);
}

.psd-sub {
  font-size: 12px;
  color: var(--vp-c-text-3);
  margin-top: 2px;
}

.psd-tabs {
  display: inline-flex;
  padding: 3px;
  background: var(--sh-surface-2);
  border: 1px solid var(--sh-border);
  border-radius: var(--sh-radius);
  gap: 4px;
}

.psd-tab {
  padding: 5px 10px;
  border: 0;
  border-radius: var(--sh-radius-sm);
  background: transparent;
  font-size: 12px;
  font-weight: 600;
  color: var(--vp-c-text-2);
  cursor: pointer;
}

.psd-tab.on {
  background: var(--sh-surface);
  color: var(--vp-c-brand-1);
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.08);
}

.psd-stage {
  overflow-x: auto;
}

.psd-svg {
  width: 100%;
  min-width: 640px;
  height: auto;
  display: block;
}

.psd-cost {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 16px;
}

.psd-cost__col {
  padding: 14px;
  background: var(--sh-surface-2);
  border: 1px solid var(--sh-border);
  border-radius: var(--sh-radius);
}

.psd-cost__title {
  font-size: 13px;
  font-weight: 700;
  margin-bottom: 12px;
}

.psd-bar-row {
  display: grid;
  grid-template-columns: 52px 1fr 42px;
  align-items: center;
  gap: 8px;
  margin-bottom: 8px;
}

.psd-bar-label {
  font-size: 12px;
  color: var(--vp-c-text-2);
}

.psd-bar-track {
  height: 12px;
  background: var(--sh-surface-3);
  border-radius: 999px;
  overflow: hidden;
}

.psd-bar-fill {
  height: 100%;
  border-radius: 999px;
  transition: width 0.25s var(--sh-ease);
}

.psd-bar-val {
  font-size: 12px;
  font-family: var(--vp-font-family-mono);
  text-align: right;
  color: var(--vp-c-text-1);
}

.psd-cost__note {
  margin: 10px 0 0;
  font-size: 12px;
  color: var(--vp-c-text-2);
}

@media (max-width: 680px) {
  .psd-cost {
    grid-template-columns: 1fr;
  }
}
</style>
