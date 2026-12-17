<script setup lang="ts">
import { computed, ref } from 'vue';
import { onLoad, onShow } from '@dcloudio/uni-app';
import StaffTabbar from '../../components/staff-tabbar.vue';
import {
  cancelShift,
  createShiftRequest,
  decideShift,
  ensureStaffSession,
  fetchShiftCandidates,
  fetchShiftInbox,
  fetchShifts,
  fetchStaffMe,
  respondShift,
  SHIFT_REASON_LABEL,
  SHIFT_STATUS_LABEL,
  type ShiftCandidates,
  type ShiftItem,
  type StaffProfile,
} from '@/utils/staff-api';
import { clockOf } from '@/utils/staff-p0';

const tab = ref<'form' | 'mine' | 'inbox'>('form');
const profile = ref<StaffProfile | null>(null);
const candidates = ref<ShiftCandidates>({ tasks: [], staff: [] });
const selectedTask = ref('');
const targetStaff = ref('');
const reason = ref('TEMPORARY');
const note = ref('');
const mine = ref<ShiftItem[]>([]);
const inbox = ref<ShiftItem[]>([]);
const loading = ref(false);
const submitting = ref(false);
const error = ref('');
const presetTaskId = ref('');

const REASONS = ['TEMPORARY', 'SICK', 'TRANSPORT', 'OTHER'];

const taskOptions = computed(() => candidates.value.tasks);
const task = computed(() => taskOptions.value.find((item) => item.taskId === selectedTask.value));
const canSubmit = computed(() => !!selectedTask.value && !submitting.value);

async function loadForm(): Promise<void> {
  const result = await fetchShiftCandidates(selectedTask.value || undefined);
  candidates.value = result;
  if (presetTaskId.value) {
    const exists = result.tasks.some((item) => item.taskId === presetTaskId.value);
    if (exists) {
      selectedTask.value = presetTaskId.value;
      presetTaskId.value = '';
      const detail = await fetchShiftCandidates(selectedTask.value);
      candidates.value = { ...detail, tasks: result.tasks };
    }
  }
}

async function pickTask(taskId: string): Promise<void> {
  if (selectedTask.value === taskId) {
    return;
  }
  selectedTask.value = taskId;
  targetStaff.value = '';
  error.value = '';
  try {
    const detail = await fetchShiftCandidates(taskId);
    candidates.value = { tasks: candidates.value.tasks, staff: detail.staff, task: detail.task };
  } catch (err) {
    error.value = (err as Error).message;
  }
}

async function load(): Promise<void> {
  if (!ensureStaffSession()) {
    return;
  }
  loading.value = true;
  error.value = '';
  try {
    if (!profile.value) {
      profile.value = await fetchStaffMe();
    }
    if (tab.value === 'form') {
      await loadForm();
    } else if (tab.value === 'mine') {
      mine.value = (await fetchShifts()).items;
    } else {
      inbox.value = (await fetchShiftInbox()).items;
    }
  } catch (err) {
    error.value = (err as Error).message || '加载失败';
  } finally {
    loading.value = false;
  }
}

function switchTab(next: 'form' | 'mine' | 'inbox'): void {
  tab.value = next;
  error.value = '';
  void load();
}

async function submit(): Promise<void> {
  if (!selectedTask.value || submitting.value) {
    return;
  }
  submitting.value = true;
  error.value = '';
  try {
    await createShiftRequest(selectedTask.value, {
      reason: reason.value,
      note: note.value.trim() || undefined,
      toStaffId: targetStaff.value ? Number(targetStaff.value) : undefined,
    });
    uni.showToast({ title: '已提交，等待确认', icon: 'none' });
    note.value = '';
    targetStaff.value = '';
    selectedTask.value = '';
    tab.value = 'mine';
    await load();
  } catch (err) {
    error.value = (err as Error).message;
  } finally {
    submitting.value = false;
  }
}

async function onRespond(item: ShiftItem, action: 'ACCEPT' | 'DECLINE'): Promise<void> {
  try {
    await respondShift(item.id, action);
    uni.showToast({ title: action === 'ACCEPT' ? '已接受，等店长审批' : '已拒绝', icon: 'none' });
    await load();
  } catch (err) {
    uni.showToast({ title: (err as Error).message, icon: 'none' });
  }
}

async function onCancel(item: ShiftItem): Promise<void> {
  try {
    await cancelShift(item.id);
    uni.showToast({ title: '已撤销', icon: 'none' });
    await load();
  } catch (err) {
    uni.showToast({ title: (err as Error).message, icon: 'none' });
  }
}

async function onDecide(item: ShiftItem, action: 'approve' | 'reject'): Promise<void> {
  try {
    await decideShift(item.id, action, {
      note: action === 'reject' ? '该时段已另有人选，请重新发起' : '同意换班',
    });
    uni.showToast({ title: action === 'approve' ? '已通过' : '已驳回', icon: 'none' });
    await load();
  } catch (err) {
    uni.showToast({ title: (err as Error).message, icon: 'none' });
  }
}

function statusTone(status: string): string {
  if (status === 'APPROVED') {
    return 'accepted';
  }
  if (status === 'REJECTED' || status === 'EXPIRED') {
    return 'reassign';
  }
  return 'pending';
}

onLoad((options) => {
  const taskId = String(options?.taskId ?? '');
  if (taskId) {
    presetTaskId.value = taskId;
  }
});

onShow(() => {
  void load();
});
</script>

<template>
  <view class="st-page">
    <view class="st-nav">
      <view>
        <view class="st-nav__title">换班</view>
        <view class="st-nav__sub">开场前 2 小时停止自行换班，之后找店长改派</view>
      </view>
    </view>

    <view class="st-body">
      <view class="st-chips">
        <view class="st-chip" :class="{ 'st-chip--on': tab === 'form' }" @tap="switchTab('form')">发起</view>
        <view class="st-chip" :class="{ 'st-chip--on': tab === 'mine' }" @tap="switchTab('mine')">我的</view>
        <view
          v-if="profile?.canApprove"
          class="st-chip"
          :class="{ 'st-chip--on': tab === 'inbox' }"
          @tap="switchTab('inbox')"
        >
          待审批
        </view>
      </view>

      <view v-if="error" class="st-error">{{ error }}</view>
      <view v-else-if="loading" class="st-empty">正在加载…</view>

      <template v-else>
        <template v-if="tab === 'form'">
          <view v-if="!taskOptions.length" class="st-empty">
            没有可换班的场次
            <view class="st-muted">只有已接单且未过截止时间的场次可以发起换班</view>
          </view>

          <template v-else>
            <view class="st-card">
              <view class="section">选择场次</view>
              <view
                v-for="option in taskOptions"
                :key="option.taskId"
                class="option"
                :class="{ 'option--on': selectedTask === option.taskId }"
                @tap="pickTask(option.taskId)"
              >
                <view>
                  <view class="option__title">{{ option.themeName }} · {{ option.roomName }}</view>
                  <view class="st-muted">
                    {{ option.startAt.slice(5, 10) }} 到场 {{ clockOf(option.callTime) }} · {{ option.roleType }}
                  </view>
                </view>
                <text class="st-muted">截止 {{ clockOf(option.swapDeadline) }}</text>
              </view>
            </view>

            <view class="st-card">
              <view class="section">换班原因</view>
              <view class="reason-row">
                <view
                  v-for="key in REASONS"
                  :key="key"
                  class="st-chip"
                  :class="{ 'st-chip--on': reason === key }"
                  @tap="reason = key"
                >
                  {{ SHIFT_REASON_LABEL[key] }}
                </view>
              </view>
              <textarea
                v-model="note"
                class="st-textarea note"
                :maxlength="200"
                placeholder="补充说明（可选，如「临时出差，已和对方沟通过」）"
              />
            </view>

            <view v-if="selectedTask" class="st-card">
              <view class="section">指定替班人（可留空让店长安排）</view>
              <view v-if="!candidates.staff.length" class="st-empty small">
                该时段没有可换的同店同角色同事
              </view>
              <view
                v-for="item in candidates.staff"
                :key="item.staffId"
                class="option"
                :class="{ 'option--on': targetStaff === item.staffId }"
                @tap="targetStaff = targetStaff === item.staffId ? '' : item.staffId"
              >
                <view>
                  <view class="option__title">{{ item.name }}</view>
                  <view class="st-muted">{{ item.roleType }} · 本店</view>
                </view>
                <text class="st-muted">{{ targetStaff === item.staffId ? '已选' : '选择' }}</text>
              </view>
            </view>

            <view class="st-btn" :class="{ 'st-btn--disabled': !canSubmit }" @tap="canSubmit && submit()">
              {{ submitting ? '提交中…' : '提交换班申请' }}
            </view>
            <view class="st-muted tips">费用随任务转移，不改变场次与角色；替班人接受后由店长审批。</view>
          </template>
        </template>

        <template v-else-if="tab === 'mine'">
          <view v-if="!mine.length" class="st-empty">还没有换班申请</view>
          <view v-for="item in mine" :key="item.id" class="shift">
            <view class="shift__head">
              <text class="shift__title">{{ item.themeName }} · {{ item.roomName }}</text>
              <text class="st-tag" :class="`st-tag--${statusTone(item.status)}`">{{ item.statusLabel }}</text>
            </view>
            <view class="st-muted">
              {{ item.startAt.slice(5, 10) }} 到场 {{ clockOf(item.callTime) }} · {{ item.reasonLabel }}
            </view>
            <view class="st-muted">
              {{ item.direction === 'INCOMING' ? `${item.fromName} 想让你代班` : `转给 ${item.toName || '店长安排'}` }}
            </view>
            <view v-if="item.reviewNote" class="st-muted">审批意见：{{ item.reviewNote }}</view>
            <view class="shift__actions">
              <template v-if="item.direction === 'INCOMING' && item.status === 'PENDING'">
                <view class="st-btn st-btn--sm" @tap="onRespond(item, 'ACCEPT')">接受代班</view>
                <view class="st-btn st-btn--sm st-btn--danger" @tap="onRespond(item, 'DECLINE')">拒绝</view>
              </template>
              <view
                v-else-if="item.direction === 'OUTGOING' && (item.status === 'PENDING' || item.status === 'TARGET_ACCEPTED')"
                class="st-btn st-btn--sm st-btn--ghost"
                @tap="onCancel(item)"
              >
                撤销申请
              </view>
              <text v-else class="st-muted">{{ SHIFT_STATUS_LABEL[item.status] }}</text>
            </view>
          </view>
        </template>

        <template v-else>
          <view v-if="!inbox.length" class="st-empty">没有待审批的换班</view>
          <view v-for="item in inbox" :key="item.id" class="shift">
            <view class="shift__head">
              <text class="shift__title">{{ item.fromName }} → {{ item.toName || '待指定' }}</text>
              <text class="st-tag st-tag--pending">{{ item.statusLabel }}</text>
            </view>
            <view class="st-muted">
              {{ item.themeName }} · {{ item.startAt.slice(5, 10) }} 到场 {{ clockOf(item.callTime) }}
            </view>
            <view class="st-muted">原因：{{ item.reasonLabel }}{{ item.note ? ` · ${item.note}` : '' }}</view>
            <view class="shift__actions">
              <view class="st-btn st-btn--sm" @tap="onDecide(item, 'approve')">通过并改派</view>
              <view class="st-btn st-btn--sm st-btn--danger" @tap="onDecide(item, 'reject')">驳回</view>
            </view>
          </view>
        </template>
      </template>
    </view>

    <StaffTabbar active="home" />
  </view>
</template>

<style lang="scss" scoped>
@import '../../styles/staff.scss';

.section {
  padding: 20rpx 22rpx 6rpx;
  color: $m-muted;
  font-size: 24rpx;
}

.option {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 18rpx 22rpx;
  border-top: 1rpx solid $m-line2;
  gap: 12rpx;
}

.option--on {
  background: $m-tint;
}

.option__title {
  color: $m-ink;
  font-size: 25rpx;
  font-weight: 600;
}

.reason-row {
  display: flex;
  flex-wrap: wrap;
  gap: 12rpx;
  padding: 10rpx 22rpx 4rpx;
}

.note {
  margin: 14rpx 22rpx 20rpx;
  width: auto;
}

.small {
  padding: 30rpx 22rpx;
}

.shift {
  border: 1rpx solid $m-line;
  border-radius: 20rpx;
  background: $m-card;
  padding: 20rpx 22rpx;
  margin-bottom: 16rpx;
}

.shift__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12rpx;
  margin-bottom: 6rpx;
}

.shift__title {
  color: $m-ink;
  font-size: 26rpx;
  font-weight: 600;
}

.shift__actions {
  display: flex;
  gap: 14rpx;
  margin-top: 14rpx;
}

.tips {
  margin: 4rpx 6rpx 30rpx;
  line-height: 1.7;
}

/* 320 窄屏：正文/辅助不小于 26rpx（≈11.1px） */
@media screen and (max-width: 350px) {
  .section,
  .option__title,
  .shift__title,
  .shift__actions .st-btn--sm {
    font-size: 26rpx;
  }
}
</style>
