<script setup lang="ts">
import { computed, ref } from 'vue';
import { onShow } from '@dcloudio/uni-app';
import StaffTabbar from '../../components/staff-tabbar.vue';
import {
  acceptTask,
  cancelTaskHold,
  completeTask,
  ensureStaffSession,
  fetchGapInvites,
  fetchStaffMe,
  fetchTasks,
  formatTime,
  respondGapInvite,
  type GapInviteItem,
  type StaffProfile,
  type StaffTask,
  yuan,
} from '@/utils/staff-api';
import { clockOf } from '@/utils/staff-p0';

const profile = ref<StaffProfile | null>(null);
const tasks = ref<StaffTask[]>([]);
const invites = ref<GapInviteItem[]>([]);
const counts = ref({ pending: 0, accepted: 0, checkedIn: 0, done: 0, reassign: 0, shopOpen: 0 });
const dayScope = ref<'today' | 'tomorrow'>('today');
const loading = ref(true);
const error = ref('');
const acting = ref('');

const visibleTasks = computed(() => tasks.value);
const doneTasks = computed(() => tasks.value.filter((item) => item.status === 'DONE'));
const activeTasks = computed(() => tasks.value.filter((item) => item.status !== 'DONE'));

const STATUS_LABEL: Record<string, string> = {
  OPEN: '待接单',
  ACCEPTED: '已接单',
  CHECKED_IN: '已到岗',
  DONE: '已完成',
  PENDING_REASSIGN: '待改派',
  ABSENT: '缺岗',
  CANCELLED: '已取消',
};

function labelOf(task: StaffTask): string {
  return task.conflictHold === 'PENDING' ? '待店长确认' : STATUS_LABEL[task.status];
}

function tagOf(task: StaffTask): string {
  if (task.conflictHold === 'PENDING') {
    return 'pending';
  }
  return task.status.toLowerCase().replace('pending_reassign', 'reassign');
}

async function onCancelHold(task: StaffTask): Promise<void> {
  acting.value = task.id;
  try {
    await cancelTaskHold(task.id);
    uni.showToast({ title: '已撤销，可重新接单', icon: 'none' });
    await load();
  } catch (err) {
    uni.showToast({ title: (err as Error).message, icon: 'none' });
  } finally {
    acting.value = '';
  }
}

async function load(): Promise<void> {
  if (!ensureStaffSession()) {
    return;
  }
  loading.value = true;
  error.value = '';
  try {
    const [me, list, gapInvites] = await Promise.all([
      fetchStaffMe(),
      fetchTasks(undefined, dayScope.value),
      fetchGapInvites().catch(() => ({ items: [] as GapInviteItem[] })),
    ]);
    profile.value = me;
    tasks.value = list.items;
    counts.value = list.counts;
    invites.value = gapInvites.items.filter((item) => item.status === 'SENT' && !item.expired);
  } catch (err) {
    error.value = (err as Error).message || '加载失败，请重试';
    if (error.value.includes('未找到你的员工档案') || error.value.includes('登录')) {
      uni.removeStorageSync('sh_staff_token');
      uni.redirectTo({ url: '/staff/pages/bind/index' });
    }
  } finally {
    loading.value = false;
  }
}

/** 补位邀请：接受后生成任务（缺口即时 −1），拒绝回到候选池 */
async function onRespondInvite(invite: GapInviteItem, action: 'ACCEPT' | 'DECLINE'): Promise<void> {
  if (action === 'DECLINE') {
    uni.showModal({
      title: '不接这场补位',
      editable: true,
      placeholderText: '请写明原因（不少于 2 个字），门店据此改派',
      success: async (result) => {
        if (!result.confirm) {
          return;
        }
        const reason = (result.content ?? '').trim();
        if (reason.length < 2) {
          uni.showToast({ title: '请填写原因', icon: 'none' });
          return;
        }
        await submitInvite(invite, 'DECLINE', reason);
      },
    });
    return;
  }
  await submitInvite(invite, 'ACCEPT');
}

async function submitInvite(
  invite: GapInviteItem,
  action: 'ACCEPT' | 'DECLINE',
  reason?: string,
): Promise<void> {
  acting.value = invite.inviteId;
  try {
    await respondGapInvite(invite.inviteId, action, reason);
    uni.showToast({ title: action === 'ACCEPT' ? '已接单，记得按时到场' : '已回复门店', icon: 'none' });
    await load();
  } catch (err) {
    uni.showToast({ title: (err as Error).message, icon: 'none' });
  } finally {
    acting.value = '';
  }
}

async function switchDay(scope: 'today' | 'tomorrow'): Promise<void> {
  if (dayScope.value === scope) {
    return;
  }
  dayScope.value = scope;
  await load();
}

async function onAccept(task: StaffTask): Promise<void> {
  acting.value = task.id;
  try {
    await acceptTask(task.id);
    uni.showToast({ title: '已接单', icon: 'none' });
    await load();
  } catch (err) {
    const message = (err as Error).message;
    if (message.includes('冲突') || message.includes('已有其他任务')) {
      uni.showModal({
        title: '时间冲突',
        content: `${message}。仍要接单将提交店长确认，确认前任务不会被派给他人。`,
        confirmText: '提交确认',
        success: async (result) => {
          if (!result.confirm) {
            return;
          }
          try {
            await acceptTask(task.id, true);
            uni.showToast({ title: '已提交，等待店长确认', icon: 'none' });
            await load();
          } catch (inner) {
            uni.showToast({ title: (inner as Error).message, icon: 'none' });
          }
        },
      });
    } else {
      uni.showToast({ title: message, icon: 'none' });
    }
  } finally {
    acting.value = '';
  }
}

async function onComplete(task: StaffTask): Promise<void> {
  acting.value = task.id;
  try {
    await completeTask(task.id);
    uni.showToast({ title: '已完成，收入已记录', icon: 'none' });
    await load();
  } catch (err) {
    uni.showToast({ title: (err as Error).message, icon: 'none' });
  } finally {
    acting.value = '';
  }
}

function openTask(task: StaffTask): void {
  uni.navigateTo({ url: `/staff/pages/task/index?id=${task.id}` });
}

function goSchedule(): void {
  uni.reLaunch({ url: '/staff/pages/schedule/index' });
}

function goSettlement(): void {
  uni.navigateTo({ url: '/staff/pages/settlement/index' });
}

function goCheckin(): void {
  uni.reLaunch({ url: '/staff/pages/checkin/index' });
}

function switchToPlayer(): void {
  uni.switchTab({ url: '/pages/profile/index' });
}

function goBind(): void {
  uni.navigateTo({ url: '/staff/pages/bind/index' });
}

onShow(() => {
  void load();
});
</script>

<template>
  <view class="st-page">
    <view class="st-nav">
      <view>
        <view class="st-nav__title">{{ profile?.shopName || '员工工作台' }}</view>
        <view class="st-nav__sub">
          {{ profile ? `${profile.name} · ${profile.roleLabel}` : '加载中…' }}
        </view>
      </view>
      <view class="st-nav__actions">
        <text class="st-link" @tap="goSchedule">场次</text>
        <text class="st-link" @tap="goSettlement">结算单</text>
        <text class="st-link" @tap="goBind">切换/绑定</text>
      </view>
    </view>

    <view class="st-body">
      <view class="st-chips">
        <view class="st-chip" :class="{ 'st-chip--on': dayScope === 'today' }" @tap="switchDay('today')">
          今日
        </view>
        <view class="st-chip" :class="{ 'st-chip--on': dayScope === 'tomorrow' }" @tap="switchDay('tomorrow')">
          明日
        </view>
      </view>

      <view v-if="error" class="st-error">{{ error }} <text class="st-link" @tap="load">重试</text></view>

      <view v-if="loading" class="st-empty">正在加载今日任务…</view>

      <template v-else-if="!error">
        <view v-if="invites.length" class="invite-block">
          <view class="invite-block__title">补位邀请 · {{ invites.length }}</view>
          <view v-for="invite in invites" :key="invite.inviteId" class="invite-card">
            <view class="invite-card__main">
              <view class="invite-card__head">
                <text class="invite-card__time">{{ clockOf(invite.callTime) }}</text>
                <text class="invite-card__call">到场</text>
                <text class="st-tag st-tag--open">{{ invite.roleLabel }}</text>
              </view>
              <view class="task-card__theme">{{ invite.themeName }}</view>
              <view class="task-card__meta">
                {{ invite.roomName }} · {{ formatTime(invite.startAt).slice(6) }} 开演 · 补位
              </view>
            </view>
            <view class="invite-card__action">
              <view
                class="st-btn st-btn--sm"
                :class="{ 'is-busy': acting === invite.inviteId }"
                @tap="onRespondInvite(invite, 'ACCEPT')"
              >
                接受
              </view>
              <view
                class="st-btn st-btn--sm st-btn--ghost"
                :class="{ 'is-busy': acting === invite.inviteId }"
                @tap="onRespondInvite(invite, 'DECLINE')"
              >
                拒绝
              </view>
            </view>
          </view>
          <view class="st-muted invite-block__tip">接受即生成任务并计入出勤信用；拒绝请写明原因</view>
        </view>

        <view v-if="!visibleTasks.length" class="st-empty">
          <view>{{ dayScope === 'today' ? '今天' : '明天' }}没有派给你的任务</view>
          <view v-if="counts.shopOpen > 0" class="st-muted">
            店内还有 {{ counts.shopOpen }} 场在等人，前台或店长可安排
          </view>
          <view class="st-btn st-btn--ghost" @tap="switchDay(dayScope === 'today' ? 'tomorrow' : 'today')">
            查看{{ dayScope === 'today' ? '明日' : '今日' }}的任务
          </view>
        </view>

        <view
          v-for="task in activeTasks"
          :key="task.id"
          class="task-card"
          :class="task.conflictHold === 'PENDING' ? 'task-card--hold' : `task-card--${task.status.toLowerCase()}`"
          @tap="openTask(task)"
        >
          <view class="task-card__bar" />
          <view class="task-card__main">
            <view class="task-card__head">
              <text class="task-card__time">{{ clockOf(task.callTime) }}</text>
              <text class="task-card__call">到场</text>
              <text class="st-tag" :class="`st-tag--${tagOf(task)}`">
                {{ labelOf(task) }}
              </text>
            </view>
            <view class="task-card__theme">{{ task.themeName }}</view>
            <view class="task-card__meta">
              {{ task.roleType }} · {{ task.roomName }} · {{ formatTime(task.startAt).slice(6) }} 开演
            </view>
            <view v-if="task.conflictHold === 'PENDING'" class="st-muted">已提交店长确认，确认前不会被抢</view>
            <view v-else-if="task.status === 'PENDING_REASSIGN'" class="st-muted">已提交店长重新安排</view>
          </view>
          <view class="task-card__action" @tap.stop>
            <view
              v-if="task.conflictHold === 'PENDING'"
              class="st-btn st-btn--sm st-btn--ghost"
              :class="{ 'is-busy': acting === task.id }"
              @tap="onCancelHold(task)"
            >
              撤销
            </view>
            <view
              v-else-if="task.status === 'OPEN'"
              class="st-btn st-btn--sm"
              :class="{ 'is-busy': acting === task.id }"
              @tap="onAccept(task)"
            >
              接单
            </view>
            <view
              v-else-if="task.status === 'ACCEPTED'"
              class="st-btn st-btn--sm"
              @tap="goCheckin"
            >
              打卡
            </view>
            <view
              v-else-if="task.status === 'CHECKED_IN'"
              class="st-btn st-btn--sm"
              @tap="onComplete(task)"
            >
              完成
            </view>
            <text v-else class="st-muted">只读</text>
          </view>
        </view>

        <view v-if="doneTasks.length" class="done-block">
          <view class="done-block__title">已完成（{{ doneTasks.length }}）</view>
          <view v-for="task in doneTasks" :key="task.id" class="st-row" @tap="openTask(task)">
            <view>
              <view>{{ formatTime(task.startAt) }} · {{ task.themeName }}</view>
              <view class="st-muted">{{ task.roleType }} · {{ task.roomName }} · ¥{{ yuan(task.feeAmount) }}</view>
            </view>
            <text class="st-tag st-tag--done">已完成</text>
          </view>
        </view>
      </template>
    </view>

    <text class="st-link back-player" @tap="switchToPlayer">返回玩家版 ›</text>
    <StaffTabbar active="home" />
  </view>
</template>

<style lang="scss" scoped>
@import '../../styles/staff.scss';

.st-nav__actions {
  display: flex;
  align-items: center;
  gap: 24rpx;
}

.task-card {
  display: flex;
  align-items: stretch;
  border: 1rpx solid $m-line;
  border-radius: 22rpx;
  background: $m-card;
  margin-bottom: 16rpx;
  overflow: hidden;
  min-height: 184rpx;
}

.task-card__bar {
  width: 8rpx;
  background: $m-line;
}

.task-card--open .task-card__bar {
  background: #7fc4ff;
}

.task-card--accepted .task-card__bar {
  background: $m-brand;
}

.task-card--checked_in .task-card__bar {
  background: #ffcf6b;
}

.task-card--pending_reassign .task-card__bar {
  background: repeating-linear-gradient(180deg, #ff8a80 0 8rpx, transparent 8rpx 14rpx);
}

.task-card--hold .task-card__bar {
  background: repeating-linear-gradient(180deg, #ffcf6b 0 8rpx, transparent 8rpx 14rpx);
}

.task-card__main {
  flex: 1;
  padding: 20rpx 18rpx;
}

.task-card__head {
  display: flex;
  align-items: center;
  gap: 14rpx;
}

.task-card__time {
  color: $m-ink;
  font-size: 32rpx;
  font-weight: 650;
}

.task-card__call {
  color: $m-muted;
  font-size: 24rpx;
  margin-left: -6rpx;
}

.task-card__theme {
  margin-top: 8rpx;
  color: $m-ink;
  font-size: 27rpx;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.task-card__meta {
  margin-top: 4rpx;
  color: $m-muted;
  font-size: 24rpx;
}

.task-card__action {
  width: 150rpx;
  display: flex;
  align-items: center;
  justify-content: center;
  padding-right: 16rpx;
}

.done-block {
  margin-top: 20rpx;
  border: 1rpx solid $m-line;
  border-radius: 20rpx;
  overflow: hidden;
  background: $m-card;
}

.invite-block {
  margin-bottom: 18rpx;
  padding: 18rpx 18rpx 10rpx;
  border: 1rpx solid rgba(255, 207, 107, 0.45);
  border-radius: 22rpx;
  background: rgba(255, 207, 107, 0.08);
}

.invite-block__title {
  color: $m-ink;
  font-size: 24rpx;
  font-weight: 650;
  margin-bottom: 8rpx;
}

.invite-block__tip {
  padding-top: 6rpx;
}

.invite-card {
  display: flex;
  align-items: center;
  gap: 10rpx;
  padding: 14rpx 0;
  border-top: 1rpx dashed rgba(255, 207, 107, 0.35);
}

.invite-card__main {
  flex: 1;
  min-width: 0;
}

.invite-card__head {
  display: flex;
  align-items: center;
  gap: 12rpx;
}

.invite-card__time {
  color: $m-ink;
  font-size: 30rpx;
  font-weight: 650;
}

.invite-card__call {
  color: $m-muted;
  font-size: 19rpx;
  margin-left: -4rpx;
}

.invite-card__action {
  display: flex;
  gap: 12rpx;
}

.done-block__title {
  padding: 20rpx 24rpx 8rpx;
  color: $m-muted;
  font-size: 24rpx;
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

/* 320 窄屏：正文/辅助不小于 26rpx（≈11.1px） */
@media screen and (max-width: 350px) {
  .task-card__call,
  .task-card__meta,
  .done-block__title {
    font-size: 26rpx;
  }

  .task-card__time {
    font-size: 34rpx;
  }

  .task-card__theme {
    font-size: 28rpx;
  }
}
</style>
