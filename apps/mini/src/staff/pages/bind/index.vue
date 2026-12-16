<script setup lang="ts">
import { ref } from 'vue';
import { onLoad, onShow } from '@dcloudio/uni-app';
import {
  bindStaff,
  clearStaffToken,
  fetchStaffEntry,
  fetchStaffMe,
  getStaffToken,
  setStaffToken,
  type StaffProfile,
} from '@/utils/staff-api';

const scene = ref('bind:1');
const phone = ref('');
const smsCode = ref('123456');
const profile = ref<StaffProfile | null>(null);
const entry = ref<{ bound: boolean; pendingCount?: number } | null>(null);
const error = ref('');
const submitting = ref(false);

async function loadState(): Promise<void> {
  error.value = '';
  if (getStaffToken()) {
    try {
      profile.value = await fetchStaffMe();
    } catch {
      clearStaffToken();
      profile.value = null;
    }
  }
  try {
    entry.value = await fetchStaffEntry();
  } catch {
    entry.value = null;
  }
}

async function submit(): Promise<void> {
  error.value = '';
  if (!/^1[3-9]\d{9}$/.test(phone.value)) {
    error.value = '请输入 11 位手机号';
    return;
  }
  submitting.value = true;
  try {
    const result = await bindStaff({ scene: scene.value, phone: phone.value, smsCode: smsCode.value });
    setStaffToken(result.accessToken);
    profile.value = result.staff;
    uni.showToast({ title: '绑定成功', icon: 'none' });
    setTimeout(() => uni.reLaunch({ url: '/staff/pages/home/index' }), 600);
  } catch (err) {
    error.value = (err as Error).message;
  } finally {
    submitting.value = false;
  }
}

function enter(): void {
  uni.reLaunch({ url: '/staff/pages/home/index' });
}

function backToPlayer(): void {
  uni.switchTab({ url: '/pages/profile/index' });
}

function unbindLocal(): void {
  clearStaffToken();
  profile.value = null;
  uni.showToast({ title: '已退出员工端，换绑请联系店长', icon: 'none' });
}

onLoad((options) => {
  const raw = String(options?.scene ?? options?.token ?? '');
  if (raw.startsWith('bind:') || raw.startsWith('staff_bind_')) {
    scene.value = raw;
  }
});

onShow(() => {
  void loadState();
});
</script>

<template>
  <view class="st-page">
    <view class="st-nav">
      <view>
        <view class="st-nav__title">员工绑定</view>
        <view class="st-nav__sub">绑定后可接单、打卡、请假、查看收入</view>
      </view>
      <text class="st-link" @tap="backToPlayer">返回玩家版</text>
    </view>

    <view class="st-body">
      <view v-if="profile" class="st-card bound">
        <view class="bound__name">{{ profile.name }} · {{ profile.roleLabel }}</view>
        <view class="st-muted">{{ profile.shopName }} · {{ profile.phoneMasked }}</view>
        <view class="st-btn" @tap="enter">进入工作台</view>
        <view class="st-btn st-btn--ghost" @tap="unbindLocal">退出员工端</view>
        <view class="st-muted">换绑需联系店长，员工端不支持自助换绑。</view>
      </view>

      <template v-else>
        <view v-if="entry?.bound" class="st-card bound">
          <view class="bound__name">已绑定员工档案</view>
          <view class="st-muted">今日待接 {{ entry.pendingCount ?? 0 }} 个任务</view>
          <view class="st-btn" @tap="enter">进入工作台</view>
        </view>

        <view v-else class="st-card">
          <view class="st-row">
            <text class="st-label">门店码</text>
            <input v-model="scene" class="st-input" placeholder="扫码后自动带入，如 bind:1" />
          </view>
          <view class="st-row">
            <text class="st-label">手机号</text>
            <input v-model="phone" class="st-input" type="number" :maxlength="11" placeholder="员工档案手机号" />
          </view>
          <view class="st-row">
            <text class="st-label">验证码</text>
            <input v-model="smsCode" class="st-input" type="number" :maxlength="8" placeholder="演示环境 123456" />
          </view>
        </view>

        <view v-if="error" class="st-error">{{ error }}</view>

        <view class="st-btn" :class="{ 'is-disabled': submitting }" @tap="!submitting && submit()">
          {{ submitting ? '绑定中…' : '确认绑定' }}
        </view>

        <view class="tips">
          <view>1. 请用门店员工二维码扫码进入本页；</view>
          <view>2. 手机号需与门店员工档案一致，由店长维护；</view>
          <view>3. 绑定失败请核对手机号，或联系店长。</view>
        </view>
        <view class="st-muted">邀请码绑定与自助换绑暂未开放（需门店端生成），请联系店长。</view>
      </template>
    </view>
  </view>
</template>

<style lang="scss" scoped>
@import '../../styles/staff.scss';

.bound {
  padding: 28rpx 26rpx;
}

.bound__name {
  color: $m-ink;
  font-size: 32rpx;
  font-weight: 650;
  margin-bottom: 8rpx;
}

.tips {
  margin: 20rpx 6rpx;
  color: $m-muted;
  font-size: 22rpx;
  line-height: 1.9;
}

.is-disabled {
  opacity: 0.5;
}
</style>
