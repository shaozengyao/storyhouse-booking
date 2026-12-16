<script setup lang="ts">
import { ref } from 'vue';
import { onShow } from '@dcloudio/uni-app';
import StaffTabbar from '../../components/staff-tabbar.vue';
import {
  ensureStaffSession,
  fetchPending,
  fetchStaffMe,
  fetchTasks,
  type StaffProfile,
} from '@/utils/staff-api';

const profile = ref<StaffProfile | null>(null);
const approvalCount = ref(0);
const taskDot = ref(false);
const loading = ref(false);

async function load(): Promise<void> {
  loading.value = true;
  try {
    profile.value = await fetchStaffMe();
    if (profile.value?.canApprove) {
      const pending = await fetchPending();
      approvalCount.value = pending.leaves.length + pending.appeals.length;
    }
    try {
      const today = await fetchTasks();
      taskDot.value = today.items.some((item) => item.status === 'OPEN' || item.action === 'ACCEPT');
    } catch {
      taskDot.value = false;
    }
  } catch {
    profile.value = null;
  } finally {
    loading.value = false;
  }
}

function go(url: string): void {
  uni.reLaunch({ url });
}

function backToPlayer(): void {
  uni.switchTab({ url: '/pages/profile/index' });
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
        <view class="st-nav__title">我的</view>
        <view class="st-nav__sub">员工身份、收入与审批入口</view>
      </view>
      <text class="st-link" @tap="backToPlayer">返回玩家版</text>
    </view>

    <view class="st-body">
      <view v-if="profile" class="st-card identity">
        <view class="identity__name">{{ profile.name }} · {{ profile.roleLabel }}</view>
        <view class="st-muted">{{ profile.shopName }} · {{ profile.phoneMasked }}</view>
        <view v-if="profile.status !== 'ACTIVE'" class="st-error">账号已停用，请联系店长</view>
      </view>
      <view v-else-if="loading" class="st-empty">正在加载…</view>
      <view v-else class="st-empty">未获取到员工档案，请返回绑定页重试</view>

      <view class="st-card">
        <view class="st-row menu" @tap="go('/staff/pages/schedule/index')">
          <text>我的场次</text>
          <text class="st-muted">›</text>
        </view>
        <view class="st-row menu" @tap="go('/staff/pages/shift/index')">
          <text>换班申请</text>
          <text class="st-muted">›</text>
        </view>
        <view class="st-row menu" @tap="go('/staff/pages/income/index')">
          <text>我的收入</text>
          <text class="st-muted">›</text>
        </view>
        <view
          v-if="profile?.canApprove"
          class="st-row menu"
          @tap="go('/staff/pages/approve/index')"
        >
          <text>审批中心</text>
          <view class="menu__right">
            <text v-if="approvalCount > 0" class="st-tag st-tag--pending">{{ approvalCount }}</text>
            <text class="st-muted">›</text>
          </view>
        </view>
        <view class="st-row menu">
          <text>换绑微信</text>
          <text class="st-muted">联系店长</text>
        </view>
      </view>

      <view class="st-btn st-btn--ghost" @tap="backToPlayer">返回玩家版</view>
      <view class="st-muted tips">员工端不支持自助解绑；换绑、停用均由店长在门店端处理并留痕。</view>
    </view>

    <StaffTabbar active="my" :approval-count="approvalCount" :task-dot="taskDot" />
  </view>
</template>

<style lang="scss" scoped>
@import '../../styles/staff.scss';

.identity {
  padding: 28rpx 26rpx;
}

.identity__name {
  color: $m-ink;
  font-size: 34rpx;
  font-weight: 650;
  margin-bottom: 10rpx;
}

.menu {
  min-height: 96rpx;
  font-size: 27rpx;
  color: $m-ink;
}

.menu__right {
  display: flex;
  align-items: center;
  gap: 14rpx;
}

.tips {
  margin: 6rpx 8rpx 40rpx;
  line-height: 1.8;
}
</style>
