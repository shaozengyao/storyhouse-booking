import { computed, ref } from 'vue';
import { defineStore } from 'pinia';
import { platformAuthApi } from '@/api/platform-auth';
import {
  clearPlatformToken,
  getPlatformToken,
  setPlatformToken,
} from '@/api/platform-http';
import { PLATFORM_ROLE_LABELS, type PlatformLoginPayload, type PlatformUser } from '@/types/platform';

export const usePlatformAuthStore = defineStore('platform-auth', () => {
  const token = ref(getPlatformToken());
  const user = ref<PlatformUser | null>(null);
  const loading = ref(false);

  const isLoggedIn = computed(() => Boolean(token.value));
  const permissions = computed<string[]>(() => user.value?.permissions ?? []);
  const roleLabel = computed(() =>
    user.value ? PLATFORM_ROLE_LABELS[user.value.platformRole] ?? user.value.platformRole : '',
  );

  function hasPermission(code: string): boolean {
    return permissions.value.includes(code);
  }

  async function login(payload: PlatformLoginPayload): Promise<PlatformUser> {
    loading.value = true;
    try {
      const result = await platformAuthApi.login(payload);
      token.value = result.accessToken;
      user.value = result.user;
      setPlatformToken(result.accessToken);
      return result.user;
    } finally {
      loading.value = false;
    }
  }

  async function fetchMe(): Promise<PlatformUser | null> {
    if (!token.value) {
      return null;
    }
    const profile = await platformAuthApi.me();
    user.value = profile;
    return profile;
  }

  /** 仅清理本地状态（路由守卫捕获 401 后调用，避免再次请求） */
  function clearSession(): void {
    token.value = '';
    user.value = null;
    clearPlatformToken();
  }

  async function logout(): Promise<void> {
    try {
      await platformAuthApi.logout();
    } catch {
      // 无状态退出：服务端不可达也要清本地
    } finally {
      clearSession();
    }
  }

  return {
    token,
    user,
    loading,
    isLoggedIn,
    permissions,
    roleLabel,
    hasPermission,
    login,
    fetchMe,
    clearSession,
    logout,
  };
});
