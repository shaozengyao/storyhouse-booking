<script setup lang="ts">
import { computed, ref } from 'vue';
import { onLoad } from '@dcloudio/uni-app';
import type { DailyOffer } from '@storyhouse/types';
import { api } from '@/utils/api';
import { dayChip, money, timeOf } from '@/utils/format';
import { resolveShopContext } from '@/utils/shop-context';
import { orderModeOf } from '@/utils/order-pricing';

const shopId = ref('');

const dates = Array.from({ length: 3 }, (_, index) => {
  const chip = dayChip(index);
  return { ...chip, week: index === 0 ? '今天' : index === 1 ? '明天' : '后天' };
});
const activeDate = ref(dates[0].date);
const offers = ref<DailyOffer[]>([]);
const loading = ref(true);
const error = ref('');
const motionOn = ref(uni.getStorageSync('sh_motion') !== 'off');
const rootClass = computed(() => (motionOn.value ? 'sh-page' : 'sh-page reduce-motion'));

const statusLabels: Record<string, string> = {
  GROUPABLE: '可拼',
  PACKAGE: '可包',
  FULL: '已满',
  CLOSED: '已截止',
  GROUPED: '已成局',
};

async function load(): Promise<void> {
  loading.value = true;
  error.value = '';
  try {
    if (!shopId.value) {
      const context = await resolveShopContext();
      shopId.value = context?.shopId ?? '';
    }
    if (!shopId.value) {
      throw new Error('请扫描门店或海报上的小程序码进入');
    }
    const res = await api.listDailyOffers(shopId.value, activeDate.value);
    offers.value = res.data;
  } catch (err) {
    error.value = (err as Error).message;
  } finally {
    setTimeout(() => {
      loading.value = false;
    }, 320);
  }
}

function chooseDate(date: string): void {
  if (date === activeDate.value) {
    return;
  }
  activeDate.value = date;
  void load();
}

function openOffer(offer: DailyOffer): void {
  if (offer.offerId) {
    // 点击归因：曝光/点击/成交在门店端可查
    void api.clickDailyOffer(offer.offerId).catch(() => undefined);
  }
  if (offer.displayStatus === 'FULL' || offer.displayStatus === 'CLOSED' || offer.displayStatus === 'GROUPED') {
    uni.showToast({ title: `该场次${statusLabels[offer.displayStatus]}`, icon: 'none' });
    return;
  }
  uni.navigateTo({
    url: `/pages/order/index?slotId=${offer.slotId}&themeId=${offer.themeId}&mode=${orderModeOf(offer.saleMode)}`,
  });
}

function goBack(): void {
  uni.navigateBack({ fail: () => uni.switchTab({ url: '/pages/home/index' }) });
}

onLoad(() => {
  void load();
});
</script>

<template>
  <view :class="rootClass">
    <view class="sh-nav">
      <view class="sh-nav__back" @tap="goBack">‹</view>
      <view class="sh-nav__title">今日可约</view>
      <view class="nav-space" />
    </view>

    <view class="intro">门店放出的余位与特价场次，售完即止</view>

    <scroll-view scroll-x class="dates" :show-scrollbar="false">
      <view
        v-for="item in dates"
        :key="item.date"
        class="date"
        :class="{ 'date--on': item.date === activeDate }"
        @tap="chooseDate(item.date)"
      >
        <text class="date__week">{{ item.week }}</text>
        <text class="date__day sh-mono">{{ item.label }}</text>
      </view>
    </scroll-view>

    <view v-if="loading" class="list">
      <view v-for="i in 3" :key="i" class="offer skeleton" />
    </view>

    <view v-else-if="error" class="error">
      <text>{{ error }}</text>
      <view class="sh-btn sh-btn--ghost retry" @tap="load">重新加载</view>
    </view>

    <view v-else-if="!offers.length" class="empty">
      <view class="empty__title">今天暂时没有可约场次</view>
      <view class="empty__sub">看看明天，或返回首页浏览全部主题</view>
      <view class="sh-btn sh-btn--ghost empty__btn" @tap="chooseDate(dates[1].date)">看看明天</view>
    </view>

    <view v-else class="list">
      <view
        v-for="(offer, index) in offers"
        :key="offer.slotId"
        class="offer enter"
        :style="{ animationDelay: `${index * 40}ms` }"
        @tap="openOffer(offer)"
      >
        <view class="offer__time sh-mono">{{ timeOf(offer.startAt) }}</view>
        <view class="offer__main">
          <view class="offer__name">{{ offer.themeName }}</view>
          <view class="offer__meta">
            {{ offer.roomName }} · 余 {{ offer.remainingSeats }} · {{ statusLabels[offer.displayStatus] }}
          </view>
          <view class="offer__tags">
            <text v-if="offer.promoPriceFen < offer.originalPriceFen" class="offer__promo">今日特价</text>
            <text class="sh-chip sh-chip--on">{{ offer.minPlayers }} 人成局</text>
          </view>
        </view>
        <view class="offer__price">
          <view class="price sh-mono">{{ money(offer.promoPriceFen) }}</view>
          <view v-if="offer.promoPriceFen < offer.originalPriceFen" class="strike sh-mono">
            {{ money(offer.originalPriceFen) }}
          </view>
          <view class="unit">/人</view>
        </view>
      </view>
    </view>

    <view class="foot">仅展示门店已放出的场次；特价均以原价划线展示，不与其他优惠叠加。</view>
  </view>
</template>

<style lang="scss" scoped>
.nav-space {
  width: 64rpx;
}

.intro {
  margin-top: 8rpx;
  color: $m-muted;
  font-size: 22rpx;
}

.dates {
  margin-top: 24rpx;
  white-space: nowrap;
}

.date {
  display: inline-flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  width: 128rpx;
  height: 108rpx;
  margin-right: 16rpx;
  border: 1rpx solid $m-line;
  border-radius: 22rpx;
  background: $m-card;
  color: $m-muted;
}

.date--on {
  border-color: $m-brandline;
  background: $m-tint;
  color: $m-brand;
}

.date__week {
  font-size: 20rpx;
}

.date__day {
  margin-top: 4rpx;
  font-size: 26rpx;
  font-weight: 600;
}

.list {
  display: flex;
  flex-direction: column;
  gap: 20rpx;
  margin-top: 28rpx;
}

.offer {
  display: flex;
  align-items: center;
  gap: 20rpx;
  padding: 24rpx;
  border: 1rpx solid $m-line;
  border-radius: 28rpx;
  background: $m-card;
}

.offer__time {
  width: 108rpx;
  color: $m-brand;
  font-size: 34rpx;
  font-weight: 600;
}

.offer__main {
  flex: 1;
  min-width: 0;
}

.offer__name {
  color: $m-ink;
  font-size: 30rpx;
  font-weight: 600;
}

.offer__meta {
  margin-top: 4rpx;
  color: $m-muted;
  font-size: 21rpx;
}

.offer__tags {
  display: flex;
  align-items: center;
  gap: 10rpx;
  margin-top: 10rpx;
}

.offer__promo {
  padding: 2rpx 12rpx;
  border-radius: 8rpx;
  background: rgba(217, 182, 120, 0.16);
  color: $m-gold;
  font-size: 19rpx;
}

.offer__price {
  text-align: right;
}

.price {
  color: $m-amber;
  font-size: 34rpx;
  font-weight: 650;
}

.strike {
  color: $m-faint;
  font-size: 20rpx;
  text-decoration: line-through;
}

.unit {
  color: $m-faint;
  font-size: 18rpx;
}

.empty {
  margin-top: 48rpx;
  padding: 48rpx 32rpx;
  border: 1rpx solid $m-line;
  border-radius: 28rpx;
  background: $m-card;
  text-align: center;
}

.empty__title {
  color: $m-ink;
  font-size: 30rpx;
  font-weight: 600;
}

.empty__sub {
  margin-top: 10rpx;
  color: $m-muted;
  font-size: 22rpx;
}

.empty__btn {
  margin-top: 26rpx;
}

.error {
  margin-top: 40rpx;
  padding: 40rpx;
  border: 1rpx solid $m-redline;
  border-radius: 24rpx;
  background: $m-red-bg;
  color: $m-red;
  font-size: 24rpx;
}

.retry {
  margin-top: 20rpx;
}

.foot {
  margin-top: 28rpx;
  color: $m-faint;
  font-size: 20rpx;
  line-height: 1.6;
}
</style>
