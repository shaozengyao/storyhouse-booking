<script setup lang="ts">
import { computed, ref } from 'vue';
import { onShow } from '@dcloudio/uni-app';
import { api, ensureLogin } from '@/utils/api';

interface FavoriteShop {
  targetId: string;
  shopId: string;
  name: string;
  city: string;
  address: string;
  createdAt: string | null;
}

const list = ref<FavoriteShop[]>([]);
const loading = ref(true);
const error = ref('');
const busyId = ref('');
const motionOn = ref(uni.getStorageSync('sh_motion') !== 'off');
const rootClass = computed(() => (motionOn.value ? 'sh-page' : 'sh-page reduce-motion'));

function goBack(): void {
  uni.navigateBack({ fail: () => uni.switchTab({ url: '/pages/profile/index' }) });
}

function goShop(shopId: string): void {
  uni.navigateTo({ url: `/pages/shop/index?id=${shopId}` });
}

function goHome(): void {
  uni.switchTab({ url: '/pages/home/index' });
}

async function load(): Promise<void> {
  loading.value = true;
  error.value = '';
  try {
    await ensureLogin();
    const res = await api.listFavorites('SHOP');
    list.value = res.data.list;
  } catch (err) {
    error.value = (err as Error).message;
  } finally {
    loading.value = false;
  }
}

/** 取消关注：服务端软删除，本地即时移除；失败回滚并提示 */
async function unfollow(shop: FavoriteShop): Promise<void> {
  if (busyId.value) {
    return;
  }
  busyId.value = shop.targetId;
  const snapshot = list.value;
  list.value = list.value.filter((item) => item.targetId !== shop.targetId);
  try {
    const res = await api.toggleFavorite({ targetType: 'SHOP', targetId: shop.targetId });
    uni.showToast({ title: res.data.message || '已取消关注，不再提醒', icon: 'none' });
    if (res.data.favorited) {
      list.value = snapshot;
    }
  } catch (err) {
    list.value = snapshot;
    uni.showToast({ title: (err as Error).message, icon: 'none' });
  } finally {
    busyId.value = '';
  }
}

onShow(() => {
  void load();
});
</script>

<template>
  <view :class="rootClass">
    <view class="sh-nav">
      <view class="sh-nav__back" @tap="goBack">‹</view>
      <view class="sh-nav__title">关注与提醒</view>
      <view class="nav-space" />
    </view>

    <view class="hint">只在新场次上架时提醒，不推送营销消息；每个门店每天最多 1 条。</view>

    <view v-if="loading" class="list">
      <view v-for="i in 2" :key="i" class="card skeleton" />
    </view>
    <view v-else-if="error" class="error">
      {{ error }}
      <view class="sh-btn sh-btn--ghost retry" @tap="load">重试</view>
    </view>
    <view v-else-if="list.length" class="list">
      <view v-for="item in list" :key="item.targetId" class="card">
        <view class="card__main" @tap="goShop(item.shopId)">
          <view class="card__name">{{ item.name }}</view>
          <view class="card__meta">{{ item.city }} · {{ item.address }}</view>
        </view>
        <view
          class="card__action"
          :class="{ 'card__action--busy': busyId === item.targetId }"
          @tap="unfollow(item)"
        >
          取消关注
        </view>
      </view>
    </view>
    <view v-else class="empty">
      <view class="empty__title">还没有关注的门店，去门店页点「关注」</view>
      <view class="empty__sub">关注后新场次开场前会收到站内提醒</view>
      <view class="sh-btn sh-btn--ghost empty__btn" @tap="goHome">去首页看看</view>
    </view>
  </view>
</template>

<style lang="scss" scoped>
.nav-space {
  width: 64rpx;
}

.hint {
  margin-top: 20rpx;
  color: $m-faint;
  font-size: 21rpx;
  line-height: 1.6;
}

.list {
  display: flex;
  flex-direction: column;
  gap: 18rpx;
  margin-top: 22rpx;
}

.card {
  display: flex;
  align-items: center;
  gap: 18rpx;
  padding: 24rpx;
  border: 1rpx solid $m-line;
  border-radius: 24rpx;
  background: $m-card;
}

.card__main {
  flex: 1;
  min-width: 0;
}

.card__name {
  color: $m-ink;
  font-size: 28rpx;
  font-weight: 600;
}

.card__meta {
  margin-top: 6rpx;
  color: $m-muted;
  font-size: 21rpx;
  line-height: 1.5;
}

.card__action {
  flex: none;
  height: 64rpx;
  padding: 0 22rpx;
  border: 1rpx solid $m-line;
  border-radius: 18rpx;
  color: $m-muted;
  font-size: 22rpx;
  display: flex;
  align-items: center;
}

.card__action--busy {
  opacity: 0.5;
}

.empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12rpx;
  padding: 130rpx 24rpx;
}

.empty__title {
  color: $m-ink;
  font-size: 28rpx;
  font-weight: 600;
  text-align: center;
}

.empty__sub {
  color: $m-muted;
  font-size: 22rpx;
  text-align: center;
}

.empty__btn {
  margin-top: 18rpx;
  width: 260rpx;
}

.error {
  margin-top: 30rpx;
  color: $m-red;
  font-size: 24rpx;
}

.retry {
  margin-top: 20rpx;
}

.skeleton {
  height: 120rpx;
}
</style>
