<script setup lang="ts">
import { computed, ref } from 'vue';
import { onLoad, onPullDownRefresh } from '@dcloudio/uni-app';
import type { PublicSlot, Theme } from '@storyhouse/types';
import { api } from '@/utils/api';
import { dateStr, money, timeOf } from '@/utils/format';
import { FEATURES } from '@/utils/features';

const loading = ref(true);
const themes = ref<Theme[]>([]);
const tonight = ref<PublicSlot[]>([]);
const error = ref('');
const motionOn = ref(uni.getStorageSync('sh_motion') !== 'off');
/** B2-4 服务端开关：关闭后今日可约入口隐藏（不依赖前端构建开关） */
const dailyOfferEnabled = ref(FEATURES.dailyOffers);

const rootClass = computed(() => (motionOn.value ? 'sh-page' : 'sh-page reduce-motion'));

async function load(): Promise<void> {
  loading.value = true;
  error.value = '';
  try {
    const [themeRes, slotRes] = await Promise.all([
      api.listThemes('1'),
      api.listSlots('1', '', dateStr(0)),
    ]);
    themes.value = themeRes.data;
    tonight.value = slotRes.data.slice(0, 4);
    if (FEATURES.dailyOffers) {
      try {
        const feature = await api.dailyOfferFeature('1');
        dailyOfferEnabled.value = Boolean(feature.data.enabled);
      } catch {
        dailyOfferEnabled.value = false;
      }
    }
  } catch (err) {
    error.value = (err as Error).message;
  } finally {
    // 演示骨架最短 600ms；真实接口按首屏返回为准
    setTimeout(() => {
      loading.value = false;
    }, 650);
  }
}

function openTheme(themeId: string): void {
  uni.navigateTo({ url: `/pages/theme/index?id=${themeId}` });
}

function openOrders(): void {
  uni.switchTab({ url: '/pages/orders/index' });
}

function openToday(): void {
  uni.navigateTo({ url: '/pages/today/index' });
}

onLoad(() => {
  void load();
});

onPullDownRefresh(async () => {
  await load();
  uni.stopPullDownRefresh();
});
</script>

<template>
  <view :class="rootClass">
    <view class="sh-nav">
      <view class="brand">
        <view class="brand__mark">S</view>
        <view>
          <view class="brand__name">戏舍 StoryHouse</view>
          <view class="brand__sub">静安店 · 今晚有雾</view>
        </view>
      </view>
    </view>

    <template v-if="loading">
      <view class="hero skeleton" />
      <view class="sk-row">
        <view v-for="i in 3" :key="i" class="sk-card skeleton" />
      </view>
      <view v-for="i in 3" :key="`line-${i}`" class="sk-line skeleton" />
    </template>

    <template v-else>
      <view v-if="error" class="error">
        <text>{{ error }}</text>
        <view class="sh-btn sh-btn--ghost retry" @tap="load">重新加载</view>
      </view>

      <view v-else>
        <view class="hero enter" style="animation-delay: 0ms">
          <view class="hero__glow" />
          <view class="hero__veil" />
          <view class="hero__tag sh-mono">TONIGHT · 19:00</view>
          <view class="hero__title">雾港谜案</view>
          <view class="hero__sub">民国港口 · 一桩离奇失踪案</view>
          <view class="hero__meta">
            <text>120 分钟</text>
            <text class="dot">·</text>
            <text>4–8 人</text>
            <text class="dot">·</text>
            <text>16+</text>
          </view>
          <view class="hero__cta" @tap="openTheme('1')">进入这场戏</view>
        </view>

        <view class="sh-section enter" style="animation-delay: 42ms">
          <view class="sh-section__head">
            <text class="sh-section__title">今晚还有位</text>
            <text v-if="dailyOfferEnabled" class="sh-section__more" @tap="openToday">今日可约 ›</text>
          </view>
          <scroll-view scroll-x class="tonight" :show-scrollbar="false">
            <view
              v-for="(slot, index) in tonight"
              :key="slot.id"
              class="tonight__card"
              :style="{ animationDelay: `${index * 42}ms` }"
              @tap="openTheme(slot.themeId)"
            >
              <view class="tonight__time sh-mono">{{ timeOf(slot.startAt) }}</view>
              <view class="tonight__name">{{ slot.themeName }}</view>
              <view class="tonight__meta">{{ slot.roomName }} · 余 {{ slot.remainingSeats }}</view>
              <view class="tonight__price sh-mono">{{ money(slot.seatPrice) }}<text class="unit">/人</text></view>
            </view>
            <view v-if="!tonight.length" class="tonight__empty">今晚暂无余位，看看明天</view>
          </scroll-view>
        </view>

        <view class="sh-section enter" style="animation-delay: 84ms">
          <view class="sh-section__head">
            <text class="sh-section__title">全部主题</text>
            <text class="sh-section__more">{{ themes.length }} 部在演</text>
          </view>
          <view class="themes">
            <view
              v-for="(theme, index) in themes"
              :key="theme.id"
              class="theme"
              :style="{ animationDelay: `${index * 42}ms` }"
              @tap="openTheme(theme.id)"
            >
              <view class="theme__cover" :class="`theme__cover--${index % 3}`">
                <view class="theme__mono sh-mono">{{ theme.type === 'SCRIPT' ? 'SCRIPT' : theme.type }}</view>
                <view class="theme__title">{{ theme.name }}</view>
              </view>
              <view class="theme__body">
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
        </view>

        <view class="shop-card enter" style="animation-delay: 126ms">
          <view>
            <view class="shop-card__name">星栖剧场 · 静安店</view>
            <view class="shop-card__addr">上海市静安区愚园路 88 号 3F</view>
            <view class="shop-card__time sh-mono">10:00 – 23:30</view>
          </view>
          <view class="shop-card__action" @tap="openOrders">到店验券</view>
        </view>
      </view>
    </template>
  </view>
</template>

<style lang="scss" scoped>
.brand {
  display: flex;
  align-items: center;
  gap: 16rpx;
}

.brand__mark {
  width: 56rpx;
  height: 56rpx;
  border-radius: 16rpx;
  background: linear-gradient(135deg, $m-brand, #12897b);
  color: $m-on-brand;
  font-weight: 800;
  font-size: 26rpx;
  display: flex;
  align-items: center;
  justify-content: center;
}

.brand__name {
  font-size: 26rpx;
  font-weight: 650;
  color: $m-ink;
  letter-spacing: 0.02em;
}

.brand__sub {
  font-size: 20rpx;
  color: $m-faint;
}

.motion {
  padding: 8rpx 18rpx;
  border: 1rpx solid $m-line;
  border-radius: 999rpx;
  color: $m-muted;
  font-size: 20rpx;
}

.hero {
  position: relative;
  margin-top: 24rpx;
  height: 424rpx;
  border-radius: 36rpx;
  border: 1rpx solid $m-brandline;
  background: linear-gradient(155deg, #142322 0%, #0d1416 55%, #161d1a 100%);
  overflow: hidden;
}

.hero__glow {
  position: absolute;
  width: 520rpx;
  height: 520rpx;
  right: -120rpx;
  top: -200rpx;
  border-radius: 50%;
  background: radial-gradient(circle, rgba(63, 209, 180, 0.36), transparent 65%);
}

.hero__veil {
  position: absolute;
  inset: auto 0 0;
  height: 60%;
  background: linear-gradient(180deg, transparent, rgba(8, 12, 14, 0.92));
}

.hero__tag {
  position: absolute;
  top: 32rpx;
  left: 32rpx;
  padding: 6rpx 16rpx;
  border: 1rpx solid rgba(217, 182, 120, 0.45);
  border-radius: 999rpx;
  color: $m-gold;
  font-size: 18rpx;
  letter-spacing: 0.12em;
}

.hero__title {
  position: absolute;
  left: 32rpx;
  bottom: 150rpx;
  color: $m-ink;
  font-family: 'Noto Serif CJK SC', 'Songti SC', serif;
  font-size: 64rpx;
  font-weight: 600;
  letter-spacing: 0.06em;
  text-shadow: 0 12rpx 32rpx rgba(0, 0, 0, 0.6);
}

.hero__sub {
  position: absolute;
  left: 32rpx;
  bottom: 112rpx;
  color: $m-ink2;
  font-size: 24rpx;
}

.hero__meta {
  position: absolute;
  left: 32rpx;
  bottom: 72rpx;
  color: $m-muted;
  font-size: 22rpx;
  display: flex;
  gap: 10rpx;
}

.hero__cta {
  position: absolute;
  right: 32rpx;
  bottom: 32rpx;
  height: 68rpx;
  padding: 0 28rpx;
  border-radius: 20rpx;
  background: $m-brand;
  color: $m-on-brand;
  font-size: 24rpx;
  font-weight: 650;
  display: flex;
  align-items: center;
}

.tonight {
  white-space: nowrap;
}

.tonight__card {
  display: inline-block;
  width: 300rpx;
  margin-right: 18rpx;
  padding: 22rpx;
  border: 1rpx solid $m-line;
  border-radius: 26rpx;
  background: $m-card;
  animation: sh-rise 500ms cubic-bezier(0.16, 1, 0.3, 1) both;
}

.tonight__time {
  color: $m-brand;
  font-size: 30rpx;
  font-weight: 600;
}

.tonight__name {
  margin-top: 4rpx;
  color: $m-ink;
  font-size: 28rpx;
  font-weight: 600;
}

.tonight__meta {
  margin-top: 6rpx;
  color: $m-muted;
  font-size: 20rpx;
}

.tonight__price {
  margin-top: 14rpx;
  color: $m-amber;
  font-size: 28rpx;
  font-weight: 600;
}

.tonight__empty {
  padding: 32rpx;
  color: $m-faint;
  font-size: 24rpx;
}

.themes {
  display: flex;
  flex-direction: column;
  gap: 24rpx;
}

.theme {
  border: 1rpx solid $m-line;
  border-radius: 28rpx;
  background: $m-card;
  overflow: hidden;
  animation: sh-rise 500ms cubic-bezier(0.16, 1, 0.3, 1) both;
}

.theme__cover {
  position: relative;
  height: 232rpx;
  padding: 24rpx;
  background: linear-gradient(140deg, #1b2b28, #0f1719);
}

.theme__cover--1 {
  background: linear-gradient(140deg, #2a2033, #11131c);
}

.theme__cover--2 {
  background: linear-gradient(140deg, #222a1b, #101511);
}

.theme__mono {
  color: $m-faint;
  font-size: 18rpx;
  letter-spacing: 0.14em;
}

.theme__title {
  position: absolute;
  left: 24rpx;
  bottom: 22rpx;
  color: $m-ink;
  font-family: 'Noto Serif CJK SC', 'Songti SC', serif;
  font-size: 44rpx;
  letter-spacing: 0.04em;
}

.theme__body {
  padding: 22rpx 24rpx 24rpx;
}

.theme__desc {
  color: $m-ink2;
  font-size: 24rpx;
  line-height: 1.6;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.theme__meta {
  margin-top: 10rpx;
  color: $m-muted;
  font-size: 21rpx;
  display: flex;
  gap: 8rpx;
}

.theme__foot {
  margin-top: 16rpx;
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.theme__price {
  color: $m-amber;
  font-size: 30rpx;
  font-weight: 600;
}

.unit {
  font-size: 20rpx;
  color: $m-muted;
  margin-left: 4rpx;
}

.theme__next {
  padding: 4rpx 14rpx;
  border: 1rpx solid $m-brandline;
  border-radius: 999rpx;
  color: $m-brand;
  font-size: 20rpx;
}

.shop-card {
  margin-top: 40rpx;
  padding: 26rpx;
  border: 1rpx solid $m-line;
  border-radius: 28rpx;
  background: $m-card;
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.shop-card__name {
  color: $m-ink;
  font-size: 28rpx;
  font-weight: 600;
}

.shop-card__addr,
.shop-card__time {
  margin-top: 4rpx;
  color: $m-muted;
  font-size: 21rpx;
}

.shop-card__action {
  height: 60rpx;
  padding: 0 22rpx;
  border-radius: 18rpx;
  border: 1rpx solid $m-brandline;
  background: $m-tint;
  color: $m-brand;
  font-size: 22rpx;
  display: flex;
  align-items: center;
}

.sk-row {
  display: flex;
  gap: 16rpx;
  margin-top: 32rpx;
}

.sk-card {
  flex: 1;
  height: 180rpx;
}

.sk-line {
  height: 120rpx;
  margin-top: 20rpx;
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

.dot {
  color: $m-faint;
}
</style>
