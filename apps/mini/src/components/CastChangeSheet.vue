<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { CharacterIntentOrder } from '@storyhouse/types';
import { api } from '@/utils/api';
import { dateLabel, timeOf } from '@/utils/format';

/**
 * 申请更换角色：每单仅 1 次，门店处理前角色仍保留（不悬空）。
 * 门店同意后会改派或释放；释放不消耗玩家的修改次数。
 */
const props = defineProps<{
  visible: boolean;
  order: CharacterIntentOrder | null;
}>();

const emit = defineEmits<{
  (event: 'close'): void;
  (event: 'saved'): void;
}>();

const reason = ref('');
const submitting = ref(false);
const errorText = ref('');

const disabledReason = computed(() => {
  const order = props.order;
  if (!order) return '订单信息缺失';
  if (!order.cast) return '当前订单还没有分配角色';
  if (order.cast.changeRequested) return '已提交更换申请，等待门店处理';
  if (order.changeUsed) return '每单仅可申请更换一次，已使用';
  if (!order.changeEditable) return order.changeBlockedReason ?? '当前不可申请更换';
  return '';
});

const deadlineText = computed(() =>
  props.order?.changeDeadline
    ? `${dateLabel(props.order.changeDeadline)} ${timeOf(props.order.changeDeadline)}`
    : '',
);

watch(
  () => [props.visible, props.order?.orderId],
  () => {
    if (props.visible) {
      reason.value = '';
      errorText.value = '';
    }
  },
);

async function submit(): Promise<void> {
  const order = props.order;
  if (!order) return;
  if (disabledReason.value) {
    errorText.value = disabledReason.value;
    return;
  }
  submitting.value = true;
  errorText.value = '';
  try {
    await api.requestCastChange(order.orderId, reason.value.trim() || undefined);
    emit('saved');
    emit('close');
  } catch (err) {
    errorText.value = (err as Error).message;
  } finally {
    submitting.value = false;
  }
}
</script>

<template>
  <view v-if="visible && order" class="cc-mask" @tap="$emit('close')">
    <view class="cc-sheet" @tap.stop>
      <view class="cc-grip" />
      <view class="cc-head">
        <view>
          <view class="cc-title">申请更换角色</view>
          <view class="cc-sub">{{ order.themeName }} · {{ order.orderNo }}</view>
        </view>
        <view class="cc-close" @tap="$emit('close')">×</view>
      </view>

      <view class="cc-body">
        <view v-if="order.cast" class="cc-current">
          <view class="cc-current__name">当前角色 · {{ order.cast.name }}</view>
          <view class="cc-current__meta">
            {{ order.cast.archetype || '角色' }} · {{ order.cast.costumeCount }} 套服装可试装
          </view>
        </view>

        <view class="cc-tip">
          门店处理前你仍保留当前角色。每单仅可申请 1 次，
          <text v-if="deadlineText">请在 {{ deadlineText }} 前提交。</text>
          门店同意后会为你改派或释放。
        </view>

        <textarea
          v-model="reason"
          class="cc-input"
          maxlength="100"
          :disabled="submitting"
          placeholder="想换成谁、为什么（选填，门店可见）"
        />
        <view v-if="errorText" class="cc-error">{{ errorText }}</view>
        <view v-if="disabledReason" class="cc-error">{{ disabledReason }}</view>
      </view>

      <view class="cc-foot">
        <view class="sh-btn sh-btn--ghost cc-foot__btn" @tap="$emit('close')">取消</view>
        <view
          class="sh-btn cc-foot__btn"
          :class="{ 'sh-btn--disabled': submitting || Boolean(disabledReason) }"
          @tap="submit"
        >
          {{ submitting ? '提交中…' : '提交申请' }}
        </view>
      </view>
    </view>
  </view>
</template>

<style lang="scss" scoped>
@keyframes cc-sheet-up {
  from {
    transform: translate3d(0, 100%, 0);
  }
  to {
    transform: translate3d(0, 0, 0);
  }
}

.cc-mask {
  position: fixed;
  inset: 0;
  z-index: 70;
  background: rgba(4, 8, 9, 0.66);
  display: flex;
  align-items: flex-end;
}

.cc-sheet {
  width: 100%;
  border-radius: 32rpx 32rpx 0 0;
  border-top: 1rpx solid $m-line;
  background: $m-panel;
  animation: cc-sheet-up 260ms $e-out both;
}

.cc-grip {
  width: 72rpx;
  height: 6rpx;
  margin: 16rpx auto 0;
  border-radius: 999rpx;
  background: $m-line;
}

.cc-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  padding: 20rpx 32rpx 8rpx;
}

.cc-title {
  color: $m-ink;
  font-size: 32rpx;
  font-weight: 650;
}

.cc-sub {
  margin-top: 4rpx;
  color: $m-muted;
  font-size: 21rpx;
}

.cc-close {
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

.cc-body {
  padding: 6rpx 32rpx 0;
}

.cc-current {
  padding: 18rpx 20rpx;
  border: 1rpx solid $m-goldline;
  border-radius: 18rpx;
  background: $m-gold-bg;
}

.cc-current__name {
  color: $m-ink;
  font-size: 26rpx;
  font-weight: 600;
}

.cc-current__meta {
  margin-top: 4rpx;
  color: $m-muted;
  font-size: 21rpx;
}

.cc-tip {
  margin-top: 14rpx;
  color: $m-muted;
  font-size: 21rpx;
  line-height: 1.7;
}

.cc-input {
  width: 100%;
  height: 150rpx;
  margin-top: 14rpx;
  padding: 16rpx;
  box-sizing: border-box;
  border: 1rpx solid $m-line;
  border-radius: 18rpx;
  background: $m-card;
  color: $m-ink;
  font-size: 23rpx;
}

.cc-error {
  margin-top: 10rpx;
  color: $m-red;
  font-size: 21rpx;
  line-height: 1.6;
}

.cc-foot {
  display: flex;
  gap: 16rpx;
  padding: 20rpx 32rpx 32rpx;
}

.cc-foot__btn {
  flex: 1;
  height: 84rpx;
  font-size: 24rpx;
}
</style>
