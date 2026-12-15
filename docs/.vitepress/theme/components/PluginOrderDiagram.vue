<script setup lang="ts">
import { ref } from 'vue';

const order = ref<'recommended' | 'swapped'>('recommended');
</script>

<template>
  <div class="po-wrap sh-no-print">
    <div class="po-head">
      <div>
        <div class="po-title">插件注册顺序对比：当「已超预算」遇上「500 元高危转账」</div>
        <div class="po-sub">数组顺序 = 真实执行顺序。切换下方两种排列，观察谁先拦下以及审批人是否会白跑一趟</div>
      </div>
      <div class="po-tabs" role="tablist">
        <button type="button" class="po-tab sh-focusable" :class="{ on: order === 'recommended' }" @click="order = 'recommended'">
          推荐：[logger, budgetGuard, approvalGate]
        </button>
        <button type="button" class="po-tab sh-focusable" :class="{ on: order === 'swapped' }" @click="order = 'swapped'">
          互换：[logger, approvalGate, budgetGuard]
        </button>
      </div>
    </div>

    <div class="po-stage">
      <!-- 视图 1：推荐顺序 -->
      <svg v-if="order === 'recommended'" class="po-svg" viewBox="0 0 820 218" role="img" aria-label="推荐插件顺序的拦截流">
        <defs>
          <marker id="po-arr-1" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
            <path d="M0,1 L8,5 L0,9 z" fill="var(--vp-c-text-3)" />
          </marker>
          <marker id="po-arr-blk" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
            <path d="M0,1 L8,5 L0,9 z" fill="var(--sh-danger)" />
          </marker>
        </defs>

        <text x="20" y="24" font-size="12" font-weight="700" fill="var(--sh-final)">
          先省钱，再问人：预算不足时在 beforeTool 直接拦截，不打扰人工审批
        </text>

        <!-- 节点 1：logger -->
        <rect x="20" y="42" width="150" height="72" rx="10" fill="var(--sh-surface-1)" stroke="var(--sh-action)" stroke-width="1.6" />
        <text x="95" y="66" text-anchor="middle" font-size="12" font-weight="700" fill="var(--sh-action)">1 · logger</text>
        <text x="95" y="85" text-anchor="middle" font-size="10.5" fill="var(--vp-c-text-2)">beforeTool 记起点</text>
        <text x="95" y="102" text-anchor="middle" font-size="10" fill="var(--vp-c-text-3)">放行 →</text>

        <line x1="170" y1="78" x2="196" y2="78" stroke="var(--vp-c-text-3)" stroke-width="1.8" marker-end="url(#po-arr-1)" />

        <!-- 节点 2：budgetGuard (拦截点) -->
        <rect x="200" y="42" width="186" height="72" rx="10" fill="var(--sh-danger-bg)" stroke="var(--sh-danger)" stroke-width="2" />
        <text x="293" y="66" text-anchor="middle" font-size="12" font-weight="700" fill="var(--sh-danger)">2 · budgetGuard</text>
        <text x="293" y="85" text-anchor="middle" font-size="10.5" font-weight="600" fill="var(--sh-danger)">命中超预算 → block!</text>
        <text x="293" y="102" text-anchor="middle" font-size="10" fill="var(--vp-c-text-2)">构造 ok: false, 0ms</text>

        <!-- 被跳过的审批与工具 -->
        <rect x="424" y="42" width="174" height="72" rx="10" fill="none" stroke="var(--sh-border-strong)" stroke-dasharray="5 4" />
        <text x="511" y="66" text-anchor="middle" font-size="12" font-weight="600" fill="var(--vp-c-text-3)">3 · approvalGate</text>
        <text x="511" y="86" text-anchor="middle" font-size="10.5" fill="var(--vp-c-text-3)">已跳过（未触发审批）</text>
        <text x="511" y="103" text-anchor="middle" font-size="10" fill="var(--vp-c-text-3)">不打扰审批人</text>

        <rect x="626" y="42" width="174" height="72" rx="10" fill="none" stroke="var(--sh-border-strong)" stroke-dasharray="5 4" />
        <text x="713" y="66" text-anchor="middle" font-size="12" font-weight="600" fill="var(--vp-c-text-3)">transfer_money()</text>
        <text x="713" y="86" text-anchor="middle" font-size="10.5" fill="var(--vp-c-text-3)">未执行（零副作用）</text>

        <!-- 下行转入 afterTool -->
        <path d="M293,114 L293,152 L396,152" fill="none" stroke="var(--sh-danger)" stroke-width="1.8" marker-end="url(#po-arr-blk)" />
        <text x="20" y="156" font-size="11" font-weight="600" fill="var(--sh-danger)">立即中断 beforeTool 链，直接进入审计</text>

        <rect x="402" y="132" width="398" height="62" rx="10" fill="var(--sh-final-bg)" stroke="var(--sh-final)" stroke-width="1.6" />
        <text x="601" y="156" text-anchor="middle" font-size="12" font-weight="700" fill="var(--sh-final)">
          afterTool 链（logger 记 warn 审计）→ 回灌「预算不足」给模型
        </text>
        <text x="601" y="177" text-anchor="middle" font-size="10.5" fill="var(--vp-c-text-2)">
          结果：0 次无效审批 · 0 元副作用 · 审计日志完整留痕
        </text>
      </svg>

      <!-- 视图 2：顺序互换 -->
      <svg v-else class="po-svg" viewBox="0 0 820 218" role="img" aria-label="互换插件顺序的拦截流">
        <defs>
          <marker id="po-arr-2" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
            <path d="M0,1 L8,5 L0,9 z" fill="var(--vp-c-text-3)" />
          </marker>
          <marker id="po-arr-warn" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
            <path d="M0,1 L8,5 L0,9 z" fill="var(--sh-thought)" />
          </marker>
        </defs>

        <text x="20" y="24" font-size="12" font-weight="700" fill="var(--sh-thought)">
          先问人，再查预算：审批人可能刚点了「同意」，下一步却被预算拦下
        </text>

        <!-- 节点 1：logger -->
        <rect x="20" y="42" width="150" height="72" rx="10" fill="var(--sh-surface-1)" stroke="var(--sh-action)" stroke-width="1.6" />
        <text x="95" y="66" text-anchor="middle" font-size="12" font-weight="700" fill="var(--sh-action)">1 · logger</text>
        <text x="95" y="85" text-anchor="middle" font-size="10.5" fill="var(--vp-c-text-2)">beforeTool 记起点</text>
        <text x="95" y="102" text-anchor="middle" font-size="10" fill="var(--vp-c-text-3)">放行 →</text>

        <line x1="170" y1="78" x2="196" y2="78" stroke="var(--vp-c-text-3)" stroke-width="1.8" marker-end="url(#po-arr-2)" />

        <!-- 节点 2：approvalGate -->
        <rect x="200" y="42" width="186" height="72" rx="10" fill="var(--sh-thought-bg)" stroke="var(--sh-thought)" stroke-width="1.8" />
        <text x="293" y="66" text-anchor="middle" font-size="12" font-weight="700" fill="var(--sh-thought)">2 · approvalGate</text>
        <text x="293" y="85" text-anchor="middle" font-size="10.5" font-weight="600" fill="var(--sh-thought)">弹窗问人 → 批准 (true)</text>
        <text x="293" y="102" text-anchor="middle" font-size="10" fill="var(--vp-c-text-2)">发出 approval_required</text>

        <line x1="386" y1="78" x2="412" y2="78" stroke="var(--vp-c-text-3)" stroke-width="1.8" marker-end="url(#po-arr-2)" />

        <!-- 节点 3：budgetGuard -->
        <rect x="416" y="42" width="186" height="72" rx="10" fill="var(--sh-danger-bg)" stroke="var(--sh-danger)" stroke-width="2" />
        <text x="509" y="66" text-anchor="middle" font-size="12" font-weight="700" fill="var(--sh-danger)">3 · budgetGuard</text>
        <text x="509" y="85" text-anchor="middle" font-size="10.5" font-weight="600" fill="var(--sh-danger)">命中超预算 → block!</text>
        <text x="509" y="102" text-anchor="middle" font-size="10" fill="var(--vp-c-text-2)">转账依然被拦下</text>

        <!-- 未执行 -->
        <rect x="626" y="42" width="174" height="72" rx="10" fill="none" stroke="var(--sh-border-strong)" stroke-dasharray="5 4" />
        <text x="713" y="66" text-anchor="middle" font-size="12" font-weight="600" fill="var(--vp-c-text-3)">transfer_money()</text>
        <text x="713" y="86" text-anchor="middle" font-size="10.5" fill="var(--vp-c-text-3)">未执行（零副作用）</text>

        <!-- 下行转入 afterTool -->
        <path d="M509,114 L509,152 L428,152" fill="none" stroke="var(--sh-thought)" stroke-width="1.8" marker-end="url(#po-arr-warn)" />

        <rect x="20" y="132" width="400" height="62" rx="10" fill="var(--sh-thought-bg)" stroke="var(--sh-thought)" stroke-width="1.6" />
        <text x="220" y="156" text-anchor="middle" font-size="12" font-weight="700" fill="var(--sh-thought)">
          结果：留下一笔「已批准但未执行」的审批记录
        </text>
        <text x="220" y="177" text-anchor="middle" font-size="10.5" fill="var(--vp-c-text-2)">
          仅适合「先拿业务授权、再决定是否追加预算」的特殊场景
        </text>
      </svg>
    </div>
  </div>
</template>

<style scoped>
.po-wrap {
  margin: 1.5rem 0;
  padding: 1.15rem 1.25rem;
  border: 1px solid var(--sh-border);
  border-radius: var(--sh-r-lg);
  background: var(--sh-surface-1);
}
.po-head {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: 0.75rem;
  margin-bottom: 0.9rem;
}
.po-title {
  font-size: 0.98rem;
  font-weight: 700;
  color: var(--vp-c-text-1);
}
.po-sub {
  font-size: 0.82rem;
  color: var(--vp-c-text-2);
  margin-top: 2px;
}
.po-tabs {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.po-tab {
  padding: 5px 10px;
  font-size: 0.78rem;
  font-weight: 600;
  border-radius: var(--sh-r-sm);
  border: 1px solid var(--sh-border);
  background: var(--sh-surface-2);
  color: var(--vp-c-text-2);
  cursor: pointer;
}
.po-tab.on {
  background: var(--sh-action-bg);
  border-color: var(--sh-action);
  color: var(--sh-action);
}
.po-stage {
  border: 1px solid var(--sh-border);
  border-radius: var(--sh-r-md);
  background: var(--sh-surface-2);
  padding: 0.65rem;
  overflow-x: auto;
}
.po-svg {
  width: 100%;
  min-width: 640px;
  height: auto;
  display: block;
}
</style>
