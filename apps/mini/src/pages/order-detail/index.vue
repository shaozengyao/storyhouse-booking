<script setup lang="ts">
import { computed, ref } from 'vue';
import { onLoad, onShow } from '@dcloudio/uni-app';
import type { OrderDetail } from '@storyhouse/types';
import { api, ensureLogin } from '@/utils/api';
import { DEMO_MODE } from '@/utils/features';
import { dateLabel, money, timeOf } from '@/utils/format';
import {
  ORDER_ACTIONS,
  orderStatusText,
  primaryActionOf,
  refundStatusText,
  secondaryActionsOf,
  type OrderAction,
} from '@/utils/order-status';

type StepState = 'done' | 'active' | 'todo' | 'danger';

interface Step {
  key: string;
  label: string;
  note?: string;
  state: StepState;
}

const orderId = ref('');
const detail = ref<OrderDetail | null>(null);
const loading = ref(true);
const error = ref('');
const submitting = ref(false);
const motionOn = ref(uni.getStorageSync('sh_motion') !== 'off');
const rootClass = computed(() => (motionOn.value ? 'sh-page' : 'sh-page reduce-motion'));

const order = computed(() => detail.value?.order ?? null);
const slot = computed(() => detail.value?.slot ?? null);
const paid = computed(() => (detail.value?.payments ?? []).find((item) => item.status === 'SUCCESS'));
const refund = computed(() => (detail.value?.refunds ?? [])[0]);

const statusTone = computed(() => {
  const status = order.value?.status;
  if (!status) return 'muted';
  if (['UPCOMING', 'ONGOING'].includes(status)) return 'confirmed';
  if (['TO_PAY', 'GROUPING'].includes(status)) return 'pending';
  if (status === 'FINISHED') return 'done';
  if (['MISSED', 'CLOSED'].includes(status)) return 'muted';
  return 'muted';
});

const statusHint = computed(() => {
  const status = order.value?.status;
  if (status === 'TO_PAY') return `请在 ${timeOf(order.value?.payExpireAt)} 前完成支付，超时自动释放名额`;
  if (status === 'GROUPING') {
    const need = slot.value ? Math.max(0, slot.value.minPlayers - slot.value.soldSeats) : 0;
    return need > 0 ? `还差 ${need} 人成局，未成局将原路全额退款` : '人数已达标，等待门店确认成局';
  }
  if (status === 'UPCOMING') return '请提前 15 分钟到店，出示核销码入场';
  if (status === 'ONGOING') return '已到店，演出进行中，祝你玩得尽兴';
  if (status === 'FINISHED') return '本场已结束，期待下一场';
  if (status === 'CLOSED') {
    const sub = order.value?.refundSubStatus;
    if (sub === 'PENDING') return '订单已取消，退款处理中，预计 1-3 个工作日到账';
    if (sub === 'DONE') return '订单已取消，退款已完成，请留意原支付渠道';
    if (sub === 'FAILED') return '订单已取消，退款异常，门店会尽快联系你';
    return '订单已取消';
  }
  if (status === 'MISSED') return '本场未到场，名额已释放';
  return '';
});

const steps = computed<Step[]>(() => {
  const current = order.value;
  if (!current) return [];
  const list: Step[] = [
    { key: 'create', label: '提交订单', note: timeOf(current.createdAt), state: 'done' },
  ];
  const paidTime = paid.value?.paidAt ? timeOf(paid.value.paidAt) : '';
  const isPaid = ['GROUPING', 'UPCOMING', 'ONGOING', 'FINISHED', 'CLOSED'].includes(current.status);

  if (current.status === 'TO_PAY') {
    list.push({ key: 'pay', label: '支付定金', note: `截止 ${timeOf(current.payExpireAt)}`, state: 'active' });
    list.push({ key: 'group', label: '等待成局', state: 'todo' });
    list.push({ key: 'arrive', label: '到店核销', state: 'todo' });
    return list;
  }

  if (isPaid) {
    list.push({ key: 'pay', label: '支付成功', note: paidTime, state: 'done' });
  }

  if (current.status === 'GROUPING') {
    const need = slot.value ? Math.max(0, slot.value.minPlayers - slot.value.soldSeats) : 0;
    list.push({
      key: 'group',
      label: '拼场中',
      note: need > 0 ? `还差 ${need} 人 · 截止 ${timeOf(current.groupDeadline)}` : '人数已达标',
      state: 'active',
    });
    list.push({ key: 'arrive', label: '成局后到店核销', state: 'todo' });
    return list;
  }

  if (current.status === 'CLOSED') {
    const sub = current.refundSubStatus;
    if (!sub || sub === 'NONE') {
      list.push({ key: 'cancel', label: '订单已取消', note: current.cancelReason ?? '门店调整', state: 'danger' });
      return list;
    }
    list.push({
      key: 'refund',
      label: refundStatusText(sub),
      note: refund.value ? `${money(refund.value.amount)} · ${refund.value.reason}` : '原路退回',
      state: sub === 'DONE' ? 'done' : sub === 'FAILED' ? 'danger' : 'active',
    });
    return list;
  }

  if (current.status === 'MISSED') {
    list.push({ key: 'noshow', label: '未到场', note: '名额已释放', state: 'danger' });
    return list;
  }

  const checkedIn = current.status === 'ONGOING' || current.status === 'FINISHED';
  list.push({ key: 'group', label: '拼场成局', note: '已确认开场', state: 'done' });
  list.push({
    key: 'arrive',
    label: '到店核销',
    note: checkedIn ? '已核销' : '出示核销码入场',
    state: checkedIn ? 'done' : 'active',
  });
  if (current.status === 'FINISHED') {
    list.push({ key: 'done', label: '已完成', note: '感谢到场', state: 'done' });
  }
  return list;
});

const primaryAction = computed<OrderAction>(() =>
  order.value ? primaryActionOf(order.value) : ORDER_ACTIONS.REBOOK,
);
const primaryLabel = computed(() => primaryAction.value.label);
const secondaryActions = computed<OrderAction[]>(() =>
  order.value ? secondaryActionsOf(order.value) : [],
);

const primaryDisabled = computed(() => submitting.value || !order.value);

const amountText = computed(() => {
  const current = order.value;
  if (!current) return '—';
  if (!current.amountVisible) return '门店端可见';
  return money(current.paidAmount ?? current.totalAmount);
});

function goBack(): void {
  uni.navigateBack({ fail: () => uni.switchTab({ url: '/pages/orders/index' }) });
}

async function load(): Promise<void> {
  if (!orderId.value) return;
  loading.value = true;
  error.value = '';
  try {
    await ensureLogin();
    const res = await api.getOrder(orderId.value);
    detail.value = res.data;
  } catch (err) {
    error.value = (err as Error).message;
  } finally {
    loading.value = false;
  }
}

async function payNow(): Promise<void> {
  if (!order.value) return;
  submitting.value = true;
  try {
    if (!DEMO_MODE) {
      // 真实支付通道接入后在此调用 uni.requestPayment，并以服务端回调结果为准
      uni.showToast({ title: '支付暂不可用，请联系门店', icon: 'none' });
      return;
    }
    await api.prepay(order.value.id);
    await api.settleDemoOrder(order.value.id);
    uni.redirectTo({ url: `/pages/success/index?orderId=${order.value.id}` });
  } catch (err) {
    uni.showToast({ title: (err as Error).message, icon: 'none' });
  } finally {
    submitting.value = false;
  }
}

function goShare(): void {
  const target = slot.value?.id ?? order.value?.slotId;
  if (!target) return;
  uni.navigateTo({
    url: `/pages/share/index?slotId=${target}&orderId=${order.value?.id ?? ''}`,
  });
}

function goCheckin(): void {
  if (!order.value) return;
  uni.navigateTo({ url: `/pages/checkin/index?orderId=${order.value.id}` });
}

function goHome(): void {
  uni.switchTab({ url: '/pages/home/index' });
}

function onPrimary(): void {
  if (submitting.value || !order.value) return;
  switch (primaryAction.value.key) {
    case 'PAY':
      void payNow();
      return;
    case 'INVITE':
      goShare();
      return;
    case 'CHECKIN_ARRIVE':
    case 'CHECKIN_CODE':
      goCheckin();
      return;
    case 'REFUND_PROGRESS':
      showRefundProgress();
      return;
    default:
      goHome();
  }
}

function onSecondary(action: OrderAction): void {
  switch (action.key) {
    case 'CANCEL':
    case 'CANCEL_REQUEST':
      cancelOrder(action.label);
      return;
    case 'RESCHEDULE':
      requestReschedule();
      return;
    default:
      contactShop();
  }
}

/** 退款进度只展示中文状态与金额，不透出内部枚举（C-06） */
function showRefundProgress(): void {
  const current = refund.value;
  const content = current
    ? `退款状态：${refundStatusText(current.status)}\n退款金额：${money(current.amount)}\n退款单号：${current.refundNo}`
    : `退款状态：${refundStatusText(order.value?.refundSubStatus)}`;
  uni.showModal({
    title: '退款进度',
    content,
    showCancel: false,
    confirmText: '知道了',
  });
}

/** 改签入口：完整候选场次流程依赖 C-05，本期先给入口与办理说明 */
function requestReschedule(): void {
  uni.showModal({
    title: '改签',
    content: '每单仅可改签 1 次，需在开场前办理。在线改签即将开放，可先联系门店协助。',
    showCancel: false,
    confirmText: '知道了',
  });
}

function cancelOrder(actionLabel = '取消订单'): void {
  if (!order.value) return;
  const applying = actionLabel === '申请取消';
  uni.showModal({
    title: actionLabel,
    content: applying ? '取消后将原路退款，确定申请取消吗？' : '已支付订单取消后将原路退款，确定取消吗？',
    confirmText: applying ? '申请取消' : '确认取消',
    cancelText: '再想想',
    success: async (res) => {
      if (!res.confirm || !order.value) return;
      try {
        await api.cancelOrder(order.value.id, '玩家主动取消');
        uni.showToast({ title: '订单已取消', icon: 'success' });
        await load();
      } catch (err) {
        uni.showToast({ title: (err as Error).message, icon: 'none' });
      }
    },
  });
}

function contactShop(): void {
  uni.showModal({
    title: '联系门店',
    content: '请到店联系工作人员，或在小程序内留言。',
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
    void load();
  }
});
</script>

<template>
  <view :class="rootClass">
    <view class="sh-nav">
      <view class="sh-nav__back" @tap="goBack">‹</view>
      <view class="sh-nav__title">订单详情</view>
      <view class="nav-space" />
    </view>

    <view v-if="loading" class="skeleton head-skeleton" />
    <view v-else-if="error" class="error">
      {{ error }}
      <view class="sh-btn sh-btn--ghost retry" @tap="load">重试</view>
    </view>
    <template v-else-if="order">
      <view class="status" :class="`status--${statusTone}`">
        <view class="status__label">{{ orderStatusText(order) }}</view>
        <view class="status__hint">{{ statusHint }}</view>
      </view>

      <view class="card enter">
        <view class="card__theme">{{ order.themeName ?? slot?.themeName ?? '主题场次' }}</view>
        <view class="card__meta">
          {{ dateLabel(order.slotStartAt ?? slot?.startAt) }} · {{ timeOf(order.slotStartAt ?? slot?.startAt) }}
          <text v-if="order.roomName || slot?.roomName"> · {{ order.roomName ?? slot?.roomName }}</text>
        </view>
        <view class="card__tags">
          <text class="sh-chip sh-chip--on">{{ order.mode === 'PACKAGE' ? '包场' : '拼场' }}</text>
          <text class="sh-chip">{{ order.seats }} 人</text>
          <text v-if="slot" class="sh-chip">{{ slot.soldSeats }}/{{ slot.maxPlayers }} 已售</text>
        </view>
      </view>

      <view class="section">
        <view class="section__title">进度</view>
        <view class="timeline">
          <view v-for="(step, index) in steps" :key="step.key" class="step" :class="`step--${step.state}`">
            <view class="step__rail">
              <view class="step__dot" />
              <view v-if="index < steps.length - 1" class="step__line" />
            </view>
            <view class="step__body">
              <view class="step__label">{{ step.label }}</view>
              <view v-if="step.note" class="step__note">{{ step.note }}</view>
            </view>
          </view>
        </view>
      </view>

      <view class="section">
        <view class="section__title">订单信息</view>
        <view class="rows">
          <view class="row"><text class="row__label">订单号</text><text class="row__value sh-mono">{{ order.orderNo }}</text></view>
          <view class="row"><text class="row__label">联系人</text><text class="row__value">{{ order.contactName }}</text></view>
          <view class="row"><text class="row__label">手机号</text><text class="row__value sh-mono">{{ order.contactPhone }}</text></view>
          <view class="row"><text class="row__label">实付金额</text><text class="row__value sh-mono">{{ amountText }}</text></view>
          <view v-if="order.checkinCode && ['UPCOMING', 'ONGOING', 'FINISHED'].includes(order.status)" class="row">
            <text class="row__label">核销码</text>
            <text class="row__value sh-mono">{{ order.checkinCode }}</text>
          </view>
        </view>
      </view>

      <view v-if="refund" class="section">
        <view class="section__title">退款</view>
        <view class="rows">
          <view class="row"><text class="row__label">退款单号</text><text class="row__value sh-mono">{{ refund.refundNo }}</text></view>
          <view class="row"><text class="row__label">金额</text><text class="row__value sh-mono">{{ money(refund.amount) }}</text></view>
          <view class="row"><text class="row__label">原因</text><text class="row__value">{{ refund.reason }}</text></view>
          <view class="row"><text class="row__label">状态</text><text class="row__value">{{ refundStatusText(refund.status) }}</text></view>
        </view>
      </view>

      <view v-if="secondaryActions.length" class="links">
        <text v-for="action in secondaryActions" :key="action.key" class="link" @tap="onSecondary(action)">
          {{ action.label }}
        </text>
      </view>

      <view class="sh-bottom-bar">
        <view class="bar__amount">
          <view class="sh-faint">实付</view>
          <view class="bar__value sh-mono">{{ amountText }}</view>
        </view>
        <view
          class="sh-btn flex1"
          :class="{ 'sh-btn--disabled': primaryDisabled }"
          @tap="onPrimary"
        >
          {{ submitting ? '处理中…' : primaryLabel }}
        </view>
      </view>
    </template>
  </view>
</template>

<style lang="scss" scoped>
.nav-space {
  width: 64rpx;
}

.status {
  margin-top: 20rpx;
  padding: 28rpx 28rpx 30rpx;
  border: 1rpx solid $m-line;
  border-radius: 28rpx;
  background: $m-card;
}

.status__label {
  font-size: 40rpx;
  font-weight: 700;
  font-family: 'Noto Serif CJK SC', 'Songti SC', serif;
  color: $m-ink;
}

.status__hint {
  margin-top: 8rpx;
  color: $m-muted;
  font-size: 23rpx;
  line-height: 1.6;
}

.status--pending {
  border-color: $m-amberline;
  background: $m-amber-bg;
}

.status--pending .status__label {
  color: $m-amber;
}

.status--confirmed {
  border-color: $m-blueline;
  background: $m-blue-bg;
}

.status--confirmed .status__label {
  color: $m-blue;
}

.status--done .status__label {
  color: $m-green;
}

.status--danger {
  border-color: $m-redline;
  background: $m-red-bg;
}

.status--danger .status__label {
  color: $m-red;
}

.status--muted .status__label {
  color: $m-muted;
}

.card {
  margin-top: 20rpx;
  padding: 26rpx;
  border: 1rpx solid $m-line;
  border-radius: 26rpx;
  background: $m-card;
}

.card__theme {
  color: $m-ink;
  font-size: 32rpx;
  font-weight: 650;
}

.card__meta {
  margin-top: 6rpx;
  color: $m-muted;
  font-size: 23rpx;
}

.card__tags {
  display: flex;
  gap: 12rpx;
  margin-top: 18rpx;
}

.section {
  margin-top: 36rpx;
}

.section__title {
  margin-bottom: 18rpx;
  color: $m-ink;
  font-size: 28rpx;
  font-weight: 650;
}

.timeline {
  padding: 22rpx 26rpx;
  border: 1rpx solid $m-line;
  border-radius: 26rpx;
  background: $m-card;
}

.step {
  display: flex;
  gap: 20rpx;
}

.step__rail {
  display: flex;
  flex-direction: column;
  align-items: center;
  width: 20rpx;
}

.step__dot {
  width: 16rpx;
  height: 16rpx;
  margin-top: 10rpx;
  border-radius: 50%;
  background: $m-faint;
}

.step__line {
  flex: 1;
  width: 2rpx;
  margin: 6rpx 0;
  background: $m-line;
  min-height: 44rpx;
}

.step__body {
  flex: 1;
  padding-bottom: 26rpx;
}

.step__label {
  color: $m-muted;
  font-size: 26rpx;
}

.step__note {
  margin-top: 4rpx;
  color: $m-faint;
  font-size: 21rpx;
}

.step--done .step__dot {
  background: $m-green;
}

.step--done .step__line {
  background: $m-greenline;
}

.step--done .step__label {
  color: $m-ink2;
}

.step--active .step__dot {
  background: $m-brand;
  box-shadow: 0 0 0 6rpx rgba(63, 209, 180, 0.18);
}

.step--active .step__label {
  color: $m-brand;
  font-weight: 650;
}

.step--danger .step__dot {
  background: $m-red;
}

.step--danger .step__label {
  color: $m-red;
}

.rows {
  padding: 8rpx 26rpx;
  border: 1rpx solid $m-line;
  border-radius: 26rpx;
  background: $m-card;
}

.row {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 20rpx;
  padding: 18rpx 0;
  border-bottom: 1rpx solid $m-line;
}

.row:last-child {
  border-bottom: none;
}

.row__label {
  color: $m-muted;
  font-size: 23rpx;
}

.row__value {
  flex: 1;
  text-align: right;
  color: $m-ink2;
  font-size: 24rpx;
  word-break: break-all;
}

.links {
  display: flex;
  gap: 36rpx;
  justify-content: center;
  margin-top: 32rpx;
}

.link {
  color: $m-muted;
  font-size: 23rpx;
  text-decoration: underline;
}

.bar__amount {
  width: 180rpx;
}

.bar__value {
  color: $m-ink;
  font-size: 30rpx;
  font-weight: 650;
}

.flex1 {
  flex: 1;
}

.head-skeleton {
  height: 180rpx;
  margin-top: 24rpx;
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
</style>
