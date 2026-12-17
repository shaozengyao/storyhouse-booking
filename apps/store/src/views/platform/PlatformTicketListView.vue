<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { useRouter } from 'vue-router';
import { ElMessage, type FormInstance, type FormRules } from 'element-plus';
import { Plus, Refresh } from '@element-plus/icons-vue';
import { newIdempotencyKey } from '@/api/platform-http';
import { platformTenantApi } from '@/api/platform-tenants';
import { platformTicketApi } from '@/api/platform-tickets';
import type { PlatformShop, TicketListItem } from '@/types/platform';
import { stamp } from '@/utils/format';

const router = useRouter();

const loading = ref(false);
const error = ref('');
const list = ref<TicketListItem[]>([]);
const total = ref(0);
const shops = ref<PlatformShop[]>([]);

const filters = reactive({
  type: '',
  status: 'OPEN_ONLY',
  slaBreached: false,
  page: 1,
  pageSize: 20,
});

const typeOptions = [
  { value: 'REFUND_FAIL', label: '退款异常' },
  { value: 'SUPPORT', label: '支持' },
  { value: 'INSPECTION', label: '巡检' },
  { value: 'CONSISTENCY', label: '一致性' },
  { value: 'THEME_REVIEW', label: '主题审核' },
];

const statusOptions = [
  { value: 'OPEN_ONLY', label: '未关闭' },
  { value: 'OPEN', label: '待处理' },
  { value: 'PROCESSING', label: '处理中' },
  { value: 'PENDING_CONFIRM', label: '待确认' },
  { value: 'CLOSED', label: '已关闭' },
  { value: 'ALL', label: '全部' },
];

const typeLabels: Record<string, string> = {
  REFUND_FAIL: '退款异常',
  SUPPORT: '支持',
  INSPECTION: '巡检',
  CONSISTENCY: '一致性',
  THEME_REVIEW: '主题审核',
};

const statusMeta: Record<
  string,
  { label: string; type: 'info' | 'warning' | 'success' | 'danger' | 'primary' }
> = {
  OPEN: { label: '待处理', type: 'warning' },
  PROCESSING: { label: '处理中', type: 'primary' },
  PENDING_CONFIRM: { label: '待确认', type: 'warning' },
  CLOSED: { label: '已关闭', type: 'info' },
  CANCELLED: { label: '已取消', type: 'info' },
};

const breachedCount = computed(() => list.value.filter((row) => row.slaBreached).length);

function slaText(row: TicketListItem): string {
  if (!row.slaDueAt) {
    return '—';
  }
  if (row.status === 'CLOSED' || row.status === 'CANCELLED') {
    return `关闭于 ${stamp(row.closedAt)}`;
  }
  const due = new Date(row.slaDueAt).getTime();
  const diffMinutes = Math.round((due - Date.now()) / 60000);
  if (diffMinutes <= 0) {
    const overdue = Math.abs(diffMinutes);
    return overdue >= 60 ? `超时 ${(overdue / 60).toFixed(1)} 小时` : `超时 ${overdue} 分钟`;
  }
  return diffMinutes >= 60 ? `剩余 ${(diffMinutes / 60).toFixed(1)} 小时` : `剩余 ${diffMinutes} 分钟`;
}

async function load(): Promise<void> {
  loading.value = true;
  error.value = '';
  try {
    const result = await platformTicketApi.list({
      type: filters.type || undefined,
      status: filters.status || undefined,
      slaBreached: filters.slaBreached ? 'true' : undefined,
      page: filters.page,
      pageSize: filters.pageSize,
    });
    list.value = result.list;
    total.value = result.total;
  } catch {
    error.value = '刷新失败，已保留上次数据';
  } finally {
    loading.value = false;
  }
}

function search(): void {
  filters.page = 1;
  void load();
}

// ---------------- 建单 ----------------

const createOpen = ref(false);
const submitting = ref(false);
const formRef = ref<FormInstance>();
const createKey = ref(newIdempotencyKey());
const form = reactive({
  type: 'SUPPORT' as 'REFUND_FAIL' | 'SUPPORT' | 'INSPECTION' | 'CONSISTENCY' | 'THEME_REVIEW',
  shopId: '',
  subject: '',
  description: '',
  priority: 'P1' as 'P0' | 'P1' | 'P2',
});

const rules: FormRules = {
  type: [{ required: true, message: '请选择工单类型', trigger: 'change' }],
  subject: [
    { required: true, message: '请填写工单主题', trigger: 'blur' },
    { min: 4, max: 100, message: '主题 4-100 字', trigger: 'blur' },
  ],
};

function openCreate(): void {
  form.type = 'SUPPORT';
  form.shopId = '';
  form.subject = '';
  form.description = '';
  form.priority = 'P1';
  createKey.value = newIdempotencyKey();
  createOpen.value = true;
}

async function submitCreate(): Promise<void> {
  if (!formRef.value) {
    return;
  }
  const valid = await formRef.value.validate().catch(() => false);
  if (!valid) {
    return;
  }
  submitting.value = true;
  try {
    const created = await platformTicketApi.create(
      {
        type: form.type,
        shopId: form.shopId || undefined,
        subject: form.subject.trim(),
        description: form.description.trim() || undefined,
        priority: form.priority,
      },
      createKey.value,
    );
    ElMessage.success(`已建单 ${created.ticketNo}`);
    createOpen.value = false;
    createKey.value = newIdempotencyKey();
    await load();
  } catch {
    createKey.value = newIdempotencyKey();
  } finally {
    submitting.value = false;
  }
}

onMounted(async () => {
  try {
    const result = await platformTenantApi.shops({ page: 1, pageSize: 100 });
    shops.value = result.list;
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
        <div class="page-title">工单处理</div>
        <div class="page-sub">超 SLA 置顶 · 每单必有负责人、SLA、结论与关闭时间</div>
      </div>
      <div class="head-actions">
        <el-button size="small" :icon="Refresh" :loading="loading" @click="load">刷新</el-button>
        <el-button type="primary" size="small" :icon="Plus" @click="openCreate">建工单</el-button>
      </div>
    </div>

    <div class="filter-bar">
      <el-select v-model="filters.type" size="small" clearable placeholder="全部类型" class="w-type" @change="search">
        <el-option v-for="item in typeOptions" :key="item.value" :label="item.label" :value="item.value" />
      </el-select>
      <el-select v-model="filters.status" size="small" class="w-status" @change="search">
        <el-option v-for="item in statusOptions" :key="item.value" :label="item.label" :value="item.value" />
      </el-select>
      <el-checkbox v-model="filters.slaBreached" size="small" @change="search">只看超 SLA</el-checkbox>
      <div class="spacer" />
      <span class="small muted">共 {{ total }} 单 · 本页超 SLA {{ breachedCount }}</span>
    </div>

    <div v-if="error" class="state-bar">
      <span>{{ error }}</span>
      <el-button size="small" text @click="load">重试</el-button>
    </div>

    <div class="table-wrap">
      <el-table v-loading="loading" :data="list" size="small" row-key="ticketId" empty-text="没有待处理工单">
        <el-table-column label="工单号" width="176">
          <template #default="{ row }">
            <span class="mono small">{{ row.ticketNo }}</span>
          </template>
        </el-table-column>
        <el-table-column label="主题" min-width="200">
          <template #default="{ row }">
            <div class="strong">{{ row.subject }}</div>
            <div class="small muted">{{ row.shopName ?? '平台级' }} · {{ typeLabels[row.type] ?? row.type }}</div>
          </template>
        </el-table-column>
        <el-table-column label="优先级" width="80">
          <template #default="{ row }">
            <el-tag size="small" :type="row.priority === 'P0' ? 'danger' : row.priority === 'P1' ? 'warning' : 'info'">
              {{ row.priority }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column label="状态" width="92">
          <template #default="{ row }">
            <el-tag size="small" :type="statusMeta[row.status]?.type ?? 'info'">
              {{ statusMeta[row.status]?.label ?? row.status }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column label="SLA" width="150">
          <template #default="{ row }">
            <span :class="['mono', 'small', { overdue: row.slaBreached }]">{{ slaText(row as TicketListItem) }}</span>
          </template>
        </el-table-column>
        <el-table-column label="负责人" width="100">
          <template #default="{ row }">{{ row.assigneeName ?? '未指派' }}</template>
        </el-table-column>
        <el-table-column label="创建时间" width="146">
          <template #default="{ row }">
            <span class="mono small">{{ stamp(row.createdAt) }}</span>
          </template>
        </el-table-column>
        <el-table-column label="操作" width="76" fixed="right">
          <template #default="{ row }">
            <el-button
              link
              type="primary"
              size="small"
              @click="router.push({ name: 'platform-ticket-detail', params: { ticketId: row.ticketId } })"
            >
              处理
            </el-button>
          </template>
        </el-table-column>
      </el-table>
    </div>

    <div v-if="!loading && !list.length && !error" class="empty">
      <div>没有待处理工单。超 SLA 工单会自动置顶。</div>
      <el-button type="primary" size="small" :icon="Plus" @click="openCreate">建第一张工单</el-button>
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

    <el-dialog v-model="createOpen" title="新建工单" width="480px" :close-on-click-modal="false">
      <el-form ref="formRef" :model="form" :rules="rules" label-width="80px" size="small">
        <el-form-item label="类型" prop="type">
          <el-select v-model="form.type" class="full">
            <el-option v-for="item in typeOptions" :key="item.value" :label="item.label" :value="item.value" />
          </el-select>
        </el-form-item>
        <el-form-item label="门店">
          <el-select v-model="form.shopId" clearable placeholder="平台级（不选）" class="full">
            <el-option v-for="shop in shops" :key="shop.shopId" :label="shop.name" :value="shop.shopId" />
          </el-select>
        </el-form-item>
        <el-form-item label="主题" prop="subject">
          <el-input v-model="form.subject" maxlength="100" show-word-limit placeholder="如：[开户] 静安店资料待补充" />
        </el-form-item>
        <el-form-item label="描述">
          <el-input v-model="form.description" type="textarea" :rows="3" maxlength="1000" show-word-limit />
        </el-form-item>
        <el-form-item label="优先级">
          <el-radio-group v-model="form.priority">
            <el-radio-button value="P0">P0</el-radio-button>
            <el-radio-button value="P1">P1</el-radio-button>
            <el-radio-button value="P2">P2</el-radio-button>
          </el-radio-group>
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button size="small" @click="createOpen = false">取消</el-button>
        <el-button type="primary" size="small" :loading="submitting" @click="submitCreate">建单</el-button>
      </template>
    </el-dialog>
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

.w-type {
  width: 132px;
}

.w-status {
  width: 116px;
}

.table-wrap {
  overflow-x: auto;
  background: var(--panel);
  border: 1px solid var(--line);
  border-radius: 8px;
}

.state-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 8px 10px;
  border: 1px solid var(--red-line);
  border-radius: 7px;
  background: var(--red-tint);
  color: var(--red);
  font-size: 11.5px;
}

.overdue {
  color: var(--red);
  font-weight: 600;
}

.empty {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.pager {
  display: flex;
  justify-content: flex-end;
}

.full {
  width: 100%;
}
</style>
