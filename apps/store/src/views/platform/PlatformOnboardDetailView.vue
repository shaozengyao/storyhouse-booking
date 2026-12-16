<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage, ElMessageBox } from 'element-plus';
import { ArrowLeft, Refresh } from '@element-plus/icons-vue';
import { newIdempotencyKey } from '@/api/platform-http';
import { platformTenantApi } from '@/api/platform-tenants';
import type { PlatformShopDetail } from '@/types/platform';
import { stamp } from '@/utils/format';

const route = useRoute();
const router = useRouter();

const loading = ref(false);
const submitting = ref(false);
const error = ref('');
const detail = ref<PlatformShopDetail | null>(null);

const shopId = computed(() => String(route.params.shopId ?? ''));
const canSubmit = computed(() => detail.value?.opsStatus === 'PENDING');
const canReview = computed(() => detail.value?.opsStatus === 'ONBOARDING');

const opsStatusMeta = computed(() => {
  const status = detail.value?.opsStatus ?? '';
  if (status === 'PENDING') return { label: '待提交复核', type: 'info' as const };
  if (status === 'ONBOARDING') return { label: '待复核', type: 'warning' as const };
  if (status === 'READY') return { label: '可营业', type: 'success' as const };
  if (status === 'SUSPENDED') return { label: '已停用', type: 'danger' as const };
  return { label: status || '—', type: 'info' as const };
});

async function load(): Promise<void> {
  loading.value = true;
  error.value = '';
  try {
    detail.value = await platformTenantApi.shop(shopId.value);
  } catch {
    error.value = '门店资料加载失败';
  } finally {
    loading.value = false;
  }
}

async function submit(): Promise<void> {
  submitting.value = true;
  try {
    await platformTenantApi.submit(shopId.value);
    ElMessage.success('已提交复核，等待其他平台账号处理');
    await load();
  } finally {
    submitting.value = false;
  }
}

async function approve(): Promise<void> {
  try {
    await ElMessageBox.confirm(
      '通过后门店进入「可营业」，玩家端可见。确认通过该门店开户？',
      '通过复核',
      { type: 'warning', confirmButtonText: '通过', cancelButtonText: '取消' },
    );
  } catch {
    return;
  }
  submitting.value = true;
  try {
    await platformTenantApi.approve(shopId.value, { decision: 'APPROVE' }, newIdempotencyKey());
    ElMessage.success('已通过，门店进入可营业');
    await load();
  } finally {
    submitting.value = false;
  }
}

async function reject(): Promise<void> {
  let reason = '';
  try {
    const result = await ElMessageBox.prompt('驳回会退回「待提交」，请填写原因（5-200 字）', '驳回开户', {
      inputPlaceholder: '如：地址与营业执照不一致，请补充资质',
      inputValidator: (value: string) => {
        const text = (value ?? '').trim();
        if (text.length < 5) return '原因至少 5 个字';
        if (text.length > 200) return '原因最多 200 个字';
        return true;
      },
      confirmButtonText: '驳回',
      cancelButtonText: '取消',
    });
    reason = result.value.trim();
  } catch {
    return;
  }
  submitting.value = true;
  try {
    await platformTenantApi.approve(shopId.value, { decision: 'REJECT', reason }, newIdempotencyKey());
    ElMessage.success('已驳回，门店退回待提交');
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
        <el-button link size="small" :icon="ArrowLeft" @click="router.push({ name: 'platform-onboard' })">
          返回门店列表
        </el-button>
        <div class="page-title">{{ detail?.name ?? '开户复核' }}</div>
        <div class="page-sub">
          {{ detail ? `${detail.tenantName} · ${detail.city} · ${detail.address}` : '加载中…' }}
        </div>
      </div>
      <div class="head-actions">
        <el-button size="small" :icon="Refresh" :loading="loading" @click="load">刷新</el-button>
        <el-button v-if="canSubmit" type="primary" size="small" :loading="submitting" @click="submit">
          提交复核
        </el-button>
        <template v-if="canReview">
          <el-button type="primary" size="small" :loading="submitting" @click="approve">通过</el-button>
          <el-button size="small" :loading="submitting" @click="reject">驳回</el-button>
        </template>
      </div>
    </div>

    <div v-if="error" class="state-bar">
      <span>{{ error }}</span>
      <el-button size="small" text @click="load">重试</el-button>
    </div>

    <div v-else-if="detail" class="detail-grid">
      <div class="card">
        <div class="card-head">
          <h3>门店资料</h3>
          <el-tag size="small" :type="opsStatusMeta.type">{{ opsStatusMeta.label }}</el-tag>
        </div>
        <dl class="kv">
          <dt>租户</dt>
          <dd>{{ detail.tenantName }}（#{{ detail.tenantId }}）</dd>
          <dt>门店名</dt>
          <dd>{{ detail.name }}</dd>
          <dt>城市</dt>
          <dd>{{ detail.city }}</dd>
          <dt>地址</dt>
          <dd>{{ detail.address }}</dd>
          <dt>门店电话</dt>
          <dd class="mono">{{ detail.phone }}</dd>
          <dt>店长</dt>
          <dd>{{ detail.managerName ?? '—' }} · <span class="mono">{{ detail.managerPhoneMasked || '—' }}</span></dd>
          <dt>创建时间</dt>
          <dd class="mono">{{ stamp(detail.createdAt) }}</dd>
          <dt>可营业时间</dt>
          <dd class="mono">{{ stamp(detail.onboardedAt) }}</dd>
        </dl>
      </div>

      <div class="card">
        <div class="card-head"><h3>复核链路</h3></div>
        <dl class="kv">
          <dt>提交人</dt>
          <dd>{{ detail.submitterName ?? '—' }}</dd>
          <dt>提交时间</dt>
          <dd class="mono">{{ stamp(detail.submittedAt) }}</dd>
          <dt>复核人</dt>
          <dd>{{ detail.reviewerName ?? '—' }}</dd>
          <dt>复核时间</dt>
          <dd class="mono">{{ stamp(detail.reviewedAt) }}</dd>
          <dt>停用原因</dt>
          <dd>{{ detail.suspendedReason ?? '—' }}</dd>
        </dl>
        <div class="hint">
          提交人与复核人不能是同一平台账号；重复点击复核会命中幂等键，不会重复留痕。
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.head-actions {
  display: flex;
  gap: 8px;
}

.detail-grid {
  display: grid;
  grid-template-columns: minmax(0, 1.4fr) minmax(0, 1fr);
  gap: 10px;
}

.kv {
  display: grid;
  grid-template-columns: 88px minmax(0, 1fr);
  gap: 7px 10px;
  margin: 0;
  font-size: 12.5px;
}

.kv dt {
  color: var(--muted);
}

.kv dd {
  margin: 0;
  color: var(--ink-2);
  word-break: break-all;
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

.hint {
  margin-top: 10px;
  padding: 8px 10px;
  border: 1px solid var(--line-2);
  border-radius: 7px;
  background: var(--panel-2);
  color: var(--muted);
  font-size: 11px;
  line-height: 1.7;
}

@media (max-width: 1100px) {
  .detail-grid {
    grid-template-columns: 1fr;
  }
}
</style>
