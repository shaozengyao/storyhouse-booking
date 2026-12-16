<script setup lang="ts">
import { computed } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { Lock } from '@element-plus/icons-vue';
import { usePlatformAuthStore } from '@/stores/platform-auth';

const route = useRoute();
const router = useRouter();
const auth = usePlatformAuthStore();

const from = computed(() => (typeof route.query.from === 'string' ? route.query.from : ''));

function back(): void {
  void router.replace({ name: 'platform-overview' });
}

async function switchAccount(): Promise<void> {
  auth.clearSession();
  await router.replace({ name: 'platform-login' });
}
</script>

<template>
  <div class="page forbidden">
    <div class="forbidden-card">
      <el-icon class="lock"><Lock /></el-icon>
      <div class="code">403</div>
      <div class="title">无权限访问该模块</div>
      <p class="text">
        当前平台账号缺少访问该页面所需的权限码，或该入口不属于当前角色。
        如需开通，请联系平台超管调整 ops_role_permission。
      </p>
      <div v-if="from" class="path mono">{{ from }}</div>
      <div class="actions">
        <el-button type="primary" size="small" @click="back">返回运营概览</el-button>
        <el-button size="small" @click="switchAccount">切换平台账号</el-button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.forbidden {
  display: grid;
  min-height: calc(100vh - 52px - 56px);
  place-items: center;
}

.forbidden-card {
  width: 100%;
  max-width: 420px;
  padding: 26px 24px 22px;
  background: var(--panel);
  border: 1px solid var(--line);
  border-radius: 12px;
  text-align: center;
}

.lock {
  color: var(--amber);
  font-size: 24px;
}

.code {
  margin-top: 4px;
  color: var(--faint);
  font-size: 11px;
  letter-spacing: 2px;
}

.title {
  margin-top: 2px;
  font-size: 17px;
  font-weight: 700;
}

.text {
  margin: 8px 0 12px;
  color: var(--muted);
  font-size: 12px;
  line-height: 1.75;
}

.path {
  margin-bottom: 14px;
  padding: 5px 8px;
  border: 1px dashed var(--line);
  border-radius: 6px;
  color: var(--faint);
  font-size: 10.5px;
  word-break: break-all;
}

.actions {
  display: flex;
  justify-content: center;
  gap: 8px;
}
</style>
