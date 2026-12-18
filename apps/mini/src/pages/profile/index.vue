<script setup lang="ts">
import { ref } from 'vue';
import { onShow } from '@dcloudio/uni-app';
import { ensureLogin, getUserName } from '@/utils/api';
import { DEMO_MODE } from '@/utils/features';
import { fetchStaffEntry } from '@/utils/staff-api';
import { refreshUnread } from '@/utils/unread';

const nickname = ref(getUserName() || '玩家');
const logged = ref(false);
const unreadCount = ref(0);
/** N-20 角色确认未读：在「我的角色」入口单独提示 */
const castUnread = ref(0);
const motionOn = ref(uni.getStorageSync('sh_motion') !== 'off');
const staffEntry = ref<{
  bound: boolean;
  pendingCount?: number;
  canApprove?: boolean;
  staff?: { name: string; roleLabel: string; shopName: string };
} | null>(null);

function openStaff(): void {
  uni.navigateTo({ url: '/staff/pages/home/index' });
}

function openApprove(): void {
  uni.navigateTo({ url: '/staff/pages/approve/index' });
}

async function openOrders(): Promise<void> {
  uni.switchTab({ url: '/pages/orders/index' });
}

function openMessages(): void {
  uni.navigateTo({ url: '/pages/messages/index' });
}

function openPage(url: string): void {
  uni.navigateTo({ url });
}

function openBox(): void {
  uni.navigateTo({ url: '/pages/box/index' });
}

function toggleMotion(event: Event): void {
  const detail = (event as unknown as { detail: { value: boolean } }).detail;
  motionOn.value = Boolean(detail?.value);
  uni.setStorageSync('sh_motion', motionOn.value ? 'on' : 'off');
}

onShow(async () => {
  try {
    await ensureLogin();
    logged.value = true;
    nickname.value = getUserName() || '玩家';
    const unread = await refreshUnread();
    unreadCount.value = unread.count;
    castUnread.value = unread.groups?.CAST ?? 0;
    try {
      const entry = await fetchStaffEntry();
      staffEntry.value = entry.featureEnabled && entry.bound ? entry : null;
      if (staffEntry.value) {
        // 仅已绑定触发分包预下载，失败静默不阻塞玩家
        const loader = (
          uni as unknown as { loadSubpackage?: (options: { name: string; fail?: () => void }) => void }
        ).loadSubpackage;
        loader?.({ name: 'staff', fail: () => undefined });
      }
    } catch {
      staffEntry.value = null;
    }
  } catch {
    logged.value = false;
  }
});
</script>

<template>
  <view class="sh-page">
    <view class="profile">
      <view class="avatar">{{ nickname.slice(0, 1) }}</view>
      <view>
        <view class="name">{{ nickname }}</view>
        <view class="sub">{{ logged ? '已登录' : '未登录' }}</view>
      </view>
    </view>

    <view v-if="staffEntry" class="staff-entry">
      <view class="staff-entry__main" @tap="openStaff">
        <view>
          <view class="staff-entry__title">后台通行证</view>
          <view class="staff-entry__sub">
            {{ staffEntry.staff?.shopName }} · {{ staffEntry.staff?.roleLabel }} · 仅员工可见
          </view>
        </view>
        <view class="staff-entry__right">
          <text v-if="(staffEntry.pendingCount ?? 0) > 0" class="badge">
            {{ (staffEntry.pendingCount ?? 0) > 99 ? '99+' : staffEntry.pendingCount }}
          </text>
          <text class="arrow">›</text>
        </view>
      </view>
      <view v-if="staffEntry.canApprove" class="staff-entry__approve" @tap="openApprove">
        审批待办
      </view>
    </view>

    <view class="cells">
      <view class="cell" @tap="openMessages">
        <text>消息中心</text>
        <view class="cell__right">
          <text v-if="unreadCount > 0" class="badge">{{ unreadCount > 99 ? '99+' : unreadCount }}</text>
          <text class="arrow">›</text>
        </view>
      </view>
      <view class="cell" @tap="openBox">
        <view>
          <text>我的道具箱</text>
          <text class="cell__sub">本场角色卡和道具在这里</text>
        </view>
        <text class="arrow">›</text>
      </view>
      <view class="cell" @tap="openOrders">
        <text>票根夹</text><text class="arrow">›</text>
      </view>
      <view class="cell" @tap="openPage('/pages/my-characters/index')">
        <view>
          <text>试装概念卡</text>
          <text class="cell__sub">不是本场角色</text>
        </view>
        <view class="cell__right">
          <text v-if="castUnread > 0" class="badge">{{ castUnread > 99 ? '99+' : castUnread }}</text>
          <text class="arrow">›</text>
        </view>
      </view>
      <view class="cell" @tap="openPage('/pages/favorites/index')">
        <text>关注与提醒</text><text class="arrow">›</text>
      </view>
      <view class="cell" @tap="openPage('/pages/help/index')">
        <text>客服与帮助</text><text class="arrow">›</text>
      </view>
      <view class="cell" @tap="openPage('/pages/legal/index')">
        <text>协议与隐私</text><text class="arrow">›</text>
      </view>
      <view class="cell" @tap="openPage('/pages/account-close/index')">
        <text>账号注销</text><text class="arrow">›</text>
      </view>
      <view class="cell">
        <text>动效</text>
        <switch :checked="motionOn" color="#E6B45C" @change="toggleMotion" />
      </view>
    </view>

    <view v-if="DEMO_MODE" class="note">V2.0 骨架：微信授权、订阅消息与优惠券将在后续版本接入。</view>
  </view>
</template>

<style lang="scss" scoped>
.profile {
  margin-top: 24rpx;
  padding: 28rpx;
  border: 1rpx solid $m-line;
  border-radius: 28rpx;
  background: $m-card;
  display: flex;
  align-items: center;
  gap: 20rpx;
}

.avatar {
  width: 92rpx;
  height: 92rpx;
  border-radius: 50%;
  background: $m-tint;
  border: 1rpx solid $m-brandline;
  color: $m-brand;
  font-size: 36rpx;
  font-weight: 700;
  display: flex;
  align-items: center;
  justify-content: center;
}

.name {
  color: $m-ink;
  font-size: 32rpx;
  font-weight: 650;
}

.sub {
  margin-top: 4rpx;
  color: $m-muted;
  font-size: 21rpx;
}

.cells {
  margin-top: 24rpx;
  border: 1rpx solid $m-line;
  border-radius: 24rpx;
  background: $m-card;
  overflow: hidden;
}

.cell {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 28rpx 24rpx;
  border-bottom: 1rpx solid $m-line2;
  color: $m-ink2;
  font-size: 25rpx;
}

.cell:last-child {
  border-bottom: none;
}

.arrow {
  color: $m-faint;
}

.cell__right {
  display: flex;
  align-items: center;
  gap: 12rpx;
}

.cell__sub {
  display: block;
  margin-top: 4rpx;
  font-size: 21rpx;
  color: $i-muted;
}

.badge {
  min-width: 32rpx;
  padding: 0 10rpx;
  border-radius: 999rpx;
  background: $m-brand;
  color: #0d1416;
  font-family: ui-monospace, monospace;
  font-size: 20rpx;
  line-height: 32rpx;
  text-align: center;
}

.note {
  margin-top: 24rpx;
  color: $m-faint;
  font-size: 20rpx;
  line-height: 1.7;
}

.staff-entry {
  margin-top: 20rpx;
  border: 1rpx solid $m-brandline;
  border-radius: 24rpx;
  background: $m-card;
  overflow: hidden;
}

.staff-entry__main {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 26rpx 24rpx;
}

.staff-entry__title {
  color: $m-ink;
  font-size: 27rpx;
  font-weight: 650;
}

.staff-entry__sub {
  margin-top: 4rpx;
  color: $m-muted;
  font-size: 21rpx;
}

.staff-entry__right {
  display: flex;
  align-items: center;
  gap: 12rpx;
}

.staff-entry__approve {
  padding: 20rpx 24rpx;
  border-top: 1rpx solid $m-line2;
  color: $m-brand;
  font-size: 23rpx;
}
</style>
