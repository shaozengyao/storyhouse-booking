<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { CharacterIntentOrder } from '@storyhouse/types';
import { api } from '@/utils/api';
import { dateLabel, timeOf } from '@/utils/format';

/**
 * 选角意愿：只登记 1-3 个顺位角色。
 * 不锁座、不承诺「演 TA」；门店未确认时一律显示「已登记」。
 */
const props = defineProps<{
  visible: boolean;
  order: CharacterIntentOrder | null;
}>();

const emit = defineEmits<{
  (event: 'close'): void;
  (event: 'saved', order: CharacterIntentOrder): void;
}>();

const selectedIds = ref<string[]>([]);
const submitting = ref(false);
const errorText = ref('');

const deadlineText = computed(() =>
  props.order?.editDeadline
    ? `${dateLabel(props.order.editDeadline)} ${timeOf(props.order.editDeadline)}`
    : '',
);
const disabledReason = computed(() => {
  const order = props.order;
  if (!order) return '订单信息缺失';
  if (!order.characters.length) return '本主题暂未开放可扮演角色';
  if (!order.editable) return order.blockedReason ?? '当前不可登记角色意愿';
  return '';
});

watch(
  () => [props.visible, props.order?.orderId, props.order?.editNo],
  () => {
    if (!props.visible) {
      return;
    }
    selectedIds.value = (props.order?.intents ?? []).map((item) => item.characterId);
    errorText.value = '';
  },
);

function rankOf(characterId: string): number {
  return selectedIds.value.indexOf(characterId) + 1;
}

function toggle(characterId: string): void {
  if (!props.order?.editable) {
    errorText.value = disabledReason.value;
    return;
  }
  const index = selectedIds.value.indexOf(characterId);
  if (index >= 0) {
    selectedIds.value.splice(index, 1);
    return;
  }
  if (selectedIds.value.length >= 3) {
    errorText.value = '最多登记 3 个意愿角色，先取消一个再选';
    return;
  }
  selectedIds.value.push(characterId);
  errorText.value = '';
}

async function submit(): Promise<void> {
  const order = props.order;
  if (!order) return;
  if (!selectedIds.value.length) {
    errorText.value = '请至少选择一个角色';
    return;
  }
  if (!order.editable) {
    errorText.value = disabledReason.value;
    return;
  }
  submitting.value = true;
  errorText.value = '';
  try {
    const res = await api.saveCharacterIntents(order.orderId, selectedIds.value);
    emit('saved', res.data);
    emit('close');
    uni.showToast({ title: '已登记角色意愿', icon: 'success' });
  } catch (err) {
    errorText.value = (err as Error).message;
  } finally {
    submitting.value = false;
  }
}
</script>

<template>
  <view v-if="visible && order" class="ci-mask fade-in" @tap="$emit('close')">
    <view class="ci-sheet" @tap.stop>
      <view class="ci-grip" />
      <view class="ci-head">
        <view>
          <view class="ci-title">登记角色意愿</view>
          <view class="ci-sub">{{ order.themeName }} · {{ order.orderNo }}</view>
        </view>
        <text class="ci-close" @tap="$emit('close')">×</text>
      </view>

      <view class="ci-tip">
        只登记意愿，不锁座；门店未确认前显示「已登记」。
        <text v-if="deadlineText">开场前 4 小时（{{ deadlineText }} 前）可改一次。</text>
      </view>

      <scroll-view scroll-y class="ci-body">
        <view
          v-for="item in order.characters"
          :key="item.id"
          class="ci-role"
          :class="{
            'ci-role--on': rankOf(item.id) > 0,
            'ci-role--disabled': !order.editable,
          }"
          @tap="toggle(item.id)"
        >
          <view class="ci-role__rank" :class="{ 'ci-role__rank--on': rankOf(item.id) > 0 }">
            {{ rankOf(item.id) > 0 ? rankOf(item.id) : '' }}
          </view>
          <view class="ci-role__body">
            <view class="ci-role__name">
              {{ item.name }}
              <text v-if="item.tryonable" class="ci-role__badge">可试装</text>
            </view>
            <view class="ci-role__meta">
              {{ item.archetype || '角色' }} · 难度 {{ item.difficulty }} · {{ item.costumeCount }} 套服装
            </view>
          </view>
        </view>

        <view v-if="order.intents.length" class="ci-current">
          当前已登记：{{ order.intents.map((item) => `${item.rank}. ${item.name}`).join('、') }}
          <text class="ci-current__tag">已登记</text>
        </view>

        <view v-if="disabledReason" class="ci-blocked">{{ disabledReason }}</view>
        <view v-if="errorText" class="ci-error">{{ errorText }}</view>
        <view class="ci-note">
          门店会参考意愿安排角色；拼场时可能需要平衡阵容，最终以现场安排为准。
        </view>
      </scroll-view>

      <view class="ci-foot">
        <view class="sh-btn sh-btn--ghost ci-foot__btn" @tap="$emit('close')">取消</view>
        <view
          class="sh-btn ci-foot__btn"
          :class="{ 'sh-btn--disabled': submitting || Boolean(disabledReason) }"
          @tap="submit"
        >
          {{ submitting ? '提交中…' : order.editNo > 0 ? '保存修改' : '提交意愿' }}
        </view>
      </view>
    </view>
  </view>
</template>

<style lang="scss" scoped>
@keyframes ci-sheet-up {
  from {
    transform: translate3d(0, 100%, 0);
  }
  to {
    transform: translate3d(0, 0, 0);
  }
}

.ci-mask {
  position: fixed;
  inset: 0;
  z-index: 60;
  background: rgba(4, 8, 9, 0.66);
  display: flex;
  align-items: flex-end;
}

.ci-sheet {
  width: 100%;
  height: 78vh;
  border-radius: 32rpx 32rpx 0 0;
  border-top: 1rpx solid $m-line;
  background: $m-panel;
  display: flex;
  flex-direction: column;
  animation: ci-sheet-up 260ms $e-out both;
}

.ci-grip {
  width: 72rpx;
  height: 6rpx;
  margin: 16rpx auto 0;
  border-radius: 999rpx;
  background: $m-line;
}

.ci-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  padding: 20rpx 32rpx 10rpx;
}

.ci-title {
  color: $m-ink;
  font-size: 32rpx;
  font-weight: 650;
}

.ci-sub {
  margin-top: 4rpx;
  color: $m-muted;
  font-size: 21rpx;
}

.ci-close {
  width: 64rpx;
  height: 64rpx;
  border-radius: 50%;
  border: 1rpx solid $m-line;
  color: $m-ink2;
  font-size: 34rpx;
  display: flex;
  align-items: center;
  justify-content: center;
}

.ci-tip {
  margin: 0 32rpx 10rpx;
  padding: 14rpx 18rpx;
  border: 1rpx solid $m-amberline;
  border-radius: 16rpx;
  background: $m-amber-bg;
  color: $m-amber;
  font-size: 21rpx;
  line-height: 1.7;
}

.ci-body {
  flex: 1;
  min-height: 0;
  padding: 0 32rpx;
  box-sizing: border-box;
}

.ci-role {
  display: flex;
  align-items: center;
  gap: 18rpx;
  margin-top: 14rpx;
  padding: 20rpx;
  border: 1rpx solid $m-line;
  border-radius: 20rpx;
  background: $m-card;
}

.ci-role--on {
  border-color: $m-goldline;
  background: $m-gold-bg;
}

.ci-role--disabled {
  opacity: 0.6;
}

.ci-role__rank {
  width: 44rpx;
  height: 44rpx;
  border-radius: 50%;
  border: 1rpx solid $m-line;
  color: $m-faint;
  font-size: 22rpx;
  font-family: ui-monospace, monospace;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.ci-role__rank--on {
  border-color: $m-gold;
  background: $m-gold;
  color: #0d1416;
  font-weight: 700;
}

.ci-role__name {
  color: $m-ink;
  font-size: 27rpx;
  font-weight: 600;
}

.ci-role__badge {
  margin-left: 10rpx;
  padding: 2rpx 10rpx;
  border-radius: 999rpx;
  border: 1rpx solid $m-goldline;
  color: $m-gold;
  font-size: 18rpx;
  font-weight: 400;
}

.ci-role__meta {
  margin-top: 4rpx;
  color: $m-muted;
  font-size: 21rpx;
}

.ci-current {
  margin-top: 22rpx;
  color: $m-ink2;
  font-size: 22rpx;
  line-height: 1.7;
}

.ci-current__tag {
  margin-left: 8rpx;
  padding: 2rpx 10rpx;
  border-radius: 999rpx;
  border: 1rpx solid $m-brandline;
  color: $m-brand;
  font-size: 18rpx;
}

.ci-blocked {
  margin-top: 18rpx;
  color: $m-amber;
  font-size: 22rpx;
}

.ci-error {
  margin-top: 12rpx;
  color: $m-red;
  font-size: 22rpx;
}

.ci-note {
  margin-top: 20rpx;
  color: $m-faint;
  font-size: 20rpx;
  line-height: 1.7;
}

.ci-foot {
  display: flex;
  gap: 16rpx;
  padding: 18rpx 32rpx calc(22rpx + env(safe-area-inset-bottom));
}

.ci-foot__btn {
  flex: 1;
  height: 88rpx;
  font-size: 27rpx;
}
</style>
