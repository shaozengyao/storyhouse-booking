<script setup lang="ts">
import { computed, ref } from 'vue';
import { onLoad } from '@dcloudio/uni-app';
import type { Theme } from '@storyhouse/types';
import { api } from '@/utils/api';
import { money, timeOf, dateLabel } from '@/utils/format';

const themeId = ref('1');
const theme = ref<Theme | null>(null);
const aiEnabled = ref(false);
const loading = ref(true);
const error = ref('');
const motionOn = ref(uni.getStorageSync('sh_motion') !== 'off');
const rootClass = computed(() => (motionOn.value ? 'sh-page' : 'sh-page reduce-motion'));

/** 难度/恐怖度 1–5 文案；0 或缺省不渲染（AC-B25-3-07） */
const LEVEL_LABELS = ['', '轻度', '适中', '偏重', '较强', '极强'];
function levelText(value?: number): string {
  const level = Number(value ?? 0);
  return level >= 1 && level <= 5 ? LEVEL_LABELS[level] : '';
}
const horrorText = computed(() => levelText(theme.value?.horrorLevel));
const difficultyText = computed(() => levelText(theme.value?.difficultyLevel));
const sellingPoints = computed(() =>
  (theme.value?.sellingPoints ?? []).filter((item) => Boolean(item)).slice(0, 3),
);

async function load(): Promise<void> {
  loading.value = true;
  error.value = '';
  try {
    const res = await api.getTheme(themeId.value);
    theme.value = res.data;
    await loadAiEntry();
  } catch (err) {
    error.value = (err as Error).message;
  } finally {
    setTimeout(() => {
      loading.value = false;
    }, 500);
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

function openSlots(): void {
  uni.navigateTo({ url: `/pages/slots/index?themeId=${themeId.value}` });
}

function openAi(): void {
  uni.navigateTo({ url: `/pages/ai/index?themeId=${themeId.value}` });
}

function openShop(): void {
  const current = theme.value;
  if (!current?.shopId) return;
  uni.navigateTo({ url: `/pages/shop/index?id=${current.shopId}` });
}

onLoad((options) => {
  if (options?.id) themeId.value = String(options.id);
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
        <view class="cover__glow" />
        <view class="cover__mono sh-mono">STORYHOUSE · {{ theme.filingStatus === 'FILED' ? '已备案' : '审核中' }}</view>
        <view class="cover__title">{{ theme.name }}</view>
        <view class="cover__tags">
          <text v-for="tag in theme.tags" :key="tag" class="sh-chip sh-chip--on">{{ tag }}</text>
        </view>
      </view>

      <view v-if="theme.shopName" class="shop-line enter" style="animation-delay: 24ms" @tap="openShop">
        <text class="shop-line__name">{{ theme.shopName }}</text>
        <text class="shop-line__more">门店信息 ›</text>
      </view>

      <view v-if="horrorText || difficultyText || sellingPoints.length" class="levels enter" style="animation-delay: 32ms">
        <text v-if="horrorText" class="sh-chip">恐怖度 {{ horrorText }}</text>
        <text v-if="difficultyText" class="sh-chip">难度 {{ difficultyText }}</text>
        <text v-for="point in sellingPoints" :key="point" class="sh-chip sh-chip--on">{{ point }}</text>
      </view>

      <view class="facts enter" style="animation-delay: 42ms">
        <view class="fact">
          <view class="fact__value sh-mono">{{ theme.durationMin }}</view>
          <view class="fact__label">分钟</view>
        </view>
        <view class="fact">
          <view class="fact__value sh-mono">{{ theme.minPlayers }}–{{ theme.maxPlayers }}</view>
          <view class="fact__label">人数</view>
        </view>
        <view class="fact">
          <view class="fact__value sh-mono">{{ theme.ageMin }}+</view>
          <view class="fact__label">适龄</view>
        </view>
        <view class="fact">
          <view class="fact__value sh-mono">{{ money(theme.priceSeat) }}</view>
          <view class="fact__label">起 / 人</view>
        </view>
      </view>

      <view class="section enter" style="animation-delay: 84ms">
        <view class="section__title">故事简介</view>
        <view class="desc">{{ theme.description }}</view>
      </view>

      <view class="section enter" style="animation-delay: 126ms">
        <view class="section__title">角色配置</view>
        <view class="roles">
          <view v-for="role in theme.roles" :key="role.roleType" class="role">
            <text class="role__name">{{ role.roleType }}</text>
            <text class="role__count sh-mono">{{ role.count }} 人</text>
            <text v-if="role.difficulty" class="role__diff">难度 {{ role.difficulty }}</text>
          </view>
        </view>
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
          <text class="section__more" @tap="openSlots">全部场次 ›</text>
        </view>
        <view v-for="slot in (theme.slots ?? []).slice(0, 3)" :key="slot.id" class="slot" @tap="openSlots">
          <view class="slot__time sh-mono">{{ timeOf(slot.startAt) }}</view>
          <view class="slot__body">
            <view class="slot__name">{{ dateLabel(slot.startAt) }} · {{ slot.roomName }}</view>
            <view class="slot__meta">已拼 {{ slot.soldSeats }}/{{ slot.maxPlayers }} 人 · {{ slot.groupState === 'READY' ? '已成局' : slot.groupState === 'WAITING' ? '拼场中' : '可预订' }}</view>
          </view>
          <view class="slot__price sh-mono">{{ money(slot.seatPrice) }}</view>
        </view>
        <view v-if="!(theme.slots ?? []).length" class="empty">近期暂无可约场次</view>
      </view>

      <view v-if="theme.ageNotice" class="age-notice">{{ theme.ageNotice }}</view>

      <view class="sh-bottom-bar">
        <view class="price">
          <view class="price__label">拼场起</view>
          <view class="price__value sh-mono">{{ money(theme.priceSeat) }}<text class="unit">/人</text></view>
        </view>
        <view class="sh-btn flex1" @tap="openSlots">选择场次</view>
      </view>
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

.cover__glow {
  position: absolute;
  width: 620rpx;
  height: 620rpx;
  right: -180rpx;
  top: -220rpx;
  border-radius: 50%;
  background: radial-gradient(circle, rgba(63, 209, 180, 0.32), transparent 66%);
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

.levels {
  display: flex;
  flex-wrap: wrap;
  gap: 12rpx;
  margin-top: 16rpx;
}

.age-notice {
  margin-top: 32rpx;
  padding: 18rpx 22rpx;
  border: 1rpx solid $m-amberline;
  border-radius: 18rpx;
  background: $m-amber-bg;
  color: $m-amber;
  font-size: 22rpx;
  line-height: 1.6;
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
  padding: 22rpx 0;
}

.fact {
  text-align: center;
  border-right: 1rpx solid $m-line2;
}

.fact:last-child {
  border-right: none;
}

.fact__value {
  color: $m-ink;
  font-size: 32rpx;
  font-weight: 600;
}

.fact__label {
  margin-top: 2rpx;
  color: $m-muted;
  font-size: 20rpx;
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

.notice {
  margin-top: 16rpx;
  padding: 16rpx 20rpx;
  border: 1rpx solid $m-amberline;
  border-radius: 18rpx;
  background: $m-amber-bg;
  color: $m-amber;
  font-size: 22rpx;
}

.roles {
  margin-top: 14rpx;
  display: flex;
  flex-wrap: wrap;
  gap: 14rpx;
}

.role {
  padding: 14rpx 22rpx;
  border: 1rpx solid $m-line;
  border-radius: 18rpx;
  background: $m-card-2;
  display: flex;
  align-items: center;
  gap: 12rpx;
}

.role__name {
  color: $m-ink;
  font-size: 24rpx;
  font-weight: 600;
}

.role__count,
.role__diff {
  color: $m-muted;
  font-size: 21rpx;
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
</style>
