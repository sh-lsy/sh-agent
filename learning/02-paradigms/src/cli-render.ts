import type { ParadigmEvent } from './types.js';

/**
 * 终端事件渲染器。
 * CLI 与文档站 SSE 适配器消费同一份 AsyncGenerator<ParadigmEvent>；
 * 这里只负责「把事件渲染成终端文本」，不含任何业务逻辑。
 */
export async function renderEvents(events: AsyncIterable<ParadigmEvent>): Promise<void> {
  for await (const event of events) {
    switch (event.type) {
      case 'round_start':
        console.log(`\n──────── 第 ${event.round} 轮 ────────`);
        break;
      case 'reasoning':
        console.log(`💭 [Reasoning 思维链]:\n   ${event.content.replace(/\n/g, '\n   ')}\n`);
        break;
      case 'thought':
        console.log(`🧠 [Thought 思考]:\n${event.content}\n`);
        break;
      case 'tool_call':
        console.log(`🔧 [Action 行动] ${event.tool}`);
        console.log(`   📥 参数: ${JSON.stringify(event.input)}`);
        break;
      case 'tool_result':
        console.log(`👁️ [Observation 观察${event.ok ? '' : '(失败)'}] ${event.durationMs}ms`);
        console.log(`   📤 结果: ${event.output}\n`);
        break;
      case 'usage':
        console.log(
          `🪙 [Usage] 本轮 ${event.totalTokens} tokens（prompt ${event.promptTokens} / completion ${event.completionTokens}），会话累计 ${event.sessionTotalTokens}`
        );
        break;
      case 'final_answer':
        console.log('='.repeat(64));
        console.log(`🎯 [Final Answer 最终答案]:\n\n${event.content}`);
        console.log('='.repeat(64));
        break;
      case 'plan':
        console.log('\n🗺️ [Plan 全局计划]:');
        event.steps.forEach((s, i) => console.log(`   ${i + 1}. ${s.task}`));
        break;
      case 'step_start':
        console.log(`\n──────── 步骤 ${event.step} ────────`);
        console.log(`📌 ${event.task}`);
        break;
      case 'step_result':
        console.log(`✅ [步骤 ${event.step} 结果]:\n${event.output}\n`);
        break;
      case 'draft':
        console.log(`\n📝 [Draft 草稿 v${event.iteration}]:\n${event.content}\n`);
        break;
      case 'critique':
        console.log(`\n🔍 [Critique 评审 第 ${event.iteration} 轮] ${event.passed ? '✅ 通过' : '❌ 未通过'}`);
        if (event.issues.length) console.log(`   问题: ${event.issues.join('；')}`);
        if (event.suggestions.length) console.log(`   建议: ${event.suggestions.join('；')}`);
        break;
      case 'error':
        console.error(`\n❌ [Agent 异常] ${event.message}\n`);
        break;
    }
  }
}
