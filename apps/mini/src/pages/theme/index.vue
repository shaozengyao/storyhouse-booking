<script setup lang="ts">
import { computed, ref } from 'vue';
import { onLoad } from '@dcloudio/uni-app';
import type { Shop, Theme } from '@storyhouse/types';
import { api } from '@/utils/api';
import { money, timeOf, dateLabel } from '@/utils/format';
import { contentSummary, resolveContentFlags, type ContentFlag } from '@/utils/content-flags';
import ContentNoticeSheet from '@/components/ContentNoticeSheet.vue';
import GalleryStrip from '@/components/GalleryStrip.vue';

const TYPE_LABELS: Record<string, string> = {
  SCRIPT: '剧本杀',
  ESCAPE: '剧情密室',
  NPC_HALL: '互动馆',
};

const themeId = ref('1');
const entryScene = ref('home');
const theme = ref<Theme | null>(null);
const shop = ref<Shop | null>(null);
const aiEnabled = ref(false);
const loading = ref(true);
const error = ref('');
const coverFailed = ref(false);
const noticeOpen = ref(false);
const preShowOpen = ref(false);
const motionOn = ref(uni.getStorageSync('sh_motion') !== 'off');
const rootClass = computed(() => (motionOn.value ? 'sh-page' : 'sh-page reduce-motion'));

/** 1–5 才渲染；0/缺省不渲染，不出现 0 或 —（AC-PX-02） */
function levelValue(value?: number): number {
  const level = Number(value ?? 0);
  return level >= 1 && level <= 5 ? level : 0;
}
const horrorLevel = computed(() => levelValue(theme.value?.horrorLevel));
const difficultyLevel = computed(() => levelValue(theme.value?.difficultyLevel));
const sellingPoints = computed(() =>
  (theme.value?.sellingPoints ?? []).filter((item) => Boolean(item)).slice(0, 3),
);
const typeLabel = computed(() => TYPE_LABELS[String(theme.value?.type ?? '')] ?? String(theme.value?.type ?? ''));
const assets = computed(() => theme.value?.assets ?? []);
const coverUrl = computed(
  () => assets.value.find((item) => item.assetType === 'COVER' && item.url)?.url ?? '',
);
const gallery = computed(() =>
  assets.value.filter((item) => item.assetType === 'GALLERY' && item.url).map((item) => item.url),
);
/** 内容提示：ageNotice 命中固定枚举；无提示时整块不渲染（AC-PX-05） */
const contentFlags = computed<ContentFlag[]>(() => resolveContentFlags(theme.value?.ageNotice));
const noticeSummary = computed(() => contentSummary(contentFlags.value));
const hasStrongFlag = computed(() => contentFlags.value.some((flag) => flag.strong));
const hasContentNotice = computed(
  () => contentFlags.value.length > 0 || Boolean(theme.value?.ageNotice),
);
const castCount = computed(() => Number(theme.value?.castSummary?.count ?? 0));
const filingNo = computed(() =>
  theme.value?.filingStatus === 'FILED' ? (theme.value.filingNo ?? '') : '',
);
const businessHours = computed(() => {
  const open = shop.value?.businessOpenTime ? String(shop.value.businessOpenTime).slice(0, 5) : '';
  const close = shop.value?.businessCloseTime ? String(shop.value.businessCloseTime).slice(0, 5) : '';
  return open && close ? `${open} – ${close}` : open || close;
});

function track(event: string, props?: Record<string, unknown>): void {
  void api
    .trackEvent({
      event,
      themeId: themeId.value,
      shopId: theme.value?.shopId,
      source: 'mini',
      props,
    })
    .catch(() => undefined);
}

async function load(): Promise<void> {
  loading.value = true;
  error.value = '';
  try {
    const res = await api.getTheme(themeId.value);
    theme.value = res.data;
    track('theme_view', { entryScene: entryScene.value });
    await Promise.all([loadShop(), loadAiEntry()]);
  } catch (err) {
    error.value = (err as Error).message;
  } finally {
    setTimeout(() => {
      loading.value = false;
    }, 500);
  }
}

/** 到场须知使用门店档案现有字段，不新建表（P0-4） */
async function loadShop(): Promise<void> {
  const shopId = theme.value?.shopId;
  if (!shopId) {
    shop.value = null;
    return;
  }
  try {
    const res = await api.getShop(shopId);
    shop.value = res.data;
  } catch {
    shop.value = null;
  }
}

/** 门店 + 主题级 AI 开关：关闭后不展示入口（D-25） */
async function loadAiEntry(): Promise<void> {
  const current = theme.value;
  if (!current) {
    aiEnabled.value = false;
    return;
  }
  try {
    const flags = await api.aiFeatureFlags({ shopId: current.shopId, themeId: themeId.value });
    aiEnabled.value = Boolean(flags.data.entries?.tryon);
  } catch {
    // 配置读取失败按关闭处理，避免关闭后仍露出 AI 入口
    aiEnabled.value = false;
  }
}

function goBack(): void {
  uni.navigateBack({ fail: () => uni.switchTab({ url: '/pages/home/index' }) });
}

function openSlots(position: 'section' | 'bottom'): void {
  track('theme_slot_click', { position });
  uni.navigateTo({ url: `/pages/slots/index?themeId=${themeId.value}&entryScene=${entryScene.value}` });
}

function openAi(): void {
  uni.navigateTo({ url: `/pages/ai/index?themeId=${themeId.value}` });
}

function openShop(): void {
  const current = theme.value;
  if (!current?.shopId) return;
  uni.navigateTo({ url: `/pages/shop/index?id=${current.shopId}` });
}

function openContentNotice(): void {
  noticeOpen.value = true;
  track('content_notice_open', { code: contentFlags.value.map((flag) => flag.code) });
}

function togglePreShow(): void {
  if (!preShowOpen.value) {
    track('pre_show_open', { shopId: shop.value?.id ?? null });
  }
  preShowOpen.value = !preShowOpen.value;
}

function onGalleryView(index: number): void {
  track('gallery_view', { index });
}

function callShop(): void {
  const phone = shop.value?.phone;
  if (!phone) return;
  uni.makePhoneCall({ phoneNumber: phone, fail: () => undefined });
}

onLoad((options) => {
  if (options?.id) themeId.value = String(options.id);
  if (options?.entryScene) entryScene.value = String(options.entryScene);
  void load();
});
</script>

<template>
  <view :class="rootClass">
    <view class="sh-nav">
      <view class="sh-nav__back" @tap="goBack">‹</view>
      <view class="sh-nav__title">主题详情</view>
      <view class="nav-space" />
    </view>

    <view v-if="loading" class="cover skeleton" />
    <view v-else-if="error" class="error">{{ error }}</view>
    <template v-else-if="theme">
      <view class="cover enter">
        <image
          v-if="coverUrl && !coverFailed"
          class="cover__img"
          :src="coverUrl"
          mode="aspectFill"
          @error="coverFailed = true"
        />
        <view class="cover__glow" />
        <view class="cover__veil" />
        <view class="cover__mono sh-mono">STORYHOUSE · {{ typeLabel }}</view>
        <view class="cover__title">{{ theme.name }}</view>
        <view class="cover__tags">
          <text v-for="tag in theme.tags" :key="tag" class="sh-chip sh-chip--on">{{ tag }}</text>
        </view>
      </view>

      <view v-if="theme.shopName" class="shop-line enter" style="animation-delay: 24ms" @tap="openShop">
        <text class="shop-line__name">{{ theme.shopName }}</text>
        <text class="shop-line__more">门店信息 ›</text>
      </view>

      <view class="facts enter" style="animation-delay: 32ms">
        <view class="fact">
          <view class="fact__value sh-mono">{{ theme.durationMin }}</view>
          <view class="fact__label">分钟</view>
        </view>
        <view class="fact">
          <view class="fact__value sh-mono">{{ theme.minPlayers }}–{{ theme.maxPlayers }}</view>
          <view class="fact__label">人数</view>
        </view>
        <view v-if="horrorLevel" class="fact">
          <view class="fact__value sh-mono">
            {{ horrorLevel }}
            <view class="meter">
              <view
                v-for="dot in 5"
                :key="`h-${dot}`"
                class="meter__dot"
                :class="{ 'meter__dot--on': dot <= horrorLevel }"
              />
            </view>
          </view>
          <view class="fact__label">恐怖度</view>
        </view>
        <view v-if="difficultyLevel" class="fact">
          <view class="fact__value sh-mono">
            {{ difficultyLevel }}
            <view class="meter">
              <view
                v-for="dot in 5"
                :key="`d-${dot}`"
                class="meter__dot"
                :class="{ 'meter__dot--on': dot <= difficultyLevel }"
              />
            </view>
          </view>
          <view class="fact__label">难度</view>
        </view>
      </view>

      <view v-if="sellingPoints.length" class="selling enter" style="animation-delay: 38ms">
        <text v-for="point in sellingPoints" :key="point" class="selling__item">{{ point }}</text>
      </view>

      <view
        v-if="hasContentNotice"
        class="notice-line enter"
        style="animation-delay: 44ms"
        @tap="openContentNotice"
      >
        <view v-if="hasStrongFlag" class="notice-line__alert" />
        <text class="notice-line__text">含 {{ noticeSummary || '适龄与内容提示' }}</text>
        <text class="notice-line__more">查看全部 ›</text>
      </view>

      <view class="section enter" style="animation-delay: 84ms">
        <view class="section__title">故事简介</view>
        <view class="desc">{{ theme.description }}</view>
        <view v-if="castCount > 0" class="cast-line">本场约 {{ castCount }} 位演职人员参与</view>
      </view>

      <view v-if="gallery.length" class="section enter" style="animation-delay: 108ms">
        <view class="section__title">剧照</view>
        <GalleryStrip :images="gallery" @view="onGalleryView" />
      </view>

      <view v-if="aiEnabled" class="ai-entry enter" style="animation-delay: 168ms" @tap="openAi">
        <view>
          <view class="ai-entry__title">AI 定妆照 · 看看你在这部戏里的样子</view>
          <view class="ai-entry__sub">选角色与风格，生成 2 张专属角色照</view>
        </view>
        <view class="ai-entry__tag">AI 生成</view>
      </view>

      <view class="section enter" style="animation-delay: 210ms">
        <view class="section__head">
          <text class="section__title">近期场次</text>
          <text class="section__more" @tap="openSlots('section')">全部场次 ›</text>
        </view>
        <view v-for="slot in (theme.slots ?? []).slice(0, 3)" :key="slot.id" class="slot" @tap="openSlots('section')">
          <view class="slot__time sh-mono">{{ timeOf(slot.startAt) }}</view>
          <view class="slot__body">
            <view class="slot__name">{{ dateLabel(slot.startAt) }} · {{ slot.roomName }}</view>
            <view class="slot__meta">已拼 {{ slot.soldSeats }}/{{ slot.maxPlayers }} 人 · {{ slot.groupState === 'READY' ? '已成局' : slot.groupState === 'WAITING' ? '拼场中' : '可预订' }}</view>
          </view>
          <view class="slot__price sh-mono">{{ money(slot.seatPrice) }}</view>
        </view>
        <view v-if="!(theme.slots ?? []).length" class="empty">近期暂无可约场次</view>
      </view>

      <view v-if="shop" class="section enter" style="animation-delay: 252ms">
        <view class="section__head" @tap="togglePreShow">
          <text class="section__title">剧场与到店</text>
          <text class="section__more">{{ preShowOpen ? '收起' : '展开' }}</text>
        </view>
        <view v-if="preShowOpen" class="pre-show">
          <view class="pre-row">
            <text class="pre-row__label">地址</text>
            <text class="pre-row__value">{{ shop.address }}</text>
          </view>
          <view v-if="businessHours" class="pre-row">
            <text class="pre-row__label">营业</text>
            <text class="pre-row__value sh-mono">{{ businessHours }}</text>
          </view>
          <view v-if="shop.phone" class="pre-row" @tap="callShop">
            <text class="pre-row__label">电话</text>
            <text class="pre-row__value pre-row__value--link sh-mono">{{ shop.phone }}</text>
          </view>
          <view class="pre-tip">建议提前 15 分钟到店换装</view>
          <view v-if="filingNo" class="pre-row">
            <text class="pre-row__label">备案号</text>
            <text class="pre-row__value sh-mono">{{ filingNo }}</text>
          </view>
        </view>
      </view>

      <view class="sh-bottom-bar">
        <view class="price">
          <view class="price__label">拼场起</view>
          <view class="price__value sh-mono">{{ money(theme.priceSeat) }}<text class="unit">/人</text></view>
        </view>
        <view class="sh-btn flex1" @tap="openSlots('bottom')">选择场次</view>
      </view>

      <ContentNoticeSheet
        :visible="noticeOpen"
        :flags="contentFlags"
        :age-notice="theme.ageNotice"
        @close="noticeOpen = false"
      />
    </template>
  </view>
</template>

<style lang="scss" scoped>
.nav-space {
  width: 64rpx;
}

.cover {
  position: relative;
  margin-top: 16rpx;
  height: 480rpx;
  border-radius: 36rpx;
  border: 1rpx solid $m-brandline;
  background: linear-gradient(150deg, #1b2b28, #0d1416 60%, #1a1712);
  overflow: hidden;
}

.cover__img {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
}

.cover__glow {
  position: absolute;
  width: 620rpx;
  height: 620rpx;
  right: -180rpx;
  top: -220rpx;
  border-radius: 50%;
  background: radial-gradient(circle, rgba(63, 209, 180, 0.32), transparent 66%);
}

.cover__veil {
  position: absolute;
  inset: 0;
  background: linear-gradient(180deg, rgba(6, 10, 11, 0.08) 30%, rgba(6, 10, 11, 0.78) 100%);
}

.shop-line {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  margin-top: 18rpx;
  padding: 0 4rpx;
}

.shop-line__name {
  color: $m-ink2;
  font-size: 24rpx;
}

.shop-line__more {
  color: $m-brand;
  font-size: 21rpx;
}

.cover__mono {
  position: absolute;
  top: 32rpx;
  left: 32rpx;
  color: $m-gold;
  font-size: 18rpx;
  letter-spacing: 0.14em;
}

.cover__title {
  position: absolute;
  left: 32rpx;
  bottom: 100rpx;
  color: $m-ink;
  font-family: 'Noto Serif CJK SC', 'Songti SC', serif;
  font-size: 68rpx;
  font-weight: 600;
  letter-spacing: 0.06em;
  text-shadow: 0 12rpx 32rpx rgba(0, 0, 0, 0.55);
}

.cover__tags {
  position: absolute;
  left: 32rpx;
  bottom: 32rpx;
  display: flex;
  gap: 12rpx;
}

.facts {
  margin-top: 22rpx;
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  border: 1rpx solid $m-line;
  border-radius: 26rpx;
  background: $m-card;
  padding: 20rpx 0;
}

.fact {
  text-align: center;
  border-right: 1rpx solid $m-line2;
  padding: 0 6rpx;
}

.fact:last-child {
  border-right: none;
}

.fact__value {
  color: $m-ink;
  font-size: 32rpx;
  font-weight: 600;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6rpx;
}

.fact__label {
  margin-top: 4rpx;
  color: $m-muted;
  font-size: 24rpx;
}

.meter {
  display: inline-flex;
  align-items: center;
  gap: 3rpx;
}

.meter__dot {
  width: 8rpx;
  height: 8rpx;
  border-radius: 50%;
  background: $m-line2;
}

.meter__dot--on {
  background: $m-brand;
}

.selling {
  margin-top: 14rpx;
  display: flex;
  flex-wrap: wrap;
  gap: 10rpx;
}

.selling__item {
  padding: 4rpx 14rpx;
  border: 1rpx solid $m-line;
  border-radius: 999rpx;
  color: $m-ink2;
  font-size: 22rpx;
}

.notice-line {
  margin-top: 16rpx;
  display: flex;
  align-items: center;
  gap: 10rpx;
  color: $m-amber;
  font-size: 24rpx;
}

.notice-line__alert {
  width: 10rpx;
  height: 10rpx;
  border-radius: 50%;
  background: $m-red;
  flex-shrink: 0;
}

.notice-line__text {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.notice-line__more {
  color: $m-amber;
  font-size: 22rpx;
  flex-shrink: 0;
}

.section {
  margin-top: 36rpx;
}

.section__head {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
}

.section__title {
  color: $m-ink;
  font-size: 30rpx;
  font-weight: 650;
}

.section__more {
  color: $m-muted;
  font-size: 22rpx;
}

.desc {
  margin-top: 14rpx;
  color: $m-ink2;
  font-size: 26rpx;
  line-height: 1.7;
}

.cast-line {
  margin-top: 10rpx;
  color: $m-muted;
  font-size: 22rpx;
}

.pre-show {
  margin-top: 14rpx;
  border-top: 1rpx solid $m-line2;
  padding-top: 6rpx;
}

.pre-row {
  display: flex;
  gap: 18rpx;
  padding: 10rpx 0;
}

.pre-row__label {
  width: 96rpx;
  color: $m-muted;
  font-size: 24rpx;
  flex-shrink: 0;
}

.pre-row__value {
  flex: 1;
  color: $m-ink2;
  font-size: 24rpx;
  line-height: 1.6;
}

.pre-row__value--link {
  color: $m-brand;
}

.pre-tip {
  margin-top: 8rpx;
  padding: 14rpx 18rpx;
  border: 1rpx solid $m-amberline;
  border-radius: 16rpx;
  background: $m-amber-bg;
  color: $m-amber;
  font-size: 22rpx;
}

.ai-entry {
  margin-top: 36rpx;
  padding: 24rpx;
  border: 1rpx solid $m-goldline;
  border-radius: 26rpx;
  background: linear-gradient(120deg, rgba(217, 182, 120, 0.12), rgba(17, 26, 28, 0.9));
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16rpx;
}

.ai-entry__title {
  color: $m-gold;
  font-size: 26rpx;
  font-weight: 650;
}

.ai-entry__sub {
  margin-top: 4rpx;
  color: $m-muted;
  font-size: 21rpx;
}

.ai-entry__tag {
  padding: 4rpx 12rpx;
  border: 1rpx solid $m-goldline;
  border-radius: 999rpx;
  color: $m-gold;
  font-size: 18rpx;
  white-space: nowrap;
}

.slot {
  margin-top: 14rpx;
  padding: 20rpx 22rpx;
  border: 1rpx solid $m-line;
  border-radius: 22rpx;
  background: $m-card;
  display: flex;
  align-items: center;
  gap: 18rpx;
}

.slot__time {
  color: $m-brand;
  font-size: 28rpx;
  font-weight: 600;
}

.slot__body {
  flex: 1;
}

.slot__name {
  color: $m-ink2;
  font-size: 24rpx;
}

.slot__meta {
  margin-top: 2rpx;
  color: $m-muted;
  font-size: 20rpx;
}

.slot__price {
  color: $m-amber;
  font-size: 26rpx;
}

.empty {
  padding: 32rpx;
  color: $m-faint;
  font-size: 24rpx;
  text-align: center;
}

.sh-bottom-bar {
  justify-content: space-between;
}

.price__label {
  color: $m-muted;
  font-size: 20rpx;
}

.price__value {
  color: $m-amber;
  font-size: 34rpx;
  font-weight: 650;
}

.unit {
  font-size: 20rpx;
  color: $m-muted;
}

.flex1 {
  flex: 1;
}

.error {
  margin-top: 40rpx;
  padding: 32rpx;
  border: 1rpx solid $m-redline;
  background: $m-red-bg;
  color: $m-red;
  border-radius: 24rpx;
}

@media screen and (max-width: 350px) {
  .cover {
    height: 560rpx;
  }

  .cover__title {
    font-size: 54rpx;
  }

  .facts {
    grid-template-columns: repeat(2, 1fr);
    row-gap: 18rpx;
  }

  .fact {
    border-right: none;
  }

  .fact:nth-child(odd) {
    border-right: 1rpx solid $m-line2;
  }

  .desc {
    font-size: 28rpx;
  }
}
</style>
