<script setup lang="ts">
import { computed, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage } from 'element-plus';
import { usePlatformAuthStore } from '@/stores/platform-auth';

const route = useRoute();
const router = useRouter();
const auth = usePlatformAuthStore();

const phone = ref('');
const password = ref('');
const error = ref('');
const loading = ref(false);

const canSubmit = computed(
  () => /^1[3-9]\d{9}$/.test(phone.value) && password.value.length >= 6,
);

async function submit(): Promise<void> {
  error.value = '';
  if (!canSubmit.value) {
    error.value = '请输入正确的手机号与密码（密码至少 6 位）';
    return;
  }

  loading.value = true;
  try {
    const user = await auth.login({ phone: phone.value, password: password.value });
    ElMessage.success(`欢迎，${user.name}`);
    const redirect = typeof route.query.redirect === 'string' ? route.query.redirect : '';
    await router.replace(
      redirect.startsWith('/platform') ? redirect : { name: 'platform-overview' },
    );
  } catch {
    error.value = '手机号或密码不正确，或账号已被停用';
  } finally {
    loading.value = false;
  }
}
</script>

<template>
  <div class="platform-login">
    <div class="login-card">
      <div class="brand-line">
        <span class="logo">S</span>
        <div>
          <div class="brand-name">StoryHouse</div>
          <div class="brand-sub">平台运营端</div>
        </div>
        <span class="badge">内部系统</span>
      </div>

      <p class="intro">
        平台账号独立于门店账号，仅用于跨租户的运营、审核与工单处理。
      </p>

      <el-form label-position="top" @submit.prevent="submit">
        <el-form-item label="手机号">
          <el-input
            v-model="phone"
            maxlength="11"
            placeholder="请输入平台账号手机号"
            autocomplete="username"
          />
        </el-form-item>
        <el-form-item label="密码">
          <el-input
            v-model="password"
            type="password"
            show-password
            maxlength="64"
            placeholder="请输入密码"
            autocomplete="current-password"
            @keyup.enter="submit"
          />
        </el-form-item>

        <div v-if="error" class="error-bar">{{ error }}</div>

        <el-button type="primary" class="submit" :loading="loading" @click="submit">
          登录平台
        </el-button>
      </el-form>

      <div class="foot">
        <span>账号由平台超管初始化；忘记密码请联系运维重置。</span>
        <router-link :to="{ name: 'login' }" class="store-link">门店端登录</router-link>
      </div>
    </div>
  </div>
</template>

<style scoped>
.platform-login {
  display: grid;
  min-height: 100vh;
  place-items: center;
  padding: 24px;
  background:
    radial-gradient(900px 480px at 12% -10%, rgba(63, 209, 180, 0.16) 0%, transparent 60%),
    radial-gradient(700px 360px at 92% 110%, rgba(217, 182, 120, 0.08) 0%, transparent 55%),
    var(--bg);
}

.login-card {
  width: 100%;
  max-width: 380px;
  padding: 26px 26px 20px;
  background: var(--panel);
  border: 1px solid var(--line);
  border-radius: 14px;
  box-shadow: var(--shadow-2);
}

.brand-line {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-bottom: 12px;
}

.logo {
  display: grid;
  place-items: center;
  width: 34px;
  height: 34px;
  border-radius: 10px;
  background: linear-gradient(135deg, var(--brand), var(--brand-2));
  color: var(--on-brand);
  font-size: 16px;
  font-weight: 800;
}

.brand-name {
  font-size: 17px;
  font-weight: 700;
  letter-spacing: -0.2px;
}

.brand-sub {
  color: var(--muted);
  font-size: 11px;
}

.badge {
  margin-left: auto;
  padding: 2px 7px;
  border: 1px solid var(--gold-line);
  border-radius: 99px;
  background: var(--gold-tint);
  color: var(--gold);
  font-size: 10px;
  font-weight: 600;
}

.intro {
  margin-bottom: 16px;
  padding-bottom: 12px;
  border-bottom: 1px dashed var(--line);
  color: var(--muted);
  font-size: 11.5px;
  line-height: 1.7;
}

.error-bar {
  margin-bottom: 10px;
  padding: 7px 10px;
  border: 1px solid rgba(220, 90, 90, 0.35);
  border-radius: 7px;
  background: rgba(220, 90, 90, 0.08);
  color: var(--red);
  font-size: 11.5px;
}

.submit {
  width: 100%;
  margin-top: 4px;
}

.foot {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-top: 16px;
  padding-top: 12px;
  border-top: 1px dashed var(--line);
  color: var(--muted);
  font-size: 10.5px;
  line-height: 1.6;
}

.store-link {
  font-size: 11px;
}

@media (max-width: 375px) {
  .platform-login {
    padding: 14px;
  }

  .login-card {
    padding: 20px 16px 16px;
  }
}
</style>
