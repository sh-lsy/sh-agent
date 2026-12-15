<script setup lang="ts">
import { ref } from 'vue';

const mode = ref<'keep-system' | 'naive'>('keep-system');
</script>

<template>
  <div class="mw-wrap sh-no-print">
    <div class="mw-head">
      <div>
        <div class="mw-title">滑窗裁剪图解：为什么优先保留首条 system（maxMessages = 3）</div>
        <div class="mw-sub">对比「按角色保 system 裁剪」与「按时间天真截头」，看懂为什么不能把最旧的 system 一起裁掉</div>
      </div>
      <div class="mw-tabs" role="tablist">
        <button type="button" class="mw-tab sh-focusable" :class="{ on: mode === 'keep-system' }" @click="mode = 'keep-system'">
          本章实现：保留首条 system
        </button>
        <button type="button" class="mw-tab sh-focusable" :class="{ on: mode === 'naive' }" @click="mode = 'naive'">
          反例：按时间天真截头
        </button>
      </div>
    </div>

    <div class="mw-stage">
      <!-- 视图 1：保留首条 system -->
      <svg v-if="mode === 'keep-system'" class="mw-svg" viewBox="0 0 820 228" role="img" aria-label="优先保留首条 system 的滑窗裁剪过程">
        <defs>
          <marker id="mw-arr-ok" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
            <path d="M0,1 L8,5 L0,9 z" fill="var(--sh-final)" />
          </marker>
        </defs>

        <text x="20" y="24" font-size="12" font-weight="700" fill="var(--vp-c-text-2)">
          裁剪前（共 5 条，超过上限 limit = 3）
        </text>

        <!-- 5 条原始消息 -->
        <rect x="20" y="38" width="144" height="46" rx="8" fill="var(--sh-action-bg)" stroke="var(--sh-action)" stroke-width="1.6" />
        <text x="92" y="57" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--sh-action)">0 · system</text>
        <text x="92" y="74" text-anchor="middle" font-size="10.5" fill="var(--vp-c-text-2)">人设与全局约束（锁定）</text>

        <rect x="178" y="38" width="144" height="46" rx="8" fill="var(--sh-danger-bg)" stroke="var(--sh-danger)" stroke-dasharray="4 3" />
        <text x="250" y="57" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--sh-danger)">1 · user (u1)</text>
        <text x="250" y="74" text-anchor="middle" font-size="10.5" fill="var(--sh-danger)">淘汰（splice 裁掉）</text>

        <rect x="336" y="38" width="144" height="46" rx="8" fill="var(--sh-danger-bg)" stroke="var(--sh-danger)" stroke-dasharray="4 3" />
        <text x="408" y="57" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--sh-danger)">2 · assistant (a1)</text>
        <text x="408" y="74" text-anchor="middle" font-size="10.5" fill="var(--sh-danger)">淘汰（splice 裁掉）</text>

        <rect x="494" y="38" width="144" height="46" rx="8" fill="var(--sh-final-bg)" stroke="var(--sh-final)" stroke-width="1.6" />
        <text x="566" y="57" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--sh-final)">3 · user (u2)</text>
        <text x="566" y="74" text-anchor="middle" font-size="10.5" fill="var(--vp-c-text-2)">保留（最新一轮）</text>

        <rect x="652" y="38" width="148" height="46" rx="8" fill="var(--sh-final-bg)" stroke="var(--sh-final)" stroke-width="1.6" />
        <text x="726" y="57" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--sh-final)">4 · assistant (a2)</text>
        <text x="726" y="74" text-anchor="middle" font-size="10.5" fill="var(--vp-c-text-2)">保留（最新一轮）</text>

        <!-- 箭头与操作说明 -->
        <line x1="410" y1="92" x2="410" y2="122" stroke="var(--sh-final)" stroke-width="1.8" marker-end="url(#mw-arr-ok)" />
        <text x="424" y="112" font-size="11" font-weight="600" fill="var(--sh-final)">
          messages.splice(1, 5 - 3) → 跳过下标 0，只裁掉中段最旧对话
        </text>

        <!-- 裁剪后结果 -->
        <text x="20" y="142" font-size="12" font-weight="700" fill="var(--sh-final)">
          裁剪后（保留 1 条 system + 最新 2 条对话，上下文完整）
        </text>
        <rect x="20" y="154" width="246" height="48" rx="8" fill="var(--sh-action-bg)" stroke="var(--sh-action)" stroke-width="1.8" />
        <text x="143" y="174" text-anchor="middle" font-size="12" font-weight="700" fill="var(--sh-action)">0 · system（完整保留）</text>
        <text x="143" y="191" text-anchor="middle" font-size="10.5" fill="var(--vp-c-text-2)">角色设定与安全边界不丢失</text>

        <rect x="284" y="154" width="246" height="48" rx="8" fill="var(--sh-final-bg)" stroke="var(--sh-final)" stroke-width="1.8" />
        <text x="407" y="174" text-anchor="middle" font-size="12" font-weight="700" fill="var(--sh-final)">1 · user (u2)</text>
        <text x="407" y="191" text-anchor="middle" font-size="10.5" fill="var(--vp-c-text-2)">最近提问完整配对</text>

        <rect x="548" y="154" width="252" height="48" rx="8" fill="var(--sh-final-bg)" stroke="var(--sh-final)" stroke-width="1.8" />
        <text x="674" y="174" text-anchor="middle" font-size="12" font-weight="700" fill="var(--sh-final)">2 · assistant (a2)</text>
        <text x="674" y="191" text-anchor="middle" font-size="10.5" fill="var(--vp-c-text-2)">最近回答完整配对</text>
      </svg>

      <!-- 视图 2：天真截头反例 -->
      <svg v-else class="mw-svg" viewBox="0 0 820 228" role="img" aria-label="按时间天真截头的反例过程">
        <defs>
          <marker id="mw-arr-bad" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
            <path d="M0,1 L8,5 L0,9 z" fill="var(--sh-danger)" />
          </marker>
        </defs>

        <text x="20" y="24" font-size="12" font-weight="700" fill="var(--vp-c-text-2)">
          裁剪前（共 5 条，天真地按时间裁掉最旧的 2 条）
        </text>

        <rect x="20" y="38" width="144" height="46" rx="8" fill="var(--sh-danger-bg)" stroke="var(--sh-danger)" stroke-dasharray="4 3" />
        <text x="92" y="57" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--sh-danger)">0 · system</text>
        <text x="92" y="74" text-anchor="middle" font-size="10.5" fill="var(--sh-danger)">被误删！（人设丢失）</text>

        <rect x="178" y="38" width="144" height="46" rx="8" fill="var(--sh-danger-bg)" stroke="var(--sh-danger)" stroke-dasharray="4 3" />
        <text x="250" y="57" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--sh-danger)">1 · user (u1)</text>
        <text x="250" y="74" text-anchor="middle" font-size="10.5" fill="var(--sh-danger)">淘汰</text>

        <rect x="336" y="38" width="144" height="46" rx="8" fill="var(--sh-thought-bg)" stroke="var(--sh-thought)" stroke-width="1.6" />
        <text x="408" y="57" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--sh-thought)">2 · assistant (a1)</text>
        <text x="408" y="74" text-anchor="middle" font-size="10.5" fill="var(--sh-thought)">残留孤立回答</text>

        <rect x="494" y="38" width="144" height="46" rx="8" fill="var(--sh-surface-1)" stroke="var(--sh-border-strong)" />
        <text x="566" y="57" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--vp-c-text-1)">3 · user (u2)</text>
        <text x="566" y="74" text-anchor="middle" font-size="10.5" fill="var(--vp-c-text-2)">保留</text>

        <rect x="652" y="38" width="148" height="46" rx="8" fill="var(--sh-surface-1)" stroke="var(--sh-border-strong)" />
        <text x="726" y="57" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--vp-c-text-1)">4 · assistant (a2)</text>
        <text x="726" y="74" text-anchor="middle" font-size="10.5" fill="var(--vp-c-text-2)">保留</text>

        <line x1="410" y1="92" x2="410" y2="122" stroke="var(--sh-danger)" stroke-width="1.8" marker-end="url(#mw-arr-bad)" />
        <text x="424" y="112" font-size="11" font-weight="600" fill="var(--sh-danger)">
          messages.splice(0, 5 - 3) → 机械从头删，导致「失忆 + 断头对话」
        </text>

        <text x="20" y="142" font-size="12" font-weight="700" fill="var(--sh-danger)">
          裁剪后（两个隐患：没有 system 人设 + 第一条是没有对应提问的 assistant）
        </text>
        <rect x="20" y="154" width="246" height="48" rx="8" fill="var(--sh-danger-bg)" stroke="var(--sh-danger)" stroke-width="1.8" />
        <text x="143" y="174" text-anchor="middle" font-size="12" font-weight="700" fill="var(--sh-danger)">0 · assistant (a1)</text>
        <text x="143" y="191" text-anchor="middle" font-size="10.5" fill="var(--sh-danger)">无头回答，且全局约束已丢</text>

        <rect x="284" y="154" width="246" height="48" rx="8" fill="var(--sh-surface-1)" stroke="var(--sh-border-strong)" />
        <text x="407" y="174" text-anchor="middle" font-size="12" font-weight="700" fill="var(--vp-c-text-1)">1 · user (u2)</text>
        <text x="407" y="191" text-anchor="middle" font-size="10.5" fill="var(--vp-c-text-2)">模型像换了一个人</text>

        <rect x="548" y="154" width="252" height="48" rx="8" fill="var(--sh-surface-1)" stroke="var(--sh-border-strong)" />
        <text x="674" y="174" text-anchor="middle" font-size="12" font-weight="700" fill="var(--vp-c-text-1)">2 · assistant (a2)</text>
        <text x="674" y="191" text-anchor="middle" font-size="10.5" fill="var(--vp-c-text-2)">后续多轮持续跑偏</text>
      </svg>
    </div>
  </div>
</template>

<style scoped>
.mw-wrap {
  margin: 1.5rem 0;
  padding: 1.15rem 1.25rem;
  border: 1px solid var(--sh-border);
  border-radius: var(--sh-r-lg);
  background: var(--sh-surface-1);
}
.mw-head {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: 0.75rem;
  margin-bottom: 0.9rem;
}
.mw-title {
  font-size: 0.98rem;
  font-weight: 700;
  color: var(--vp-c-text-1);
}
.mw-sub {
  font-size: 0.82rem;
  color: var(--vp-c-text-2);
  margin-top: 2px;
}
.mw-tabs {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.mw-tab {
  padding: 5px 10px;
  font-size: 0.78rem;
  font-weight: 600;
  border-radius: var(--sh-r-sm);
  border: 1px solid var(--sh-border);
  background: var(--sh-surface-2);
  color: var(--vp-c-text-2);
  cursor: pointer;
}
.mw-tab.on {
  background: var(--sh-action-bg);
  border-color: var(--sh-action);
  color: var(--sh-action);
}
.mw-stage {
  border: 1px solid var(--sh-border);
  border-radius: var(--sh-r-md);
  background: var(--sh-surface-2);
  padding: 0.65rem;
  overflow-x: auto;
}
.mw-svg {
  width: 100%;
  min-width: 640px;
  height: auto;
  display: block;
}
</style>
