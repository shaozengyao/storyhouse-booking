<script setup lang="ts">
import { computed, ref } from 'vue';
import { onShow } from '@dcloudio/uni-app';
import type { Order } from '@storyhouse/types';
import { api, ensureLogin } from '@/utils/api';
import { money, dateLabel, PLAYER_ORDER_LABELS } from '@/utils/format';

const filters = [
  { key: 'ALL', label: '全部' },
  { key: 'UPCOMING', label: '待到场' },
  { key: 'DONE', label: '已结束' },
] as const;

const orders = ref<Order[]>([]);
const loading = ref(true);
const error = ref('');
const filter = ref<'ALL' | 'UPCOMING' | 'DONE'>('ALL');
const motionOn = ref(uni.getStorageSync('sh_motion') !== 'off');
const rootClass = computed(() => (motionOn.value ? 'sh-page' : 'sh-page reduce-motion'));
const filtered = computed(() => {
  if (filter.value === 'ALL') return orders.value;
  if (filter.value === 'DONE') return orders.value.filter((item) => ['COMPLETED', 'CANCELLED', 'REFUNDED'].includes(item.status));
  return orders.value.filter((item) => ['PENDING_PAY', 'PENDING_GROUP', 'CONFIRMED', 'CHECKED_IN', 'IN_PROGRESS'].includes(item.status));
});

const statusClass = (status: string): string => {
  if (['CONFIRMED', 'CHECKED_IN', 'IN_PROGRESS'].includes(status)) return 'confirmed';
  if (['PENDING_PAY', 'PENDING_GROUP'].includes(status)) return 'pending';
  if (['CANCELLED', 'REFUNDED'].includes(status)) return 'muted';
  if (status === 'REFUNDING') return 'danger';
  return 'live';
};

async function load(): Promise<void> {
  loading.value = true;
  error.value = '';
  try {
    await ensureLogin();
    const res = await api.listMyOrders({ pageSize: 20 });
    orders.value = res.data.list;
  } catch (err) {
    error.value = (err as Error).message;
  } finally {
    setTimeout(() => {
      loading.value = false;
    }, 420);
  }
}

function setFilter(key: 'ALL' | 'UPCOMING' | 'DONE'): void {
  filter.value = key;
}

function goHome(): void {
  uni.switchTab({ url: '/pages/home/index' });
}

function openDetail(order: Order): void {
  uni.showModal({
    title: order.themeName ?? '订单详情',
    content: `${dateLabel(order.slotStartAt)} ${String(order.slotStartAt ?? '').slice(11, 16)}\n核销码：${order.checkinCode ?? '支付后生成'}\n状态：${PLAYER_ORDER_LABELS[order.status] ?? order.status}`,
    showCancel: false,
    confirmText: '知道了',
  });
}

onShow(() => {
  void load();
});
</script>

<template>
  <view :class="rootClass">
    <view class="head">
      <view class="head__title">我的订单</view>
      <view class="head__sub">成局与退款进度会在这里更新</view>
    </view>

    <view class="tabs">
      <view v-for="item in filters" :key="item.key" class="tab" :class="{ 'tab--on': filter === item.key }" @tap="setFilter(item.key)">
        {{ item.label }}
      </view>
    </view>

    <view v-if="loading" class="list">
      <view v-for="i in 2" :key="i" class="order skeleton" />
    </view>
    <view v-else-if="error" class="error">
      {{ error }}
      <view class="sh-btn sh-btn--ghost retry" @tap="load">重试</view>
    </view>
    <view v-else class="list">
      <view v-for="(order, index) in filtered" :key="order.id" class="order" :style="{ animationDelay: `${index * 42}ms` }" @tap="openDetail(order)">
        <view class="order__head">
          <text class="order__theme">{{ order.themeName ?? '主题场次' }}</text>
          <text class="order__state" :class="`state--${statusClass(order.status)}`">
            {{ PLAYER_ORDER_LABELS[order.status] ?? order.status }}
          </text>
        </view>
        <view class="order__meta">{{ dateLabel(order.slotStartAt) }} · {{ String(order.slotStartAt ?? '').slice(11, 16) }} · {{ order.roomName }}</view>
        <view class="order__row">
          <text class="order__seats">{{ order.mode === 'PACKAGE' ? '包场' : '拼场' }} · {{ order.seats }} 人</text>
          <text class="order__amount sh-mono">{{ money(order.totalAmount) }}</text>
        </view>
        <view v-if="order.status === 'PENDING_GROUP'" class="order__hint">拼场中，成局后自动确认，未成局原路退款</view>
        <view v-else-if="order.checkinCode" class="order__code">
          <text class="sh-faint">核销码</text>
          <text class="order__code-value sh-mono">{{ order.checkinCode }}</text>
        </view>
      </view>
      <view v-if="!filtered.length" class="empty">
        <view class="empty__title">还没有订单</view>
        <view class="empty__sub">去首页挑一场今晚的戏</view>
        <view class="sh-btn sh-btn--ghost empty__btn" @tap="goHome">去选场</view>
      </view>
    </view>
  </view>
</template>

<style lang="scss" scoped>
.head {
  padding: 24rpx 0 8rpx;
}

.head__title {
  color: $sh-ink;
  font-family: 'Noto Serif CJK SC', 'Songti SC', serif;
  font-size: 48rpx;
  letter-spacing: 0.04em;
}

.head__sub {
  margin-top: 4rpx;
  color: $sh-muted;
  font-size: 22rpx;
}

.tabs {
  display: flex;
  gap: 12rpx;
  margin: 24rpx 0 20rpx;
}

.tab {
  padding: 10rpx 24rpx;
  border: 1rpx solid $sh-line;
  border-radius: 999rpx;
  background: $sh-panel;
  color: $sh-muted;
  font-size: 23rpx;
}

.tab--on {
  border-color: $sh-brand-line;
  background: $sh-brand-tint;
  color: $sh-brand;
}

.list {
  display: flex;
  flex-direction: column;
  gap: 18rpx;
}

.order {
  padding: 24rpx;
  border: 1rpx solid $sh-line;
  border-radius: 26rpx;
  background: $sh-panel;
  animation: sh-rise 500ms cubic-bezier(0.16, 1, 0.3, 1) both;
}

.order__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.order__theme {
  color: $sh-ink;
  font-size: 30rpx;
  font-weight: 650;
}

.order__state {
  padding: 4rpx 14rpx;
  border-radius: 999rpx;
  border: 1rpx solid $sh-line;
  font-size: 19rpx;
  color: $sh-muted;
}

.state--pending {
  border-color: $sh-pending-line;
  background: $sh-pending-bg;
  color: $sh-pending;
}

.state--confirmed {
  border-color: $sh-confirmed-line;
  background: $sh-confirmed-bg;
  color: $sh-confirmed;
}

.state--live {
  border-color: $sh-live-line;
  background: $sh-live-bg;
  color: $sh-live;
}

.state--danger {
  border-color: $sh-danger-line;
  background: $sh-danger-bg;
  color: $sh-danger;
}

.order__meta {
  margin-top: 8rpx;
  color: $sh-muted;
  font-size: 22rpx;
}

.order__row {
  margin-top: 16rpx;
  display: flex;
  justify-content: space-between;
  align-items: baseline;
}

.order__seats {
  color: $sh-ink-2;
  font-size: 23rpx;
}

.order__amount {
  color: $sh-pending;
  font-size: 30rpx;
  font-weight: 650;
}

.order__hint {
  margin-top: 14rpx;
  padding: 12rpx 16rpx;
  border-radius: 14rpx;
  background: $sh-pending-bg;
  color: $sh-pending;
  font-size: 20rpx;
}

.order__code {
  margin-top: 14rpx;
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding-top: 14rpx;
  border-top: 1rpx dashed $sh-line;
}

.order__code-value {
  color: $sh-ink;
  font-size: 28rpx;
  letter-spacing: 0.08em;
}

.empty {
  padding: 90rpx 0;
  text-align: center;
}

.empty__title {
  color: $sh-ink;
  font-size: 30rpx;
  font-weight: 600;
}

.empty__sub {
  margin-top: 8rpx;
  color: $sh-muted;
  font-size: 22rpx;
}

.empty__btn {
  margin: 24rpx auto 0;
  width: 260rpx;
}

.error {
  margin-top: 30rpx;
  color: $sh-danger;
  font-size: 24rpx;
}

.retry {
  margin-top: 20rpx;
}
</style>
