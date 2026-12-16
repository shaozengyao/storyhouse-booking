<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { Download, Refresh } from '@element-plus/icons-vue';
import {
  EXPORT_COLUMNS,
  EXPORT_TYPE_LABELS,
  exportsApi,
  type ExportTask,
  type ExportTaskDetail,
  type ExportType,
} from '@/api/exports';
import { useAuthStore } from '@/stores/auth';
import { useShopStore } from '@/stores/shop';
import { addDaysStr, dateTime, stamp, todayStr } from '@/utils/format';

const auth = useAuthStore();
const shopStore = useShopStore();

const exportType = ref<ExportType>('ORDER');
const from = ref(addDaysStr(todayStr(), -1));
const to = ref(addDaysStr(todayStr(), -1));
const keyword = ref('');
const plain = ref(false);
const generating = ref(false);

const listType = ref('');
const listStatus = ref('');
const tasks = ref<ExportTask[]>([]);
const total = ref(0);
const page = ref(1);
const pageSize = 20;
const pages = computed(() => Math.max(1, Math.ceil(total.value / pageSize)));
const loading = ref(false);

const detailVisible = ref(false);
const detailLoading = ref(false);
const detail = ref<ExportTaskDetail | null>(null);

const isNarrow = ref(false);
const compact = ref(false);
let mediaQuery: MediaQueryList | null = null;
let compactQuery: MediaQueryList | null = null;
let pollTimer: number | null = null;

const canGenerate = computed(() =>
  auth.user?.roles.some((role) => role === 'SHOP_MANAGER' || role === 'FINANCE') ?? false,
);
const columns = computed(() => EXPORT_COLUMNS[exportType.value]);
const showPolling = computed(() =>
  tasks.value.some((task) => task.status === 'PENDING' || task.status === 'RUNNING'),
);

const STATUS_META: Record<string, { label: string; type: 'primary' | 'success' | 'warning' | 'danger' | 'info' }> = {
  PENDING: { label: '排队中', type: 'warning' },
  RUNNING: { label: '生成中', type: 'primary' },
  SUCCESS: { label: '已完成', type: 'success' },
  PARTIAL: { label: '部分失败', type: 'warning' },
  FAILED: { label: '失败', type: 'danger' },
  EXPIRED: { label: '已过期', type: 'info' },
};

function statusMeta(status: string): { label: string; type: 'primary' | 'success' | 'warning' | 'danger' | 'info' } {
  return STATUS_META[status] ?? { label: status, type: 'info' };
}

function sizeText(bytes: number): string {
  if (!bytes) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}

function conditionText(task: ExportTask | Record<string, unknown>): string {
  const filter = (task as ExportTask).filter;
  if (!filter) return '—';
  const parts = [`${filter.from} 至 ${filter.to}`];
  if (filter.status) parts.push(`状态 ${filter.status}`);
  if (filter.keyword) parts.push(`关键词 ${filter.keyword}`);
  parts.push(filter.masked ? '脱敏' : '明文');
  return parts.join(' · ');
}

function notification(message: string): void {
  ElMessage.success(message);
}

async function loadTasks(): Promise<void> {
  const shopId = shopStore.activeShopId;
  if (!shopId) return;
  loading.value = true;
  try {
    const result = await exportsApi.list({
      shopId,
      exportType: listType.value || undefined,
      status: listStatus.value || undefined,
      page: page.value,
      pageSize,
    });
    tasks.value = result.list;
    total.value = result.total;
  } catch {
    tasks.value = [];
    total.value = 0;
  } finally {
    loading.value = false;
  }
}

function newKey(): string {
  return `exp-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

async function generate(): Promise<void> {
  const shopId = shopStore.activeShopId;
  if (!shopId) {
    ElMessage.warning('请先选择门店');
    return;
  }
  if (!from.value || !to.value) {
    ElMessage.warning('请选择导出日期范围');
    return;
  }
  if (plain.value) {
    try {
      await ElMessageBox.confirm(
        '明文导出将包含完整手机号，文件下载不受脱敏保护。确认仅在内部对账等必要场景使用，并接受单独审计？',
        '明文导出二次确认',
        { type: 'warning', confirmButtonText: '确认明文导出', cancelButtonText: '取消' },
      );
    } catch {
      return;
    }
  }

  generating.value = true;
  try {
    const task = await exportsApi.create({
      exportType: exportType.value,
      shopId,
      from: from.value,
      to: to.value,
      keyword: keyword.value.trim() || undefined,
      plain: plain.value,
      confirmPlain: plain.value ? true : undefined,
      idempotencyKey: newKey(),
    });
    notification(
      task.status === 'PENDING'
        ? `导出任务 ${task.taskNo} 已提交，超过阈值转异步处理，可在列表查看状态`
        : `导出完成，共 ${task.rowCount} 行`,
    );
    page.value = 1;
    await loadTasks();
  } catch {
    // 错误提示已由 http 拦截器统一展示
  } finally {
    generating.value = false;
  }
}

async function openDetail(task: ExportTask | Record<string, unknown>): Promise<void> {
  const target = task as ExportTask;
  detailVisible.value = true;
  detailLoading.value = true;
  detail.value = null;
  try {
    detail.value = await exportsApi.detail(target.id);
  } catch {
    detailVisible.value = false;
  } finally {
    detailLoading.value = false;
  }
}

async function download(task: ExportTask | Record<string, unknown>): Promise<void> {
  const target = task as ExportTask;
  try {
    await exportsApi.download(target.id, target.fileName ?? undefined);
    notification('已开始下载');
    await loadTasks();
  } catch {
    // 拦截器已提示
  }
}

async function retry(task: ExportTask | Record<string, unknown>): Promise<void> {
  const target = task as ExportTask;
  try {
    await ElMessageBox.confirm(
      `重试导出任务 ${target.taskNo}？将覆盖原结果，行数重新统计，不重复计数。`,
      '重试导出',
      { type: 'warning', confirmButtonText: '重试', cancelButtonText: '取消' },
    );
  } catch {
    return;
  }
  try {
    await exportsApi.retry(target.id);
    ElMessage.success('已重新提交，状态可在列表查看');
    await loadTasks();
  } catch {
    // 拦截器已提示
  }
}

function changePage(next: number): void {
  page.value = next;
  void loadTasks();
}

function syncNarrow(event: MediaQueryListEvent | MediaQueryList): void {
  isNarrow.value = event.matches;
}

function syncCompact(event: MediaQueryListEvent | MediaQueryList): void {
  compact.value = event.matches;
}

onMounted(async () => {
  await shopStore.ensureLoaded();
  mediaQuery = window.matchMedia('(max-width: 767px)');
  compactQuery = window.matchMedia('(max-width: 1200px)');
  syncNarrow(mediaQuery);
  syncCompact(compactQuery);
  mediaQuery.addEventListener('change', syncNarrow);
  compactQuery.addEventListener('change', syncCompact);
  await loadTasks();
  pollTimer = window.setInterval(() => {
    if (showPolling.value && !isNarrow.value) {
      void loadTasks();
    }
  }, 3000);
});

onBeforeUnmount(() => {
  mediaQuery?.removeEventListener('change', syncNarrow);
  compactQuery?.removeEventListener('change', syncCompact);
  if (pollTimer !== null) {
    window.clearInterval(pollTimer);
    pollTimer = null;
  }
});
</script>

<template>
  <div class="page">
    <div class="page-head">
      <div>
        <div class="page-title">导出中心</div>
        <div class="page-sub">订单 / 退款（含分项）/ 加购 / 员工任务 · 金额分转元 · 默认脱敏 · 导出留痕</div>
      </div>
      <el-tag size="small" effect="plain">PS-21</el-tag>
    </div>

    <div v-if="isNarrow" class="desktop-hint">
      <div class="desktop-hint__title">导出中心需在桌面端使用</div>
      <div class="desktop-hint__text">请使用宽度 ≥768px 的电脑浏览器打开；手机端不提供导出入口。</div>
    </div>

    <template v-else>
      <div class="card">
        <div class="card-head">
          <h2>生成导出</h2>
          <span class="small muted">
            单次超过阈值自动转异步；失败可重试，行数覆盖不累加
          </span>
        </div>
        <div class="generate-row">
          <el-select v-model="exportType" size="small" style="width: 156px">
            <el-option
              v-for="(label, value) in EXPORT_TYPE_LABELS"
              :key="value"
              :label="label"
              :value="value"
            />
          </el-select>
          <el-date-picker v-model="from" type="date" value-format="YYYY-MM-DD" size="small" style="width: 132px" />
          <span class="muted small">至</span>
          <el-date-picker v-model="to" type="date" value-format="YYYY-MM-DD" size="small" style="width: 132px" />
          <el-input
            v-model="keyword"
            size="small"
            clearable
            placeholder="订单号/联系人/姓名"
            style="width: 200px"
          />
          <el-checkbox v-model="plain" size="small">明文手机号</el-checkbox>
          <el-button
            v-if="canGenerate"
            type="primary"
            size="small"
            :loading="generating"
            @click="generate"
          >
            生成 CSV
          </el-button>
          <span v-else class="small muted">区域运营只读，不能生成导出</span>
        </div>
        <div class="field-strip">
          <span class="field-strip__label">与 CSV 逐列一致：</span>
          <span v-for="column in columns" :key="column" class="field-chip">{{ column }}</span>
        </div>
        <div class="foot-note">
          默认脱敏手机号中间 4 位，不含 openid 与地址；明文导出需二次确认并单独写审计。金额统一“分 → 元”两位小数。
        </div>
      </div>

      <div class="card">
        <div class="card-head">
          <h2>导出记录</h2>
          <div class="row-line">
            <el-select v-model="listType" size="small" clearable placeholder="全部类型" style="width: 130px" @change="page = 1; loadTasks()">
              <el-option
                v-for="(label, value) in EXPORT_TYPE_LABELS"
                :key="value"
                :label="label"
                :value="value"
              />
            </el-select>
            <el-select v-model="listStatus" size="small" clearable placeholder="全部状态" style="width: 120px" @change="page = 1; loadTasks()">
              <el-option label="排队中" value="PENDING" />
              <el-option label="生成中" value="RUNNING" />
              <el-option label="已完成" value="SUCCESS" />
              <el-option label="部分失败" value="PARTIAL" />
              <el-option label="失败" value="FAILED" />
              <el-option label="已过期" value="EXPIRED" />
            </el-select>
            <span class="small muted">共 {{ total }} 个任务</span>
            <el-button size="small" :loading="loading" @click="loadTasks">
              <el-icon><Refresh /></el-icon>
            </el-button>
          </div>
        </div>

        <el-table :data="tasks" size="small" empty-text="还没有导出任务">
          <el-table-column prop="taskNo" label="任务号" width="150" />
          <el-table-column label="类型" width="110">
            <template #default="{ row }">{{ row.exportTypeLabel }}</template>
          </el-table-column>
          <el-table-column label="状态" width="96">
            <template #default="{ row }">
              <el-tag size="small" :type="statusMeta(row.status).type" effect="plain">
                {{ statusMeta(row.status).label }}
              </el-tag>
            </template>
          </el-table-column>
          <el-table-column label="行数" width="72">
            <template #default="{ row }">{{ row.rowCount ?? 0 }}</template>
          </el-table-column>
          <el-table-column v-if="!compact" label="文件" width="96">
            <template #default="{ row }">{{ sizeText(row.fileSize) }}</template>
          </el-table-column>
          <el-table-column label="条件" min-width="200" show-overflow-tooltip>
            <template #default="{ row }">{{ conditionText(row) }}</template>
          </el-table-column>
          <el-table-column label="生成时间" width="136">
            <template #default="{ row }">{{ stamp(row.finishedAt ?? row.createdAt) }}</template>
          </el-table-column>
          <el-table-column v-if="!compact" label="操作人" width="92">
            <template #default="{ row }">{{ row.requestedBy ? `#${row.requestedBy}` : '系统' }}</template>
          </el-table-column>
          <el-table-column label="操作" width="168" fixed="right">
            <template #default="{ row }">
              <el-button
                v-if="row.status === 'SUCCESS' || row.status === 'PARTIAL'"
                size="small"
                text
                type="primary"
                @click="download(row)"
              >
                下载
              </el-button>
              <el-button
                v-if="canGenerate && (row.status === 'FAILED' || row.status === 'PARTIAL')"
                size="small"
                text
                type="warning"
                @click="retry(row)"
              >
                重试
              </el-button>
              <el-button size="small" text @click="openDetail(row)">详情</el-button>
            </template>
          </el-table-column>
        </el-table>

        <div v-if="total > pageSize" class="pager">
          <el-button size="small" :disabled="page <= 1" @click="changePage(page - 1)">上一页</el-button>
          <span class="small muted">{{ page }} / {{ pages }}</span>
          <el-button size="small" :disabled="page >= pages" @click="changePage(page + 1)">下一页</el-button>
        </div>
      </div>
    </template>

    <el-drawer v-model="detailVisible" title="导出任务详情" size="480px">
      <div v-loading="detailLoading" class="detail-body">
        <template v-if="detail">
          <div class="detail-grid">
            <span class="muted">任务号</span><span class="mono">{{ detail.taskNo }}</span>
            <span class="muted">类型</span><span>{{ detail.exportTypeLabel }}</span>
            <span class="muted">状态</span>
            <span>
              <el-tag size="small" :type="statusMeta(detail.status).type" effect="plain">
                {{ statusMeta(detail.status).label }}
              </el-tag>
            </span>
            <span class="muted">行数</span><span>{{ detail.rowCount }}</span>
            <span class="muted">文件</span><span>{{ detail.fileName ?? '—' }}</span>
            <span class="muted">大小</span><span>{{ sizeText(detail.fileSize) }}</span>
            <span class="muted">生成时间</span><span>{{ dateTime(detail.finishedAt ?? detail.createdAt) }}</span>
            <span class="muted">过期时间</span><span>{{ dateTime(detail.expiresAt) }}</span>
            <span class="muted">条件</span><span>{{ conditionText(detail) }}</span>
          </div>
          <div v-if="detail.errorMessage" class="error-banner">{{ detail.errorMessage }}</div>
          <div class="detail-title">字段清单（与文件列一致）</div>
          <div class="field-strip">
            <span v-for="column in detail.columns" :key="column" class="field-chip">{{ column }}</span>
          </div>
          <div class="detail-title">留痕</div>
          <div v-if="!detail.auditTrail.length" class="small muted">暂无审计记录</div>
          <div v-for="item in detail.auditTrail" :key="item.id" class="trail-item">
            <div class="trail-head">
              <span class="mono">{{ item.action }}</span>
              <el-tag size="small" :type="item.result === 'DENIED' || item.result === 'FAILED' ? 'danger' : 'info'" effect="plain">
                {{ item.result }}
              </el-tag>
            </div>
            <div class="small muted">
              {{ item.actorName ?? '—' }} · {{ stamp(item.createdAt) }} · {{ item.ip ?? '—' }}
            </div>
          </div>
          <div v-if="detail.status === 'SUCCESS' || detail.status === 'PARTIAL'" class="detail-actions">
            <el-button type="primary" size="small" @click="download(detail)">
              <el-icon><Download /></el-icon>
              下载文件
            </el-button>
          </div>
        </template>
      </div>
    </el-drawer>
  </div>
</template>

<style scoped>
.generate-row {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.field-strip {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
  margin-top: 10px;
}

.field-strip__label {
  color: var(--muted);
  font-size: 11px;
}

.field-chip {
  padding: 1px 7px;
  border: 1px solid var(--line);
  border-radius: 999px;
  background: var(--panel-2);
  color: var(--ink-2);
  font-size: 11px;
}

.foot-note {
  margin-top: 8px;
  color: var(--muted);
  font-size: 11px;
  line-height: 1.7;
}

.pager {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 8px;
}

.desktop-hint {
  padding: 26px 20px;
  border: 1px dashed var(--line);
  border-radius: var(--r-btn);
  background: var(--panel);
  text-align: center;
}

.desktop-hint__title {
  font-size: 15px;
  font-weight: 600;
}

.desktop-hint__text {
  margin-top: 6px;
  color: var(--muted);
  font-size: 12px;
}

.detail-body {
  min-height: 200px;
}

.detail-grid {
  display: grid;
  grid-template-columns: 84px minmax(0, 1fr);
  gap: 6px 10px;
  font-size: 12px;
}

.detail-title {
  margin: 16px 0 6px;
  font-size: 12px;
  font-weight: 600;
}

.trail-item {
  padding: 7px 0;
  border-bottom: 1px solid var(--line-2);
}

.trail-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 12px;
}

.detail-actions {
  margin-top: 16px;
}

.error-banner {
  margin-top: 10px;
  padding: 8px 10px;
  border: 1px solid rgba(245, 108, 108, 0.36);
  border-radius: 6px;
  background: rgba(245, 108, 108, 0.1);
  color: var(--red);
  font-size: 12px;
}

@media (max-width: 1140px) {
  .generate-row :deep(.el-input) {
    max-width: 180px;
  }
}
</style>
