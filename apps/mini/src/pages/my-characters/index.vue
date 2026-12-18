<script setup lang="ts">
import { computed, ref } from 'vue';
import { onLoad, onShow } from '@dcloudio/uni-app';
import type { CharacterIntentOrder } from '@storyhouse/types';
import { api, ensureLogin } from '@/utils/api';
import { dateLabel, timeOf } from '@/utils/format';
import CharacterIntentSheet from '@/components/CharacterIntentSheet.vue';
import CastChangeSheet from '@/components/CastChangeSheet.vue';

/**
 * 我的角色：5 态展示（未登记/已登记/已分配/已更换/已释放）。
 * - 门店分配即生效（B-01 采用 C），每单可申请更换 1 次，门店处理前角色仍保留；
 * - 只登记意愿、不锁座，不改订单状态。
 */
const themeId = ref('');
const themeNameParam = ref('');
const list = ref<CharacterIntentOrder[]>([]);
const loading = ref(true);
const error = ref('');
const sheetOpen = ref(false);
const activeOrder = ref<CharacterIntentOrder | null>(null);
const changeOpen = ref(false);
const changeOrder = ref<CharacterIntentOrder | null>(null);
const motionOn = ref(uni.getStorageSync('sh_motion') !== 'off');
const rootClass = computed(() => (motionOn.value ? 'sh-page' : 'sh-page reduce-motion'));

const visibleList = computed(() =>
  themeId.value ? list.value.filter((item) => item.themeId === themeId.value) : list.value,
);
const headerHint = computed(() => {
  if (themeId.value) {
    return themeNameParam.value ? `只看《${themeNameParam.value}》的订单` : '只看当前主题的订单';
  }
  return '这里汇总你在各订单的角色状态';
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

/** 申请更换：门店处理前角色仍保留，每单 1 次 */
function openChange(order: CharacterIntentOrder): void {
  if (!order.changeEditable) {
    uni.showToast({ title: order.changeBlockedReason ?? '当前不可申请更换', icon: 'none' });
    return;
  }
  changeOrder.value = order;
  changeOpen.value = true;
}

function onChanged(): void {
  void load();
}

function stateClass(order: CharacterIntentOrder): string {
  return `state--${String(order.castState ?? 'NOT_REGISTERED').toLowerCase()}`;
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
      <view class="sh-nav__title">试装概念卡</view>
      <view class="nav-space" />
    </view>

    <view class="intro">
      <view class="intro__title">试装概念 / 不是本场角色</view>
      <view class="intro__desc">
        {{ headerHint }}。试装概念卡只做风格示意，不代表本场角色；本场角色由门店排定，核销后在道具箱发放。
        只登记意愿、不锁座，拼场阵容以现场安排为准。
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
          <text class="state" :class="stateClass(order)">
            {{ order.castStateText || '未登记' }}
          </text>
        </view>
        <view class="order__meta">
          {{ dateLabel(order.slotStartAt) }} · {{ timeOf(order.slotStartAt) }}
          <text v-if="order.shopName"> · {{ order.shopName }}</text>
          <text class="order__no sh-mono"> · {{ order.orderNo }}</text>
        </view>

        <!-- 已分配 / 已更换：角色卡（门店分配即生效） -->
        <view v-if="order.cast" class="cast">
          <view class="cast__avatar">
            <image
              v-if="order.cast.portraitUrl"
              class="cast__img"
              :src="order.cast.portraitUrl"
              mode="aspectFill"
            />
            <text v-else class="cast__initial">{{ order.cast.name.slice(0, 1) }}</text>
          </view>
          <view class="cast__body">
            <view class="cast__name">{{ order.cast.name }}</view>
            <view class="cast__meta">
              {{ order.cast.archetype || '角色' }} · {{ order.cast.costumeCount }} 套服装可试装
            </view>
            <view class="cast__hint">
              {{
                order.cast.changeRequested
                  ? '已申请更换，门店处理前仍保留当前角色'
                  : order.castHint || '核销后在道具箱发放角色卡'
              }}
            </view>
          </view>
        </view>

        <view v-else-if="order.intents.length" class="intents">
          <view v-for="intent in order.intents" :key="intent.characterId" class="intent">
            <text class="intent__rank sh-mono">{{ intent.rank }}</text>
            <text class="intent__name">{{ intent.name }}</text>
            <text class="intent__role">{{ intent.archetype || '角色' }}</text>
            <text class="intent__status">已登记</text>
          </view>
        </view>
        <view v-else class="order__none">还未登记角色意愿</view>

        <view v-if="order.castState === 'RELEASED'" class="released">
          <text class="released__text">{{ order.castHint || '门店已释放该角色' }}</text>
          <text class="released__sub">门店释放不占用你的修改次数，可以重新登记意愿。</text>
        </view>

        <view v-if="order.unmatched" class="unmatched">
          <view class="unmatched__head">
            <text class="unmatched__tag">未匹配</text>
            <text class="unmatched__title">门店本场没能匹配到合适的角色</text>
          </view>
          <text class="unmatched__reason">原因：{{ order.unmatchedReason || '本场角色安排已满' }}</text>
          <text class="unmatched__sub">
            {{
              order.editable
                ? '可以改选一次角色意愿，或到店与主持沟通现场协调。'
                : '可到店与主持沟通现场协调。'
            }}
          </text>
        </view>

        <view class="order__foot">
          <view class="order__hint">
            <text v-if="order.cast">
              {{
                order.cast.changeRequested
                  ? '已提交更换申请，等待门店处理'
                  : order.changeEditable
                    ? '如需更换角色，可在截止前申请 1 次'
                    : order.changeBlockedReason || '当前不可申请更换'
              }}
            </text>
            <text v-else-if="order.editable">
              <text v-if="order.editNo > 0">已修改 {{ order.editNo - 1 }} 次 · </text>
              截至 {{ dateLabel(order.editDeadline) }} {{ timeOf(order.editDeadline) }} 可改一次
            </text>
            <text v-else>{{ order.blockedReason ?? '当前不可登记' }}</text>
          </view>
          <view
            v-if="order.cast"
            class="order__btn"
            :class="{ 'order__btn--off': !order.changeEditable }"
            @tap="openChange(order)"
          >
            {{ order.cast.changeRequested ? '已申请更换' : '申请更换' }}
          </view>
          <view
            v-else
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

    <CastChangeSheet
      :visible="changeOpen"
      :order="changeOrder"
      @close="changeOpen = false"
      @saved="onChanged"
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

/* 角色 5 态：未登记 / 已登记 / 已分配 / 已更换 / 已释放 */
.state {
  flex-shrink: 0;
  padding: 2rpx 14rpx;
  border: 1rpx solid $m-line;
  border-radius: 999rpx;
  color: $m-muted;
  font-size: 19rpx;
}

.state--registered {
  border-color: $m-brandline;
  color: $m-brand;
}

.state--assigned {
  border-color: $m-goldline;
  background: $m-gold-bg;
  color: $m-gold;
}

.state--changed {
  border-color: $m-amberline;
  background: $m-amber-bg;
  color: $m-amber;
}

.state--released {
  border-color: $m-line;
  background: $m-card-2;
  color: $m-faint;
}

.cast {
  display: flex;
  gap: 18rpx;
  margin-top: 18rpx;
  padding: 18rpx;
  border: 1rpx solid $m-goldline;
  border-radius: 20rpx;
  background: $m-gold-bg;
}

.cast__avatar {
  width: 104rpx;
  height: 104rpx;
  border-radius: 16rpx;
  overflow: hidden;
  flex-shrink: 0;
  background: $m-card-2;
  display: flex;
  align-items: center;
  justify-content: center;
}

.cast__img {
  width: 100%;
  height: 100%;
}

.cast__initial {
  color: $m-gold;
  font-size: 42rpx;
  font-weight: 700;
}

.cast__body {
  flex: 1;
  min-width: 0;
}

.cast__name {
  color: $m-ink;
  font-size: 28rpx;
  font-weight: 650;
}

.cast__meta {
  margin-top: 4rpx;
  color: $m-muted;
  font-size: 21rpx;
}

.cast__hint {
  margin-top: 6rpx;
  color: $m-gold;
  font-size: 20rpx;
  line-height: 1.6;
}

.released {
  margin-top: 16rpx;
  padding: 14rpx 18rpx;
  border: 1rpx dashed $m-amberline;
  border-radius: 16rpx;
  background: $m-amber-bg;
}

.released__text {
  display: block;
  color: $m-amber;
  font-size: 22rpx;
  line-height: 1.6;
}

.released__sub {
  display: block;
  margin-top: 4rpx;
  color: $m-muted;
  font-size: 20rpx;
  line-height: 1.6;
}

.unmatched {
  margin-top: 16rpx;
  padding: 16rpx 18rpx;
  border: 1rpx solid $m-amberline;
  border-radius: 16rpx;
  background: $m-amber-bg;
}

.unmatched__head {
  display: flex;
  align-items: center;
  gap: 10rpx;
}

.unmatched__tag {
  padding: 2rpx 12rpx;
  border-radius: 999rpx;
  background: $m-amber;
  color: #1b1206;
  font-size: 18rpx;
}

.unmatched__title {
  color: $m-ink;
  font-size: 23rpx;
  font-weight: 600;
}

.unmatched__reason {
  display: block;
  margin-top: 8rpx;
  color: $m-amber;
  font-size: 21rpx;
  line-height: 1.6;
}

.unmatched__sub {
  display: block;
  margin-top: 4rpx;
  color: $m-muted;
  font-size: 20rpx;
  line-height: 1.6;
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
  /* 热区 ≥88rpx（44px）：与 CharacterIntentSheet 底部按钮一致 */
  min-height: 88rpx;
  padding: 0 32rpx;
  display: flex;
  align-items: center;
  justify-content: center;
  box-sizing: border-box;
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
