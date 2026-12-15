<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { Refresh, WarningFilled } from '@element-plus/icons-vue';
import { overviewApi } from '@/api/ops';
import { useShopStore } from '@/stores/shop';
import type { MultiShopOverview, MultiShopPending, MultiShopRow } from '@/types/domain';
import { todayStr } from '@/utils/format';

const router = useRouter();
const shopStore = useShopStore();

const date = ref(todayStr());
const data = ref<MultiShopOverview | null>(null);
const loading = ref(false);
const error = ref('');
const errorAt = ref('');

/** PS-37 待办五项（§7.0.1：唯一口径，计数 = 落页默认筛选行数） */
const pendingChips: Array<{ key: keyof MultiShopPending; label: string; unit: string; tone: string }> = [
  { key: 'grouping', label: '拼场', unit: '场次', tone: 'amber' },
  { key: 'diff1', label: '放行', unit: '场次', tone: 'amber' },
  { key: 'missingDm', label: '缺DM', unit: '任务', tone: 'red' },
  { key: 'pendingStart', label: '待开', unit: '场次', tone: 'blue' },
  { key: 'refundPending', label: '退款', unit: '退款单', tone: 'red' },
];

/** chip → 落页参数（与 pendingCounts 同一 WHERE，R1） */
const chipTargets: Record<
  keyof MultiShopPending,
  { name: string; query: Record<string, string> }
> = {
  grouping: { name: 'orders', query: { view: 'group', filter: 'grouping' } },
  diff1: { name: 'orders', query: { view: 'group', filter: 'diff1' } },
  missingDm: { name: 'dispatch', query: { filter: 'pending', role: 'DM' } },
  pendingStart: { name: 'dashboard', query: { filter: 'pending-start' } },
  refundPending: { name: 'orders', query: { refund: 'pending' } },
};

const anomalyLabels: Record<string, string> = {
  REFUND_FAILED: '退款失败',
  DISPATCH_GAP: '缺岗',
  EMPTY_SLOT: '空场',
};

const summary = computed(() => {
  const shops = data.value?.shops ?? [];
  const summaryData = data.value?.summary;
  if (summaryData) {
    return summaryData;
  }
  return {
    shopCount: shops.length,
    todaySlots: shops.reduce((sum, shop) => sum + shop.todaySlots, 0),
    avgOccupancy: 0,
    pendingTotal: shops.reduce((sum, shop) => sum + shop.pendingTotal, 0),
    anomalyShops: shops.filter((shop) => shop.anomalyFlags.length > 0).length,
    updatedAt: '',
  };
});

const updateLabel = computed(() => {
  const value = summary.value.updatedAt;
  return value ? value.slice(11, 16) : '—';
});

function pendingDetail(row: MultiShopRow, key: keyof MultiShopPending): string {
  const item = pendingChips.find((chip) => chip.key === key);
  return `${item?.label ?? key} ${row.pending[key]} ${item?.unit ?? ''}`.trim();
}

function rowAria(row: MultiShopRow): string {
  const pendingCount = pendingChips.filter((chip) => Number(row.pending[chip.key] ?? 0) > 0).length;
  return `${row.shopName}，${row.todaySlots} 场，上座率 ${
    row.state === 'EMPTY' ? '—' : `${row.occupancyRate}%`
  }，待办 ${pendingCount} 项，异常 ${row.anomalyFlags.length}`;
}

async function load(): Promise<void> {
  loading.value = true;
  error.value = '';
  try {
    data.value = await overviewApi.shops(date.value);
  } catch {
    // 整页失败保留上次结果，不清空旧数据（UI §1.4 整页失败态）
    errorAt.value = summary.value.updatedAt ? summary.value.updatedAt.slice(11, 16) : '';
    error.value = '多店数据加载失败，请确认已授权多家门店后重试';
  } finally {
    loading.value = false;
  }
}

function openShop(row: MultiShopRow): void {
  shopStore.setActive(row.shopId);
  void router.push({ name: 'dashboard' });
}

function openChip(row: MultiShopRow, key: keyof MultiShopPending): void {
  // R4：chip = 0 仍渲染、置灰、可点进空态
  shopStore.setActive(row.shopId);
  const target = chipTargets[key];
  void router.push({ name: target.name, query: target.query });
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
        <span class="small muted">数据更新至 {{ updateLabel }}</span>
        <el-date-picker v-model="date" type="date" value-format="YYYY-MM-DD" style="width: 140px" />
        <el-button class="refresh-btn" :loading="loading" @click="load">
          <el-icon><Refresh /></el-icon>
        </el-button>
      </div>
    </div>

    <div class="summary-bar">
      <div class="summary-item">
        <span class="summary-value">{{ summary.shopCount }}</span>
        <span class="summary-label">授权门店</span>
      </div>
      <div class="summary-item">
        <span class="summary-value">{{ summary.todaySlots }}</span>
        <span class="summary-label">今日场次</span>
      </div>
      <div class="summary-item">
        <span class="summary-value">{{ summary.avgOccupancy }}%</span>
        <span class="summary-label">平均上座（加权）</span>
      </div>
      <div class="summary-item">
        <span class="summary-value">{{ summary.pendingTotal }}</span>
        <span class="summary-label">待办</span>
      </div>
      <div class="summary-item">
        <span class="summary-value" :class="{ danger: summary.anomalyShops > 0 }">
          {{ summary.anomalyShops }}
        </span>
        <span class="summary-label">异常门店</span>
      </div>
    </div>

    <div v-if="error" class="error-banner" role="alert">
      <el-icon><WarningFilled /></el-icon>
      <span>
        {{ error }}<template v-if="data">，已显示 {{ errorAt || updateLabel }} 的数据</template>
      </span>
      <el-button size="small" text @click="load">重试</el-button>
    </div>

    <div v-if="!data && !error" class="card state-card">
      <div class="state-title">正在加载多店数据…</div>
      <div class="state-sub">首次加载不展示整页 spinner，直接给表格骨架</div>
    </div>

    <div v-else-if="!data && error" class="card state-card">
      <el-icon class="state-icon"><WarningFilled /></el-icon>
      <div class="state-title">无法加载多店总览</div>
      <div class="state-sub">{{ error }}</div>
      <el-button size="small" @click="load">重新加载</el-button>
    </div>

    <div v-else-if="data && data.shopCount === 0" class="card state-card">
      <div class="state-title">没有可查看的门店</div>
      <div class="state-sub">当前账号还没有绑定任何门店，请联系平台开通，或返回今日工作台。</div>
      <div class="state-actions">
        <el-button size="small" @click="router.push({ name: 'dashboard' })">返回今日</el-button>
      </div>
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
        <el-table-column label="门店" width="220" fixed>
          <template #default="{ row }">
            <button
              type="button"
              class="shop-link"
              tabindex="0"
              :aria-label="rowAria(row as MultiShopRow)"
              @click.stop="openShop(row as MultiShopRow)"
            >
              <span class="strong">{{ row.shopName }}</span>
              <span class="small muted">
                {{ row.state === 'EMPTY' ? '今日无场次 · 去看看排期' : row.city || '营业中' }}
              </span>
            </button>
          </template>
        </el-table-column>
        <el-table-column label="今日场次" width="96" align="right">
          <template #default="{ row }">
            <span class="strong mono">{{ row.todaySlots }}</span>
            <span class="unit"> 场</span>
          </template>
        </el-table-column>
        <el-table-column label="上座率" width="96" align="right">
          <template #default="{ row }">
            <span v-if="row.state === 'EMPTY'" class="small muted">—</span>
            <span v-else class="strong mono">{{ row.occupancyRate }}%</span>
          </template>
        </el-table-column>
        <el-table-column label="空场" width="80" align="right">
          <template #default="{ row }">
            <span v-if="row.state === 'EMPTY'" class="small muted">—</span>
            <span v-else class="mono">{{ row.emptySlots }}</span>
          </template>
        </el-table-column>
        <el-table-column label="待办" min-width="300">
          <template #default="{ row }">
            <div class="chips">
              <el-tooltip
                v-for="chip in pendingChips"
                :key="chip.key"
                :content="pendingDetail(row as MultiShopRow, chip.key)"
                placement="top"
              >
                <button
                  type="button"
                  class="chip"
                  :class="[`chip--${chip.tone}`, { 'chip--zero': Number(row.pending[chip.key] ?? 0) === 0 }]"
                  :aria-label="pendingDetail(row as MultiShopRow, chip.key)"
                  @click.stop="openChip(row as MultiShopRow, chip.key)"
                >
                  <span class="chip-label">{{ chip.label }}</span>
                  <span class="chip-value mono">{{ row.pending[chip.key] }}</span>
                </button>
              </el-tooltip>
            </div>
          </template>
        </el-table-column>
        <el-table-column label="异常" width="150">
          <template #default="{ row }">
            <template v-if="row.anomalyFlags.length">
              <el-tag
                v-for="flag in row.anomalyFlags.slice(0, 2)"
                :key="flag"
                size="small"
                type="danger"
                effect="plain"
                class="anomaly-tag"
              >
                {{ anomalyLabels[flag] ?? flag }}
              </el-tag>
              <span v-if="row.anomalyFlags.length > 2" class="small muted">
                +{{ row.anomalyFlags.length - 2 }}
              </span>
            </template>
            <span v-else class="small muted">—</span>
          </template>
        </el-table-column>
        <el-table-column label="" width="40" fixed="right">
          <template #default>
            <span class="chevron" aria-hidden="true">›</span>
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

.refresh-btn {
  min-width: 32px;
}

.summary-bar {
  display: flex;
  align-items: stretch;
  height: 72px;
  margin-bottom: 10px;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: var(--panel);
}

.summary-item {
  display: flex;
  flex: 1;
  flex-direction: column;
  align-items: flex-start;
  justify-content: center;
  gap: 2px;
  padding: 0 18px;
  border-right: 1px solid var(--line);
}

.summary-item:last-child {
  border-right: none;
}

.summary-value {
  font-family: ui-monospace, monospace;
  font-size: 22px;
  font-weight: 650;
  font-variant-numeric: tabular-nums;
}

.summary-value.danger {
  color: var(--danger, #f56c6c);
}

.summary-label {
  color: var(--muted);
  font-size: 11px;
}

.error-banner {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 10px;
  padding: 8px 12px;
  border: 1px solid rgba(245, 108, 108, 0.36);
  border-radius: 6px;
  background: rgba(245, 108, 108, 0.1);
  color: var(--danger, #f56c6c);
  font-size: 12px;
}

.error-banner .el-button {
  margin-left: auto;
}

.shop-link {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 2px;
  padding: 2px 4px;
  border: 0;
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.shop-link:focus-visible,
.chip:focus-visible {
  outline: 2px solid var(--brand);
  outline-offset: 2px;
}

.chips {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}

.chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 24px;
  padding: 0 8px;
  border: 1px solid var(--line);
  border-radius: 6px;
  background: var(--panel-2);
  color: var(--ink);
  font-size: 11px;
  line-height: 1;
  cursor: pointer;
}

.chip--zero {
  color: var(--faint);
  cursor: pointer;
}

.chip--amber:not(.chip--zero) .chip-value {
  color: var(--amber);
}

.chip--red:not(.chip--zero) .chip-value {
  color: var(--danger, #f56c6c);
}

.chip--blue:not(.chip--zero) .chip-value {
  color: var(--brand);
}

.chip-value {
  font-size: 12px;
  font-weight: 600;
}

.unit {
  color: var(--muted);
  font-size: 10px;
}

.mono {
  font-variant-numeric: tabular-nums;
}

.chevron {
  color: var(--faint);
  font-size: 16px;
}

.anomaly-tag {
  margin: 2px 4px 2px 0;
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

.state-actions {
  display: flex;
  gap: 8px;
}

:deep(.shop-row) {
  cursor: pointer;
}
</style>
