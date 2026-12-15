import { defineConfig } from 'vite';
import uni from '@dcloudio/vite-plugin-uni';

export default defineConfig({
  plugins: [uni()],
  optimizeDeps: {
    // 工作区包按源码热更新，避免新增 API 后仍命中旧的预构建缓存
    exclude: ['@storyhouse/api-client', '@storyhouse/types', '@storyhouse/design-tokens'],
  },
  server: {
    host: '0.0.0.0',
    port: 5174,
    proxy: {
      '/api': {
        target: process.env.MINI_PROXY_TARGET ?? 'http://127.0.0.1:3000',
        changeOrigin: true,
      },
    },
  },
});
