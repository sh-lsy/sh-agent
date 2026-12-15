import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/** 统一路径分隔符与盘符大小写，避免同一文件比较不相等（Windows 盘符常见大小写差异） */
function normalizePath(p: string): string {
  return p.replace(/\\/g, '/').replace(/^([a-zA-Z]):/, (_m, drive: string) => `${drive.toLowerCase()}:`).toLowerCase();
}

function safeRealpath(p: string): string {
  try {
    return realpathSync(p);
  } catch {
    return p;
  }
}

/**
 * 判断本模块是否被作为 CLI 直接执行。
 *
 * 用 realpath 比对而不是字符串相等：通过 pnpm 或软链接调用时，
 * argv[1] 与 import.meta.url 可能是同一文件的不同写法。
 * 单测在 vitest 里 import 本包时 argv[1] 指向 vitest 自身，因此不会误触发演示。
 */
export function isDirectRun(argv1: string | undefined = process.argv[1], moduleUrl: string = import.meta.url): boolean {
  if (!argv1) return false;
  if (!/^file:/i.test(moduleUrl)) return false;
  const entry = normalizePath(safeRealpath(argv1));
  const self = normalizePath(safeRealpath(fileURLToPath(moduleUrl)));
  return entry === self;
}
