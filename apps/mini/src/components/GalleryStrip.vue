<script setup lang="ts">
import { ref } from 'vue';

const props = defineProps<{ images: string[]; themeName?: string }>();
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
        <view v-else class="gal__fallback" :class="`gal__fallback--${index % 3}`">
          <text class="gal__fallback-name">{{ themeName || '剧照' }}</text>
          <text class="gal__fallback-index sh-mono">STILL {{ String(index + 1).padStart(2, '0') }}</text>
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
  object-fit: cover;
}

.gal__fallback {
  width: 100%;
  height: 100%;
  padding: 20rpx;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  justify-content: flex-end;
  gap: 6rpx;
  background:
    radial-gradient(120% 90% at 88% 8%, rgba(63, 209, 180, 0.24), transparent 62%),
    linear-gradient(150deg, #1b2b28, #0d1416 62%, #1a1712);
}

.gal__fallback--1 {
  background:
    radial-gradient(120% 90% at 12% 6%, rgba(217, 182, 120, 0.22), transparent 62%),
    linear-gradient(150deg, #262019, #12100d 62%, #1b2422);
}

.gal__fallback--2 {
  background:
    radial-gradient(120% 90% at 82% 92%, rgba(96, 132, 190, 0.22), transparent 62%),
    linear-gradient(150deg, #18222e, #0c1117 62%, #17201e);
}

.gal__fallback-name {
  color: $m-ink2;
  font-family: 'Noto Serif CJK SC', 'Songti SC', serif;
  font-size: 28rpx;
  letter-spacing: 0.08em;
}

.gal__fallback-index {
  color: $m-faint;
  font-size: 18rpx;
  letter-spacing: 0.16em;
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
