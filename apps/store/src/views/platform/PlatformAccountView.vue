<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { ElMessage, ElMessageBox, type FormInstance, type FormRules } from 'element-plus';
import { Plus, Refresh } from '@element-plus/icons-vue';
import { platformAccountApi } from '@/api/platform-config';
import type { PlatformAccountItem } from '@/types/platform';
import { PLATFORM_ROLE_LABELS, type PlatformRole } from '@/types/platform';
import { stamp } from '@/utils/format';

const loading = ref(false);
const error = ref('');
const list = ref<PlatformAccountItem[]>([]);
const total = ref(0);

const filters = reactive({ role: '', status: '', page: 1, pageSize: 20 });

const roleOptions = (Object.keys(PLATFORM_ROLE_LABELS) as PlatformRole[]).map((value) => ({
  value,
  label: PLATFORM_ROLE_LABELS[value],
}));

const hasFilter = computed(() => Boolean(filters.role || filters.status));

function roleLabel(code: string): string {
  return PLATFORM_ROLE_LABELS[code as PlatformRole] ?? code;
}

async function load(): Promise<void> {
  loading.value = true;
  error.value = '';
  try {
    const result = await platformAccountApi.list({
      role: filters.role || undefined,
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
  filters.role = '';
  filters.status = '';
  filters.page = 1;
  void load();
}

// ---------------- 新建 ----------------
const createOpen = ref(false);
const submitting = ref(false);
const formRef = ref<FormInstance>();
const form = reactive({ name: '', phone: '', roleCode: 'PLATFORM_CS' });

const rules: FormRules = {
  name: [
    { required: true, message: '请填写姓名', trigger: 'blur' },
    { min: 2, max: 40, message: '姓名 2-40 字', trigger: 'blur' },
  ],
  phone: [
    { required: true, message: '请填写手机号', trigger: 'blur' },
    { pattern: /^1\d{10}$/, message: '应为 11 位手机号', trigger: 'blur' },
  ],
  roleCode: [{ required: true, message: '请选择角色', trigger: 'change' }],
};

const initialPassword = ref('');

function openCreate(): void {
  form.name = '';
  form.phone = '';
  form.roleCode = 'PLATFORM_CS';
  initialPassword.value = '';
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
    const created = await platformAccountApi.create({
      name: form.name.trim(),
      phone: form.phone,
      roleCode: form.roleCode,
    });
    initialPassword.value = created.initialPassword;
    ElMessage.success('平台账号已创建，请线下转交初始口令');
    await load();
  } finally {
    submitting.value = false;
  }
}

async function disable(row: PlatformAccountItem): Promise<void> {
  let reason = '';
  try {
    const result = await ElMessageBox.prompt(
      `停用后该账号的令牌会在下一次请求立即失效。请填写原因（3-200 字）`,
      `停用账号 · ${row.name}`,
      {
        inputPlaceholder: '如：离职',
        inputValidator: (value: string) => {
          const text = (value ?? '').trim();
          if (text.length < 3) return '原因至少 3 个字';
          if (text.length > 200) return '原因最多 200 个字';
          return true;
        },
        confirmButtonText: '停用',
        cancelButtonText: '取消',
      },
    );
    reason = result.value.trim();
  } catch {
    return;
  }
  submitting.value = true;
  try {
    await platformAccountApi.disable(row.opsUserId, reason);
    ElMessage.success('账号已停用');
    await load();
  } finally {
    submitting.value = false;
  }
}

onMounted(load);
</script>

<template>
  <div class="page">
    <div class="page-head">
      <div>
        <div class="page-title">平台账号</div>
        <div class="page-sub">复用 ops_user / ops_role · 停用立即生效 · 不新建平台账号表</div>
      </div>
      <div class="head-actions">
        <el-button size="small" :icon="Refresh" :loading="loading" @click="load">刷新</el-button>
        <el-button type="primary" size="small" :icon="Plus" @click="openCreate">新建账号</el-button>
      </div>
    </div>

    <div class="filter-bar">
      <el-select v-model="filters.role" size="small" clearable placeholder="全部角色" class="w-role" @change="load">
        <el-option v-for="item in roleOptions" :key="item.value" :label="item.label" :value="item.value" />
      </el-select>
      <el-select v-model="filters.status" size="small" clearable placeholder="全部状态" class="w-status" @change="load">
        <el-option label="正常" value="ACTIVE" />
        <el-option label="已停用" value="DISABLED" />
      </el-select>
      <el-button v-if="hasFilter" size="small" text @click="reset">重置</el-button>
      <div class="spacer" />
      <span class="small muted">共 {{ total }} 个账号</span>
    </div>

    <div v-if="error" class="state-bar">
      <span>{{ error }}</span>
      <el-button size="small" text @click="load">重试</el-button>
    </div>

    <div class="table-wrap">
      <el-table v-loading="loading" :data="list" size="small" row-key="opsUserId" empty-text="暂无平台账号">
        <el-table-column label="姓名" min-width="120" fixed>
          <template #default="{ row }">
            <span class="strong">{{ row.name }}</span>
          </template>
        </el-table-column>
        <el-table-column label="手机号" width="140">
          <template #default="{ row }"><span class="mono small">{{ row.phoneMasked }}</span></template>
        </el-table-column>
        <el-table-column label="角色" width="120">
          <template #default="{ row }">{{ roleLabel(row.roleCode) }}</template>
        </el-table-column>
        <el-table-column label="状态" width="88">
          <template #default="{ row }">
            <el-tag size="small" :type="row.status === 'ACTIVE' ? 'success' : 'info'">
              {{ row.status === 'ACTIVE' ? '正常' : '已停用' }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column label="最近登录" width="146">
          <template #default="{ row }">
            <span class="mono small">{{ stamp(row.lastLoginAt) }}</span>
          </template>
        </el-table-column>
        <el-table-column label="创建时间" width="146">
          <template #default="{ row }">
            <span class="mono small">{{ stamp(row.createdAt) }}</span>
          </template>
        </el-table-column>
        <el-table-column label="操作" width="86" fixed="right">
          <template #default="{ row }">
            <el-button
              v-if="row.status === 'ACTIVE'"
              link
              type="danger"
              size="small"
              :loading="submitting"
              @click="disable(row as PlatformAccountItem)"
            >
              停用
            </el-button>
            <span v-else class="small muted">—</span>
          </template>
        </el-table-column>
      </el-table>
    </div>

    <div v-if="!loading && !list.length && !error" class="empty">
      <div>暂无平台账号。生产环境由 DBA 首装，运营端可在此新增并线下交付初始口令。</div>
      <el-button type="primary" size="small" :icon="Plus" @click="openCreate">新建平台账号</el-button>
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

    <el-dialog v-model="createOpen" title="新建平台账号" width="440px" :close-on-click-modal="false">
      <el-form ref="formRef" :model="form" :rules="rules" label-width="76px" size="small">
        <el-form-item label="姓名" prop="name">
          <el-input v-model="form.name" maxlength="40" />
        </el-form-item>
        <el-form-item label="手机号" prop="phone">
          <el-input v-model="form.phone" maxlength="11" placeholder="用于平台登录" />
        </el-form-item>
        <el-form-item label="角色" prop="roleCode">
          <el-select v-model="form.roleCode" class="full">
            <el-option v-for="item in roleOptions" :key="item.value" :label="item.label" :value="item.value" />
          </el-select>
        </el-form-item>
      </el-form>
      <div v-if="initialPassword" class="pwd-box">
        <div class="small muted">初始口令（仅显示一次，请立即线下转交）：</div>
        <div class="pwd mono">{{ initialPassword }}</div>
      </div>
      <div v-else class="hint">
        手机号唯一；初始口令由系统随机生成。新建账号直接生效，停用账号会在下一次请求立即失效。
      </div>
      <template #footer>
        <el-button size="small" @click="createOpen = false">{{ initialPassword ? '完成' : '取消' }}</el-button>
        <el-button v-if="!initialPassword" type="primary" size="small" :loading="submitting" @click="submitCreate">
          创建账号
        </el-button>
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

.w-role {
  width: 132px;
}

.w-status {
  width: 120px;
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

.pwd-box {
  padding: 8px 10px;
  border: 1px solid var(--green-line);
  border-radius: 7px;
  background: var(--green-tint);
}

.pwd {
  margin-top: 4px;
  color: var(--green);
  font-size: 15px;
  font-weight: 700;
  letter-spacing: 1px;
}

.full {
  width: 100%;
}
</style>
