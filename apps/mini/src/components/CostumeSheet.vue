<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { ThemeCostume } from '@storyhouse/types';
import { money } from '@/utils/format';

const props = defineProps<{
  visible: boolean;
  costume: ThemeCostume | null;
  themeName?: string;
  characterName?: string;
}>();

defineEmits<{
  (event: 'close'): void;
  (event: 'tryon', costume: ThemeCostume): void;
}>();

const imageFailed = ref(false);
const sizesText = computed(() => props.costume?.sizes || '到店确认');
const priceDelta = computed(() => Number(props.costume?.priceDelta ?? 0));

watch(
  () => props.costume?.id,
  () => {
    imageFailed.value = false;
  },
);
</script>

<template>
  <view v-if="visible && costume" class="cs-mask fade-in" @tap="$emit('close')">
    <view class="cs-sheet" @tap.stop>
      <view class="cs-grip" />
      <view class="cs-head">
        <view>
          <view class="cs-title">{{ costume.name }}</view>
          <view class="cs-sub">{{ themeName }} · {{ characterName }}</view>
        </view>
        <text class="cs-close" @tap="$emit('close')">×</text>
      </view>
      <scroll-view scroll-y class="cs-body">
        <view class="cs-visual">
          <image
            v-if="costume.imageUrl && !imageFailed"
            class="cs-image"
            :src="costume.imageUrl!"
            mode="aspectFill"
            @error="imageFailed = true"
          />
          <view v-else class="cs-placeholder">
            <text class="cs-placeholder__word">{{ costume.name }}</text>
            <text class="cs-placeholder__hint">试装照整理中，现场以实物为准</text>
          </view>
        </view>

        <view class="cs-tags">
          <text class="sh-chip">{{ costume.rentable ? '可租' : '仅现场穿着' }}</text>
          <text class="sh-chip">尺码 {{ sizesText }}</text>
          <text v-if="priceDelta > 0" class="sh-chip sh-chip--gold">
            到店加价 {{ money(priceDelta) }}
          </text>
        </view>

        <view class="cs-note">
          服装以门店实拍为准；线上加购能力即将开放，价格、押金与租借规则以门店确认为准。
        </view>
        <view class="cs-note cs-note--muted">
          模板试装只用角色与服装信息本地合成概念卡，不采集人脸照片、不调用生成接口。
        </view>
      </scroll-view>
      <view class="cs-foot">
        <view class="sh-btn sh-btn--ghost cs-foot__btn" @tap="$emit('close')">返回</view>
        <view class="sh-btn cs-foot__btn" @tap="$emit('tryon', costume)">用这套试装</view>
      </view>
    </view>
  </view>
</template>

<style lang="scss" scoped>
@keyframes cs-sheet-up {
  from {
    transform: translate3d(0, 100%, 0);
  }
  to {
    transform: translate3d(0, 0, 0);
  }
}

.cs-mask {
  position: fixed;
  inset: 0;
  z-index: 70;
  background: rgba(4, 8, 9, 0.68);
  display: flex;
  align-items: flex-end;
}

.cs-sheet {
  width: 100%;
  height: 78vh;
  border-radius: 32rpx 32rpx 0 0;
  border-top: 1rpx solid $m-line;
  background: $m-panel;
  display: flex;
  flex-direction: column;
  animation: cs-sheet-up 260ms $e-out both;
}

.cs-grip {
  width: 72rpx;
  height: 6rpx;
  margin: 16rpx auto 0;
  border-radius: 999rpx;
  background: $m-line;
}

.cs-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  padding: 20rpx 32rpx 14rpx;
}

.cs-title {
  color: $m-ink;
  font-size: 34rpx;
  font-weight: 650;
}

.cs-sub {
  margin-top: 4rpx;
  color: $m-muted;
  font-size: 22rpx;
}

.cs-close {
  width: 64rpx;
  height: 64rpx;
  border-radius: 50%;
  border: 1rpx solid $m-line;
  color: $m-ink2;
  font-size: 34rpx;
  display: flex;
  align-items: center;
  justify-content: center;
}

.cs-body {
  flex: 1;
  min-height: 0;
  padding: 0 32rpx;
  box-sizing: border-box;
}

.cs-visual {
  position: relative;
  height: 520rpx;
  border-radius: 24rpx;
  border: 1rpx solid $m-line;
  background: linear-gradient(150deg, #1b2b28, #0d1416 62%, #1a1712);
  overflow: hidden;
}

.cs-image {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.cs-placeholder {
  height: 100%;
  padding: 28rpx;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  justify-content: flex-end;
  gap: 8rpx;
  background:
    radial-gradient(120% 90% at 86% 8%, rgba(217, 182, 120, 0.26), transparent 62%),
    linear-gradient(150deg, #262019, #12100d 62%, #1b2422);
}

.cs-placeholder__word {
  color: $m-ink;
  font-family: 'Noto Serif CJK SC', 'Songti SC', serif;
  font-size: 44rpx;
  line-height: 1.4;
}

.cs-placeholder__hint {
  color: $m-faint;
  font-size: 22rpx;
}

.cs-tags {
  display: flex;
  flex-wrap: wrap;
  gap: 12rpx;
  margin-top: 20rpx;
}

.sh-chip--gold {
  border-color: $m-goldline;
  background: $m-gold-bg;
  color: $m-gold;
}

.cs-note {
  margin-top: 18rpx;
  color: $m-amber;
  font-size: 22rpx;
  line-height: 1.7;
}

.cs-note--muted {
  margin-top: 10rpx;
  color: $m-faint;
}

.cs-foot {
  display: flex;
  gap: 16rpx;
  padding: 20rpx 32rpx calc(24rpx + env(safe-area-inset-bottom));
}

.cs-foot__btn {
  flex: 1;
  height: 88rpx;
  font-size: 27rpx;
}
</style>
