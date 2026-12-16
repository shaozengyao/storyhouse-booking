/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** API 基地址，默认 /api（开发环境由 Vite 代理到 NestJS） */
  readonly VITE_API_BASE_URL?: string;
  readonly VITE_APP_TITLE?: string;
  /** V1.1 功能开关：今日可约入口 */
  readonly VITE_FEATURE_DAILY_OFFERS?: string;
  /** 演示模式：仅本地演示为 true，生产默认关闭 */
  readonly VITE_DEMO_MODE?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

/** 构建期常量：true 时打包演示支付模块，生产固定 false（可被 tree-shaking 移除） */
declare const __DEMO_MODE__: boolean;

declare module '*.vue' {
  import type { DefineComponent } from 'vue';
  const component: DefineComponent<Record<string, unknown>, Record<string, unknown>, unknown>;
  export default component;
}
