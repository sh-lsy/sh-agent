import { defineConfig } from 'vitest/config';
import { fileURLToPath, URL } from 'node:url';

/**
 * Vitest 配置：路径别名与 tsconfig.json / VitePress 保持同一口径。
 * 不配这份别名，离线单测就解析不了 @fundamentals/* 这类跨章节导入。
 */
const r = (p: string) => fileURLToPath(new URL(p, import.meta.url));

export default defineConfig({
  resolve: {
    alias: [
      { find: '@fundamentals', replacement: r('./learning/01-fundamentals/src') },
      { find: '@paradigms', replacement: r('./learning/02-paradigms/src') },
      { find: '@framework', replacement: r('./learning/03-framework/src') },
      { find: '@infra', replacement: r('./learning/04-infrastructure/src') },
      { find: '@apps', replacement: r('./learning/05-applications/src') },
      { find: '@', replacement: r('./learning') },
    ],
  },
  test: {
    environment: 'node',
    include: ['learning/**/*.test.ts'],
  },
});