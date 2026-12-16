<script setup lang="ts">
import { ref } from 'vue';
import { onShow } from '@dcloudio/uni-app';
import {
  ATTENDANCE_TYPE_LABEL,
  approveAppeal,
  approveLeave,
  decideShift,
  ensureStaffSession,
  fetchPending,
  fetchShiftInbox,
  formatTime,
  labelOf,
  LEAVE_TYPE_LABEL,
  rejectAppeal,
  rejectLeave,
  type PendingResult,
  type ShiftItem,
} from '@/utils/staff-api';
import { clockOf } from '@/utils/staff-p0';

const tab = ref<'leave' | 'appeal' | 'shift'>('leave');
const data = ref<PendingResult>({ leaves: [], appeals: [] });
const shifts = ref<ShiftItem[]>([]);
const loading = ref(true);
const error = ref('');
const rejecting = ref('');
const reason = ref('');

async function load(): Promise<void> {
  loading.value = true;
  error.value = '';
  try {
    if (tab.value === 'shift') {
      shifts.value = (await fetchShiftInbox()).items;
    } else {
      data.value = await fetchPending(tab.value);
    }
  } catch (err) {
    error.value = (err as Error).message || '待办加载失败';
  } finally {
    loading.value = false;
  }
}

async function onApprove(id: string, kind: 'leave' | 'appeal'): Promise<void> {
  try {
    if (kind === 'leave') {
      await approveLeave(id);
    } else {
      await approveAppeal(id);
    }
    uni.showToast({ title: '已通过', icon: 'none' });
    await load();
  } catch (err) {
    uni.showToast({ title: (err as Error).message, icon: 'none' });
  }
}

async function onReject(id: string, kind: 'leave' | 'appeal'): Promise<void> {
  if (reason.value.trim().length < 5) {
    uni.showToast({ title: '驳回理由至少 5 个字', icon: 'none' });
    return;
  }
  try {
    if (kind === 'leave') {
      await rejectLeave(id, reason.value.trim());
    } else {
      await rejectAppeal(id, reason.value.trim());
    }
    rejecting.value = '';
    reason.value = '';
    uni.showToast({ title: '已驳回', icon: 'none' });
    await load();
  } catch (err) {
    uni.showToast({ title: (err as Error).message, icon: 'none' });
  }
}

async function onDecideShift(item: ShiftItem, action: 'approve' | 'reject'): Promise<void> {
  try {
    await decideShift(item.id, action, {
      note: action === 'reject' ? reason.value.trim() || '该时段已另有人选，请重新发起' : '同意换班',
    });
    rejecting.value = '';
    reason.value = '';
    uni.showToast({ title: action === 'approve' ? '已通过并改派' : '已驳回', icon: 'none' });
    await load();
  } catch (err) {
    uni.showToast({ title: (err as Error).message, icon: 'none' });
  }
}

function switchTab(next: 'leave' | 'appeal' | 'shift'): void {
  tab.value = next;
  rejecting.value = '';
  void load();
}

onShow(() => {
  if (!ensureStaffSession()) {
    return;
  }
  void load();
});
</script>

<template>
  <view class="st-page">
    <view class="st-nav">
      <view>
        <view class="st-nav__title">审批待办</view>
        <view class="st-nav__sub">请假与补卡由店长审批，不能审批本人</view>
      </view>
      <text class="st-link" @tap="load">刷新</text>
    </view>

    <view class="st-body">
      <view class="st-chips">
        <view class="st-chip" :class="{ 'st-chip--on': tab === 'leave' }" @tap="switchTab('leave')">
          请假（{{ data.leaves.length }}）
        </view>
        <view class="st-chip" :class="{ 'st-chip--on': tab === 'appeal' }" @tap="switchTab('appeal')">
          补卡（{{ data.appeals.length }}）
        </view>
        <view class="st-chip" :class="{ 'st-chip--on': tab === 'shift' }" @tap="switchTab('shift')">
          换班（{{ shifts.length }}）
        </view>
      </view>

      <view v-if="error" class="st-error">{{ error }}</view>
      <view v-else-if="loading" class="st-empty">正在加载待办…</view>

      <template v-else>
        <view v-if="tab === 'leave' && !data.leaves.length" class="st-empty">没有待审批的请假</view>
        <view v-if="tab === 'appeal' && !data.appeals.length" class="st-empty">没有待审批的补卡</view>

        <view v-if="tab === 'leave'" class="st-card">
          <view v-for="item in data.leaves" :key="item.id" class="pending">
            <view class="pending__head">
              <text class="pending__name">{{ item.staffName }}</text>
              <text class="st-tag">{{ labelOf(LEAVE_TYPE_LABEL, item.type) }}</text>
            </view>
            <view class="st-muted">{{ formatTime(item.startAt) }} - {{ formatTime(item.endAt).slice(6) }}</view>
            <view class="pending__reason">{{ item.reason }}</view>
            <view v-if="item.conflictCount" class="st-muted">冲突任务 {{ item.conflictCount }} 个，通过后自动转待改派</view>
            <view v-if="item.platformTicketNo" class="st-muted">
              唯一店长本人请假 · 待平台确认 {{ item.platformTicketNo }}
            </view>
            <view v-else class="pending__actions">
              <view class="st-btn st-btn--sm" @tap="onApprove(item.id, 'leave')">通过</view>
              <view class="st-btn st-btn--sm st-btn--danger" @tap="rejecting = rejecting === item.id ? '' : item.id">驳回</view>
            </view>
            <view v-if="!item.platformTicketNo && rejecting === item.id" class="pending__reject">
              <textarea v-model="reason" class="st-textarea" :maxlength="200" placeholder="驳回理由（至少 5 个字）" />
              <view class="st-btn st-btn--sm" @tap="onReject(item.id, 'leave')">确认驳回</view>
            </view>
          </view>
        </view>

        <view v-if="tab === 'appeal'" class="st-card">
          <view v-for="item in data.appeals" :key="item.id" class="pending">
            <view class="pending__head">
              <text class="pending__name">{{ item.staffName }}</text>
              <text class="st-tag">{{ labelOf(ATTENDANCE_TYPE_LABEL, item.type) }}</text>
            </view>
            <view class="st-muted">{{ item.date }} · 申请补 {{ formatTime(item.targetAt).slice(6) }}</view>
            <view class="pending__reason">{{ item.reason }}</view>
            <view class="pending__actions">
              <view class="st-btn st-btn--sm" @tap="onApprove(item.id, 'appeal')">通过</view>
              <view class="st-btn st-btn--sm st-btn--danger" @tap="rejecting = rejecting === item.id ? '' : item.id">驳回</view>
            </view>
            <view v-if="rejecting === item.id" class="pending__reject">
              <textarea v-model="reason" class="st-textarea" :maxlength="200" placeholder="驳回理由（至少 5 个字）" />
              <view class="st-btn st-btn--sm" @tap="onReject(item.id, 'appeal')">确认驳回</view>
            </view>
          </view>
        </view>
        <view v-if="tab === 'shift' && !shifts.length" class="st-empty">没有待审批的换班</view>

        <view v-if="tab === 'shift'" class="st-card">
          <view v-for="item in shifts" :key="item.id" class="pending">
            <view class="pending__head">
              <text class="pending__name">{{ item.fromName }} → {{ item.toName || '待指定' }}</text>
              <text class="st-tag st-tag--pending">{{ item.statusLabel }}</text>
            </view>
            <view class="st-muted">
              {{ item.themeName }} · {{ item.startAt.slice(5, 10) }} 到场 {{ clockOf(item.callTime) }}
            </view>
            <view class="pending__reason">原因：{{ item.reasonLabel }}{{ item.note ? ` · ${item.note}` : '' }}</view>
            <view class="pending__actions">
              <view class="st-btn st-btn--sm" @tap="onDecideShift(item, 'approve')">通过并改派</view>
              <view class="st-btn st-btn--sm st-btn--danger" @tap="rejecting = rejecting === item.id ? '' : item.id">驳回</view>
            </view>
            <view v-if="rejecting === item.id" class="pending__reject">
              <textarea v-model="reason" class="st-textarea" :maxlength="200" placeholder="驳回理由（至少 5 个字）" />
              <view class="st-btn st-btn--sm" @tap="onDecideShift(item, 'reject')">确认驳回</view>
            </view>
          </view>
        </view>
      </template>
    </view>
  </view>
</template>

<style lang="scss" scoped>
@import '../../styles/staff.scss';

.pending {
  padding: 24rpx;
  border-bottom: 1rpx solid $m-line2;
}

.pending:last-child {
  border-bottom: none;
}

.pending__head {
  display: flex;
  align-items: center;
  gap: 12rpx;
  margin-bottom: 6rpx;
}

.pending__name {
  color: $m-ink;
  font-size: 26rpx;
  font-weight: 600;
}

.pending__reason {
  margin: 8rpx 0;
  color: $m-ink2;
  font-size: 24rpx;
}

.pending__actions {
  display: flex;
  gap: 14rpx;
  margin-top: 10rpx;
}

.pending__reject {
  margin-top: 12rpx;
}
</style>
