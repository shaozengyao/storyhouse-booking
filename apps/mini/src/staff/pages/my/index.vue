<script setup lang="ts">
import { computed, ref } from 'vue';
import { onShow } from '@dcloudio/uni-app';
import StaffTabbar from '../../components/staff-tabbar.vue';
import IxGrain from '@/components/immersive/IxGrain.vue';
import {
  ensureStaffSession,
  fetchAttendance,
  fetchPending,
  fetchStaffMe,
  fetchTasks,
  type AttendanceMonth,
  type StaffProfile,
  type StaffTask,
} from '@/utils/staff-api';
import { dutySummary, npcStatusLabel, todayStats } from '@/utils/staff-npc';
import { clockOf } from '@/utils/staff-p0';

const ROLE_LABEL: Record<string, string> = {
  DM: 'DM',
  NPC: 'NPC',
  CONTROL: '场控',
  MAKEUP: '妆造',
};

const profile = ref<StaffProfile | null>(null);
const tasks = ref<StaffTask[]>([]);
const attendance = ref<AttendanceMonth | null>(null);
const approvalCount = ref(0);
const loading = ref(false);
const now = ref(Date.now());

const stats = computed(() => todayStats(tasks.value));
const todayKey = computed(() => {
  const date = new Date(now.value);
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
});
const duty = computed(() => dutySummary(attendance.value?.items ?? [], todayKey.value));
const todayRoles = computed(() => {
  const names = tasks.value
    .filter((task) => task.characterName && task.status !== 'CANCELLED')
    .map((task) => task.characterName as string);
  return Array.from(new Set(names));
});
/** 今日场次预览：只用已有任务数据，最多 4 条，其余提示去场次页 */
const previewTasks = computed(() =>
  [...tasks.value]
    .filter((task) => task.status !== 'CANCELLED')
    .sort((a, b) => Date.parse(a.callTime || a.startAt) - Date.parse(b.callTime || b.startAt))
    .slice(0, 4),
);
const previewRest = computed(() =>
  Math.max(0, tasks.value.filter((task) => task.status !== 'CANCELLED').length - previewTasks.value.length),
);

function roleOf(task: StaffTask): string {
  return ROLE_LABEL[task.roleType] ?? task.roleType;
}

function stampTone(task: StaffTask): string {
  if (task.conflictHold === 'PENDING') {
    return 'hold';
  }
  switch (task.status) {
    case 'OPEN':
      return 'open';
    case 'ACCEPTED':
      return 'accepted';
    case 'CHECKED_IN':
      return 'checked';
    case 'PENDING_REASSIGN':
    case 'ABSENT':
      return 'hold';
    default:
      return 'done';
  }
}

function openTask(task: StaffTask): void {
  uni.navigateTo({ url: `/staff/pages/task/index?id=${task.id}` });
}

async function load(): Promise<void> {
  if (!ensureStaffSession()) {
    return;
  }
  loading.value = true;
  now.value = Date.now();
  try {
    const [me, today, month] = await Promise.all([
      fetchStaffMe(),
      fetchTasks().catch(() => null),
      fetchAttendance().catch(() => null),
    ]);
    profile.value = me;
    tasks.value = today?.items ?? [];
    attendance.value = month;
    if (me.canApprove) {
      const pending = await fetchPending().catch(() => null);
      approvalCount.value = pending ? pending.leaves.length + pending.appeals.length : 0;
    }
  } catch {
    profile.value = null;
  } finally {
    loading.value = false;
  }
}

function go(url: string): void {
  uni.reLaunch({ url });
}

function backToPlayer(): void {
  uni.switchTab({ url: '/pages/profile/index' });
}

onShow(() => {
  void load();
});
</script>

<template>
  <view class="np-page my-page">
    <IxGrain :opacity="0.1" />

    <view class="np-nav">
      <view class="np-nav__main">
        <view class="np-eyebrow">
          <text class="np-eyebrow__line" />
          <text>STAFF / 我的</text>
        </view>
        <view class="np-nav__title">我的</view>
        <view class="np-nav__sub">员工身份、今日班次与设置</view>
      </view>
      <text class="np-nav__side" @tap="backToPlayer">返回玩家版</text>
    </view>

    <view class="np-body">
      <view v-if="loading && !profile" class="np-empty">正在加载…</view>
      <view v-else-if="!profile" class="np-empty">
        未获取到员工档案，请返回绑定页重试。
      </view>

      <template v-else>
        <!-- 身份：员工姓名 + 员工角色 + 今日角色 -->
        <view class="np-ticket my-ticket">
          <view class="np-ticket__main">
            <view class="np-paper-kicker">员工身份 · STAFF</view>
            <view class="my-name">{{ profile.name }}</view>
            <view class="my-role">
              <text class="my-role__type">{{ profile.roleLabel }}</text>
              <text class="my-role__shop">{{ profile.shopName }}</text>
            </view>
            <view class="my-phone">{{ profile.phoneMasked }}</view>
            <view v-if="profile.status !== 'ACTIVE'" class="np-stamp np-stamp--hold my-stamp">已停用</view>
            <view v-else class="np-stamp np-stamp--paper my-stamp">在岗</view>
          </view>
          <view class="np-notch np-notch--l" />
          <view class="np-notch np-notch--r" />
          <view class="np-ticket__stub">
            <text class="my-role-label">今日角色</text>
            <text class="my-role-value">
              {{ todayRoles.length ? todayRoles.join('、') : '今天暂无角色' }}
            </text>
          </view>
        </view>

        <!-- 今日班次：打卡时间 + 任务统计，不显示玩家信息 -->
        <view class="np-card my-block">
          <view class="my-block__head">
            <text class="my-block__title">今日班次</text>
            <text class="np-micro">以服务端打卡为准</text>
          </view>
          <view class="duty-row">
            <view class="duty-cell">
              <text class="duty-cell__label">上班打卡</text>
              <text class="duty-cell__value">{{ duty.inAt || '未打卡' }}</text>
            </view>
            <view class="duty-cell">
              <text class="duty-cell__label">下班打卡</text>
              <text class="duty-cell__value">{{ duty.outAt || '未打卡' }}</text>
            </view>
          </view>
          <view class="stats-row">
            <view class="np-stat">
              <text class="np-stat__value">{{ stats.total }}</text>
              <text class="np-stat__label">今日场次</text>
            </view>
            <view class="np-stat">
              <text class="np-stat__value">{{ stats.pending }}</text>
              <text class="np-stat__label">待接单</text>
            </view>
            <view class="np-stat">
              <text class="np-stat__value">{{ stats.active }}</text>
              <text class="np-stat__label">进行中</text>
            </view>
            <view class="np-stat">
              <text class="np-stat__value">{{ stats.done }}</text>
              <text class="np-stat__label">已完成</text>
            </view>
          </view>
        </view>

        <!-- 今日场次预览：用已有任务数据填充下半屏，没有就明确空态 -->
        <view class="np-card my-block">
          <view class="my-block__head">
            <text class="my-block__title">今日场次预览</text>
            <text class="np-micro">{{ stats.total ? '按到场时间排序' : '暂无排班' }}</text>
          </view>
          <view v-if="!previewTasks.length" class="preview-empty">
            <view>今天还没有派给你的场次。</view>
            <view class="np-micro">有补位或改派时，工作台会第一时间提示。</view>
          </view>
          <template v-else>
            <view v-for="item in previewTasks" :key="item.id" class="preview-row" @tap="openTask(item)">
              <text class="preview-row__time">{{ clockOf(item.callTime || item.startAt) }}</text>
              <view class="preview-row__main">
                <view class="preview-row__title">
                  {{ item.themeName }} · {{ item.characterName || '按标准流程' }}
                </view>
                <view class="preview-row__meta">{{ item.roomName }} · {{ roleOf(item) }} · 到场</view>
              </view>
              <text class="np-stamp" :class="`np-stamp--${stampTone(item)}`">{{ npcStatusLabel(item) }}</text>
            </view>
            <view v-if="previewRest > 0" class="np-micro preview-rest">
              还有 {{ previewRest }} 场，在「我的场次」里查看
            </view>
          </template>
        </view>

        <!-- 设置与入口 -->
        <view class="np-card my-block menu-block">
          <view class="my-block__head">
            <text class="my-block__title">常用入口</text>
          </view>
          <view class="np-menu-item" @tap="go('/staff/pages/timeline/index')">
            <text>今日时间轴</text>
            <view class="np-menu-item__side"><text>›</text></view>
          </view>
          <view class="np-menu-item" @tap="go('/staff/pages/schedule/index')">
            <text>我的场次</text>
            <view class="np-menu-item__side"><text>{{ stats.total }} 场</text><text>›</text></view>
          </view>
          <view class="np-menu-item" @tap="go('/staff/pages/shift/index')">
            <text>换班申请</text>
            <view class="np-menu-item__side"><text>›</text></view>
          </view>
          <view class="np-menu-item" @tap="go('/staff/pages/income/index')">
            <text>我的收入</text>
            <view class="np-menu-item__side"><text>以门店确认为准</text><text>›</text></view>
          </view>
          <view v-if="profile.canApprove" class="np-menu-item" @tap="go('/staff/pages/approve/index')">
            <text>审批中心</text>
            <view class="np-menu-item__side">
              <text v-if="approvalCount > 0" class="np-stamp np-stamp--open">{{ approvalCount }}</text>
              <text>›</text>
            </view>
          </view>
        </view>

        <view class="np-card my-block menu-block">
          <view class="my-block__head">
            <text class="my-block__title">设置</text>
          </view>
          <view class="np-menu-item" @tap="go('/staff/pages/bind/index')">
            <text>切换 / 换绑门店</text>
            <view class="np-menu-item__side"><text>联系店长</text><text>›</text></view>
          </view>
          <view class="np-menu-item" @tap="backToPlayer">
            <text>返回玩家版</text>
            <view class="np-menu-item__side"><text>›</text></view>
          </view>
        </view>

        <view class="np-micro my-note">
          员工端不支持自助解绑；换绑、停用均由店长在门店端处理并留痕。本页不展示玩家姓名、电话或人脸。
        </view>
      </template>
    </view>

    <StaffTabbar active="my" :approval-count="approvalCount" :task-dot="stats.pending > 0" />
  </view>
</template>

<style lang="scss" scoped>
@import '../../styles/npc.scss';

.my-ticket {
  margin-bottom: 18rpx;
}

.my-name {
  @include i-title;
  margin-top: 6rpx;
  font-size: 22px;
  color: $i-paper-ink;
}

.my-role {
  display: flex;
  align-items: baseline;
  gap: 14rpx;
  margin-top: 6rpx;
  flex-wrap: wrap;
}

.my-role__type {
  @include i-mono;
  font-size: 12px;
  letter-spacing: 0.12em;
  color: $i-vermilion-deep;
}

.my-role__shop {
  font-size: 14px;
  color: $i-paper-ink-2;
}

.my-phone {
  margin-top: 4rpx;
  font-size: 12px;
  color: $i-paper-muted;
}

.my-stamp {
  position: absolute;
  right: 26rpx;
  top: 26rpx;
}

.my-role-label {
  flex: none;
  font-size: 12px;
  color: $i-paper-muted;
}

.my-role-value {
  flex: 1;
  text-align: right;
  font-size: 13px;
  color: $i-paper-ink;
  word-break: break-word;
}

.my-block {
  padding: 6rpx 24rpx 18rpx;
  margin-bottom: 18rpx;
}

.my-block__head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12rpx;
  padding: 18rpx 0 12rpx;
  border-bottom: 1rpx solid $n-line-soft;
}

.my-block__title {
  font-size: 14px;
  font-weight: 650;
  color: $i-ink;
}

.duty-row {
  display: flex;
  gap: 12rpx;
  padding: 16rpx 0;
}

.duty-cell {
  flex: 1;
  min-width: 0;
  padding: 14rpx 16rpx;
  border: 1rpx solid $n-line;
  border-radius: 4rpx;
  background: rgba(255, 255, 255, 0.02);
}

.duty-cell__label {
  display: block;
  font-size: 12px;
  color: $i-muted;
}

.duty-cell__value {
  @include i-mono;
  display: block;
  margin-top: 2rpx;
  font-size: 17px;
  color: $i-ink;
}

.stats-row {
  display: flex;
  gap: 10rpx;
  padding-bottom: 4rpx;
}

.menu-block {
  padding-bottom: 4rpx;
}

.preview-empty {
  padding: 26rpx 0 8rpx;
  font-size: 13px;
  line-height: 1.7;
  color: $i-muted;
}

.preview-row {
  display: flex;
  align-items: center;
  gap: 16rpx;
  padding: 18rpx 0;
  border-bottom: 1rpx solid $n-line-soft;
}

.preview-row:last-of-type {
  border-bottom: none;
}

.preview-row__time {
  @include i-mono;
  flex: none;
  width: 84rpx;
  font-size: 17px;
  color: $i-ink;
}

.preview-row__main {
  flex: 1;
  min-width: 0;
}

.preview-row__title {
  font-size: 14px;
  line-height: 1.4;
  color: $i-ink;
  word-break: break-word;
}

.preview-row__meta {
  margin-top: 4rpx;
  font-size: 12px;
  line-height: 1.5;
  color: $i-muted;
}

.preview-row .np-stamp {
  transform: rotate(-3deg);
}

.preview-rest {
  padding: 12rpx 0 8rpx;
  color: $i-gold;
}

.my-note {
  margin: 4rpx 4rpx 20rpx;
  line-height: 1.7;
}
:deep(.st-tabbar__item) {
  font-size: 12px;
}
</style>
