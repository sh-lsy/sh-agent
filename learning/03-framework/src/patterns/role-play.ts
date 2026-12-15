import type { ChatCompletionMessageParam } from 'openai/resources/chat/completions';
import type { CompleteFn, LLMRequest } from '@paradigms/complete.js';
import { resolveModel } from '@fundamentals/llm-client.js';
import type { FrameworkEvent, ModelRole } from '../types.js';

export interface RolePlayRole {
  name: string;
  /** 角色人格与职责。写得越具体，多轮对话越不容易退化成互相寒暄 */
  systemPrompt: string;
  /** 可选模型角色：评审方通常需要比生成方更强的推理能力 */
  model?: ModelRole;
}

export interface RolePlayOptions {
  /** 至少两个角色；按数组顺序轮流发言 */
  roles: RolePlayRole[];
  /** 发起讨论的用户话题 */
  topic: string;
  complete: CompleteFn;
  /** 总发言轮次上限（默认 4，即默认双角色各 2 次） */
  maxTurns?: number;
  /** 结束词：某个角色的发言包含该词即视为达成共识并结束 */
  terminationToken?: string;
  signal?: AbortSignal;
}

const DEFAULT_MAX_TURNS = 4;
const DEFAULT_TERMINATION_TOKEN = '<DONE>';

/**
 * 双角色协作（Architect × Reviewer）。
 *
 * 为什么不用多 Agent 框架：两个角色只是「同一份对话、不同的 system prompt」，
 * 一个轮流调度器就够了。真正需要状态隔离、共享文件或并行执行时再上框架，
 * 否则多出来的抽象只会增加调试难度。
 */
export async function* runRolePlay(options: RolePlayOptions): AsyncGenerator<FrameworkEvent> {
  const { roles, topic, complete, signal } = options;
  const maxTurns = Math.max(1, Math.floor(options.maxTurns ?? DEFAULT_MAX_TURNS));
  const terminationToken = options.terminationToken ?? DEFAULT_TERMINATION_TOKEN;

  if (roles.length < 2) throw new Error('[role-play] 至少需要两个角色');

  // 共享对话：每个角色都能看到完整历史，这是「协作」而非「各自独白」的前提
  const transcript: ChatCompletionMessageParam[] = [{ role: 'user', content: topic }];
  let lastContent = '';

  for (let turn = 0; turn < maxTurns; turn++) {
    if (signal?.aborted) {
      yield { type: 'error', message: '角色协作已中止（客户端断开或超时）。', round: turn + 1 };
      return;
    }

    const role = roles[turn % roles.length];
    const round = turn + 1;
    yield { type: 'thought', content: `[${role.name}] 发言`, round };

    const req: LLMRequest = {
      model: resolveModel(role.model ?? 'fast'),
      messages: [{ role: 'system', content: role.systemPrompt }, ...transcript],
      signal,
    };

    const res = await complete(req);
    const content = res.choices[0]?.message?.content?.trim() ?? '';
    if (res.usage) {
      // 底层 CompleteFn 不回传累计值，这里用本轮调用量代表 session 量，仅作展示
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

    if (!content) {
      yield { type: 'error', message: `[${role.name}] 返回空内容，协作中断。`, round };
      return;
    }

    transcript.push({ role: 'assistant', content: `[${role.name}] ${content}` });
    lastContent = content;

    const reachedConsensus = content.includes(terminationToken);
    if (reachedConsensus) {
      transcript.push({ role: 'user', content: '各角色已达成共识，讨论结束。' });
      yield { type: 'thought', content: `[${role.name}] 发出结束词，协作结束`, round };
      break;
    }
  }

  // 最终答案：去掉结束词后的最后一段发言
  yield { type: 'final_answer', content: lastContent.replaceAll(terminationToken, '').trim() };
}
