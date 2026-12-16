<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { ElMessage } from 'element-plus';
import { Download, Refresh } from '@element-plus/icons-vue';
import { auditLogApi, type AuditLogDetail, type AuditLogRow } from '@/api/audit';
import { useShopStore } from '@/stores/shop';
import { addDaysStr, stamp, todayStr } from '@/utils/format';

const shopStore = useShopStore();

const from = ref(addDaysStr(todayStr(), -6));
const to = ref(todayStr());
const actor = ref('');
const objectType = ref('');
const objectId = ref('');
const action = ref('');
const result = ref('');

const rows = ref<AuditLogRow[]>([]);
const total = ref(0);
const page = ref(1);
const pageSize = 20;
const pages = computed(() => Math.max(1, Math.ceil(total.value / pageSize)));
const loading = ref(false);
const exporting = ref(false);

const detailVisible = ref(false);
const detailLoading = ref(false);
const detail = ref<AuditLogDetail | null>(null);

const isNarrow = ref(false);
const compact = ref(false);
let mediaQuery: MediaQueryList | null = null;
let compactQuery: MediaQueryList | null = null;

const objectTypeOptions = [
  'booking_order',
  'order',
  'refund',
  'task',
  'slot',
  'shop',
  'staff',
  'theme',
  'export',
  'audit_log',
];

const RESULT_META: Record<string, { label: string; type: 'primary' | 'success' | 'warning' | 'danger' | 'info' }> = {
  SUCCESS: { label: '成功', type: 'success' },
  PENDING: { label: '处理中', type: 'warning' },
  DENIED: { label: '已拒绝', type: 'danger' },
  FAILED: { label: '失败', type: 'danger' },
};

function resultMeta(value: string): { label: string; type: 'primary' | 'success' | 'warning' | 'danger' | 'info' } {
  return RESULT_META[value] ?? { label: value, type: 'info' };
}

function filterParams(): Record<string, unknown> {
  return {
    shopId: shopStore.activeShopId || undefined,
    actor: actor.value.trim() || undefined,
    objectType: objectType.value || undefined,
    objectId: objectId.value.trim() || undefined,
    action: action.value.trim() || undefined,
    result: result.value || undefined,
    from: from.value || undefined,
    to: to.value || undefined,
  };
}

async function load(): Promise<void> {
  if (!shopStore.activeShopId) return;
  loading.value = true;
  try {
    const data = await auditLogApi.list({ ...filterParams(), page: page.value, pageSize });
    rows.value = data.list;
    total.value = data.total;
  } catch {
    rows.value = [];
    total.value = 0;
  } finally {
    loading.value = false;
  }
}

function search(): void {
  page.value = 1;
  void load();
}

function changePage(next: number): void {
  page.value = next;
  void load();
}

async function openDetail(row: AuditLogRow | Record<string, unknown>): Promise<void> {
  const target = row as AuditLogRow;
  detailVisible.value = true;
  detailLoading.value = true;
  detail.value = null;
  try {
    detail.value = await auditLogApi.detail(target.id);
  } catch {
    detailVisible.value = false;
  } finally {
    detailLoading.value = false;
  }
}

async function exportCsv(): Promise<void> {
  exporting.value = true;
  try {
    await auditLogApi.exportCsv(filterParams());
    ElMessage.success('审计日志导出已开始下载');
  } catch {
    // 拦截器已提示
  } finally {
    exporting.value = false;
  }
}

function pretty(value: unknown): string {
  if (value === null || value === undefined) return '—';
  if (typeof value === 'string') return value;
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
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
  await load();
});

onBeforeUnmount(() => {
  mediaQuery?.removeEventListener('change', syncNarrow);
  compactQuery?.removeEventListener('change', syncCompact);
});
</script>

<template>
  <div class="page">
    <div class="page-head">
      <div>
        <div class="page-title">审计查询</div>
        <div class="page-sub">按时间 / 门店 / 人 / 对象 / 动作 / 结果筛选 · 只读 · 可导出</div>
      </div>
      <div class="row-line">
        <el-tag size="small" effect="plain">PS-28 · 只读</el-tag>
        <el-button
          v-if="!isNarrow"
          size="small"
          type="primary"
          plain
          :loading="exporting"
          @click="exportCsv"
        >
          <el-icon><Download /></el-icon>
          导出 CSV
        </el-button>
      </div>
    </div>

    <div v-if="isNarrow" class="desktop-hint">
      <div class="desktop-hint__title">审计查询需在桌面端使用</div>
      <div class="desktop-hint__text">请使用宽度 ≥768px 的电脑浏览器打开；手机端不提供查询与导出入口。</div>
    </div>

    <template v-else>
      <div class="card">
        <div class="filter-grid">
          <el-date-picker v-model="from" type="date" value-format="YYYY-MM-DD" size="small" style="width: 132px" />
          <span class="muted small">至</span>
          <el-date-picker v-model="to" type="date" value-format="YYYY-MM-DD" size="small" style="width: 132px" />
          <el-select v-model="objectType" size="small" clearable filterable allow-create placeholder="对象类型" style="width: 136px">
            <el-option v-for="item in objectTypeOptions" :key="item" :label="item" :value="item" />
          </el-select>
          <el-input v-model="actor" size="small" clearable placeholder="操作人姓名 / 手机号 / ID" style="width: 190px" />
          <el-input v-model="action" size="small" clearable placeholder="动作（如 EXPORT_CREATE）" style="width: 190px" />
          <el-select v-model="result" size="small" clearable placeholder="结果" style="width: 110px">
            <el-option label="成功" value="SUCCESS" />
            <el-option label="处理中" value="PENDING" />
            <el-option label="已拒绝" value="DENIED" />
            <el-option label="失败" value="FAILED" />
          </el-select>
          <el-input v-model="objectId" size="small" clearable placeholder="对象 ID" style="width: 110px" />
          <el-button type="primary" size="small" :loading="loading" @click="search">查询</el-button>
          <el-button size="small" @click="search">
            <el-icon><Refresh /></el-icon>
          </el-button>
          <span class="small muted">共 {{ total }} 条</span>
        </div>
      </div>

      <div class="card">
        <div class="card-head">
          <h2>审计日志</h2>
          <span class="small muted">只读，无编辑与删除入口 · 时间统一 Asia/Shanghai</span>
        </div>
        <el-table :data="rows" size="small" empty-text="当前条件下没有审计记录">
          <el-table-column label="时间" width="140">
            <template #default="{ row }">{{ stamp(row.createdAt) }}</template>
          </el-table-column>
          <el-table-column v-if="!compact" label="门店" width="84">
            <template #default="{ row }">{{ row.shopId ?? '—' }}</template>
          </el-table-column>
          <el-table-column label="操作人" width="140">
            <template #default="{ row }">
              <span>{{ row.actorName ?? '—' }}</span>
              <span v-if="row.actorRole" class="small muted"> · {{ row.actorRole }}</span>
            </template>
          </el-table-column>
          <el-table-column prop="action" label="动作" min-width="170" show-overflow-tooltip />
          <el-table-column label="对象" width="150">
            <template #default="{ row }">
              <span class="mono">{{ row.objectType }}#{{ row.objectId }}</span>
            </template>
          </el-table-column>
          <el-table-column label="结果" width="88">
            <template #default="{ row }">
              <el-tag size="small" :type="resultMeta(row.result).type" effect="plain">
                {{ resultMeta(row.result).label }}
              </el-tag>
            </template>
          </el-table-column>
          <el-table-column v-if="!compact" prop="appSource" label="来源端" width="80" />
          <el-table-column v-if="!compact" prop="ip" label="IP" width="120" />
          <el-table-column v-if="!compact" label="原因" min-width="150" show-overflow-tooltip>
            <template #default="{ row }">{{ row.reason ?? '—' }}</template>
          </el-table-column>
          <el-table-column label="操作" width="72" fixed="right">
            <template #default="{ row }">
              <el-button size="small" text type="primary" @click="openDetail(row)">详情</el-button>
            </template>
          </el-table-column>
        </el-table>

        <div class="pager">
          <el-button size="small" :disabled="page <= 1" @click="changePage(page - 1)">上一页</el-button>
          <span class="small muted">{{ page }} / {{ pages }}</span>
          <el-button size="small" :disabled="page >= pages" @click="changePage(page + 1)">下一页</el-button>
        </div>
      </div>
    </template>

    <el-drawer v-model="detailVisible" title="审计记录详情" size="520px">
      <div v-loading="detailLoading" class="detail-body">
        <template v-if="detail">
          <div class="detail-grid">
            <span class="muted">时间</span><span>{{ stamp(detail.createdAt) }}</span>
            <span class="muted">门店</span><span>{{ detail.shopId ?? '—' }}</span>
            <span class="muted">操作人</span><span>{{ detail.actorName ?? '—' }}（{{ detail.actorId ?? '—' }}）</span>
            <span class="muted">角色</span><span>{{ detail.actorRole ?? '—' }}</span>
            <span class="muted">动作</span><span class="mono">{{ detail.action }}</span>
            <span class="muted">对象</span><span class="mono">{{ detail.objectType }}#{{ detail.objectId }}</span>
            <span class="muted">结果</span>
            <span>
              <el-tag size="small" :type="resultMeta(detail.result).type" effect="plain">
                {{ resultMeta(detail.result).label }}
              </el-tag>
            </span>
            <span class="muted">来源端</span><span>{{ detail.appSource ?? '—' }}</span>
            <span class="muted">IP</span><span>{{ detail.ip ?? '—' }}</span>
            <span class="muted">traceId</span><span class="mono">{{ detail.traceId ?? '—' }}</span>
            <span class="muted">原因</span><span>{{ detail.reason ?? '—' }}</span>
          </div>
          <div class="detail-title">变更前</div>
          <pre class="json-block">{{ pretty(detail.before) }}</pre>
          <div class="detail-title">变更后</div>
          <pre class="json-block">{{ pretty(detail.after) }}</pre>
        </template>
      </div>
    </el-drawer>
  </div>
</template>

<style scoped>
.filter-grid {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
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
  grid-template-columns: 76px minmax(0, 1fr);
  gap: 6px 10px;
  font-size: 12px;
}

.detail-title {
  margin: 16px 0 6px;
  font-size: 12px;
  font-weight: 600;
}

.json-block {
  max-height: 220px;
  margin: 0;
  padding: 10px;
  overflow: auto;
  border: 1px solid var(--line);
  border-radius: 6px;
  background: var(--panel-2);
  color: var(--ink-2);
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 11px;
  line-height: 1.6;
  white-space: pre-wrap;
  word-break: break-all;
}
</style>
