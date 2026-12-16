<script setup lang="ts">
import { computed } from 'vue';
import { useRoute } from 'vue-router';

const route = useRoute();

const title = computed(() => route.meta.title ?? '功能页面');
const summary = computed(() => route.meta.summary ?? '');
const prd = computed(() => route.meta.prd ?? '');
</script>

<template>
  <div class="page">
    <div class="page-head">
      <div>
        <h1 class="page-title">{{ title }}</h1>
        <p class="page-sub">{{ summary }}</p>
      </div>
      <el-tag v-if="prd" size="small" type="info" effect="plain">PRD {{ prd }}</el-tag>
    </div>

    <div class="placeholder">
      <div class="mark">Skeleton</div>
      <p>路由、布局与登录守卫已就绪，业务逻辑与接口按迭代计划实现。</p>
      <p class="muted small">接口契约见架构文档；数据库表结构由数据库管理员维护。</p>
    </div>
  </div>
</template>

<style scoped>
.page-head {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 12px;
}

.page-title {
  font-size: 19px;
  font-weight: 700;
  letter-spacing: -0.2px;
}

.page-sub {
  margin-top: 2px;
  color: var(--muted);
  font-size: 12px;
}

.placeholder {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  padding: 52px 20px;
  border: 1px dashed var(--line);
  border-radius: var(--r-btn);
  background: var(--panel-2);
  text-align: center;
}

.mark {
  padding: 2px 9px;
  border: 1px solid var(--brand-line);
  border-radius: 99px;
  background: var(--panel-2);
  color: var(--brand);
  font-size: 10px;
  letter-spacing: 0.8px;
  text-transform: uppercase;
}

.placeholder p {
  color: var(--ink-2);
  font-size: 12px;
}

.small {
  font-size: 11px;
}
</style>
