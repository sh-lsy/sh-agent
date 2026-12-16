import { z } from 'zod';
import { zodToJsonSchema } from 'zod-to-json-schema';
import type { ChatCompletionTool } from 'openai/resources/chat/completions';
import type { ToolDefinition, ExecutableTool, ToolRunResult } from './types.js';
import { evaluateExpression } from './expression.js';

/**
 * 把 Zod 校验问题格式化成模型能据此行动的可读文本。
 * 直接回灌 ZodError 的原始 JSON 既 noisy 又难定位；
 * 「字段 expression: Required」才能让模型知道该补什么。
 */
export function formatZodIssues(err: z.ZodError): string {
  return err.issues
    .map((issue) => {
      const path = issue.path.join('.');
      return path ? `字段 "${path}": ${issue.message}` : issue.message;
    })
    .join('；');
}

/**
 * 现代高阶工具定义函数 (defineTool)。
 * 1. 编译期通过 z.infer<T> 自动获得 execute 的入参类型；
 * 2. 运行时通过 zodToJsonSchema 导出原生 Function Calling 定义（剥离 $schema）；
 * 3. run 防御性执行：解析 → 校验 → 执行，任何失败都变成可读文本 + ok=false，
 *    绝不抛出，让 Agent 循环能把错误作为 Observation 回灌给模型触发自愈。
 */
export function defineTool<T extends z.ZodTypeAny>(def: ToolDefinition<T>): ExecutableTool<T> {
  const run = async (rawArgs: string | Record<string, unknown>): Promise<ToolRunResult> => {
    let parsed: unknown = rawArgs;
    if (typeof rawArgs === 'string') {
      try {
        parsed = JSON.parse(rawArgs);
      } catch {
        return {
          ok: false,
          output: `【工具参数格式错误】传入的不是合法 JSON 字符串: "${rawArgs}"。请修正参数格式后重试。`,
        };
      }
    }

    let validated: z.infer<T>;
    try {
      validated = def.schema.parse(parsed);
    } catch (err: unknown) {
      const detail = err instanceof z.ZodError ? formatZodIssues(err) : String(err);
      return {
        ok: false,
        output: `【工具参数校验失败】工具 [${def.name}]：${detail}。请修正参数后重试。`,
      };
    }

    try {
      return { ok: true, output: await def.execute(validated) };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      return {
        ok: false,
        output: `【工具执行错误】工具 [${def.name}] 执行异常：${msg}。请根据报错调整参数或换一种思路重试。`,
      };
    }
  };

  return {
    ...def,
    toOpenAITool(): ChatCompletionTool {
      const jsonSchema = zodToJsonSchema(def.schema) as Record<string, unknown>;
      // 部分网关会拒绝多余的 $schema 字段；与第一章 formatOpenAITools 保持同一口径
      delete jsonSchema.$schema;
      return {
        type: 'function',
        function: { name: def.name, description: def.description, parameters: jsonSchema },
      };
    },
    run,
    async runSafe(rawArgs) {
      return (await run(rawArgs)).output;
    },
  };
}

/**
 * 工具 1：计算器（安全表达式求值，不做任何动态代码执行）
 */
export const calculatorTool = defineTool({
  name: 'calculator',
  description: '用于执行数学计算，支持 + - * / ^ 与括号（如 "24 * 365 + 10"）',
  schema: z.object({
    expression: z.string().describe('需要计算的数学表达式字符串'),
  }),
  execute: ({ expression }) => String(evaluateExpression(expression)),
});

/**
 * 工具 2：天气查询（教学用确定性模拟数据）。
 * 确定性输出让离线单测与范式对照实验可复现；
 * 真实天气请用第一章的 get_weather（Open-Meteo 主源 + wttr.in 备源）。
 * 模拟数据必须显式标注，绝不伪装成实时数据。
 */
export const weatherTool = defineTool({
  name: 'get_current_weather',
  description: '查询指定城市的当前天气与温度（教学用模拟数据，非实时）',
  schema: z.object({
    city: z.string().describe('城市名称，例如 "北京"、"成都"、"上海" 或 "深圳"'),
  }),
  execute: ({ city }) => {
    const mockWeatherMap: Record<string, string> = {
      北京: '晴，气温 18°C，西北风 2 级，空气质量优',
      成都: '多云，气温 21°C，微风，空气质量良',
      上海: '多云转小雨，气温 21°C，东南风 3 级，空气质量良',
      深圳: '晴朗微热，气温 28°C，南风 1 级，湿度 65%',
      杭州: '阴，气温 19°C，微风，舒适',
    };
    const base = mockWeatherMap[city] || `城市 "${city}"：晴，气温 20°C`;
    return `${base}（模拟数据，仅供教学演示）`;
  },
});

/** 默认注册的工具列表 */
export const defaultTools: ExecutableTool[] = [calculatorTool, weatherTool];

/** 获取所有工具的 OpenAI Function Calling 协议定义数组 */
export function getOpenAITools(tools: ExecutableTool[] = defaultTools): ChatCompletionTool[] {
  return tools.map((t) => t.toOpenAITool());
}
