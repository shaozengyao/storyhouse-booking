import { computed, ref } from 'vue';
import { defineStore } from 'pinia';
import { authApi } from '@/api/auth';
import { clearStoredToken, getStoredToken, setStoredToken } from '@/api/http';
import type { AuthUser, LoginPayload } from '@/types/api';

export const useAuthStore = defineStore('auth', () => {
  const token = ref(getStoredToken());
  const user = ref<AuthUser | null>(null);
  const loading = ref(false);
  const isLoggedIn = computed(() => Boolean(token.value));
  const isPlayer = computed(
    () => Boolean(user.value) && user.value!.roles.length === 1 && user.value!.roles[0] === 'PLAYER',
  );

  async function login(payload: LoginPayload): Promise<AuthUser> {
    loading.value = true;
    try {
      const result = await authApi.login(payload);
      token.value = result.accessToken;
      user.value = result.user;
      setStoredToken(result.accessToken);
      return result.user;
    } finally {
      loading.value = false;
    }
  }

  async function fetchMe(): Promise<AuthUser | null> {
    if (!token.value) {
      return null;
    }

    const profile = await authApi.me();
    user.value = profile;
    return profile;
  }

  function logout(): void {
    token.value = '';
    user.value = null;
    clearStoredToken();
  }

  return { token, user, loading, isLoggedIn, isPlayer, login, fetchMe, logout };
});
