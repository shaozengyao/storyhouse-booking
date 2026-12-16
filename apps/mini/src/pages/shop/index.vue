<script setup lang="ts">
import { computed, ref } from 'vue';
import { onLoad } from '@dcloudio/uni-app';
import type { Shop, Theme } from '@storyhouse/types';
import PromoBannerStrip from '@/components/PromoBannerStrip.vue';
import { api, ensureLogin } from '@/utils/api';
import { money } from '@/utils/format';

const shopId = ref('');
const shop = ref<Shop | null>(null);
const themes = ref<Theme[]>([]);
const loading = ref(true);
const error = ref('');
const notFound = ref(false);
const favorited = ref(false);
const followBusy = ref(false);
const motionOn = ref(uni.getStorageSync('sh_motion') !== 'off');
const rootClass = computed(() => (motionOn.value ? 'sh-page' : 'sh-page reduce-motion'));
const businessHours = computed(() => {
  const open = shop.value?.businessOpenTime ? String(shop.value.businessOpenTime).slice(0, 5) : '';
  const close = shop.value?.businessCloseTime ? String(shop.value.businessCloseTime).slice(0, 5) : '';
  return open && close ? `${open} – ${close}` : '';
});

function goBack(): void {
  uni.navigateBack({ fail: () => uni.switchTab({ url: '/pages/home/index' }) });
}

function goHome(): void {
  uni.switchTab({ url: '/pages/home/index' });
}

function openTheme(themeId: string): void {
  uni.navigateTo({ url: `/pages/theme/index?id=${themeId}` });
}

/** 坐标缺失时降级为复制地址（规格 §2.2 PL-02） */
function openNavigation(): void {
  if (!shop.value) return;
  const location = shop.value as unknown as { latitude?: number; longitude?: number };
  if (typeof location.latitude === 'number' && typeof location.longitude === 'number') {
    uni.openLocation({
      latitude: location.latitude,
      longitude: location.longitude,
      name: shop.value.name,
      address: shop.value.address,
    });
    return;
  }
  uni.setClipboardData({
    data: shop.value.address,
    success: () => uni.showToast({ title: '地址已复制', icon: 'none' }),
    fail: () => uni.showToast({ title: '复制失败，请手动记录地址', icon: 'none' }),
  });
}

function callShop(): void {
  if (!shop.value?.phone) return;
  uni.makePhoneCall({ phoneNumber: shop.value.phone, fail: () => undefined });
}

async function toggleFollow(): Promise<void> {
  if (followBusy.value || !shopId.value) return;
  followBusy.value = true;
  try {
    await ensureLogin();
    const res = await api.toggleFavorite({ targetType: 'SHOP', targetId: shopId.value });
    favorited.value = res.data.favorited;
    uni.showToast({ title: res.data.message, icon: 'none' });
  } catch (err) {
    uni.showToast({ title: (err as Error).message, icon: 'none' });
  } finally {
    followBusy.value = false;
  }
}

async function loadFollowState(): Promise<void> {
  try {
    const res = await api.listFavorites('SHOP');
    favorited.value = res.data.list.some((item) => item.shopId === shopId.value);
  } catch {
    favorited.value = false;
  }
}

async function load(): Promise<void> {
  if (!shopId.value) {
    error.value = '缺少门店信息，请从小程序码或分享进入';
    loading.value = false;
    return;
  }
  loading.value = true;
  error.value = '';
  notFound.value = false;
  try {
    const shopRes = await api.getShop(shopId.value);
    shop.value = shopRes.data;
    try {
      const themeRes = await api.listThemes(shopId.value);
      themes.value = themeRes.data;
    } catch {
      themes.value = [];
    }
    void loadFollowState();
  } catch (err) {
    const message = (err as Error).message ?? '';
    if (message.includes('门店')) {
      notFound.value = true;
    } else {
      error.value = message || '网络异常，请稍后重试';
    }
  } finally {
    loading.value = false;
  }
}

function openAllSlots(): void {
  if (!themes.value.length) return;
  uni.navigateTo({
    url: `/pages/slots/index?shopId=${shopId.value}&themeId=${themes.value[0].id}`,
  });
}

onLoad((options) => {
  shopId.value = String(options?.id ?? '');
  void load();
});
</script>

<template>
  <view :class="rootClass">
    <view class="sh-nav">
      <view class="sh-nav__back" @tap="goBack">‹</view>
      <view class="sh-nav__title">门店</view>
      <view class="nav-space" />
    </view>

    <template v-if="loading">
      <view v-for="i in 3" :key="i" class="line skeleton" />
    </template>

    <view v-else-if="notFound" class="state">
      <view class="state__title">门店暂时无法访问</view>
      <view class="state__sub">门店可能已停用，去看看其他门店的场次</view>
      <view class="sh-btn sh-btn--ghost state__btn" @tap="goHome">返回首页</view>
    </view>

    <view v-else-if="error" class="state">
      <view class="state__title">{{ error }}</view>
      <view v-if="shop?.phone" class="state__phone sh-mono">{{ shop.phone }}</view>
      <view class="sh-btn sh-btn--ghost state__btn" @tap="load">重试</view>
    </view>

    <template v-else-if="shop">
      <view class="head">
        <view class="head__main">
          <view class="head__name">{{ shop.name }}</view>
          <view class="head__city">{{ shop.city }}</view>
        </view>
        <view class="head__follow" :class="{ 'head__follow--on': favorited }" @tap="toggleFollow">
          {{ favorited ? '已关注' : '关注' }}
        </view>
      </view>

      <PromoBannerStrip :shop-id="shopId" position="MINI_SHOP" :limit="1" />

      <view class="card">
        <view class="row row--tap" @tap="openNavigation">
          <text class="row__label">地址</text>
          <text class="row__value">{{ shop.address }}</text>
          <text class="row__action">导航 ›</text>
        </view>
        <view class="row">
          <text class="row__label">营业时间</text>
          <text class="row__value">{{ businessHours || '营业时间以门店公告为准' }}</text>
        </view>
        <view v-if="shop.phone" class="row row--tap" @tap="callShop">
          <text class="row__label">电话</text>
          <text class="row__value sh-mono">{{ shop.phone }}</text>
          <text class="row__action">拨打 ›</text>
        </view>
      </view>

      <view class="section">
        <view class="section__head">
          <text class="section__title">在演主题</text>
          <text class="section__more">{{ themes.length }} 部</text>
        </view>
        <view v-if="themes.length" class="themes">
          <view v-for="theme in themes" :key="theme.id" class="theme" @tap="openTheme(theme.id)">
            <view class="theme__body">
              <view class="theme__name">{{ theme.name }}</view>
              <view class="theme__desc">{{ theme.description }}</view>
              <view class="theme__meta">
                <text>{{ theme.durationMin }} 分钟</text>
                <text>·</text>
                <text>{{ theme.minPlayers }}–{{ theme.maxPlayers }} 人</text>
                <text>·</text>
                <text>{{ theme.ageMin }}+</text>
              </view>
              <view class="theme__foot">
                <text class="theme__price sh-mono">{{ money(theme.priceSeat) }}<text class="unit">起</text></text>
                <text class="theme__next">{{ theme.nextSlotAt ? '可约' : '待排期' }}</text>
              </view>
            </view>
          </view>
        </view>
        <view v-else class="empty">这家店正在筹备新戏，先看看其他门店</view>
      </view>

      <view class="sh-bottom-bar">
        <view class="sh-btn flex1" :class="{ 'sh-btn--disabled': !themes.length }" @tap="openAllSlots">
          查看全部场次
        </view>
      </view>
    </template>
  </view>
</template>

<style lang="scss" scoped>
.nav-space {
  width: 64rpx;
}

.line {
  height: 120rpx;
  margin-top: 20rpx;
}

.head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 18rpx;
  margin-top: 20rpx;
}

.head__name {
  color: $m-ink;
  font-family: 'Noto Serif CJK SC', 'Songti SC', serif;
  font-size: 44rpx;
  letter-spacing: 0.04em;
}

.head__city {
  margin-top: 4rpx;
  color: $m-muted;
  font-size: 22rpx;
}

.head__follow {
  flex: none;
  height: 64rpx;
  padding: 0 24rpx;
  border: 1rpx solid $m-brandline;
  border-radius: 999rpx;
  background: $m-tint;
  color: $m-brand;
  font-size: 23rpx;
  display: flex;
  align-items: center;
}

.head__follow--on {
  background: transparent;
  border-color: $m-line;
  color: $m-muted;
}

.card {
  margin-top: 22rpx;
  padding: 4rpx 24rpx;
  border: 1rpx solid $m-line;
  border-radius: 26rpx;
  background: $m-card;
}

.row {
  display: flex;
  align-items: baseline;
  gap: 16rpx;
  padding: 20rpx 0;
  border-bottom: 1rpx solid $m-line2;
}

.row:last-child {
  border-bottom: none;
}

.row__label {
  flex: none;
  width: 132rpx;
  color: $m-muted;
  font-size: 22rpx;
}

.row__value {
  flex: 1;
  color: $m-ink2;
  font-size: 23rpx;
  line-height: 1.5;
}

.row__action {
  flex: none;
  color: $m-brand;
  font-size: 21rpx;
}

.section {
  margin-top: 34rpx;
}

.section__head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  margin-bottom: 16rpx;
}

.section__title {
  color: $m-ink;
  font-size: 28rpx;
  font-weight: 650;
}

.section__more {
  color: $m-muted;
  font-size: 21rpx;
}

.themes {
  display: flex;
  flex-direction: column;
  gap: 16rpx;
}

.theme {
  border: 1rpx solid $m-line;
  border-radius: 24rpx;
  background: $m-card;
}

.theme__body {
  padding: 22rpx 24rpx;
}

.theme__name {
  color: $m-ink;
  font-size: 29rpx;
  font-weight: 650;
}

.theme__desc {
  margin-top: 6rpx;
  color: $m-ink2;
  font-size: 22rpx;
  line-height: 1.5;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.theme__meta {
  display: flex;
  gap: 8rpx;
  margin-top: 10rpx;
  color: $m-muted;
  font-size: 21rpx;
}

.theme__foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-top: 14rpx;
}

.theme__price {
  color: $m-amber;
  font-size: 28rpx;
  font-weight: 600;
}

.unit {
  margin-left: 4rpx;
  color: $m-muted;
  font-size: 19rpx;
}

.theme__next {
  padding: 4rpx 14rpx;
  border: 1rpx solid $m-brandline;
  border-radius: 999rpx;
  color: $m-brand;
  font-size: 19rpx;
}

.empty {
  padding: 40rpx 24rpx;
  border: 1rpx solid $m-line;
  border-radius: 24rpx;
  background: $m-card;
  color: $m-faint;
  font-size: 23rpx;
  text-align: center;
}

.state {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12rpx;
  padding: 140rpx 24rpx;
  text-align: center;
}

.state__title {
  color: $m-ink;
  font-size: 30rpx;
  font-weight: 600;
}

.state__sub {
  color: $m-muted;
  font-size: 22rpx;
}

.state__phone {
  color: $m-brand;
  font-size: 24rpx;
}

.state__btn {
  width: 260rpx;
  margin-top: 18rpx;
}

.flex1 {
  flex: 1;
}
</style>
