<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage, ElMessageBox } from 'element-plus';
import { Refresh, Search } from '@element-plus/icons-vue';
import {
  opsReviewApi,
  type OpsShop,
  type ReviewListItem,
  type ReviewListResult,
} from '@/api/reviews';

const route = useRoute();
const router = useRouter();

/** 迁壳：同一页面同时挂在 /ops/reviews（门店令牌）与 /platform/reviews（平台令牌） */
const isPlatformShell = computed(() => route.path.startsWith('/platform'));
const detailRouteName = computed(() =>
  isPlatformShell.value ? 'platform-review-detail' : 'ops-review-detail',
);

const loading = ref(false);
const error = ref('');
const list = ref<ReviewListItem[]>([]);
const total = ref(0);
const shops = ref<OpsShop[]>([]);
const selected = ref<ReviewListItem[]>([]);
const batchRunning = ref(false);
const tableRef = ref();

const filters = reactive({
  status: 'SUBMITTED',
  shopId: '',
  riskLevel: '',
  keyword: '',
  range: [] as string[],
  page: 1,
  pageSize: 20,
});

const statusOptions = [
  { value: 'SUBMITTED', label: '待审' },
  { value: 'APPROVED', label: '已通过' },
  { value: 'REJECTED', label: '已驳回' },
  { value: 'TAKEN_DOWN', label: '已下线' },
  { value: 'ALL', label: '全部' },
];

const riskOptions = [
  { value: 'LOW', label: '低风险' },
  { value: 'MEDIUM', label: '中风险' },
  { value: 'HIGH', label: '高风险' },
  { value: 'UNKNOWN', label: '未预检' },
];

const hasFilter = computed(
  () =>
    Boolean(filters.shopId || filters.riskLevel || filters.keyword || filters.range.length) ||
    filters.status !== 'SUBMITTED',
);

function riskMeta(level: string): { label: string; className: string } {
  if (level === 'LOW') return { label: '低', className: 'risk-low' };
  if (level === 'MEDIUM') return { label: '中', className: 'risk-mid' };
  if (level === 'HIGH') return { label: '高', className: 'risk-high' };
  return { label: '未知', className: 'risk-unknown' };
}

function statusMeta(status: string): { label: string; type: 'success' | 'warning' | 'danger' | 'info' } {
  if (status === 'APPROVED') return { label: '已通过', type: 'success' };
  if (status === 'REJECTED') return { label: '已驳回', type: 'danger' };
  if (status === 'TAKEN_DOWN') return { label: '已下线', type: 'info' };
  return { label: '待审', type: 'warning' };
}

function waitingText(hours: number): string {
  if (hours < 1) return `${Math.max(1, Math.round(hours * 60))} 分钟`;
  return `${hours.toFixed(1)} 小时`;
}

function isOverdue(item: ReviewListItem): boolean {
  return item.status === 'SUBMITTED' && item.waitingHours > 24;
}

async function load(): Promise<void> {
  loading.value = true;
  error.value = '';
  try {
    const result: ReviewListResult = await opsReviewApi.list({
      status: filters.status,
      shopId: filters.shopId || undefined,
      riskLevel: filters.riskLevel || undefined,
      keyword: filters.keyword.trim() || undefined,
      from: filters.range[0] || undefined,
      to: filters.range[1] || undefined,
      page: filters.page,
      pageSize: filters.pageSize,
    });
    list.value = result.list;
    total.value = result.total;
  } catch {
    error.value = '加载失败，重试';
    list.value = [];
    total.value = 0;
  } finally {
    loading.value = false;
  }
}

function search(): void {
  filters.page = 1;
  void load();
}

function reset(): void {
  filters.status = 'SUBMITTED';
  filters.shopId = '';
  filters.riskLevel = '';
  filters.keyword = '';
  filters.range = [];
  filters.page = 1;
  void load();
}

function openDetail(row: ReviewListItem): void {
  void router.push({ name: detailRouteName.value, params: { reviewId: row.reviewId } });
}

// ---------------- 批量通过（brief §6.2 增量 4） ----------------
// 仅同一风险等级可批量；高风险必须逐条人工确认，避免误放过。
const batchBlockReason = computed(() => {
  if (!selected.value.length) return '请先勾选待审主题';
  if (selected.value.some((row) => row.status !== 'SUBMITTED')) return '只能批量处理待审主题';
  const levels = new Set(selected.value.map((row) => row.riskLevel));
  if (levels.size > 1) return '批量通过要求风险等级一致';
  if (levels.has('HIGH')) return '高风险主题不支持批量通过';
  return '';
});

const canBatch = computed(() => !batchBlockReason.value);

function onSelectionChange(rows: ReviewListItem[]): void {
  selected.value = rows;
}

async function batchApprove(): Promise<void> {
  if (!canBatch.value) {
    ElMessage.warning(batchBlockReason.value);
    return;
  }
  try {
    await ElMessageBox.confirm(
      `将批量通过 ${selected.value.length} 个主题（风险等级一致）。是否继续？`,
      '批量通过',
      { type: 'warning', confirmButtonText: '全部通过', cancelButtonText: '取消' },
    );
  } catch {
    return;
  }

  batchRunning.value = true;
  const failed: Array<{ themeName: string; message: string }> = [];
  let passed = 0;
  // 逐条调用，逐条返回结果；单条失败不影响其它条
  for (const row of selected.value) {
    try {
      await opsReviewApi.decide(row.reviewId, { decision: 'APPROVE' });
      passed += 1;
    } catch (err) {
      const message =
        (err as { response?: { data?: { message?: string } } })?.response?.data?.message ??
        '处理失败';
      failed.push({ themeName: row.themeName, message });
    }
  }
  batchRunning.value = false;

  if (failed.length) {
    ElMessageBox.alert(
      `成功 ${passed} 条，失败 ${failed.length} 条：\n${failed
        .map((item) => `${item.themeName}：${item.message}`)
        .join('\n')}`,
      '批量结果',
      { confirmButtonText: '知道了' },
    ).catch(() => undefined);
  } else {
    ElMessage.success(`已批量通过 ${passed} 个主题`);
  }
  tableRef.value?.clearSelection?.();
  selected.value = [];
  await load();
}

onMounted(async () => {
  try {
    shops.value = (await opsReviewApi.shops()).list;
  } catch {
    shops.value = [];
  }
  await load();
});
</script>

<template>
  <div class="page">
    <div class="page-head">
      <div>
        <div class="page-title">主题审核</div>
        <div class="page-sub">门店提交的主题与复审记录 · 按等待时长优先处理</div>
      </div>
      <div class="head-actions">
        <el-tooltip :content="batchBlockReason || '同风险等级可批量通过'" placement="top">
          <span>
            <el-button
              size="small"
              type="primary"
              plain
              :disabled="!canBatch"
              :loading="batchRunning"
              @click="batchApprove"
            >
              批量通过<template v-if="selected.length">（{{ selected.length }}）</template>
            </el-button>
          </span>
        </el-tooltip>
        <el-button size="small" :icon="Refresh" :loading="loading" @click="load">刷新</el-button>
      </div>
    </div>

    <div class="filter-bar">
      <el-select v-model="filters.status" size="small" class="w-status" @change="search">
        <el-option v-for="item in statusOptions" :key="item.value" :label="item.label" :value="item.value" />
      </el-select>
      <el-select
        v-model="filters.shopId"
        size="small"
        clearable
        placeholder="全部门店"
        class="w-shop"
        @change="search"
      >
        <el-option v-for="shop in shops" :key="shop.shopId" :label="shop.name" :value="shop.shopId" />
      </el-select>
      <el-select
        v-model="filters.riskLevel"
        size="small"
        clearable
        placeholder="风险等级"
        class="w-risk"
        @change="search"
      >
        <el-option v-for="item in riskOptions" :key="item.value" :label="item.label" :value="item.value" />
      </el-select>
      <el-date-picker
        v-model="filters.range"
        type="daterange"
        size="small"
        value-format="YYYY-MM-DD"
        start-placeholder="提交开始"
        end-placeholder="提交结束"
        class="w-date"
        @change="search"
      />
      <el-input
        v-model="filters.keyword"
        size="small"
        clearable
        placeholder="主题名 / 门店名"
        class="w-keyword"
        :prefix-icon="Search"
        @keyup.enter="search"
        @clear="search"
      />
      <el-button type="primary" size="small" :loading="loading" @click="search">筛选</el-button>
      <el-button v-if="hasFilter" size="small" text @click="reset">重置</el-button>
      <div class="spacer" />
      <span class="small muted">共 {{ total }} 条</span>
    </div>

    <div v-if="error" class="state-box">
      <span>{{ error }}</span>
      <el-button size="small" @click="load">重试</el-button>
    </div>

    <div v-else class="table-wrap">
      <el-table
        ref="tableRef"
        v-loading="loading"
        :data="list"
        size="small"
        row-key="reviewId"
        :empty-text="filters.status === 'SUBMITTED' ? '暂无待审主题' : '没有符合条件的记录'"
        @row-click="openDetail"
        @selection-change="onSelectionChange"
      >
        <el-table-column type="selection" width="38" :selectable="(row: ReviewListItem) => row.status === 'SUBMITTED'" />
        <el-table-column label="门店 · 主题" min-width="210">
          <template #default="{ row }">
            <div class="strong">{{ row.themeName }}</div>
            <div class="small muted">{{ row.shopName }}</div>
          </template>
        </el-table-column>
        <el-table-column label="提交序号" width="88">
          <template #default="{ row }">#{{ row.submitNo }}</template>
        </el-table-column>
        <el-table-column label="风险" width="76">
          <template #default="{ row }">
            <span class="risk-pill" :class="riskMeta(row.riskLevel).className">
              {{ riskMeta(row.riskLevel).label }}
            </span>
          </template>
        </el-table-column>
        <el-table-column label="状态" width="86">
          <template #default="{ row }">
            <el-tag size="small" :type="statusMeta(row.status).type">
              {{ statusMeta(row.status).label }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column label="提交人" width="96">
          <template #default="{ row }">{{ row.submittedBy ?? '—' }}</template>
        </el-table-column>
        <el-table-column label="最近复核人" width="106">
          <template #default="{ row }">
            <span class="small">{{ row.reviewerName ?? '—' }}</span>
          </template>
        </el-table-column>
        <el-table-column label="提交时间" width="150">
          <template #default="{ row }">
            <span class="mono small">{{ row.submittedAt.replace('T', ' ').slice(0, 16) }}</span>
          </template>
        </el-table-column>
        <el-table-column label="等待时长" width="104">
          <template #default="{ row }">
            <span :class="['mono', 'small', { overdue: isOverdue(row as ReviewListItem) }]">
              {{ waitingText(row.waitingHours) }}
              <span v-if="isOverdue(row as ReviewListItem)"> · 超 24h</span>
            </span>
          </template>
        </el-table-column>
        <el-table-column label="操作" width="72" fixed="right">
          <template #default="{ row }">
            <el-button link type="primary" size="small" @click.stop="openDetail(row as ReviewListItem)">审核</el-button>
          </template>
        </el-table-column>
      </el-table>
    </div>

    <div v-if="!error" class="mobile-list">
      <div
        v-for="item in list"
        :key="item.reviewId"
        class="mobile-card"
        @click="openDetail(item)"
      >
        <div class="mobile-row">
          <span class="strong">{{ item.themeName }}</span>
          <span class="risk-pill" :class="riskMeta(item.riskLevel).className">
            {{ riskMeta(item.riskLevel).label }}
          </span>
        </div>
        <div class="small muted">
          {{ item.shopName }} · 提交 #{{ item.submitNo }} · {{ statusMeta(item.status).label }}
        </div>
        <div class="mobile-row">
          <span :class="['mono', 'small', { overdue: isOverdue(item) }]">
            已等待 {{ waitingText(item.waitingHours) }}<span v-if="isOverdue(item)"> · 超 24h</span>
          </span>
          <el-button link type="primary" size="small">审核</el-button>
        </div>
      </div>
      <div v-if="!loading && !list.length" class="mobile-empty">
        {{ filters.status === 'SUBMITTED' ? '暂无待审主题' : '没有符合条件的记录' }}
      </div>
    </div>

    <div v-if="total > filters.pageSize" class="pager">
      <el-pagination
        v-model:current-page="filters.page"
        v-model:page-size="filters.pageSize"
        layout="prev, pager, next"
        :total="total"
        @current-change="load"
      />
    </div>
  </div>
</template>

<style scoped>
.head-actions {
  display: flex;
  gap: 8px;
}

.filter-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  padding: 9px 10px;
  background: var(--panel);
  border: 1px solid var(--line);
  border-radius: 8px;
}

.w-status {
  width: 104px;
}

.w-shop {
  width: 168px;
}

.w-risk {
  width: 112px;
}

.w-date {
  width: 230px !important;
}

.w-keyword {
  width: 200px;
}

.table-wrap {
  min-width: 0;
  overflow-x: auto;
  background: var(--panel);
  border: 1px solid var(--line);
  border-radius: 8px;
}

.mobile-list {
  display: none;
  flex-direction: column;
  gap: 8px;
}

.mobile-card {
  display: flex;
  flex-direction: column;
  gap: 5px;
  padding: 10px 11px;
  background: var(--panel);
  border: 1px solid var(--line);
  border-radius: 8px;
  cursor: pointer;
}

.mobile-card:hover {
  border-color: var(--brand-line);
}

.mobile-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.mobile-empty {
  padding: 32px 12px;
  color: var(--muted);
  font-size: 12px;
  text-align: center;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: var(--panel);
}

.table-wrap :deep(.el-table) {
  background: transparent;
}

.table-wrap :deep(.el-table__row) {
  cursor: pointer;
}

.risk-pill {
  display: inline-block;
  min-width: 30px;
  padding: 1px 7px;
  border: 1px solid transparent;
  border-radius: 99px;
  font-size: 10.5px;
  text-align: center;
}

.risk-low {
  border-color: var(--green-line);
  background: var(--green-tint);
  color: var(--green);
}

.risk-mid {
  border-color: var(--amber-line);
  background: var(--amber-tint);
  color: var(--amber);
}

.risk-high {
  border-color: var(--red-line);
  background: var(--red-tint);
  color: var(--red);
}

.risk-unknown {
  border-color: var(--gray-line);
  background: var(--gray-tint);
  color: var(--gray);
}

.overdue {
  color: var(--red);
  font-weight: 600;
}

.state-box {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
  padding: 42px 16px;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: var(--panel);
  color: var(--muted);
  font-size: 12px;
}

.pager {
  display: flex;
  justify-content: flex-end;
}

@media (max-width: 760px) {
  .table-wrap {
    display: none;
  }

  .mobile-list {
    display: flex;
  }

  .w-status,
  .w-shop,
  .w-risk,
  .w-date,
  .w-keyword {
    width: calc(50% - 4px) !important;
  }

  .filter-bar > .el-button {
    flex: 1;
  }
}

@media (max-width: 420px) {
  .w-status,
  .w-shop,
  .w-risk,
  .w-date,
  .w-keyword {
    width: 100% !important;
  }
}
</style>
