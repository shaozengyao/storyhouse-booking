<script setup lang="ts">
import { computed, ref } from 'vue';
import { onLoad } from '@dcloudio/uni-app';
import {
  acceptTask,
  appendTimeLog,
  cancelTaskHold,
  completeTask,
  ensureStaffSession,
  fetchTaskDetail,
  fetchTimeline,
  formatTime,
  rejectTask,
  TIME_EVENT_LABEL,
  yuan,
  type StaffTask,
  type TaskTimeEvent,
  type TimelineResult,
} from '@/utils/staff-api';
import { clockOf, timelineOf } from '@/utils/staff-p0';

const task = ref<StaffTask | null>(null);
const timeline = ref<TimelineResult | null>(null);
const loading = ref(true);
const error = ref('');
const sheetOpen = ref(false);
const reason = ref('TEMPORARY');
const remark = ref('');
const submitting = ref(false);
const acting = ref('');

const REASONS = [
  { key: 'TEMPORARY', label: '临时有事' },
  { key: 'UNFAMILIAR', label: '角色不熟' },
  { key: 'SICK', label: '身体不适' },
  { key: 'TIME_CONFLICT', label: '时间冲突' },
  { key: 'OTHER', label: '其他' },
];

const STATUS_LABEL: Record<string, string> = {
  OPEN: '待接单',
  ACCEPTED: '已接单',
  CHECKED_IN: '已到岗',
  DONE: '已完成',
  PENDING_REASSIGN: '待改派',
  ABSENT: '缺岗',
  CANCELLED: '已取消',
};

const canReject = computed(() => reason.value !== 'OTHER' || remark.value.trim().length >= 5);
const isHeld = computed(() => task.value?.conflictHold === 'PENDING');
const statusLabel = computed(() =>
  isHeld.value ? '待店长确认' : task.value ? STATUS_LABEL[task.value.status] : '',
);
const scene = computed(() => timeline.value?.task ?? null);
const steps = computed(() => (scene.value ? timelineOf(scene.value) : []));
const canShift = computed(() => task.value?.status === 'ACCEPTED' && !isHeld.value);

async function onCancelHold(): Promise<void> {
  if (!task.value) {
    return;
  }
  try {
    await cancelTaskHold(task.value.id);
    uni.showToast({ title: '已撤销待确认', icon: 'none' });
    await load(task.value.id);
  } catch (err) {
    uni.showToast({ title: (err as Error).message, icon: 'none' });
  }
}

async function load(id: string): Promise<void> {
  loading.value = true;
  error.value = '';
  try {
    const [detail, logs] = await Promise.all([fetchTaskDetail(id), fetchTimeline(id)]);
    task.value = detail;
    timeline.value = logs;
  } catch (err) {
    error.value = (err as Error).message || '任务加载失败';
  } finally {
    loading.value = false;
  }
}

async function onEvent(event: TaskTimeEvent, label: string): Promise<void> {
  if (!task.value || acting.value) {
    return;
  }
  acting.value = event;
  try {
    const result = await appendTimeLog(task.value.id, event);
    uni.showToast({
      title: result.idempotent ? `${label}已记录` : `已记录${label}`,
      icon: 'none',
    });
    await load(task.value.id);
  } catch (err) {
    uni.showToast({ title: (err as Error).message, icon: 'none' });
  } finally {
    acting.value = '';
  }
}

function confirmReject(): void {
  if (!canReject.value || !task.value) {
    return;
  }
  submitting.value = true;
  rejectTask(task.value.id, reason.value, remark.value.trim() || undefined)
    .then(() => {
      sheetOpen.value = false;
      uni.showToast({ title: '已拒单，店长会重新安排', icon: 'none' });
      void load(task.value!.id);
    })
    .catch((err) => uni.showToast({ title: (err as Error).message, icon: 'none' }))
    .finally(() => {
      submitting.value = false;
    });
}

async function onAccept(): Promise<void> {
  if (!task.value) {
    return;
  }
  try {
    await acceptTask(task.value.id);
    uni.showToast({ title: '已接单', icon: 'none' });
    await load(task.value.id);
  } catch (err) {
    const message = (err as Error).message;
    if (message.includes('冲突')) {
      uni.showModal({
        title: '时间冲突',
        content: `${message}。仍要接单将提交店长确认。`,
        confirmText: '提交确认',
        success: async (result) => {
          if (!result.confirm || !task.value) {
            return;
          }
          try {
            await acceptTask(task.value.id, true);
            uni.showToast({ title: '已提交，等待店长确认', icon: 'none' });
            await load(task.value.id);
          } catch (inner) {
            uni.showToast({ title: (inner as Error).message, icon: 'none' });
          }
        },
      });
    } else {
      uni.showToast({ title: message, icon: 'none' });
    }
  }
}

async function onComplete(): Promise<void> {
  if (!task.value) {
    return;
  }
  try {
    await completeTask(task.value.id);
    uni.showToast({ title: '已完成', icon: 'none' });
    await load(task.value.id);
  } catch (err) {
    uni.showToast({ title: (err as Error).message, icon: 'none' });
  }
}

function goCheckin(): void {
  uni.reLaunch({ url: '/staff/pages/checkin/index' });
}

function goLeave(): void {
  uni.reLaunch({ url: '/staff/pages/leave/index' });
}

function goIncome(): void {
  uni.reLaunch({ url: '/staff/pages/income/index' });
}

function goShift(): void {
  if (!task.value) {
    return;
  }
  uni.navigateTo({ url: `/staff/pages/shift/index?taskId=${task.value.id}` });
}

function goSettlement(): void {
  uni.navigateTo({ url: '/staff/pages/settlement/index' });
}

function back(): void {
  uni.reLaunch({ url: '/staff/pages/home/index' });
}

onLoad((options) => {
  if (!ensureStaffSession()) {
    return;
  }
  void load(String(options?.id ?? ''));
});
</script>

<template>
  <view class="st-page">
    <view class="st-nav">
      <view>
        <view class="st-nav__title">任务详情</view>
        <view class="st-nav__sub">只展示场次与角色，不含玩家信息</view>
      </view>
      <text class="st-link" @tap="back">返回</text>
    </view>

    <view class="st-body">
      <view v-if="error" class="st-error">{{ error }}</view>
      <view v-else-if="loading" class="st-empty">正在加载…</view>

      <template v-else-if="task && scene">
        <view class="status-head" :class="isHeld ? 'status-head--pending' : `status-head--${task.status.toLowerCase()}`">
          <view class="status-head__top">
            <view class="status-head__label">{{ statusLabel }}</view>
            <text class="st-muted">{{ formatTime(task.startAt) }}</text>
          </view>
          <view class="status-head__call">
            <text class="call-time">{{ clockOf(scene.callTime) }}</text>
            <view class="call-side">
              <text class="status-head__theme">{{ task.themeName }}</text>
              <text class="st-muted">{{ scene.shopName }} · {{ task.roomName }}</text>
            </view>
          </view>
          <view class="call-note">
            <text>到场时间</text>
            <text v-if="scene.defaultCallTime" class="st-muted">未配置，默认提前 30 分钟</text>
            <text v-else class="st-muted">妆造 {{ scene.makeupMin }} 分钟</text>
          </view>
        </view>

        <view v-if="isHeld" class="st-empty">
          已提交店长确认，确认前任务不会被派给他人；开场前 60 分钟未处理将自动释放。
        </view>

        <view class="st-card">
          <view class="steps">
            <view v-for="step in steps" :key="step.key" class="steps__item">
              <text class="steps__time">{{ step.time }}</text>
              <text class="steps__label">{{ step.label }}</text>
            </view>
          </view>
          <view class="steps__hint">计划时间，仅作引导 · 实际时序以下方时间记录为准</view>
          <view class="st-row">
            <text class="st-label">等戏</text>
            <text>{{ scene.standbyOngoing ? '进行中' : scene.standbyMinutes ? `${scene.standbyMinutes} 分钟` : '无' }}</text>
          </view>
          <view class="st-row"><text class="st-label">角色</text><text>{{ scene.roleLabel }} · {{ task.characterName || '按标准流程' }}</text></view>
          <view class="st-row"><text class="st-label">服装提示</text><text>{{ task.costumeNote || '按店内标准服装' }}</text></view>
          <view class="st-row"><text class="st-label">场地</text><text>{{ task.roomName }}</text></view>
          <view class="st-row"><text class="st-label">本场人数</text><text>{{ task.playerCount ?? 0 }} 人</text></view>
          <view class="st-row"><text class="st-label">注意事项</text><text>{{ task.note || '按标准流程' }}</text></view>
        </view>

        <view class="st-card">
          <view class="fee-head">
            <text>本场结算（预估）</text>
            <text class="fee-total">¥{{ yuan(scene.fee.total) }}</text>
          </view>
          <view class="st-row"><text class="st-label">场费</text><text>¥{{ yuan(scene.fee.base) }}</text></view>
          <view class="st-row"><text class="st-label">妆造</text><text>¥{{ yuan(scene.fee.makeup) }}</text></view>
          <view class="st-row"><text class="st-label">交通</text><text>¥{{ yuan(scene.fee.transport) }}</text></view>
          <view class="st-row">
            <text class="st-label">等戏参考</text>
            <text>¥{{ yuan(scene.fee.waitReference) }} <text class="st-muted">（不计费）</text></text>
          </view>
          <view class="st-muted fee-note">以门店确认为准；场费 + 妆造 + 交通计入合计</view>
        </view>

        <view v-if="timeline?.logs.length" class="st-card">
          <view class="section">时间记录</view>
          <view v-for="log in timeline.logs" :key="log.id" class="log">
            <text class="log__time">{{ clockOf(log.occurredAt) }}</text>
            <text class="log__label">{{ TIME_EVENT_LABEL[log.event] || log.eventLabel }}</text>
            <text v-if="log.note" class="st-muted">{{ log.note }}</text>
          </view>
        </view>

        <view v-if="timeline?.nextActions.length" class="timeline-actions">
          <view
            v-for="action in timeline.nextActions"
            :key="action.event"
            class="st-btn st-btn--sm st-btn--ghost"
            :class="{ 'is-busy': acting === action.event }"
            @tap="onEvent(action.event, action.label)"
          >
            {{ action.label }}
          </view>
        </view>

        <view v-if="task.status === 'PENDING_REASSIGN'" class="st-empty">
          已提交店长重新安排，新任务会出现在工作台
        </view>

        <view class="actions">
          <template v-if="isHeld">
            <view class="st-btn st-btn--ghost" @tap="onCancelHold">撤销待确认</view>
          </template>
          <template v-else-if="task.status === 'OPEN'">
            <view class="st-btn" @tap="onAccept">接单</view>
            <view class="st-btn st-btn--ghost" @tap="sheetOpen = true">拒单</view>
          </template>
          <template v-else-if="task.status === 'ACCEPTED'">
            <view class="st-btn" @tap="goCheckin">到场打卡</view>
            <view v-if="canShift" class="st-btn st-btn--ghost" @tap="goShift">找人换班</view>
            <view class="st-btn st-btn--ghost" @tap="goLeave">申请请假</view>
          </template>
          <template v-else-if="task.status === 'CHECKED_IN'">
            <view class="st-btn" @tap="onComplete">完成本场</view>
            <view class="st-btn st-btn--ghost" @tap="goIncome">我的收入</view>
          </template>
          <template v-else-if="task.status === 'DONE'">
            <view class="st-btn" @tap="goSettlement">查看结算单</view>
            <view class="st-btn st-btn--ghost" @tap="goIncome">我的收入</view>
          </template>
        </view>
      </template>
    </view>

    <view v-if="sheetOpen" class="mask" @tap="sheetOpen = false">
      <view class="sheet" @tap.stop>
        <view class="sheet__title">拒单原因</view>
        <view class="sheet__reasons">
          <view
            v-for="item in REASONS"
            :key="item.key"
            class="st-chip"
            :class="{ 'st-chip--on': reason === item.key }"
            @tap="reason = item.key"
          >
            {{ item.label }}
          </view>
        </view>
        <textarea
          v-model="remark"
          class="st-textarea"
          :maxlength="200"
          :placeholder="reason === 'OTHER' ? '请填写至少 5 个字的原因' : '补充说明（可选）'"
        />
        <view class="st-muted">拒单后任务将进入待改派，店长会重新安排。</view>
        <view class="st-btn" :class="{ 'st-disabled': !canReject }" @tap="canReject && confirmReject()">
          确认拒单
        </view>
        <view class="st-btn st-btn--ghost" @tap="sheetOpen = false">取消</view>
      </view>
    </view>
  </view>
</template>

<style lang="scss" scoped>
@import '../../styles/staff.scss';

.status-head {
  padding: 26rpx;
  border-radius: 22rpx;
  border: 1rpx solid $m-line;
  background: $m-card;
  margin-bottom: 16rpx;
}

.status-head__top {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.status-head__label {
  color: $m-brand;
  font-size: 25rpx;
  font-weight: 650;
}

.status-head--pending_reassign .status-head__label {
  color: #ff8a80;
}

.status-head--pending .status-head__label {
  color: #ffcf6b;
}

.status-head__call {
  display: flex;
  align-items: center;
  gap: 18rpx;
  margin-top: 10rpx;
}

.call-time {
  color: $m-ink;
  font-size: 58rpx;
  font-weight: 700;
  line-height: 1;
}

.call-side {
  display: flex;
  flex-direction: column;
  gap: 4rpx;
  min-width: 0;
}

.status-head__theme {
  color: $m-ink;
  font-size: 27rpx;
  font-weight: 600;
}

.call-note {
  display: flex;
  justify-content: space-between;
  margin-top: 12rpx;
  padding-top: 12rpx;
  border-top: 1rpx solid $m-line2;
  color: $m-ink2;
  font-size: 22rpx;
}

.steps {
  display: flex;
  justify-content: space-between;
  padding: 20rpx 10rpx;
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
  color: $m-ink;
  font-size: 26rpx;
  font-weight: 600;
}

.steps__label {
  color: $m-muted;
  font-size: 19rpx;
}

.steps__hint {
  padding: 0 22rpx 16rpx;
  color: $m-faint;
  font-size: 19rpx;
}

.fee-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 20rpx 22rpx 8rpx;
  color: $m-ink2;
  font-size: 23rpx;
}

.fee-total {
  color: $m-ink;
  font-size: 30rpx;
  font-weight: 700;
}

.fee-note {
  padding: 12rpx 22rpx 18rpx;
}

.section {
  padding: 20rpx 22rpx 4rpx;
  color: $m-muted;
  font-size: 21rpx;
}

.log {
  display: flex;
  align-items: center;
  gap: 18rpx;
  padding: 12rpx 22rpx;
  font-size: 23rpx;
  color: $m-ink2;
}

.log__time {
  color: $m-muted;
  font-variant-numeric: tabular-nums;
}

.log__label {
  color: $m-ink;
}

.timeline-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 12rpx;
  margin: 16rpx 0;
}

.timeline-actions .st-btn--sm {
  flex: 1 0 40%;
}

.actions {
  margin-top: 18rpx;
}

.st-disabled {
  opacity: 0.45;
}

.mask {
  position: fixed;
  inset: 0;
  background: rgba(0, 0, 0, 0.6);
  z-index: 40;
  display: flex;
  align-items: flex-end;
}

.sheet {
  width: 100%;
  max-height: 80vh;
  overflow-y: auto;
  background: $m-card;
  border-radius: 28rpx 28rpx 0 0;
  padding: 28rpx 26rpx calc(28rpx + env(safe-area-inset-bottom));
  box-sizing: border-box;
}

.sheet__title {
  color: $m-ink;
  font-size: 30rpx;
  font-weight: 650;
  margin-bottom: 18rpx;
}

.sheet__reasons {
  display: flex;
  flex-wrap: wrap;
  gap: 14rpx;
  margin-bottom: 18rpx;
}

.is-busy {
  opacity: 0.5;
}
</style>
