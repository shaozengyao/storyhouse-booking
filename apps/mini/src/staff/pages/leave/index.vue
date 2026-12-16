<script setup lang="ts">
import { ref } from 'vue';
import { onShow } from '@dcloudio/uni-app';
import StaffTabbar from '../../components/staff-tabbar.vue';
import {
  cancelLeave,
  createLeave,
  ensureStaffSession,
  fetchLeaves,
  formatTime,
  type LeaveItem,
} from '@/utils/staff-api';

const tab = ref<'form' | 'list'>('form');
const form = ref({
  type: 'PERSONAL',
  startDate: '',
  startTime: '09:00',
  endDate: '',
  endTime: '18:00',
  reason: '',
});
const conflicts = ref<Array<{ taskId: string; themeName: string; startAt: string }>>([]);
const items = ref<LeaveItem[]>([]);
const loading = ref(false);
const error = ref('');

const TYPES = [
  { key: 'PERSONAL', label: '事假' },
  { key: 'SICK', label: '病假' },
  { key: 'OTHER', label: '调休/其他' },
];

const STATUS_LABEL: Record<string, string> = {
  PENDING: '待审批',
  APPROVED: '已通过',
  REJECTED: '已驳回',
  CANCELLED: '已撤销',
};

function initDates(): void {
  if (form.value.startDate) {
    return;
  }
  const tomorrow = new Date(Date.now() + 24 * 3600 * 1000);
  const date = tomorrow.toISOString().slice(0, 10);
  form.value.startDate = date;
  form.value.endDate = date;
}

function onPicker(field: 'startDate' | 'startTime' | 'endDate' | 'endTime', event: { detail: { value: string } }): void {
  form.value[field] = event.detail.value;
}

async function loadList(): Promise<void> {
  loading.value = true;
  error.value = '';
  try {
    const result = await fetchLeaves();
    items.value = result.items;
  } catch (err) {
    error.value = (err as Error).message || '加载失败';
  } finally {
    loading.value = false;
  }
}

async function submit(): Promise<void> {
  conflicts.value = [];
  if (form.value.reason.trim().length < 5) {
    uni.showToast({ title: '请假原因至少 5 个字', icon: 'none' });
    return;
  }
  try {
    const created = await createLeave({
      type: form.value.type,
      startAt: `${form.value.startDate} ${form.value.startTime}`,
      endAt: `${form.value.endDate} ${form.value.endTime}`,
      reason: form.value.reason.trim(),
    });
    uni.showToast({
      title: created.platformTicketNo ? '已提交，等待平台确认' : '已提交，等待店长审批',
      icon: 'none',
    });
    form.value.reason = '';
    tab.value = 'list';
    await loadList();
  } catch (err) {
    const failure = err as Error & {
      data?: { conflicts?: Array<{ taskId: string; themeName: string; startAt: string }> };
    };
    if (failure.data?.conflicts?.length) {
      conflicts.value = failure.data.conflicts;
      return;
    }
    uni.showToast({ title: failure.message, icon: 'none' });
  }
}

async function submitWithAck(): Promise<void> {
  try {
    await createLeave({
      type: form.value.type,
      startAt: `${form.value.startDate} ${form.value.startTime}`,
      endAt: `${form.value.endDate} ${form.value.endTime}`,
      reason: form.value.reason.trim(),
      conflictAck: true,
    });
    conflicts.value = [];
    form.value.reason = '';
    uni.showToast({ title: '已提交，店长将安排改派', icon: 'none' });
    tab.value = 'list';
    await loadList();
  } catch (err) {
    uni.showToast({ title: (err as Error).message, icon: 'none' });
  }
}

function onCancel(item: LeaveItem): void {
  uni.showModal({
    title: '撤销请假',
    content: '撤销后如需再请假请重新提交',
    success: async (result) => {
      if (!result.confirm) {
        return;
      }
      try {
        await cancelLeave(item.id);
        await loadList();
      } catch (err) {
        uni.showToast({ title: (err as Error).message, icon: 'none' });
      }
    },
  });
}

onShow(() => {
  if (!ensureStaffSession()) {
    return;
  }
  initDates();
  void loadList();
});
</script>

<template>
  <view class="st-page">
    <view class="st-nav">
      <view>
        <view class="st-nav__title">请假</view>
        <view class="st-nav__sub">审批人：店长；单次不超过 7 天</view>
      </view>
    </view>

    <view class="st-body">
      <view class="st-chips">
        <view class="st-chip" :class="{ 'st-chip--on': tab === 'form' }" @tap="tab = 'form'">申请请假</view>
        <view class="st-chip" :class="{ 'st-chip--on': tab === 'list' }" @tap="tab = 'list'">我的申请</view>
      </view>

      <template v-if="tab === 'form'">
        <view class="st-card">
          <view class="st-row">
            <text class="st-label">类型</text>
            <view class="types">
              <view
                v-for="item in TYPES"
                :key="item.key"
                class="st-chip"
                :class="{ 'st-chip--on': form.type === item.key }"
                @tap="form.type = item.key"
              >
                {{ item.label }}
              </view>
            </view>
          </view>
          <view class="st-row">
            <text class="st-label">开始</text>
            <picker mode="date" :value="form.startDate" @change="onPicker('startDate', $event)">
              <view class="st-input">{{ form.startDate }}</view>
            </picker>
            <picker mode="time" :value="form.startTime" @change="onPicker('startTime', $event)">
              <view class="st-input time">{{ form.startTime }}</view>
            </picker>
          </view>
          <view class="st-row">
            <text class="st-label">结束</text>
            <picker mode="date" :value="form.endDate" @change="onPicker('endDate', $event)">
              <view class="st-input">{{ form.endDate }}</view>
            </picker>
            <picker mode="time" :value="form.endTime" @change="onPicker('endTime', $event)">
              <view class="st-input time">{{ form.endTime }}</view>
            </picker>
          </view>
          <view class="st-row reason">
            <textarea
              v-model="form.reason"
              class="st-textarea"
              :maxlength="200"
              placeholder="请假原因（至少 5 个字）"
            />
          </view>
        </view>

        <view v-if="conflicts.length" class="conflict">
          <view class="conflict__title">该时段有任务，需店长改派</view>
          <view v-for="item in conflicts" :key="item.taskId" class="st-muted">
            {{ formatTime(item.startAt) }} · {{ item.themeName }}
          </view>
          <view class="st-btn" @tap="submitWithAck">我知道，仍要提交（同意改派）</view>
        </view>

        <view class="st-btn" @tap="submit">提交请假</view>
      </template>

      <template v-else>
        <view v-if="error" class="st-error">{{ error }}</view>
        <view v-if="loading" class="st-empty">正在加载…</view>
        <view v-else-if="!items.length" class="st-empty">本月还没有请假申请</view>
        <view v-else class="st-card">
          <view v-for="item in items" :key="item.id" class="leave-row">
            <view class="leave-row__main">
              <view>{{ formatTime(item.startAt) }} - {{ formatTime(item.endAt).slice(6) }}</view>
              <view class="st-muted">{{ TYPES.find((t) => t.key === item.type)?.label || item.type }} · {{ item.reason }}</view>
              <view v-if="item.status === 'REJECTED'" class="st-muted">驳回理由：{{ item.reviewNote }}</view>
            </view>
            <view class="leave-row__side">
              <text
                v-if="item.platformTicketNo && item.status === 'PENDING'"
                class="st-tag st-tag--pending"
              >
                待平台确认
              </text>
              <text v-else class="st-tag" :class="item.status === 'APPROVED' ? 'st-tag--accepted' : item.status === 'REJECTED' ? 'st-tag--reassign' : ''">
                {{ STATUS_LABEL[item.status] || item.status }}
              </text>
              <text v-if="item.platformTicketNo" class="st-muted">{{ item.platformTicketNo }}</text>
              <text v-if="item.status === 'PENDING' && !item.platformTicketNo" class="st-link" @tap="onCancel(item)">撤销</text>
            </view>
          </view>
        </view>
      </template>
    </view>

    <StaffTabbar active="leave" />
  </view>
</template>

<style lang="scss" scoped>
@import '../../styles/staff.scss';

.types {
  display: flex;
  gap: 12rpx;
}

.time {
  width: 120rpx;
  text-align: center;
}

.reason {
  display: block;
}

.conflict {
  border: 1rpx solid rgba(255, 207, 107, 0.4);
  border-radius: 20rpx;
  padding: 22rpx;
  margin-bottom: 18rpx;
}

.conflict__title {
  color: #ffcf6b;
  font-size: 25rpx;
  margin-bottom: 8rpx;
}

.leave-row {
  display: flex;
  justify-content: space-between;
  padding: 24rpx;
  border-bottom: 1rpx solid $m-line2;
}

.leave-row:last-child {
  border-bottom: none;
}

.leave-row__side {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 10rpx;
}
</style>
