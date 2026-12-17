<script setup lang="ts">
import { computed } from 'vue';
import { CONTENT_FLAG_GROUPS, type ContentFlag } from '@/utils/content-flags';

const props = defineProps<{
  visible: boolean;
  flags: ContentFlag[];
  ageNotice?: string;
}>();

defineEmits<{ (event: 'close'): void }>();

const groups = computed(() =>
  CONTENT_FLAG_GROUPS.map((group) => ({
    ...group,
    items: props.flags.filter((flag) => flag.group === group.key),
  })).filter((group) => group.items.length > 0),
);
</script>

<template>
  <view v-if="visible" class="cn-mask fade-in" @tap="$emit('close')">
    <view class="cn-sheet" @tap.stop>
      <view class="cn-grip" />
      <view class="cn-head">
        <view>
          <text class="cn-title">内容分级与适龄</text>
          <text class="cn-sub">门店自评，非官方分级</text>
        </view>
        <text class="cn-close" @tap="$emit('close')">×</text>
      </view>
      <scroll-view scroll-y class="cn-body">
        <view v-for="group in groups" :key="group.key" class="cn-group">
          <view class="cn-group__title">{{ group.label }}</view>
          <view v-for="flag in group.items" :key="flag.code" class="cn-item">
            <view class="cn-item__dot" :class="{ 'cn-item__dot--strong': flag.strong }" />
            <view class="cn-item__body">
              <view class="cn-item__name">{{ flag.label }}</view>
              <view class="cn-item__note">{{ flag.note }}</view>
            </view>
          </view>
        </view>
        <view v-if="ageNotice" class="cn-age">
          <view class="cn-age__title">适龄提示</view>
          <view class="cn-age__text">{{ ageNotice }}</view>
        </view>
        <view class="cn-foot">现场可与工作人员沟通调整强度；如感到不适可随时示意暂停。</view>
      </scroll-view>
    </view>
  </view>
</template>

<style lang="scss" scoped>
@keyframes sh-sheet-up {
  from {
    transform: translate3d(0, 100%, 0);
  }
  to {
    transform: translate3d(0, 0, 0);
  }
}

.cn-mask {
  position: fixed;
  inset: 0;
  z-index: 60;
  background: rgba(4, 8, 9, 0.62);
  display: flex;
  align-items: flex-end;
}

.cn-sheet {
  width: 100%;
  height: 78vh;
  border-radius: 32rpx 32rpx 0 0;
  border-top: 1rpx solid $m-line;
  background: $m-panel;
  display: flex;
  flex-direction: column;
  animation: sh-sheet-up 260ms $e-out both;
}

.cn-grip {
  width: 72rpx;
  height: 6rpx;
  margin: 16rpx auto 0;
  border-radius: 999rpx;
  background: $m-line;
}

.cn-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 20rpx 32rpx 16rpx;
}

.cn-title {
  display: block;
  color: $m-ink;
  font-size: 32rpx;
  font-weight: 650;
}

.cn-sub {
  display: block;
  margin-top: 4rpx;
  color: $m-faint;
  font-size: 21rpx;
}

.cn-close {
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

.cn-body {
  flex: 1;
  min-height: 0;
  padding: 0 32rpx calc(24rpx + env(safe-area-inset-bottom));
  box-sizing: border-box;
}

.cn-group {
  margin-top: 22rpx;
}

.cn-group__title {
  color: $m-muted;
  font-size: 24rpx;
}

.cn-item {
  display: flex;
  gap: 14rpx;
  padding: 16rpx 0;
  border-bottom: 1rpx solid $m-line2;
}

.cn-item__dot {
  width: 14rpx;
  height: 14rpx;
  margin-top: 12rpx;
  border-radius: 50%;
  background: $m-brand;
  flex-shrink: 0;
}

.cn-item__dot--strong {
  background: $m-red;
}

.cn-item__name {
  color: $m-ink;
  font-size: 28rpx;
  font-weight: 600;
}

.cn-item__note {
  margin-top: 4rpx;
  color: $m-muted;
  font-size: 24rpx;
  line-height: 1.6;
}

.cn-age {
  margin-top: 28rpx;
  padding: 20rpx 22rpx;
  border: 1rpx solid $m-amberline;
  border-radius: 18rpx;
  background: $m-amber-bg;
}

.cn-age__title {
  color: $m-amber;
  font-size: 24rpx;
}

.cn-age__text {
  margin-top: 6rpx;
  color: $m-amber;
  font-size: 24rpx;
  line-height: 1.7;
}

.cn-foot {
  margin-top: 28rpx;
  color: $m-faint;
  font-size: 22rpx;
  line-height: 1.6;
}
</style>
