<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { ElMessage, type FormInstance, type FormRules } from 'element-plus';
import { Plus, Refresh } from '@element-plus/icons-vue';
import { newIdempotencyKey } from '@/api/platform-http';
import { platformBannerApi } from '@/api/platform-config';
import { platformTenantApi } from '@/api/platform-tenants';
import type { BannerItem, CreateBannerPayload, PlatformShop, PlatformTenant } from '@/types/platform';
import { stamp } from '@/utils/format';

const loading = ref(false);
const error = ref('');
const list = ref<BannerItem[]>([]);
const total = ref(0);
const tenants = ref<PlatformTenant[]>([]);
const shops = ref<PlatformShop[]>([]);

const filters = reactive({
  scopeType: '',
  position: '',
  status: '',
  page: 1,
  pageSize: 20,
});

const scopeOptions = [
  { value: 'PLATFORM', label: '平台级' },
  { value: 'TENANT', label: '租户级' },
  { value: 'SHOP', label: '门店级' },
];

const positionOptions = [
  { value: 'MINI_HOME', label: '小程序首页' },
  { value: 'MINI_SHOP', label: '门店页' },
  { value: 'MINI_ACTIVITY', label: '活动页' },
];

const statusMetaMap: Record<string, { label: string; type: 'success' | 'warning' | 'info' | 'danger' }> = {
  DRAFT: { label: '草稿', type: 'info' },
  PUBLISHED: { label: '已发布', type: 'success' },
  OFFLINE: { label: '已下线', type: 'warning' },
};

function statusMeta(row: BannerItem): { label: string; type: 'success' | 'warning' | 'info' | 'danger' } {
  if (row.status === 'PUBLISHED' && row.expired) {
    return { label: '已过期', type: 'danger' };
  }
  return statusMetaMap[row.status] ?? { label: row.status, type: 'info' };
}

const hasFilter = computed(() => Boolean(filters.scopeType || filters.position || filters.status));

async function load(): Promise<void> {
  loading.value = true;
  error.value = '';
  try {
    const result = await platformBannerApi.list({
      scopeType: filters.scopeType || undefined,
      position: filters.position || undefined,
      status: filters.status || undefined,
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

function reset(): void {
  filters.scopeType = '';
  filters.position = '';
  filters.status = '';
  filters.page = 1;
  void load();
}

// ---------------- 新建 ----------------

const drawerOpen = ref(false);
const submitting = ref(false);
const formRef = ref<FormInstance>();
const submitKey = ref(newIdempotencyKey());

const form = reactive({
  scopeType: 'PLATFORM' as 'PLATFORM' | 'TENANT' | 'SHOP',
  tenantId: '',
  shopId: '',
  position: 'MINI_HOME' as 'MINI_HOME' | 'MINI_SHOP' | 'MINI_ACTIVITY',
  title: '',
  imageUrl: '',
  linkType: 'NONE' as 'NONE' | 'THEME' | 'SLOT' | 'ACTIVITY' | 'PAGE',
  linkValue: '',
  startAt: '',
  endAt: '',
  sortNo: 0,
});

const rules: FormRules = {
  title: [
    { required: true, message: '请填写标题', trigger: 'blur' },
    { min: 2, max: 60, message: '标题 2-60 字', trigger: 'blur' },
  ],
  imageUrl: [{ required: true, message: '请填写素材地址', trigger: 'blur' }],
  startAt: [{ required: true, message: '请选择生效时间', trigger: 'change' }],
  endAt: [{ required: true, message: '请选择失效时间', trigger: 'change' }],
};

const timeError = computed(() => {
  if (!form.startAt || !form.endAt) return '';
  return form.endAt <= form.startAt ? '失效时间必须晚于生效时间' : '';
});

const linkError = computed(() => {
  if (form.linkType === 'NONE') return '';
  return form.linkValue.trim() ? '' : '该跳转类型必须填写跳转值';
});

const canSubmit = computed(() => !timeError.value && !linkError.value);

function openDrawer(): void {
  form.scopeType = 'PLATFORM';
  form.tenantId = tenants.value[0]?.id ?? '';
  form.shopId = '';
  form.position = 'MINI_HOME';
  form.title = '';
  form.imageUrl = '';
  form.linkType = 'NONE';
  form.linkValue = '';
  form.startAt = '';
  form.endAt = '';
  form.sortNo = 0;
  submitKey.value = newIdempotencyKey();
  drawerOpen.value = true;
}

async function submit(): Promise<void> {
  if (!formRef.value) {
    return;
  }
  const valid = await formRef.value.validate().catch(() => false);
  if (!valid || !canSubmit.value) {
    return;
  }
  const payload: CreateBannerPayload = {
    scopeType: form.scopeType,
    tenantId: form.scopeType === 'TENANT' ? form.tenantId : form.scopeType === 'SHOP' ? form.tenantId || undefined : undefined,
    shopId: form.scopeType === 'SHOP' ? form.shopId : undefined,
    position: form.position,
    title: form.title.trim(),
    imageUrl: form.imageUrl.trim(),
    linkType: form.linkType,
    linkValue: form.linkType === 'NONE' ? undefined : form.linkValue.trim(),
    startAt: form.startAt,
    endAt: form.endAt,
    sortNo: form.sortNo,
  };
  submitting.value = true;
  try {
    await platformBannerApi.create(payload, submitKey.value);
    ElMessage.success('运营位已创建（草稿），发布后玩家端才展示');
    drawerOpen.value = false;
    submitKey.value = newIdempotencyKey();
    await load();
  } catch {
    submitKey.value = newIdempotencyKey();
  } finally {
    submitting.value = false;
  }
}

async function publish(row: BannerItem): Promise<void> {
  submitting.value = true;
  try {
    await platformBannerApi.publish(row.id);
    ElMessage.success('已发布');
    await load();
  } finally {
    submitting.value = false;
  }
}

onMounted(async () => {
  try {
    tenants.value = (await platformTenantApi.tenants({ page: 1, pageSize: 100 })).list;
  } catch {
    tenants.value = [];
  }
  try {
    shops.value = (await platformTenantApi.shops({ page: 1, pageSize: 100 })).list;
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
        <div class="page-title">运营位</div>
        <div class="page-sub">平台 / 租户 / 门店三级 · 过期自动下线 · 发布前需素材完整</div>
      </div>
      <div class="head-actions">
        <el-button size="small" :icon="Refresh" :loading="loading" @click="load">刷新</el-button>
        <el-button type="primary" size="small" :icon="Plus" @click="openDrawer">新建运营位</el-button>
      </div>
    </div>

    <div class="filter-bar">
      <el-select v-model="filters.scopeType" size="small" clearable placeholder="作用域" class="w-scope" @change="load">
        <el-option v-for="item in scopeOptions" :key="item.value" :label="item.label" :value="item.value" />
      </el-select>
      <el-select v-model="filters.position" size="small" clearable placeholder="位置" class="w-position" @change="load">
        <el-option v-for="item in positionOptions" :key="item.value" :label="item.label" :value="item.value" />
      </el-select>
      <el-select v-model="filters.status" size="small" clearable placeholder="状态" class="w-status" @change="load">
        <el-option label="草稿" value="DRAFT" />
        <el-option label="已发布" value="PUBLISHED" />
        <el-option label="已下线" value="OFFLINE" />
      </el-select>
      <el-button v-if="hasFilter" size="small" text @click="reset">重置</el-button>
      <div class="spacer" />
      <span class="small muted">共 {{ total }} 条</span>
    </div>

    <div v-if="error" class="state-bar">
      <span>{{ error }}</span>
      <el-button size="small" text @click="load">重试</el-button>
    </div>

    <div class="table-wrap">
      <el-table v-loading="loading" :data="list" size="small" row-key="id" empty-text="还没有运营位">
        <el-table-column label="标题 · 位置" min-width="190" fixed>
          <template #default="{ row }">
            <div class="strong">{{ row.title }}</div>
            <div class="small muted">
              {{ scopeOptions.find((item) => item.value === row.scopeType)?.label ?? row.scopeType }}
              · {{ positionOptions.find((item) => item.value === row.position)?.label ?? row.position }}
              <span v-if="row.shopName"> · {{ row.shopName }}</span>
              <span v-else-if="row.tenantName"> · {{ row.tenantName }}</span>
            </div>
          </template>
        </el-table-column>
        <el-table-column label="生效期" width="220">
          <template #default="{ row }">
            <span class="mono small">{{ stamp(row.startAt) }} → {{ stamp(row.endAt) }}</span>
          </template>
        </el-table-column>
        <el-table-column label="状态" width="90">
          <template #default="{ row }">
            <el-tag size="small" :type="statusMeta(row as BannerItem).type">{{ statusMeta(row as BannerItem).label }}</el-tag>
          </template>
        </el-table-column>
        <el-table-column label="跳转" width="140">
          <template #default="{ row }">
            <span class="small muted">{{ row.linkType === 'NONE' ? '无' : `${row.linkType}：${row.linkValue ?? ''}` }}</span>
          </template>
        </el-table-column>
        <el-table-column label="排序" width="70">
          <template #default="{ row }"><span class="mono small">{{ row.sortNo }}</span></template>
        </el-table-column>
        <el-table-column label="操作" width="90" fixed="right">
          <template #default="{ row }">
            <el-button
              v-if="row.status !== 'PUBLISHED'"
              link
              type="primary"
              size="small"
              :loading="submitting"
              @click="publish(row as BannerItem)"
            >
              发布
            </el-button>
            <span v-else class="small muted">已上线</span>
          </template>
        </el-table-column>
      </el-table>
    </div>

    <div v-if="!loading && !list.length && !error" class="empty">
      <div>还没有运营位。过期运营位会在列表读取时自动下线。</div>
      <el-button type="primary" size="small" :icon="Plus" @click="openDrawer">新建运营位</el-button>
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

    <el-drawer v-model="drawerOpen" title="新建运营位" size="460px" :close-on-click-modal="false">
      <el-form ref="formRef" :model="form" :rules="rules" label-width="86px" size="small">
        <el-form-item label="作用域">
          <el-radio-group v-model="form.scopeType">
            <el-radio-button value="PLATFORM">平台</el-radio-button>
            <el-radio-button value="TENANT">租户</el-radio-button>
            <el-radio-button value="SHOP">门店</el-radio-button>
          </el-radio-group>
        </el-form-item>
        <el-form-item v-if="form.scopeType !== 'PLATFORM'" label="租户">
          <el-select v-model="form.tenantId" class="full" placeholder="选择租户">
            <el-option v-for="tenant in tenants" :key="tenant.id" :label="tenant.name" :value="tenant.id" />
          </el-select>
        </el-form-item>
        <el-form-item v-if="form.scopeType === 'SHOP'" label="门店">
          <el-select v-model="form.shopId" class="full" placeholder="选择门店">
            <el-option v-for="shop in shops" :key="shop.shopId" :label="shop.name" :value="shop.shopId" />
          </el-select>
        </el-form-item>
        <el-form-item label="位置">
          <el-select v-model="form.position" class="full">
            <el-option v-for="item in positionOptions" :key="item.value" :label="item.label" :value="item.value" />
          </el-select>
        </el-form-item>
        <el-form-item label="标题" prop="title">
          <el-input v-model="form.title" maxlength="60" show-word-limit />
        </el-form-item>
        <el-form-item label="素材地址" prop="imageUrl">
          <el-input v-model="form.imageUrl" maxlength="500" placeholder="https://…" />
        </el-form-item>
        <el-form-item label="跳转">
          <el-select v-model="form.linkType" class="full">
            <el-option label="无跳转" value="NONE" />
            <el-option label="主题" value="THEME" />
            <el-option label="场次" value="SLOT" />
            <el-option label="活动" value="ACTIVITY" />
            <el-option label="页面" value="PAGE" />
          </el-select>
        </el-form-item>
        <el-form-item v-if="form.linkType !== 'NONE'" label="跳转值">
          <el-input v-model="form.linkValue" maxlength="200" placeholder="themeId / 活动码 / 页面路径" />
        </el-form-item>
        <el-form-item label="生效时间" prop="startAt">
          <el-date-picker
            v-model="form.startAt"
            type="datetime"
            value-format="YYYY-MM-DD HH:mm"
            placeholder="开始"
            class="full"
          />
        </el-form-item>
        <el-form-item label="失效时间" prop="endAt">
          <el-date-picker
            v-model="form.endAt"
            type="datetime"
            value-format="YYYY-MM-DD HH:mm"
            placeholder="结束"
            class="full"
          />
        </el-form-item>
        <el-form-item label="排序">
          <el-input-number v-model="form.sortNo" :min="0" :max="9999" size="small" />
        </el-form-item>
      </el-form>
      <div v-if="timeError || linkError" class="hint bad">{{ timeError || linkError }}</div>
      <div v-else class="hint">创建为草稿；发布后玩家端仅在生效期内渲染，过期由服务端自动下线。</div>
      <template #footer>
        <el-button size="small" @click="drawerOpen = false">取消</el-button>
        <el-button type="primary" size="small" :loading="submitting" :disabled="!canSubmit" @click="submit">
          创建草稿
        </el-button>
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

.w-scope {
  width: 110px;
}

.w-position {
  width: 132px;
}

.w-status {
  width: 110px;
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

.hint {
  padding: 8px 10px;
  border: 1px solid var(--line-2);
  border-radius: 7px;
  background: var(--panel-2);
  color: var(--muted);
  font-size: 11px;
  line-height: 1.7;
}

.hint.bad {
  border-color: var(--red-line);
  background: var(--red-tint);
  color: var(--red);
}

.full {
  width: 100%;
}
</style>
