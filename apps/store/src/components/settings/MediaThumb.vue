<script setup lang="ts">
import { computed, ref, watch } from 'vue';

/**
 * 素材缩略图：封面/剧照/定妆/服装共用。
 * 有图时直接预览（点击可放大），失败或未填时用同色系渐变 + 名称兜底，避免长期空白占位。
 */
const props = withDefaults(
  defineProps<{
    src?: string | null;
    name?: string;
    width?: number;
    height?: number;
    preview?: boolean;
  }>(),
  {
    src: '',
    name: '',
    width: 40,
    height: 56,
    preview: true,
  },
);

const failed = ref(false);

watch(
  () => props.src,
  () => {
    failed.value = false;
  },
);

const url = computed(() => String(props.src ?? '').trim());
const label = computed(() => String(props.name ?? '').trim() || '未命名');
const sizeStyle = computed(() => ({ width: `${props.width}px`, height: `${props.height}px` }));
const previewList = computed(() => (url.value ? [url.value] : []));
</script>

<template>
  <el-image
    v-if="url && !failed"
    class="media-thumb"
    :src="url"
    :style="sizeStyle"
    fit="cover"
    :preview-src-list="preview ? previewList : []"
    :initial-index="0"
    preview-teleported
    hide-on-click-modal
    @error="failed = true"
  >
    <template #error>
      <div class="media-thumb__fallback" :style="sizeStyle">
        <span class="media-thumb__name">{{ label }}</span>
        <span class="media-thumb__hint">暂无图</span>
      </div>
    </template>
  </el-image>
  <div v-else class="media-thumb__fallback" :style="sizeStyle">
    <span class="media-thumb__name">{{ label }}</span>
    <span class="media-thumb__hint">暂无图</span>
  </div>
</template>

<style scoped>
.media-thumb {
  display: block;
  border: 1px solid var(--line-2);
  border-radius: 6px;
  background: var(--panel-2);
  object-fit: cover;
  overflow: hidden;
  flex-shrink: 0;
}

.media-thumb :deep(img) {
  object-fit: cover;
}

.media-thumb__fallback {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  justify-content: flex-end;
  gap: 1px;
  padding: 4px;
  box-sizing: border-box;
  border: 1px solid var(--line-2);
  border-radius: 6px;
  background:
    radial-gradient(120% 90% at 86% 8%, rgba(63, 209, 180, 0.24), transparent 62%),
    linear-gradient(150deg, #1b2b28, #0d1416 62%, #1a1712);
  overflow: hidden;
  flex-shrink: 0;
}

.media-thumb__name {
  color: var(--ink-2);
  font-size: 9px;
  line-height: 1.2;
  word-break: break-all;
}

.media-thumb__hint {
  color: var(--faint);
  font-size: 8px;
  line-height: 1.2;
}
</style>
