<script setup lang="ts">
import { computed, ref } from 'vue';
import { onLoad, onUnload } from '@dcloudio/uni-app';
import type { OrderDetail } from '@storyhouse/types';
import { api, ensureLogin } from '@/utils/api';
import { dateLabel, money, timeOf } from '@/utils/format';
import { amountSummaryOf } from '@/utils/order-pricing';

const orderId = ref('');
const detail = ref<OrderDetail | null>(null);
const loading = ref(true);
const error = ref('');
const remaining = ref(0);
const subscribed = ref(false);
const subscribing = ref(false);
const subNotice = ref('');
const motionOn = ref(uni.getStorageSync('sh_motion') !== 'off');
const rootClass = computed(() => (motionOn.value ? 'sh-page' : 'sh-page reduce-motion'));

const order = computed(() => detail.value?.order ?? null);
const slot = computed(() => detail.value?.slot ?? null);
const isGroup = computed(() => order.value?.status === 'GROUPING');
const need = computed(() =>
  slot.value ? Math.max(0, slot.value.minPlayers - slot.value.soldSeats) : 0,
);
/** 票根金额四件套与订单详情同口径 */
const amounts = computed(() =>
  amountSummaryOf({
    totalAmount: order.value?.totalAmount,
    depositAmount: order.value?.depositAmount,
    paidAmount: order.value?.paidAmount,
  }),
);
/** 定金=实付时合并成一行「本次支付（定金）」，不再重复两次 */
const depositEqualsPaid = computed(
  () => amounts.value.deposit > 0 && amounts.value.deposit === amounts.value.paid,
);
const countdown = computed(() => {
  const total = Math.max(0, remaining.value);
  const h = String(Math.floor(total / 3600)).padStart(2, '0');
  const m = String(Math.floor((total % 3600) / 60)).padStart(2, '0');
  const s = String(total % 60).padStart(2, '0');
  return `${h}:${m}:${s}`;
});
const countdownScale = computed(() => {
  const fraction = Math.min(1, Math.max(0, remaining.value / 7200));
  return Math.max(0.02, fraction).toFixed(3);
});

let timer: ReturnType<typeof setInterval> | null = null;

function tick(): void {
  const deadline = order.value?.groupDeadline;
  if (!deadline) {
    remaining.value = 0;
    return;
  }
  remaining.value = Math.max(0, Math.floor((new Date(deadline).getTime() - Date.now()) / 1000));
}

async function load(): Promise<void> {
  if (!orderId.value) {
    loading.value = false;
    return;
  }
  try {
    await ensureLogin();
    const res = await api.getOrder(orderId.value);
    detail.value = res.data;
    tick();
  } catch (err) {
    error.value = (err as Error).message;
  } finally {
    loading.value = false;
  }
}

function goShare(): void {
  const target = slot.value?.id ?? order.value?.slotId;
  if (!target) return;
  uni.navigateTo({
    url: `/pages/share/index?slotId=${target}&orderId=${order.value?.id ?? ''}`,
  });
}

function goOrder(): void {
  if (!order.value) return;
  uni.redirectTo({ url: `/pages/order-detail/index?orderId=${order.value.id}` });
}

function goHome(): void {
  uni.switchTab({ url: '/pages/home/index' });
}

/**
 * B2-5 订阅授权：真实微信订阅消息模板未过审（EXTERNAL_BLOCKED），
 * 这里只落授权记录，不伪造“已发送”；站内消息不受影响。
 */
async function acceptSubscribe(): Promise<void> {
  if (subscribing.value || subscribed.value) {
    return;
  }
  subscribing.value = true;
  subNotice.value = '';
  try {
    await ensureLogin();
    await api.grantSubscription({
      templateCode: 'N-04',
      action: 'ACCEPT',
      sceneCode: 'N-04',
      sourcePage: 'pay_success',
    });
    subscribed.value = true;
    uni.showToast({ title: '已记录成局提醒授权', icon: 'none' });
  } catch (err) {
    const message = (err as Error).message ?? '';
    subNotice.value = message.includes('EXTERNAL_BLOCKED')
      ? '提醒服务还在开通中，请稍后再试'
      : message;
  } finally {
    subscribing.value = false;
  }
}

onLoad((options) => {
  orderId.value = String(options?.orderId ?? '');
  void load();
  timer = setInterval(tick, 1000);
});

onUnload(() => {
  if (timer) clearInterval(timer);
  timer = null;
});
</script>

<template>
  <view :class="rootClass">
    <view class="sh-nav">
      <view class="sh-nav__back" @tap="goHome">‹</view>
      <view class="sh-nav__title">支付完成</view>
      <view class="nav-space" />
    </view>

    <view v-if="loading" class="skeleton panel" />
    <template v-else>
      <view class="hero">
        <view class="ring">
          <view class="ring__halo" />
          <view class="ring__halo ring__halo--late" />
          <view class="ring__core">✓</view>
        </view>
        <view class="seal ix-stamp-in">已支付</view>
        <view class="hero__title">{{ isGroup ? '支付完成，名额已锁定' : '支付完成' }}</view>
        <view class="hero__sub">
          {{ isGroup ? `还差 ${need} 人成局，未成局将原路全额退款` : '请提前 15 分钟到店，向前台报核销码入场' }}
        </view>
      </view>

      <view v-if="isGroup" class="countdown">
        <view class="countdown__head">
          <text>距成局截止</text>
          <text class="countdown__time sh-mono">{{ countdown }}</text>
        </view>
        <view class="countdown__track">
          <view class="countdown__bar" :style="{ transform: `scaleX(${countdownScale})` }" />
        </view>
        <view class="countdown__note">截止后未成局将自动退款，无需手动申请</view>
      </view>

      <view v-if="error" class="error">{{ error }}</view>

      <view class="notice">
        <view class="notice__text">
          <view class="notice__title">开启成局提醒</view>
          <view class="notice__sub">
            成局提醒还在开通中：授权会先记录，成局与开场信息可在订单页查看。
          </view>
          <view v-if="subNotice" class="notice__err">{{ subNotice }}</view>
        </view>
        <view
          class="sh-btn sh-btn--ghost notice__btn"
          :class="{ 'notice__btn--done': subscribed }"
          @tap="acceptSubscribe"
        >
          {{ subscribed ? '已授权' : subscribing ? '提交中…' : '接收提醒' }}
        </view>
      </view>

      <view v-if="order" class="info">
        <view class="info__row">
          <text class="info__label">场次</text>
          <text class="info__value">
            {{ dateLabel(order.slotStartAt ?? slot?.startAt) }} · {{ timeOf(order.slotStartAt ?? slot?.startAt) }}
          </text>
        </view>
        <view class="info__row">
          <text class="info__label">主题</text>
          <text class="info__value">{{ order.themeName ?? slot?.themeName }}</text>
        </view>
        <view class="info__row">
          <text class="info__label">人数</text>
          <text class="info__value">{{ order.seats }} 人 · {{ order.mode === 'PACKAGE' ? '包场' : '拼场' }}</text>
        </view>
        <view class="info__row">
          <text class="info__label">总价</text>
          <text class="info__value sh-mono">{{ money(amounts.total) }}</text>
        </view>
        <view v-if="!depositEqualsPaid" class="info__row">
          <text class="info__label">线上定金</text>
          <text class="info__value sh-mono">{{ money(amounts.deposit) }}</text>
        </view>
        <view class="info__row">
          <text class="info__label">到店尾款</text>
          <text class="info__value sh-mono">{{ money(amounts.balance) }}</text>
        </view>
        <view class="info__row">
          <text class="info__label">{{
            amounts.payable > 0 ? '待付定金' : depositEqualsPaid ? '本次支付（定金）' : '实付'
          }}</text>
          <text class="info__value sh-mono">{{
            money(amounts.payable > 0 ? amounts.payable : amounts.paid)
          }}</text>
        </view>
      </view>

      <view class="invite">
        <view class="invite__text">
          <view class="invite__title">{{ isGroup ? '人齐才好开场' : '把这场戏分享给朋友' }}</view>
          <view class="invite__sub">分享卡由 AI 生成，可自选文案</view>
        </view>
        <view class="sh-btn sh-btn--ghost invite__btn" @tap="goShare">邀请同场</view>
      </view>

      <view class="actions">
        <view class="sh-btn" @tap="goOrder">查看订单</view>
        <view class="link" @tap="goHome">继续逛逛</view>
      </view>
    </template>
  </view>
</template>

<style lang="scss" scoped>
.nav-space {
  width: 64rpx;
}

.panel {
  height: 420rpx;
  margin-top: 24rpx;
}

.hero {
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 44rpx 0 8rpx;
  text-align: center;
}

.ring {
  position: relative;
  width: 164rpx;
  height: 164rpx;
  display: flex;
  align-items: center;
  justify-content: center;
}

.ring__core {
  width: 132rpx;
  height: 132rpx;
  border-radius: 50%;
  border: 2rpx solid $m-brandline;
  background: radial-gradient(circle at 50% 35%, rgba(63, 209, 180, 0.3), rgba(14, 42, 38, 0.9));
  color: $m-brand;
  font-size: 60rpx;
  display: flex;
  align-items: center;
  justify-content: center;
  animation: sh-pop 600ms $e-spring both;
}

.ring__halo {
  position: absolute;
  inset: 0;
  border-radius: 50%;
  border: 2rpx solid rgba(63, 209, 180, 0.5);
  animation: sh-halo 1.5s $e-out both;
}

.ring__halo--late {
  animation-delay: 320ms;
}

/* 真盖章：双线框 + 旋转落下，不再用金底标签冒充印章 */
.seal {
  margin-top: 18rpx;
  padding: 10rpx 22rpx;
  border: 3rpx solid currentColor;
  border-radius: 4rpx;
  background: transparent;
  color: $m-gold;
  font-family: 'SF Mono', 'JetBrains Mono', ui-monospace, monospace;
  font-size: 15px;
  font-weight: 600;
  letter-spacing: 0.22em;
  transform: rotate(-6deg);
  position: relative;
}

.seal::after {
  content: '';
  position: absolute;
  inset: 4rpx;
  border: 1rpx solid currentColor;
  opacity: 0.55;
}

/* 复用全局 ix-stamp-in，延迟 240ms 等圆圈先落位 */
.seal.ix-stamp-in {
  animation-delay: 240ms;
}

.hero__title {
  margin-top: 22rpx;
  color: $m-ink;
  font-family: 'Noto Serif CJK SC', 'Songti SC', serif;
  font-size: 21px;
}

.hero__sub {
  margin-top: 8rpx;
  color: $m-muted;
  font-size: 13px;
  line-height: 1.6;
}

.countdown {
  margin-top: 30rpx;
  padding: 22rpx 24rpx;
  border: 1rpx solid $m-amberline;
  border-radius: 24rpx;
  background: $m-amber-bg;
}

.countdown__head {
  display: flex;
  justify-content: space-between;
  color: $m-amber;
  font-size: 12px;
}

.countdown__time {
  font-size: 15px;
  font-weight: 650;
}

.countdown__note {
  color: $m-muted;
  font-size: 12px;
}

.countdown__track {
  height: 8rpx;
  margin: 16rpx 0 12rpx;
  border-radius: 999rpx;
  background: rgba(240, 180, 95, 0.16);
  overflow: hidden;
}

.countdown__bar {
  height: 100%;
  border-radius: 999rpx;
  background: $m-amber;
  transform-origin: left center;
  transition: transform 1s linear;
}

.info {
  margin-top: 30rpx;
  padding: 10rpx 24rpx;
  border: 1rpx solid $m-line;
  border-radius: 24rpx;
  background: $m-card;
}

.info__row {
  display: flex;
  justify-content: space-between;
  padding: 16rpx 0;
  border-bottom: 1rpx solid $m-line;
}

.info__row:last-child {
  border-bottom: none;
}

.info__label {
  color: $m-muted;
  font-size: 12px;
}

.info__value {
  flex: 1;
  text-align: right;
  color: $m-ink2;
  font-size: 13px;
}

.invite {
  display: flex;
  align-items: center;
  gap: 20rpx;
  margin-top: 30rpx;
  padding: 26rpx;
  border: 1rpx solid $m-line;
  border-radius: 26rpx;
  background: $m-card;
  animation: sh-rise 500ms $e-out both;
  animation-delay: 200ms;
}

.notice {
  display: flex;
  align-items: center;
  gap: 20rpx;
  margin-top: 24rpx;
  padding: 24rpx 26rpx;
  border: 1rpx solid $m-line;
  border-radius: 26rpx;
  background: $m-card-2;
}

.notice__text {
  flex: 1;
}

.notice__title {
  color: $m-ink;
  font-size: 13px;
  font-weight: 650;
}

.notice__sub {
  margin-top: 6rpx;
  color: $m-muted;
  font-size: 12px;
  line-height: 1.5;
}

.notice__err {
  margin-top: 6rpx;
  color: $m-red;
  font-size: 12px;
}

.notice__btn {
  width: 180rpx;
  height: 72rpx;
  font-size: 12px;
}

.notice__btn--done {
  border-color: $m-brandline;
  color: $m-brand;
}

.invite__text {
  flex: 1;
}

.invite__title {
  color: $m-ink;
  font-size: 13px;
  font-weight: 650;
}

.invite__sub {
  margin-top: 4rpx;
  color: $m-muted;
  font-size: 12px;
}

.invite__btn {
  width: 190rpx;
  height: 76rpx;
  font-size: 13px;
}

.actions {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 22rpx;
  margin-top: 36rpx;
}

.actions .sh-btn {
  width: 100%;
}

.link {
  color: $m-muted;
  font-size: 12px;
}

.error {
  margin-top: 24rpx;
  color: $m-red;
  font-size: 12px;
  text-align: center;
}

@keyframes sh-pop {
  from {
    opacity: 0;
    transform: scale(0.6);
  }
  to {
    opacity: 1;
    transform: scale(1);
  }
}

@keyframes sh-halo {
  from {
    opacity: 0.85;
    transform: scale(0.9);
  }
  to {
    opacity: 0;
    transform: scale(1.6);
  }
}

@keyframes sh-seal {
  from {
    opacity: 0;
    transform: rotate(-14deg) scale(1.3);
  }
  to {
    opacity: 1;
    transform: rotate(-8deg) scale(1);
  }
}
</style>
