<script setup lang="ts">
import { computed, ref } from 'vue';
import { onLoad, onShow } from '@dcloudio/uni-app';
import type { CharacterIntentOrder } from '@storyhouse/types';
import { api, ensureLogin } from '@/utils/api';
import { dateLabel, timeOf } from '@/utils/format';
import CharacterIntentSheet from '@/components/CharacterIntentSheet.vue';

/**
 * 我的角色：查看已登记的角色意愿，并在允许窗口内登记/修改一次。
 * 不涉及订单状态、座位与门店分配结果。
 */
const themeId = ref('');
const themeNameParam = ref('');
const list = ref<CharacterIntentOrder[]>([]);
const loading = ref(true);
const error = ref('');
const sheetOpen = ref(false);
const activeOrder = ref<CharacterIntentOrder | null>(null);
const motionOn = ref(uni.getStorageSync('sh_motion') !== 'off');
const rootClass = computed(() => (motionOn.value ? 'sh-page' : 'sh-page reduce-motion'));

const visibleList = computed(() =>
  themeId.value ? list.value.filter((item) => item.themeId === themeId.value) : list.value,
);
const headerHint = computed(() => {
  if (themeId.value) {
    return themeNameParam.value ? `只看《${themeNameParam.value}》的订单` : '只看当前主题的订单';
  }
  return '这里汇总你在各订单登记的角色意愿';
});

function goBack(): void {
  uni.navigateBack({ fail: () => uni.switchTab({ url: '/pages/profile/index' }) });
}

async function load(): Promise<void> {
  loading.value = true;
  error.value = '';
  try {
    await ensureLogin();
    const res = await api.myCharacterIntents();
    list.value = res.data.list;
  } catch (err) {
    error.value = (err as Error).message;
  } finally {
    loading.value = false;
  }
}

function openSheet(order: CharacterIntentOrder): void {
  if (!order.editable) {
    uni.showToast({ title: order.blockedReason ?? '当前不可登记', icon: 'none' });
    return;
  }
  activeOrder.value = order;
  sheetOpen.value = true;
}

function onSaved(order: CharacterIntentOrder): void {
  list.value = list.value.map((item) => (item.orderId === order.orderId ? order : item));
}

function openTheme(order: CharacterIntentOrder): void {
  uni.navigateTo({ url: `/pages/theme/index?id=${order.themeId}&entryScene=orders` });
}

function goHome(): void {
  uni.switchTab({ url: '/pages/home/index' });
}

onLoad((options) => {
  if (options?.themeId) themeId.value = String(options.themeId);
  if (options?.themeName) themeNameParam.value = decodeURIComponent(String(options.themeName));
});

onShow(() => {
  void load();
});
</script>

<template>
  <view :class="rootClass">
    <view class="sh-nav">
      <view class="sh-nav__back" @tap="goBack">‹</view>
      <view class="sh-nav__title">我的角色</view>
      <view class="nav-space" />
    </view>

    <view class="intro">
      <view class="intro__title">角色意愿</view>
      <view class="intro__desc">
        {{ headerHint }}。只登记意愿、不锁座；门店确认前统一显示「已登记」，
        开场前 4 小时可修改一次。
      </view>
    </view>

    <view v-if="loading" class="skeleton list-skeleton" />
    <view v-else-if="error" class="error">
      {{ error }}
      <view class="sh-btn sh-btn--ghost retry" @tap="load">重试</view>
    </view>
    <template v-else>
      <view v-if="!visibleList.length" class="empty">
        <view class="empty__text">
          {{ themeId ? '这个主题还没有可登记意愿的订单' : '还没有可登记角色意愿的订单' }}
        </view>
        <view class="empty__sub">先选一场戏，付款后即可登记想演的角色</view>
        <view class="sh-btn sh-btn--ghost empty__btn" @tap="goHome">去看主题</view>
      </view>

      <view v-for="order in visibleList" :key="order.orderId" class="order">
        <view class="order__head">
          <view class="order__theme" @tap="openTheme(order)">{{ order.themeName }}</view>
          <text class="order__no sh-mono">{{ order.orderNo }}</text>
        </view>
        <view class="order__meta">
          {{ dateLabel(order.slotStartAt) }} · {{ timeOf(order.slotStartAt) }}
          <text v-if="order.shopName"> · {{ order.shopName }}</text>
        </view>

        <view v-if="order.intents.length" class="intents">
          <view v-for="intent in order.intents" :key="intent.characterId" class="intent">
            <text class="intent__rank sh-mono">{{ intent.rank }}</text>
            <text class="intent__name">{{ intent.name }}</text>
            <text class="intent__role">{{ intent.archetype || '角色' }}</text>
            <text class="intent__status">已登记</text>
          </view>
        </view>
        <view v-else class="order__none">还未登记角色意愿</view>

        <view class="order__foot">
          <view class="order__hint">
            <text v-if="order.editable">
              <text v-if="order.editNo > 0">已修改 {{ order.editNo - 1 }} 次 · </text>
              截至 {{ dateLabel(order.editDeadline) }} {{ timeOf(order.editDeadline) }} 可改一次
            </text>
            <text v-else>{{ order.blockedReason ?? '当前不可登记' }}</text>
          </view>
          <view
            class="order__btn"
            :class="{ 'order__btn--off': !order.editable }"
            @tap="openSheet(order)"
          >
            {{ order.intents.length ? '修改意愿' : '登记意愿' }}
          </view>
        </view>
      </view>

      <view class="foot-note">门店会参考意愿安排角色；拼场阵容以现场安排为准，不保证指定角色。</view>
    </template>

    <CharacterIntentSheet
      :visible="sheetOpen"
      :order="activeOrder"
      @close="sheetOpen = false"
      @saved="onSaved"
    />
  </view>
</template>

<style lang="scss" scoped>
.nav-space {
  width: 64rpx;
}

.intro {
  margin-top: 20rpx;
  padding: 24rpx 26rpx;
  border: 1rpx solid $m-line;
  border-radius: 24rpx;
  background: $m-card;
}

.intro__title {
  color: $m-ink;
  font-size: 30rpx;
  font-weight: 650;
}

.intro__desc {
  margin-top: 8rpx;
  color: $m-muted;
  font-size: 22rpx;
  line-height: 1.7;
}

.list-skeleton {
  height: 320rpx;
  margin-top: 24rpx;
}

.order {
  margin-top: 22rpx;
  padding: 24rpx;
  border: 1rpx solid $m-line;
  border-radius: 26rpx;
  background: $m-card;
}

.order__head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12rpx;
}

.order__theme {
  color: $m-ink;
  font-size: 30rpx;
  font-weight: 650;
}

.order__no {
  color: $m-faint;
  font-size: 19rpx;
}

.order__meta {
  margin-top: 6rpx;
  color: $m-muted;
  font-size: 21rpx;
}

.intents {
  display: flex;
  flex-direction: column;
  gap: 10rpx;
  margin-top: 18rpx;
}

.intent {
  display: flex;
  align-items: center;
  gap: 12rpx;
  padding: 12rpx 16rpx;
  border: 1rpx solid $m-line2;
  border-radius: 16rpx;
  background: $m-card-2;
}

.intent__rank {
  width: 34rpx;
  height: 34rpx;
  border-radius: 50%;
  background: $m-gold;
  color: #0d1416;
  font-size: 19rpx;
  font-weight: 700;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.intent__name {
  color: $m-ink;
  font-size: 25rpx;
  font-weight: 600;
}

.intent__role {
  flex: 1;
  color: $m-muted;
  font-size: 20rpx;
}

.intent__status {
  padding: 2rpx 12rpx;
  border: 1rpx solid $m-brandline;
  border-radius: 999rpx;
  color: $m-brand;
  font-size: 18rpx;
}

.order__none {
  margin-top: 16rpx;
  padding: 16rpx;
  border: 1rpx dashed $m-line;
  border-radius: 16rpx;
  color: $m-faint;
  font-size: 21rpx;
}

.order__foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16rpx;
  margin-top: 18rpx;
}

.order__hint {
  flex: 1;
  color: $m-faint;
  font-size: 20rpx;
  line-height: 1.6;
}

.order__btn {
  padding: 12rpx 26rpx;
  border: 1rpx solid $m-brandline;
  border-radius: 999rpx;
  background: $m-tint;
  color: $m-brand;
  font-size: 22rpx;
}

.order__btn--off {
  border-color: $m-line;
  background: $m-card-2;
  color: $m-faint;
}

.empty {
  margin-top: 60rpx;
  padding: 60rpx 24rpx;
  border: 1rpx dashed $m-line;
  border-radius: 24rpx;
  text-align: center;
}

.empty__text {
  color: $m-ink2;
  font-size: 26rpx;
}

.empty__sub {
  margin-top: 8rpx;
  color: $m-faint;
  font-size: 21rpx;
}

.empty__btn {
  width: 240rpx;
  height: 76rpx;
  margin: 22rpx auto 0;
  font-size: 24rpx;
}

.foot-note {
  margin-top: 24rpx;
  color: $m-faint;
  font-size: 20rpx;
  line-height: 1.7;
  text-align: center;
}

.error {
  padding: 70rpx 24rpx;
  color: $m-red;
  font-size: 24rpx;
  text-align: center;
}

.retry {
  width: 220rpx;
  height: 76rpx;
  margin: 24rpx auto 0;
  font-size: 24rpx;
}
</style>
