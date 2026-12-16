<script setup lang="ts">
import { computed, ref } from 'vue';
import { onShow } from '@dcloudio/uni-app';
import type { MiniMessage } from '@storyhouse/types';
import { api, ensureLogin } from '@/utils/api';
import { cachedUnread, refreshUnread } from '@/utils/unread';

const tabs = [
  { key: 'ALL', label: '全部' },
  { key: 'GROUP', label: '拼场' },
  { key: 'ORDER', label: '订单' },
  { key: 'CAST', label: '角色' },
  { key: 'REFUND', label: '退款' },
  { key: 'SYSTEM', label: '系统' },
] as const;

type MessageGroupKey = (typeof tabs)[number]['key'];

const messages = ref<MiniMessage[]>([]);
const loading = ref(true);
const error = ref('');
const group = ref<MessageGroupKey>('ALL');
const unread = ref(cachedUnread());

const unreadTotal = computed(() => unread.value.count);
const groupCount = (key: string): number => {
  if (key === 'ALL') return unread.value.count;
  return unread.value.groups?.[key] ?? 0;
};

function timeLabel(value: string): string {
  return String(value ?? '').slice(5, 16).replace('T', ' ');
}

async function load(): Promise<void> {
  loading.value = true;
  error.value = '';
  try {
    await ensureLogin();
    const res = await api.listMessages({ group: group.value, limit: 20 });
    messages.value = res.data.list;
    unread.value = await refreshUnread();
  } catch (err) {
    error.value = (err as Error).message;
  } finally {
    loading.value = false;
  }
}

async function switchTab(key: MessageGroupKey): Promise<void> {
  if (group.value === key) return;
  group.value = key;
  await load();
}

function openByAction(message: MiniMessage): void {
  if (message.actionType === 'ORDER' && message.orderId) {
    uni.navigateTo({ url: `/pages/order-detail/index?orderId=${message.orderId}` });
    return;
  }
  if (message.actionType === 'SLOT') {
    const query = message.slotId ? `slotId=${message.slotId}` : `orderId=${message.orderId ?? ''}`;
    uni.navigateTo({ url: `/pages/share/index?${query}` });
    return;
  }
  uni.switchTab({ url: '/pages/home/index' });
}

async function onTap(message: MiniMessage): Promise<void> {
  if (!message.read) {
    const snapshot = messages.value;
    messages.value = messages.value.map((item) =>
      item.id === message.id ? { ...item, read: true } : item,
    );
    unread.value = {
      count: Math.max(0, unread.value.count - 1),
      groups: {
        ...unread.value.groups,
        [message.group]: Math.max(0, (unread.value.groups?.[message.group] ?? 0) - 1),
      },
    };
    try {
      await api.readMessage(message.id);
      unread.value = await refreshUnread();
    } catch {
      messages.value = snapshot;
      unread.value = await refreshUnread();
      uni.showToast({ title: '已读状态未保存，请重试', icon: 'none' });
      return;
    }
  }
  openByAction(message);
}

async function readAll(): Promise<void> {
  if (unreadTotal.value <= 0) return;
  const confirmed = await new Promise<boolean>((resolve) => {
    uni.showModal({
      title: '全部已读',
      content: `将 ${unreadTotal.value} 条消息标为已读？`,
      confirmText: '全部已读',
      success: (res) => resolve(Boolean(res.confirm)),
      fail: () => resolve(false),
    });
  });
  if (!confirmed) return;
  try {
    await api.readAllMessages();
    messages.value = messages.value.map((item) => ({ ...item, read: true }));
    unread.value = await refreshUnread();
    uni.showToast({ title: '已全部标为已读', icon: 'none' });
  } catch {
    uni.showToast({ title: '已读状态未保存，请重试', icon: 'none' });
  }
}

function goHome(): void {
  uni.switchTab({ url: '/pages/home/index' });
}

onShow(() => {
  void load();
});
</script>

<template>
  <view class="sh-page">
    <view class="head">
      <view class="head__title">消息中心</view>
      <view v-if="unreadTotal > 0" class="head__action" @tap="readAll">全部已读</view>
    </view>

    <view class="tabs">
      <view
        v-for="item in tabs"
        :key="item.key"
        class="tab"
        :class="{ 'tab--on': group === item.key }"
        @tap="switchTab(item.key)"
      >
        <text>{{ item.label }}</text>
        <text v-if="groupCount(item.key) > 0" class="tab__count">{{ groupCount(item.key) }}</text>
      </view>
    </view>

    <view v-if="loading" class="list">
      <view v-for="i in 3" :key="i" class="msg skeleton" />
    </view>
    <view v-else-if="error" class="error">
      {{ error }}
      <view class="sh-btn sh-btn--ghost retry" @tap="load">重试</view>
    </view>
    <view v-else-if="messages.length" class="list">
      <view
        v-for="message in messages"
        :key="message.id"
        class="msg"
        :class="{ 'msg--read': message.read }"
        @tap="onTap(message)"
      >
        <view class="msg__dot" :class="`dot--${message.group.toLowerCase()}`" />
        <view class="msg__body">
          <view class="msg__head">
            <text class="msg__title">{{ message.title }}</text>
            <text class="msg__time">{{ timeLabel(message.createdAt) }}</text>
          </view>
          <view class="msg__text">{{ message.body }}</view>
          <view class="msg__foot">
            <text class="msg__tag">{{ message.actionLabel }}</text>
          </view>
        </view>
      </view>
      <view class="list-end">没有更多了</view>
    </view>
    <view v-else class="empty">
      <view class="empty__title">{{ group === 'ALL' ? '还没有消息' : '这个分类还没有消息' }}</view>
      <view class="empty__sub">成局、角色、截止与退款进度会在这里通知你</view>
      <view class="sh-btn sh-btn--ghost" @tap="goHome">去看看今晚的场次</view>
    </view>
  </view>
</template>

<style lang="scss" scoped>
.head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 24rpx 0 12rpx;
}

.head__title {
  color: $m-ink;
  font-size: 40rpx;
  font-weight: 650;
}

.head__action {
  color: $m-brand;
  font-size: 24rpx;
}

.tabs {
  display: flex;
  gap: 12rpx;
  padding: 8rpx 0 16rpx;
}

.tab {
  display: flex;
  align-items: center;
  gap: 6rpx;
  padding: 8rpx 18rpx;
  border: 1rpx solid $m-line;
  border-radius: 999rpx;
  color: $m-muted;
  font-size: 23rpx;
}

.tab--on {
  border-color: $m-brandline;
  background: $m-tint;
  color: $m-ink;
}

.tab__count {
  min-width: 28rpx;
  padding: 0 8rpx;
  border-radius: 999rpx;
  background: $m-brand;
  color: #0d1416;
  font-size: 19rpx;
  line-height: 28rpx;
  text-align: center;
}

.list {
  display: flex;
  flex-direction: column;
  gap: 16rpx;
}

.msg {
  position: relative;
  display: flex;
  gap: 16rpx;
  padding: 22rpx 20rpx;
  border: 1rpx solid $m-line;
  border-radius: 22rpx;
  background: $m-card;
}

.msg--read {
  opacity: 0.72;
}

.msg__dot {
  width: 14rpx;
  height: 14rpx;
  margin-top: 10rpx;
  border-radius: 50%;
  background: $m-brand;
  flex: none;
}

.msg--read .msg__dot {
  background: $m-line;
}

.dot--group {
  background: #e6b566;
}

.dot--refund {
  background: $m-muted;
}

.dot--cast {
  background: #3fd1b4;
}

.msg__body {
  flex: 1;
  min-width: 0;
}

.msg__head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12rpx;
}

.msg__title {
  color: $m-ink;
  font-size: 27rpx;
  font-weight: 600;
}

.msg__time {
  color: $m-faint;
  font-size: 20rpx;
  font-family: ui-monospace, monospace;
}

.msg__text {
  display: -webkit-box;
  margin-top: 4rpx;
  overflow: hidden;
  color: $m-muted;
  font-size: 23rpx;
  line-height: 1.6;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}

.msg__foot {
  margin-top: 8rpx;
}

.msg__tag {
  display: inline-flex;
  align-items: center;
  min-height: 44px;
  padding: 0 20rpx;
  border: 1rpx solid $m-brandline;
  border-radius: 999rpx;
  color: $m-brand;
  font-size: 22rpx;
}

.list-end {
  padding: 20rpx 0;
  color: $m-faint;
  font-size: 20rpx;
  text-align: center;
}

.empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 14rpx;
  padding: 120rpx 24rpx;
  color: $m-muted;
}

.empty__title {
  color: $m-ink;
  font-size: 30rpx;
  font-weight: 600;
}

.empty__sub {
  font-size: 23rpx;
}

.retry {
  margin-top: 16rpx;
}

.skeleton {
  height: 150rpx;
  background: linear-gradient(90deg, $m-card, $m-tint, $m-card);
  opacity: 0.5;
}
</style>
