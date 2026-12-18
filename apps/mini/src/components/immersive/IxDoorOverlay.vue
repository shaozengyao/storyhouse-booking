<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';

const props = withDefaults(
  defineProps<{
    visible: boolean;
    themeName?: string;
    roomName?: string;
    variant?: 'harbor' | 'republic' | 'stardust';
    busy?: boolean;
    startAt?: string | null;
    attendees?: number;
  }>(),
  { themeName: '', roomName: '', variant: 'harbor', busy: false, startAt: null, attendees: 0 },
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

/** 门上方倒计时：距开演 mm:ss；没有场次时间就整行隐藏 */
const now = ref(Date.now());
let clock: ReturnType<typeof setInterval> | null = null;
const remainMs = computed(() => {
  if (!props.startAt) return null;
  const time = new Date(props.startAt).getTime();
  if (Number.isNaN(time)) return null;
  return Math.max(0, time - now.value);
});
const remainText = computed(() => {
  const ms = remainMs.value;
  if (ms === null) return '';
  if (ms <= 0) return '已开场';
  const total = Math.floor(ms / 1000);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  const pad = (value: number) => String(value).padStart(2, '0');
  return hours > 0 ? `${pad(hours)}:${pad(minutes)}` : `${pad(minutes)}:${pad(seconds)}`;
});
const countHint = computed(() => {
  const ms = remainMs.value;
  const parts: string[] = [];
  if (ms !== null) {
    if (ms <= 0) {
      parts.push('本场已开场');
    } else {
      const total = Math.floor(ms / 1000);
      const minutes = Math.floor(total / 60);
      const seconds = total % 60;
      parts.push(minutes > 0 ? `距开演 ${minutes} 分 ${seconds} 秒` : `距开演 ${seconds} 秒`);
    }
  }
  if (props.attendees > 0) {
    parts.push(`同场 ${props.attendees} 人`);
  }
  return parts.join(' · ');
});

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

onMounted(() => {
  clock = setInterval(() => {
    now.value = Date.now();
  }, 1000);
});

onBeforeUnmount(() => {
  if (timer) clearTimeout(timer);
  if (clock) clearInterval(clock);
});
</script>

<template>
  <view v-if="visible" class="door-layer" :class="[`door-layer--${variant}`, { 'is-open': phase !== 'idle' }]">
    <view class="door-layer__top">
      <text class="door-layer__status">{{ themeName }} · 已核销</text>
      <view class="door-layer__close" @tap="emit('close')">×</view>
    </view>

    <!-- 门上方：距开演倒计时 + 同场人数；没有数据整行不渲染 -->
    <view v-if="remainText" class="door-layer__countdown">
      <text class="door-layer__eyebrow">DOORS OPEN / 已可入场</text>
      <text class="door-layer__num">{{ remainText }}</text>
      <text v-if="countHint" class="door-layer__hint">{{ countHint }}</text>
    </view>
    <view v-else class="door-layer__timer">
      <text class="door-layer__eyebrow">DOORS OPEN / 已可入场</text>
    </view>

    <view class="door-layer__wrap" @tap="pushDoor">
      <view class="frame">
        <view class="door" :class="{ 'ix-door': phase === 'opening' }">
          <view class="rivets" />
          <view class="plate">
            <text class="plate__en" data-micro-label>AUTHORIZED ONLY</text>
            <text class="plate__zh">{{ plateText }}</text>
            <text class="plate__line">{{ doorLine }}</text>
          </view>
          <view v-if="variant === 'harbor'" class="wheel">
            <view class="spoke" />
            <view class="spoke s2" />
            <view class="spoke s3" />
          </view>
          <view v-else class="handle" />
          <view class="engrave" data-micro-label>{{ variant === 'harbor' ? 'STORYHOUSE · MIST HARBOR' : 'STORYHOUSE · ADMIT ONE' }}</view>
          <view class="ix-door__light light" />
          <view class="light bottom" />
        </view>
      </view>
    </view>

    <view class="door-layer__cta">
      <text class="door-layer__tip">{{ phase === 'after' ? afterLine : '轻推，或点击下方按钮' }}</text>
      <view
        v-if="phase !== 'after'"
        class="ix-btn"
        :class="{ 'ix-btn--disabled': busy }"
        hover-class="ix-btn--pressed"
        @tap="pushDoor"
      >
        {{ busy ? '门有点重，再推一次' : '推开门' }}
      </view>
      <view v-else class="ix-btn ix-btn--gold" hover-class="ix-btn--pressed" @tap="emit('enter-box')">
        进入本场道具箱
      </view>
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
  overflow: hidden;
}

.door-layer__top {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.door-layer__status {
  font-family: $i-mono;
  font-size: 12px;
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
  margin-top: 18rpx;
  text-align: center;
}

.door-layer__countdown {
  margin-top: 14rpx;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4rpx;
  text-align: center;
}

.door-layer__eyebrow {
  font-family: $i-mono;
  font-size: 12px;
  letter-spacing: 0.22em;
  color: $i-muted;
}

// 门上方倒计时：40px mono 金色，是“开场前最后一眼”的主信息
.door-layer__num {
  font-family: $i-mono;
  font-variant-numeric: tabular-nums;
  font-size: 40px;
  font-weight: 700;
  line-height: 1.05;
  color: $i-gold;
  letter-spacing: 0.02em;
}

.door-layer__hint {
  font-size: 14px;
  color: $i-muted;
}

.door-layer__wrap {
  flex: 1;
  margin-top: 18rpx;
  display: flex;
  justify-content: center;
  align-items: center;
  min-height: 0;
  perspective: 1200px;
}

.frame {
  position: relative;
  width: 100%;
  max-width: 600rpx;
  height: 70vh;
  max-height: 780rpx;
  padding: 18rpx;
  background: linear-gradient(90deg, #0d1310, #1a221d 10%, #141a16 90%, #0c110e);
  border: 1rpx solid rgba(230, 180, 92, 0.22);
  box-shadow: 0 40rpx 80rpx rgba(0, 0, 0, 0.8), inset 0 0 40rpx rgba(0, 0, 0, 0.6);
  transform-style: preserve-3d;
}

// 门框阴影：独立静态层，推门时只改 opacity，不 animate box-shadow
.frame::after {
  content: '';
  position: absolute;
  inset: 0;
  pointer-events: none;
  box-shadow: inset 0 0 90rpx rgba(0, 0, 0, 0.92);
  opacity: 0;
  z-index: 8;
}

.door-layer.is-open .frame::after {
  animation: ix-frame-shadow 600ms cubic-bezier(0.2, 0.8, 0.2, 1) both;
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
  transform-origin: 20% center;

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
  top: 44rpx;
  transform: translateX(-50%);
  width: 78%;
  padding: 16rpx 20rpx;
  text-align: center;
  border: 1rpx solid rgba(230, 180, 92, 0.28);
  background: rgba(0, 0, 0, 0.34);
  z-index: 6;
}

.plate__en {
  display: block;
  font-family: $i-mono;
  font-size: 11px;
  letter-spacing: 0.2em;
  color: rgba(243, 217, 164, 0.65);
}

.plate__zh {
  display: block;
  margin-top: 8rpx;
  font-family: $i-serif;
  font-size: 32rpx;
  letter-spacing: 0.06em;
  color: $i-gold-pale;
}

// 标题回到门内，门下方只保留一处提示
.plate__line {
  display: block;
  margin-top: 10rpx;
  font-family: $i-serif;
  font-weight: 900;
  font-size: 30rpx;
  line-height: 1.3;
  color: #f7eedd;
}

.wheel {
  position: absolute;
  left: 50%;
  top: 60%;
  transform: translate(-50%, -50%);
  width: 240rpx;
  height: 240rpx;
  border-radius: 50%;
  border: 14rpx solid #4a3d2a;
  box-shadow: 0 0 0 4rpx rgba(0, 0, 0, 0.6), inset 0 0 0 4rpx rgba(0, 0, 0, 0.5), 0 20rpx 48rpx rgba(0, 0, 0, 0.6);
}

// 轮盘 30° 与门体同 600ms
.door-layer.is-open .wheel {
  animation: ix-wheel-turn 600ms cubic-bezier(0.2, 0.8, 0.2, 1) both;
}

.wheel::before {
  content: '';
  position: absolute;
  inset: 28rpx;
  border-radius: 50%;
  border: 4rpx solid #5a4a33;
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
  background: radial-gradient(circle at 35% 30%, #b99a63, #4a3823 70%);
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
  background: linear-gradient(180deg, #9a8054, #5a4629);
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
  top: 60%;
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
  bottom: 40rpx;
  text-align: center;
  font-family: $i-mono;
  font-size: 11px;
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

.door-layer__cta {
  margin-top: 18rpx;
  display: flex;
  flex-direction: column;
  gap: 14rpx;
}

.door-layer__tip {
  text-align: center;
  font-family: $i-serif;
  font-size: 14px;
  color: $i-ink-2;
}

.door-layer__skip {
  text-align: center;
  font-size: 12px;
  color: $i-muted;
  letter-spacing: 0.04em;
}

// 关闭动效：门直接出现，不旋转不位移
.reduce-motion .door-layer.is-open .frame::after,
.reduce-motion .door-layer.is-open .wheel,
.reduce-motion .door.ix-door,
.reduce-motion .light.ix-door__light {
  animation: none !important;
}

@media (prefers-reduced-motion: reduce) {
  .door-layer.is-open .frame::after,
  .door-layer.is-open .wheel,
  .door.ix-door,
  .light.ix-door__light {
    animation: none !important;
  }
}

@media (max-width: 340px) {
  .door-layer {
    padding: 36rpx 24rpx calc(24rpx + env(safe-area-inset-bottom));
  }

  .door-layer__num {
    font-size: 36px;
  }

  .plate {
    width: 84%;
  }

  .plate__line {
    font-size: 14px;
  }

  .frame {
    height: 62vh;
  }
}
</style>
