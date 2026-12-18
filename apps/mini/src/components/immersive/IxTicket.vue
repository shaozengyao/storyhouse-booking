<script setup lang="ts">
/** 票根骨架：纸面 + 打孔 + 存根；内容由页面按信息层级填充 */
withDefaults(defineProps<{ paper?: boolean; rotate?: boolean }>(), {
  paper: true,
  rotate: false,
});
</script>

<template>
  <view class="ix-ticket ticket" :class="{ 'ix-paper': paper, 'ticket--rotate': rotate }">
    <view class="ix-ticket__main">
      <slot name="main" />
    </view>
    <view class="ix-ticket__stub">
      <view class="ix-notch ix-notch--l" />
      <view class="ix-notch ix-notch--r" />
      <slot name="stub" />
    </view>
  </view>
</template>

<style lang="scss" scoped>
.ticket {
  box-shadow: 0 26rpx 46rpx rgba(0, 0, 0, 0.65), inset 0 1rpx 0 rgba(255, 255, 255, 0.35);
}

.ticket--rotate {
  transform: rotate(-1.2deg);
}

.ix-ticket__stub {
  min-height: 76rpx;
}

.ix-notch {
  top: -13rpx;
}
</style>
