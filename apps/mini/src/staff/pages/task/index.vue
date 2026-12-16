<script setup lang="ts">
import { computed, ref } from 'vue';
import { onLoad } from '@dcloudio/uni-app';
import {
  acceptTask,
  cancelTaskHold,
  completeTask,
  ensureStaffSession,
  fetchTaskDetail,
  formatTime,
  rejectTask,
  yuan,
  type StaffTask,
} from '@/utils/staff-api';

const task = ref<StaffTask | null>(null);
const loading = ref(true);
const error = ref('');
const sheetOpen = ref(false);
const reason = ref('TEMPORARY');
const remark = ref('');
const submitting = ref(false);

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
    task.value = await fetchTaskDetail(id);
  } catch (err) {
    error.value = (err as Error).message || '任务加载失败';
  } finally {
    loading.value = false;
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

      <template v-else-if="task">
        <view class="status-head" :class="isHeld ? 'status-head--pending' : `status-head--${task.status.toLowerCase()}`">
          <view class="status-head__label">{{ statusLabel }}</view>
          <view class="status-head__time">{{ formatTime(task.startAt) }} - {{ formatTime(task.endAt).slice(6) }}</view>
          <view class="status-head__theme">{{ task.themeName }}</view>
        </view>

        <view v-if="isHeld" class="st-empty">
          已提交店长确认，确认前任务不会被派给他人；开场前 60 分钟未处理将自动释放。
        </view>

        <view class="st-card">
          <view class="st-row"><text class="st-label">角色</text><text>{{ task.roleType }} · {{ task.characterName || '按标准流程' }}</text></view>
          <view class="st-row"><text class="st-label">场地</text><text>{{ task.roomName }}</text></view>
          <view class="st-row"><text class="st-label">本场人数</text><text>{{ task.playerCount ?? 0 }} 人</text></view>
          <view class="st-row"><text class="st-label">本场费用</text><text>¥{{ yuan(task.feeAmount) }}</text></view>
          <view class="st-row"><text class="st-label">注意事项</text><text>{{ task.note || '按标准流程' }}</text></view>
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
            <view class="st-btn st-btn--ghost" @tap="goLeave">申请请假</view>
          </template>
          <template v-else-if="task.status === 'CHECKED_IN'">
            <view class="st-btn" @tap="onComplete">完成本场</view>
          </template>
          <template v-else-if="task.status === 'DONE'">
            <view class="st-btn" @tap="goIncome">查看我的收入</view>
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
        <view class="st-btn" :class="{ 'is-disabled': !canReject }" @tap="canReject && confirmReject()">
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
  padding: 30rpx 26rpx;
  border-radius: 24rpx;
  border: 1rpx solid $m-line;
  background: $m-card;
  margin-bottom: 18rpx;
}

.status-head__label {
  color: $m-brand;
  font-size: 30rpx;
  font-weight: 650;
}

.status-head--pending_reassign .status-head__label {
  color: #ff8a80;
}

.status-head--pending .status-head__label {
  color: #ffcf6b;
}

.status-head__time {
  margin-top: 8rpx;
  color: $m-ink;
  font-size: 26rpx;
}

.status-head__theme {
  margin-top: 6rpx;
  color: $m-muted;
  font-size: 24rpx;
}

.actions {
  margin-top: 24rpx;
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

.is-disabled {
  opacity: 0.45;
}
</style>
