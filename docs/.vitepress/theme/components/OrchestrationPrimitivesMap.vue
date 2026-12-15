<script setup lang="ts">
import { ref, computed } from 'vue';

type PrimitiveKey = 'group' | 'graph' | 'roleplay' | 'handoff';

const active = ref<PrimitiveKey>('graph');

const META: Record<
  PrimitiveKey,
  {
    label: string;
    frameworks: string;
    controller: string;
    stopRule: string;
    bestFor: string;
    risk: string;
  }
> = {
  group: {
    label: '① 对话群聊 / 消息驱动',
    frameworks: 'AutoGen（已并入 Microsoft Agent Framework）/ AgentScope',
    controller: '群聊调度器 / 消息总线挑选下一位发言者',
    stopRule: '最大发言轮数或特定角色输出终止词',
    bestFor: '多视角协商、头脑风暴、多角色评审',
    risk: '每轮重发整段群聊历史，Token 随发言次数二次方增长',
  },
  graph: {
    label: '② 有向状态图 StateGraph',
    frameworks: 'LangGraph',
    controller: '条件边函数读取全局 State 返回下一个节点',
    stopRule: '路由命中 __END__ 或触发 maxSteps 死循环保护',
    bestFor: '流程边界清晰、需要确定性分叉/回环与状态可观测',
    risk: '强依赖提前设计的 State 结构，过于开放的探索任务略显僵硬',
  },
  roleplay: {
    label: '③ 双角色自主协作 Role-Play',
    frameworks: 'CAMEL',
    controller: '固定两角色交替发言（turn % 2）',
    stopRule: '任一方输出约定终止词（如 <DONE>）或达 maxTurns',
    bestFor: '需求细化、代码审校、双人对抗式内容打磨',
    risk: '双方容易互相客套跑偏，且需警惕角色提示词漂移',
  },
  handoff: {
    label: '④ 工具移交 Handoffs',
    frameworks: 'OpenAI / Claude Agents SDK（Swarm 演进）',
    controller: '当前 Agent 主动输出移交指令，将控制权转给专家 Agent',
    stopRule: '专家 Agent 直接给出最终回答，或达到 maxHandoffs 上限',
    bestFor: '客服分诊、前台路由 + 多领域专精 Agent 协作',
    risk: '缺少 maxHandoffs 限制时可能出现 A → B → A 乒乓移交',
  },
};

const current = computed(() => META[active.value]);
</script>

<template>
  <div class="op-wrap sh-no-print">
    <div class="op-head">
      <div>
        <div class="op-title">四种主流编排原语：剥掉框架外衣后的控制流拓扑</div>
        <div class="op-sub">点击切换不同原语，观察「控制权在谁手里」与消息/状态的动态流向</div>
      </div>
      <div class="op-tabs" role="tablist" aria-label="编排原语切换">
        <button
          v-for="(item, key) in META"
          :key="key"
          type="button"
          role="tab"
          class="op-tab sh-focusable"
          :class="{ on: active === key }"
          :aria-selected="active === key"
          @click="active = key"
        >
          {{ item.label }}
        </button>
      </div>
    </div>

    <div class="op-stage">
      <!-- ① 对话群聊 -->
      <svg v-if="active === 'group'" class="op-svg" viewBox="0 0 820 250" role="img" aria-label="对话群聊编排原语示意图">
        <defs>
          <marker id="op-arr" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
            <path d="M0,1 L8,5 L0,9 z" fill="var(--sh-thought)" />
          </marker>
        </defs>
        <rect x="290" y="90" width="240" height="72" rx="14" fill="var(--sh-thought-bg)" stroke="var(--sh-thought)" stroke-width="1.8" />
        <text x="410" y="121" text-anchor="middle" font-size="13.5" font-weight="700" fill="var(--sh-thought)">共享群聊历史 + 调度器</text>
        <text x="410" y="142" text-anchor="middle" font-size="11" fill="var(--vp-c-text-2)">按规则挑选下一位发言者</text>

        <rect x="44" y="24" width="146" height="54" rx="10" fill="var(--sh-surface-2)" stroke="var(--sh-border-strong)" />
        <text x="117" y="48" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--vp-c-text-1)">Agent A（产品）</text>
        <text x="117" y="66" text-anchor="middle" font-size="10.5" fill="var(--vp-c-text-3)">提出需求与边界</text>

        <rect x="630" y="24" width="146" height="54" rx="10" fill="var(--sh-surface-2)" stroke="var(--sh-border-strong)" />
        <text x="703" y="48" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--vp-c-text-1)">Agent B（开发）</text>
        <text x="703" y="66" text-anchor="middle" font-size="10.5" fill="var(--vp-c-text-3)">给出实现方案</text>

        <rect x="44" y="172" width="146" height="54" rx="10" fill="var(--sh-surface-2)" stroke="var(--sh-border-strong)" />
        <text x="117" y="196" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--vp-c-text-1)">Agent C（评审）</text>
        <text x="117" y="214" text-anchor="middle" font-size="10.5" fill="var(--vp-c-text-3)">指出漏洞与风险</text>

        <rect x="630" y="172" width="146" height="54" rx="10" fill="var(--sh-final-bg)" stroke="var(--sh-final)" />
        <text x="703" y="196" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--sh-final)">收敛输出</text>
        <text x="703" y="214" text-anchor="middle" font-size="10.5" fill="var(--vp-c-text-2)">达上限或终止词</text>

        <path d="M190,52 C240,52 250,110 288,116" class="op-flow" marker-end="url(#op-arr)" />
        <path d="M532,116 C570,110 580,52 628,52" class="op-flow op-delay-1" marker-end="url(#op-arr)" />
        <path d="M288,136 C250,144 240,198 190,198" class="op-flow op-delay-2" marker-end="url(#op-arr)" />
        <path d="M532,136 C570,144 580,198 628,198" class="op-flow op-delay-3" marker-end="url(#op-arr)" />
      </svg>

      <!-- ② 有向状态图 -->
      <svg v-else-if="active === 'graph'" class="op-svg" viewBox="0 0 820 250" role="img" aria-label="有向状态图 StateGraph 示意图">
        <defs>
          <marker id="op-arr-g" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
            <path d="M0,1 L8,5 L0,9 z" fill="var(--sh-action)" />
          </marker>
          <marker id="op-arr-ok" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
            <path d="M0,1 L8,5 L0,9 z" fill="var(--sh-final)" />
          </marker>
        </defs>
        <!-- 全局 State 底座 -->
        <rect x="24" y="14" width="772" height="34" rx="8" fill="var(--sh-observe-bg)" stroke="var(--sh-observe)" stroke-dasharray="4 3" />
        <text x="410" y="35" text-anchor="middle" font-size="12" font-weight="700" fill="var(--sh-observe)">
          全局 State：{ text, score, rounds }（每步通过 Partial&lt;State&gt; + reducer 不可变合并）
        </text>

        <rect x="28" y="96" width="128" height="62" rx="11" fill="var(--sh-surface-2)" stroke="var(--sh-border-strong)" />
        <text x="92" y="123" text-anchor="middle" font-size="13" font-weight="700" fill="var(--vp-c-text-1)">Entry 入口</text>
        <text x="92" y="142" text-anchor="middle" font-size="10.5" fill="var(--vp-c-text-3)">initialState</text>

        <rect x="210" y="96" width="154" height="62" rx="11" fill="var(--sh-action-bg)" stroke="var(--sh-action)" stroke-width="1.6" />
        <text x="287" y="123" text-anchor="middle" font-size="13" font-weight="700" fill="var(--sh-action)">Node: draft</text>
        <text x="287" y="142" text-anchor="middle" font-size="10.5" fill="var(--vp-c-text-2)">纯函数产出补丁</text>

        <polygon points="484,84 566,127 484,170 402,127" fill="var(--sh-thought-bg)" stroke="var(--sh-thought)" stroke-width="1.6" />
        <text x="484" y="124" text-anchor="middle" font-size="12" font-weight="700" fill="var(--sh-thought)">条件边</text>
        <text x="484" y="142" text-anchor="middle" font-size="10.5" fill="var(--vp-c-text-2)">score ≥ 6 ?</text>

        <rect x="640" y="96" width="152" height="62" rx="11" fill="var(--sh-final-bg)" stroke="var(--sh-final)" stroke-width="1.6" />
        <text x="716" y="123" text-anchor="middle" font-size="13" font-weight="700" fill="var(--sh-final)">__END__</text>
        <text x="716" y="142" text-anchor="middle" font-size="10.5" fill="var(--vp-c-text-2)">输出最终 State</text>

        <path d="M156,127 L206,127" class="op-flow op-flow--action" marker-end="url(#op-arr-g)" />
        <path d="M364,127 L400,127" class="op-flow op-flow--action op-delay-1" marker-end="url(#op-arr-g)" />
        <path d="M566,127 L636,127" class="op-flow op-flow--final op-delay-2" marker-end="url(#op-arr-ok)" />
        <text x="601" y="118" text-anchor="middle" font-size="11" font-weight="700" fill="var(--sh-final)">是</text>

        <!-- 回环 -->
        <path d="M484,170 L484,218 L287,218 L287,162" class="op-flow op-flow--action op-delay-2" marker-end="url(#op-arr-g)" />
        <rect x="318" y="206" width="144" height="22" rx="11" fill="var(--sh-surface-2)" stroke="var(--sh-border)" />
        <text x="390" y="221" text-anchor="middle" font-size="10.5" fill="var(--vp-c-text-2)">否：继续打磨（受 maxSteps 约束）</text>
      </svg>

      <!-- ③ 双角色协作 -->
      <svg v-else-if="active === 'roleplay'" class="op-svg" viewBox="0 0 820 250" role="img" aria-label="双角色协作 Role-Play 示意图">
        <defs>
          <marker id="op-arr-r" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
            <path d="M0,1 L8,5 L0,9 z" fill="var(--sh-thought)" />
          </marker>
        </defs>
        <rect x="64" y="68" width="220" height="106" rx="14" fill="var(--sh-thought-bg)" stroke="var(--sh-thought)" stroke-width="1.6" />
        <text x="174" y="102" text-anchor="middle" font-size="14" font-weight="700" fill="var(--sh-thought)">Role A（Architect）</text>
        <text x="174" y="126" text-anchor="middle" font-size="11.5" fill="var(--vp-c-text-2)">系统提示词：提出方案与权衡</text>
        <text x="174" y="148" text-anchor="middle" font-size="10.5" fill="var(--vp-c-text-3)">偶数回合发言（turn % 2 === 0）</text>

        <rect x="536" y="68" width="220" height="106" rx="14" fill="var(--sh-observe-bg)" stroke="var(--sh-observe)" stroke-width="1.6" />
        <text x="646" y="102" text-anchor="middle" font-size="14" font-weight="700" fill="var(--sh-observe)">Role B（Reviewer）</text>
        <text x="646" y="126" text-anchor="middle" font-size="11.5" fill="var(--vp-c-text-2)">系统提示词：挑刺边界与风险</text>
        <text x="646" y="148" text-anchor="middle" font-size="10.5" fill="var(--vp-c-text-3)">奇数回合发言（turn % 2 === 1）</text>

        <path d="M284,96 C360,52 460,52 532,96" class="op-flow" marker-end="url(#op-arr-r)" />
        <text x="410" y="54" text-anchor="middle" font-size="11.5" font-weight="600" fill="var(--sh-thought)">[Architect] 方案初稿 / 修订版</text>

        <path d="M536,148 C460,192 360,192 288,148" class="op-flow op-delay-2" marker-end="url(#op-arr-r)" />
        <text x="410" y="194" text-anchor="middle" font-size="11.5" font-weight="600" fill="var(--sh-observe)">[Reviewer] 质疑 / 命中 &lt;DONE&gt; 即收官</text>

        <rect x="250" y="212" width="320" height="24" rx="12" fill="var(--sh-final-bg)" stroke="var(--sh-final)" />
        <text x="410" y="228" text-anchor="middle" font-size="11" font-weight="700" fill="var(--sh-final)">双方共享追加式对话记录，剥离 &lt;DONE&gt; 后输出最终结论</text>
      </svg>

      <!-- ④ 工具移交 Handoffs -->
      <svg v-else class="op-svg" viewBox="0 0 820 250" role="img" aria-label="工具移交 Handoffs 示意图">
        <defs>
          <marker id="op-arr-h" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
            <path d="M0,1 L8,5 L0,9 z" fill="var(--sh-action)" />
          </marker>
          <marker id="op-arr-hf" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
            <path d="M0,1 L8,5 L0,9 z" fill="var(--sh-final)" />
          </marker>
        </defs>
        <rect x="28" y="92" width="112" height="58" rx="10" fill="var(--sh-surface-2)" stroke="var(--sh-border-strong)" />
        <text x="84" y="118" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--vp-c-text-1)">用户请求</text>
        <text x="84" y="136" text-anchor="middle" font-size="10.5" fill="var(--vp-c-text-3)">无法登录系统</text>

        <rect x="192" y="76" width="174" height="90" rx="12" fill="var(--sh-thought-bg)" stroke="var(--sh-thought)" stroke-width="1.6" />
        <text x="279" y="106" text-anchor="middle" font-size="13.5" font-weight="700" fill="var(--sh-thought)">Triage（分诊）</text>
        <text x="279" y="128" text-anchor="middle" font-size="11" fill="var(--vp-c-text-2)">识别意图，决定移交目标</text>
        <text x="279" y="148" text-anchor="middle" font-size="10.5" fill="var(--vp-c-text-3)">发出 handoff 事件</text>

        <rect x="444" y="28" width="174" height="72" rx="12" fill="var(--sh-action-bg)" stroke="var(--sh-action)" stroke-width="1.6" />
        <text x="531" y="58" text-anchor="middle" font-size="13" font-weight="700" fill="var(--sh-action)">Tech Expert</text>
        <text x="531" y="78" text-anchor="middle" font-size="11" fill="var(--vp-c-text-2)">技术排查与修复建议</text>

        <rect x="444" y="148" width="174" height="72" rx="12" fill="var(--sh-surface-2)" stroke="var(--sh-border-strong)" />
        <text x="531" y="178" text-anchor="middle" font-size="13" font-weight="700" fill="var(--vp-c-text-1)">Billing Expert</text>
        <text x="531" y="198" text-anchor="middle" font-size="11" fill="var(--vp-c-text-3)">账单与退款专员</text>

        <rect x="668" y="88" width="128" height="66" rx="12" fill="var(--sh-final-bg)" stroke="var(--sh-final)" stroke-width="1.6" />
        <text x="732" y="117" text-anchor="middle" font-size="13" font-weight="700" fill="var(--sh-final)">最终回答</text>
        <text x="732" y="136" text-anchor="middle" font-size="10.5" fill="var(--vp-c-text-2)">受 maxHandoffs 限</text>

        <path d="M140,121 L188,121" class="op-flow op-flow--action" marker-end="url(#op-arr-h)" />
        <path d="M366,104 C404,96 410,64 440,64" class="op-flow op-flow--action op-delay-1" marker-end="url(#op-arr-h)" />
        <path d="M366,138 C404,146 410,184 440,184" fill="none" stroke="var(--sh-border-strong)" stroke-width="1.5" stroke-dasharray="4 4" />
        <path d="M618,64 C644,64 646,112 664,116" class="op-flow op-flow--final op-delay-2" marker-end="url(#op-arr-hf)" />
      </svg>
    </div>

    <div class="op-meta">
      <div class="op-cell">
        <span class="op-k">典型代表</span>
        <span class="op-v">{{ current.frameworks }}</span>
      </div>
      <div class="op-cell">
        <span class="op-k">控制权落点</span>
        <span class="op-v">{{ current.controller }}</span>
      </div>
      <div class="op-cell">
        <span class="op-k">停止条件</span>
        <span class="op-v">{{ current.stopRule }}</span>
      </div>
      <div class="op-cell">
        <span class="op-k">适用场景</span>
        <span class="op-v">{{ current.bestFor }}</span>
      </div>
      <div class="op-cell op-cell--warn">
        <span class="op-k">常见工程坑</span>
        <span class="op-v">{{ current.risk }}</span>
      </div>
    </div>
  </div>
</template>

<style scoped>
.op-wrap {
  margin: 1.5rem 0;
  padding: 1.15rem 1.25rem;
  border: 1px solid var(--sh-border);
  border-radius: var(--sh-r-lg);
  background: var(--sh-surface-1);
}
.op-head {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: flex-start;
  gap: 0.75rem;
  margin-bottom: 1rem;
}
.op-title {
  font-size: 0.98rem;
  font-weight: 700;
  color: var(--vp-c-text-1);
}
.op-sub {
  font-size: 0.82rem;
  color: var(--vp-c-text-2);
  margin-top: 2px;
}
.op-tabs {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.op-tab {
  padding: 5px 10px;
  font-size: 0.78rem;
  font-weight: 600;
  border-radius: var(--sh-r-sm);
  border: 1px solid var(--sh-border);
  background: var(--sh-surface-2);
  color: var(--vp-c-text-2);
  cursor: pointer;
  transition: all 0.16s ease;
}
.op-tab:hover {
  border-color: var(--sh-border-strong);
  color: var(--vp-c-text-1);
}
.op-tab.on {
  background: var(--sh-thought-bg);
  border-color: var(--sh-thought);
  color: var(--sh-thought);
}
.op-stage {
  border: 1px solid var(--sh-border);
  border-radius: var(--sh-r-md);
  background: var(--sh-surface-2);
  padding: 0.5rem;
  overflow-x: auto;
}
.op-svg {
  width: 100%;
  min-width: 620px;
  height: auto;
  display: block;
}
.op-flow {
  fill: none;
  stroke: var(--sh-thought);
  stroke-width: 2;
  stroke-dasharray: 8 5;
  animation: op-dash 1.4s linear infinite;
}
.op-flow--action {
  stroke: var(--sh-action);
}
.op-flow--final {
  stroke: var(--sh-final);
}
.op-delay-1 {
  animation-delay: -0.35s;
}
.op-delay-2 {
  animation-delay: -0.7s;
}
.op-delay-3 {
  animation-delay: -1.05s;
}
@keyframes op-dash {
  to {
    stroke-dashoffset: -26;
  }
}
.op-meta {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
  gap: 0.65rem;
  margin-top: 0.9rem;
}
.op-cell {
  padding: 0.6rem 0.75rem;
  border-radius: var(--sh-r-sm);
  background: var(--sh-surface-2);
  border: 1px solid var(--sh-border);
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.op-cell--warn {
  border-color: var(--sh-danger);
  background: var(--sh-danger-bg);
}
.op-k {
  font-size: 0.72rem;
  font-weight: 700;
  color: var(--vp-c-text-3);
  text-transform: uppercase;
  letter-spacing: 0.03em;
}
.op-cell--warn .op-k {
  color: var(--sh-danger);
}
.op-v {
  font-size: 0.82rem;
  color: var(--vp-c-text-1);
  line-height: 1.45;
}
</style>
