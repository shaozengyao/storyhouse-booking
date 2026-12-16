<script setup lang="ts">
import { computed, ref } from 'vue';
import { onShow } from '@dcloudio/uni-app';
import StaffTabbar from '../../components/staff-tabbar.vue';
import {
  ensureStaffSession,
  fetchSettlement,
  SETTLEMENT_STATUS_LABEL,
  type SettlementItem,
  type SettlementResult,
  yuan,
} from '@/utils/staff-api';
import { durationText, statementConsistent, statementFormula } from '@/utils/staff-p0';

const data = ref<SettlementResult | null>(null);
const month = ref('');
const loading = ref(true);
const error = ref('');
const expanded = ref('');

/** 合计校验：明细之和 ≠ 合计时不渲染金额（与我的收入同口径） */
const consistent = computed(
  () =>
    !!data.value &&
    statementConsistent({
      total: data.value.totalAmount,
      items: data.value.items,
      consistent: data.value.consistent,
    }),
);
const pendingAmount = computed(() =>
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
    data.value = await fetchSettlement(month.value || undefined);
    month.value = data.value.month;
  } catch (err) {
    error.value = (err as Error).message || '结算单加载失败';
  } finally {
    loading.value = false;
  }
}

function shiftMonth(delta: number): void {
  const [year, monthNo] = (month.value || currentMonth()).split('-').map(Number);
  const next = new Date(Date.UTC(year, monthNo - 1 + delta, 1));
  month.value = next.toISOString().slice(0, 7);
  expanded.value = '';
  void load();
}

function toggle(item: SettlementItem): void {
  expanded.value = expanded.value === item.taskId ? '' : item.taskId;
}

function openTask(item: SettlementItem): void {
  uni.navigateTo({ url: `/staff/pages/task/index?id=${item.taskId}` });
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
        <view class="st-nav__title">按场结算单</view>
        <view class="st-nav__sub">场费 + 妆造 + 交通计入合计，等戏仅展示</view>
      </view>
    </view>

    <view class="st-body">
      <view class="st-chips">
        <view class="st-chip" @tap="shiftMonth(-1)">‹ 上月</view>
        <view class="st-chip st-chip--on">{{ month }}</view>
        <view class="st-chip" @tap="shiftMonth(1)">下月 ›</view>
      </view>

      <view v-if="error" class="st-error">{{ error }} <text class="st-link" @tap="load">重试</text></view>
      <view v-else-if="loading" class="st-empty">正在加载…</view>

      <template v-else-if="data">
        <view class="total">
          <view class="total__label">本月合计</view>
          <template v-if="consistent">
            <view class="total__value">¥{{ yuan(data.totalAmount) }}</view>
            <view class="st-muted">
              {{ data.totalCount }} 场 · 已结算 ¥{{ yuan(data.settledAmount) }} · 待结算 ¥{{ yuan(pendingAmount) }}
            </view>
          </template>
          <template v-else>
            <view class="total__value total__value--pending">数据同步中，请稍后</view>
            <view class="st-muted">合计与明细暂不一致，暂不展示金额</view>
          </template>
        </view>

        <view v-if="!data.items.length" class="st-empty">
          本月还没有可结算的场次
          <view class="st-muted">收工后自动进入待结算</view>
        </view>

        <view v-else class="st-card">
          <view v-for="item in data.items" :key="item.taskId" class="row">
            <view class="row__head" @tap="toggle(item)">
              <view class="row__main">
                <view class="row__title">{{ item.themeName }} · {{ item.roleType }}</view>
                <view class="st-muted">
                  {{ item.startAt.slice(5, 10) }} · {{ item.roomName }} · ¥{{ yuan(item.total) }}
                </view>
              </view>
              <view class="row__side">
                <text class="st-tag" :class="item.status === 'SETTLED' ? 'st-tag--accepted' : ''">
                  {{ SETTLEMENT_STATUS_LABEL[item.status] || item.statusLabel }}
                </text>
                <text class="st-muted">{{ expanded === item.taskId ? '收起' : '看口径' }}</text>
              </view>
            </view>

            <view v-if="expanded === item.taskId" class="breakdown">
              <view class="breakdown__grid">
                <view class="breakdown__cell">
                  <text class="st-muted">场费</text>
                  <text>¥{{ yuan(item.feeBase) }}</text>
                </view>
                <view class="breakdown__cell">
                  <text class="st-muted">妆造</text>
                  <text>¥{{ yuan(item.feeMakeup) }}</text>
                </view>
                <view class="breakdown__cell">
                  <text class="st-muted">交通</text>
                  <text>¥{{ yuan(item.feeTransport) }}</text>
                </view>
                <view class="breakdown__cell">
                  <text class="st-muted">等戏</text>
                  <text>参考 ¥{{ yuan(item.waitReference) }}</text>
                </view>
              </view>
              <view class="breakdown__formula">{{ statementFormula(item) }}</view>
              <view class="st-muted">
                等戏时长 {{ durationText(item.waitMinutes) }}；默认不计费，门店确认后以结算单为准
              </view>
              <view class="breakdown__actions">
                <text class="st-link" @tap="openTask(item)">查看场次详情</text>
              </view>
            </view>
          </view>
        </view>

        <view class="notice">{{ data.notice }}</view>
      </template>
    </view>

    <StaffTabbar active="my" />
  </view>
</template>

<style lang="scss" scoped>
@import '../../styles/staff.scss';

.total {
  padding: 26rpx 24rpx;
  border: 1rpx solid $m-line;
  border-radius: 22rpx;
  background: $m-card;
  margin-bottom: 16rpx;
}

.total__label {
  color: $m-muted;
  font-size: 24rpx;
}

.total__value {
  margin: 6rpx 0;
  color: $m-ink;
  font-size: 48rpx;
  font-weight: 700;
}

.total__value--pending {
  color: $m-muted;
  font-size: 30rpx;
  font-weight: 500;
}

.row {
  border-bottom: 1rpx solid $m-line2;
}

.row:last-child {
  border-bottom: none;
}

.row__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 22rpx 22rpx;
  gap: 16rpx;
}

.row__main {
  flex: 1;
  min-width: 0;
}

.row__title {
  color: $m-ink;
  font-size: 26rpx;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.row__side {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 8rpx;
}

.breakdown {
  padding: 0 22rpx 22rpx;
}

.breakdown__grid {
  display: flex;
  flex-wrap: wrap;
  gap: 12rpx 0;
  padding: 14rpx 0;
  border-top: 1rpx solid $m-line2;
}

.breakdown__cell {
  width: 50%;
  display: flex;
  justify-content: space-between;
  padding-right: 20rpx;
  font-size: 24rpx;
  color: $m-ink2;
  box-sizing: border-box;
}

.breakdown__formula {
  margin: 4rpx 0 8rpx;
  color: $m-ink2;
  font-size: 24rpx;
  line-height: 1.7;
}

.breakdown__actions {
  margin-top: 10rpx;
  display: flex;
  justify-content: flex-end;
}

.notice {
  margin: 20rpx 6rpx;
  color: $m-faint;
  font-size: 24rpx;
  line-height: 1.7;
}

/* 320 窄屏：正文/辅助不小于 26rpx（≈11.1px） */
@media screen and (max-width: 350px) {
  .total__label,
  .breakdown__cell,
  .breakdown__formula,
  .notice {
    font-size: 26rpx;
  }
}
</style>
