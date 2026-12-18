<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { Refresh } from '@element-plus/icons-vue';
import { platformOpsApi } from '@/api/platform-auth';
import { usePlatformAuthStore } from '@/stores/platform-auth';
import type { PlatformOpsSummary, PlatformTenant } from '@/types/platform';
import { money } from '@/utils/format';
import { visiblePlatformMenu } from '@/utils/platform-menu';

const auth = usePlatformAuthStore();

const meError = ref('');
const refreshing = ref(false);

const tenants = ref<PlatformTenant[]>([]);
const tenantsLoading = ref(false);
const tenantsError = ref('');
const tenantsLoaded = ref(false);

const canReadTenants = computed(() => auth.hasPermission('ops.tenant.read'));
const canReadData = computed(() => auth.hasPermission('ops.data.view'));
const menuGroups = computed(() => visiblePlatformMenu(auth.permissions));

const dataSummary = ref<PlatformOpsSummary | null>(null);
const dataLoading = ref(false);
const dataError = ref('');

const lastLoginText = computed(() => {
  const value = auth.user?.lastLoginAt;
  if (!value) {
    return '首次登录';
  }
  return value.replace('T', ' ').slice(0, 16);
});

const phoneText = computed(() => {
  const phone = auth.user?.phone ?? '';
  return phone.length === 11 ? `${phone.slice(0, 3)}****${phone.slice(7)}` : phone;
});

function tenantStatusLabel(status: string): string {
  if (status === 'ACTIVE') return '启用';
  if (status === 'SUSPENDED') return '停用';
  return status;
}

async function loadMe(): Promise<void> {
  meError.value = '';
  refreshing.value = true;
  try {
    await auth.fetchMe();
  } catch {
    meError.value = '账号信息刷新失败，请重新登录或稍后重试';
  } finally {
    refreshing.value = false;
  }
}

async function loadTenants(): Promise<void> {
  if (!canReadTenants.value) {
    tenants.value = [];
    tenantsLoaded.value = true;
    return;
  }
  tenantsLoading.value = true;
  tenantsError.value = '';
  try {
    const result = await platformOpsApi.tenants();
    tenants.value = result.list;
  } catch {
    tenants.value = [];
    tenantsError.value = '租户列表加载失败';
  } finally {
    tenantsLoading.value = false;
    tenantsLoaded.value = true;
  }
}

async function loadSummary(): Promise<void> {
  if (!canReadData.value) {
    dataSummary.value = null;
    return;
  }
  dataLoading.value = true;
  dataError.value = '';
  try {
    dataSummary.value = await platformOpsApi.summary();
  } catch {
    dataSummary.value = null;
    dataError.value = '经营数据加载失败';
  } finally {
    dataLoading.value = false;
  }
}

function refresh(): void {
  void loadMe();
  void loadTenants();
  void loadSummary();
}

onMounted(() => {
  void loadTenants();
  void loadSummary();
});
</script>

<template>
  <div class="page">
    <div class="page-head">
      <div>
        <div class="page-title">运营概览</div>
        <div class="page-sub">平台身份、权限范围与租户上下文 · 业务模块已接入</div>
      </div>
      <el-button size="small" :icon="Refresh" :loading="refreshing" @click="refresh">刷新</el-button>
    </div>

    <div v-if="meError" class="state-bar">
      <span>{{ meError }}</span>
      <el-button size="small" text @click="loadMe">重试</el-button>
    </div>

    <div class="metric-grid">
      <div class="metric">
        <div class="metric-label">平台账号</div>
        <div class="metric-value name">{{ auth.user?.name ?? '—' }}</div>
        <div class="metric-foot">{{ phoneText }} · {{ auth.roleLabel }}</div>
      </div>
      <div class="metric">
        <div class="metric-label">权限码</div>
        <div class="metric-value">{{ auth.permissions.length }}</div>
        <div class="metric-foot">来自 ops_role_permission</div>
      </div>
      <div class="metric">
        <div class="metric-label">可查看租户</div>
        <div class="metric-value">
          <span v-if="!canReadTenants">—</span>
          <span v-else-if="tenantsError">—</span>
          <span v-else>{{ tenants.length }}</span>
        </div>
        <div class="metric-foot">最近登录 {{ lastLoginText }}</div>
      </div>
      <div class="metric">
        <div class="metric-label">账号状态</div>
        <div class="metric-value status">
          <span class="dot" />
          正常
        </div>
        <div class="metric-foot">
          {{ auth.user?.passwordExpired ? '密码已超 90 天，建议联系超管重置' : '密码在有效期内' }}
        </div>
      </div>
    </div>

    <div class="section">
      <div class="section-head">
        <h3>今日经营数据</h3>
        <span class="small muted">
          订单 / 核销 / 退款，口径与门店端看板一致 · 更新至
          {{ dataSummary?.updatedAt?.slice(11, 16) ?? '—' }}
        </span>
      </div>

      <div v-if="!canReadData" class="empty">
        当前角色没有「平台数据看板」权限，经营数据不展示。
      </div>
      <div v-else-if="dataError" class="state-bar">
        <span>{{ dataError }}</span>
        <el-button size="small" text @click="loadSummary">重试</el-button>
      </div>
      <div v-else-if="dataLoading && !dataSummary" class="empty">正在加载经营数据…</div>
      <template v-else>
        <div class="metric-grid">
          <div class="metric">
            <div class="metric-label">订单</div>
            <div class="metric-value">{{ dataSummary?.summary.orders ?? 0 }}</div>
            <div class="metric-foot">
              {{ dataSummary?.shopCount ?? 0 }} 家门店 · 完成
              {{ dataSummary?.summary.completedOrders ?? 0 }}
            </div>
          </div>
          <div class="metric">
            <div class="metric-label">核销</div>
            <div class="metric-value">{{ dataSummary?.summary.checkedInSeats ?? 0 }}</div>
            <div class="metric-foot">
              到店 {{ dataSummary?.summary.checkedInSeats ?? 0 }} 人 · 已核销
              {{ dataSummary?.summary.checkedInOrders ?? 0 }} 单
            </div>
          </div>
          <div class="metric">
            <div class="metric-label">退款</div>
            <div class="metric-value">{{ dataSummary?.summary.refundOrders ?? 0 }}</div>
            <div class="metric-foot">
              退款金额 {{ money(dataSummary?.summary.refundAmount ?? 0) }}
            </div>
          </div>
          <div class="metric">
            <div class="metric-label">实收</div>
            <div class="metric-value">{{ money(dataSummary?.summary.netRevenue ?? 0) }}</div>
            <div class="metric-foot">
              支付 {{ money(dataSummary?.summary.paidAmount ?? 0) }} − 退款
              {{ money(dataSummary?.summary.refundAmount ?? 0) }}
            </div>
          </div>
        </div>

        <div v-if="dataSummary?.shops.length" class="tenant-list">
          <div v-for="shop in dataSummary.shops" :key="shop.shopId" class="tenant-row">
            <div class="tenant-main">
              <span class="strong">{{ shop.shopName || `门店 ${shop.shopId}` }}</span>
              <span class="mono small muted">
                订单 {{ shop.orders }} · 核销 {{ shop.checkedInSeats }} 人 · 退款
                {{ shop.refundOrders }} 单 · 实收 {{ money(shop.netRevenue) }}
              </span>
            </div>
            <div class="tenant-meta">
              <span class="small muted">{{ shop.shopId }}</span>
            </div>
          </div>
        </div>
        <div v-else class="empty">当日暂无订单、核销与退款数据。</div>
      </template>
    </div>

    <div class="section">
      <div class="section-head">
        <h3>租户上下文</h3>
        <span class="small muted">全域跨店只读；写操作按权限码</span>
      </div>

      <div v-if="!canReadTenants" class="empty">
        当前角色没有「商户查看」权限，租户列表不展示。
      </div>
      <div v-else-if="tenantsError" class="state-bar">
        <span>{{ tenantsError }}</span>
        <el-button size="small" text @click="loadTenants">重试</el-button>
      </div>
      <div v-else-if="tenantsLoading" class="empty">正在加载租户…</div>
      <div v-else-if="!tenants.length" class="empty">
        暂无租户数据。V1 只有一个默认租户，开户 = 在默认租户下开门店。
      </div>
      <div v-else class="tenant-list">
        <div v-for="tenant in tenants" :key="tenant.id" class="tenant-row">
          <div class="tenant-main">
            <span class="strong">{{ tenant.name }}</span>
            <span class="mono small muted">{{ tenant.tenantNo }} · {{ tenant.code }}</span>
          </div>
          <div class="tenant-meta">
            <span class="small muted">{{ tenant.shopCount }} 家门店</span>
            <el-tag size="small" :type="tenant.status === 'ACTIVE' ? 'success' : 'info'">
              {{ tenantStatusLabel(tenant.status) }}
            </el-tag>
          </div>
        </div>
      </div>
    </div>

    <div class="section">
      <div class="section-head">
        <h3>可用模块</h3>
        <span class="small muted">仅显示当前权限码可见的入口</span>
      </div>

      <div v-if="!menuGroups.length" class="empty">
        当前角色暂无业务权限，请联系平台超管调整角色。
      </div>
      <div v-else class="module-grid">
        <div v-for="group in menuGroups" :key="group.label" class="module-group">
          <div class="module-group-label">{{ group.label }}</div>
          <div class="module-items">
            <div v-for="item in group.items" :key="item.key" class="module-item">
              <span class="module-name">{{ item.label }}</span>
              <span class="module-state">{{ item.ready ? '已接入' : '待接入' }}</span>
            </div>
          </div>
        </div>
      </div>
    </div>

    <div v-if="tenantsLoaded && !tenants.length && !tenantsError && canReadTenants" class="hint-bar">
      空态提示：开户后门店会出现在「门店开户」列表；当前仅保留概览占位。
    </div>
  </div>
</template>

<style scoped>
.metric-grid {
  grid-template-columns: repeat(4, minmax(0, 1fr));
}

.metric-value.name {
  overflow: hidden;
  font-size: 18px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.metric-value.status {
  display: flex;
  align-items: center;
  gap: 7px;
  font-size: 17px;
}

.dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--green);
  box-shadow: 0 0 0 3px rgba(63, 209, 180, 0.15);
}

.section {
  padding: 12px;
  background: var(--panel);
  border: 1px solid var(--line);
  border-radius: 8px;
}

.section-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 10px;
  margin-bottom: 8px;
  padding-bottom: 8px;
  border-bottom: 1px solid var(--line-2);
}

.section-head h3 {
  font-size: 13px;
  font-weight: 600;
}

.state-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 8px 10px;
  border: 1px solid rgba(220, 90, 90, 0.3);
  border-radius: 7px;
  background: rgba(220, 90, 90, 0.07);
  color: var(--red);
  font-size: 11.5px;
}

.tenant-list {
  display: flex;
  flex-direction: column;
}

.tenant-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 8px 2px;
  border-bottom: 1px solid var(--line-2);
}

.tenant-row:last-child {
  border-bottom: none;
}

.tenant-main {
  display: flex;
  flex-direction: column;
  gap: 1px;
}

.tenant-meta {
  display: flex;
  align-items: center;
  gap: 8px;
}

.module-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 10px;
}

.module-group {
  padding: 9px 10px;
  border: 1px solid var(--line-2);
  border-radius: 7px;
  background: var(--panel-2);
}

.module-group-label {
  margin-bottom: 6px;
  color: var(--faint);
  font-size: 10px;
  letter-spacing: 1px;
  text-transform: uppercase;
}

.module-items {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.module-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 12px;
}

.module-name {
  color: var(--ink-2);
}

.module-state {
  padding: 1px 6px;
  border: 1px solid var(--line);
  border-radius: 99px;
  color: var(--faint);
  font-size: 9.5px;
}

@media (max-width: 1100px) {
  .metric-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .module-grid {
    grid-template-columns: 1fr;
  }
}
</style>
