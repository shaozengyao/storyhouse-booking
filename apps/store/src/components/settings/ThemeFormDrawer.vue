<script setup lang="ts">
import { computed, onMounted, onUnmounted, reactive, ref, watch } from 'vue';
import { ElMessage } from 'element-plus';
import type { FormInstance, FormRules } from 'element-plus';
import { shopsApi, type ThemeFormPayload } from '@/api/shops';
import CharacterCostumeDrawer from './CharacterCostumeDrawer.vue';
import MediaThumb from './MediaThumb.vue';

const props = defineProps<{
  modelValue: boolean;
  shopId: string;
  themeId?: string | null;
}>();

const emit = defineEmits<{
  (event: 'update:modelValue', value: boolean): void;
  (event: 'saved'): void;
}>();

const formRef = ref<FormInstance>();
const loading = ref(false);
const saving = ref(false);
const errorCount = ref(0);
const currentThemeId = ref<string | null>(null);
const reviewStatus = ref('DRAFT');
const lastRejectReason = ref('');
const charactersOpen = ref(false);

const form = reactive({
  name: '',
  type: 'SCRIPT' as 'SCRIPT' | 'ESCAPE' | 'NPC_HALL',
  durationMin: 120,
  bufferMin: 30,
  minPlayers: 4,
  maxPlayers: 8,
  ageMin: 16,
  pricePackageYuan: 1288,
  priceSeatYuan: 168,
  depositType: 'RATE' as 'RATE' | 'FIXED',
  depositValue: 0.3,
  depositValueYuan: 50,
  description: '',
  sellingPoint1: '',
  sellingPoint2: '',
  sellingPoint3: '',
  ageNotice: '',
  horrorLevel: 3,
  difficultyLevel: 3,
  filingStatus: 'NOT_FILED' as 'NOT_FILED' | 'FILED' | 'PENDING',
  filingNo: '',
  coverUrl: '',
  galleryText: '',
  aiDeclaration: false,
});

const isEdit = computed(() => Boolean(currentThemeId.value));
const isApproved = computed(() => reviewStatus.value === 'APPROVED');
/** 剧照 URL 逐行解析，右侧缩略图实时预览前 8 张 */
const galleryThumbs = computed(() =>
  form.galleryText
    .split('\n')
    .map((item) => item.trim())
    .filter(Boolean)
    .slice(0, 8),
);
const viewportWidth = ref(window.innerWidth);
const drawerSize = computed(() => (viewportWidth.value <= 640 ? '100%' : '640px'));
const handleResize = (): void => {
  viewportWidth.value = window.innerWidth;
};
onMounted(() => window.addEventListener('resize', handleResize));
onUnmounted(() => window.removeEventListener('resize', handleResize));

const rules: FormRules = {
  name: [
    { required: true, message: '请填写主题名', trigger: 'blur' },
    { min: 2, max: 40, message: '主题名需为 2-40 个字', trigger: 'blur' },
  ],
  durationMin: [
    { required: true, message: '请填写时长', trigger: 'change' },
    { type: 'number', min: 60, max: 480, message: '时长需为 60-480 分钟', trigger: 'change' },
  ],
  minPlayers: [
    {
      validator: (_rule, value, callback) => {
        if (Number(value) < 1 || Number(value) > 30) return callback(new Error('人数需为 1-30'));
        if (Number(value) > Number(form.maxPlayers)) return callback(new Error('最少人数不能大于最多人数'));
        return callback();
      },
      trigger: 'change',
    },
  ],
  maxPlayers: [
    {
      validator: (_rule, value, callback) => {
        if (Number(value) < 1 || Number(value) > 30) return callback(new Error('人数需为 1-30'));
        if (Number(value) < Number(form.minPlayers)) return callback(new Error('最多人数不能小于最少人数'));
        return callback();
      },
      trigger: 'change',
    },
  ],
  pricePackageYuan: [
    {
      validator: (_rule, value, callback) =>
        Number(value) > 0 ? callback() : callback(new Error('包场价需大于 0')),
      trigger: 'blur',
    },
  ],
  priceSeatYuan: [
    {
      validator: (_rule, value, callback) =>
        Number(value) > 0 ? callback() : callback(new Error('人均价需大于 0')),
      trigger: 'blur',
    },
  ],
  description: [
    { required: true, message: '请填写简介', trigger: 'blur' },
    { min: 20, max: 2000, message: '简介需为 20-2000 个字', trigger: 'blur' },
  ],
  aiDeclaration: [
    {
      validator: (_rule, value, callback) =>
        value ? callback() : callback(new Error('请勾选剧本/素材授权声明')),
      trigger: 'change',
    },
  ],
};

function emptyForm(): void {
  Object.assign(form, {
    name: '',
    type: 'SCRIPT',
    durationMin: 120,
    bufferMin: 30,
    minPlayers: 4,
    maxPlayers: 8,
    ageMin: 16,
    pricePackageYuan: 1288,
    priceSeatYuan: 168,
    depositType: 'RATE',
    depositValue: 0.3,
    depositValueYuan: 50,
    description: '',
    sellingPoint1: '',
    sellingPoint2: '',
    sellingPoint3: '',
    ageNotice: '',
    horrorLevel: 3,
    difficultyLevel: 3,
    filingStatus: 'NOT_FILED',
    filingNo: '',
    coverUrl: '',
    galleryText: '',
    aiDeclaration: false,
  });
  reviewStatus.value = 'DRAFT';
  lastRejectReason.value = '';
  errorCount.value = 0;
}

async function load(): Promise<void> {
  currentThemeId.value = props.themeId ?? null;
  if (!props.themeId) {
    emptyForm();
    return;
  }
  loading.value = true;
  try {
    const detail = await shopsApi.editTheme(props.themeId);
    const points = Array.isArray(detail.sellingPoints) ? detail.sellingPoints : [];
    Object.assign(form, {
      name: detail.name,
      type: detail.type as 'SCRIPT' | 'ESCAPE' | 'NPC_HALL',
      durationMin: Number(detail.durationMin ?? 120),
      bufferMin: Number(detail.bufferMin ?? 30),
      minPlayers: Number(detail.minPlayers ?? 4),
      maxPlayers: Number(detail.maxPlayers ?? 8),
      ageMin: Number(detail.ageMin ?? 0),
      pricePackageYuan: Number(detail.pricePackage ?? 0) / 100,
      priceSeatYuan: Number(detail.priceSeat ?? 0) / 100,
      depositType: (detail.depositType as 'RATE' | 'FIXED') ?? 'RATE',
      depositValue: Number(detail.depositValue ?? 0.3),
      depositValueYuan: Number(detail.depositValue ?? 0) / 100,
      description: detail.description ?? '',
      sellingPoint1: points[0] ?? '',
      sellingPoint2: points[1] ?? '',
      sellingPoint3: points[2] ?? '',
      ageNotice: detail.ageNotice ?? '',
      horrorLevel: Number(detail.horrorLevel ?? 3) || 3,
      difficultyLevel: Number(detail.difficultyLevel ?? 3) || 3,
      filingStatus: (detail.filingStatus as 'NOT_FILED' | 'FILED' | 'PENDING') ?? 'NOT_FILED',
      filingNo: detail.filingNo ?? '',
      coverUrl: detail.coverUrl ?? '',
      galleryText: (detail.galleryUrls ?? []).join('\n'),
      aiDeclaration: Boolean(detail.aiDeclaration),
    });
    reviewStatus.value = detail.reviewStatus ?? 'DRAFT';
    lastRejectReason.value = detail.lastReview?.rejectReason ?? '';
    errorCount.value = 0;
  } catch {
    ElMessage.error('主题资料加载失败');
    emit('update:modelValue', false);
  } finally {
    loading.value = false;
  }
}

function buildPayload(): ThemeFormPayload {
  const sellingPoints = [form.sellingPoint1, form.sellingPoint2, form.sellingPoint3]
    .map((item) => item.trim())
    .filter(Boolean);
  return {
    name: form.name.trim(),
    type: form.type,
    durationMin: Number(form.durationMin),
    bufferMin: Number(form.bufferMin),
    minPlayers: Number(form.minPlayers),
    maxPlayers: Number(form.maxPlayers),
    ageMin: Number(form.ageMin),
    pricePackage: Math.round(Number(form.pricePackageYuan) * 100),
    priceSeat: Math.round(Number(form.priceSeatYuan) * 100),
    depositType: form.depositType,
    depositValue:
      form.depositType === 'RATE'
        ? Number(form.depositValue)
        : Math.round(Number(form.depositValueYuan) * 100),
    description: form.description.trim(),
    sellingPoints,
    ageNotice: form.ageNotice.trim() || null,
    horrorLevel: Number(form.horrorLevel),
    difficultyLevel: Number(form.difficultyLevel),
    filingStatus: form.filingStatus,
    filingNo: form.filingNo.trim() || null,
    coverUrl: form.coverUrl.trim() || null,
    galleryUrls: form.galleryText
      .split('\n')
      .map((item) => item.trim())
      .filter(Boolean),
    aiDeclaration: form.aiDeclaration,
  };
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

  saving.value = true;
  try {
    const payload = buildPayload();
    const result = currentThemeId.value
      ? await shopsApi.updateTheme(currentThemeId.value, payload)
      : await shopsApi.createTheme(props.shopId, payload);
    if (result.warnings?.length) {
      ElMessage.warning(result.warnings.join('；'));
    }
    ElMessage.success(
      currentThemeId.value
        ? isApproved.value
          ? '已保存并生成复审记录，期间正常售卖'
          : '主题已保存'
        : '主题已创建（草稿），提交审核后才会对玩家展示',
    );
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
    :title="isEdit ? '编辑主题' : '新建主题'"
    destroy-on-close
    @update:model-value="(value) => emit('update:modelValue', value)"
  >
    <div v-loading="loading" class="theme-form-wrap">
      <div v-if="isApproved" class="hint-bar">
        编辑已上架主题：保存后将触发复审，期间正常售卖；玩家端不会消失。
      </div>
      <div v-if="lastRejectReason" class="reject-bar">
        上次驳回：{{ lastRejectReason }}；修改后可重新提交。
      </div>
      <div v-if="errorCount" class="error-count">还有 {{ errorCount }} 项需修正</div>

      <el-form ref="formRef" :model="form" :rules="rules" label-position="top" size="small">
        <div class="section-title">基础</div>
        <div class="form-grid">
          <el-form-item label="主题名" prop="name" class="span-2">
            <el-input v-model="form.name" maxlength="40" placeholder="2-40 字，同店唯一" />
          </el-form-item>
          <el-form-item label="类型" prop="type">
            <el-select v-model="form.type">
              <el-option label="剧本杀" value="SCRIPT" />
              <el-option label="剧情密室" value="ESCAPE" />
              <el-option label="NPC 互动馆" value="NPC_HALL" />
            </el-select>
          </el-form-item>
          <el-form-item label="时长（分钟）" prop="durationMin">
            <el-input-number v-model="form.durationMin" :min="60" :max="480" :step="10" />
          </el-form-item>
          <el-form-item label="复位缓冲（分钟）" prop="bufferMin">
            <el-input-number v-model="form.bufferMin" :min="0" :max="120" :step="5" />
          </el-form-item>
        </div>

        <div class="section-title">人数与价格</div>
        <div class="form-grid">
          <el-form-item label="最少人数" prop="minPlayers">
            <el-input-number v-model="form.minPlayers" :min="1" :max="30" />
          </el-form-item>
          <el-form-item label="最多人数" prop="maxPlayers">
            <el-input-number v-model="form.maxPlayers" :min="1" :max="30" />
          </el-form-item>
          <el-form-item label="适龄下限" prop="ageMin">
            <el-input-number v-model="form.ageMin" :min="0" :max="18" />
          </el-form-item>
          <el-form-item label="包场价（元）" prop="pricePackageYuan">
            <el-input-number v-model="form.pricePackageYuan" :min="0.01" :precision="2" :step="10" />
          </el-form-item>
          <el-form-item label="人均价（元）" prop="priceSeatYuan">
            <el-input-number v-model="form.priceSeatYuan" :min="0.01" :precision="2" :step="10" />
          </el-form-item>
          <el-form-item label="定金类型">
            <el-select v-model="form.depositType">
              <el-option label="比例" value="RATE" />
              <el-option label="固定金额" value="FIXED" />
            </el-select>
          </el-form-item>
          <el-form-item v-if="form.depositType === 'RATE'" label="定金比例（0-1）">
            <el-input-number v-model="form.depositValue" :min="0" :max="1" :step="0.05" :precision="2" />
          </el-form-item>
          <el-form-item v-else label="固定定金（元）">
            <el-input-number v-model="form.depositValueYuan" :min="0" :precision="2" :step="10" />
          </el-form-item>
        </div>

        <div class="section-title">内容</div>
        <el-form-item label="简介" prop="description">
          <el-input
            v-model="form.description"
            type="textarea"
            :rows="4"
            maxlength="2000"
            show-word-limit
            placeholder="20-2000 字，与导入模板同源校验"
          />
        </el-form-item>
        <div class="form-grid">
          <el-form-item label="卖点 1（≤12 字）">
            <el-input v-model="form.sellingPoint1" maxlength="12" />
          </el-form-item>
          <el-form-item label="卖点 2（≤12 字）">
            <el-input v-model="form.sellingPoint2" maxlength="12" />
          </el-form-item>
          <el-form-item label="卖点 3（≤12 字）">
            <el-input v-model="form.sellingPoint3" maxlength="12" />
          </el-form-item>
          <el-form-item label="恐怖度 / 难度">
            <div class="two-inline">
              <el-input-number v-model="form.horrorLevel" :min="1" :max="5" size="small" />
              <el-input-number v-model="form.difficultyLevel" :min="1" :max="5" size="small" />
            </div>
          </el-form-item>
        </div>
        <el-form-item label="适龄提示">
          <el-input
            v-model="form.ageNotice"
            type="textarea"
            :rows="2"
            maxlength="200"
            show-word-limit
            placeholder="例如：建议 16 岁以上，未成年人需监护人陪同"
          />
        </el-form-item>

        <div class="section-title">展示与材料</div>
        <el-form-item label="封面图 URL（3:4 主海报，左侧缩略图可点击预览）">
          <div class="media-field">
            <MediaThumb :src="form.coverUrl" :name="form.name || '封面'" :width="56" :height="76" />
            <el-input v-model="form.coverUrl" maxlength="500" placeholder="/api/media/sh-demo/themes/theme-1/poster.webp" />
          </div>
        </el-form-item>
        <el-form-item label="剧照 URL（每行一条，最多 8 张）">
          <div class="gallery-field">
            <div v-if="galleryThumbs.length" class="gallery-field__thumbs">
              <MediaThumb
                v-for="(url, index) in galleryThumbs"
                :key="`${index}-${url}`"
                :src="url"
                :name="`剧照 ${index + 1}`"
                :width="64"
                :height="40"
              />
            </div>
            <div v-else class="gallery-field__empty">粘贴剧照 URL 后在此预览</div>
            <el-input
              v-model="form.galleryText"
              type="textarea"
              :rows="2"
              placeholder="/api/media/sh-demo/themes/theme-1/stills/still-1.webp"
            />
          </div>
        </el-form-item>

        <div class="section-title">高级与声明</div>
        <div class="form-grid">
          <el-form-item label="备案状态">
            <el-select v-model="form.filingStatus">
              <el-option label="未备案" value="NOT_FILED" />
              <el-option label="已备案" value="FILED" />
              <el-option label="备案中" value="PENDING" />
            </el-select>
          </el-form-item>
          <el-form-item label="备案编号">
            <el-input v-model="form.filingNo" maxlength="64" />
          </el-form-item>
        </div>
        <el-form-item prop="aiDeclaration">
          <el-checkbox v-model="form.aiDeclaration">
            我已确认拥有剧本与素材授权（勾选后开启该主题 AI 能力）
          </el-checkbox>
        </el-form-item>
      </el-form>
    </div>

    <template #footer>
      <div class="drawer-footer">
        <span class="small muted">新建主题为草稿；提交审核后才对玩家展示。</span>
        <div class="spacer" />
        <el-button v-if="currentThemeId" size="small" plain @click="charactersOpen = true">
          角色与服装
        </el-button>
        <el-button size="small" @click="emit('update:modelValue', false)">取消</el-button>
        <el-button type="primary" size="small" :loading="saving" @click="save">保存</el-button>
      </div>
    </template>

    <CharacterCostumeDrawer
      v-if="currentThemeId"
      v-model="charactersOpen"
      :theme-id="currentThemeId"
      :theme-name="form.name"
    />
  </el-drawer>
</template>

<style scoped>
.theme-form-wrap {
  padding-right: 4px;
}

.hint-bar {
  margin-bottom: 10px;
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

.error-count {
  margin-bottom: 8px;
  color: var(--red);
  font-size: 11.5px;
}

.section-title {
  margin: 12px 0 6px;
  padding-bottom: 4px;
  border-bottom: 1px solid var(--line-2);
  color: var(--faint);
  font-size: 10px;
  letter-spacing: 0.8px;
  text-transform: uppercase;
}

.form-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 0 12px;
}

.span-2 {
  grid-column: span 2;
}

.two-inline {
  display: flex;
  gap: 6px;
}

.media-field {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  width: 100%;
}

.media-field .el-input {
  flex: 1;
}

.gallery-field {
  width: 100%;
}

.gallery-field__thumbs {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-bottom: 6px;
}

.gallery-field__empty {
  margin-bottom: 6px;
  padding: 8px 10px;
  border: 1px dashed var(--line-2);
  border-radius: 6px;
  color: var(--faint);
  font-size: 11px;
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
