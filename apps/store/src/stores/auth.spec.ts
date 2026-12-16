import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { authApi } from '@/api/auth';
import { clearStoredToken, setStoredToken } from '@/api/http';
import { useAuthStore } from './auth';
import type { LoginResult } from '@/types/api';

vi.mock('@/api/http', () => ({
  getStoredToken: vi.fn(() => ''),
  setStoredToken: vi.fn(),
  clearStoredToken: vi.fn(),
}));

vi.mock('@/api/auth', () => ({
  authApi: {
    login: vi.fn(),
    me: vi.fn(),
  },
}));

describe('useAuthStore', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
  });

  it('登录成功后保存 token 与用户信息', async () => {
    const result: LoginResult = {
      accessToken: 'token-123',
      tokenType: 'Bearer',
      expiresIn: 7200,
      user: {
        userId: 'user_demo_manager',
        name: '演示店长',
        phone: '13800000000',
        roles: ['SHOP_MANAGER'],
        shopIds: ['shop_001'],
      },
    };
    vi.mocked(authApi.login).mockResolvedValue(result);

    const store = useAuthStore();
    await store.login({ phone: '13800000000', code: '123456' });

    expect(store.isLoggedIn).toBe(true);
    expect(store.user?.name).toBe('演示店长');
    expect(setStoredToken).toHaveBeenCalledWith('token-123');
  });

  it('退出登录后清空本地状态与 token', () => {
    const store = useAuthStore();
    store.logout();

    expect(store.isLoggedIn).toBe(false);
    expect(store.user).toBeNull();
    expect(clearStoredToken).toHaveBeenCalled();
  });
});
