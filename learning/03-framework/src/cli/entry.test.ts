import { describe, expect, it } from 'vitest';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isDirectRun } from './entry.js';

const selfUrl = pathToFileURL(fileURLToPath(new URL('./entry.ts', import.meta.url))).href;

describe('isDirectRun：CLI 入口判定', () => {
  it('argv[1] 指向当前模块时视为直接运行', () => {
    expect(isDirectRun(fileURLToPath(selfUrl), selfUrl)).toBe(true);
  });

  it('Windows 盘符大小写与反斜杠差异不影响判定', () => {
    const winPath = fileURLToPath(selfUrl).replace(/\//g, '\\');
    const upper = winPath.replace(/^([a-zA-Z]):/, (_m, drive: string) => `${drive.toUpperCase()}:`);
    expect(isDirectRun(upper, selfUrl)).toBe(true);
  });

  it('被其它进程（如 vitest）import 时不应触发演示', () => {
    expect(isDirectRun('C:\\Program Files\\nodejs\\node_modules\\vitest\\vitest.mjs', selfUrl)).toBe(false);
  });

  it('缺少 argv[1] 或模块不是 file URL 时返回 false', () => {
    expect(isDirectRun(undefined, selfUrl)).toBe(false);
    expect(isDirectRun(fileURLToPath(selfUrl), 'data:text/javascript,')).toBe(false);
  });
});
