import type { ChatCompletionMessageParam } from 'openai/resources/chat/completions';
import type { CompleteFn, LLMRequest } from '@paradigms/complete.js';
import { resolveModel } from '@fundamentals/llm-client.js';
import type { FrameworkEvent, ModelRole } from '../types.js';

export interface HandoffAgent {
  name: string;
  /** 职责边界：越清晰，分诊越准确 */
  description: string;
  systemPrompt: string;
  model?: ModelRole;
  /**
   * 是否负责分诊（可移交）。分诊 Agent 的输出被约束为
   * `HANDOFF: <triageName>` 或 `ANSWER: <回答>`，由调度器识别并决定下一步。
   */
  isTriage?: boolean;
}

export interface HandoffOptions {
  agents: HandoffAgent[];
  /** 最先进场的分诊 Agent 名称 */
  entry: string;
  complete: CompleteFn;
  /** 最多移交次数（默认 2），防止两个专家互相把问题踢来踢去 */
  maxHandoffs?: number;
  signal?: AbortSignal;
}

/** 分诊输出的协议前缀：仅用前缀识别，不用正则去猜自然语言里的意图 */
const HANDOFF_PREFIX = 'HANDOFF:';
const ANSWER_PREFIX = 'ANSWER:';

const TRIAGE_PROTOCOL = `你可用的移交对象：
{targets}

输出格式（严格遵守，只输出一行）：
- 需要移交时输出：HANDOFF: <移交对象名称> | <一句话原因>
- 可以直接回答时输出：ANSWER: <最终回答>`;

/**
 * Swarm / Handoffs 风格的多 Agent 移交。
 *
 * 与「主管 Agent 分派任务」的区别：控制权是真正移交的，
 * 分诊 Agent 说完就退场，由专家带着完整对话继续——
 * 适合职责边界清晰、彼此不需要反复协商的场景。
 * 每次移交都必须发 handoff 事件，否则这段控制流对调用方就是黑盒。
 */
export async function* runHandoffLoop(options: HandoffOptions): AsyncGenerator<FrameworkEvent> {
  const { complete, signal } = options;
  const maxHandoffs = Math.max(0, Math.floor(options.maxHandoffs ?? 2));
  const agents = new Map(options.agents.map((agent) => [agent.name, agent]));

  const entryAgent = agents.get(options.entry);
  if (!entryAgent) throw new Error(`[handoff] 入口 Agent "${options.entry}" 不存在`);
  if (entryAgent.isTriage !== true) throw new Error(`[handoff] 入口 Agent "${options.entry}" 必须标记 isTriage`);

  const specialists = [...agents.values()].filter((agent) => !agent.isTriage);
  if (specialists.length === 0) throw new Error('[handoff] 至少需要一个专家 Agent 作为移交目标');

  // 对话历史随控制权一起移交：专家不必让用户复述一遍问题
  const transcript: ChatCompletionMessageParam[] = [{ role: 'user', content: '用户请求已提交，请处理。' }];
  let current = entryAgent;
  let handoffs = 0;

  for (let step = 0; step < maxHandoffs + 2; step++) {
    if (signal?.aborted) {
      yield { type: 'error', message: '多 Agent 协作已中止（客户端断开或超时）。', round: step + 1 };
      return;
    }

    const round = step + 1;
    const isTriage = current.isTriage === true;
    const targets = isTriage ? specialists : [];
    const systemPrompt = isTriage
      ? `${current.systemPrompt}\n\n${TRIAGE_PROTOCOL.replace('{targets}', targets.map((t) => `- ${t.name}：${t.description}`).join('\n'))}`
      : current.systemPrompt;

    yield { type: 'thought', content: `[${current.name}] 接手处理`, round };

    const req: LLMRequest = {
      model: resolveModel(current.model ?? 'fast'),
      messages: [{ role: 'system', content: systemPrompt }, ...transcript],
      signal,
    };
    const res = await complete(req);
    if (res.usage) {
      yield {
        type: 'usage',
        promptTokens: res.usage.prompt_tokens ?? 0,
        completionTokens: res.usage.completion_tokens ?? 0,
        totalTokens: res.usage.total_tokens ?? 0,
        sessionPromptTokens: res.usage.prompt_tokens ?? 0,
        sessionTotalTokens: res.usage.total_tokens ?? 0,
        round,
      };
    }

    const content = res.choices[0]?.message?.content?.trim() ?? '';
    if (!content) {
      yield { type: 'error', message: `[${current.name}] 返回空内容，协作中断。`, round };
      return;
    }
    transcript.push({ role: 'assistant', content: `[${current.name}] ${content}` });

    if (!isTriage) {
      const answer = content.startsWith(ANSWER_PREFIX) ? content.slice(ANSWER_PREFIX.length).trim() : content;
      yield { type: 'final_answer', content: answer, round };
      return;
    }

    // 分诊 Agent：先看移交，再看直接回答；都不符合则视为协议违约
    if (content.startsWith(HANDOFF_PREFIX)) {
      const body = content.slice(HANDOFF_PREFIX.length);
      const [rawName, ...reasonParts] = body.split('|');
      const targetName = rawName.trim();
      const target = agents.get(targetName);

      if (!target || target.isTriage === true) {
        yield {
          type: 'error',
          message: `[handoff] 分诊 Agent 指定的移交对象 "${targetName}" 无效，可用对象为：${specialists.map((t) => t.name).join('、')}。`,
          round,
        };
        return;
      }
      if (handoffs >= maxHandoffs) {
        yield { type: 'error', message: `[handoff] 已达最大移交次数（${maxHandoffs}），终止协作。`, round };
        return;
      }

      handoffs += 1;
      yield { type: 'handoff', from: current.name, to: target.name, reason: reasonParts.join('|').trim() };
      current = target;
      continue;
    }

    if (content.startsWith(ANSWER_PREFIX)) {
      yield { type: 'final_answer', content: content.slice(ANSWER_PREFIX.length).trim(), round };
      return;
    }

    yield {
      type: 'error',
      message: `[handoff] 分诊 Agent 输出不符合协议（应以 "${HANDOFF_PREFIX}" 或 "${ANSWER_PREFIX}" 开头）：${content.slice(0, 80)}`,
      round,
    };
    return;
  }

  yield { type: 'error', message: '[handoff] 控制流未收敛，已达到最大循环次数。' };
}
