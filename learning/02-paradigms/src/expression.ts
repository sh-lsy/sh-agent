/**
 * 安全数学表达式求值器（取代 Function() 动态执行）。
 *
 * 为什么手写：计算器的输入来自大模型，属于「不可信输入」。
 * Function()/eval 即使加了字符白名单，仍属于动态代码执行家族；
 * 手写解析器把表达式求值降级为纯数据计算——无执行能力、可单测、浏览器可运行。
 *
 * 文法（递归下降）：
 *   expression := term (('+' | '-') term)*
 *   term       := factor (('*' | '/') factor)*
 *   factor     := ('+' | '-') factor | power
 *   power      := atom ('^' factor)?     // 右结合：2^3^2 = 2^(3^2)
 *   atom       := number | '(' expression ')'
 */

/** 长度上限：防止恶意超长输入在解析器里烧 CPU */
const MAX_LENGTH = 200;

type Token = { kind: 'number'; value: number } | { kind: 'op'; value: string };

function tokenize(src: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (/[0-9.]/.test(ch)) {
      let j = i;
      while (j < src.length && /[0-9.]/.test(src[j])) j++;
      const raw = src.slice(i, j);
      if (!/^(?:\d+\.?\d*|\.\d+)$/.test(raw)) {
        throw new Error(`非法数字 "${raw}"`);
      }
      tokens.push({ kind: 'number', value: Number(raw) });
      i = j;
      continue;
    }
    if ('+-*/^()'.includes(ch)) {
      tokens.push({ kind: 'op', value: ch });
      i++;
      continue;
    }
    throw new Error(`非法字符 "${ch}"（仅支持数字与 + - * / ^ ( ) 和空格）`);
  }
  return tokens;
}

/**
 * 求值数学表达式字符串；任何非法输入都抛出带可读信息的 Error。
 * 调用方（defineTool.run）负责捕获并回灌给模型作为 Observation。
 */
export function evaluateExpression(input: string): number {
  const src = input.trim();
  if (!src) throw new Error('表达式为空');
  if (src.length > MAX_LENGTH) {
    throw new Error(`表达式过长（${src.length} 字符，上限 ${MAX_LENGTH}）`);
  }

  const tokens = tokenize(src);
  let pos = 0;

  const peek = (): Token | undefined => tokens[pos];
  const isOp = (v: string): boolean => {
    const t = peek();
    return t?.kind === 'op' && t.value === v;
  };
  const consumeOp = (v: string): boolean => {
    if (isOp(v)) {
      pos++;
      return true;
    }
    return false;
  };

  function parseExpression(): number {
    let value = parseTerm();
    for (;;) {
      if (consumeOp('+')) value += parseTerm();
      else if (consumeOp('-')) value -= parseTerm();
      else return value;
    }
  }

  function parseTerm(): number {
    let value = parseFactor();
    for (;;) {
      if (consumeOp('*')) {
        value *= parseFactor();
      } else if (consumeOp('/')) {
        const divisor = parseFactor();
        if (divisor === 0) throw new Error('除数为零');
        value /= divisor;
      } else {
        return value;
      }
    }
  }

  function parseFactor(): number {
    if (consumeOp('+')) return parseFactor();
    if (consumeOp('-')) return -parseFactor();
    return parsePower();
  }

  function parsePower(): number {
    const base = parseAtom();
    if (consumeOp('^')) return base ** parseFactor();
    return base;
  }

  function parseAtom(): number {
    const t = peek();
    if (!t) throw new Error('表达式意外结束（缺少数字或括号）');
    if (t.kind === 'number') {
      pos++;
      return t.value;
    }
    if (t.value === '(') {
      pos++;
      const value = parseExpression();
      if (!consumeOp(')')) throw new Error('缺少右括号 ")"');
      return value;
    }
    throw new Error(`意外的符号 "${t.value}"（此处需要数字或左括号）`);
  }

  const result = parseExpression();
  if (pos !== tokens.length) {
    throw new Error('表达式末尾有多余内容，请检查括号与运算符');
  }
  if (!Number.isFinite(result)) {
    throw new Error('计算结果不是有限数值（可能溢出）');
  }
  return result;
}