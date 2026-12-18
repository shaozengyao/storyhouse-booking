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
import { clockOf, durationText } from '@/utils/staff-p0';
import { toneLabel, type NpcTimelineTone } from '@/utils/staff-npc';

/**
 * 今日时间轴：到场 / 换装 / 开场检查 / 开演 / 收尾 / 收工 六个节点。
 * 接口有计划时间（到场、妆造就绪、开演、收工）就用接口的；
 * 缺的按开演时间倒推（-60 / -40 / -15 / 0 / +40 / +120 分钟），
 * 没有实际打卡时间就只写「计划时间」，不伪造打卡时间。
 */
interface TlNode {
  key: string;
  at: string;
  time: string;
  title: string;
  sub: string;
  /** 多场时用于区分场次，单场不显示 */
  session: string;
  tone: NpcTimelineTone;
}

const tasks = ref<ScheduleItem[]>([]);
const attendance = ref<AttendanceMonth | null>(null);
const loading = ref(true);
const error = ref('');
const now = ref(Date.now());
let timer: ReturnType<typeof setInterval> | null = null;

/** 无接口计划时间时的倒推偏移（分钟） */
const PLAN_OFFSET = { call: -60, dress: -40, check: -15, wrap: 40, release: 120 };

function msOf(iso: string | null | undefined): number {
  if (!iso || iso.length < 16) {
    return Number.NaN;
  }
  return Date.parse(`${iso.slice(0, 19)}+08:00`);
}

/** 按 +08:00 墙钟平移，避免设备时区影响展示时间 */
function shift(iso: string, minutes: number): string {
  const base = msOf(iso);
  if (Number.isNaN(base)) {
    return '';
  }
  const wall = new Date(base + minutes * 60000 + 8 * 3600 * 1000);
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${wall.getUTCFullYear()}-${pad(wall.getUTCMonth() + 1)}-${pad(wall.getUTCDate())}T${pad(
    wall.getUTCHours(),
  )}:${pad(wall.getUTCMinutes())}:00+08:00`;
}

function subOf(plannedIso: string, punchAt?: string): string {
  if (!punchAt) {
    return `计划时间 ${clockOf(plannedIso)}`;
  }
  const diff = Math.round((msOf(punchAt) - msOf(plannedIso)) / 60000);
  const diffText = diff === 0 ? '准点' : diff > 0 ? `晚 ${diff} 分` : `提前 ${-diff} 分`;
  return `实际打卡 ${clockOf(punchAt)} · ${diffText}`;
}

function spanText(ms: number): string {
  const minutes = Math.max(0, Math.round(ms / 60000));
  const text = durationText(minutes);
  return text === '—' ? '0 分钟' : text;
}

const todayKey = computed(() => {
  const date = new Date(now.value);
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
});

const nodes = computed<TlNode[]>(() => {
  const punches = attendance.value?.items ?? [];
  const list: TlNode[] = [];
  const sorted = [...tasks.value].sort((a, b) => (msOf(a.showAt) - msOf(b.showAt)) || 0);

  sorted.forEach((task, index) => {
    const showAt = task.showAt;
    if (!showAt || Number.isNaN(msOf(showAt))) {
      return;
    }
    const session = sorted.length > 1 ? `第${index + 1}场` : '';
    const inPunch = punches.find((item) => item.taskId === task.taskId && item.type === 'IN');
    const outPunch = punches.find((item) => item.taskId === task.taskId && item.type === 'OUT');

    const callAt = task.callTime || shift(showAt, PLAN_OFFSET.call);
    const dressAt =
      task.makeupEndAt && task.makeupEndAt !== showAt
        ? task.makeupEndAt
        : shift(showAt, PLAN_OFFSET.dress);
    const checkAt = shift(showAt, PLAN_OFFSET.check);
    const wrapAt = shift(showAt, PLAN_OFFSET.wrap);
    const releaseAt = task.releaseAt || shift(showAt, PLAN_OFFSET.release);

    const push = (kind: string, iso: string, title: string, sub: string) => {
      if (!iso || Number.isNaN(msOf(iso))) {
        return;
      }
      list.push({
        key: `${task.taskId}-${kind}`,
        at: iso,
        time: clockOf(iso),
        title,
        sub,
        session,
        tone: 'idle',
      });
    };

    push('call', callAt, '到场', subOf(callAt, inPunch?.punchAt));
    push('dress', dressAt, '换装', subOf(dressAt));
    push('check', checkAt, '开场检查', subOf(checkAt));
    push('show', showAt, '开演', subOf(showAt));
    push('wrap', wrapAt, '收尾', subOf(wrapAt));
    push('release', releaseAt, '收工', subOf(releaseAt, outPunch?.punchAt));
  });

  // 没有场次排班但有打卡时，仍显示实际打卡，避免整页空白
  if (!list.length) {
    punches.forEach((punch) => {
      if (!punch.punchAt) {
        return;
      }
      list.push({
        key: `punch-${punch.id}`,
        at: punch.punchAt,
        time: clockOf(punch.punchAt),
        title: punch.type === 'IN' ? '上班打卡' : '下班打卡',
        sub: '实际打卡记录',
        session: '',
        tone: 'idle',
      });
    });
  }

  list.sort((a, b) => msOf(a.at) - msOf(b.at));
  const passed = list.reduce((last, node, index) => (msOf(node.at) <= now.value ? index : last), -1);
  return list.map((node, index) => {
    if (index < passed) {
      return { ...node, tone: 'done' };
    }
    if (index === passed) {
      return { ...node, tone: 'now' };
    }
    return { ...node, tone: index === passed + 1 ? 'next' : 'idle' };
  });
});

const summary = computed(() => ({
  current: nodes.value.find((node) => node.tone === 'now') ?? null,
  next: nodes.value.find((node) => node.tone === 'next') ?? null,
}));

const todayCount = computed(() => tasks.value.length);

const primaryTask = computed<ScheduleItem | null>(() => {
  const sorted = [...tasks.value].sort((a, b) => (msOf(a.showAt) - msOf(b.showAt)) || 0);
  if (!sorted.length) {
    return null;
  }
  const upcoming = sorted.find((task) => msOf(task.releaseAt || task.showAt) >= now.value);
  return upcoming ?? sorted[sorted.length - 1];
});

/** 主题/厅/角色只在页头出现一次，节点行不再重复 */
const headerMeta = computed(() => {
  if (!tasks.value.length) {
    return '无排班';
  }
  const themes = Array.from(new Set(tasks.value.map((task) => task.themeName)));
  const themeText = `${themes.slice(0, 2).join(' / ')}${themes.length > 2 ? ' 等' : ''}`;
  const first = primaryTask.value ?? tasks.value[0];
  return `${themeText} · ${first.roomName} · ${first.roleLabel}`;
});

const span = computed(() => {
  if (nodes.value.length < 2) {
    return null;
  }
  const start = msOf(nodes.value[0].at);
  const end = msOf(nodes.value[nodes.value.length - 1].at);
  if (Number.isNaN(start) || Number.isNaN(end) || end <= start) {
    return null;
  }
  return { start, end };
});

const progress = computed(() => {
  const range = span.value;
  if (!range) {
    return 0;
  }
  const ratio = (now.value - range.start) / (range.end - range.start);
  return Math.min(1, Math.max(0, Number(ratio.toFixed(3))));
});

const elapsedLabel = computed(() => {
  const range = span.value;
  if (!range) {
    return '今日无节点';
  }
  if (now.value <= range.start) {
    return '尚未开始';
  }
  return `已过 ${spanText(now.value - range.start)}`;
});

const remainLabel = computed(() => {
  const range = span.value;
  if (!range) {
    return '';
  }
  if (now.value >= range.end) {
    return '今日节点已走完';
  }
  return `距收工 ${spanText(range.end - now.value)}`;
});

function toneClass(tone: NpcTimelineTone): string {
  return `tl-node--${tone}`;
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
  const task = primaryTask.value;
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
        <view class="np-nav__sub">今日 {{ todayCount }} 场 · {{ headerMeta }}</view>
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
          <!-- 现在 / 接下来 + 进度条：只看这一块就知道走到哪 -->
          <view class="summary np-card">
            <view class="summary__cells">
              <view class="summary__cell" :class="{ 'summary__cell--now': summary.current }">
                <text class="summary__label">现在</text>
                <text class="summary__value">{{ summary.current?.title || '尚未开始' }}</text>
                <text class="summary__meta">
                  {{ summary.current ? summary.current.sub : '等今日第一个节点' }}
                </text>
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

            <view class="summary__bar">
              <view class="summary__track">
                <view class="summary__fill" :style="{ transform: `scaleX(${progress})` }" />
              </view>
              <view class="summary__span">
                <text>{{ elapsedLabel }}</text>
                <text>{{ remainLabel }}</text>
              </view>
            </view>
          </view>

          <view class="tl-list">
            <view class="tl-list__axis" />
            <view
              v-for="node in nodes"
              :key="node.key"
              class="tl-node"
              :class="toneClass(node.tone)"
            >
              <text class="tl-node__time">{{ node.time }}</text>
              <view class="tl-node__dot" />
              <view class="tl-node__body">
                <view class="tl-node__head">
                  <text v-if="node.session" class="tl-node__session">{{ node.session }}</text>
                  <text class="tl-node__title">{{ node.title }}</text>
                  <text class="tl-node__flag">{{ toneLabel(node.tone) }}</text>
                </view>
                <text class="tl-node__sub">{{ node.sub }}</text>
              </view>
            </view>
          </view>

          <view class="np-micro timeline-note">
            时间轴只记录场次节点与员工打卡，不记录玩家信息；没有实际打卡时间的节点显示计划时间，仅作引导。
          </view>
        </template>
      </template>
    </view>

    <view class="np-fixed-action">
      <view class="np-btn np-btn--ghost" @tap="goBack">回工作台</view>
      <view class="np-btn" :class="{ 'np-btn--ghost': !primaryTask }" @tap="openNext">
        {{ primaryTask ? '看这场任务' : '返回工作台' }}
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
  margin-bottom: 16rpx;
  padding: 20rpx 22rpx 16rpx;
}

.summary__cells {
  display: flex;
  align-items: stretch;
}

.summary__cell {
  flex: 1;
  min-width: 0;
}

.summary__split {
  width: 1rpx;
  flex: none;
  background: $n-line-soft;
  margin: 0 18rpx;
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

.summary__cell--now .summary__value {
  color: #ffd27a;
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

.summary__bar {
  margin-top: 14rpx;
}

.summary__track {
  height: 4rpx;
  border-radius: 2rpx;
  background: rgba(244, 237, 224, 0.12);
  overflow: hidden;
}

.summary__fill {
  width: 100%;
  height: 100%;
  transform-origin: left center;
  background: linear-gradient(90deg, $i-amber 0%, $i-gold 100%);
}

.summary__span {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12rpx;
  margin-top: 8rpx;
  font-size: 12px;
  color: $i-muted;
}

/* —— 节点：时间列 + 轴线 + 三行正文，NOW 用圆点 + 琥珀描边 + “现在” */
.tl-list {
  position: relative;
  padding-top: 2rpx;
}

.tl-list__axis {
  position: absolute;
  left: 80px;
  top: 22rpx;
  bottom: 26rpx;
  width: 1rpx;
  background: $n-line;
}

.tl-node {
  position: relative;
  display: flex;
  align-items: flex-start;
  padding: 8rpx 0 14rpx;
}

.tl-node__time {
  flex: none;
  width: 74px;
  padding-right: 12px;
  box-sizing: border-box;
  text-align: right;
  font-family: $i-mono;
  font-size: 20px;
  line-height: 1.2;
  letter-spacing: -0.01em;
  color: $i-muted;
}

.tl-node__dot {
  position: relative;
  z-index: 1;
  flex: none;
  width: 12px;
  height: 12px;
  margin-top: 7px;
  border-radius: 50%;
  border: 2px solid $i-faint;
  background: $n-bg;
  box-sizing: border-box;
}

.tl-node__body {
  flex: 1;
  min-width: 0;
  margin-left: 12px;
  padding: 4px 10px 6px;
  border: 1px solid transparent;
  border-radius: 6rpx;
}

.tl-node__head {
  display: flex;
  align-items: center;
  gap: 10rpx;
  flex-wrap: wrap;
}

.tl-node__session {
  @include i-mono;
  flex: none;
  font-size: 12px;
  color: $i-faint;
}

.tl-node__title {
  font-size: 16px;
  font-weight: 650;
  line-height: 1.3;
  color: $i-ink;
}

.tl-node__flag {
  @include i-mono;
  flex: none;
  padding: 0 8rpx;
  border: 1rpx solid currentColor;
  border-radius: 3rpx;
  font-size: 12px;
  letter-spacing: 0.04em;
  color: $i-faint;
}

.tl-node__sub {
  display: block;
  margin-top: 2rpx;
  font-size: 12px;
  line-height: 1.5;
  color: $i-muted;
  word-break: break-word;
}

.tl-node--done .tl-node__dot {
  border-color: #6fd8c6;
  background: #6fd8c6;
}

.tl-node--done .tl-node__title {
  color: $i-ink-2;
}

.tl-node--done .tl-node__flag {
  color: #6fd8c6;
}

.tl-node--next .tl-node__dot {
  border-color: $i-gold;
}

.tl-node--next .tl-node__flag {
  color: $i-gold;
}

.tl-node--idle {
  opacity: 0.72;
}

.tl-node--now .tl-node__dot {
  border-color: $i-amber;
  background: $i-amber;
  box-shadow: 0 0 0 5rpx rgba(240, 166, 60, 0.2);
}

.tl-node--now .tl-node__body {
  border-color: rgba(240, 166, 60, 0.55);
  background: rgba(240, 166, 60, 0.07);
}

.tl-node--now .tl-node__time {
  color: $i-amber;
}

.tl-node--now .tl-node__title {
  color: #ffd27a;
}

.tl-node--now .tl-node__flag {
  color: $i-amber;
}

.timeline-note {
  margin: 4rpx 4rpx 10rpx;
  line-height: 1.7;
}

.np-link {
  color: $i-gold;
}

.np-fixed-action .np-btn:active {
  transform: translateY(2px);
}

/* 320：只收紧间距与时间列，不打字号 */
@media screen and (max-width: 340px) {
  .summary {
    padding: 14rpx 18rpx 12rpx;
  }

  .summary__value {
    font-size: 15px;
  }

  .tl-list__axis {
    left: 76px;
  }

  .tl-node {
    padding: 6rpx 0 10rpx;
  }

  .tl-node__time {
    width: 70px;
    padding-right: 10px;
    font-size: 20px;
  }

  .tl-node__body {
    margin-left: 10px;
    padding: 4px 8px 4px;
  }

  .tl-node__title {
    font-size: 16px;
  }
}
</style>
