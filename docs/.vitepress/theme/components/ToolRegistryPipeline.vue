<script setup lang="ts">
import { ref } from 'vue';

const view = ref<'pool' | 'guards'>('pool');
</script>

<template>
  <div class="tr-wrap sh-no-print">
    <div class="tr-head">
      <div>
        <div class="tr-title">ToolRegistry 执行管线：Worker 并发池与四层防线</div>
        <div class="tr-sub">对比「Worker 抢任务池 vs 固定 Chunk 分批」的耗时差异，并查看单次调用的四层兜底</div>
      </div>
      <div class="tr-tabs" role="tablist">
        <button type="button" class="tr-tab sh-focusable" :class="{ on: view === 'pool' }" @click="view = 'pool'">
          并发池对比（maxConcurrency = 2）
        </button>
        <button type="button" class="tr-tab sh-focusable" :class="{ on: view === 'guards' }" @click="view = 'guards'">
          executeOne 四层防御管线
        </button>
      </div>
    </div>

    <div class="tr-stage">
      <!-- 视图 1：并发池对比 -->
      <svg v-if="view === 'pool'" class="tr-svg" viewBox="0 0 820 245" role="img" aria-label="Worker 抢任务池与固定 Chunk 耗时对比">
        <text x="20" y="24" font-size="12.5" font-weight="700" fill="var(--sh-final)">
          本章实现：Worker 抢任务池（总耗时 600ms —— 慢任务 T1 不拖住快任务 T3 / T4）
        </text>
        <!-- Worker 1 -->
        <text x="20" y="54" font-size="11" fill="var(--vp-c-text-3)">Worker 1</text>
        <rect x="84" y="38" width="540" height="24" rx="6" fill="var(--sh-action-bg)" stroke="var(--sh-action)" />
        <text x="354" y="54" text-anchor="middle" font-size="11" font-weight="600" fill="var(--sh-action)">T1（慢接口 600ms）</text>

        <!-- Worker 2 -->
        <text x="20" y="88" font-size="11" fill="var(--vp-c-text-3)">Worker 2</text>
        <rect x="84" y="72" width="135" height="24" rx="6" fill="var(--sh-final-bg)" stroke="var(--sh-final)" />
        <text x="151" y="88" text-anchor="middle" font-size="11" font-weight="600" fill="var(--sh-final)">T2 (150ms)</text>
        <rect x="223" y="72" width="135" height="24" rx="6" fill="var(--sh-final-bg)" stroke="var(--sh-final)" />
        <text x="290" y="88" text-anchor="middle" font-size="11" font-weight="600" fill="var(--sh-final)">T3 (150ms)</text>
        <rect x="362" y="72" width="135" height="24" rx="6" fill="var(--sh-final-bg)" stroke="var(--sh-final)" />
        <text x="429" y="88" text-anchor="middle" font-size="11" font-weight="600" fill="var(--sh-final)">T4 (150ms)</text>

        <line x1="624" y1="32" x2="624" y2="104" stroke="var(--sh-final)" stroke-width="1.6" stroke-dasharray="4 3" />
        <text x="634" y="72" font-size="11.5" font-weight="700" fill="var(--sh-final)">600ms 全部收齐</text>

        <!-- 分隔线 -->
        <line x1="20" y1="122" x2="800" y2="122" stroke="var(--sh-border)" />

        <text x="20" y="146" font-size="12.5" font-weight="700" fill="var(--sh-danger)">
          反例：按固定 Chunk 切分（总耗时 750ms —— 第二批干等 T1 完成）
        </text>
        <text x="20" y="176" font-size="11" fill="var(--vp-c-text-3)">Slot 1</text>
        <rect x="84" y="160" width="540" height="24" rx="6" fill="var(--sh-surface-1)" stroke="var(--sh-border-strong)" />
        <text x="354" y="176" text-anchor="middle" font-size="11" fill="var(--vp-c-text-2)">Batch 1: T1 (600ms)</text>
        <rect x="628" y="160" width="135" height="24" rx="6" fill="var(--sh-danger-bg)" stroke="var(--sh-danger)" />
        <text x="695" y="176" text-anchor="middle" font-size="11" fill="var(--sh-danger)">Batch 2: T3</text>

        <text x="20" y="210" font-size="11" fill="var(--vp-c-text-3)">Slot 2</text>
        <rect x="84" y="194" width="135" height="24" rx="6" fill="var(--sh-surface-1)" stroke="var(--sh-border-strong)" />
        <text x="151" y="210" text-anchor="middle" font-size="11" fill="var(--vp-c-text-2)">Batch 1: T2</text>
        <rect x="223" y="194" width="401" height="24" rx="6" fill="none" stroke="var(--sh-danger)" stroke-dasharray="4 3" />
        <text x="423" y="210" text-anchor="middle" font-size="10.5" fill="var(--sh-danger)">空闲等待 450ms（浪费并发槽位）</text>
        <rect x="628" y="194" width="135" height="24" rx="6" fill="var(--sh-danger-bg)" stroke="var(--sh-danger)" />
        <text x="695" y="210" text-anchor="middle" font-size="11" fill="var(--sh-danger)">Batch 2: T4</text>
      </svg>

      <!-- 视图 2：四层防御管线 -->
      <svg v-else class="tr-svg" viewBox="0 0 820 190" role="img" aria-label="executeOne 四层防御管线">
        <defs>
          <marker id="tr-arr" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
            <path d="M0,1 L8,5 L0,9 z" fill="var(--vp-c-text-3)" />
          </marker>
        </defs>
        <g v-for="(g, i) in [
          { x: 18, title: '① AbortSignal 止损', desc: '已取消则零开销返回', sub: 'durationMs: 0', color: 'danger' },
          { x: 218, title: '② Map 查找工具', desc: '未注册时回灌可用清单', sub: '引导模型自我纠偏', color: 'thought' },
          { x: 418, title: '③ Promise.race 竞速', desc: '超时 / 中止三路赛跑', sub: 'finally 清 timer + 监听', color: 'action' },
          { x: 618, title: '④ try/catch 兜底', desc: '永不抛出未捕获异常', sub: '统一转为 ok=false 文本', color: 'final' },
        ]" :key="g.title">
          <rect
            :x="g.x"
            y="36"
            width="180"
            height="104"
            rx="12"
            :fill="`var(--sh-${g.color}-bg)`"
            :stroke="`var(--sh-${g.color})`"
            stroke-width="1.6"
          />
          <text :x="g.x + 90" y="68" text-anchor="middle" font-size="12.5" font-weight="700" :fill="`var(--sh-${g.color})`">
            {{ g.title }}
          </text>
          <text :x="g.x + 90" y="94" text-anchor="middle" font-size="11.5" fill="var(--vp-c-text-1)">{{ g.desc }}</text>
          <text :x="g.x + 90" y="118" text-anchor="middle" font-size="10.5" fill="var(--vp-c-text-3)">{{ g.sub }}</text>
          <line v-if="i < 3" :x1="g.x + 180" y1="88" :x2="g.x + 196" y2="88" stroke="var(--vp-c-text-3)" stroke-width="1.8" marker-end="url(#tr-arr)" />
        </g>
        <text x="410" y="168" text-anchor="middle" font-size="11.5" font-weight="600" fill="var(--vp-c-text-2)">
          结果数组按下标 results[idx] 写回：无论哪个工具先完成，返回顺序始终与入参 calls 100% 对齐
        </text>
      </svg>
    </div>
  </div>
</template>

<style scoped>
.tr-wrap {
  margin: 1.5rem 0;
  padding: 1.15rem 1.25rem;
  border: 1px solid var(--sh-border);
  border-radius: var(--sh-r-lg);
  background: var(--sh-surface-1);
}
.tr-head {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: 0.75rem;
  margin-bottom: 0.9rem;
}
.tr-title {
  font-size: 0.98rem;
  font-weight: 700;
  color: var(--vp-c-text-1);
}
.tr-sub {
  font-size: 0.82rem;
  color: var(--vp-c-text-2);
  margin-top: 2px;
}
.tr-tabs {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.tr-tab {
  padding: 5px 10px;
  font-size: 0.78rem;
  font-weight: 600;
  border-radius: var(--sh-r-sm);
  border: 1px solid var(--sh-border);
  background: var(--sh-surface-2);
  color: var(--vp-c-text-2);
  cursor: pointer;
}
.tr-tab.on {
  background: var(--sh-action-bg);
  border-color: var(--sh-action);
  color: var(--sh-action);
}
.tr-stage {
  border: 1px solid var(--sh-border);
  border-radius: var(--sh-r-md);
  background: var(--sh-surface-2);
  padding: 0.65rem;
  overflow-x: auto;
}
.tr-svg {
  width: 100%;
  min-width: 640px;
  height: auto;
  display: block;
}
</style>
