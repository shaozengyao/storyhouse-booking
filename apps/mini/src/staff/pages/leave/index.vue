<script setup lang="ts">
import { computed, ref } from 'vue';
import { onShow } from '@dcloudio/uni-app';
import StaffTabbar from '../../components/staff-tabbar.vue';
import {
  cancelLeave,
  createLeave,
  ensureStaffSession,
  fetchLeaves,
  formatTime,
  labelOf,
  LEAVE_STATUS_LABEL,
  LEAVE_TYPE_LABEL,
  type LeaveItem,
} from '@/utils/staff-api';

const tab = ref<'form' | 'list'>('form');
const form = ref({
  type: 'PERSONAL',
  period: 'FULL' as 'FULL' | 'AM' | 'PM' | 'CUSTOM',
  startDate: '',
  startTime: '09:00',
  endDate: '',
  endTime: '18:00',
  reason: '',
});
const conflicts = ref<Array<{ taskId: string; themeName: string; startAt: string }>>([]);
const ackConflict = ref(false);
const items = ref<LeaveItem[]>([]);
const loading = ref(false);
const submitting = ref(false);
const error = ref('');

const TYPES = [
  { key: 'PERSONAL', label: '事假' },
  { key: 'SICK', label: '病假' },
  { key: 'COMPENSATORY', label: '调休' },
  { key: 'OTHER', label: '其他' },
];

const PERIODS = [
  { key: 'FULL', label: '全天', start: '09:00', end: '18:00' },
  { key: 'AM', label: '上午', start: '09:00', end: '13:00' },
  { key: 'PM', label: '下午', start: '13:00', end: '18:00' },
  { key: 'CUSTOM', label: '自定义', start: '', end: '' },
] as const;

const isCustom = computed(() => form.value.period === 'CUSTOM');
const startAt = computed(() => `${form.value.startDate} ${form.value.startTime}`);
const endAt = computed(() =>
  isCustom.value
    ? `${form.value.endDate} ${form.value.endTime}`
    : `${form.value.startDate} ${form.value.endTime}`,
);
const durationMinutes = computed(() => {
  const start = new Date(startAt.value.replace(' ', 'T')).getTime();
  const end = new Date(endAt.value.replace(' ', 'T')).getTime();
  return Number.isFinite(start) && Number.isFinite(end) ? Math.round((end - start) / 60000) : 0;
});
const canSubmit = computed(
  () =>
    !submitting.value &&
    form.value.reason.trim().length >= 5 &&
    durationMinutes.value >= 30 &&
    (!conflicts.value.length || ackConflict.value),
);

function initDates(): void {
  if (form.value.startDate) {
    return;
  }
  const now = new Date();
  const tomorrow = new Date(now.getTime() + 24 * 3600 * 1000);
  const pad = (value: number): string => String(value).padStart(2, '0');
  const date = `${tomorrow.getFullYear()}-${pad(tomorrow.getMonth() + 1)}-${pad(tomorrow.getDate())}`;
  form.value.startDate = date;
  form.value.endDate = date;
}

function pickPeriod(key: typeof form.value.period): void {
  form.value.period = key;
  const period = PERIODS.find((item) => item.key === key);
  if (period && period.start) {
    form.value.startTime = period.start;
    form.value.endTime = period.end;
    form.value.endDate = form.value.startDate;
  }
  if (conflicts.value.length) {
    ackConflict.value = false;
  }
}

function onPicker(
  field: 'startDate' | 'startTime' | 'endDate' | 'endTime',
  event: { detail: { value: string } },
): void {
  form.value[field] = event.detail.value;
  if (field === 'startDate' && !isCustom.value) {
    form.value.endDate = event.detail.value;
  }
  if (conflicts.value.length) {
    ackConflict.value = false;
  }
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
  if (submitting.value) {
    return;
  }
  if (form.value.reason.trim().length < 5) {
    uni.showToast({ title: '请假原因至少 5 个字', icon: 'none' });
    return;
  }
  if (durationMinutes.value < 30) {
    uni.showToast({ title: '请假时长至少 30 分钟，且结束需晚于开始', icon: 'none' });
    return;
  }
  if (conflicts.value.length && !ackConflict.value) {
    uni.showToast({ title: '请先勾选同意改派', icon: 'none' });
    return;
  }
  submitting.value = true;
  try {
    const created = await createLeave({
      type: form.value.type,
      startAt: startAt.value,
      endAt: endAt.value,
      reason: form.value.reason.trim(),
      conflictAck: conflicts.value.length ? true : undefined,
    });
    conflicts.value = [];
    ackConflict.value = false;
    form.value.reason = '';
    uni.showToast({
      title: created.platformTicketNo ? '已提交，等待平台确认' : '已提交，等待店长审批',
      icon: 'none',
    });
    tab.value = 'list';
    await loadList();
  } catch (err) {
    const failure = err as Error & {
      data?: { conflicts?: Array<{ taskId: string; themeName: string; startAt: string }> };
    };
    if (failure.data?.conflicts?.length) {
      conflicts.value = failure.data.conflicts;
      ackConflict.value = false;
      return;
    }
    uni.showToast({ title: failure.message, icon: 'none' });
  } finally {
    submitting.value = false;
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
          <view class="st-row types-row">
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
          <view class="st-row types-row">
            <text class="st-label">时段</text>
            <view class="types">
              <view
                v-for="item in PERIODS"
                :key="item.key"
                class="st-chip"
                :class="{ 'st-chip--on': form.period === item.key }"
                @tap="pickPeriod(item.key)"
              >
                {{ item.label }}
              </view>
            </view>
          </view>
          <view class="st-row">
            <text class="st-label">{{ isCustom ? '开始' : '日期' }}</text>
            <picker mode="date" :value="form.startDate" @change="onPicker('startDate', $event)">
              <view class="st-input">{{ form.startDate }}</view>
            </picker>
            <picker v-if="isCustom" mode="time" :value="form.startTime" @change="onPicker('startTime', $event)">
              <view class="st-input time">{{ form.startTime }}</view>
            </picker>
            <text v-else class="st-muted">{{ form.startTime }} - {{ form.endTime }}</text>
          </view>
          <view v-if="isCustom" class="st-row">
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
          <view class="conflict__title">该时段有任务冲突，提交后由店长改派</view>
          <view v-for="item in conflicts" :key="item.taskId" class="st-muted">
            {{ formatTime(item.startAt) }} · {{ item.themeName }}
          </view>
          <view class="ack" :class="{ 'ack--on': ackConflict }" @tap="ackConflict = !ackConflict">
            <view class="ack__box">{{ ackConflict ? '✓' : '' }}</view>
            <text>我同意由店长把冲突任务改派给他人</text>
          </view>
        </view>

        <view
          class="st-btn"
          :class="{ 'st-btn--disabled': !canSubmit }"
          @tap="canSubmit && submit()"
        >
          {{ submitting ? '提交中…' : conflicts.length && !ackConflict ? '请先勾选同意改派' : '提交请假' }}
        </view>
      </template>

      <template v-else>
        <view v-if="error" class="st-error">{{ error }}</view>
        <view v-if="loading" class="st-empty">正在加载…</view>
        <view v-else-if="!items.length" class="st-empty">本月还没有请假申请</view>
        <view v-else class="st-card">
          <view v-for="item in items" :key="item.id" class="leave-row">
            <view class="leave-row__main">
              <view>{{ formatTime(item.startAt) }} - {{ formatTime(item.endAt).slice(6) }}</view>
              <view class="st-muted">
                {{ labelOf(LEAVE_TYPE_LABEL, item.type) }} · {{ item.reason }}
              </view>
              <view v-if="item.status === 'REJECTED'" class="st-muted">驳回理由：{{ item.reviewNote }}</view>
              <view v-if="item.affectedTasks?.length" class="affected">
                <text class="affected__title">影响场次 {{ item.affectedTasks.length }} 个</text>
                <view v-for="task in item.affectedTasks" :key="task.taskId" class="affected__row">
                  {{ formatTime(task.startAt) }} · {{ task.themeName }} · {{ task.statusLabel }}
                </view>
              </view>
            </view>
            <view class="leave-row__side">
              <text
                v-if="item.platformTicketNo && item.status === 'PENDING'"
                class="st-tag st-tag--pending"
              >
                待平台确认
              </text>
              <text
                v-else
                class="st-tag"
                :class="item.status === 'APPROVED' ? 'st-tag--accepted' : item.status === 'REJECTED' ? 'st-tag--reassign' : ''"
              >
                {{ labelOf(LEAVE_STATUS_LABEL, item.status) }}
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
  flex-wrap: wrap;
  gap: 12rpx;
}

.types-row {
  flex-wrap: wrap;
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

.ack {
  display: flex;
  align-items: center;
  gap: 14rpx;
  min-height: 88rpx;
  margin-top: 10rpx;
  font-size: 24rpx;
  color: $m-muted;
}

.ack--on {
  color: $m-ink;
}

.ack__box {
  width: 40rpx;
  height: 40rpx;
  border-radius: 10rpx;
  border: 1rpx solid $m-line;
  display: flex;
  align-items: center;
  justify-content: center;
  color: $m-brand;
  font-size: 26rpx;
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

.affected {
  margin-top: 8rpx;
  padding-left: 12rpx;
  border-left: 2rpx solid $m-line;
}

.affected__title {
  color: #ffcf6b;
  font-size: 21rpx;
}

.affected__row {
  margin-top: 4rpx;
  color: $m-muted;
  font-size: 21rpx;
}
</style>
