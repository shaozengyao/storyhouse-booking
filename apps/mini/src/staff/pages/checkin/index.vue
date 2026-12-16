<script setup lang="ts">
import { computed, ref } from 'vue';
import { onShow } from '@dcloudio/uni-app';
import StaffTabbar from '../../components/staff-tabbar.vue';
import {
  APPEAL_STATUS_LABEL,
  ATTENDANCE_TYPE_LABEL,
  createAppeal,
  ensureStaffSession,
  fetchAttendance,
  formatTime,
  labelOf,
  punch,
  type AttendanceMonth,
} from '@/utils/staff-api';

const data = ref<AttendanceMonth | null>(null);
const loading = ref(true);
const error = ref('');
const busy = ref(false);
const showAppeal = ref(false);
const appeal = ref({ date: '', type: 'IN' as 'IN' | 'OUT', time: '09:00', reason: '' });

const today = computed(() => new Date().toISOString().slice(0, 10));
const todayRecords = computed(() =>
  (data.value?.items ?? []).filter((item) => item.date === today.value),
);
const checkedIn = computed(() => todayRecords.value.some((item) => item.type === 'IN'));
const checkedOut = computed(() => todayRecords.value.some((item) => item.type === 'OUT'));

const SOURCE_LABEL: Record<string, string> = {
  SHOP_CODE: '门店码',
  GEO: '定位',
  CODE_GEO: '门店码+定位',
  MAKEUP: '补卡',
  FRONT_DESK: '前台代打',
  SYSTEM: '系统',
};

async function load(): Promise<void> {
  if (!ensureStaffSession()) {
    return;
  }
  loading.value = true;
  error.value = '';
  try {
    data.value = await fetchAttendance();
    if (!appeal.value.date) {
      appeal.value.date = today.value;
    }
  } catch (err) {
    error.value = (err as Error).message || '打卡记录加载失败';
  } finally {
    loading.value = false;
  }
}

function getLocation(): Promise<{ lat: number; lng: number; accuracy: number }> {
  return new Promise((resolve, reject) => {
    uni.getLocation({
      type: 'wgs84',
      success: (result) =>
        resolve({
          lat: result.latitude,
          lng: result.longitude,
          accuracy: Math.round(result.accuracy ?? 0),
        }),
      fail: () => reject(new Error('定位失败，请授权位置或改用门店码打卡')),
    });
  });
}

async function gpsPunch(type: 'check-in' | 'check-out'): Promise<void> {
  busy.value = true;
  try {
    const location = await getLocation();
    const result = await punch(type, { source: 'GPS', ...location });
    uni.showToast({
      title: result.idempotent ? '已打过卡，无需重复' : type === 'check-in' ? '上班打卡成功' : '下班打卡成功',
      icon: 'none',
    });
    await load();
  } catch (err) {
    uni.showModal({
      title: '打卡未完成',
      content: (err as Error).message,
      confirmText: '补卡申请',
      success: (result) => {
        if (result.confirm) {
          showAppeal.value = true;
        }
      },
    });
  } finally {
    busy.value = false;
  }
}

function scanPunch(type: 'check-in' | 'check-out'): void {
  uni.scanCode({
    onlyFromCamera: false,
    success: async (result) => {
      busy.value = true;
      try {
        await punch(type, { source: 'QR', scene: result.result });
        uni.showToast({ title: '扫码打卡成功', icon: 'none' });
        await load();
      } catch (err) {
        uni.showToast({ title: (err as Error).message, icon: 'none' });
      } finally {
        busy.value = false;
      }
    },
  });
}

function onDateChange(event: { detail: { value: string } }): void {
  appeal.value.date = event.detail.value;
}

function onTimeChange(event: { detail: { value: string } }): void {
  appeal.value.time = event.detail.value;
}

async function submitAppeal(): Promise<void> {  if (appeal.value.reason.trim().length < 5) {
    uni.showToast({ title: '补卡原因至少 5 个字', icon: 'none' });
    return;
  }
  try {
    await createAppeal({
      date: appeal.value.date,
      type: appeal.value.type,
      actualTime: `${appeal.value.date} ${appeal.value.time}`,
      reason: appeal.value.reason.trim(),
    });
    showAppeal.value = false;
    appeal.value.reason = '';
    uni.showToast({ title: '已提交，等待店长审批', icon: 'none' });
    await load();
  } catch (err) {
    uni.showToast({ title: (err as Error).message, icon: 'none' });
  }
}

onShow(() => {
  void load();
});
</script>

<template>
  <view class="st-page">
    <view class="st-nav">
      <view>
        <view class="st-nav__title">打卡</view>
        <view class="st-nav__sub">门店码优先，定位为辅；异常可补卡</view>
      </view>
      <text class="st-link" @tap="load">刷新</text>
    </view>

    <view class="st-body">
      <view v-if="error" class="st-error">{{ error }}</view>

      <view class="shift">
        <view class="shift__state">{{ checkedOut ? '已下班' : checkedIn ? '已到岗' : '未打卡' }}</view>
        <view class="st-muted">
          {{ checkedIn ? `上班 ${formatTime(todayRecords[0]?.punchAt ?? '')}` : '请到店后完成上班打卡' }}
        </view>
      </view>

      <view v-if="!checkedIn" class="st-btn st-btn--checkin" @tap="!busy && gpsPunch('check-in')">
        上班打卡（定位）
      </view>
      <view v-else-if="!checkedOut" class="st-btn st-btn--checkin" @tap="!busy && gpsPunch('check-out')">
        下班打卡（定位）
      </view>

      <view class="st-card">
        <view class="st-row" @tap="scanPunch(checkedIn ? 'check-out' : 'check-in')">
          <text>扫门店码打卡</text><text class="st-muted">出示门店当天打卡码 ›</text>
        </view>
        <view class="st-row" @tap="showAppeal = !showAppeal">
          <text>异常补卡申请</text><text class="st-muted">7 日内可提交 ›</text>
        </view>
      </view>

      <view v-if="showAppeal" class="st-card appeal">
        <view class="st-row">
          <text class="st-label">日期</text>
          <picker mode="date" :value="appeal.date" @change="onDateChange">
            <view class="st-input">{{ appeal.date }}</view>
          </picker>
        </view>
        <view class="st-row">
          <text class="st-label">类型</text>
          <view class="appeal__types">
            <view class="st-chip" :class="{ 'st-chip--on': appeal.type === 'IN' }" @tap="appeal.type = 'IN'">上班</view>
            <view class="st-chip" :class="{ 'st-chip--on': appeal.type === 'OUT' }" @tap="appeal.type = 'OUT'">下班</view>
          </view>
        </view>
        <view class="st-row">
          <text class="st-label">实际时间</text>
          <picker mode="time" :value="appeal.time" @change="onTimeChange">
            <view class="st-input">{{ appeal.time }}</view>
          </picker>
        </view>
        <view class="st-row appeal__reason">
          <textarea v-model="appeal.reason" class="st-textarea" :maxlength="200" placeholder="补卡原因（至少 5 个字）" />
        </view>
        <view class="st-btn" @tap="submitAppeal">提交补卡申请</view>
      </view>

      <view v-if="loading" class="st-empty">正在加载打卡记录…</view>

      <template v-else>
        <view v-if="data?.missingDays.length" class="st-error">
          本月有 {{ data.missingDays.length }} 天缺卡：{{ data.missingDays.join('、') }}
        </view>
        <view v-if="data?.missingOuts?.length" class="st-error">
          有 {{ data.missingOuts.length }} 次下班未打卡（{{ data.missingOuts.map((item) => item.date).join('、') }}），请在 7 天内提交补卡
        </view>

        <view class="section-title">本月记录</view>
        <view v-if="!data?.items.length" class="st-empty">本月还没有打卡记录</view>
        <view v-else class="st-card">
          <view v-for="item in data.items" :key="item.id" class="st-row">
            <view>
              <view>{{ item.date }} · {{ labelOf(ATTENDANCE_TYPE_LABEL, item.type) }}</view>
              <view class="st-muted">{{ formatTime(item.punchAt) }} · {{ SOURCE_LABEL[item.source] || item.source }}</view>
            </view>
            <text class="st-tag" :class="item.status === 'VALID' ? 'st-tag--accepted' : item.status === 'MISSING_OUT' ? 'st-tag--pending' : ''">
              {{ item.status === 'VALID' ? '有效' : labelOf(APPEAL_STATUS_LABEL, item.status) }}
            </text>
          </view>
        </view>

        <template v-if="data?.appeals.length">
          <view class="section-title">补卡申请</view>
          <view class="st-card">
            <view v-for="item in data.appeals" :key="item.id" class="st-row">
              <view>
                <view>{{ item.date }} · {{ labelOf(ATTENDANCE_TYPE_LABEL, item.type) }}</view>
                <view class="st-muted">{{ item.reason }}</view>
              </view>
              <text class="st-tag">{{ labelOf(APPEAL_STATUS_LABEL, item.status) }}</text>
            </view>
          </view>
        </template>
      </template>
    </view>

    <StaffTabbar active="checkin" />
  </view>
</template>

<style lang="scss" scoped>
@import '../../styles/staff.scss';

.shift {
  padding: 30rpx 26rpx;
  border: 1rpx solid $m-line;
  border-radius: 24rpx;
  background: $m-card;
  margin-bottom: 18rpx;
}

.shift__state {
  color: $m-ink;
  font-size: 34rpx;
  font-weight: 650;
  margin-bottom: 6rpx;
}

.st-btn--checkin {
  height: 56px;
  font-size: 30rpx;
}

.appeal__types {
  display: flex;
  gap: 14rpx;
}

.appeal__reason {
  display: block;
}

.section-title {
  margin: 26rpx 4rpx 12rpx;
  color: $m-muted;
  font-size: 22rpx;
}
</style>
