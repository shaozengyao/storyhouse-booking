import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';
import uni from '@dcloudio/vite-plugin-uni';

// B3-3c：构建期写入客户端版本号（默认取 apps/mini/package.json version，可用环境变量覆盖）
const miniPkg = JSON.parse(
  readFileSync(new URL('./package.json', import.meta.url), 'utf8'),
) as { version: string };
const clientVersion =
  process.env.VITE_MINI_CLIENT_VERSION || process.env.MINI_CLIENT_VERSION || miniPkg.version;

export default defineConfig({
  plugins: [uni()],
  define: {
    __MINI_CLIENT_VERSION__: JSON.stringify(clientVersion),
  },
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
