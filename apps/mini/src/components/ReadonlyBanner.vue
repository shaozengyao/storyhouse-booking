<script setup lang="ts">
import { computed } from 'vue';
import { clientGateState, goUpgradePage } from '@/utils/client-version';

/** 灰度只读模式提示：浏览与查订单可用，写操作由服务端明确拦截并给原因（B3-3c） */
const visible = computed(() => clientGateState.readOnly && !clientGateState.blocked);

function open(): void {
  goUpgradePage(clientGateState);
}
</script>

<template>
  <view v-if="visible" class="ro-banner" @tap="open">
    <text class="ro-banner__text">
      {{ clientGateState.readOnlyReason || '灰度只读模式：仅支持浏览与查看订单' }}
    </text>
    <text class="ro-banner__link">升级</text>
  </view>
</template>

<style scoped lang="scss">
.ro-banner {
  display: flex;
  align-items: center;
  gap: 10px;
  margin: 0 0 16rpx;
  padding: 16rpx 20rpx;
  border: 1rpx solid $m-amberline;
  border-radius: $m-r-sm;
  background: $m-amber-bg;
}

.ro-banner__text {
  flex: 1;
  min-width: 0;
  font-size: 24rpx;
  line-height: 1.5;
  color: $m-amber;
  word-break: break-word;
}

.ro-banner__link {
  flex: 0 0 auto;
  padding: 8rpx 14rpx;
  border-radius: $m-r-pill;
  font-size: 23rpx;
  color: $m-on-brand;
  background: $m-amber;
}
</style>
