<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { Refresh } from '@element-plus/icons-vue';
import { healthApi } from '@/api/health';
import type { HealthResult } from '@/types/api';

const health = ref<HealthResult | null>(null);
const healthError = ref('');
const healthLoading = ref(false);

const today = new Date().toLocaleDateString('zh-CN', {
  month: 'long',
  day: 'numeric',
  weekday: 'long',
});

const kpis = [
  { label: '今日场次', value: '—', foot: '待接入排期数据' },
  { label: '待处理', value: '—', foot: '待成局 / 待派单 / 待复位' },
  { label: '上座率', value: '—', foot: '实际到场 / 可售容量' },
  { label: '拼场成功率', value: '—', foot: '成局拼场 / 发起拼场' },
];

const apiTagType = computed(() => {
  if (!health.value) {
    return healthError.value ? 'danger' : 'info';
  }
  return health.value.status === 'ok' ? 'success' : 'warning';
});

const apiLabel = computed(() => {
  if (healthError.value) {
    return '不可达';
  }
  if (!health.value) {
    return '检测中';
  }
  return health.value.status === 'ok' ? '运行中' : '降级运行';
});

const dbLabel = computed(() => {
  const status = health.value?.db.status;
  if (!status) {
    return '—';
  }
  return { up: '已连接', skipped: '未启用', down: '连接异常' }[status];
});

const dbTagType = computed(() => {
  const status = health.value?.db.status;
  if (status === 'up') {
    return 'success';
  }
  if (status === 'down') {
    return 'danger';
  }
  return 'info';
});

async function loadHealth(): Promise<void> {
  healthLoading.value = true;
  healthError.value = '';
  try {
    health.value = await healthApi.check();
  } catch {
    healthError.value = '请求健康检查失败';
    health.value = null;
  } finally {
    healthLoading.value = false;
  }
}

onMounted(loadHealth);
</script>

<template>
  <div class="page">
    <div class="page-head">
      <div>
        <h1 class="page-title">工作台</h1>
        <p class="page-sub">{{ today }} · 今天要做什么、哪里有问题</p>
      </div>
      <el-button :icon="Refresh" :loading="healthLoading" @click="loadHealth">刷新状态</el-button>
    </div>

    <div class="kpi-grid">
      <div v-for="item in kpis" :key="item.label" class="kpi">
        <div class="kpi-label">{{ item.label }}</div>
        <div class="kpi-value">{{ item.value }}</div>
        <div class="kpi-foot">{{ item.foot }}</div>
      </div>
    </div>

    <div class="panel-grid">
      <section class="card">
        <header class="card-head">
          <h2>服务状态</h2>
          <el-tag :type="apiTagType" size="small">{{ apiLabel }}</el-tag>
        </header>

        <dl class="status-list">
          <div class="status-row">
            <dt>接口服务</dt>
            <dd class="mono">{{ health?.service ?? '—' }}</dd>
          </div>
          <div class="status-row">
            <dt>版本 / 环境</dt>
            <dd class="mono">
              {{ health?.version ?? '—' }} / {{ health?.env ?? '—' }}
            </dd>
          </div>
          <div class="status-row">
            <dt>数据库</dt>
            <dd>
              <el-tag :type="dbTagType" size="small" effect="plain">{{ dbLabel }}</el-tag>
              <span v-if="health?.db.status === 'up'" class="muted small">
                {{ health.db.latencyMs }}ms
              </span>
            </dd>
          </div>
          <div class="status-row">
            <dt>运行时长</dt>
            <dd class="mono">{{ health ? `${health.uptimeSec}s` : '—' }}</dd>
          </div>
          <div class="status-row">
            <dt>探测时间</dt>
            <dd class="mono">{{ health ? new Date(health.time).toLocaleTimeString('zh-CN') : '—' }}</dd>
          </div>
        </dl>

        <p v-if="healthError" class="hint danger">
          {{ healthError }}：请确认后端已启动（默认 http://127.0.0.1:3000）。
        </p>
        <p v-else-if="health?.db.status === 'skipped'" class="hint">
          当前未连接 MySQL（DB_ENABLED=false），业务数据相关能力在接入数据库后可用。
        </p>
      </section>

      <section class="card">
        <header class="card-head">
          <h2>骨架范围</h2>
          <span class="muted small">V1 技术搭建</span>
        </header>
        <ul class="scope">
          <li><b>已就绪</b>登录占位、路由守卫、统一响应与异常、traceId、健康检查</li>
          <li><b>已就绪</b>门店端布局、设计令牌、Element Plus 主题、HTTP 封装</li>
          <li><b>待实现</b>主题 / 场地 / 人员配置、排期与冲突校验</li>
          <li><b>待实现</b>订单与拼场、派单、现场检查、数据看板</li>
        </ul>
        <p class="hint">
          数据库表结构与 DDL 由数据库管理员维护，前端与接口层不自行建表。
        </p>
      </section>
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
  color: var(--sh-muted);
  font-size: 12px;
}

.kpi-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 12px;
  margin-bottom: 12px;
}

.kpi {
  padding: 11px 12px;
  background: #fff;
  border: 1px solid var(--sh-line);
  border-radius: var(--sh-radius);
}

.kpi-label {
  color: var(--sh-muted);
  font-size: 11px;
}

.kpi-value {
  margin-top: 2px;
  font-size: 24px;
  font-weight: 700;
  letter-spacing: -0.5px;
  line-height: 1.2;
}

.kpi-foot {
  margin-top: 3px;
  color: var(--sh-muted);
  font-size: 11px;
}

.panel-grid {
  display: grid;
  grid-template-columns: minmax(0, 1.15fr) minmax(0, 1fr);
  gap: 12px;
}

.card {
  padding: 12px;
  background: #fff;
  border: 1px solid var(--sh-line);
  border-radius: var(--sh-radius);
}

.card-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding-bottom: 8px;
  border-bottom: 1px solid var(--sh-line-2);
}

.card-head h2 {
  font-size: 13px;
  font-weight: 600;
}

.status-list {
  margin: 4px 0 0;
}

.status-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 7px 0;
  border-bottom: 1px solid var(--sh-line-2);
}

.status-row:last-child {
  border-bottom: none;
}

.status-row dt {
  color: var(--sh-muted);
  font-size: 11.5px;
}

.status-row dd {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 0;
  font-size: 12px;
}

.small {
  font-size: 11px;
}

.scope {
  display: flex;
  flex-direction: column;
  gap: 7px;
  margin: 10px 0 0;
  padding: 0;
  list-style: none;
  font-size: 12px;
  line-height: 1.6;
}

.scope li {
  position: relative;
  padding-left: 12px;
}

.scope li::before {
  position: absolute;
  top: 8px;
  left: 0;
  width: 4px;
  height: 4px;
  border-radius: 50%;
  background: var(--sh-primary);
  content: '';
}

.scope b {
  margin-right: 6px;
  color: var(--sh-primary);
  font-weight: 600;
}

.hint {
  margin-top: 10px;
  padding: 8px 10px;
  border: 1px solid #d6ebe6;
  border-radius: 7px;
  background: var(--sh-soft-2);
  color: #315e58;
  font-size: 11.5px;
  line-height: 1.6;
}

.hint.danger {
  border-color: #fecaca;
  background: var(--sh-red-bg);
  color: #8b1e1e;
}

@media (max-width: 1080px) {
  .kpi-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .panel-grid {
    grid-template-columns: 1fr;
  }
}
</style>
