<script setup lang="ts">
import { computed, ref } from 'vue';
import { onLoad, onPullDownRefresh } from '@dcloudio/uni-app';
import type { PublicSlot, Shop, Theme } from '@storyhouse/types';
import PromoBannerStrip from '@/components/PromoBannerStrip.vue';
import ReadonlyBanner from '@/components/ReadonlyBanner.vue';
import { api } from '@/utils/api';
import { dateStr, money, timeOf } from '@/utils/format';
import { FEATURES } from '@/utils/features';
import { resolveShopContext, type ShopContext } from '@/utils/shop-context';

const loading = ref(true);
const themes = ref<Theme[]>([]);
const tonight = ref<PublicSlot[]>([]);
const error = ref('');
const motionOn = ref(uni.getStorageSync('sh_motion') !== 'off');
/** 封面加载失败按卡降级为渐变，不出现破图（P0-3） */
const coverFailed = ref<Record<string, boolean>>({});
function markCoverFailed(themeId: string): void {
  coverFailed.value = { ...coverFailed.value, [themeId]: true };
}
/** B2-4 服务端开关：关闭后今日可约入口隐藏（不依赖前端构建开关） */
const dailyOfferEnabled = ref(FEATURES.dailyOffers);
/** C-08 门店上下文：无上下文（多店形态且未识别）时只展示「扫码进店」空态 */
const shopContext = ref<ShopContext | null>(null);
const shop = ref<Shop | null>(null);
const entrance = ref<{ scene?: string; shareNo?: string }>({});

const rootClass = computed(() => (motionOn.value ? 'sh-page' : 'sh-page reduce-motion'));
/** 首页 hero 取第 1 个主题：卖点第 1 条作副标题，避免 200+ 字简介溢出（演示内容包 G-23） */
const heroTheme = computed<Theme | null>(() => themes.value[0] ?? null);
const heroCoverUrl = computed(() => heroTheme.value?.coverUrl ?? '');
const heroSelling = computed(() => sellingText(heroTheme.value, 1));
const THEME_TYPE_LABELS: Record<string, string> = {
  SCRIPT: '剧本杀',
  ESCAPE: '剧情密室',
  NPC_HALL: '互动馆',
};
function themeTypeLabel(type: string): string {
  return THEME_TYPE_LABELS[type] ?? '主题';
}

/** 主题卡/hero 文案：优先卖点（最多 2 条），无卖点时回落到简介 */
function sellingText(theme: Theme | null, max = 2): string {
  if (!theme) return '';
  const points = (Array.isArray(theme.sellingPoints) ? theme.sellingPoints : [])
    .map((item) => String(item ?? '').trim())
    .filter(Boolean);
  if (points.length) return points.slice(0, max).join(' · ');
  return String(theme.description ?? '').replace(/\s+/g, ' ').trim();
}

async function load(): Promise<void> {
  loading.value = true;
  error.value = '';
  try {
    const context = await resolveShopContext(entrance.value);
    shopContext.value = context;
    if (!context) {
      // 多店形态未识别门店：不请求任何门店数据，更不默认落到 1 号店（AC-B25-3-04）
      themes.value = [];
      tonight.value = [];
      shop.value = null;
      return;
    }
    const [themeRes, slotRes] = await Promise.all([
      api.listThemes(context.shopId),
      api.listSlots(context.shopId, '', dateStr(0)),
    ]);
    themes.value = themeRes.data;
    tonight.value = slotRes.data.slice(0, 4);
    try {
      const shopRes = await api.getShop(context.shopId);
      shop.value = shopRes.data;
    } catch {
      shop.value = null;
    }
    if (FEATURES.dailyOffers) {
      try {
        const feature = await api.dailyOfferFeature(context.shopId);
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
  uni.navigateTo({ url: `/pages/theme/index?id=${themeId}&entryScene=home` });
}

function openToday(): void {
  uni.navigateTo({
    url: `/pages/today/index${shopContext.value ? `?shopId=${shopContext.value.shopId}` : ''}`,
  });
}

function openShop(): void {
  if (!shopContext.value) return;
  uni.navigateTo({ url: `/pages/shop/index?id=${shopContext.value.shopId}` });
}

onLoad((options) => {
  // 门店码 scene / 分享落地 shareNo 都从 query 进入；单店构建下忽略（AC-B25-3-02）
  entrance.value = {
    scene: options?.scene ? decodeURIComponent(String(options.scene)) : undefined,
    shareNo: options?.shareNo ? String(options.shareNo) : undefined,
  };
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
      <view class="brand" @tap="openShop">
        <view class="brand__mark">S</view>
        <view>
          <view class="brand__name">戏舍 StoryHouse</view>
          <view class="brand__sub">{{ shop ? `${shop.city} · ${shop.name}` : '扫码进店' }}</view>
        </view>
      </view>
    </view>

    <ReadonlyBanner />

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

      <view v-else-if="!shopContext" class="entrance">
        <view class="entrance__mark">S</view>
        <view class="entrance__title">请扫描门店或海报上的小程序码进入</view>
        <view class="entrance__sub">扫码后会自动定位到对应门店，避免走错店</view>
      </view>

      <view v-else>
        <PromoBannerStrip :shop-id="shopContext.shopId" position="MINI_HOME" :limit="3" />

        <view v-if="heroTheme" class="hero enter" style="animation-delay: 0ms">
          <image
            v-if="heroCoverUrl && !coverFailed[heroTheme.id]"
            class="hero__bg"
            :src="heroCoverUrl"
            mode="aspectFill"
            @error="markCoverFailed(heroTheme.id)"
          />
          <view class="hero__glow" />
          <view class="hero__veil" />
          <view class="hero__tag sh-mono">TONIGHT · 可约</view>
          <view class="hero__title">{{ heroTheme.name }}</view>
          <view class="hero__sub">{{ heroSelling }}</view>
          <view class="hero__meta">
            <text>{{ heroTheme.durationMin }} 分钟</text>
            <text class="dot">·</text>
            <text>{{ heroTheme.minPlayers }}–{{ heroTheme.maxPlayers }} 人</text>
            <text class="dot">·</text>
            <text>{{ heroTheme.ageMin }}+</text>
          </view>
          <view class="hero__cta" @tap="openTheme(heroTheme.id)">进入这场戏</view>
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
                <image
                  v-if="theme.coverUrl && !coverFailed[theme.id]"
                  class="theme__cover-img"
                  :src="theme.coverUrl"
                  mode="aspectFill"
                  @error="markCoverFailed(theme.id)"
                />
                <view class="theme__cover-veil" />
                <view class="theme__mono sh-mono">{{ themeTypeLabel(theme.type) }}</view>
                <view class="theme__title">{{ theme.name }}</view>
                <view class="theme__cover-meta sh-mono">{{ theme.durationMin }} 分钟 · {{ theme.minPlayers }}–{{ theme.maxPlayers }} 人</view>
              </view>
              <view class="theme__body">
                <view class="theme__desc">{{ sellingText(theme) }}</view>
                <view v-if="theme.horrorLevel || theme.difficultyLevel" class="theme__badges">
                  <text v-if="theme.horrorLevel" class="theme__badge">恐怖 {{ theme.horrorLevel }}</text>
                  <text v-if="theme.difficultyLevel" class="theme__badge">难度 {{ theme.difficultyLevel }}</text>
                </view>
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

        <view v-if="shop" class="shop-card enter" style="animation-delay: 126ms" @tap="openShop">
          <view>
            <view class="shop-card__name">{{ shop.name }}</view>
            <view class="shop-card__addr">{{ shop.address }}</view>
            <view class="shop-card__time sh-mono">
              {{ shop.businessOpenTime ? String(shop.businessOpenTime).slice(0, 5) : '' }}
              <template v-if="shop.businessOpenTime && shop.businessCloseTime"> – </template>
              {{ shop.businessCloseTime ? String(shop.businessCloseTime).slice(0, 5) : '' }}
            </view>
          </view>
          <view class="shop-card__action">门店详情</view>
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

.hero__bg {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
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
  right: 32rpx;
  bottom: 112rpx;
  color: $m-ink2;
  font-size: 24rpx;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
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

.theme__cover-img {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.theme__cover-veil {
  position: absolute;
  inset: 0;
  background: linear-gradient(180deg, rgba(6, 10, 11, 0.05) 35%, rgba(6, 10, 11, 0.72) 100%);
}

.theme__mono {
  position: relative;
  color: $m-faint;
  font-size: 18rpx;
  letter-spacing: 0.14em;
}

.theme__title {
  position: absolute;
  left: 24rpx;
  bottom: 46rpx;
  color: $m-ink;
  font-family: 'Noto Serif CJK SC', 'Songti SC', serif;
  font-size: 44rpx;
  letter-spacing: 0.04em;
  text-shadow: 0 8rpx 24rpx rgba(0, 0, 0, 0.55);
}

.theme__cover-meta {
  position: absolute;
  left: 24rpx;
  bottom: 22rpx;
  color: $m-ink2;
  font-size: 19rpx;
}

.theme__badges {
  margin-top: 12rpx;
  display: flex;
  gap: 10rpx;
}

.theme__badge {
  padding: 2rpx 12rpx;
  border: 1rpx solid $m-amberline;
  border-radius: 999rpx;
  background: $m-amber-bg;
  color: $m-amber;
  font-size: 20rpx;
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

.entrance {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 14rpx;
  margin-top: 120rpx;
  padding: 0 24rpx;
  text-align: center;
}

.entrance__mark {
  width: 108rpx;
  height: 108rpx;
  border-radius: 30rpx;
  border: 1rpx solid $m-brandline;
  background: $m-tint;
  color: $m-brand;
  font-size: 46rpx;
  font-weight: 800;
  display: flex;
  align-items: center;
  justify-content: center;
}

.entrance__title {
  margin-top: 10rpx;
  color: $m-ink;
  font-size: 28rpx;
  font-weight: 600;
  line-height: 1.6;
}

.entrance__sub {
  color: $m-muted;
  font-size: 22rpx;
  line-height: 1.6;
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
