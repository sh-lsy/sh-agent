import { describe, expect, it } from 'vitest';
import { calculatorTool, weatherTool } from '@paradigms/tools.js';
import { createToolRegistry } from './tool-registry.js';
import { createTraceTool, sleep } from '../testing/fake-llm.js';

const call = (name: string, rawArgs: string | Record<string, unknown> = '{}', id = `call-${name}`) => ({
  id,
  name,
  rawArgs,
});

describe('createToolRegistry：注册与查询', () => {
  it('构造时注册初始工具，list / has / get 一致', () => {
    const registry = createToolRegistry([calculatorTool, weatherTool]);
    expect(registry.list().map((t) => t.name)).toEqual(['calculator', 'get_current_weather']);
    expect(registry.has('calculator')).toBe(true);
    expect(registry.get('calculator')).toBe(calculatorTool);
    expect(registry.get('missing')).toBeUndefined();
  });

  it('动态注册与注销：unregister 返回是否原本存在，register 支持链式调用', async () => {
    const registry = createToolRegistry();
    const tool = createTraceTool('triple');

    expect(registry.register(tool)).toBe(registry);
    expect(registry.has('triple')).toBe(true);
    expect(registry.unregister('triple')).toBe(true);
    expect(registry.unregister('triple')).toBe(false);
    expect(registry.has('triple')).toBe(false);

    // 注销后调用走「未注册」兜底
    const result = await registry.executeOne(call('triple', '{"value":2}'));
    expect(result.ok).toBe(false);
    expect(result.output).toContain('未注册');
  });

  it('registerAll 批量注册并保持顺序', () => {
    const a = createTraceTool('a');
    const b = createTraceTool('b');
    const registry = createToolRegistry().registerAll([a, b]);
    expect(registry.list().map((t) => t.name)).toEqual(['a', 'b']);
  });

  it('默认允许同名覆盖；allowOverwrite=false 时抛错', () => {
    const registry = createToolRegistry([calculatorTool]);
    const replacement = createTraceTool('calculator');
    registry.register(replacement);
    expect(registry.get('calculator')).toBe(replacement);

    const strict = createToolRegistry([calculatorTool], { allowOverwrite: false });
    expect(() => strict.register(createTraceTool('calculator'))).toThrow(/注册冲突/);
    expect(strict.get('calculator')).toBe(calculatorTool);
  });

  it('toOpenAITools 导出原生 Function Calling 定义', () => {
    const registry = createToolRegistry([calculatorTool]);
    const [definition] = registry.toOpenAITools();
    expect(definition.type).toBe('function');
    expect(definition.function.name).toBe('calculator');
  });
});

describe('createToolRegistry：executeOne 防御性执行', () => {
  it('未知工具返回固定兜底结构，绝不抛异常', async () => {
    const registry = createToolRegistry([calculatorTool]);
    const result = await registry.executeOne(call('rm_rf'));

    expect(result).toMatchObject({ id: 'call-rm_rf', name: 'rm_rf', ok: false });
    expect(result.output).toContain('【工具未注册】');
    expect(result.output).toContain('calculator');
    expect(typeof result.durationMs).toBe('number');
  });

  it('正常调用透传 run 的结果，并准确记录耗时', async () => {
    const registry = createToolRegistry([createTraceTool()]);
    const result = await registry.executeOne(call('double', '{"value":21,"delayMs":30}'));

    expect(result.ok).toBe(true);
    expect(result.output).toBe('42');
    expect(result.durationMs).toBeGreaterThanOrEqual(25);
    expect(result.timedOut).toBeUndefined();
  });

  it('参数校验失败时 ok=false，错误文本可回灌给模型', async () => {
    const registry = createToolRegistry([createTraceTool()]);
    const result = await registry.executeOne(call('double', '{"value":"不是数字"}'));
    expect(result.ok).toBe(false);
    expect(result.output).toContain('工具参数校验失败');
  });

  it('signal 已中止时立即返回，不执行工具', async () => {
    const tool = createTraceTool();
    const registry = createToolRegistry([tool]);
    const controller = new AbortController();
    controller.abort();

    const startedAt = Date.now();
    const result = await registry.executeOne(call('double', '{"value":1}'), { signal: controller.signal });

    expect(result).toMatchObject({ ok: false, durationMs: 0 });
    expect(result.output).toContain('【工具已中止】');
    expect(tool.calls).toHaveLength(0);
    expect(Date.now() - startedAt).toBeLessThan(50);
  });

  it('超时保护：超时后返回 timedOut=true，而不是一直挂着', async () => {
    const tool = createTraceTool();
    const registry = createToolRegistry([tool]);

    const startedAt = Date.now();
    const result = await registry.executeOne(call('double', '{"value":1,"delayMs":200}'), { timeoutMs: 20 });
    const elapsed = Date.now() - startedAt;

    expect(result).toMatchObject({ ok: false, timedOut: true });
    expect(result.output).toContain('【工具执行超时】');
    expect(elapsed).toBeLessThan(150);
  });

  it('超时后清理定时器：事件循环不会被未释放的 timer 拖住', async () => {
    const registry = createToolRegistry([createTraceTool()]);
    const startedAt = Date.now();
    // timeoutMs 设置为 40s；若定时器未清理，进程/测试会明显被挂住
    const result = await registry.executeOne(call('double', '{"value":1}'), { timeoutMs: 40_000 });
    expect(result.ok).toBe(true);
    expect(Date.now() - startedAt).toBeLessThan(1_000);
  });

  it('执行中外部中止：返回中止文本而非超时文本', async () => {
    const registry = createToolRegistry([createTraceTool()]);
    const controller = new AbortController();
    const pending = registry.executeOne(call('double', '{"value":1,"delayMs":150}'), {
      signal: controller.signal,
      timeoutMs: 5_000,
    });
    await sleep(10);
    controller.abort();

    const result = await pending;
    expect(result.ok).toBe(false);
    expect(result.timedOut).toBeUndefined();
    expect(result.output).toContain('【工具已中止】');
  });
});

describe('createToolRegistry：executeBatch 并发池', () => {
  it('返回顺序与 calls 严格一致（即使完成顺序相反）', async () => {
    const registry = createToolRegistry([createTraceTool()]);
    const calls = [
      call('double', '{"value":1,"delayMs":60}', 'a'),
      call('double', '{"value":2,"delayMs":10}', 'b'),
      call('double', '{"value":3,"delayMs":30}', 'c'),
    ];

    const results = await registry.executeBatch(calls);
    expect(results.map((r) => r.id)).toEqual(['a', 'b', 'c']);
    expect(results.map((r) => r.output)).toEqual(['2', '4', '6']);
  });

  it('并发数受 maxConcurrency 限制', async () => {
    const tool = createTraceTool();
    let running = 0;
    let peak = 0;
    const original = tool.run;
    tool.run = async (rawArgs) => {
      running += 1;
      peak = Math.max(peak, running);
      try {
        return await original(rawArgs);
      } finally {
        running -= 1;
      }
    };

    const registry = createToolRegistry([tool]);
    const calls = Array.from({ length: 8 }, (_, i) => call('double', `{"value":${i},"delayMs":20}`, `c${i}`));

    const startedAt = Date.now();
    const results = await registry.executeBatch(calls, { maxConcurrency: 2 });
    const elapsed = Date.now() - startedAt;

    expect(results).toHaveLength(8);
    expect(peak).toBeLessThanOrEqual(2);
    // 8 个 20ms 任务、并发 2 → 至少 4 批
    expect(elapsed).toBeGreaterThanOrEqual(70);
  });

  it('maxConcurrency 非法时回退为 1，保证顺序与串行语义', async () => {
    const registry = createToolRegistry([createTraceTool()]);
    const results = await registry.executeBatch(
      [call('double', '{"value":1}', 'x'), call('double', '{"value":2}', 'y')],
      { maxConcurrency: 0 }
    );
    expect(results.map((r) => r.id)).toEqual(['x', 'y']);
  });

  it('空数组直接返回空结果', async () => {
    const registry = createToolRegistry();
    expect(await registry.executeBatch([])).toEqual([]);
  });

  it('批量中混入未知工具：单个失败不影响其它调用', async () => {
    const registry = createToolRegistry([createTraceTool()]);
    const results = await registry.executeBatch([
      call('double', '{"value":5}', 'ok'),
      call('nope', '{}', 'bad'),
    ]);
    expect(results[0].ok).toBe(true);
    expect(results[1].ok).toBe(false);
    expect(results[1].output).toContain('未注册');
  });
});
