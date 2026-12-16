<script setup lang="ts">
import { ref, computed, onBeforeUnmount } from 'vue';

type TransportMode = 'in-memory' | 'stdio' | 'streamable-http';

interface FlowStep {
  actor: 'host' | 'client' | 'transport' | 'server';
  title: string;
  payload: string;
  note: string;
}

const TRANSPORTS: Record<TransportMode, { label: string; badge: string; desc: string }> = {
  'in-memory': {
    label: 'InMemoryTransport',
    badge: '离线单测神器',
    desc: '同进程内存双工通道（InMemoryTransport.createLinkedPair），零网络、零子进程，跑通真实 JSON-RPC 帧。',
  },
  stdio: {
    label: 'Stdio',
    badge: '本地 CLI 工具',
    desc: 'Host 启动子进程，通过 stdin / stdout 换行 JSON-RPC 通信，适合本地文件系统、Git 与数据库工具。',
  },
  'streamable-http': {
    label: 'Streamable HTTP',
    badge: 'MCP 2026-07-28 远程标准',
    desc: '取代旧 HTTP+SSE，基于标准 HTTP POST/GET + 无状态 server/discover，适合云端多租户与 Serverless。',
  },
};

const STEPS: FlowStep[] = [
  {
    actor: 'host',
    title: '1. Host / Agent 启动并挂载 MCP 适配器',
    payload: 'const tools = await mcpToolsToAgentTools(adapter)',
    note: '第三章的 createAgent 不感知 MCP 协议细节，只消费标准 ExecutableTool。',
  },
  {
    actor: 'client',
    title: '2. Client 发现能力与工具清单',
    payload: 'JSON-RPC -> tools/list  (MCP 2026-07-28 支持 server/discover)',
    note: '拉取远端工具名、描述与 JSON Schema，自动映射为 OpenAI Function Calling 定义。',
  },
  {
    actor: 'transport',
    title: '3. 模型决定调用工具，经传输层发送调用帧',
    payload: '{ "method": "tools/call", "params": { "name": "lookup_handbook", "arguments": { "topic": "mcp" } } }',
    note: '切换上方传输模式，只需替换 Transport 实例，业务代码一行不改。',
  },
  {
    actor: 'server',
    title: '4. MCP Server 校验参数并执行工具 / 读取 Resource',
    payload: '{ "content": [{ "type": "text", "text": "MCP 2026-07-28 采用 Streamable HTTP..." }], "isError": false }',
    note: '若参数不合法或执行异常，Server 返回 isError: true，适配器转为防御性 Observation 喂回模型。',
  },
];

const mode = ref<TransportMode>('in-memory');
const stepIdx = ref(0);
const playing = ref(false);
let timer: ReturnType<typeof setInterval> | null = null;

const currentStep = computed(() => STEPS[stepIdx.value]);

function stop() {
  playing.value = false;
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
}

function togglePlay() {
  if (playing.value) {
    stop();
    return;
  }
  playing.value = true;
  if (stepIdx.value >= STEPS.length - 1) stepIdx.value = 0;
  timer = setInterval(() => {
    if (stepIdx.value < STEPS.length - 1) stepIdx.value += 1;
    else stop();
  }, 1300);
}

function nextStep() {
  stop();
  stepIdx.value = (stepIdx.value + 1) % STEPS.length;
}

onBeforeUnmount(stop);
</script>

<template>
  <div class="mcp-wrap sh-no-print">
    <div class="mcp-head">
      <div>
        <div class="mcp-title">MCP 协议架构与传输层切换演示（Host → Client → Transport → Server）</div>
        <div class="mcp-sub">{{ TRANSPORTS[mode].desc }}</div>
      </div>
      <div class="mcp-modes">
        <button
          v-for="(t, k) in TRANSPORTS"
          :key="k"
          type="button"
          class="mcp-btn sh-focusable"
          :class="{ active: mode === k }"
          @click="mode = k as TransportMode"
        >
          {{ t.label }}
        </button>
      </div>
    </div>

    <div class="mcp-nodes">
      <div class="mcp-node" :class="{ active: currentStep.actor === 'host' }">
        <div class="mcp-node-tag">Host / Agent</div>
        <div class="mcp-node-desc">createAgent 微内核</div>
      </div>
      <div class="mcp-arrow">→</div>
      <div class="mcp-node" :class="{ active: currentStep.actor === 'client' }">
        <div class="mcp-node-tag">MCP Client</div>
        <div class="mcp-node-desc">McpClientAdapter</div>
      </div>
      <div class="mcp-arrow">⇄</div>
      <div class="mcp-node transport" :class="{ active: currentStep.actor === 'transport' }">
        <div class="mcp-node-tag">{{ TRANSPORTS[mode].label }}</div>
        <div class="mcp-node-desc">{{ TRANSPORTS[mode].badge }}</div>
      </div>
      <div class="mcp-arrow">⇄</div>
      <div class="mcp-node" :class="{ active: currentStep.actor === 'server' }">
        <div class="mcp-node-tag">MCP Server</div>
        <div class="mcp-node-desc">Tools / Resources</div>
      </div>
    </div>

    <div class="mcp-detail">
      <div class="mcp-detail-top">
        <strong>{{ currentStep.title }}</strong>
        <div class="mcp-actions">
          <button type="button" class="mcp-btn sh-focusable" @click="togglePlay">
            {{ playing ? '暂停' : '自动播放' }}
          </button>
          <button type="button" class="mcp-btn sh-focusable" @click="nextStep">下一步</button>
        </div>
      </div>
      <pre class="mcp-code">{{ currentStep.payload }}</pre>
      <div class="mcp-note">{{ currentStep.note }}</div>
    </div>
  </div>
</template>

<style scoped>
.mcp-wrap {
  margin: 18px 0;
  padding: 16px;
  border: 1px solid var(--sh-border);
  border-radius: var(--sh-radius-lg);
  background: var(--sh-surface);
  box-shadow: var(--sh-shadow);
}
.mcp-head {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: 10px;
  margin-bottom: 14px;
}
.mcp-title { font-weight: 700; font-size: 15px; }
.mcp-sub { font-size: 12.5px; color: var(--vp-c-text-2); margin-top: 2px; }
.mcp-modes, .mcp-actions { display: flex; flex-wrap: wrap; gap: 6px; }
.mcp-btn {
  padding: 5px 10px;
  border-radius: var(--sh-radius-sm);
  border: 1px solid var(--sh-border);
  background: var(--sh-surface-2);
  font-size: 12px;
  cursor: pointer;
}
.mcp-btn.active {
  border-color: var(--sh-thought);
  background: var(--sh-thought-bg);
  color: var(--sh-thought);
  font-weight: 600;
}
.mcp-nodes {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 14px;
}
.mcp-node {
  flex: 1 1 130px;
  padding: 10px;
  border-radius: var(--sh-radius);
  border: 1px solid var(--sh-border);
  background: var(--sh-surface-2);
  text-align: center;
  transition: all 0.2s var(--sh-ease);
}
.mcp-node.transport { border-style: dashed; }
.mcp-node.active {
  border-color: var(--sh-action);
  background: var(--sh-action-bg);
  transform: translateY(-2px);
}
.mcp-node-tag { font-weight: 700; font-size: 13px; }
.mcp-node-desc { font-size: 11.5px; color: var(--vp-c-text-2); margin-top: 3px; }
.mcp-arrow { font-weight: 700; color: var(--vp-c-text-3); }
.mcp-detail {
  padding: 12px;
  border-radius: var(--sh-radius);
  background: var(--sh-surface-2);
  border: 1px solid var(--sh-border);
}
.mcp-detail-top {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
  margin-bottom: 8px;
  font-size: 13px;
}
.mcp-code {
  margin: 0 0 8px;
  padding: 9px 11px;
  border-radius: var(--sh-radius-sm);
  background: var(--sh-surface);
  border: 1px solid var(--sh-border);
  font-family: var(--vp-font-family-mono);
  font-size: 12px;
  overflow-x: auto;
}
.mcp-note { font-size: 12.5px; color: var(--vp-c-text-2); }
</style>
