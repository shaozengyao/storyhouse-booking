<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { ElMessage } from 'element-plus';
import {
  importsApi,
  type ImportResult,
  type ImportTemplate,
  type ImportType,
  type ImportValidation,
} from '@/api/b2';
import { useShopStore } from '@/stores/shop';

const shopStore = useShopStore();

const IMPORT_TYPES: Array<{ value: ImportType; label: string; hint: string }> = [
  { value: 'THEME', label: '主题', hint: '名称、类型、人数、价格、卖点' },
  { value: 'ROOM', label: '场地', hint: '名称、容量、承载主题' },
  { value: 'STAFF', label: '人员', hint: '姓名、手机号、用工、技能与可带主题' },
];

const step = ref(0);
const importType = ref<ImportType>('THEME');
const template = ref<ImportTemplate | null>(null);
const fileName = ref('');
const content = ref('');
const validation = ref<ImportValidation | null>(null);
const result = ref<ImportResult | null>(null);
const loading = ref(false);
const templateLoading = ref(false);

const currentHint = computed(
  () => IMPORT_TYPES.find((item) => item.value === importType.value)?.hint ?? '',
);

async function loadTemplate(): Promise<void> {
  templateLoading.value = true;
  try {
    template.value = await importsApi.template(importType.value);
  } catch {
    template.value = null;
  } finally {
    templateLoading.value = false;
  }
}

function downloadTemplate(): void {
  if (!template.value) {
    return;
  }
  const blob = new Blob([template.value.csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = template.value.fileName;
  link.click();
  URL.revokeObjectURL(url);
}

function resetFromFile(): void {
  validation.value = null;
  result.value = null;
}

async function pickFile(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) {
    return;
  }
  if (file.size > 2 * 1024 * 1024) {
    ElMessage.error('文件超过 2MB，请拆分后导入');
    input.value = '';
    return;
  }
  fileName.value = file.name;
  content.value = await file.text();
  resetFromFile();
}

async function runValidate(): Promise<void> {
  if (!shopStore.activeShopId) {
    ElMessage.error('请先选择门店');
    return;
  }
  if (!content.value.trim()) {
    ElMessage.error('请先选择或粘贴 CSV 内容');
    return;
  }
  loading.value = true;
  try {
    validation.value = await importsApi.validate({
      shopId: shopStore.activeShopId,
      importType: importType.value,
      fileName: fileName.value || `${importType.value.toLowerCase()}.csv`,
      content: content.value,
    });
    step.value = 2;
    if (validation.value.errorRows > 0) {
      ElMessage.warning(`预检发现 ${validation.value.errorRows} 行错误，修正后重新预检`);
    } else {
      ElMessage.success(`预检通过：${validation.value.successRows} 行可导入`);
    }
  } finally {
    loading.value = false;
  }
}

async function confirmImport(): Promise<void> {
  if (!validation.value) {
    return;
  }
  loading.value = true;
  try {
    result.value = await importsApi.confirm(validation.value.batchNo);
    step.value = 3;
    ElMessage.success(result.value.duplicated ? '该批次已导入，无需重复' : '导入完成');
  } finally {
    loading.value = false;
  }
}

async function downloadErrors(): Promise<void> {
  if (!validation.value) {
    return;
  }
  const blob = await importsApi.errorsCsv(validation.value.batchNo);
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `导入错误_${validation.value.batchNo}.csv`;
  link.click();
  URL.revokeObjectURL(url);
}

function restart(): void {
  step.value = 0;
  content.value = '';
  fileName.value = '';
  validation.value = null;
  result.value = null;
  void loadTemplate();
}

onMounted(loadTemplate);
</script>

<template>
  <div class="import-wizard">
    <el-steps :active="step" finish-status="success" simple class="steps">
      <el-step title="选类型" />
      <el-step title="上传 CSV" />
      <el-step title="预检" />
      <el-step title="确认导入" />
    </el-steps>

    <div class="hint-bar">
      模板与开店代录同源：只接受标准收集表（UTF-8 CSV，Excel 可直接编辑保存）。
      预检不写业务数据；确认导入单事务写入，失败整体回滚；同文件重复导入会被拦截。
    </div>

    <div v-if="step === 0" class="step-body">
      <el-radio-group v-model="importType" @change="loadTemplate">
        <el-radio-button v-for="item in IMPORT_TYPES" :key="item.value" :value="item.value">
          {{ item.label }}
        </el-radio-button>
      </el-radio-group>
      <div class="small muted mt">{{ currentHint }}</div>

      <el-table v-loading="templateLoading" :data="template?.columns ?? []" size="small" class="mt">
        <el-table-column prop="key" label="表头" width="180" />
        <el-table-column prop="label" label="含义" min-width="140" />
        <el-table-column label="必填" width="70">
          <template #default="{ row }">{{ row.required ? '是' : '否' }}</template>
        </el-table-column>
        <el-table-column prop="hint" label="说明" min-width="180" />
      </el-table>
      <div class="toolbar mt">
        <el-button type="primary" plain @click="downloadTemplate">下载模板</el-button>
        <span class="small muted">下载后按表头填写，不要增删列</span>
        <div class="grow" />
        <el-button type="primary" @click="step = 1">下一步</el-button>
      </div>
    </div>

    <div v-else-if="step === 1" class="step-body">
      <div class="upload-line">
        <input type="file" accept=".csv,text/csv" @change="pickFile" />
        <span class="small muted">或把 CSV 内容粘贴到下方文本框</span>
      </div>
      <el-input
        v-model="content"
        type="textarea"
        :rows="8"
        placeholder="name,type,duration_min,..."
        @input="resetFromFile"
      />
      <div class="toolbar mt">
        <span class="small muted">
          单次最多 500 行 / 2MB；手机号等敏感列只用于写入，列表展示会自动脱敏。
        </span>
        <div class="grow" />
        <el-button @click="step = 0">上一步</el-button>
        <el-button type="primary" :loading="loading" @click="runValidate">开始预检</el-button>
      </div>
    </div>

    <div v-else-if="step === 2 && validation" class="step-body">
      <div class="summary">
        <span>批次 {{ validation.batchNo }}</span>
        <el-tag size="small" type="success">可导入 {{ validation.successRows }}</el-tag>
        <el-tag size="small" type="warning">提醒 {{ validation.warningRows }}</el-tag>
        <el-tag size="small" type="danger">错误 {{ validation.errorRows }}</el-tag>
        <span class="small muted">共 {{ validation.totalRows }} 行</span>
      </div>

      <el-table :data="validation.rows" size="small" max-height="360" class="mt">
        <el-table-column prop="rowNo" label="行号" width="70" />
        <el-table-column label="状态" width="86">
          <template #default="{ row }">
            <el-tag
              size="small"
              :type="row.status === 'ERROR' ? 'danger' : row.status === 'WARN' ? 'warning' : 'success'"
            >
              {{ row.status === 'ERROR' ? '错误' : row.status === 'WARN' ? '提醒' : '可导入' }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column prop="message" label="原因" min-width="260" />
      </el-table>

      <div class="toolbar mt">
        <el-button @click="step = 1">返回修改</el-button>
        <el-button v-if="validation.errorRows || validation.warningRows" @click="downloadErrors">
          导出错误行
        </el-button>
        <div class="grow" />
        <el-button
          type="primary"
          :disabled="!validation.canConfirm"
          :loading="loading"
          @click="confirmImport"
        >
          {{ validation.errorRows ? '修正后再导入' : '确认导入' }}
        </el-button>
      </div>
    </div>

    <div v-else-if="step === 3 && result" class="step-body">
      <el-result
        icon="success"
        :title="result.duplicated ? '该批次已导入' : '导入完成'"
        :sub-title="`批次 ${result.batchNo} · 成功 ${result.successRows} 行 · 提醒 ${result.warningRows} 行`"
      >
        <template #extra>
          <div class="small muted">
            主题 {{ result.created?.theme ?? 0 }} · 场地 {{ result.created?.room ?? 0 }} ·
            人员 {{ result.created?.staff ?? 0 }}；已写入审计日志。
          </div>
          <el-button class="mt" type="primary" @click="restart">继续导入</el-button>
        </template>
      </el-result>
    </div>
  </div>
</template>

<style scoped>
.import-wizard {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.steps {
  background: var(--m-card-2);
  border-radius: 10px;
}
.step-body {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.summary {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.toolbar {
  display: flex;
  align-items: center;
  gap: 10px;
}
.upload-line {
  display: flex;
  align-items: center;
  gap: 12px;
}
.mt {
  margin-top: 8px;
}
.muted {
  color: var(--m-muted);
}
.small {
  font-size: 12px;
}
.grow {
  flex: 1;
}
</style>
