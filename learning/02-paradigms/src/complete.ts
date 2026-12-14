import type {
  ChatCompletion,
  ChatCompletionMessageParam,
  ChatCompletionTool,
} from 'openai/resources/chat/completions';
import { createLLMClient } from '@fundamentals/llm-client.js';

/** 一次 LLM 请求中循环真正用到的字段 */
export interface LLMRequest {
  model: string;
  messages: ChatCompletionMessageParam[];
  tools?: ChatCompletionTool[];
  /**
   * 可选增强：要求网关把输出约束为 JSON 对象（response_format）。
   * 各模型/网关支持不一（不少推理模型不支持），
   * 所以结构化输出以「提示词约定 + Zod 校验 + 错误回灌重试」为底线，此开关只是增强。
   */
  jsonMode?: boolean;
  signal?: AbortSignal;
}

/**
 * 可注入的 LLM 调用函数 —— 让 Agent 循环「可测试」的关键。
 * 生产默认走 OpenAI 兼容客户端；离线单测注入脚本化假实现，不花 token 验证循环逻辑。
 */
export type CompleteFn = (req: LLMRequest) => Promise<ChatCompletion>;

export function createDefaultComplete(): CompleteFn {
  const client = createLLMClient();
  return (req) =>
    client.chat.completions.create(
      {
        model: req.model,
        messages: req.messages,
        tools: req.tools,
        // 有工具才声明 tool_choice：部分网关对「无工具却传 auto」会报错
        ...(req.tools ? { tool_choice: 'auto' as const } : {}),
        ...(req.jsonMode ? { response_format: { type: 'json_object' as const } } : {}),
      },
      { signal: req.signal }
    );
}