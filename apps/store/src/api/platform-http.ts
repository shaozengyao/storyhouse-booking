import axios, { AxiosError, AxiosRequestConfig } from 'axios';
import { ElMessage } from 'element-plus';
import type { ApiResponse } from '@/types/api';

/** 平台令牌独立存储，避免与门店端 / 玩家端 token 互相覆盖 */
const PLATFORM_TOKEN_KEY = 'storyhouse_platform_token';
const LOGIN_PATH = '/platform/login';
const FORBIDDEN_PATH = '/platform/403';

export function getPlatformToken(): string {
  return localStorage.getItem(PLATFORM_TOKEN_KEY) ?? '';
}

export function setPlatformToken(token: string): void {
  localStorage.setItem(PLATFORM_TOKEN_KEY, token);
}

export function clearPlatformToken(): void {
  localStorage.removeItem(PLATFORM_TOKEN_KEY);
}

const client = axios.create({
  baseURL: import.meta.env.VITE_API_BASE_URL || '/api',
  timeout: 15000,
});

client.interceptors.request.use((config) => {
  const token = getPlatformToken();
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

client.interceptors.response.use(
  (response) => response,
  (error: AxiosError<ApiResponse<unknown>>) => {
    const status = error.response?.status;
    const body = error.response?.data;
    const config = error.config as AxiosRequestConfig & {
      platformSilent?: boolean;
      platformNoRedirect?: boolean;
    };
    const message =
      body?.message ?? (status ? '请求失败，请稍后重试' : '网络连接异常，请检查网络后重试');

    if (status === 401) {
      clearPlatformToken();
      if (window.location.pathname !== LOGIN_PATH) {
        window.location.replace(
          `${LOGIN_PATH}?redirect=${encodeURIComponent(window.location.pathname + window.location.search)}`,
        );
      }
    }

    if (status === 403 && !config?.platformNoRedirect) {
      if (window.location.pathname !== FORBIDDEN_PATH) {
        window.location.replace(FORBIDDEN_PATH);
      }
    }

    if (!config?.platformSilent) {
      ElMessage.error(message);
    }
    return Promise.reject(error);
  },
);

interface PlatformRequestOptions {
  silent?: boolean;
  noRedirect?: boolean;
  /** 写接口幂等键等自定义头 */
  headers?: Record<string, string>;
}

async function request<T>(
  config: AxiosRequestConfig,
  options: PlatformRequestOptions = {},
): Promise<T> {
  const response = await client.request<ApiResponse<T>>({
    ...config,
    headers: { ...(config.headers ?? {}), ...(options.headers ?? {}) },
    // 自定义标记供拦截器读取
    platformSilent: options.silent,
    platformNoRedirect: options.noRedirect,
  } as AxiosRequestConfig);

  if (response.status === 204 || !response.data) {
    return undefined as T;
  }

  const body = response.data;
  if (body.code !== 0) {
    if (!options.silent) {
      ElMessage.error(body.message || '请求失败，请稍后重试');
    }
    throw new Error(body.message);
  }

  return body.data as T;
}

export const platformHttp = {
  get: <T>(
    url: string,
    params?: Record<string, unknown>,
    options?: PlatformRequestOptions,
  ): Promise<T> => request<T>({ method: 'GET', url, params }, options),
  post: <T>(url: string, data?: unknown, options?: PlatformRequestOptions): Promise<T> =>
    request<T>({ method: 'POST', url, data }, options),
};

/** 写操作幂等键：同一次提交重试复用同一个 key（brief §2 统一交互） */
export function newIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}
