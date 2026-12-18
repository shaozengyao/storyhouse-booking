<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import { ElMessage } from 'element-plus';
import {
  shopsApi,
  type ThemeAssetPack,
  type ThemeAssetPackCategory,
  type ThemeAssetPackCategoryKey,
  type ThemeAssetPackItem,
} from '@/api/shops';
import MediaThumb from './MediaThumb.vue';
import { fetchAssetBlob, saveBlob } from '@/utils/download';
import { createZip, type ZipEntry } from '@/utils/zip';

const props = defineProps<{
  modelValue: boolean;
  themeId: string | null;
  themeName?: string;
}>();

const emit = defineEmits<{
  (event: 'update:modelValue', value: boolean): void;
  /** 空素材时跳回主题编辑补充素材 */
  (event: 'edit'): void;
}>();

const visible = computed({
  get: () => props.modelValue,
  set: (value: boolean) => emit('update:modelValue', value),
});

const viewportWidth = ref(window.innerWidth);
const drawerSize = computed(() => (viewportWidth.value <= 640 ? '100%' : '720px'));
const handleResize = (): void => {
  viewportWidth.value = window.innerWidth;
};
onMounted(() => window.addEventListener('resize', handleResize));
onUnmounted(() => window.removeEventListener('resize', handleResize));

const loading = ref(false);
const pack = ref<ThemeAssetPack | null>(null);
const loadError = ref('');
const downloadingAll = ref(false);
const downloadingId = ref('');
const progressText = ref('');
const downloadError = ref('');
const retryTarget = ref<'ALL' | string | null>(null);

const themeTitle = computed(() => pack.value?.themeName || props.themeName || '主题');
const categories = computed<ThemeAssetPackCategory[]>(() => pack.value?.categories ?? []);
const allItems = computed<ThemeAssetPackItem[]>(() =>
  categories.value.flatMap((category) => category.items),
);
const totalCount = computed(() => pack.value?.totalCount ?? 0);

const EMPTY_HINTS: Record<ThemeAssetPackCategoryKey, string> = {
  COVER: '尚未上传封面。可在「编辑主题 → 展示与材料」补充封面图。',
  GALLERY: '尚未上传剧照。可在「编辑主题 → 展示与材料」补充剧照。',
  PORTRAIT: '角色尚未上传立绘。可在「角色与服装」补充角色立绘。',
  COSTUME: '服装尚未上传实拍参考。可在「角色与服装」补充服装图。',
};

async function load(): Promise<void> {
  if (!props.themeId) {
    return;
  }
  loading.value = true;
  loadError.value = '';
  pack.value = null;
  downloadError.value = '';
  retryTarget.value = null;
  try {
    pack.value = await shopsApi.themeAssetPack(props.themeId);
  } catch {
    loadError.value = '素材清单加载失败，请检查网络后重试。';
  } finally {
    loading.value = false;
  }
}

function resetDownloadState(): void {
  downloadError.value = '';
  retryTarget.value = null;
  progressText.value = '';
}

async function downloadItem(item: ThemeAssetPackItem): Promise<void> {
  if (downloadingAll.value) {
    return;
  }
  downloadingId.value = item.id;
  resetDownloadState();
  try {
    const blob = await fetchAssetBlob(item.url);
    saveBlob(blob, item.fileName);
  } catch {
    downloadError.value = `「${item.name}」下载失败，请检查网络后重试。`;
    retryTarget.value = item.id;
    ElMessage.error('素材下载失败，可点击重试');
  } finally {
    downloadingId.value = '';
  }
}

async function downloadAll(): Promise<void> {
  if (!allItems.value.length || downloadingAll.value) {
    return;
  }
  downloadingAll.value = true;
  resetDownloadState();
  const entries: ZipEntry[] = [];
  try {
    for (let index = 0; index < allItems.value.length; index += 1) {
      const item = allItems.value[index];
      progressText.value = `正在读取素材 ${index + 1}/${allItems.value.length}：${item.name}`;
      const blob = await fetchAssetBlob(item.url);
      entries.push({
        name: item.fileName,
        data: new Uint8Array(await blob.arrayBuffer()),
      });
    }
    progressText.value = '正在生成压缩包…';
    const themeStem = themeTitle.value.replace(/[\\/:*?"<>|]/g, '').trim() || '主题';
    saveBlob(createZip(entries), `${themeStem}-素材包.zip`);
    ElMessage.success(`已下载 ${entries.length} 个素材`);
  } catch {
    downloadError.value = '素材包打包失败，请检查网络后重试。';
    retryTarget.value = 'ALL';
    ElMessage.error('素材包下载失败，可点击重试');
  } finally {
    downloadingAll.value = false;
    progressText.value = '';
  }
}

function retry(): void {
  if (retryTarget.value === 'ALL') {
    void downloadAll();
    return;
  }
  const target = allItems.value.find((item) => item.id === retryTarget.value);
  if (target) {
    void downloadItem(target);
  }
}

function emptyHint(key: ThemeAssetPackCategoryKey): string {
  return EMPTY_HINTS[key] ?? '暂无该类素材。';
}

function goEdit(): void {
  emit('update:modelValue', false);
  emit('edit');
}

watch(
  () => props.modelValue,
  (open) => {
    if (open) {
      void load();
    }
  },
);

watch(
  () => props.themeId,
  () => {
    if (props.modelValue) {
      void load();
    }
  },
);

onMounted(() => {
  if (props.modelValue) {
    void load();
  }
});
</script>

<template>
  <el-drawer
    v-model="visible"
    :size="drawerSize"
    :title="`素材包 · ${themeTitle}`"
    destroy-on-close
  >
    <div v-loading="loading" class="asset-pack">
      <div v-if="loadError" class="asset-pack__error">
        <span>{{ loadError }}</span>
        <el-button link type="primary" size="small" @click="load">重试</el-button>
      </div>

      <template v-else-if="pack">
        <div class="asset-pack__head">
          <div>
            <div class="strong">{{ themeTitle }} · 共 {{ totalCount }} 个素材</div>
            <div class="small muted">
              按当前主题关联的封面、剧照、角色立绘与服装实拍整理，可直接用于投放与社媒。
            </div>
          </div>
          <el-button
            type="primary"
            size="small"
            :disabled="!totalCount"
            :loading="downloadingAll"
            @click="downloadAll"
          >
            下载全部（{{ totalCount }}）
          </el-button>
        </div>

        <div v-if="progressText" class="asset-pack__progress">{{ progressText }}</div>

        <div v-if="downloadError" class="asset-pack__error">
          <span>{{ downloadError }}</span>
          <el-button link type="primary" size="small" @click="retry">重试</el-button>
        </div>

        <div v-if="!totalCount" class="asset-pack__empty">
          <div class="strong">《{{ themeTitle }}》还没有可下载的素材</div>
          <div class="small muted">
            先在「编辑主题」补充封面与剧照，或在「角色与服装」补充立绘和服装实拍；保存后回到这里即可下载。
          </div>
          <el-button size="small" plain @click="goEdit">去补充素材</el-button>
        </div>

        <template v-else>
          <section v-for="category in categories" :key="category.key" class="asset-group">
            <div class="asset-group__head">
              <span class="strong">{{ category.label }}</span>
              <span class="small muted">{{ category.items.length }} 个</span>
            </div>
            <div v-if="category.items.length" class="asset-grid">
              <div v-for="item in category.items" :key="item.id" class="asset-item">
                <MediaThumb :src="item.url" :name="item.name" :width="56" :height="48" />
                <div class="asset-item__meta">
                  <div class="asset-item__name">{{ item.name }}</div>
                  <div class="asset-item__file small muted">{{ item.fileName }}</div>
                </div>
                <el-button
                  link
                  type="primary"
                  size="small"
                  :loading="downloadingId === item.id"
                  :disabled="downloadingAll"
                  @click="downloadItem(item)"
                >
                  下载
                </el-button>
              </div>
            </div>
            <div v-else class="asset-group__empty">{{ emptyHint(category.key) }}</div>
          </section>
        </template>
      </template>
    </div>
  </el-drawer>
</template>

<style scoped>
.asset-pack {
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-height: 180px;
}

.asset-pack__head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  padding-bottom: 10px;
  border-bottom: 1px solid var(--line-2);
}

.asset-pack__progress {
  color: var(--muted);
  font-size: 11.5px;
}

.asset-pack__error {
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

.asset-pack__empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  padding: 36px 20px;
  border: 1px dashed var(--line-2);
  border-radius: 8px;
  text-align: center;
}

.asset-pack__empty .small {
  max-width: 420px;
  line-height: 1.7;
}

.asset-group {
  padding-top: 10px;
  border-top: 1px solid var(--line-2);
}

.asset-group:first-of-type {
  border-top: 0;
  padding-top: 0;
}

.asset-group__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 8px;
}

.asset-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(260px, 1fr));
  gap: 8px;
}

.asset-item {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px;
  border: 1px solid var(--line-2);
  border-radius: 7px;
  background: var(--panel-2);
}

.asset-item__meta {
  flex: 1;
  min-width: 0;
}

.asset-item__name {
  overflow: hidden;
  color: var(--ink-2);
  font-size: 12px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.asset-item__file {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.asset-group__empty {
  padding: 10px 12px;
  border: 1px dashed var(--line-2);
  border-radius: 7px;
  color: var(--faint);
  font-size: 11.5px;
}

@media (max-width: 640px) {
  .asset-pack__head {
    flex-direction: column;
    align-items: stretch;
  }

  .asset-grid {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
