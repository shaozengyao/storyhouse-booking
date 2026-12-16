<script setup lang="ts">
import { computed, ref } from 'vue';
import { onShow } from '@dcloudio/uni-app';
import StaffTabbar from '../../components/staff-tabbar.vue';
import {
  ensureStaffSession,
  fetchSchedule,
  type ScheduleDay,
  type ScheduleItem,
  type ScheduleResult,
} from '@/utils/staff-api';
import { clockOf, durationText, standbyText, taskTone, timelineOf } from '@/utils/staff-p0';

const data = ref<ScheduleResult | null>(null);
const selected = ref('');
const loading = ref(true);
const error = ref('');

const days = computed<ScheduleDay[]>(() => data.value?.days ?? []);
const current = computed<ScheduleDay | undefined>(
  () => days.value.find((day) => day.date === selected.value) ?? days.value[0],
);
const items = computed<ScheduleItem[]>(() => current.value?.items ?? []);

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

function dateOf(offset: number): string {
  const date = new Date(Date.now() + offset * 24 * 3600 * 1000);
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

async function load(): Promise<void> {
  if (!ensureStaffSession()) {
    return;
  }
  loading.value = true;
  error.value = '';
  try {
    const from = dateOf(0);
    const result = await fetchSchedule(from, dateOf(6));
    data.value = result;
    const hasTask = result.days.find((day) => day.items.length > 0);
    selected.value = selected.value || hasTask?.date || result.from;
  } catch (err) {
    error.value = (err as Error).message || '场次加载失败';
  } finally {
    loading.value = false;
  }
}

function openTask(item: ScheduleItem): void {
  uni.navigateTo({ url: `/staff/pages/task/index?id=${item.taskId}` });
}

function openShift(item: ScheduleItem): void {
  uni.navigateTo({ url: `/staff/pages/shift/index?taskId=${item.taskId}` });
}

function openSettlement(): void {
  uni.navigateTo({ url: '/staff/pages/settlement/index' });
}

function dayLabel(day: ScheduleDay): string {
  return day.isToday ? '今天' : `周${day.weekday}`;
}

onShow(() => {
  void load();
});
</script>

<template>
  <view class="st-page">
    <view class="st-nav">
      <view>
        <view class="st-nav__title">我的场次</view>
        <view class="st-nav__sub">到场时间、妆造、开演、等戏、收工</view>
      </view>
      <text class="st-link" @tap="openSettlement">结算单</text>
    </view>

    <view class="st-body">
      <scroll-view class="day-strip" scroll-x :show-scrollbar="false">
        <view
          v-for="day in days"
          :key="day.date"
          class="day-strip__item"
          :class="{ 'day-strip__item--on': (current?.date ?? '') === day.date }"
          @tap="selected = day.date"
        >
          <view class="day-strip__week">{{ dayLabel(day) }}</view>
          <view class="day-strip__date">{{ day.date.slice(5).replace('-', '/') }}</view>
          <view class="day-strip__dot" :class="{ 'day-strip__dot--on': day.items.length }" />
        </view>
      </scroll-view>

      <view v-if="error" class="st-error">{{ error }} <text class="st-link" @tap="load">重试</text></view>
      <view v-else-if="loading" class="st-empty">正在加载本周场次…</view>

      <template v-else>
        <view v-if="data" class="summary">
          <text>本周 {{ data.summary.taskCount }} 场</text>
          <text v-if="data.summary.pendingCount"> · 待接单 {{ data.summary.pendingCount }}</text>
          <text v-if="data.summary.standbyMinutes"> · 等戏 {{ durationText(data.summary.standbyMinutes) }}</text>
        </view>

        <view v-if="!items.length" class="st-empty">
          <view>{{ current?.isToday ? '今天' : '这一天' }}没有安排</view>
          <view class="st-muted">有新场次时，店长派单后会出现在这里</view>
          <view v-if="current?.leaves.length" class="leave-hint">
            当天有{{ current.leaves[0].status === 'APPROVED' ? '已批准' : '待审批' }}的请假
          </view>
        </view>

        <view
          v-for="item in items"
          :key="item.taskId"
          class="scene"
          :class="`scene--${taskTone(item.status)}`"
          @tap="openTask(item)"
        >
          <view class="scene__head">
            <view class="scene__call">
              <text class="scene__call-time">{{ clockOf(item.callTime) }}</text>
              <text class="scene__call-label">到场</text>
            </view>
            <view class="scene__meta">
              <view class="scene__title">{{ item.themeName }}</view>
              <view class="scene__sub">{{ item.shopName }} · {{ item.roomName }}</view>
            </view>
            <text class="st-tag" :class="`st-tag--${taskTone(item.status)}`">{{ item.statusLabel }}</text>
          </view>

          <view class="steps">
            <view v-for="step in timelineOf(item)" :key="step.key" class="steps__item">
              <text class="steps__time">{{ step.time }}</text>
              <text class="steps__label">{{ step.label }}</text>
            </view>
          </view>
          <view class="steps__hint">计划时间，仅作到场引导 · 实际以打卡为准</view>

          <view class="scene__role">
            <text>{{ item.roleLabel }} · {{ item.characterName || '按标准流程' }}</text>
            <text v-if="item.costumeNote" class="scene__costume">服装 {{ item.costumeNote }}</text>
          </view>

          <view class="scene__foot">
            <text class="st-muted">{{ standbyText(item) }}</text>
            <text v-if="item.defaultCallTime" class="st-muted">默认提前 30 分钟</text>
            <view class="scene__actions" @tap.stop>
              <text
                v-if="item.status === 'ACCEPTED'"
                class="st-link"
                @tap="openShift(item)"
              >
                找人换班
              </text>
              <text v-if="item.status === 'DONE'" class="st-link" @tap="openSettlement">结算单</text>
            </view>
          </view>
        </view>

        <view v-if="current?.leaves.length" class="leave-block">
          <view class="st-muted">请假</view>
          <view v-for="leave in current.leaves" :key="leave.id" class="leave-block__row">
            {{ clockOf(leave.startAt) }} - {{ clockOf(leave.endAt) }} ·
            {{ leave.status === 'APPROVED' ? '已批准' : '待审批' }}
          </view>
        </view>
      </template>
    </view>

    <StaffTabbar active="my" />
  </view>
</template>

<style lang="scss" scoped>
@import '../../styles/staff.scss';

.day-strip {
  white-space: nowrap;
  margin: 8rpx 0 6rpx;
}

.day-strip__item {
  display: inline-block;
  width: 108rpx;
  padding: 16rpx 0 12rpx;
  margin-right: 12rpx;
  text-align: center;
  border-radius: 18rpx;
  border: 1rpx solid $m-line;
  background: $m-card;
}

.day-strip__item--on {
  border-color: $m-brandline;
  background: $m-tint;
}

.day-strip__week {
  color: $m-muted;
  font-size: 24rpx;
}

.day-strip__date {
  margin-top: 4rpx;
  color: $m-ink;
  font-size: 25rpx;
  font-weight: 600;
}

.day-strip__dot {
  width: 10rpx;
  height: 10rpx;
  border-radius: 50%;
  margin: 8rpx auto 0;
  background: transparent;
}

.day-strip__dot--on {
  background: $m-brand;
}

.summary {
  margin: 14rpx 4rpx 16rpx;
  color: $m-muted;
  font-size: 24rpx;
}

.scene {
  border: 1rpx solid $m-line;
  border-left: 6rpx solid $m-line;
  border-radius: 20rpx;
  background: $m-card;
  padding: 22rpx 22rpx 14rpx;
  margin-bottom: 16rpx;
}

.scene--open {
  border-left-color: #7fc4ff;
}

.scene--accepted {
  border-left-color: $m-brand;
}

.scene--checked {
  border-left-color: #ffcf6b;
}

.scene--reassign {
  border-left-color: #ff8a80;
}

.scene__head {
  display: flex;
  align-items: flex-start;
  gap: 16rpx;
}

.scene__call {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  min-width: 104rpx;
}

.scene__call-time {
  color: $m-ink;
  font-size: 40rpx;
  font-weight: 700;
  line-height: 1.1;
}

.scene__call-label {
  color: $m-muted;
  font-size: 24rpx;
}

.scene__meta {
  flex: 1;
  min-width: 0;
}

.scene__title {
  color: $m-ink;
  font-size: 27rpx;
  font-weight: 600;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.scene__sub {
  margin-top: 4rpx;
  color: $m-muted;
  font-size: 24rpx;
}

.steps {
  display: flex;
  justify-content: space-between;
  margin: 18rpx 0 12rpx;
  padding: 12rpx 0;
  border-top: 1rpx solid $m-line2;
  border-bottom: 1rpx solid $m-line2;
}

.steps__item {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2rpx;
}

.steps__time {
  color: $m-ink2;
  font-size: 25rpx;
  font-weight: 600;
}

.steps__label {
  color: $m-muted;
  font-size: 24rpx;
}

.steps__hint {
  margin-top: 8rpx;
  color: $m-faint;
  font-size: 24rpx;
}

.scene__role {
  display: flex;
  flex-wrap: wrap;
  gap: 10rpx 18rpx;
  color: $m-ink2;
  font-size: 24rpx;
}

.scene__costume {
  color: $m-muted;
}

.scene__foot {
  display: flex;
  align-items: center;
  gap: 16rpx;
  flex-wrap: wrap;
  margin-top: 10rpx;
  padding-top: 10rpx;
}

.scene__actions {
  margin-left: auto;
  display: flex;
  gap: 20rpx;
}

.leave-hint {
  margin-top: 12rpx;
  color: #ffcf6b;
  font-size: 24rpx;
}

.leave-block {
  margin: 18rpx 4rpx;
  padding: 16rpx 18rpx;
  border: 1rpx dashed $m-line;
  border-radius: 16rpx;
}

.leave-block__row {
  margin-top: 6rpx;
  color: $m-ink2;
  font-size: 24rpx;
}

/* 320 窄屏：正文/辅助不小于 26rpx（≈11.1px） */
@media screen and (max-width: 350px) {
  .day-strip__week,
  .day-strip__date,
  .summary,
  .scene__call-label,
  .scene__sub,
  .scene__title,
  .steps__time,
  .steps__label,
  .steps__hint,
  .scene__role,
  .leave-hint,
  .leave-block__row {
    font-size: 26rpx;
  }
}
</style>
