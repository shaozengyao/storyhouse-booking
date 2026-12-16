<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { ElMessage } from 'element-plus';
import { shopsApi, type ThemeEditDetail } from '@/api/shops';
import type { Theme } from '@/types/domain';

const props = defineProps<{
  modelValue: boolean;
  theme?: Theme | null;
}>();

const emit = defineEmits<{
  (event: 'update:modelValue', value: boolean): void;
  (event: 'submitted'): void;
}>();

const loading = ref(false);
const submitting = ref(false);
const detail = ref<ThemeEditDetail | null>(null);

const status = computed(() => detail.value?.reviewStatus ?? props.theme?.reviewStatus ?? 'DRAFT');
const pending = computed(() => status.value === 'PENDING');
const rejected = computed(() => status.value === 'REJECTED');
const takenDown = computed(() => status.value === 'TAKEN_DOWN');
const precheck = computed(() => detail.value?.precheck ?? null);
const rejectReason = computed(() => detail.value?.lastReview?.rejectReason ?? '');

const canSubmit = computed(() => !loading.value && !pending.value && !takenDown.value);

const riskMeta = computed(() => {
  const level = precheck.value?.riskLevel ?? 'UNKNOWN';
  if (level === 'LOW') return { label: '低风险', className: 'risk-low' };
  if (level === 'MEDIUM') return { label: '中风险', className: 'risk-mid' };
  if (level === 'HIGH') return { label: '高风险', className: 'risk-high' };
  return { label: '未预检', className: 'risk-unknown' };
});

async function load(): Promise<void> {
  if (!props.theme) return;
  loading.value = true;
  try {
    detail.value = await shopsApi.editTheme(props.theme.id);
  } catch {
    detail.value = null;
  } finally {
    loading.value = false;
  }
}

async function submit(): Promise<void> {
  if (!props.theme || !canSubmit.value) return;
  submitting.value = true;
  try {
    const result = await shopsApi.submitThemeReview(props.theme.id);
    ElMessage.success(`已提交审核（#${result.submitNo}），通常 1 个工作日内处理`);
    emit('submitted');
    emit('update:modelValue', false);
  } catch {
    // 服务端错误由 HTTP 拦截器提示
  } finally {
    submitting.value = false;
  }
}

watch(
  () => props.modelValue,
  (open) => {
    if (open) {
      detail.value = null;
      void load();
    }
  },
);
</script>

<template>
  <el-dialog
    :model-value="modelValue"
    width="480px"
    :title="`提交审核 · ${theme?.name ?? ''}`"
    destroy-on-close
    @update:model-value="(value) => emit('update:modelValue', value)"
  >
    <div v-loading="loading" class="check-body">
      <div v-if="rejected && rejectReason" class="reject-bar">
        审核未通过：{{ rejectReason }}；修改后可重新提交。
      </div>
      <div v-if="takenDown" class="failed-bar">主题已下线，如需重新上架请联系平台运营。</div>

      <template v-if="precheck">
        <div class="precheck-row">
          <span class="risk-pill" :class="riskMeta.className">{{ riskMeta.label }}</span>
          <span class="small muted">
            {{ precheck.checkedAt ? `预检于 ${precheck.checkedAt.replace('T', ' ').slice(0, 16)}` : '24h 内预检结果' }}
          </span>
        </div>
        <div class="small muted">提交后由平台审核；预检结果仅辅助判断。</div>
        <div v-if="precheck.riskLevel === 'HIGH'" class="warn-bar mt">
          检测到较高风险，建议修改后再提交（仍可提交）
        </div>
      </template>
      <div v-else class="warn-bar">尚未做合规预检，提交后仍会进入人工审核</div>

      <div class="hint-bar mt">
        玩家可见条件：主题启用、审核通过且门店营业中。提交后可在设置页查看审核状态。
      </div>
    </div>

    <template #footer>
      <el-button size="small" @click="emit('update:modelValue', false)">取消</el-button>
      <el-button
        type="primary"
        size="small"
        :loading="submitting"
        :disabled="!canSubmit"
        @click="submit"
      >
        {{ pending ? '审核中' : takenDown ? '已下线' : '确认提交' }}
      </el-button>
    </template>
  </el-dialog>
</template>

<style scoped>
.check-body {
  min-height: 96px;
}

.precheck-row {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 6px;
}

.risk-pill {
  display: inline-block;
  padding: 1px 8px;
  border: 1px solid transparent;
  border-radius: 99px;
  font-size: 10.5px;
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

.warn-bar {
  padding: 8px 10px;
  border: 1px solid var(--amber-line);
  border-radius: 7px;
  background: var(--amber-tint);
  color: var(--amber);
  font-size: 11.5px;
}

.reject-bar {
  margin-bottom: 10px;
  padding: 8px 10px;
  border: 1px solid var(--red-line);
  border-radius: 7px;
  background: var(--red-tint);
  color: var(--red);
  font-size: 11.5px;
}

.failed-bar {
  margin-bottom: 10px;
  padding: 8px 10px;
  border: 1px solid var(--gray-line);
  border-radius: 7px;
  background: var(--gray-tint);
  color: var(--gray);
  font-size: 11.5px;
}

.mt {
  margin-top: 10px;
}
</style>
