<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue';
import { onShow } from '@dcloudio/uni-app';
import IxCountdown from '@/components/immersive/IxCountdown.vue';
import IxGrain from '@/components/immersive/IxGrain.vue';
import {
  ensureStaffSession,
  fetchAttendance,
  fetchSchedule,
  type AttendanceMonth,
  type ScheduleItem,
} from '@/utils/staff-api';
import { clockOf } from '@/utils/staff-p0';
import {
  buildDayTimeline,
  timelineSummary,
  toneLabel,
  type NpcTimelineNode,
} from '@/utils/staff-npc';

const tasks = ref<ScheduleItem[]>([]);
const attendance = ref<AttendanceMonth | null>(null);
const loading = ref(true);
const error = ref('');
const now = ref(Date.now());
let timer: ReturnType<typeof setInterval> | null = null;

const todayKey = computed(() => {
  const date = new Date(now.value);
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
});

const nodes = computed<NpcTimelineNode[]>(() =>
  buildDayTimeline(tasks.value, attendance.value?.items ?? [], now.value),
);
const summary = computed(() => timelineSummary(nodes.value));
const nextTaskOfDay = computed(() => {
  const upcoming = nodes.value.find(
    (node) => (node.tone === 'now' || node.tone === 'next') && node.kind !== 'PUNCH',
  );
  if (!upcoming) {
    return null;
  }
  return tasks.value.find((item) => upcoming.key.startsWith(`${item.taskId}-`)) ?? null;
});
const todayCount = computed(() => tasks.value.length);

function flagClass(tone: NpcTimelineNode['tone']): string {
  return `np-node--${tone}`;
}

async function load(): Promise<void> {
  if (!ensureStaffSession()) {
    return;
  }
  loading.value = true;
  error.value = '';
  now.value = Date.now();
  const date = todayKey.value;
  try {
    const [schedule, month] = await Promise.all([
      fetchSchedule(date, date),
      fetchAttendance().catch(() => null),
    ]);
    tasks.value = schedule.days[0]?.items ?? [];
    attendance.value = month;
  } catch (err) {
    error.value = (err as Error).message || '时间轴加载失败';
  } finally {
    loading.value = false;
  }
}

function startTimer(): void {
  stopTimer();
  timer = setInterval(() => {
    now.value = Date.now();
  }, 30000);
}

function stopTimer(): void {
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
}

function goBack(): void {
  uni.reLaunch({ url: '/staff/pages/home/index' });
}

function openNext(): void {
  const task = nextTaskOfDay.value;
  if (!task) {
    goBack();
    return;
  }
  uni.navigateTo({ url: `/staff/pages/task/index?id=${task.taskId}` });
}

onShow(() => {
  void load();
  startTimer();
});

onBeforeUnmount(() => {
  stopTimer();
});
</script>

<template>
  <view class="np-page timeline-page">
    <IxGrain :opacity="0.1" />

    <view class="np-nav">
      <view class="np-nav__back" @tap="goBack">‹</view>
      <view class="np-nav__main">
        <view class="np-eyebrow">
          <text class="np-eyebrow__line" />
          <text>RUNNING ORDER / 时间轴</text>
        </view>
        <view class="np-nav__title">今日时间轴</view>
        <view class="np-nav__sub">今日 {{ todayCount }} 场 · 按时间排序</view>
      </view>
    </view>

    <view class="np-body">
      <view v-if="error" class="np-error">{{ error }} <text class="np-link" @tap="load">重试</text></view>
      <view v-else-if="loading" class="np-empty">正在加载今日时间轴…</view>

      <template v-else>
        <view v-if="!nodes.length" class="np-card np-empty">
          <view>今天没有排班。</view>
          <view class="np-sub">回工作台看看下一场，或联系店长确认班次。</view>
        </view>

        <template v-else>
          <!-- 当前节点摘要：单手一眼看到现在与接下来 -->
          <view class="summary np-card">
            <view class="summary__cell">
              <text class="summary__label">现在</text>
              <text class="summary__value">{{ summary.current?.title || '尚未开始' }}</text>
              <text class="summary__meta">{{ summary.current?.time || '--:--' }} · {{ summary.current?.kind === 'PUNCH' ? '打卡' : '场次节点' }}</text>
            </view>
            <view class="summary__split" />
            <view class="summary__cell">
              <text class="summary__label">接下来</text>
              <text class="summary__value">{{ summary.next?.title || '今日已无后续节点' }}</text>
              <IxCountdown
                v-if="summary.next"
                :target="summary.next.at"
                mode="phrase"
                class="summary__count"
              />
              <text v-else class="summary__meta">可以回工作台查看明日任务</text>
            </view>
          </view>

          <view class="np-timeline">
            <view class="np-timeline__axis" />
            <view
              v-for="node in nodes"
              :key="node.key"
              class="np-node"
              :class="flagClass(node.tone)"
            >
              <text class="np-node__time">{{ node.time }}</text>
              <view class="np-node__dot" />
              <view class="np-node__title">
                <text>{{ node.title }}</text>
                <text class="np-node__flag">{{ toneLabel(node.tone) }}</text>
              </view>
              <view class="np-node__sub">{{ node.sub }}</view>
            </view>
          </view>

          <view class="np-micro timeline-note">
            时间轴只记录场次节点与员工打卡，不记录玩家信息；计划时间仅作引导。
          </view>
        </template>
      </template>
    </view>

    <view class="np-fixed-action">
      <view class="np-btn np-btn--ghost" @tap="goBack">回工作台</view>
      <view class="np-btn" :class="{ 'np-btn--ghost': !nextTaskOfDay }" @tap="openNext">
        {{ nextTaskOfDay ? '看这场任务' : '返回工作台' }}
      </view>
    </view>
  </view>
</template>

<style lang="scss" scoped>
@import '../../styles/npc.scss';

.timeline-page {
  padding-bottom: calc(env(safe-area-inset-bottom) + 130px);
}

.summary {
  display: flex;
  align-items: stretch;
  margin-bottom: 22rpx;
  padding: 20rpx;
}

.summary__cell {
  flex: 1;
  min-width: 0;
}

.summary__split {
  width: 1rpx;
  background: $n-line-soft;
  margin: 0 20rpx;
}

.summary__label {
  display: block;
  font-size: 12px;
  color: $i-muted;
}

.summary__value {
  display: block;
  margin-top: 2rpx;
  font-size: 16px;
  font-weight: 650;
  color: $i-ink;
}

.summary__meta {
  display: block;
  margin-top: 4rpx;
  font-size: 12px;
  color: $i-muted;
  line-height: 1.5;
}

.summary__count :deep(.count__value) {
  font-family: $i-mono;
  font-size: 15px;
  color: $i-amber;
}

.np-timeline {
  padding-top: 6rpx;
}

.timeline-note {
  margin: 6rpx 4rpx 10rpx;
  line-height: 1.7;
}

.np-link {
  color: $i-gold;
}
</style>
