<script setup lang="ts">
import { computed, ref } from 'vue';
import { onShow } from '@dcloudio/uni-app';
import type { Order } from '@storyhouse/types';
import ReadonlyBanner from '@/components/ReadonlyBanner.vue';
import { api, ensureLogin } from '@/utils/api';
import { money, dateLabel } from '@/utils/format';
import { balanceOf } from '@/utils/order-pricing';
import {
  ORDER_TABS,
  matchesTab,
  orderRefundSubStatusText,
  orderStatusText,
  type OrderTabKey,
} from '@/utils/order-status';
import { refreshUnread } from '@/utils/unread';

const orders = ref<Order[]>([]);
const loading = ref(true);
const error = ref('');
const filter = ref<OrderTabKey>('ALL');
const motionOn = ref(uni.getStorageSync('sh_motion') !== 'off');
const rootClass = computed(() => (motionOn.value ? 'sh-page' : 'sh-page reduce-motion'));
const activeTab = computed(() => ORDER_TABS.find((item) => item.key === filter.value) ?? ORDER_TABS[0]);
const filtered = computed(() => orders.value.filter((item) => matchesTab(item, filter.value)));

/** C-08：仅跨店时显示门店分组头，单店不增加视觉噪音 */
const groups = computed(() => {
  const list = filtered.value;
  const shops = new Set(list.map((item) => item.shopName ?? ''));
  if (shops.size <= 1) {
    return [{ shopName: '', orders: list }];
  }
  const map = new Map<string, Order[]>();
  for (const order of list) {
    const key = order.shopName ?? '其他门店';
    map.set(key, [...(map.get(key) ?? []), order]);
  }
  return [...map.entries()].map(([shopName, grouped]) => ({ shopName, orders: grouped }));
});

/** 退款申请中/已退款：票根列表隐藏核销码，改展示退款状态，避免误核销 */
function refundLocked(order: Order): boolean {
  return Boolean(order.refundSubStatus && order.refundSubStatus !== 'NONE');
}

/** 票根夹与详情同口径：尾款 = 总价 − 定金 */
function balanceOfOrder(order: Order): number {
  return balanceOf(order.totalAmount ?? 0, order.depositAmount ?? 0);
}

const statusClass = (status: string): string => {
  if (['UPCOMING', 'ONGOING'].includes(status)) return 'confirmed';
  if (['TO_PAY', 'GROUPING'].includes(status)) return 'pending';
  if (status === 'CLOSED') return 'muted';
  if (status === 'FINISHED') return 'done';
  if (status === 'MISSED') return 'muted';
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

function setFilter(key: OrderTabKey): void {
  filter.value = key;
}

function goHome(): void {
  uni.switchTab({ url: '/pages/home/index' });
}

function openDetail(order: Order): void {
  uni.navigateTo({ url: `/pages/order-detail/index?orderId=${order.id}` });
}

onShow(() => {
  void load();
  void refreshUnread();
});
</script>

<template>
  <view :class="rootClass">
    <view class="head">
      <view class="head__title">票根夹</view>
      <view class="head__sub">按场次排好，开场前看最新一张</view>
    </view>

    <ReadonlyBanner />

    <view class="tabs">
      <view v-for="item in ORDER_TABS" :key="item.key" class="tab" :class="{ 'tab--on': filter === item.key }" @tap="setFilter(item.key)">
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
      <template v-for="(group, groupIndex) in groups" :key="group.shopName || 'single'">
        <view v-if="group.shopName" class="group-head">
          <text class="group-head__name">{{ group.shopName }}</text>
          <text class="group-head__count">{{ group.orders.length }} 单</text>
        </view>
        <view
          v-for="(order, index) in group.orders"
          :key="order.id"
          class="order"
          :style="{ animationDelay: `${(groupIndex * 2 + index) * 42}ms` }"
          @tap="openDetail(order)"
        >
          <view class="order__stub">
            <text class="order__no">{{ order.orderNo.slice(-4) }}</text>
            <text class="order__stub-label" data-micro-label>NO.</text>
          </view>
          <view class="order__main">
            <view class="order__head">
              <text class="order__theme">{{ order.themeName ?? '主题场次' }}</text>
              <view class="order__tags">
                <text v-if="orderRefundSubStatusText(order)" class="order__refund">{{ orderRefundSubStatusText(order) }}</text>
                <text class="order__state" :class="`state--${statusClass(order.status)}`">
                  {{ orderStatusText(order) }}
                </text>
              </view>
            </view>
            <view class="order__meta">{{ dateLabel(order.slotStartAt) }} · {{ String(order.slotStartAt ?? '').slice(11, 16) }} · {{ order.roomName }}</view>
            <view v-if="order.shopName" class="order__shop">{{ order.shopName }}</view>
            <view class="order__row">
              <text class="order__seats">{{ order.mode === 'PACKAGE' ? '包场' : '拼场' }} · {{ order.seats }} 人</text>
              <text class="order__amount sh-mono">{{ money(order.totalAmount) }}</text>
            </view>
            <view
              v-if="['TO_PAY', 'GROUPING', 'UPCOMING'].includes(String(order.status))"
              class="order__tail"
            >
              <text>尾款 {{ money(balanceOfOrder(order)) }}</text>
              <text class="order__rule">开场前 4 小时可退改</text>
            </view>
            <view v-if="order.status === 'GROUPING'" class="order__hint">拼场中，成局后自动确认，未成局原路退款</view>
            <view v-else-if="order.checkinCode && !refundLocked(order)" class="order__code">
              <text class="order__code-label">核销码</text>
              <text class="order__code-value sh-mono">{{ order.checkinCode }}</text>
            </view>
            <view v-else-if="refundLocked(order)" class="order__refund-line">
              {{ orderRefundSubStatusText(order) }} · 核销码已隐藏
            </view>
          </view>
        </view>
      </template>
      <view v-if="!filtered.length" class="empty">
        <view class="empty__title">{{ activeTab.empty }}</view>
        <template v-if="filter === 'ALL'">
          <view class="empty__sub">去首页挑一场今晚的戏</view>
          <view class="sh-btn sh-btn--ghost empty__btn" @tap="goHome">去选场</view>
        </template>
      </view>
    </view>
  </view>
</template>

<style lang="scss" scoped>
.head {
  padding: 24rpx 0 8rpx;
}

.head__title {
  color: $m-ink;
  font-family: 'Noto Serif CJK SC', 'Songti SC', serif;
  font-size: 48rpx;
  letter-spacing: 0.04em;
}

.head__sub {
  margin-top: 4rpx;
  color: $m-muted;
  font-size: 12px;
}

.tabs {
  display: flex;
  flex-wrap: wrap;
  gap: 12rpx;
  margin: 24rpx 0 20rpx;
}

.tab {
  padding: 10rpx 24rpx;
  border: 1rpx solid $m-line;
  border-radius: 999rpx;
  background: $m-card;
  color: $m-muted;
  font-size: 12px;
}

.tab--on {
  border-color: $m-brandline;
  background: $m-tint;
  color: $m-brand;
}

.list {
  display: flex;
  flex-direction: column;
  gap: 18rpx;
}

.order {
  position: relative;
  display: flex;
  overflow: hidden;
  border: 1rpx solid rgba(230, 180, 92, 0.2);
  border-radius: 6rpx;
  background: linear-gradient(150deg, #17241f, #0d1512);
  animation: sh-rise 500ms cubic-bezier(0.16, 1, 0.3, 1) both;
}

.order__stub {
  width: 84rpx;
  flex: none;
  border-right: 1rpx dashed rgba(230, 180, 92, 0.28);
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8rpx;
  background: rgba(230, 180, 92, 0.05);
}

.order__no {
  font-family: $i-mono;
  font-size: 12px;
  letter-spacing: 0.04em;
  color: $i-gold;
}

.order__stub-label {
  font-family: $i-mono;
  font-size: 9px;
  letter-spacing: 0.12em;
  color: $i-muted;
}

.order__main {
  flex: 1;
  min-width: 0;
  padding: 22rpx 24rpx;
}

.order__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14rpx;
}

.order__tags {
  display: flex;
  align-items: center;
  gap: 8rpx;
  flex-shrink: 0;
}

.order__refund {
  padding: 4rpx 12rpx;
  border: 1rpx solid $m-amberline;
  border-radius: 999rpx;
  background: $m-amber-bg;
  color: $m-amber;
  font-size: 12px;
}

.order__theme {
  color: $m-ink;
  font-size: 15px;
  font-weight: 650;
}

.order__state {
  padding: 4rpx 14rpx;
  border-radius: 999rpx;
  border: 1rpx solid $m-line;
  font-size: 12px;
  color: $m-muted;
}

.state--pending {
  border-color: $m-amberline;
  background: $m-amber-bg;
  color: $m-amber;
}

.state--confirmed {
  border-color: $m-blueline;
  background: $m-blue-bg;
  color: $m-blue;
}

.state--live {
  border-color: $m-greenline;
  background: $m-green-bg;
  color: $m-green;
}

.state--danger {
  border-color: $m-redline;
  background: $m-red-bg;
  color: $m-red;
}

.order__meta {
  margin-top: 8rpx;
  color: $m-muted;
  font-size: 12px;
}

.group-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  margin: 12rpx 0 2rpx;
  padding: 0 4rpx;
}

.group-head__name {
  color: $m-ink;
  font-size: 13px;
  font-weight: 650;
}

.group-head__count {
  color: $m-muted;
  font-size: 12px;
}

.order__shop {
  margin-top: 4rpx;
  color: $m-muted;
  font-size: 12px;
}

.order__row {
  margin-top: 16rpx;
  display: flex;
  justify-content: space-between;
  align-items: baseline;
}

.order__seats {
  color: $m-ink2;
  font-size: 12px;
}

.order__amount {
  color: $m-amber;
  font-size: 15px;
  font-weight: 650;
}

.order__hint {
  margin-top: 14rpx;
  padding: 12rpx 16rpx;
  border-radius: 14rpx;
  background: $m-amber-bg;
  color: $m-amber;
  font-size: 12px;
  line-height: 1.5;
}

.order__tail {
  display: flex;
  justify-content: space-between;
  gap: 16rpx;
  margin-top: 8rpx;
  color: $m-muted;
  font-size: 12px;
}

.order__rule {
  color: $m-muted;
}

.order__refund-line {
  margin-top: 10rpx;
  padding: 8rpx 14rpx;
  border-radius: 12rpx;
  background: $m-red-bg;
  color: $m-red;
  font-size: 12px;
}

.order__code {
  margin-top: 14rpx;
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding-top: 14rpx;
  border-top: 1rpx dashed $m-line;
}

.order__code-label {
  color: $m-muted;
  font-size: 12px;
}

.order__code-value {
  color: $m-ink;
  font-size: 14px;
  letter-spacing: 0.06em;
}

.empty {
  padding: 90rpx 0;
  text-align: center;
}

.empty__title {
  color: $m-ink;
  font-size: 14px;
  font-weight: 600;
}

.empty__sub {
  margin-top: 8rpx;
  color: $m-muted;
  font-size: 12px;
}

.empty__btn {
  margin: 24rpx auto 0;
  width: 260rpx;
}

.error {
  margin-top: 30rpx;
  color: $m-red;
  font-size: 12px;
}

.retry {
  margin-top: 20rpx;
}
</style>
