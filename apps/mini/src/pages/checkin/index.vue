<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue';
import { onLoad, onShow } from '@dcloudio/uni-app';
import type { OrderDetail } from '@storyhouse/types';
import { api, ensureLogin } from '@/utils/api';
import { dateLabel, timeOf, money } from '@/utils/format';
import IxDoorOverlay from '@/components/immersive/IxDoorOverlay.vue';

const orderId = ref('');
const detail = ref<OrderDetail | null>(null);
const loading = ref(true);
const refreshing = ref(false);
const error = ref('');
const now = ref(Date.now());
const lastCode = ref('');
const motionOn = ref(uni.getStorageSync('sh_motion') !== 'off');
const rootClass = computed(() => (motionOn.value ? 'sh-page' : 'sh-page reduce-motion'));

const order = computed(() => detail.value?.order ?? null);
const code = computed(() => order.value?.checkinCode ?? lastCode.value);
const formattedCode = computed(() => {
  const value = code.value;
  if (!value || value.length !== 6) return value || '— — — — — —';
  return `${value.slice(0, 3)} ${value.slice(3)}`;
});
const checkedIn = computed(() => ['ONGOING', 'FINISHED'].includes(order.value?.status ?? ''));
const cancelled = computed(
  () => ['CANCELLED', 'REFUNDED'].includes(order.value?.status ?? '') || Boolean(order.value?.cancelReason),
);
const slotEndAt = computed(() =>
  detail.value?.slot?.endAt ?? order.value?.slotStartAt ?? null,
);
const expired = computed(() => {
  if (!slotEndAt.value) return false;
  return now.value > new Date(slotEndAt.value).getTime();
});
const expiredLabel = computed(() => {
  if (!detail.value?.slot) return '';
  return `${dateLabel(detail.value.slot.startAt)} ${timeOf(detail.value.slot.startAt)}`;
});

const expiresAt = computed(() => {
  const value = order.value?.checkinExpireAt;
  return value ? new Date(value).getTime() : null;
});
const remainSeconds = computed(() => {
  if (!expiresAt.value) return null;
  return Math.max(0, Math.floor((expiresAt.value - now.value) / 1000));
});
const countdown = computed(() => {
  if (remainSeconds.value === null) return '';
  const minutes = Math.floor(remainSeconds.value / 60);
  const seconds = remainSeconds.value % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
});

const unpaid = computed(() => {
  const current = order.value;
  if (!current) return 0;
  const total = Number(current.totalAmount ?? 0);
  const paid = Number(current.paidAmount ?? 0);
  return Math.max(0, total - paid);
});

const state = computed<'loading' | 'error' | 'checkedIn' | 'cancelled' | 'expired' | 'normal'>(() => {
  if (loading.value) return 'loading';
  if (error.value) return 'error';
  if (checkedIn.value) return 'checkedIn';
  if (cancelled.value) return 'cancelled';
  if (expired.value) return 'expired';
  return 'normal';
});

let timer: ReturnType<typeof setInterval> | null = null;

/** P1 推门：核销成功后一次全屏层，同场不重复；始终可跳过 */
const doorVisible = ref(false);
const doorVariant = computed<'harbor' | 'republic' | 'stardust'>(() => {
  const name = order.value?.themeName ?? detail.value?.slot?.themeName ?? '';
  if (name.includes('民国')) return 'republic';
  if (name.includes('星尘')) return 'stardust';
  return 'harbor';
});
const doorKey = computed(() => `sh_door_${orderId.value}`);

function openBox(): void {
  if (!orderId.value) return;
  uni.navigateTo({ url: `/pages/box/index?orderId=${orderId.value}` });
}

function enterBoxFromDoor(): void {
  doorVisible.value = false;
  openBox();
}

function maybeShowDoor(): void {
  if (!orderId.value || !checkedIn.value) return;
  if (uni.getStorageSync(doorKey.value) === '1') return;
  uni.setStorageSync(doorKey.value, '1');
  doorVisible.value = true;
}

async function load(): Promise<void> {
  if (!orderId.value) return;
  error.value = '';
  try {
    await ensureLogin();
    const res = await api.getOrder(orderId.value);
    detail.value = res.data;
    if (res.data.order.checkinCode) {
      lastCode.value = res.data.order.checkinCode;
    }
    maybeShowDoor();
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
  timer = setInterval(() => {
    now.value = Date.now();
    if (remainSeconds.value === 0 && state.value === 'normal') {
      void refresh();
    }
  }, 1000);
});

onShow(() => {
  if (detail.value) {
    void refresh();
  }
});

onBeforeUnmount(() => {
  if (timer !== null) clearInterval(timer);
});
</script>

<template>
  <view :class="rootClass">
    <view class="sh-nav">
      <view class="sh-nav__back" @tap="goBack">‹</view>
      <view class="sh-nav__title">到店验券</view>
      <view class="nav-space" />
      <view class="nav-refresh" @tap="refresh">{{ refreshing ? '刷新中' : '刷新' }}</view>
    </view>

    <view v-if="state === 'loading'" class="skeleton ticket-skeleton" />

    <view v-else-if="state === 'error'" class="error">
      <view class="error__card">
        <view class="error__code sh-mono">{{ formattedCode }}</view>
        <view class="error__title">网络中断，码可能已过期</view>
        <view class="error__sub">请让前台手输上方 6 位码，或重试刷新</view>
      </view>
      <view class="sh-btn sh-btn--ghost retry" hover-class="sh-btn--pressed" @tap="load">重试</view>
    </view>

    <template v-else-if="order">
      <view class="ticket-head">
        <view class="ticket-theme">{{ order.themeName ?? detail?.slot?.themeName }}</view>
        <view class="ticket-meta">
          {{ dateLabel(order.slotStartAt ?? detail?.slot?.startAt) }} ·
          {{ timeOf(order.slotStartAt ?? detail?.slot?.startAt) }} ·
          {{ order.roomName ?? detail?.slot?.roomName }}
        </view>
      </view>

      <view v-if="state === 'checkedIn'" class="ticket-white ticket-white--done">
        <view class="done-mark">✓</view>
        <view class="done-title">已核销</view>
        <view class="done-sub">
          {{ order.checkedInAt ? `已于 ${timeOf(order.checkedInAt)} 核销` : '工作人员已完成核销' }}
        </view>
        <view v-if="unpaid > 0" class="done-tail">尾款 {{ money(unpaid) }} 待结清</view>
        <view class="done-box" hover-class="sh-btn--pressed" @tap="openBox">打开本场道具箱</view>
      </view>

      <view v-else-if="state === 'cancelled'" class="ticket-white ticket-white--cancel">
        <view class="cancel-title">场次已取消</view>
        <view class="cancel-sub">{{ order.cancelReason || '定金原路退回，如有疑问请联系门店' }}</view>
        <view class="cancel-action" @tap="contactShop">联系门店</view>
      </view>

      <view v-else-if="state === 'expired'" class="ticket-white ticket-white--expire">
        <view class="cancel-title">核销时间已过</view>
        <view class="cancel-sub">场次时间 {{ expiredLabel }}，当前 {{ timeOf(new Date(now).toISOString()) }}</view>
        <view class="cancel-action" @tap="contactShop">联系前台</view>
      </view>

      <template v-else>
        <view class="code-value sh-mono">{{ formattedCode }}</view>
        <view class="code-countdown">{{ countdown ? `${countdown} 后自动刷新` : '核销码随场次有效' }}</view>

        <view v-if="unpaid > 0" class="tail-row">
          <text>尾款 {{ money(unpaid) }} · 到店支付</text>
        </view>
        <view v-else class="tail-row tail-row--paid">尾款已结清</view>

        <view class="tip">向前台报上方 6 位核销码即可；本页不展示二维码</view>
        <view class="refresh-link" @tap="refresh">{{ refreshing ? '刷新中…' : '刷新状态' }}</view>
      </template>

      <view class="actions">
        <view class="sh-btn sh-btn--ghost" hover-class="sh-btn--pressed" @tap="contactShop">核销遇到问题</view>
      </view>
    </template>

    <IxDoorOverlay
      :visible="doorVisible"
      :theme-name="order?.themeName ?? detail?.slot?.themeName ?? ''"
      :room-name="order?.roomName ?? detail?.slot?.roomName ?? ''"
      :variant="doorVariant"
      :start-at="order?.slotStartAt ?? detail?.slot?.startAt ?? null"
      :attendees="detail?.slot?.soldSeats ?? 0"
      @close="doorVisible = false"
      @enter-box="enterBoxFromDoor"
    />
  </view>
</template>

<style lang="scss" scoped>
.nav-space {
  width: 32rpx;
}

.nav-refresh {
  padding: 0 8rpx;
  color: $m-muted;
  font-size: 12px;
}

.ticket-skeleton {
  height: 760rpx;
  margin-top: 24rpx;
}

.ticket-head {
  margin-top: 24rpx;
  padding: 0 8rpx;
}

.ticket-theme {
  color: $m-ink;
  font-family: 'Noto Serif CJK SC', 'Songti SC', serif;
  font-size: 40rpx;
}

.ticket-meta {
  margin-top: 6rpx;
  color: $m-muted;
  font-size: 13px;
}

.code-value {
  margin-top: 64rpx;
  color: $m-ink;
  font-size: 60rpx;
  font-weight: 600;
  letter-spacing: 0.26em;
  text-align: center;
}

.code-countdown {
  margin-top: 6rpx;
  color: $m-muted;
  font-size: 13px;
  text-align: center;
}

.tail-row {
  height: 96rpx;
  margin-top: 24rpx;
  padding: 0 24rpx;
  border: 1rpx solid $m-amberline;
  border-radius: 20rpx;
  background: $m-amber-bg;
  color: $m-amber;
  font-size: 26rpx;
  display: flex;
  align-items: center;
  justify-content: center;
}

.tail-row--paid {
  border-color: $m-line;
  background: $m-card;
  color: $m-muted;
}

.tip {
  margin-top: 20rpx;
  color: $m-muted;
  font-size: 13px;
  text-align: center;
}

.refresh-link {
  margin-top: 10rpx;
  color: $m-muted;
  font-size: 13px;
  text-align: center;
  text-decoration: underline;
}

.ticket-white {
  margin-top: 24rpx;
  padding: 48rpx 32rpx;
  border-radius: 32rpx;
  background: $m-card;
  border: 1rpx solid $m-line;
  text-align: center;
}

.ticket-white--done {
  border-color: $m-greenline;
}

.done-mark {
  width: 132rpx;
  height: 132rpx;
  margin: 0 auto 16rpx;
  border: 2rpx solid $m-greenline;
  border-radius: 50%;
  background: $m-green-bg;
  color: $m-green;
  font-size: 58rpx;
  display: flex;
  align-items: center;
  justify-content: center;
}

.done-title {
  color: $m-green;
  font-size: 32rpx;
  font-weight: 600;
  letter-spacing: 0.12em;
}

.done-sub {
  margin-top: 8rpx;
  color: $m-ink2;
  font-size: 13px;
}

.done-tail {
  margin-top: 16rpx;
  color: $m-amber;
  font-size: 13px;
}

.done-box {
  margin: 28rpx auto 0;
  width: 320rpx;
  height: 84rpx;
  border: 1rpx solid rgba(230, 180, 92, 0.5);
  border-radius: 8rpx;
  color: $i-gold;
  font-size: 26rpx;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(230, 180, 92, 0.08);
}

.cancel-title {
  color: $m-red;
  font-size: 32rpx;
  font-weight: 600;
}

.cancel-sub {
  margin-top: 10rpx;
  color: $m-ink2;
  font-size: 13px;
  line-height: 1.6;
}

.cancel-action {
  margin-top: 24rpx;
  color: $m-brand;
  font-size: 13px;
  text-decoration: underline;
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

.error {
  margin-top: 24rpx;
}

.error__card {
  padding: 48rpx 32rpx;
  border: 1rpx solid $m-redline;
  border-radius: 28rpx;
  background: $m-red-bg;
  text-align: center;
}

.error__code {
  color: $m-ink;
  font-size: 56rpx;
  letter-spacing: 0.26em;
}

.error__title {
  margin-top: 10rpx;
  color: $m-red;
  font-size: 26rpx;
}

.error__sub {
  margin-top: 6rpx;
  color: $m-muted;
  font-size: 12px;
}

.retry {
  width: 220rpx;
  height: 76rpx;
  margin: 24rpx auto 0;
  font-size: 13px;
}
</style>
