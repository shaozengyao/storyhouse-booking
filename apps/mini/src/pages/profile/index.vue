<script setup lang="ts">
import { ref } from 'vue';
import { onShow } from '@dcloudio/uni-app';
import { ensureLogin } from '@/utils/api';

const nickname = ref('小满');
const logged = ref(false);

async function openOrders(): Promise<void> {
  uni.switchTab({ url: '/pages/orders/index' });
}

onShow(async () => {
  try {
    await ensureLogin();
    logged.value = true;
  } catch {
    logged.value = false;
  }
});
</script>

<template>
  <view class="sh-page">
    <view class="profile">
      <view class="avatar">满</view>
      <view>
        <view class="name">{{ nickname }}</view>
        <view class="sub">{{ logged ? '已登录 · 微信占位账号' : '未登录' }}</view>
      </view>
    </view>

    <view class="cells">
      <view class="cell" @tap="openOrders">
        <text>我的订单</text><text class="arrow">›</text>
      </view>
      <view class="cell">
        <text>优惠券</text><text class="arrow">›</text>
      </view>
      <view class="cell">
        <text>帮助与客服</text><text class="arrow">›</text>
      </view>
      <view class="cell">
        <text>适龄与退改规则</text><text class="arrow">›</text>
      </view>
    </view>

    <view class="note">V2.0 骨架：微信授权、订阅消息、优惠券与客服将在后续版本接入。</view>
  </view>
</template>

<style lang="scss" scoped>
.profile {
  margin-top: 24rpx;
  padding: 28rpx;
  border: 1rpx solid $sh-line;
  border-radius: 28rpx;
  background: $sh-panel;
  display: flex;
  align-items: center;
  gap: 20rpx;
}

.avatar {
  width: 92rpx;
  height: 92rpx;
  border-radius: 50%;
  background: $sh-brand-tint;
  border: 1rpx solid $sh-brand-line;
  color: $sh-brand;
  font-size: 36rpx;
  font-weight: 700;
  display: flex;
  align-items: center;
  justify-content: center;
}

.name {
  color: $sh-ink;
  font-size: 32rpx;
  font-weight: 650;
}

.sub {
  margin-top: 4rpx;
  color: $sh-muted;
  font-size: 21rpx;
}

.cells {
  margin-top: 24rpx;
  border: 1rpx solid $sh-line;
  border-radius: 24rpx;
  background: $sh-panel;
  overflow: hidden;
}

.cell {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 28rpx 24rpx;
  border-bottom: 1rpx solid $sh-line-2;
  color: $sh-ink-2;
  font-size: 25rpx;
}

.cell:last-child {
  border-bottom: none;
}

.arrow {
  color: $sh-faint;
}

.note {
  margin-top: 24rpx;
  color: $sh-faint;
  font-size: 20rpx;
  line-height: 1.7;
}
</style>
