<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { Refresh, WarningFilled } from '@element-plus/icons-vue';
import { overviewApi } from '@/api/ops';
import { useShopStore } from '@/stores/shop';
import type { MultiShopOverview, MultiShopRow } from '@/types/domain';
import { todayStr } from '@/utils/format';

const router = useRouter();
const shopStore = useShopStore();

const date = ref(todayStr());
const data = ref<MultiShopOverview | null>(null);
const loading = ref(false);
const error = ref('');

const pendingLabels: Array<{ key: keyof MultiShopRow['pending']; label: string }> = [
  { key: 'pendingGroup', label: '拼场临界' },
  { key: 'pendingConfirm', label: '待放行' },
  { key: 'pendingDispatch', label: '缺 DM' },
  { key: 'pendingOpen', label: '待开场' },
  { key: 'pendingReset', label: '待复位' },
  { key: 'refundFailed', label: '退款失败' },
];

const anomalyLabels: Record<string, string> = {
  REFUND_FAILED: '退款失败',
  DISPATCH_GAP: '缺岗',
  OPEN_NOT_CHECKED: '待开场',
  EMPTY_SLOT: '空场',
};

const totals = computed(() => {
  const shops = data.value?.shops ?? [];
  return {
    shops: shops.length,
    slots: shops.reduce((sum, shop) => sum + shop.todaySlots, 0),
    pending: shops.reduce((sum, shop) => sum + shop.pendingTotal, 0),
    anomalies: shops.filter((shop) => shop.anomalyFlags.length > 0).length,
  };
});

function pendingDetail(row: MultiShopRow): string {
  const parts = pendingLabels
    .filter((item) => Number(row.pending[item.key] ?? 0) > 0)
    .map((item) => `${item.label} ${row.pending[item.key]}`);
  return parts.length ? parts.join(' · ') : '无待办';
}

async function load(): Promise<void> {
  loading.value = true;
  error.value = '';
  try {
    data.value = await overviewApi.shops(date.value);
  } catch {
    data.value = null;
    error.value = '多店总览加载失败，请确认当前账号已授权多家门店后重试';
  } finally {
    loading.value = false;
  }
}

function openShop(row: MultiShopRow): void {
  shopStore.setActive(row.shopId);
  void router.push({ name: 'dashboard' });
}

function onRowClick(row: Record<string, unknown>): void {
  openShop(row as unknown as MultiShopRow);
}

onMounted(load);
</script>

<template>
  <div class="page">
    <div class="page-head">
      <div>
        <div class="page-title">多店总览</div>
        <div class="page-sub">跨店今日场次、上座、待办与异常（只读，点击行切店）</div>
      </div>
      <div class="toolbar">
        <el-date-picker v-model="date" type="date" value-format="YYYY-MM-DD" style="width: 140px" />
        <el-button :loading="loading" @click="load"><el-icon><Refresh /></el-icon></el-button>
      </div>
    </div>

    <div class="metric-grid">
      <div class="metric">
        <div class="metric-label">授权门店</div>
        <div class="metric-value">{{ totals.shops }}</div>
        <div class="metric-foot">当前账号可查看范围</div>
      </div>
      <div class="metric">
        <div class="metric-label">今日场次</div>
        <div class="metric-value">{{ totals.slots }}</div>
        <div class="metric-foot">所选日期全部场次</div>
      </div>
      <div class="metric">
        <div class="metric-label">待办合计</div>
        <div class="metric-value">{{ totals.pending }}</div>
        <div class="metric-foot">拼场 / 放行 / 缺岗 / 开场 / 复位 / 退款</div>
      </div>
      <div class="metric">
        <div class="metric-label">异常门店</div>
        <div class="metric-value" :class="{ danger: totals.anomalies > 0 }">{{ totals.anomalies }}</div>
        <div class="metric-foot">含退款失败、缺岗或空场</div>
      </div>
    </div>

    <div v-if="error" class="card state-card">
      <el-icon class="state-icon"><WarningFilled /></el-icon>
      <div class="state-title">无法加载多店总览</div>
      <div class="state-sub">{{ error }}</div>
      <el-button size="small" @click="load">重新加载</el-button>
    </div>

    <div v-else class="card">
      <div class="card-head">
        <h2>门店列表</h2>
        <span class="small muted">{{ data?.date ?? date }} · 只读汇总，不含订单明细与手机号</span>
      </div>

      <el-table
        v-loading="loading"
        :data="data?.shops ?? []"
        size="small"
        empty-text="当前账号暂无授权门店"
        row-class-name="shop-row"
        @row-click="onRowClick"
      >
        <el-table-column label="门店" min-width="170">
          <template #default="{ row }">
            <div class="strong">{{ row.shopName }}</div>
            <div class="small muted">{{ row.city || '—' }}</div>
          </template>
        </el-table-column>
        <el-table-column label="今日场次" width="108">
          <template #default="{ row }">
            <span v-if="row.state === 'EMPTY'" class="small muted">无场次</span>
            <template v-else>
              <span class="strong">{{ row.todaySlots }}</span>
              <span class="small muted"> · 空 {{ row.emptySlots }}</span>
            </template>
          </template>
        </el-table-column>
        <el-table-column label="上座率" width="100">
          <template #default="{ row }">
            <span v-if="row.occupancyRate === null" class="small muted">—</span>
            <span v-else class="strong">{{ row.occupancyRate }}%</span>
          </template>
        </el-table-column>
        <el-table-column label="待办" width="150">
          <template #default="{ row }">
            <el-tooltip :content="pendingDetail(row as MultiShopRow)" placement="top">
              <span :class="{ 'todo-badge': row.pendingTotal > 0 }">{{ row.pendingTotal }}</span>
            </el-tooltip>
          </template>
        </el-table-column>
        <el-table-column label="异常" min-width="170">
          <template #default="{ row }">
            <template v-if="row.anomalyFlags.length">
              <el-tag
                v-for="flag in row.anomalyFlags"
                :key="flag"
                size="small"
                type="danger"
                effect="plain"
                class="anomaly-tag"
              >
                {{ anomalyLabels[flag] ?? flag }}
              </el-tag>
            </template>
            <span v-else class="small muted">正常</span>
          </template>
        </el-table-column>
        <el-table-column label="操作" width="96" fixed="right">
          <template #default="{ row }">
            <el-button size="small" text type="primary" @click.stop="openShop(row as unknown as MultiShopRow)">进入门店</el-button>
          </template>
        </el-table-column>
      </el-table>
    </div>
  </div>
</template>

<style scoped>
.toolbar {
  display: flex;
  align-items: center;
  gap: 8px;
}

.metric-value.danger {
  color: var(--danger, #f56c6c);
}

.todo-badge {
  display: inline-flex;
  min-width: 24px;
  height: 22px;
  align-items: center;
  justify-content: center;
  padding: 0 7px;
  border-radius: 11px;
  background: rgba(143, 174, 255, 0.16);
  color: #8faeff;
  font-variant-numeric: tabular-nums;
}

.anomaly-tag {
  margin: 2px 6px 2px 0;
}

.state-card {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  padding: 40px 24px;
  text-align: center;
}

.state-icon {
  font-size: 26px;
  color: #e6a23c;
}

.state-title {
  font-weight: 600;
}

.state-sub {
  color: var(--muted, #8b9a96);
  font-size: 13px;
}

:deep(.shop-row) {
  cursor: pointer;
}
</style>
