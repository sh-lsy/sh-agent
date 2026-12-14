<script setup lang="ts">
import { computed, ref } from 'vue';

const isFixed = ref<boolean | null>(null);
const needLiveFeedback = ref<boolean | null>(null);
const hasStrictAcceptance = ref<boolean | null>(null);
const needDeepCustom = ref<boolean | null>(null);

const result = computed(() => {
  if (isFixed.value === null) {
    return {
      paradigm: '先回答第 1 题',
      badge: '待判定',
      color: 'var(--vp-c-text-2)',
      desc: '先判断步骤和失败模式是否能提前写死——能写死的永远优先固定工作流。',
      harness: '无须 Agent 循环，普通函数编排即可',
    };
  }
  if (isFixed.value === true) {
    return {
      paradigm: '固定工作流（Workflow）',
      badge: '非 Agent',
      color: 'var(--vp-c-text-2)',
      desc: '步骤固定、失败模式可枚举时，用代码写死顺序最便宜也最稳。低代码平台（n8n / Dify 工作流）也能分钟级落地。',
      harness: '无需推理循环；只需模型接入 + 重试/日志',
    };
  }
  if (needLiveFeedback.value === null) {
    return {
      paradigm: '继续回答第 2 题',
      badge: '判定中',
      color: 'var(--sh-action)',
      desc: '确定需要 Agent 后，决定控制流是「边想边做」还是「先想后做」。',
      harness: '待定',
    };
  }

  const base = needLiveFeedback.value
    ? {
        name: 'ReAct',
        color: 'var(--sh-action)',
        reason: '每步依赖实时工具反馈或开放探索，适合 Thought → Action → Observation 动态循环。',
        file: 'react-agent.ts',
      }
    : {
        name: 'Plan-and-Solve',
        color: 'var(--sh-observe)',
        reason: '步骤可预先枚举，先由 Planner 生成结构化计划再由 Executor 分步隔离求解，更省 token 且不易迷航。',
        file: 'plan-and-solve.ts',
      };

  const withRef = hasStrictAcceptance.value === true;
  const paradigm = withRef ? `${base.name} + Reflection 质量门` : base.name;
  const deployHint =
    needDeepCustom.value === true
      ? '建议手写 harness：完全掌控三道停止条件、usage 计量与事件契约。'
      : needDeepCustom.value === false
        ? '可先用低代码平台（Coze / Dify / n8n）快速验证，后续遇到定制瓶颈再迁回手写。'
        : '继续勾选第 4 题可判断「手写 harness vs 低代码平台」。';

  return {
    paradigm,
    badge: withRef ? '组合范式' : '单范式',
    color: withRef ? 'var(--sh-thought)' : base.color,
    desc: `${base.reason}${withRef ? ' 输出要求高时，再叠一层 Reflection 结构化评审（注意设置 maxIterations 上限）。' : ''} ${deployHint}`,
    harness: withRef ? `${base.file} + reflection-agent.ts` : base.file,
  };
});

function reset() {
  isFixed.value = null;
  needLiveFeedback.value = null;
  hasStrictAcceptance.value = null;
  needDeepCustom.value = null;
}
</script>

<template>
  <div class="sel-wrap sh-no-print">
    <div class="sel-head">
      <div>
        <div class="sel-title">交互式范式与实现方式决策器</div>
        <div class="sel-sub">拿你手上的真实需求点选 2~4 个问题，立刻得到范式组合与落地建议</div>
      </div>
      <button type="button" class="sel-reset sh-focusable" @click="reset">重置</button>
    </div>

    <div class="sel-questions">
      <div class="sel-row">
        <span class="sel-q">1. 任务步骤固定、失败模式可枚举吗？</span>
        <div class="sel-btns">
          <button type="button" class="sel-btn sh-focusable" :class="{ on: isFixed === true }" @click="isFixed = true">是，步骤固定</button>
          <button type="button" class="sel-btn sh-focusable" :class="{ on: isFixed === false }" @click="isFixed = false">否，需要动态决策</button>
        </div>
      </div>

      <div v-if="isFixed === false" class="sel-row">
        <span class="sel-q">2. 每一步强依赖实时环境反馈或开放探索吗？</span>
        <div class="sel-btns">
          <button type="button" class="sel-btn sh-focusable" :class="{ on: needLiveFeedback === true }" @click="needLiveFeedback = true">是（实时探索）</button>
          <button type="button" class="sel-btn sh-focusable" :class="{ on: needLiveFeedback === false }" @click="needLiveFeedback = false">否（步骤可先拆解）</button>
        </div>
      </div>

      <div v-if="isFixed === false && needLiveFeedback !== null" class="sel-row">
        <span class="sel-q">3. 输出有严格验收标准且出错代价高（代码/对外公文）？</span>
        <div class="sel-btns">
          <button type="button" class="sel-btn sh-focusable" :class="{ on: hasStrictAcceptance === true }" @click="hasStrictAcceptance = true">是，需要质量门</button>
          <button type="button" class="sel-btn sh-focusable" :class="{ on: hasStrictAcceptance === false }" @click="hasStrictAcceptance = false">否，常规输出</button>
        </div>
      </div>

      <div v-if="isFixed === false && needLiveFeedback !== null" class="sel-row">
        <span class="sel-q">4. 需要嵌入自有产品、精细控成本或深度定制循环？</span>
        <div class="sel-btns">
          <button type="button" class="sel-btn sh-focusable" :class="{ on: needDeepCustom === true }" @click="needDeepCustom = true">是（手写 harness）</button>
          <button type="button" class="sel-btn sh-focusable" :class="{ on: needDeepCustom === false }" @click="needDeepCustom = false">否（先快验 Demo）</button>
        </div>
      </div>
    </div>

    <div class="sel-result" :style="{ borderLeftColor: result.color }">
      <div class="sel-result__top">
        <span class="sel-badge" :style="{ color: result.color }">{{ result.badge }}</span>
        <strong class="sel-result__name" :style="{ color: result.color }">{{ result.paradigm }}</strong>
      </div>
      <p class="sel-result__desc">{{ result.desc }}</p>
      <div class="sel-result__code">对应本仓库模块：<code>{{ result.harness }}</code></div>
    </div>
  </div>
</template>

<style scoped>
.sel-wrap {
  margin: 20px 0 24px;
  padding: 18px;
  background: var(--sh-surface);
  border: 1px solid var(--sh-border);
  border-radius: var(--sh-radius-lg);
  box-shadow: var(--sh-shadow);
}

.sel-head {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 12px;
  margin-bottom: 14px;
}

.sel-title {
  font-size: 14px;
  font-weight: 700;
  color: var(--vp-c-text-1);
}

.sel-sub {
  font-size: 12px;
  color: var(--vp-c-text-3);
  margin-top: 2px;
}

.sel-reset {
  padding: 4px 10px;
  font-size: 12px;
  border: 1px solid var(--sh-border);
  border-radius: var(--sh-radius-sm);
  background: var(--sh-surface-2);
  color: var(--vp-c-text-2);
  cursor: pointer;
}

.sel-questions {
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin-bottom: 14px;
}

.sel-row {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: center;
  gap: 10px;
  padding: 10px 12px;
  background: var(--sh-surface-2);
  border: 1px solid var(--sh-border);
  border-radius: var(--sh-radius);
}

.sel-q {
  font-size: 13px;
  font-weight: 600;
  color: var(--vp-c-text-1);
}

.sel-btns {
  display: flex;
  gap: 8px;
}

.sel-btn {
  padding: 5px 11px;
  font-size: 12px;
  font-weight: 600;
  border: 1px solid var(--sh-border-strong);
  border-radius: var(--sh-radius-sm);
  background: var(--sh-surface);
  color: var(--vp-c-text-2);
  cursor: pointer;
}

.sel-btn.on {
  border-color: var(--vp-c-brand-1);
  background: var(--vp-c-brand-soft);
  color: var(--vp-c-brand-1);
}

.sel-result {
  padding: 14px 16px;
  background: var(--sh-surface-2);
  border: 1px solid var(--sh-border);
  border-left: 4px solid var(--sh-action);
  border-radius: var(--sh-radius);
}

.sel-result__top {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 6px;
}

.sel-badge {
  font-size: 11px;
  font-weight: 700;
  padding: 1px 8px;
  border-radius: 999px;
  background: var(--sh-surface);
  border: 1px solid var(--sh-border);
}

.sel-result__name {
  font-size: 15px;
}

.sel-result__desc {
  margin: 0 0 8px;
  font-size: 13px;
  line-height: 1.6;
  color: var(--vp-c-text-2);
}

.sel-result__code {
  font-size: 12px;
  color: var(--vp-c-text-3);
}
</style>
