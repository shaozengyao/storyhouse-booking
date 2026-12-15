<script setup lang="ts">
import { computed, ref } from 'vue';
import { onLoad, onShow } from '@dcloudio/uni-app';
import type { OrderDetail } from '@storyhouse/types';
import { api, ensureLogin } from '@/utils/api';
import { DEMO_MODE } from '@/utils/features';
import { buildMockQr } from '@/utils/qr-mock';
import { dateLabel, timeOf, PLAYER_ORDER_LABELS } from '@/utils/format';

const orderId = ref('');
const detail = ref<OrderDetail | null>(null);
const loading = ref(true);
const refreshing = ref(false);
const error = ref('');
const motionOn = ref(uni.getStorageSync('sh_motion') !== 'off');
const rootClass = computed(() => (motionOn.value ? 'sh-page' : 'sh-page reduce-motion'));

const order = computed(() => detail.value?.order ?? null);
const code = computed(() => order.value?.checkinCode ?? '');
const checkedIn = computed(() =>
  ['ONGOING', 'FINISHED'].includes(order.value?.status ?? ''),
);
const qrMatrix = computed(() =>
  buildMockQr(`${order.value?.orderNo ?? orderId.value}:${code.value}`),
);

async function load(): Promise<void> {
  if (!orderId.value) return;
  error.value = '';
  try {
    await ensureLogin();
    const res = await api.getOrder(orderId.value);
    detail.value = res.data;
  } catch (err) {
    error.value = (err as Error).message;
  } finally {
    loading.value = false;
    refreshing.value = false;
  }
}

async function refresh(): Promise<void> {
  refreshing.value = true;
  await load();
}

function goBack(): void {
  uni.navigateBack({ fail: () => uni.switchTab({ url: '/pages/orders/index' }) });
}

function contactShop(): void {
  uni.showModal({
    title: '核销遇到问题？',
    content: '请到前台报订单号或手机号，由工作人员手动核销。',
    showCancel: false,
    confirmText: '知道了',
  });
}

onLoad((options) => {
  orderId.value = String(options?.orderId ?? '');
  void load();
});

onShow(() => {
  if (detail.value) {
    void refresh();
  }
});
</script>

<template>
  <view :class="rootClass">
    <view class="sh-nav">
      <view class="sh-nav__back" @tap="goBack">‹</view>
      <view class="sh-nav__title">到店验券</view>
      <view class="nav-space" />
    </view>

    <view v-if="loading" class="skeleton ticket-skeleton" />
    <view v-else-if="error" class="error">
      {{ error }}
      <view class="sh-btn sh-btn--ghost retry" @tap="load">重试</view>
    </view>
    <template v-else-if="order">
      <view class="ticket" :class="{ 'ticket--used': checkedIn }">
        <view v-if="checkedIn" class="checked">
          <view class="checked__mark">✓</view>
          <view class="checked__text">已核销</view>
        </view>

        <view class="ticket__head">
          <view class="ticket__theme">{{ order.themeName ?? detail?.slot?.themeName }}</view>
          <view class="ticket__meta">
            {{ dateLabel(order.slotStartAt ?? detail?.slot?.startAt) }} ·
            {{ timeOf(order.slotStartAt ?? detail?.slot?.startAt) }} ·
            {{ order.roomName ?? detail?.slot?.roomName }}
          </view>
          <view class="ticket__state">{{ PLAYER_ORDER_LABELS[order.status] ?? order.status }}</view>
        </view>

        <view class="qr-wrap">
          <view class="qr">
            <view v-for="(row, y) in qrMatrix" :key="y" class="qr__row">
              <view
                v-for="(cell, x) in row"
                :key="x"
                class="qr__cell"
                :class="{ 'qr__cell--on': cell }"
              />
            </view>
            <view class="qr__scan" />
          </view>
          <view class="qr__caption">向工作人员出示此码</view>
          <view v-if="DEMO_MODE" class="qr__demo">演示二维码 · 实际核销以 6 位码为准</view>
        </view>

        <view class="code-block">
          <view class="code-block__label">核销码</view>
          <view class="code-block__value sh-mono">{{ code || '— — — — — —' }}</view>
        </view>

        <view class="ticket__foot">
          <view class="ticket__row">
            <text>订单号</text>
            <text class="sh-mono">{{ order.orderNo }}</text>
          </view>
          <view class="ticket__row">
            <text>人数</text>
            <text>{{ order.seats }} 人 · {{ order.mode === 'PACKAGE' ? '包场' : '拼场' }}</text>
          </view>
        </view>
      </view>

      <view class="bright-tip">
        <text class="bright-tip__icon">☀</text>
        <text>调高屏幕亮度，核销更快</text>
      </view>

      <view class="actions">
        <view class="sh-btn sh-btn--ghost" :class="{ 'sh-btn--disabled': refreshing }" @tap="refresh">
          {{ refreshing ? '刷新中…' : '刷新核销状态' }}
        </view>
        <view class="link" @tap="contactShop">核销遇到问题</view>
      </view>
    </template>
  </view>
</template>

<style lang="scss" scoped>
.nav-space {
  width: 64rpx;
}

.ticket-skeleton {
  height: 760rpx;
  margin-top: 24rpx;
}

.ticket {
  position: relative;
  margin-top: 24rpx;
  padding: 30rpx 28rpx 24rpx;
  border: 1rpx solid $m-line;
  border-radius: 28rpx;
  background:
    radial-gradient(90% 70% at 50% 0%, rgba(63, 209, 180, 0.16), transparent 62%),
    $m-card;
  overflow: hidden;
}

.ticket--used {
  border-color: $m-greenline;
}

.checked {
  position: absolute;
  inset: 0;
  z-index: 3;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 16rpx;
  background: rgba(8, 12, 14, 0.9);
  animation: sh-fade-in 400ms $e-out both;
}

.checked__mark {
  width: 132rpx;
  height: 132rpx;
  border: 2rpx solid $m-greenline;
  border-radius: 50%;
  background: $m-green-bg;
  color: $m-green;
  font-size: 58rpx;
  display: flex;
  align-items: center;
  justify-content: center;
}

.checked__text {
  color: $m-green;
  font-size: 28rpx;
  letter-spacing: 0.16em;
}

.ticket__head {
  position: relative;
}

.ticket__theme {
  color: $m-ink;
  font-family: 'Noto Serif CJK SC', 'Songti SC', serif;
  font-size: 38rpx;
}

.ticket__meta {
  margin-top: 6rpx;
  color: $m-muted;
  font-size: 22rpx;
}

.ticket__state {
  position: absolute;
  top: 0;
  right: 0;
  padding: 4rpx 14rpx;
  border: 1rpx solid $m-blueline;
  border-radius: 999rpx;
  background: $m-blue-bg;
  color: $m-blue;
  font-size: 19rpx;
}

.qr-wrap {
  display: flex;
  flex-direction: column;
  align-items: center;
  margin: 28rpx 0 8rpx;
}

.qr {
  position: relative;
  width: 456rpx;
  height: 456rpx;
  padding: 18rpx;
  border-radius: 20rpx;
  background: #f4f8f6;
  overflow: hidden;
  display: flex;
  flex-direction: column;
}

.qr__row {
  display: flex;
  flex: 1;
}

.qr__cell {
  flex: 1;
  background: #f4f8f6;
}

.qr__cell--on {
  background: #080c0e;
}

.qr__scan {
  position: absolute;
  left: 0;
  right: 0;
  top: 0;
  height: 4rpx;
  background: linear-gradient(90deg, transparent, rgba(63, 209, 180, 0.9), transparent);
  box-shadow: 0 0 16rpx rgba(63, 209, 180, 0.6);
  animation: sh-scan 3.4s $e-in-out infinite;
}

.qr__caption {
  margin-top: 18rpx;
  color: $m-ink2;
  font-size: 24rpx;
}

.qr__demo {
  margin-top: 4rpx;
  color: $m-faint;
  font-size: 19rpx;
}

.code-block {
  margin-top: 22rpx;
  padding: 18rpx;
  border: 1rpx dashed $m-line;
  border-radius: 18rpx;
  background: $m-card-2;
  text-align: center;
}

.code-block__label {
  color: $m-muted;
  font-size: 20rpx;
}

.code-block__value {
  margin-top: 4rpx;
  color: $m-ink;
  font-size: 46rpx;
  letter-spacing: 0.28em;
}

.ticket__foot {
  margin-top: 22rpx;
  padding-top: 16rpx;
  border-top: 1rpx solid $m-line;
}

.ticket__row {
  display: flex;
  justify-content: space-between;
  padding: 6rpx 0;
  color: $m-muted;
  font-size: 22rpx;
}

.ticket__row text:last-child {
  color: $m-ink2;
}

.bright-tip {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 10rpx;
  margin-top: 20rpx;
  color: $m-amber;
  font-size: 21rpx;
}

.actions {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 20rpx;
  margin-top: 28rpx;
}

.actions .sh-btn {
  width: 100%;
}

.link {
  color: $m-muted;
  font-size: 22rpx;
  text-decoration: underline;
}

.error {
  padding: 80rpx 24rpx;
  color: $m-red;
  font-size: 24rpx;
  text-align: center;
}

.retry {
  width: 220rpx;
  height: 76rpx;
  margin: 24rpx auto 0;
  font-size: 24rpx;
}

@keyframes sh-scan {
  0% {
    transform: translateY(0);
    opacity: 0;
  }
  12% {
    opacity: 1;
  }
  88% {
    opacity: 1;
  }
  100% {
    transform: translateY(440rpx);
    opacity: 0;
  }
}
</style>
