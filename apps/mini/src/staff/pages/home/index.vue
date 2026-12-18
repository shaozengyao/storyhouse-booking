<script setup lang="ts">
import { computed, ref } from 'vue';
import { onShow } from '@dcloudio/uni-app';
import StaffTabbar from '../../components/staff-tabbar.vue';
import IxCountdown from '@/components/immersive/IxCountdown.vue';
import IxGrain from '@/components/immersive/IxGrain.vue';
import {
  acceptTask,
  cancelTaskHold,
  clearStaffToken,
  completeTask,
  ensureStaffSession,
  fetchAttendance,
  fetchGapInvites,
  fetchStaffMe,
  fetchTasks,
  formatTime,
  respondGapInvite,
  restoreStaffSession,
  type AttendanceMonth,
  type GapInviteItem,
  type StaffProfile,
  type StaffTask,
} from '@/utils/staff-api';
import { clockOf } from '@/utils/staff-p0';
import {
  dutySummary,
  nextCountdown,
  nextTaskOf,
  npcStatusLabel,
  todayStats,
} from '@/utils/staff-npc';

const profile = ref<StaffProfile | null>(null);
const tasks = ref<StaffTask[]>([]);
const invites = ref<GapInviteItem[]>([]);
const attendance = ref<AttendanceMonth | null>(null);
const counts = ref({ pending: 0, accepted: 0, checkedIn: 0, done: 0, reassign: 0, shopOpen: 0 });
const dayScope = ref<'today' | 'tomorrow'>('today');
const loading = ref(true);
const error = ref('');
const acting = ref('');
const now = ref(Date.now());

const ROLE_LABEL: Record<string, string> = {
  DM: 'DM',
  NPC: 'NPC',
  CONTROL: '场控',
  MAKEUP: '妆造',
};

const visibleTasks = computed(() => tasks.value);
const doneTasks = computed(() => tasks.value.filter((item) => item.status === 'DONE'));
const activeTasks = computed(() => tasks.value.filter((item) => item.status !== 'DONE'));
const stats = computed(() => todayStats(tasks.value));
const nextTask = computed(() => nextTaskOf(tasks.value, now.value));
const countdown = computed(() =>
  nextTask.value
    ? nextCountdown(nextTask.value, now.value)
    : { label: '', value: '', target: '' },
);
const todayKey = computed(() => {
  const date = new Date(now.value);
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
});
const duty = computed(() => dutySummary(attendance.value?.items ?? [], todayKey.value));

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

function primaryLabel(task: StaffTask): string {
  if (task.conflictHold === 'PENDING') {
    return '撤销待确认';
  }
  switch (task.status) {
    case 'OPEN':
      return '接单';
    case 'ACCEPTED':
      return '到场打卡';
    case 'CHECKED_IN':
      return '完成本场';
    case 'DONE':
      return '查看结算';
    case 'PENDING_REASSIGN':
      return '查看进度';
    case 'ABSENT':
      return '联系店长';
    default:
      return '查看任务';
  }
}

async function load(retried = false): Promise<void> {
  // 新会话/令牌丢失：先用玩家身份静默换回员工令牌，不再直接弹回绑定页
  await restoreStaffSession();
  if (!ensureStaffSession()) {
    return;
  }
  loading.value = true;
  error.value = '';
  now.value = Date.now();
  try {
    const [me, list, gapInvites, attendanceMonth] = await Promise.all([
      fetchStaffMe(),
      fetchTasks(undefined, dayScope.value),
      fetchGapInvites().catch(() => ({ items: [] as GapInviteItem[] })),
      fetchAttendance().catch(() => null),
    ]);
    profile.value = me;
    tasks.value = list.items;
    counts.value = list.counts;
    invites.value = gapInvites.items.filter((item) => item.status === 'SENT' && !item.expired);
    attendance.value = attendanceMonth;
  } catch (err) {
    const message = (err as Error).message || '加载失败，请重试';
    // 员工令牌过期：静默换回后重试一次，避免用户被弹回绑定页
    if (!retried && message.includes('登录状态已失效')) {
      clearStaffToken();
      if (await restoreStaffSession()) {
        await load(true);
        return;
      }
    }
    error.value = message;
    if (message.includes('未找到你的员工档案') || message.includes('登录')) {
      clearStaffToken();
      uni.redirectTo({ url: '/staff/pages/bind/index' });
    }
  } finally {
    loading.value = false;
  }
}

/** 补位邀请：接受后生成任务；拒绝必须写明原因 */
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

/** 完成本场不可撤销：先写清后果，再交给服务端 */
function onComplete(task: StaffTask): void {
  uni.showModal({
    title: '完成本场',
    content: '完成后本场记为已完成，收入按门店确认结算，不能自行撤销。',
    confirmText: '确认完成',
    success: async (result) => {
      if (!result.confirm) {
        return;
      }
      acting.value = task.id;
      try {
        await completeTask(task.id);
        uni.showToast({ title: `本场已记录 · ¥${(task.feeAmount / 100).toFixed(2)} 以门店确认为准`, icon: 'none' });
        await load();
      } catch (err) {
        uni.showToast({ title: (err as Error).message, icon: 'none' });
      } finally {
        acting.value = '';
      }
    },
  });
}

function onPrimary(task: StaffTask): void {
  if (task.conflictHold === 'PENDING') {
    void onCancelHold(task);
    return;
  }
  switch (task.status) {
    case 'OPEN':
      void onAccept(task);
      return;
    case 'ACCEPTED':
      goCheckin();
      return;
    case 'CHECKED_IN':
      onComplete(task);
      return;
    case 'DONE':
      goSettlement();
      return;
    case 'ABSENT':
      uni.showModal({
        title: '联系店长',
        content: '本场已记为缺岗，请在门店端处理；如有异议请联系店长说明情况。',
        showCancel: false,
      });
      return;
    default:
      openTask(task);
  }
}

function openTask(task: StaffTask): void {
  uni.navigateTo({ url: `/staff/pages/task/index?id=${task.id}` });
}

function goTimeline(): void {
  uni.navigateTo({ url: '/staff/pages/timeline/index' });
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

onShow(() => {
  void load();
});
</script>

<template>
  <view class="np-page">
    <IxGrain :opacity="0.1" />

    <view class="np-nav">
      <view class="np-nav__main">
        <view class="np-eyebrow">
          <text class="np-eyebrow__line" />
          <text>WORKBENCH / 今日工作台</text>
        </view>
        <view class="np-nav__title">{{ profile?.shopName || '员工工作台' }}</view>
        <view class="np-nav__sub">
          {{ profile ? `${profile.name} · ${profile.roleLabel}` : '加载中…' }}
          <text v-if="duty.inAt"> · {{ duty.inAt }} 已到岗</text>
          <text v-else> · 未打卡</text>
        </view>
      </view>
      <view class="np-nav__side">
        <text v-if="duty.outAt">已离场 {{ duty.outAt }}</text>
        <text v-else>今日 {{ stats.total }} 场</text>
      </view>
    </view>

    <view class="np-body">
      <view class="quick-nav">
        <text class="quick-nav__item" @tap="goTimeline">时间轴 ›</text>
        <text class="quick-nav__item" @tap="goSchedule">场次 ›</text>
        <text class="quick-nav__item" @tap="goSettlement">结算单 ›</text>
        <text class="quick-nav__item" @tap="switchToPlayer">玩家版 ›</text>
      </view>

      <view class="np-chips">
        <view class="np-chip" :class="{ 'np-chip--on': dayScope === 'today' }" @tap="switchDay('today')">
          今日
        </view>
        <view class="np-chip" :class="{ 'np-chip--on': dayScope === 'tomorrow' }" @tap="switchDay('tomorrow')">
          明日
        </view>
        <text class="np-sub chips-note">按到场时间排序 · 只显示场次与角色</text>
      </view>

      <view v-if="error" class="np-error">{{ error }} <text class="np-link" @tap="load">重试</text></view>
      <view v-if="loading" class="np-empty">正在加载今日任务…</view>

      <template v-else-if="!error">
        <!-- 首屏：下一场大卡，一眼看到接下来做什么 -->
        <view v-if="nextTask" class="next-block np-rise">
          <view class="next-head">
            <view class="np-eyebrow">
              <text class="np-eyebrow__line" />
              <text>下一场 · NEXT CALL</text>
            </view>
            <view class="next-count">
              <text class="next-count__label">{{ countdown.label }}</text>
              <IxCountdown
                :target="countdown.target"
                mode="phrase"
                class="next-count__value"
              />
            </view>
          </view>

          <view class="np-ticket">
            <view class="np-ticket__main">
              <view class="next-time">
                <text class="np-time-xl">{{ clockOf(nextTask.startAt) }}</text>
                <text class="np-time-label">开演</text>
                <text class="next-call">到场 {{ clockOf(nextTask.callTime || nextTask.startAt) }}</text>
              </view>
              <view class="next-theme">{{ nextTask.themeName }}</view>
              <view class="next-meta">
                {{ nextTask.roomName }}<text v-if="nextTask.playerCount"> · {{ nextTask.playerCount }} 人</text>
              </view>
              <view class="next-role-line">
                <text class="np-paper-kicker">本场角色</text>
                <view class="next-role">
                  <text class="np-role-type">{{ roleOf(nextTask) }}</text>
                  <text class="np-role np-role--paper">{{ nextTask.characterName || '按标准流程' }}</text>
                </view>
              </view>
              <view class="next-stamp">
                <text class="np-stamp np-stamp--paper">{{ npcStatusLabel(nextTask) }}</text>
                <text class="next-note">{{ nextTask.roomName }} · 角色位 {{ roleOf(nextTask) }}</text>
              </view>
            </view>
            <view class="np-notch np-notch--l" />
            <view class="np-notch np-notch--r" />
          </view>

          <view class="next-actions">
            <view
              class="np-btn next-actions__primary"
              :class="{ 'np-btn--disabled': acting === nextTask.id }"
              @tap="onPrimary(nextTask)"
            >
              {{ primaryLabel(nextTask) }}
            </view>
            <view class="np-btn np-btn--ghost next-actions__ghost" @tap="openTask(nextTask)">
              看任务详情
            </view>
          </view>
          <view class="np-micro next-tip">计划时间仅作引导 · 实际以本场为准</view>
        </view>

        <!-- 无任务：明确“今天没有派单”，并给店内余量 -->
        <view v-else class="np-card next-empty np-rise">
          <view class="np-empty next-empty__main">
            <view class="np-eyebrow next-empty__eyebrow">
              <text class="np-eyebrow__line" />
              <text>NO CALL / {{ dayScope === 'today' ? '今日' : '明日' }}</text>
            </view>
            <view class="next-empty__title">
              {{ dayScope === 'today' ? '今天' : '明天' }}没有派给你的任务。
            </view>
            <view v-if="counts.shopOpen > 0" class="np-sub">
              店内还有 {{ counts.shopOpen }} 场在等人，前台或店长可安排。
            </view>
            <view v-else class="np-sub">可以在下方查看时间轴，或联系店长确认排班。</view>
          </view>
          <view class="next-empty__actions">
            <view class="np-btn np-btn--ghost np-btn--sm" @tap="goTimeline">看时间轴</view>
            <view
              class="np-btn np-btn--ghost np-btn--sm"
              @tap="switchDay(dayScope === 'today' ? 'tomorrow' : 'today')"
            >
              看{{ dayScope === 'today' ? '明日' : '今日' }}
            </view>
          </view>
        </view>

        <!-- 补位邀请：接受即生成任务，拒绝需写原因 -->
        <view v-if="invites.length" class="invite-block">
          <view class="section-head">
            <text class="section-head__title">补位邀请 · {{ invites.length }}</text>
            <text class="np-micro">接受即生成任务并计入出勤信用</text>
          </view>
          <view v-for="invite in invites" :key="invite.inviteId" class="invite-row">
            <view class="invite-row__main">
              <view class="invite-row__head">
                <text class="invite-row__time">{{ clockOf(invite.callTime) }}</text>
                <text class="np-micro">到场</text>
                <text class="np-stamp np-stamp--open">{{ invite.roleLabel }}</text>
              </view>
              <view class="np-task-row__title">{{ invite.themeName }}</view>
              <view class="np-task-row__meta">
                {{ invite.roomName }} · {{ formatTime(invite.startAt).slice(6) }} 开演 · 补位
              </view>
            </view>
            <view class="invite-row__actions">
              <view
                class="np-btn np-btn--sm"
                :class="{ 'np-btn--disabled': acting === invite.inviteId }"
                @tap="onRespondInvite(invite, 'ACCEPT')"
              >
                接受
              </view>
              <view
                class="np-btn np-btn--sm np-btn--ghost"
                :class="{ 'np-btn--disabled': acting === invite.inviteId }"
                @tap="onRespondInvite(invite, 'DECLINE')"
              >
                拒绝
              </view>
            </view>
          </view>
        </view>

        <!-- 今日任务：时间 + 主题/角色 + 场地 + 状态 + 唯一主行动 -->
        <view class="today-block">
          <view class="section-head">
            <text class="section-head__title">{{ dayScope === 'today' ? '今日任务' : '明日任务' }}</text>
            <text class="np-micro">
              待接 {{ stats.pending }} · 进行中 {{ stats.active }} · 已完成 {{ stats.done }}
            </text>
          </view>

          <view v-if="!visibleTasks.length" class="np-card np-empty">
            {{ dayScope === 'today' ? '今天' : '明天' }}没有派给你的任务。
          </view>

          <view v-else class="np-card task-list">
            <view
              v-for="task in activeTasks"
              :key="task.id"
              class="np-task-row"
              @tap="openTask(task)"
            >
              <view class="np-task-row__time">{{ clockOf(task.callTime || task.startAt) }}</view>
              <view class="np-task-row__main">
                <view class="np-task-row__title">{{ task.themeName }} · {{ task.characterName || '按标准流程' }}</view>
                <view class="np-task-row__meta">
                  {{ task.roomName }} · {{ roleOf(task) }}<text v-if="task.playerCount"> · {{ task.playerCount }} 人</text> · 到场
                  {{ clockOf(task.callTime || task.startAt) }}
                </view>
              </view>
              <view class="np-task-row__side" @tap.stop>
                <text class="np-stamp" :class="`np-stamp--${stampTone(task)}`">
                  {{ npcStatusLabel(task) }}
                </text>
                <view class="np-btn np-btn--sm np-btn--ghost" @tap="openTask(task)">查看</view>
              </view>
            </view>

            <view v-for="task in doneTasks" :key="task.id" class="np-task-row np-task-row--done" @tap="openTask(task)">
              <view class="np-task-row__time">{{ clockOf(task.callTime || task.startAt) }}</view>
              <view class="np-task-row__main">
                <view class="np-task-row__title">{{ task.themeName }} · {{ task.characterName || '按标准流程' }}</view>
                <view class="np-task-row__meta">
                  {{ task.roomName }} · {{ roleOf(task) }} · 已完成
                </view>
              </view>
              <view class="np-task-row__side">
                <text class="np-stamp np-stamp--done">已完成</text>
              </view>
            </view>
          </view>
        </view>

        <view class="np-micro foot-note">
          今日 {{ stats.total }} 场 · 结算以门店确认为准 · 页面不显示玩家信息
        </view>
      </template>
    </view>

    <StaffTabbar active="home" :task-dot="stats.pending > 0" />
  </view>
</template>

<style lang="scss" scoped>
@import '../../styles/npc.scss';

.quick-nav {
  display: flex;
  flex-wrap: wrap;
  gap: 8rpx 28rpx;
  padding: 4rpx 0 12rpx;
}

.quick-nav__item {
  color: $i-gold;
  font-size: 13px;
  padding: 6rpx 0;
}

/* 320：文字链最小 12px，放不下就 2×2 网格，不做横向滚动 */
@media screen and (max-width: 340px) {
  .quick-nav {
    display: grid;
    grid-template-columns: repeat(2, 1fr);
    gap: 10rpx;
    padding: 2rpx 0 10rpx;
  }

  .quick-nav__item {
    display: flex;
    align-items: center;
    justify-content: space-between;
    min-height: 40px;
    padding: 0 16rpx;
    border: 1rpx solid $n-line;
    border-radius: 4rpx;
    font-size: 12px;
  }
}

.np-chips {
  display: flex;
  align-items: center;
  gap: 16rpx;
  margin-bottom: 18rpx;
}

.chips-note {
  flex: 1;
  text-align: right;
  font-size: 12px;
}

.np-link {
  color: $i-gold;
}

.next-block {
  margin-bottom: 26rpx;
}

.next-head {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 16rpx;
  margin-bottom: 12rpx;
}

.next-count {
  text-align: right;
}

.next-count__label {
  display: block;
  font-size: 12px;
  color: $i-muted;
}

.next-count :deep(.count__value) {
  font-family: $i-mono;
  font-size: 17px;
  font-weight: 700;
  color: $i-amber;
  letter-spacing: 0.02em;
}

.next-time {
  display: flex;
  align-items: baseline;
  gap: 12rpx;
  flex-wrap: wrap;
}

.next-call {
  @include i-mono;
  font-size: 13px;
  color: $i-paper-ink-2;
}

.next-theme {
  @include i-title;
  margin-top: 10rpx;
  font-size: 20px;
  color: $i-paper-ink;
  line-height: 1.2;
}

.next-meta {
  margin-top: 6rpx;
  font-size: 13px;
  color: $i-paper-ink-2;
}

.next-role-line {
  margin-top: 18rpx;
  padding-top: 16rpx;
  border-top: 1rpx dashed rgba(33, 26, 18, 0.4);
}

.next-role-line .np-paper-kicker {
  display: block;
  margin-bottom: 4rpx;
}

.next-role {
  display: flex;
  align-items: baseline;
  gap: 14rpx;
  flex-wrap: wrap;
}

.next-role .np-role-type {
  color: $i-vermilion-deep;
}

.next-role .np-role {
  font-size: 18px;
}

.next-stamp {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16rpx;
  margin-top: 14rpx;
}

.next-note {
  font-size: 12px;
  color: $i-paper-muted;
}

.next-actions {
  display: flex;
  gap: 16rpx;
  margin-top: 16rpx;
}

.next-actions__primary {
  flex: 1.6;
}

.next-actions__ghost {
  flex: 1;
}

/* 只给主按钮补按下态：只动 transform，宽度不跳 */
.next-actions__primary:active {
  transform: translateY(2px);
  box-shadow: 0 4rpx 0 #7a4d10;
}

.next-tip {
  margin-top: 10rpx;
  text-align: center;
}

.next-empty__main {
  padding-bottom: 24rpx;
}

.next-empty__eyebrow {
  justify-content: center;
  margin-bottom: 14rpx;
}

.next-empty__title {
  @include i-title;
  font-size: 19px;
  color: $i-ink;
  margin-bottom: 8rpx;
}

.next-empty__actions {
  display: flex;
  gap: 16rpx;
  padding: 0 24rpx 24rpx;
}

.next-empty__actions .np-btn {
  flex: 1;
}

.section-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12rpx;
  padding: 6rpx 2rpx 12rpx;
}

.section-head__title {
  @include i-title;
  font-size: 16px;
  color: $i-ink;
}

.today-block {
  margin-top: 6rpx;
}

.task-list {
  padding: 0 22rpx;
}

.np-task-row--done {
  opacity: 0.7;
}

.np-task-row__side .np-stamp {
  transform: rotate(-3deg);
}

.invite-block {
  margin-bottom: 24rpx;
  padding: 16rpx 20rpx 4rpx;
  border: 1rpx dashed rgba(240, 166, 60, 0.45);
  border-radius: 6rpx;
  background: rgba(240, 166, 60, 0.06);
}

.invite-row {
  display: flex;
  gap: 16rpx;
  padding: 16rpx 0;
  border-bottom: 1rpx solid $n-line-soft;
  align-items: center;
}

.invite-row:last-child {
  border-bottom: none;
}

.invite-row__main {
  flex: 1;
  min-width: 0;
}

.invite-row__head {
  display: flex;
  align-items: center;
  gap: 10rpx;
}

.invite-row__time {
  @include i-mono;
  font-size: 16px;
  color: $i-ink;
}

.invite-row__actions {
  flex: none;
  display: flex;
  flex-direction: column;
  gap: 10rpx;
}

.foot-note {
  margin: 22rpx 4rpx 10rpx;
  text-align: center;
}
:deep(.st-tabbar__item) {
  font-size: 12px;
}
</style>
