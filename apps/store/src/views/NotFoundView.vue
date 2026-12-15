<script setup lang="ts">
import { useRouter } from 'vue-router';

const router = useRouter();
</script>

<template>
  <div class="not-found">
    <div class="code mono">404</div>
    <p>页面不存在或已被移动。</p>
    <el-button type="primary" @click="router.replace({ name: 'dashboard' })">回到工作台</el-button>
  </div>
</template>

<style scoped>
.not-found {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12px;
  min-height: 100vh;
  background: var(--sh-bg);
  color: var(--sh-muted);
  font-size: 13px;
}

.code {
  color: var(--sh-text);
  font-size: 44px;
  font-weight: 700;
  letter-spacing: -1px;
}
</style>
