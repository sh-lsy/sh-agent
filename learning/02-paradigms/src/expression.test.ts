import { describe, expect, it } from 'vitest';
import { evaluateExpression } from './expression.js';

describe('evaluateExpression：合法表达式', () => {
  it('四则运算与优先级', () => {
    expect(evaluateExpression('24 * 365 + 10')).toBe(8770);
    expect(evaluateExpression('2 + 3 * 4')).toBe(14);
    expect(evaluateExpression('(2 + 3) * 4')).toBe(20);
    expect(evaluateExpression('10 / 4')).toBe(2.5);
  });

  it('一元符号与小数', () => {
    expect(evaluateExpression('-5 + 3')).toBe(-2);
    expect(evaluateExpression('-(2 + 3)')).toBe(-5);
    expect(evaluateExpression(' 3.5 * 2 ')).toBe(7);
    expect(evaluateExpression('.5 + 1')).toBe(1.5);
  });

  it('乘方右结合', () => {
    expect(evaluateExpression('2 ^ 3 ^ 2')).toBe(512);
    expect(evaluateExpression('-2 ^ 2')).toBe(-4);
  });
});

describe('evaluateExpression：非法输入必须抛出可读错误', () => {
  it.each([
    ['', '表达式为空'],
    ['1 / 0', '除数为零'],
    ['2 +', '意外结束'],
    ['(1 + 2', '缺少右括号'],
    ['1..2', '非法数字'],
    ['abc', '非法字符'],
    ['1e5', '非法字符'],
    ['1 + 2)', '多余内容'],
  ])('输入 %j 抛出包含 "%s" 的错误', (input, fragment) => {
    expect(() => evaluateExpression(input)).toThrow(fragment);
  });

  it('拒绝超长输入', () => {
    expect(() => evaluateExpression('1+'.repeat(200))).toThrow('过长');
  });

  it('拒绝非有限结果', () => {
    expect(() => evaluateExpression('9 ^ 999')).toThrow('有限数值');
  });
});