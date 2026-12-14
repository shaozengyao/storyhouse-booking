/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** API 基地址，默认 /api（开发环境由 Vite 代理到 NestJS） */
  readonly VITE_API_BASE_URL?: string;
  readonly VITE_APP_TITLE?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

declare module '*.vue' {
  import type { DefineComponent } from 'vue';
  const component: DefineComponent<Record<string, unknown>, Record<string, unknown>, unknown>;
  export default component;
}
