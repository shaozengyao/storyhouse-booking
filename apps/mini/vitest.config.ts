import { defineConfig } from 'vitest/config';

// 单测只覆盖纯 TS 工具函数，不加载 uni-app 编译插件
export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.spec.ts'],
  },
});
