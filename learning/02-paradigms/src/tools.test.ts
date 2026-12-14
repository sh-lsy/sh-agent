import { describe, expect, it } from 'vitest';
import { calculatorTool, weatherTool, getOpenAITools } from './tools.js';

describe('defineTool：正常路径', () => {
  it('计算器返回正确结果', async () => {
    const res = await calculatorTool.run({ expression: '52 * 7 * 24' });
    expect(res).toEqual({ ok: true, output: '8736' });
  });

  it('runSafe 兼容 JSON 字符串参数', async () => {
    expect(await calculatorTool.runSafe('{"expression":"2+2"}')).toBe('4');
  });

  it('toOpenAITool 导出原生 Function Calling 定义且不含 $schema', () => {
    const [def] = getOpenAITools([calculatorTool]);
    expect(def.type).toBe('function');
    expect(def.function.name).toBe('calculator');
    expect(def.function.parameters).not.toHaveProperty('$schema');
    expect(def.function.parameters).toHaveProperty('properties.expression');
  });
});

describe('defineTool：防御性执行（错误变成模型可行动的信息）', () => {
  it('非法 JSON → 格式错误提示', async () => {
    const res = await calculatorTool.run('not-json');
    expect(res.ok).toBe(false);
    expect(res.output).toContain('工具参数格式错误');
  });

  it('缺少必填字段 → 可读的 Zod 校验文本而非原始 JSON', async () => {
    const res = await calculatorTool.run({ invalid_param: 123 });
    expect(res.ok).toBe(false);
    expect(res.output).toContain('工具参数校验失败');
    expect(res.output).toContain('expression');
    expect(res.output).not.toContain('invalid_type');
  });

  it('执行异常 → 错误回灌而不抛出', async () => {
    const res = await calculatorTool.run({ expression: '1 / 0' });
    expect(res.ok).toBe(false);
    expect(res.output).toContain('除数为零');
  });

  it('天气模拟数据必须显式标注', async () => {
    const res = await weatherTool.run({ city: '北京' });
    expect(res.ok).toBe(true);
    expect(res.output).toContain('模拟数据');
  });
});