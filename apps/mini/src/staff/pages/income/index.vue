<script setup lang="ts">
import { computed, ref } from 'vue';
import { onShow } from '@dcloudio/uni-app';
import StaffTabbar from '../../components/staff-tabbar.vue';
import { ensureStaffSession, fetchIncome, formatTime, yuan, type IncomeResult } from '@/utils/staff-api';

const data = ref<IncomeResult | null>(null);
const month = ref('');
const loading = ref(true);
const error = ref('');

/** 合计一致性守卫（AC-B2U-6-05 / E-09）：合计 ≠ 明细之和时不要渲染错数 */
const detailSum = computed(() =>
  (data.value?.items ?? []).reduce((sum, item) => sum + Number(item.amount ?? 0), 0),
);
const consistent = computed(
  () => !!data.value && detailSum.value === Number(data.value.totalAmount ?? 0),
);
const unsettledAmount = computed(() =>
  data.value ? Math.max(0, Number(data.value.totalAmount) - Number(data.value.settledAmount)) : 0,
);

function currentMonth(): string {
  return new Date().toISOString().slice(0, 7);
}

async function load(): Promise<void> {
  if (!ensureStaffSession()) {
    return;
  }
  loading.value = true;
  error.value = '';
  try {
    data.value = await fetchIncome(month.value || undefined);
    month.value = data.value.month;
  } catch (err) {
    error.value = (err as Error).message || '收入加载失败';
  } finally {
    loading.value = false;
  }
}

function shiftMonth(delta: number): void {
  const [year, monthNo] = (month.value || currentMonth()).split('-').map(Number);
  const next = new Date(Date.UTC(year, monthNo - 1 + delta, 1));
  month.value = next.toISOString().slice(0, 7);
  void load();
}

function switchToPlayer(): void {
  uni.switchTab({ url: '/pages/profile/index' });
}

onShow(() => {
  if (!ensureStaffSession()) {
    return;
  }
  if (!month.value) {
    month.value = currentMonth();
  }
  void load();
});
</script>

<template>
  <view class="st-page">
    <view class="st-nav">
      <view>
        <view class="st-nav__title">我的收入</view>
        <view class="st-nav__sub">只读 · 税前 · 仅本人</view>
      </view>
    </view>

    <view class="st-body">
      <view class="st-chips">
        <view class="st-chip" @tap="shiftMonth(-1)">‹ 上月</view>
        <view class="st-chip st-chip--on">{{ month }}</view>
        <view class="st-chip" @tap="shiftMonth(1)">下月 ›</view>
      </view>

      <view v-if="error" class="st-error">{{ error }}</view>
      <view v-else-if="loading" class="st-empty">正在加载…</view>

      <template v-else-if="data">
        <view class="total">
          <view class="total__label">本月合计</view>
          <template v-if="consistent">
            <view class="total__value">¥{{ yuan(data.totalAmount) }}</view>
            <view class="st-muted">
              {{ data.totalCount }} 场 · 已结算 ¥{{ yuan(data.settledAmount) }} · 待结算 ¥{{ yuan(unsettledAmount) }}
            </view>
          </template>
          <template v-else>
            <view class="total__value total__value--pending">数据同步中，请稍后</view>
            <view class="st-muted">合计与明细暂不一致，暂不展示金额</view>
          </template>
        </view>

        <view v-if="!data.items.length" class="st-empty">
          本月还没有已完成的场次
          <view class="st-btn st-btn--ghost" @tap="shiftMonth(-1)">查看上月</view>
        </view>

        <view v-else class="st-card">
          <view v-for="item in data.items" :key="item.taskId" class="st-row">
            <view>
              <view>{{ item.themeName }} · {{ item.roleType }}</view>
              <view class="st-muted">{{ formatTime(item.startAt) }} · {{ item.roomName }}</view>
            </view>
            <view class="income-side">
              <view class="income-amount">¥{{ yuan(item.amount) }}</view>
              <text class="st-tag" :class="item.status === 'SETTLED' ? 'st-tag--accepted' : ''">{{ item.statusLabel }}</text>
            </view>
          </view>
        </view>

        <view class="notice">{{ data.notice }}</view>
      </template>
    </view>

    <text class="back-player st-link" @tap="switchToPlayer">返回玩家版 ›</text>
    <StaffTabbar active="my" />
  </view>
</template>

<style lang="scss" scoped>
@import '../../styles/staff.scss';

.total__value--pending {
  color: $m-muted;
  font-size: 32rpx;
  font-weight: 500;
}

.total {
  padding: 28rpx 26rpx;
  border: 1rpx solid $m-line;
  border-radius: 24rpx;
  background: $m-card;
  margin-bottom: 18rpx;
}

.total__label {
  color: $m-muted;
  font-size: 22rpx;
}

.total__value {
  margin: 6rpx 0;
  color: $m-ink;
  font-size: 52rpx;
  font-weight: 700;
}

.income-side {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 8rpx;
}

.income-amount {
  color: $m-ink;
  font-size: 26rpx;
  font-weight: 600;
}

.notice {
  margin: 22rpx 6rpx;
  color: $m-faint;
  font-size: 20rpx;
  line-height: 1.7;
}

.back-player {
  position: fixed;
  right: 28rpx;
  bottom: 140rpx;
  z-index: 30;
  padding: 10rpx 18rpx;
  border-radius: 999rpx;
  background: rgba(12, 18, 20, 0.9);
  border: 1rpx solid $m-line;
}
</style>
