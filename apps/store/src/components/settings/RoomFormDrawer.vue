<script setup lang="ts">
import { computed, onMounted, onUnmounted, reactive, ref, watch } from 'vue';
import { ElMessage } from 'element-plus';
import type { FormInstance, FormRules } from 'element-plus';
import { shopsApi, type RoomFormPayload, type RoomMeta } from '@/api/shops';
import type { Room } from '@/types/domain';

const props = defineProps<{
  modelValue: boolean;
  shopId: string;
  room?: Room | null;
}>();

const emit = defineEmits<{
  (event: 'update:modelValue', value: boolean): void;
  (event: 'saved'): void;
}>();

const formRef = ref<FormInstance>();
const loading = ref(false);
const saving = ref(false);
const errorCount = ref(0);
const meta = ref<RoomMeta>({ shopId: '', themes: [], templates: [] });
const statusLocked = computed(
  () => Boolean(props.room) && !['IDLE', 'MAINTENANCE'].includes(props.room?.status ?? ''),
);
const viewportWidth = ref(window.innerWidth);
const drawerSize = computed(() => (viewportWidth.value <= 520 ? '100%' : '520px'));
const handleResize = (): void => {
  viewportWidth.value = window.innerWidth;
};
onMounted(() => window.addEventListener('resize', handleResize));
onUnmounted(() => window.removeEventListener('resize', handleResize));

const form = reactive({
  name: '',
  capacity: 6,
  bufferMin: 30,
  themeIds: [] as string[],
  status: 'IDLE' as 'IDLE' | 'MAINTENANCE',
  checklistTemplateId: '',
  note: '',
});

const rules: FormRules = {
  name: [
    { required: true, message: '请填写场地名', trigger: 'blur' },
    { min: 2, max: 40, message: '场地名需为 2-40 个字', trigger: 'blur' },
  ],
  capacity: [
    {
      validator: (_rule, value, callback) =>
        Number(value) >= 1 && Number(value) <= 30
          ? callback()
          : callback(new Error('容量需为 1-30')),
      trigger: 'change',
    },
  ],
  themeIds: [
    { required: true, message: '请至少选择一个可承载主题', trigger: 'change' },
  ],
};

async function load(): Promise<void> {
  loading.value = true;
  try {
    meta.value = await shopsApi.roomMeta(props.shopId);
    const room = props.room;
    Object.assign(form, {
      name: room?.name ?? '',
      capacity: Number(room?.capacity ?? 6),
      bufferMin: Number(room?.bufferMin ?? 30),
      themeIds: room?.themeIds ? [...room.themeIds] : [],
      status: room?.status === 'MAINTENANCE' ? 'MAINTENANCE' : 'IDLE',
      checklistTemplateId: room?.checklistTemplateId ?? '',
      note: room?.note ?? '',
    });
    errorCount.value = 0;
  } catch {
    ElMessage.error('场地选项加载失败');
    emit('update:modelValue', false);
  } finally {
    loading.value = false;
  }
}

async function save(): Promise<void> {
  const formInstance = formRef.value;
  if (!formInstance) return;
  let valid = false;
  await formInstance.validate((ok, fields) => {
    valid = Boolean(ok);
    errorCount.value = ok ? 0 : Object.keys(fields ?? {}).length;
  });
  if (!valid) {
    ElMessage.warning(`还有 ${errorCount.value || 1} 项需修正`);
    return;
  }
  if (!props.shopId) {
    ElMessage.warning('门店上下文缺失，请刷新后重试');
    return;
  }

  const payload: RoomFormPayload = {
    name: form.name.trim(),
    capacity: Number(form.capacity),
    bufferMin: Number(form.bufferMin),
    themeIds: form.themeIds,
    status: form.status,
    checklistTemplateId: form.checklistTemplateId || null,
    note: form.note.trim() || null,
  };

  saving.value = true;
  try {
    const result = props.room
      ? await shopsApi.updateRoom(props.room.id, payload)
      : await shopsApi.createRoom(props.shopId, payload);
    if (result.warnings?.length) {
      ElMessage.warning(result.warnings.join('；'));
    }
    ElMessage.success(props.room ? '场地已保存' : '场地已创建，可在排期页立即建场');
    emit('saved');
    emit('update:modelValue', false);
  } catch {
    // 服务端错误由 HTTP 拦截器提示
  } finally {
    saving.value = false;
  }
}

watch(
  () => props.modelValue,
  (open) => {
    if (open) {
      void load();
    }
  },
);
</script>

<template>
  <el-drawer
    :model-value="modelValue"
    :size="drawerSize"
    :title="room ? '编辑场地' : '新建场地'"
    destroy-on-close
    @update:model-value="(value) => emit('update:modelValue', value)"
  >
    <div v-loading="loading">
      <div v-if="errorCount" class="error-count">还有 {{ errorCount }} 项需修正</div>
      <el-form ref="formRef" :model="form" :rules="rules" label-position="top" size="small">
        <div class="form-grid">
          <el-form-item label="场地名" prop="name" class="span-2">
            <el-input v-model="form.name" maxlength="40" placeholder="2-40 字，同店唯一" />
          </el-form-item>
          <el-form-item label="容量" prop="capacity">
            <el-input-number v-model="form.capacity" :min="1" :max="30" />
          </el-form-item>
          <el-form-item label="复位缓冲（分钟）">
            <el-input-number v-model="form.bufferMin" :min="0" :max="120" :step="5" />
          </el-form-item>
        </div>

        <el-form-item label="可承载主题" prop="themeIds">
          <el-select v-model="form.themeIds" multiple filterable placeholder="选择主题">
            <el-option
              v-for="theme in meta.themes"
              :key="theme.id"
              :label="`${theme.name}（${theme.minPlayers} 人起）`"
              :value="theme.id"
            />
          </el-select>
        </el-form-item>

        <div class="form-grid">
          <el-form-item label="状态">
            <el-select v-model="form.status" :disabled="statusLocked">
              <el-option label="空闲" value="IDLE" />
              <el-option label="维护中" value="MAINTENANCE" />
            </el-select>
          </el-form-item>
          <el-form-item label="检查模板">
            <el-select v-model="form.checklistTemplateId" clearable placeholder="不指定">
              <el-option
                v-for="template in meta.templates"
                :key="template.id"
                :label="template.name"
                :value="template.id"
              />
            </el-select>
          </el-form-item>
        </div>

        <el-form-item label="备注">
          <el-input v-model="form.note" type="textarea" :rows="2" maxlength="200" show-word-limit />
        </el-form-item>
      </el-form>
      <div class="hint-bar">使用中 / 复位中由现场流程驱动，表单仅可设空闲或维护中。</div>
      <div v-if="statusLocked" class="hint-bar mt">
        该场地当前使用中 / 复位中，本次保存不会改变现场状态。
      </div>
    </div>

    <template #footer>
      <div class="drawer-footer">
        <span class="small muted">容量小于主题最少人数时会提示，但不阻断保存。</span>
        <div class="spacer" />
        <el-button size="small" @click="emit('update:modelValue', false)">取消</el-button>
        <el-button type="primary" size="small" :loading="saving" @click="save">保存</el-button>
      </div>
    </template>
  </el-drawer>
</template>

<style scoped>
.form-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 0 12px;
}

.span-2 {
  grid-column: span 2;
}

.error-count {
  margin-bottom: 8px;
  color: var(--red);
  font-size: 11.5px;
}

.mt {
  margin-top: 8px;
}

.drawer-footer {
  display: flex;
  align-items: center;
  gap: 8px;
}

.drawer-footer .spacer {
  flex: 1;
}

@media (max-width: 520px) {
  .form-grid {
    grid-template-columns: minmax(0, 1fr);
  }

  .span-2 {
    grid-column: auto;
  }

  .drawer-footer > .small {
    display: none;
  }
}
</style>
