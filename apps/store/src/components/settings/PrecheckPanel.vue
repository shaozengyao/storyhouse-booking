<script setup lang="ts">
import { ref, watch } from 'vue';
import { Refresh } from '@element-plus/icons-vue';
import { shopsApi, type ThemePrecheckResult } from '@/api/shops';

const props = defineProps<{
  modelValue: boolean;
  themeId?: string | null;
  themeName?: string;
}>();

const emit = defineEmits<{
  (event: 'update:modelValue', value: boolean): void;
}>();

const loading = ref(false);
const result = ref<ThemePrecheckResult | null>(null);
const failed = ref('');

function riskMeta(level: string): { label: string; className: string } {
  if (level === 'LOW') return { label: '低风险', className: 'risk-low' };
  if (level === 'MEDIUM') return { label: '中风险', className: 'risk-mid' };
  if (level === 'HIGH') return { label: '高风险', className: 'risk-high' };
  return { label: '未知', className: 'risk-unknown' };
}

async function run(force = false): Promise<void> {
  if (!props.themeId) return;
  loading.value = true;
  failed.value = '';
  try {
    result.value = await shopsApi.precheckTheme(props.themeId, force);
  } catch {
    failed.value = '预检暂不可用，可稍后重试，不影响提交';
    result.value = null;
  } finally {
    loading.value = false;
  }
}

watch(
  () => props.modelValue,
  (open) => {
    if (open) {
      result.value = null;
      failed.value = '';
      void run(false);
    }
  },
);
</script>

<template>
  <el-dialog
    :model-value="modelValue"
    width="560px"
    :title="`AI-08 合规预检 · ${themeName ?? ''}`"
    destroy-on-close
    @update:model-value="(value) => emit('update:modelValue', value)"
  >
    <div class="small muted">
      检查主题名、简介、卖点与适龄提示；结果仅辅助判断，不替代人工审核。同一主题 24 小时内复用结果。
    </div>

    <div v-if="loading" class="loading-box">
      <el-skeleton :rows="4" animated />
      <div class="small muted">正在检查文案与素材…</div>
    </div>

    <div v-else-if="failed" class="failed-box">
      <div class="strong">{{ failed }}</div>
      <el-button size="small" :icon="Refresh" @click="run(true)">重新检测</el-button>
    </div>

    <template v-else-if="result">
      <div class="ai-summary" :class="riskMeta(result.riskLevel).className">
        <div>
          <div class="strong">{{ riskMeta(result.riskLevel).label }}</div>
          <div class="small">
            命中 {{ result.hits.length }} 项 · {{ result.cached ? '24h 内复用结果' : '本次新检测' }}
          </div>
        </div>
        <el-button size="small" :icon="Refresh" :loading="loading" @click="run(true)">重新检测</el-button>
      </div>

      <div v-if="!result.hits.length" class="ai-empty">未命中风险项</div>
      <div v-for="(hit, index) in result.hits" :key="`${hit.type}-${index}`" class="hit-card">
        <div class="hit-head">
          <span class="strong">{{ hit.type }}</span>
          <el-tag size="small" :type="hit.level === 'HIGH' ? 'danger' : 'warning'">
            {{ hit.level }}
          </el-tag>
        </div>
        <div class="hit-snippet">「{{ hit.snippet }}」</div>
        <div class="small muted">建议：{{ hit.suggestion }}</div>
      </div>

      <div class="hint-bar mt">
        Q-07 未定：预检仅警告，不阻断提交；高风险仍可提交，由平台人工审核。
      </div>
    </template>

    <template #footer>
      <el-button size="small" @click="emit('update:modelValue', false)">关闭</el-button>
    </template>
  </el-dialog>
</template>

<style scoped>
.loading-box {
  padding: 12px 0;
}

.failed-box {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-top: 12px;
  padding: 12px;
  border: 1px solid var(--amber-line);
  border-radius: 8px;
  background: var(--amber-tint);
  color: var(--amber);
}

.ai-summary {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-top: 12px;
  padding: 10px 12px;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: var(--panel-2);
}

.ai-summary.risk-low {
  border-color: var(--green-line);
  background: var(--green-tint);
  color: var(--green);
}

.ai-summary.risk-mid {
  border-color: var(--amber-line);
  background: var(--amber-tint);
  color: var(--amber);
}

.ai-summary.risk-high {
  border-color: var(--red-line);
  background: var(--red-tint);
  color: var(--red);
}

.ai-summary.risk-unknown {
  border-color: var(--gray-line);
  background: var(--gray-tint);
  color: var(--gray);
}

.hit-card {
  margin-top: 8px;
  padding: 9px 11px;
  border: 1px solid var(--line);
  border-radius: 7px;
  background: var(--panel);
}

.hit-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.hit-snippet {
  margin-top: 5px;
  color: var(--ink-2);
  font-size: 12px;
}

.ai-empty {
  padding: 26px 0;
  color: var(--muted);
  font-size: 12px;
  text-align: center;
}

.mt {
  margin-top: 10px;
}
</style>
