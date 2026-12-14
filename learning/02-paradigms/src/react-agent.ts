import type {
  ChatCompletion,
  ChatCompletionMessage,
  ChatCompletionMessageParam,
} from 'openai/resources/chat/completions';
import { resolveModel } from '@fundamentals/llm-client.js';
import { createDefaultComplete, type CompleteFn } from './complete.js';
import type { AgentEvent, ExecutableTool } from './types.js';
import { defaultTools, getOpenAITools } from './tools.js';

// LLM 请求类型与默认实现已抽取到 complete.ts：ReAct / 结构化输出 / 后续范式共用
export type { CompleteFn, LLMRequest } from './complete.js';

export interface ReActOptions {
  /** 工具集，默认计算器 + 模拟天气 */
  tools?: ExecutableTool[];
  /** 停止条件一：轮数上限（最后一道保险） */
  maxRounds?: number;
  model?: string;
  systemPrompt?: string;
  /** 停止条件三：中止信号，客户端断开立即停止计费 */
  signal?: AbortSignal;
  complete?: CompleteFn;
  /** 停止条件二：无进展检测（默认开启） */
  detectNoProgress?: boolean;
}

const DEFAULT_SYSTEM_PROMPT = `你是一个严谨的智能助手，善于使用工具一步步解决问题。
工作方式（ReAct）：
1. 每次行动前，先用文字简短思考：现在已知什么、还缺什么、下一步该用哪个工具；
2. 需要外部信息或计算时，必须调用工具，不要凭空猜测；
3. 工具返回错误信息时，仔细阅读并修正参数或换一种思路重试；
4. 信息足够后，不再调用工具，直接给出最终答案。`;

/** 无进展指纹的参数归一化：键排序，避免键序不同造成漏检 */
function normalizeArgs(args: Record<string, unknown>): string {
  return JSON.stringify(Object.keys(args).sort().map((k) => [k, args[k]]));
}

/**
 * ReAct 推理循环（Reason + Act）。
 *
 * 与原版 ReAct.py 的对照：
 * - 不再用正则解析 Thought/Action，也没有自造 Finish[答案] 协议：
 *   模型用原生 tool_calls 表达「做什么」，「没有 tool_calls」即最终答案；
 * - 历史不再拼字符串塞进一条 prompt，而是 role 消息（assistant/tool），
 *   对 KV cache 与多工具并行都友好；
 * - 输出不再是 print，而是 AsyncGenerator<AgentEvent>，CLI 与前端复用同一份流；
 * - 停止条件三道：轮数上限 + 无进展检测 + 中止信号。
 */
export async function* runReActAgent(
  question: string,
  options: ReActOptions = {}
): AsyncGenerator<AgentEvent> {
  const {
    tools = defaultTools,
    maxRounds = 6,
    model = resolveModel('fast'),
    systemPrompt = DEFAULT_SYSTEM_PROMPT,
    signal,
    detectNoProgress = true,
  } = options;

  let complete: CompleteFn;
  try {
    complete = options.complete ?? createDefaultComplete();
  } catch (err: unknown) {
    yield { type: 'error', message: err instanceof Error ? err.message : String(err) };
    return;
  }

  const openAITools = getOpenAITools(tools);
  const toolMap = new Map(tools.map((t) => [t.name, t]));

  const messages: ChatCompletionMessageParam[] = [
    { role: 'system', content: systemPrompt },
    { role: 'user', content: question },
  ];

  let sessionPromptTokens = 0;
  let sessionTotalTokens = 0;
  let lastFingerprint = '';

  for (let round = 1; round <= maxRounds; round++) {
    if (signal?.aborted) {
      yield { type: 'error', message: '运行已中止（客户端断开或超时），不再发起新的计费请求。', round };
      return;
    }
    yield { type: 'round_start', round };

    let response: ChatCompletion;
    try {
      response = await complete({ model, messages, tools: openAITools, signal });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      const hint = /401|invalid_api_key/i.test(msg)
        ? 'API Key 无效或已过期，请检查 .env 中的 OPENAI_API_KEY。'
        : /429|rate limit/i.test(msg)
          ? '触发限流（429），请稍后重试或换用更小的模型。'
          : /timeout|ETIMEDOUT|aborted/i.test(msg)
            ? '请求超时，请检查网络或代理。'
            : '请检查 OPENAI_BASE_URL 与模型名是否匹配。';
      yield { type: 'error', message: `大模型通信失败：${msg}；${hint}`, round };
      return;
    }

    const message = response.choices[0]?.message as
      | (ChatCompletionMessage & { reasoning_content?: string; reasoning?: string })
      | undefined;
    if (!message) {
      yield { type: 'error', message: '大模型返回了空消息。', round };
      return;
    }

    // ① 思维链（推理模型特有）：与面向用户的回答是两份产物
    const reasoning = message.reasoning_content ?? message.reasoning;
    if (typeof reasoning === 'string' && reasoning.trim()) {
      yield { type: 'reasoning', content: reasoning.trim(), round };
    }

    // ② 可见思考（ReAct 的 Thought）：可能为空，模型决定直接调工具时 content 就是 null
    if (typeof message.content === 'string' && message.content.trim()) {
      yield { type: 'thought', content: message.content.trim(), round };
    }

    // ③ 真实 token 计量：上下文是预算，看不到计量就谈不上工程化
    const usage = response.usage;
    if (usage) {
      sessionPromptTokens += usage.prompt_tokens ?? 0;
      sessionTotalTokens += usage.total_tokens ?? 0;
      yield {
        type: 'usage',
        promptTokens: usage.prompt_tokens ?? 0,
        completionTokens: usage.completion_tokens ?? 0,
        totalTokens: usage.total_tokens ?? 0,
        sessionPromptTokens,
        sessionTotalTokens,
        round,
      };
    }

    const toolCalls = message.tool_calls;

    // 没有 tool_calls = 模型认为信息已足够：这就是「Finish 协议」的现代形态
    if (!toolCalls || toolCalls.length === 0) {
      yield {
        type: 'final_answer',
        content: message.content?.trim() || '任务完成，但模型没有返回文字内容。',
        round,
      };
      return;
    }

    messages.push(message);

    const fingerprints: string[] = [];
    for (const call of toolCalls) {
      const toolName = call.function.name;
      const rawArgs = call.function.arguments;

      let parsedArgs: Record<string, unknown> = {};
      try {
        parsedArgs = JSON.parse(rawArgs);
      } catch {
        parsedArgs = { raw: rawArgs };
      }

      yield { type: 'tool_call', tool: toolName, input: parsedArgs, callId: call.id, round };

      const startedAt = Date.now();
      const toolInstance = toolMap.get(toolName);
      let output: string;
      let ok: boolean;
      if (!toolInstance) {
        ok = false;
        output = `【错误】未注册的工具 "${toolName}"，可用工具为：${[...toolMap.keys()].join(', ')}。请修正工具名后重试。`;
      } else {
        // run 绝不抛出：校验/执行失败已被转成自愈文本
        const result = await toolInstance.run(rawArgs);
        output = result.output;
        ok = result.ok;
      }

      yield {
        type: 'tool_result',
        tool: toolName,
        output,
        ok,
        durationMs: Date.now() - startedAt,
        callId: call.id,
        round,
      };

      messages.push({ role: 'tool', tool_call_id: call.id, content: output });
      fingerprints.push(`${toolName}(${normalizeArgs(parsedArgs)})=>${output}`);
    }

    // 无进展检测：本轮「工具+参数+结果」与上一轮完全相同，说明模型在原地打转。
    // 轮数上限只能防死循环，无进展检测能在第 2 轮就止损（见 1.4）。
    const fingerprint = fingerprints.join('|');
    if (detectNoProgress && fingerprint === lastFingerprint) {
      yield {
        type: 'error',
        message: '无进展检测：本轮工具调用与结果和上一轮完全相同，模型可能已卡住。提前终止，避免浪费 token。',
        round,
      };
      return;
    }
    lastFingerprint = fingerprint;
  }

  yield {
    type: 'error',
    message: `已达到最大轮数（${maxRounds} 轮）仍未收敛，已终止。可尝试简化问题或提供更直接的工具。`,
  };
}
