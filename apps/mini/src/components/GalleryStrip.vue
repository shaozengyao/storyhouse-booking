<script setup lang="ts">
import { ref } from 'vue';

const props = defineProps<{ images: string[] }>();
const emit = defineEmits<{ (event: 'view', index: number): void }>();

const failed = ref<Record<number, boolean>>({});
let lastIndex = 0;

function markFailed(index: number): void {
  failed.value = { ...failed.value, [index]: true };
}

function onScroll(event: { detail: { scrollLeft: number } }): void {
  const step = uni.upx2px(336);
  if (step <= 0) return;
  const index = Math.min(props.images.length - 1, Math.max(0, Math.round(event.detail.scrollLeft / step)));
  if (index !== lastIndex) {
    lastIndex = index;
    emit('view', index);
  }
}
</script>

<template>
  <scroll-view scroll-x class="gal" :show-scrollbar="false" @scroll="onScroll">
    <view class="gal__inner">
      <view v-for="(url, index) in images.slice(0, 6)" :key="index" class="gal__card">
        <image
          v-if="url && !failed[index]"
          class="gal__img"
          :src="url"
          mode="aspectFill"
          @error="markFailed(index)"
        />
        <view v-else class="gal__fallback">
          <text class="gal__fallback-text">剧照加载失败</text>
        </view>
      </view>
      <view class="gal__tail" />
    </view>
  </scroll-view>
</template>

<style lang="scss" scoped>
.gal {
  width: 100%;
  white-space: nowrap;
}

.gal__inner {
  display: inline-flex;
  align-items: center;
  gap: 16rpx;
}

.gal__card {
  width: 320rpx;
  height: 200rpx;
  border-radius: 22rpx;
  border: 1rpx solid $m-line;
  background: linear-gradient(150deg, #1b2b28, #0d1416 60%, #1a1712);
  overflow: hidden;
  flex-shrink: 0;
}

.gal__img {
  width: 100%;
  height: 100%;
}

.gal__fallback {
  width: 100%;
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
}

.gal__fallback-text {
  color: $m-faint;
  font-size: 22rpx;
}

.gal__tail {
  width: 32rpx;
  flex-shrink: 0;
}

@media screen and (max-width: 350px) {
  .gal__card {
    width: 280rpx;
    height: 176rpx;
  }
}
</style>
