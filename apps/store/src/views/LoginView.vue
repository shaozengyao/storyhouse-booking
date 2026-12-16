<script setup lang="ts">
import { computed, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage } from 'element-plus';
import { useAuthStore } from '@/stores/auth';
import { useShopStore } from '@/stores/shop';
import { DEMO_ACCOUNTS, DEMO_CODE } from '@/utils/demo-login';
import { DEMO_MODE } from '@/utils/features';

const route = useRoute();
const router = useRouter();
const auth = useAuthStore();
const shopStore = useShopStore();

const accountType = ref<'STAFF' | 'PLAYER'>('STAFF');
const phone = ref(DEMO_MODE ? DEMO_ACCOUNTS[0]?.phone ?? '' : '');
const code = ref(DEMO_CODE);
const loading = ref(false);

const canSubmit = computed(() => /^1[3-9]\d{9}$/.test(phone.value) && code.value.length >= 4);

function switchType(type: 'STAFF' | 'PLAYER'): void {
  accountType.value = type;
  if (!DEMO_MODE) {
    phone.value = '';
    code.value = '';
    return;
  }
  phone.value = type === 'PLAYER' ? demoPhone('PLAYER') : demoPhone('STAFF');
  code.value = DEMO_CODE;
}

function demoPhone(type: 'STAFF' | 'PLAYER'): string {
  return DEMO_ACCOUNTS.find((account) => account.type === type)?.phone ?? '';
}

function fillDemo(account: (typeof DEMO_ACCOUNTS)[number]): void {
  accountType.value = account.type;
  phone.value = account.phone;
  code.value = DEMO_CODE;
}

async function submit(): Promise<void> {
  if (!canSubmit.value) {
    ElMessage.warning('请输入正确的手机号与验证码');
    return;
  }

  loading.value = true;
  try {
    const user = await auth.login({
      phone: phone.value,
      code: code.value,
      accountType: accountType.value,
    });
    await shopStore.ensureLoaded();
    ElMessage.success(`欢迎，${user.name}`);

    const redirect = typeof route.query.redirect === 'string' ? route.query.redirect : '';
    if (user.roles.length === 1 && user.roles[0] === 'PLAYER') {
      await router.replace(redirect.startsWith('/m') ? redirect : { name: 'm-home' });
      return;
    }
    await router.replace(redirect || { name: 'dashboard' });
  } catch {
    // 错误提示由 HTTP 拦截器统一处理
  } finally {
    loading.value = false;
  }
}
</script>

<template>
  <div class="login-page">
    <div class="login-card">
      <div class="brand-line">
        <span class="logo">S</span>
        <div>
          <div class="brand-name">StoryHouse</div>
          <div class="brand-sub">沉浸式场馆档期预约与协作平台</div>
        </div>
      </div>

      <div class="type-switch">
        <button
          class="type-item"
          :class="{ on: accountType === 'STAFF' }"
          @click="switchType('STAFF')"
        >
          门店员工
        </button>
        <button
          class="type-item"
          :class="{ on: accountType === 'PLAYER' }"
          @click="switchType('PLAYER')"
        >
          玩家
        </button>
      </div>

      <el-form label-position="top" @submit.prevent="submit">
        <el-form-item label="手机号">
          <el-input v-model="phone" maxlength="11" placeholder="请输入手机号" />
        </el-form-item>
        <el-form-item label="验证码">
          <div class="code-row">
            <el-input v-model="code" maxlength="6" placeholder="请输入验证码" />
            <span v-if="DEMO_MODE" class="code-hint">占位验证码 {{ DEMO_CODE }}</span>
          </div>
        </el-form-item>
        <el-button type="primary" class="submit" :loading="loading" @click="submit">
          登录
        </el-button>
      </el-form>

      <div v-if="DEMO_MODE" class="accounts">
        <div class="accounts-title">测试账号</div>
        <div class="account-list">
          <button
            v-for="account in DEMO_ACCOUNTS"
            :key="account.phone"
            class="account"
            @click="fillDemo(account)"
          >
            {{ account.label }} {{ account.phone }}
          </button>
        </div>
      </div>

      <p v-if="DEMO_MODE" class="foot">
        V1 登录为占位实现：固定验证码 + JWT，正式接入短信 / 微信授权后替换校验逻辑。
      </p>
    </div>
  </div>
</template>

<style scoped>
.login-page {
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
  margin-bottom: 18px;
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

.type-switch {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 4px;
  margin-bottom: 16px;
  padding: 3px;
  border-radius: 9px;
  background: var(--panel-2);
}

.type-item {
  padding: 6px 0;
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: var(--muted);
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}

.type-item.on {
  background: var(--brand-tint);
  color: var(--brand);
  box-shadow: inset 0 0 0 1px var(--brand-line);
}

.code-row {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
}

.code-hint {
  flex-shrink: 0;
  color: var(--muted);
  font-size: 11px;
}

.submit {
  width: 100%;
  margin-top: 4px;
}

.accounts {
  margin-top: 18px;
  padding-top: 14px;
  border-top: 1px dashed var(--line);
}

.accounts-title {
  margin-bottom: 8px;
  color: var(--muted);
  font-size: 11px;
}

.account-list {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.account {
  padding: 3px 8px;
  border: 1px solid var(--line);
  border-radius: 99px;
  background: var(--panel-2);
  color: var(--ink-2);
  font-size: 11px;
  cursor: pointer;
}

.account:hover {
  border-color: var(--brand-line);
  color: var(--brand);
}

.foot {
  margin-top: 14px;
  color: var(--muted);
  font-size: 10.5px;
  line-height: 1.6;
}
</style>
