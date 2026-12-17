<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { Plus, Refresh, Search } from '@element-plus/icons-vue';
import { newIdempotencyKey } from '@/api/platform-http';
import { platformInspectionApi } from '@/api/platform-inspections';
import { platformTenantApi } from '@/api/platform-tenants';
import { platformTicketApi } from '@/api/platform-tickets';
import type {
  InspectionListItem,
  InspectionTemplateItem,
  PlatformShop,
} from '@/types/platform';
import { stamp } from '@/utils/format';

const loading = ref(false);
const error = ref('');
const list = ref<InspectionListItem[]>([]);
const total = ref(0);
const shops = ref<PlatformShop[]>([]);
const template = ref<InspectionTemplateItem[]>([]);

const filters = reactive({
  shopId: '',
  result: '',
  range: [] as string[],
  page: 1,
  pageSize: 20,
});

const resultOptions = [
  { value: 'PASS', label: '全部通过' },
  { value: 'FAIL', label: '存在问题' },
];

const hasFilter = computed(() => Boolean(filters.shopId || filters.result || filters.range.length));

async function load(): Promise<void> {
  loading.value = true;
  error.value = '';
  try {
    const result = await platformInspectionApi.list({
      shopId: filters.shopId || undefined,
      result: filters.result || undefined,
      from: filters.range[0] || undefined,
      to: filters.range[1] || undefined,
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

function reset(): void {
  filters.shopId = '';
  filters.result = '';
  filters.range = [];
  filters.page = 1;
  void load();
}

// ---------------- 发起巡检 ----------------

const drawerOpen = ref(false);
const submitting = ref(false);
const submitKey = ref(newIdempotencyKey());
const form = reactive({
  shopId: '',
  note: '',
  readyMarked: false,
});
const checks = ref<Record<string, boolean>>({});
const itemNotes = ref<Record<string, string>>({});

const failedItems = computed(() =>
  template.value.filter((item) => checks.value[item.itemCode] === false),
);
const allPassed = computed(() => failedItems.value.length === 0);

function openDrawer(): void {
  form.shopId = filters.shopId || '';
  form.note = '';
  form.readyMarked = false;
  checks.value = Object.fromEntries(template.value.map((item) => [item.itemCode, true]));
  itemNotes.value = {};
  submitKey.value = newIdempotencyKey();
  drawerOpen.value = true;
}

function toggleAll(passed: boolean): void {
  checks.value = Object.fromEntries(template.value.map((item) => [item.itemCode, passed]));
}

async function submit(): Promise<void> {
  if (!form.shopId) {
    ElMessage.warning('请选择巡检门店');
    return;
  }
  submitting.value = true;
  try {
    const created = await platformInspectionApi.create(
      {
        shopId: form.shopId,
        items: template.value.map((item) => ({
          itemCode: item.itemCode,
          passed: checks.value[item.itemCode] !== false,
          note: itemNotes.value[item.itemCode]?.trim() || undefined,
        })),
        note: form.note.trim() || undefined,
        readyMarked: form.readyMarked,
      },
      submitKey.value,
    );
    ElMessage.success(
      created.result === 'PASS'
        ? `巡检已提交：${created.totalItems}/${created.totalItems} 通过`
        : `巡检已提交：${created.passedItems}/${created.totalItems} 通过`,
    );
    drawerOpen.value = false;
    submitKey.value = newIdempotencyKey();
    await load();

    if (created.failedItems.length) {
      void askCreateTicket(created.inspectionId, created.failedItems, created.inspectionNo);
    }
  } catch {
    submitKey.value = newIdempotencyKey();
  } finally {
    submitting.value = false;
  }
}

async function askCreateTicket(
  inspectionId: string,
  failed: string[],
  inspectionNo: string,
): Promise<void> {
  try {
    await ElMessageBox.confirm(
      `有 ${failed.length} 项未通过：${failed.join('、')}。是否转成工单跟进整改？`,
      '问题项转工单',
      { confirmButtonText: '转工单', cancelButtonText: '暂不', type: 'warning' },
    );
  } catch {
    return;
  }
  await createTicket(inspectionId, failed, inspectionNo);
}

async function createTicket(inspectionId: string, failed: string[], inspectionNo: string): Promise<void> {
  try {
    const ticket = await platformTicketApi.create(
      {
        type: 'INSPECTION',
        shopId: form.shopId || filters.shopId || undefined,
        subject: `[巡检] ${inspectionNo} 问题项整改`,
        description: `巡检单 ${inspectionNo}（ID ${inspectionId}）未通过项：${failed.join('、')}。请门店整改后复检。`,
        priority: failed.length >= 3 ? 'P1' : 'P2',
      },
      newIdempotencyKey(),
    );
    ElMessage.success(`已建工单 ${ticket.ticketNo}`);
  } catch {
    // 建单失败不回滚巡检结果
  }
}

/** 列表行：问题项直接转工单（带门店/检查项上下文） */
async function createTicketFromRow(row: InspectionListItem): Promise<void> {
  try {
    const detail = await platformInspectionApi.detail(row.inspectionId);
    const failed = detail.items.filter((item) => !item.passed).map((item) => item.itemLabel);
    const ticket = await platformTicketApi.create(
      {
        type: 'INSPECTION',
        shopId: row.shopId,
        subject: `[巡检] ${row.inspectionNo} 问题项整改`,
        description: `巡检单 ${row.inspectionNo} 未通过项：${failed.join('、') || '无'}。巡检时间 ${stamp(row.inspectedAt)}。`,
        priority: failed.length >= 3 ? 'P1' : 'P2',
      },
      newIdempotencyKey(),
    );
    ElMessage.success(`已建工单 ${ticket.ticketNo}`);
  } catch {
    // 拦截器已提示
  }
}

onMounted(async () => {
  try {
    const result = await platformTenantApi.shops({ page: 1, pageSize: 100 });
    shops.value = result.list.filter((shop) => shop.opsStatus === 'READY' || shop.opsStatus === 'ONBOARDING');
  } catch {
    shops.value = [];
  }
  try {
    const result = await platformInspectionApi.template();
    template.value = result.items;
  } catch {
    template.value = [];
  }
  await load();
});
</script>

<template>
  <div class="page">
    <div class="page-head">
      <div>
        <div class="page-title">门店巡检</div>
        <div class="page-sub">12 项逐项结果 · 提交后不可修改，复检请次日新建 · 问题项可转工单</div>
      </div>
      <div class="head-actions">
        <el-button size="small" :icon="Refresh" :loading="loading" @click="load">刷新</el-button>
        <el-button type="primary" size="small" :icon="Plus" @click="openDrawer">发起巡检</el-button>
      </div>
    </div>

    <div class="filter-bar">
      <el-select v-model="filters.shopId" size="small" clearable placeholder="全部门店" class="w-shop" @change="search">
        <el-option v-for="shop in shops" :key="shop.shopId" :label="shop.name" :value="shop.shopId" />
      </el-select>
      <el-select v-model="filters.result" size="small" clearable placeholder="巡检结果" class="w-result" @change="search">
        <el-option v-for="item in resultOptions" :key="item.value" :label="item.label" :value="item.value" />
      </el-select>
      <el-date-picker
        v-model="filters.range"
        type="daterange"
        size="small"
        value-format="YYYY-MM-DD"
        start-placeholder="开始日期"
        end-placeholder="结束日期"
        class="w-date"
        @change="search"
      />
      <el-button type="primary" size="small" :loading="loading" @click="search">
        <el-icon><Search /></el-icon>
        筛选
      </el-button>
      <el-button v-if="hasFilter" size="small" text @click="reset">重置</el-button>
      <div class="spacer" />
      <span class="small muted">共 {{ total }} 条</span>
    </div>

    <div v-if="error" class="state-bar">
      <span>{{ error }}</span>
      <el-button size="small" text @click="load">重试</el-button>
    </div>

    <div class="table-wrap">
      <el-table v-loading="loading" :data="list" size="small" row-key="inspectionId" empty-text="本月还没有巡检记录">
        <el-table-column label="巡检单号" width="176">
          <template #default="{ row }">
            <span class="mono small">{{ row.inspectionNo }}</span>
          </template>
        </el-table-column>
        <el-table-column label="门店" min-width="140">
          <template #default="{ row }">
            <span class="strong">{{ row.shopName }}</span>
          </template>
        </el-table-column>
        <el-table-column label="结果" width="92">
          <template #default="{ row }">
            <el-tag size="small" :type="row.result === 'PASS' ? 'success' : 'danger'">
              {{ row.result === 'PASS' ? '全部通过' : '存在问题' }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column label="得分" width="92">
          <template #default="{ row }">
            <span class="mono small">{{ row.passedItems }} / {{ row.totalItems }}</span>
          </template>
        </el-table-column>
        <el-table-column label="可营业" width="82">
          <template #default="{ row }">
            <span class="small">{{ row.readyMarked ? '已标记' : '—' }}</span>
          </template>
        </el-table-column>
        <el-table-column label="巡检人" width="100">
          <template #default="{ row }">{{ row.inspectorName ?? '—' }}</template>
        </el-table-column>
        <el-table-column label="巡检时间" width="146">
          <template #default="{ row }">
            <span class="mono small">{{ stamp(row.inspectedAt) }}</span>
          </template>
        </el-table-column>
        <el-table-column label="备注" min-width="150">
          <template #default="{ row }">
            <span class="small muted">{{ row.note || '—' }}</span>
          </template>
        </el-table-column>
        <el-table-column label="操作" width="86" fixed="right">
          <template #default="{ row }">
            <el-button
              v-if="row.failedItems > 0"
              link
              type="primary"
              size="small"
              @click="createTicketFromRow(row as InspectionListItem)"
            >
              转工单
            </el-button>
            <span v-else class="small muted">—</span>
          </template>
        </el-table-column>
      </el-table>
    </div>

    <div v-if="!loading && !list.length && !hasFilter" class="empty">
      <div>本月还没有巡检记录。巡检提交后不可修改，请逐项确认后再提交。</div>
      <el-button type="primary" size="small" :icon="Plus" @click="openDrawer">发起巡检</el-button>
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

    <el-drawer v-model="drawerOpen" title="发起巡检" size="480px" :close-on-click-modal="false">
      <el-form label-width="76px" size="small">
        <el-form-item label="门店" required>
          <el-select v-model="form.shopId" placeholder="选择门店" class="full">
            <el-option v-for="shop in shops" :key="shop.shopId" :label="`${shop.name}（${shop.city}）`" :value="shop.shopId" />
          </el-select>
        </el-form-item>
      </el-form>

      <div class="check-toolbar">
        <span class="small muted">共 {{ template.length }} 项</span>
        <div class="spacer" />
        <el-button link size="small" @click="toggleAll(true)">全部通过</el-button>
        <el-button link size="small" @click="toggleAll(false)">全部不通过</el-button>
      </div>

      <div class="check-list">
        <div v-for="item in template" :key="item.itemCode" class="check-row">
          <div class="check-main">
            <span class="check-label">{{ item.itemLabel }}</span>
            <el-switch
              v-model="checks[item.itemCode]"
              size="small"
              inline-prompt
              active-text="通过"
              inactive-text="不通过"
            />
          </div>
          <el-input
            v-if="checks[item.itemCode] === false"
            v-model="itemNotes[item.itemCode]"
            size="small"
            maxlength="200"
            placeholder="请描述问题（选填）"
            class="check-note"
          />
        </div>
      </div>

      <el-form label-width="76px" size="small" class="tail-form">
        <el-form-item label="整体备注">
          <el-input v-model="form.note" type="textarea" :rows="2" maxlength="300" show-word-limit />
        </el-form-item>
        <el-form-item label="标记可营业">
          <el-checkbox v-model="form.readyMarked" :disabled="!allPassed">
            本次巡检后标记门店可营业
          </el-checkbox>
        </el-form-item>
      </el-form>

      <div v-if="!allPassed" class="drawer-hint">
        未通过 {{ failedItems.length }} 项：{{ failedItems.map((item) => item.itemLabel).join('、') }}。提交后可一键转工单。
      </div>

      <template #footer>
        <el-button size="small" @click="drawerOpen = false">取消</el-button>
        <el-button type="primary" size="small" :loading="submitting" @click="submit">提交巡检</el-button>
      </template>
    </el-drawer>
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

.w-shop {
  width: 168px;
}

.w-result {
  width: 128px;
}

.w-date {
  width: 230px !important;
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

.check-toolbar {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 6px 0;
  border-bottom: 1px solid var(--line-2);
}

.check-list {
  display: flex;
  flex-direction: column;
}

.check-row {
  padding: 7px 0;
  border-bottom: 1px solid var(--line-2);
}

.check-main {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.check-label {
  font-size: 12.5px;
  color: var(--ink-2);
}

.check-note {
  margin-top: 6px;
}

.tail-form {
  margin-top: 10px;
}

.drawer-hint {
  padding: 8px 10px;
  border: 1px solid var(--amber-line);
  border-radius: 7px;
  background: var(--amber-tint);
  color: var(--amber);
  font-size: 11px;
  line-height: 1.7;
}

@media (max-width: 1100px) {
  .w-shop,
  .w-result,
  .w-date {
    width: calc(50% - 4px) !important;
  }
}
</style>
