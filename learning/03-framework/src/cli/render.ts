import type { FrameworkEvent } from '../types.js';
import { summarizeEvent } from '../plugins/logger.js';

const truncate = (text: string, max = 120) => (text.length <= max ? text : `${text.slice(0, max)}…`);

/** 终端事件渲染：只负责「好看」，不参与任何推理逻辑（前端可换成 Vue 组件） */
export function renderEvent(event: FrameworkEvent): string {
  switch (event.type) {
    case 'round_start':
      return `\n  ── 第 ${event.round ?? '?'} 轮 ──`;
    case 'thought':
      return `  💭 ${truncate(event.content)}`;
    case 'reasoning':
      return `  🧠 ${truncate(event.content)}`;
    case 'tool_call':
      return `  🔧 调用 ${event.tool}(${truncate(JSON.stringify(event.input), 80)})`;
    case 'tool_result':
      return `  📦 ${event.tool} ${event.ok ? '✓' : '✗'} ${event.durationMs}ms → ${truncate(event.output)}`;
    case 'usage':
      return `  📊 tokens +${event.totalTokens}（模型调用次数累计由内核统计）`;
    case 'hook_trace':
      return `  🪝 ${summarizeEvent(event)}`;
    case 'approval_required':
      return `  🛡️  审批 ${event.tool}(${JSON.stringify(event.args)}) → ${event.approved ? '通过' : `拒绝：${event.reason ?? ''}`}`;
    case 'handoff':
      return `  🔀 移交 ${event.from} → ${event.to}（${event.reason ?? '无备注'}）`;
    case 'plan':
      return `  🗺️  计划：\n${event.steps.map((s, i) => `     ${i + 1}. ${s.task}`).join('\n')}`;
    case 'step_start':
      return `  ▶️  步骤 ${event.step}：${event.task}`;
    case 'step_result':
      return `  ✅ 步骤 ${event.step} → ${truncate(event.output)}`;
    case 'draft':
      return `  📝 草稿 #${event.iteration}：${truncate(event.content)}`;
    case 'critique':
      return `  🔍 评审 #${event.iteration}：${event.passed ? '通过' : `未通过（${event.issues.join('；')}）`}`;
    case 'final_answer':
      return `\n  ✅ 最终答案：${event.content}`;
    case 'error':
      return `  ❌ 错误：${event.message}`;
    default:
      return `  · ${(event as FrameworkEvent).type}`;
  }
}

export function section(title: string): void {
  console.log(`\n${'═'.repeat(72)}\n§ ${title}\n${'═'.repeat(72)}`);
}

export function note(text: string): void {
  console.log(`  ℹ️  ${text}`);
}
