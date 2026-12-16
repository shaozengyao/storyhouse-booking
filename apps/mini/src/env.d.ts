/// <reference types="vite/client" />

declare module '*.vue' {
  import type { DefineComponent } from 'vue';
  const component: DefineComponent<Record<string, unknown>, Record<string, unknown>, unknown>;
  export default component;
}

interface ImportMetaEnv {
  readonly VITE_API_BASE_URL?: string;
  readonly VITE_MINI_PREVIEW_URL?: string;
  /** V1.1 功能开关：今日可约入口 */
  readonly VITE_FEATURE_DAILY_OFFERS?: string;
  /** 演示模式：仅本地演示为 true，生产默认关闭 */
  readonly VITE_DEMO_MODE?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
