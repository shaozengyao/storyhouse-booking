<script setup lang="ts">
import { computed, ref } from 'vue';
import { onLoad } from '@dcloudio/uni-app';
import type { OrderDetail } from '@storyhouse/types';
import { api } from '@/utils/api';
import { money, timeOf } from '@/utils/format';

interface Candidate {
  slotId: string;
  startAt: string;
  endAt?: string;
  roomName?: string;
  remaining: number;
  price: number;
  diff: number;
}

const orderId = ref('');
const order = ref<OrderDetail | null>(null);
const candidates = ref<Candidate[]>([]);
const loading = ref(true);
const error = ref('');
const notice = ref('');
const activeDate = ref('');
const selected = ref<Candidate | null>(null);
interface AddonMigrationPreview {
  migratable: Array<{ addonId: string; name: string; qty: number }>;
  cancelled: Array<{
    addonId: number;
    name: string;
    qty: number;
    refundAmount: number;
    ruleText: string;
    reason: string;
  }>;
  blockedReason: string | null;
}

const quote = ref<{
  diff: number;
  diffType: 'PAY' | 'REFUND' | 'NONE';
  notice: string;
  addons?: AddonMigrationPreview;
} | null>(null);
const quoting = ref(false);
const submitting = ref(false);

const dates = computed(() => {
  const seen = new Map<string, { date: string; label: string; week: string }>();
  for (const item of candidates.value) {
    const date = item.startAt.slice(0, 10);
    if (seen.has(date)) continue;
    const day = new Date(item.startAt);
    const weeks = ['日', '一', '二', '三', '四', '五', '六'];
    seen.set(date, {
      date,
      label: `${day.getMonth() + 1}/${day.getDate()}`,
      week: `周${weeks[day.getDay()]}`,
    });
  }
  return Array.from(seen.values());
});

const filtered = computed(() =>
  candidates.value.filter((item) => !activeDate.value || item.startAt.slice(0, 10) === activeDate.value),
);

function diffText(diff: number): string {
  if (diff > 0) return `补 ${money(diff)}`;
  if (diff < 0) return `退 ${money(-diff)}`;
  return '无需补差';
}

async function load(): Promise<void> {
  loading.value = true;
  error.value = '';
  try {
    const detail = await api.getOrder(orderId.value);
    order.value = detail.data;
    const result = await api.rescheduleCandidates(orderId.value);
    candidates.value = result.data.list;
    notice.value = result.data.notice ?? '';
    activeDate.value = dates.value[0]?.date ?? '';
  } catch (err) {
    error.value = (err as Error).message;
  } finally {
    loading.value = false;
  }
}

async function pick(item: Candidate): Promise<void> {
  selected.value = item;
  quote.value = null;
  quoting.value = true;
  try {
    const result = await api.rescheduleQuote(orderId.value, item.slotId);
    quote.value = result.data;
  } catch (err) {
    uni.showToast({ title: (err as Error).message, icon: 'none' });
    selected.value = null;
  } finally {
    quoting.value = false;
  }
}

function closeSheet(): void {
  selected.value = null;
  quote.value = null;
}

async function confirm(): Promise<void> {
  if (!selected.value || !quote.value) return;
  // AC-CP-13：已开始服务的加购项不允许改签
  if (quote.value.addons?.blockedReason) {
    uni.showToast({ title: quote.value.addons.blockedReason, icon: 'none' });
    return;
  }
  const target = selected.value;
  const tip = quote.value.notice;
  uni.showModal({
    title: '确认改签',
    content: `改签后订单号与核销码不变，${tip}。确定改签到该场次吗？`,
    confirmText: '确认改签',
    cancelText: '再想想',
    success: async (res) => {
      if (!res.confirm) return;
      submitting.value = true;
      try {
        await api.rescheduleOrder(orderId.value, target.slotId, '玩家自助改签');
        uni.showToast({ title: '改签成功', icon: 'success' });
        setTimeout(() => uni.navigateBack(), 600);
      } catch (err) {
        uni.showToast({ title: (err as Error).message, icon: 'none' });
      } finally {
        submitting.value = false;
      }
    },
  });
}

function goBack(): void {
  uni.navigateBack();
}

onLoad(async (options) => {
  orderId.value = String(options?.orderId ?? '');
  if (!orderId.value) {
    error.value = '缺少订单信息';
    loading.value = false;
    return;
  }
  await load();
});
</script>

<template>
  <view class="sh-page reschedule">
    <view class="sh-nav">
      <view class="sh-nav__back" @tap="goBack">‹</view>
      <view class="sh-nav__title">改签 · 换一场</view>
      <view class="nav-space" />
    </view>

    <view v-if="order" class="order-line">
      <view class="order-line__name">{{ order.order.orderNo }}</view>
      <view class="order-line__meta">
        原场次 {{ timeOf(order.order.slotStartAt) }} · {{ order.order.seats }} 人 ·
        {{ money(order.order.totalAmount) }}
      </view>
    </view>

    <view v-if="notice" class="notice">{{ notice }}</view>

    <view v-if="loading" class="empty">正在查找可改签场次…</view>
    <view v-else-if="error" class="empty">{{ error }}</view>
    <template v-else>
      <scroll-view v-if="dates.length" scroll-x class="dates" :show-scrollbar="false">
        <view
          v-for="item in dates"
          :key="item.date"
          class="date"
          :class="{ 'date--on': item.date === activeDate }"
          @tap="activeDate = item.date"
        >
          <text class="date__week">{{ item.week }}</text>
          <text class="date__day sh-mono">{{ item.label }}</text>
        </view>
      </scroll-view>

      <view v-if="!filtered.length" class="empty">
        近 14 天没有可改签的场次，可联系门店协助调整
      </view>
      <view v-else class="list">
        <view v-for="item in filtered" :key="item.slotId" class="slot" @tap="pick(item)">
          <view class="slot__head">
            <text class="slot__time sh-mono">{{ timeOf(item.startAt) }}</text>
            <text class="slot__room">{{ item.roomName ?? '同店场次' }} · 余 {{ item.remaining }} 位</text>
            <text class="slot__diff" :class="{ 'slot__diff--pay': item.diff > 0 }">{{ diffText(item.diff) }}</text>
          </view>
          <view class="slot__meta">已成局 · 核销码沿用 · 每单限改签 1 次</view>
        </view>
      </view>
    </template>

    <view v-if="selected" class="sheet-mask fade-in" @tap="closeSheet">
      <view class="sheet" @tap.stop>
        <view class="sheet__grip" />
        <view class="sheet__head">
          <view>
            <view class="sheet__title">{{ timeOf(selected.startAt) }} · {{ selected.roomName ?? '目标场次' }}</view>
            <view class="sheet__meta">订单号不变，核销码顺延</view>
          </view>
          <view class="sheet__close" @tap="closeSheet">×</view>
        </view>
        <view class="sheet__row">
          <text>新场次金额</text>
          <text class="sh-mono">{{ money(selected.price) }}</text>
        </view>
        <view class="sheet__row">
          <text>差价</text>
          <text class="sh-mono">{{ quote ? quote.notice : '计算中…' }}</text>
        </view>
        <view class="sheet__rule">
          {{ quote?.diffType === 'REFUND' ? '降差需门店确认后原路退回，通常 1–3 个工作日到账' : quote?.diffType === 'PAY' ? '升差到店登记补差，线上不收款' : '同价改签，无需补差' }}
        </view>
        <view v-if="quote?.addons?.blockedReason" class="sheet__rule sheet__rule--warn">
          {{ quote.addons.blockedReason }}
        </view>
        <view v-if="quote?.addons?.cancelled.length" class="sheet__addons">
          <view class="sheet__addons-title">以下加购项新场次放不下，确认后将取消并退款</view>
          <view v-for="item in quote.addons.cancelled" :key="item.addonId" class="sheet__addon">
            <text class="sheet__addon-name">{{ item.name }} × {{ item.qty }}</text>
            <text class="sheet__addon-refund sh-mono">
              {{ item.refundAmount > 0 ? `退 ${money(item.refundAmount)}` : '不可退' }}
            </text>
          </view>
          <view class="sheet__addons-rule">按退款规则：{{ quote.addons.cancelled[0]?.ruleText }}</view>
        </view>
        <view v-else-if="quote?.addons?.migratable.length" class="sheet__rule">
          已预订的 {{ quote.addons.migratable.length }} 项加购将自动迁移到新场次
        </view>
        <view class="sh-btn" :class="{ 'sh-btn--loading': quoting || submitting }" @tap="confirm">
          {{ submitting ? '提交中…' : '确认改签' }}
        </view>
      </view>
    </view>
  </view>
</template>

<style lang="scss" scoped>
.nav-space {
  width: 64rpx;
}

.order-line {
  margin-top: 16rpx;
  padding: 20rpx 24rpx;
  border: 1rpx solid $m-line;
  border-radius: 20rpx;
  background: $m-card;
}

.order-line__name {
  color: $m-ink;
  font-family: 'Noto Serif CJK SC', 'Songti SC', serif;
  font-size: 30rpx;
}

.order-line__meta {
  margin-top: 6rpx;
  color: $m-muted;
  font-size: 22rpx;
}

.notice {
  margin-top: 16rpx;
  padding: 16rpx 20rpx;
  border-radius: 16rpx;
  background: $m-tint;
  color: $m-brand;
  font-size: 22rpx;
  line-height: 1.6;
}

.sheet__addons {
  margin-top: 16rpx;
  padding-top: 14rpx;
  border-top: 1rpx dashed $m-line;
}

.sheet__addons-title {
  color: $m-ink;
  font-size: 23rpx;
}

.sheet__addon {
  display: flex;
  justify-content: space-between;
  margin-top: 8rpx;
  color: $m-muted;
  font-size: 22rpx;
}

.sheet__addon-refund {
  color: $m-brand;
}

.sheet__addons-rule {
  margin-top: 8rpx;
  color: $m-faint;
  font-size: 20rpx;
}

.sheet__rule--warn {
  color: #b26a00;
}

.dates {
  margin-top: 22rpx;
  white-space: nowrap;
}

.date {
  display: inline-flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  width: 108rpx;
  height: 118rpx;
  margin-right: 14rpx;
  border: 1rpx solid $m-line;
  border-radius: 22rpx;
  background: $m-card;
}

.date--on {
  border-color: $m-brandline;
  background: $m-tint;
}

.date__week {
  color: $m-muted;
  font-size: 20rpx;
}

.date--on .date__week {
  color: $m-brand;
}

.date__day {
  margin-top: 4rpx;
  color: $m-ink;
  font-size: 26rpx;
}

.date--on .date__day {
  color: $m-brand;
}

.list {
  margin-top: 20rpx;
  display: flex;
  flex-direction: column;
  gap: 16rpx;
}

.slot {
  padding: 22rpx 24rpx;
  border: 1rpx solid $m-line;
  border-radius: 20rpx;
  background: $m-card;
}

.slot__head {
  display: flex;
  align-items: baseline;
  gap: 12rpx;
}

.slot__time {
  color: $m-ink;
  font-size: 30rpx;
  font-weight: 600;
}

.slot__room {
  flex: 1;
  color: $m-muted;
  font-size: 21rpx;
}

.slot__diff {
  color: $m-brand;
  font-size: 22rpx;
}

.slot__diff--pay {
  color: $m-amber;
}

.slot__meta {
  margin-top: 8rpx;
  color: $m-muted;
  font-size: 20rpx;
}

.empty {
  padding: 80rpx 20rpx;
  color: $m-muted;
  font-size: 24rpx;
  text-align: center;
}

.sheet__row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 14rpx 0;
  border-bottom: 1rpx dashed $m-line;
  font-size: 24rpx;
}

.sheet__rule {
  margin: 16rpx 0 8rpx;
  color: $m-muted;
  font-size: 21rpx;
  line-height: 1.6;
}

.sh-btn--loading {
  opacity: 0.7;
}
</style>
