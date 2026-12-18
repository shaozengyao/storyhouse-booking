<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';

const props = withDefaults(
  defineProps<{
    visible: boolean;
    themeName?: string;
    roomName?: string;
    variant?: 'harbor' | 'republic' | 'stardust';
    busy?: boolean;
  }>(),
  { themeName: '', roomName: '', variant: 'harbor', busy: false },
);
const emit = defineEmits<{
  (e: 'close'): void;
  (e: 'enter-box'): void;
}>();

const phase = ref<'idle' | 'opening' | 'after'>('idle');
let timer: ReturnType<typeof setTimeout> | null = null;
const reduceMotion = uni.getStorageSync('sh_motion') === 'off';

const doorLine = computed(() =>
  props.variant === 'stardust' ? '门后面是你的房间。' : '门后面是你的场次。',
);
const afterLine = computed(() => {
  if (props.variant === 'republic') return '钟响之前，先看路。';
  if (props.variant === 'stardust') return '灯亮之前，先想好要留下什么。';
  return '灯亮之前，先别说话。';
});
const plateText = computed(() => props.roomName || props.themeName || '本场入口');

function pushDoor(): void {
  if (phase.value !== 'idle' || props.busy) return;
  phase.value = 'opening';
  timer = setTimeout(
    () => {
      phase.value = 'after';
    },
    reduceMotion ? 120 : 600,
  );
}

function skip(): void {
  emit('enter-box');
}

watch(
  () => props.visible,
  (value) => {
    if (!value) {
      phase.value = 'idle';
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
    }
  },
);

onBeforeUnmount(() => {
  if (timer) clearTimeout(timer);
});
</script>

<template>
  <view v-if="visible" class="door-layer" :class="[`door-layer--${variant}`, { 'is-open': phase !== 'idle' }]">
    <view class="door-layer__top">
      <text class="door-layer__status">{{ themeName }} · 已核销</text>
      <view class="door-layer__close" @tap="emit('close')">×</view>
    </view>

    <view class="door-layer__timer">
      <text class="door-layer__eyebrow">DOORS OPEN / 已可入场</text>
      <text class="door-layer__line">{{ doorLine }}</text>
    </view>

    <view class="door-layer__wrap" @tap="pushDoor">
      <view class="frame">
        <view class="door" :class="{ 'ix-door': phase === 'opening' }">
          <view class="rivets" />
          <view class="plate">
            <text class="plate__en">AUTHORIZED ONLY</text>
            <text class="plate__zh">{{ plateText }}</text>
          </view>
          <view v-if="variant === 'harbor'" class="wheel">
            <view class="spoke" />
            <view class="spoke s2" />
            <view class="spoke s3" />
          </view>
          <view v-else class="handle" />
          <view class="engrave">{{ variant === 'harbor' ? 'STORYHOUSE · MIST HARBOR' : 'STORYHOUSE · ADMIT ONE' }}</view>
          <view class="ix-door__light light" />
          <view class="light bottom" />
        </view>
        <view class="door-hint">
          <text class="door-hint__t">{{ phase === 'after' ? afterLine : doorLine }}</text>
          <text class="door-hint__s">{{ phase === 'after' ? '本场道具箱已就绪' : '轻推，或点击下方按钮' }}</text>
          <view v-if="phase === 'idle'" class="door-hint__ar" />
        </view>
      </view>
    </view>

    <view class="door-layer__cta">
      <view v-if="phase !== 'after'" class="ix-btn" :class="{ 'ix-btn--disabled': busy }" @tap="pushDoor">
        {{ busy ? '门有点重，再推一次' : '推开门' }}
      </view>
      <view v-else class="ix-btn ix-btn--gold" @tap="emit('enter-box')">进入本场道具箱</view>
      <text class="door-layer__skip" @tap="skip">跳过，直接进入本场</text>
    </view>
  </view>
</template>

<style lang="scss" scoped>
.door-layer {
  position: fixed;
  inset: 0;
  z-index: 200;
  padding: 44rpx 32rpx calc(32rpx + env(safe-area-inset-bottom));
  display: flex;
  flex-direction: column;
  background:
    radial-gradient(70% 55% at 50% 46%, rgba(230, 180, 92, 0.16) 0%, rgba(230, 180, 92, 0.03) 40%, transparent 62%),
    radial-gradient(90% 60% at 20% 0%, rgba(59, 240, 210, 0.06) 0%, transparent 55%),
    linear-gradient(180deg, #0b120f 0%, #060a08 55%, #030504 100%);
}

.door-layer__top {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.door-layer__status {
  font-family: $i-mono;
  font-size: 18rpx;
  letter-spacing: 0.16em;
  color: $i-muted;
}

.door-layer__close {
  width: 64rpx;
  height: 64rpx;
  border: 1rpx solid $i-line;
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 30rpx;
  color: $i-ink-2;
  background: rgba(255, 255, 255, 0.03);
}

.door-layer__timer {
  margin-top: 20rpx;
  text-align: center;
  display: flex;
  flex-direction: column;
  gap: 8rpx;
}

.door-layer__eyebrow {
  font-family: $i-mono;
  font-size: 18rpx;
  letter-spacing: 0.22em;
  color: $i-muted;
}

.door-layer__line {
  font-family: $i-serif;
  font-weight: 900;
  font-size: 40rpx;
  letter-spacing: -0.02em;
  color: $i-ink;
}

.door-layer__wrap {
  flex: 1;
  margin-top: 28rpx;
  display: flex;
  justify-content: center;
  align-items: center;
  min-height: 0;
}

.frame {
  position: relative;
  width: 100%;
  max-width: 600rpx;
  height: 74vh;
  max-height: 812rpx;
  padding: 18rpx;
  background: linear-gradient(90deg, #0d1310, #1a221d 10%, #141a16 90%, #0c110e);
  border: 1rpx solid rgba(230, 180, 92, 0.22);
  box-shadow: 0 40rpx 80rpx rgba(0, 0, 0, 0.8), inset 0 0 40rpx rgba(0, 0, 0, 0.6);
}

.door {
  position: relative;
  width: 100%;
  height: 100%;
  overflow: hidden;
  background:
    radial-gradient(120% 90% at 50% 0%, rgba(255, 255, 255, 0.05), transparent 60%),
    repeating-linear-gradient(90deg, #232b26 0 1rpx, #1d2420 1rpx 48rpx, #212a24 48rpx 49rpx, #171d19 49rpx 96rpx);
  box-shadow: inset 0 0 50rpx rgba(0, 0, 0, 0.75);

  &.ix-door {
    animation: ix-door-open 600ms cubic-bezier(0.2, 0.8, 0.2, 1) both;
  }
}

.door-layer--republic .door {
  background:
    radial-gradient(120% 90% at 50% 0%, rgba(255, 226, 176, 0.08), transparent 60%),
    repeating-linear-gradient(90deg, #2a1d16 0 1rpx, #241811 1rpx 56rpx, #2b1e16 56rpx 57rpx, #1d130e 57rpx 112rpx);
}

.door-layer--stardust .door {
  background:
    radial-gradient(120% 90% at 50% 0%, rgba(143, 174, 255, 0.08), transparent 60%),
    repeating-linear-gradient(90deg, #1a2238 0 1rpx, #151c2e 1rpx 56rpx, #1c2540 56rpx 57rpx, #111726 57rpx 112rpx);
}

.rivets {
  position: absolute;
  inset: 24rpx;
  pointer-events: none;
  opacity: 0.7;
  background-image: radial-gradient(circle at 10rpx 10rpx, rgba(120, 134, 124, 0.65) 2rpx, rgba(0, 0, 0, 0.5) 3rpx, transparent 4rpx);
  background-size: 80rpx 80rpx;
}

.plate {
  position: absolute;
  left: 50%;
  top: 52rpx;
  transform: translateX(-50%);
  width: 70%;
  padding: 18rpx 24rpx;
  text-align: center;
  border: 1rpx solid rgba(230, 180, 92, 0.28);
  background: rgba(0, 0, 0, 0.3);
}

.plate__en {
  display: block;
  font-family: $i-mono;
  font-size: 16rpx;
  letter-spacing: 0.2em;
  color: rgba(243, 217, 164, 0.65);
}

.plate__zh {
  display: block;
  margin-top: 10rpx;
  font-family: $i-serif;
  font-size: 32rpx;
  letter-spacing: 0.06em;
  color: $i-gold-pale;
}

.wheel {
  position: absolute;
  left: 50%;
  top: 54%;
  transform: translate(-50%, -50%);
  width: 240rpx;
  height: 240rpx;
  border-radius: 50%;
  border: 14rpx solid #2e3731;
  box-shadow: 0 0 0 4rpx rgba(0, 0, 0, 0.6), inset 0 0 0 4rpx rgba(0, 0, 0, 0.5), 0 20rpx 48rpx rgba(0, 0, 0, 0.6);
}

.wheel::before {
  content: '';
  position: absolute;
  inset: 28rpx;
  border-radius: 50%;
  border: 4rpx solid #3a443d;
}

.wheel::after {
  content: '';
  position: absolute;
  left: 50%;
  top: 50%;
  width: 48rpx;
  height: 48rpx;
  transform: translate(-50%, -50%);
  border-radius: 50%;
  background: radial-gradient(circle at 35% 30%, #6e7a70, #242b26 70%);
}

.spoke {
  position: absolute;
  left: 50%;
  top: 50%;
  width: 190rpx;
  height: 14rpx;
  margin-left: -95rpx;
  margin-top: -7rpx;
  border-radius: 6rpx;
  background: linear-gradient(180deg, #39433c, #1c221e);
}

.spoke.s2 {
  transform: rotate(60deg);
}

.spoke.s3 {
  transform: rotate(120deg);
}

.handle {
  position: absolute;
  left: 50%;
  top: 56%;
  transform: translate(-50%, -50%);
  width: 68rpx;
  height: 68rpx;
  border-radius: 50%;
  border: 6rpx solid #8a6a3a;
  box-shadow: 0 8rpx 18rpx rgba(0, 0, 0, 0.6);
}

.engrave {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 64rpx;
  text-align: center;
  font-family: $i-mono;
  font-size: 16rpx;
  letter-spacing: 0.22em;
  color: rgba(200, 193, 177, 0.3);
}

.light {
  position: absolute;
  top: 18rpx;
  right: 18rpx;
  bottom: 18rpx;
  width: 18rpx;
  z-index: 5;
  background: linear-gradient(180deg, #ffe0a0, #f0b45a 30%, #ffd98e 60%, #e09a3e);
  box-shadow: 0 0 44rpx 12rpx rgba(240, 180, 92, 0.5), 0 0 120rpx 36rpx rgba(240, 180, 92, 0.18);

  &.ix-door__light {
    animation: ix-light-open 600ms cubic-bezier(0.2, 0.8, 0.2, 1) both;
  }
}

.light.bottom {
  top: auto;
  left: 18rpx;
  right: 18rpx;
  bottom: 18rpx;
  width: auto;
  height: 8rpx;
}

.door-hint {
  position: absolute;
  left: 50%;
  top: 50%;
  transform: translate(-50%, 120rpx);
  z-index: 6;
  text-align: center;
  width: 70%;
}

.door-hint__t {
  display: block;
  font-family: $i-serif;
  font-size: 32rpx;
  color: #f7eedd;
  text-shadow: 0 4rpx 20rpx rgba(0, 0, 0, 0.8);
}

.door-hint__s {
  display: block;
  margin-top: 10rpx;
  font-family: $i-mono;
  font-size: 16rpx;
  letter-spacing: 0.16em;
  color: rgba(243, 217, 164, 0.7);
}

.door-hint__ar {
  width: 18rpx;
  height: 18rpx;
  border-top: 3rpx solid $i-gold;
  border-right: 3rpx solid $i-gold;
  transform: rotate(45deg);
  margin: 24rpx auto 0;
  opacity: 0.8;
}

.door-layer__cta {
  margin-top: 28rpx;
  display: flex;
  flex-direction: column;
  gap: 20rpx;
}

.door-layer__skip {
  text-align: center;
  font-size: 22rpx;
  color: $i-faint;
  letter-spacing: 0.04em;
}

@media (max-width: 340px) {
  .door-layer {
    padding: 36rpx 24rpx calc(24rpx + env(safe-area-inset-bottom));
  }

  .door-layer__line {
    font-size: 36rpx;
  }

  .frame {
    height: 66vh;
  }

  .door-hint__t {
    font-size: 28rpx;
  }
}
</style>
