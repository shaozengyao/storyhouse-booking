import { createApiClient, type ApiRequestOptions, type ApiTransport } from '@storyhouse/api-client';
import type { ApiEnvelope } from '@storyhouse/types';
import { ensureClientGate, handleClientGateError } from './client-version';

// H5 预览走 Vite 同源代理，远程预览也能访问；小程序构建使用可配置的完整域名。
let BASE_URL = 'http://127.0.0.1:3000/api';
// #ifdef H5
BASE_URL = '/api';
// #endif
if (import.meta.env.VITE_API_BASE_URL) {
  BASE_URL = import.meta.env.VITE_API_BASE_URL;
}
BASE_URL = BASE_URL.replace(/\/$/, '');
export const API_BASE_URL = BASE_URL;
const TOKEN_KEY = 'sh_mini_token';
const USER_NAME_KEY = 'sh_user_name';

function buildUrl(path: string, query?: ApiRequestOptions['query']): string {
  const pairs = Object.entries(query ?? {})
    .filter(([, value]) => value !== undefined && value !== '')
    .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`);
  return `${BASE_URL}${path}${pairs.length ? `?${pairs.join('&')}` : ''}`;
}

const transport: ApiTransport = async <T>(options: ApiRequestOptions) => {
  // B3-3c：启动首个业务请求前先校验客户端版本
  const gate = await ensureClientGate({
    platform: 'mini',
    baseUrl: BASE_URL,
    token: getToken(),
  });
  if (gate.blocked) {
    throw new Error(gate.message || '当前版本过低，请先更新小程序');
  }

  return new Promise<ApiEnvelope<T>>((resolve, reject) => {
    uni.request({
      url: buildUrl(options.path, options.query),
      method: options.method ?? 'GET',
      data: options.body as string | Record<string, unknown> | undefined,
      header: {
        'Content-Type': 'application/json',
        'x-client-platform': 'mini',
        'x-client-version': gate.clientVersion,
        ...(options.headers ?? {}),
      },
      timeout: 15000,
      success: (response) => {
        const envelope = response.data as ApiEnvelope<T>;
        if (response.statusCode >= 400 || !envelope || envelope.code !== 0) {
          if (envelope?.code === 40301) {
            handleClientGateError(envelope.code, envelope.data, 'mini');
          }
          // 保留业务 code / HTTP 状态：试装结果页按 code + 文案做失败映射
          const error = new Error(envelope?.message || `请求失败（${response.statusCode}）`) as Error & {
            code?: number;
            statusCode?: number;
          };
          error.code = envelope?.code;
          error.statusCode = response.statusCode;
          reject(error);
          return;
        }
        resolve(envelope);
      },
      fail: (error) => reject(new Error(error.errMsg || '网络连接异常，请稍后重试')),
    });
  });
};

export const api = createApiClient({
  transport,
  getToken: () => uni.getStorageSync(TOKEN_KEY) || undefined,
});

export function setToken(token: string): void {
  uni.setStorageSync(TOKEN_KEY, token);
}

export function getToken(): string {
  return uni.getStorageSync(TOKEN_KEY) || '';
}

/** 当前登录玩家昵称；未登录返回空串（分享卡回落「一位玩家」） */
export function getUserName(): string {
  return uni.getStorageSync(USER_NAME_KEY) || '';
}

export async function ensureLogin(): Promise<void> {
  if (getToken() && getUserName()) return;
  // 占位登录只接受受控 code（非生产）；真实接入后改为 wx.login + code2session
  const login = await api.miniLogin({ code: 'demo' });
  setToken(login.data.token);
  const name = login.data.user?.name;
  if (name) {
    uni.setStorageSync(USER_NAME_KEY, name);
  }
}
