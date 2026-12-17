<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { useRouter } from 'vue-router';
import { ElMessage, type FormInstance, type FormRules } from 'element-plus';
import { Plus, Refresh, Search } from '@element-plus/icons-vue';
import { newIdempotencyKey } from '@/api/platform-http';
import { platformTenantApi } from '@/api/platform-tenants';
import type { CreateShopPayload, PlatformShop, PlatformTenant } from '@/types/platform';
import { stamp } from '@/utils/format';

const router = useRouter();

const loading = ref(false);
const error = ref('');
const list = ref<PlatformShop[]>([]);
const total = ref(0);
const tenants = ref<PlatformTenant[]>([]);

const filters = reactive({
  tenantId: '',
  opsStatus: '',
  keyword: '',
  page: 1,
  pageSize: 20,
});

const statusOptions = [
  { value: 'PENDING', label: '待提交' },
  { value: 'ONBOARDING', label: '待复核' },
  { value: 'READY', label: '可营业' },
  { value: 'SUSPENDED', label: '已停用' },
];

function opsStatusMeta(status: string): { label: string; type: 'info' | 'warning' | 'success' | 'danger' } {
  if (status === 'PENDING') return { label: '待提交', type: 'info' };
  if (status === 'ONBOARDING') return { label: '待复核', type: 'warning' };
  if (status === 'READY') return { label: '可营业', type: 'success' };
  if (status === 'SUSPENDED') return { label: '已停用', type: 'danger' };
  return { label: status, type: 'info' };
}

const hasFilter = computed(() => Boolean(filters.tenantId || filters.opsStatus || filters.keyword));
const pendingCount = computed(
  () => list.value.filter((row) => row.opsStatus === 'PENDING' || row.opsStatus === 'ONBOARDING').length,
);

async function load(): Promise<void> {
  loading.value = true;
  error.value = '';
  try {
    const result = await platformTenantApi.shops({
      tenantId: filters.tenantId || undefined,
      opsStatus: filters.opsStatus || undefined,
      keyword: filters.keyword.trim() || undefined,
      page: filters.page,
      pageSize: filters.pageSize,
    });
    list.value = result.list;
    total.value = result.total;
  } catch {
    // 保留上次数据，只标记刷新失败（AC-B31-11）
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
  filters.tenantId = '';
  filters.opsStatus = '';
  filters.keyword = '';
  filters.page = 1;
  void load();
}

// ---------------- 开户抽屉 ----------------

const drawerOpen = ref(false);
const submitting = ref(false);
const formRef = ref<FormInstance>();
/** 同一次提交重试复用同一幂等键 */
const submitKey = ref(newIdempotencyKey());

const form = reactive<CreateShopPayload>({
  tenantId: '1',
  name: '',
  city: '',
  address: '',
  phone: '',
  businessOpenTime: '10:00',
  businessCloseTime: '22:00',
  managerPhone: '',
  managerName: '',
});

const rules: FormRules = {
  tenantId: [{ required: true, message: '请选择租户', trigger: 'change' }],
  name: [
    { required: true, message: '请填写门店名', trigger: 'blur' },
    { min: 2, max: 40, message: '门店名 2-40 字', trigger: 'blur' },
  ],
  city: [
    { required: true, message: '请填写城市', trigger: 'blur' },
    { min: 2, max: 32, message: '城市 2-32 字', trigger: 'blur' },
  ],
  address: [
    { required: true, message: '请填写地址', trigger: 'blur' },
    { min: 5, max: 200, message: '地址 5-200 字', trigger: 'blur' },
  ],
  phone: [{ required: true, message: '请填写门店电话', trigger: 'blur' }],
  managerPhone: [
    { required: true, message: '请填写店长手机号', trigger: 'blur' },
    { pattern: /^1\d{10}$/, message: '应为 11 位手机号', trigger: 'blur' },
  ],
  managerName: [
    { required: true, message: '请填写店长姓名', trigger: 'blur' },
    { min: 2, max: 40, message: '姓名 2-40 字', trigger: 'blur' },
  ],
};

function openDrawer(): void {
  form.name = '';
  form.city = '';
  form.address = '';
  form.phone = '';
  form.managerPhone = '';
  form.managerName = '';
  form.tenantId = tenants.value[0]?.id ?? '1';
  form.businessOpenTime = '10:00';
  form.businessCloseTime = '22:00';
  submitKey.value = newIdempotencyKey();
  drawerOpen.value = true;
}

async function submit(): Promise<void> {
  if (!formRef.value) {
    return;
  }
  const valid = await formRef.value.validate().catch(() => false);
  if (!valid) {
    return;
  }
  submitting.value = true;
  try {
    const created = await platformTenantApi.createShop(
      { ...form, name: form.name.trim(), city: form.city.trim() },
      submitKey.value,
    );
    ElMessage.success(`门店已创建（${created.opsStatus === 'PENDING' ? '待提交复核' : created.opsStatus}）`);
    drawerOpen.value = false;
    submitKey.value = newIdempotencyKey();
    await load();
    void router.push({ name: 'platform-onboard-detail', params: { shopId: created.shopId } });
  } catch {
    // 失败保留已填内容与同一幂等键，便于原样重试
    submitKey.value = newIdempotencyKey();
  } finally {
    submitting.value = false;
  }
}

onMounted(async () => {
  try {
    const result = await platformTenantApi.tenants({ page: 1, pageSize: 100 });
    tenants.value = result.list;
    form.tenantId = result.list[0]?.id ?? '1';
  } catch {
    tenants.value = [];
  }
  await load();
});
</script>

<template>
  <div class="page">
    <div class="page-head">
      <div>
        <div class="page-title">门店开户</div>
        <div class="page-sub">在租户下开门店并初始化店长账号 · 提交后由另一平台账号复核</div>
      </div>
      <div class="head-actions">
        <el-button size="small" :icon="Refresh" :loading="loading" @click="load">刷新</el-button>
        <el-button type="primary" size="small" :icon="Plus" @click="openDrawer">开通门店</el-button>
      </div>
    </div>

    <div class="filter-bar">
      <el-select v-model="filters.tenantId" size="small" clearable placeholder="全部租户" class="w-tenant" @change="search">
        <el-option v-for="tenant in tenants" :key="tenant.id" :label="tenant.name" :value="tenant.id" />
      </el-select>
      <el-select v-model="filters.opsStatus" size="small" clearable placeholder="开通状态" class="w-status" @change="search">
        <el-option v-for="item in statusOptions" :key="item.value" :label="item.label" :value="item.value" />
      </el-select>
      <el-input
        v-model="filters.keyword"
        size="small"
        clearable
        placeholder="门店名 / 城市 / 租户"
        class="w-keyword"
        :prefix-icon="Search"
        @keyup.enter="search"
        @clear="search"
      />
      <el-button type="primary" size="small" :loading="loading" @click="search">筛选</el-button>
      <el-button v-if="hasFilter" size="small" text @click="reset">重置</el-button>
      <div class="spacer" />
      <span class="small muted">共 {{ total }} 家 · 待处理 {{ pendingCount }}</span>
    </div>

    <div v-if="error" class="state-bar">
      <span>{{ error }}</span>
      <el-button size="small" text @click="load">重试</el-button>
    </div>

    <div class="table-wrap">
      <el-table
        v-loading="loading"
        :data="list"
        size="small"
        row-key="shopId"
        empty-text="暂无待开通门店"
      >
        <el-table-column label="门店 · 城市" min-width="180" fixed>
          <template #default="{ row }">
            <div class="strong">{{ row.name }}</div>
            <div class="small muted">{{ row.city }} · {{ row.tenantName }}</div>
          </template>
        </el-table-column>
        <el-table-column label="开通状态" width="96">
          <template #default="{ row }">
            <el-tag size="small" :type="opsStatusMeta(row.opsStatus).type">
              {{ opsStatusMeta(row.opsStatus).label }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column label="等待时长" width="110">
          <template #default="{ row }">
            <span
              v-if="row.opsStatus === 'PENDING' || row.opsStatus === 'ONBOARDING'"
              :class="['mono', 'small', { overdue: row.waitingHours >= 24 }]"
            >
              {{ row.waitingHours < 1 ? '不足 1 小时' : `${row.waitingHours.toFixed(1)} 小时` }}
            </span>
            <span v-else class="small muted">—</span>
          </template>
        </el-table-column>
        <el-table-column label="店长" width="130">
          <template #default="{ row }">
            <div class="small">{{ row.managerName ?? '—' }}</div>
            <div class="mono small muted">{{ row.managerPhoneMasked || '—' }}</div>
          </template>
        </el-table-column>
        <el-table-column label="主题 / 待审" width="96">
          <template #default="{ row }">
            <span class="mono small">{{ row.themeCount }} / {{ row.pendingReviewCount }}</span>
          </template>
        </el-table-column>
        <el-table-column label="创建时间" width="140">
          <template #default="{ row }">
            <span class="mono small">{{ stamp(row.createdAt) }}</span>
          </template>
        </el-table-column>
        <el-table-column label="操作" width="88" fixed="right">
          <template #default="{ row }">
            <el-button
              link
              type="primary"
              size="small"
              @click="router.push({ name: 'platform-onboard-detail', params: { shopId: row.shopId } })"
            >
              {{ row.opsStatus === 'ONBOARDING' ? '去复核' : '查看' }}
            </el-button>
          </template>
        </el-table-column>
      </el-table>
    </div>

    <div v-if="!loading && !list.length && !hasFilter" class="empty">
      <div>还没有门店。V1 只有一个默认租户，开户 = 在默认租户下开门店。</div>
      <el-button type="primary" size="small" :icon="Plus" @click="openDrawer">开通第一家店</el-button>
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

    <el-drawer v-model="drawerOpen" title="开通门店" size="440px" :close-on-click-modal="false">
      <el-form ref="formRef" :model="form" :rules="rules" label-width="92px" size="small">
        <el-form-item label="租户" prop="tenantId">
          <el-select v-model="form.tenantId" placeholder="选择租户" class="full">
            <el-option v-for="tenant in tenants" :key="tenant.id" :label="`${tenant.name}（${tenant.tenantNo}）`" :value="tenant.id" />
          </el-select>
        </el-form-item>
        <el-form-item label="门店名" prop="name">
          <el-input v-model="form.name" maxlength="40" show-word-limit placeholder="如：静安店" />
        </el-form-item>
        <el-form-item label="城市" prop="city">
          <el-input v-model="form.city" maxlength="32" placeholder="如：上海" />
        </el-form-item>
        <el-form-item label="地址" prop="address">
          <el-input v-model="form.address" type="textarea" :rows="2" maxlength="200" show-word-limit />
        </el-form-item>
        <el-form-item label="门店电话" prop="phone">
          <el-input v-model="form.phone" maxlength="20" placeholder="手机号或座机" />
        </el-form-item>
        <el-form-item label="营业时段">
          <div class="time-row">
            <el-time-select v-model="form.businessOpenTime" start="06:00" step="00:30" end="23:30" placeholder="开始" />
            <span class="muted">至</span>
            <el-time-select v-model="form.businessCloseTime" start="06:00" step="00:30" end="23:30" placeholder="结束" />
          </div>
        </el-form-item>

        <div class="form-divider">初始化店长</div>
        <el-form-item label="店长姓名" prop="managerName">
          <el-input v-model="form.managerName" maxlength="40" />
        </el-form-item>
        <el-form-item label="店长手机" prop="managerPhone">
          <el-input v-model="form.managerPhone" maxlength="11" placeholder="用于登录门店端" />
        </el-form-item>
        <div class="drawer-hint">
          将创建：1 个门店（待提交） + 1 个门店规则默认配置 + 店长账号与店长角色绑定。重复提交使用同一 Idempotency-Key，不会重复建店。
        </div>
      </el-form>

      <template #footer>
        <el-button size="small" @click="drawerOpen = false">取消</el-button>
        <el-button type="primary" size="small" :loading="submitting" @click="submit">创建并提交复核</el-button>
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

.w-tenant {
  width: 160px;
}

.w-status {
  width: 112px;
}

.w-keyword {
  width: 200px;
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

.time-row {
  display: flex;
  align-items: center;
  gap: 6px;
}

.form-divider {
  margin: 14px 0 8px;
  padding-bottom: 6px;
  border-bottom: 1px solid var(--line-2);
  color: var(--muted);
  font-size: 11px;
}

.drawer-hint {
  padding: 8px 10px;
  border: 1px solid var(--line-2);
  border-radius: 7px;
  background: var(--panel-2);
  color: var(--muted);
  font-size: 11px;
  line-height: 1.7;
}

@media (max-width: 1100px) {
  .w-tenant,
  .w-status,
  .w-keyword {
    width: calc(50% - 4px);
  }
}
</style>
