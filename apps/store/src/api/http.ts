import axios, { AxiosError, AxiosRequestConfig } from 'axios';
import { ElMessage } from 'element-plus';
import type { ApiResponse } from '@/types/api';

const TOKEN_KEY = 'storyhouse_access_token';

export function getStoredToken(): string {
  return localStorage.getItem(TOKEN_KEY) ?? '';
}

export function setStoredToken(token: string): void {
  localStorage.setItem(TOKEN_KEY, token);
}

export function clearStoredToken(): void {
  localStorage.removeItem(TOKEN_KEY);
}

const client = axios.create({
  baseURL: import.meta.env.VITE_API_BASE_URL || '/api',
  timeout: 15000,
});

client.interceptors.request.use((config) => {
  const token = getStoredToken();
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
    const silent = error.config?.headers?.['X-Silent-Error'] === '1';
    const message =
      body?.message ??
      (status ? '请求失败，请稍后重试' : '网络连接异常，请检查网络后重试');

    if (status === 401) {
      clearStoredToken();
      const { pathname, search } = window.location;
      if (pathname !== '/login') {
        window.location.replace(`/login?redirect=${encodeURIComponent(pathname + search)}`);
      }
    }

    if (!silent) {
      ElMessage.error(body?.traceId ? `${message}（traceId: ${body.traceId}）` : message);
    }
    return Promise.reject(error);
  },
);

async function request<T>(config: AxiosRequestConfig): Promise<T> {
  const response = await client.request<ApiResponse<T>>(config);
  const body = response.data;

  if (body.code !== 0) {
    ElMessage.error(body.message || '请求失败，请稍后重试');
    throw new Error(body.message);
  }

  return body.data as T;
}

export const http = {
  get: <T>(url: string, params?: Record<string, unknown>, silent = false): Promise<T> =>
    request<T>({ method: 'GET', url, params, headers: silent ? { 'X-Silent-Error': '1' } : undefined }),
  post: <T>(
    url: string,
    data?: unknown,
    headers?: Record<string, string>,
  ): Promise<T> => request<T>({ method: 'POST', url, data, headers }),
  postSilent: <T>(
    url: string,
    data?: unknown,
    headers?: Record<string, string>,
  ): Promise<T> =>
    request<T>({
      method: 'POST',
      url,
      data,
      headers: { ...(headers ?? {}), 'X-Silent-Error': '1' },
    }),
};
