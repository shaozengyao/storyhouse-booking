<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue';
import type { MiniBoxRoleCard } from '@storyhouse/types';
import IxWaxSeal from './IxWaxSeal.vue';

const props = withDefaults(
  defineProps<{
    card: MiniBoxRoleCard;
    themeName?: string;
    shopName?: string;
    roomName?: string;
    slotStartAt?: string | null;
    checkedIn?: boolean;
  }>(),
  { themeName: '', shopName: '', roomName: '', slotStartAt: null, checkedIn: false },
);
const emit = defineEmits<{ (e: 'save'): void }>();

const flipped = ref(false);
const cracked = ref(false);
const flipping = ref(false);
let crackTimer: ReturnType<typeof setTimeout> | null = null;
let flipTimer: ReturnType<typeof setTimeout> | null = null;

/** 翻面：先裂蜡 160ms，再 rotateY 480ms（与动效 Demo 一致） */
function toggleFlip(): void {
  if (flipping.value) return;
  flipping.value = true;
  cracked.value = true;
  crackTimer = setTimeout(() => {
    flipped.value = !flipped.value;
  }, 160);
  flipTimer = setTimeout(() => {
    flipping.value = false;
  }, 660);
}

onBeforeUnmount(() => {
  if (crackTimer) clearTimeout(crackTimer);
  if (flipTimer) clearTimeout(flipTimer);
});
const hasPortrait = computed(() => Boolean(props.card.portraitUrl) && !props.card.assetMissing);
const timeText = computed(() => {
  if (!props.slotStartAt) return '';
  const date = new Date(props.slotStartAt);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${pad(date.getMonth() + 1)}.${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
});
/** 卡下 4 格 meta：开演 / 厅 / 核销 / 可试装（填掉卡下空区） */
const meta = computed(() => {
  const start = props.slotStartAt ? new Date(props.slotStartAt) : null;
  const startText =
    start && !Number.isNaN(start.getTime())
      ? `${String(start.getHours()).padStart(2, '0')}:${String(start.getMinutes()).padStart(2, '0')}`
      : '—';
  return [
    { label: '开演', value: startText },
    { label: '本场厅', value: props.roomName || '—' },
    { label: '核销', value: props.checkedIn ? '已核销' : '待核销' },
    { label: '可试装', value: `${props.card.costumes.length} 套` },
  ];
});
</script>

<template>
  <view class="role-card-wrap">
    <view class="role-card">
      <view class="role-card__inner" :class="{ 'role-card__inner--flip': flipped }">
        <view class="role-card__face role-card__front">
          <view class="frame" />
          <view class="corner tl" />
          <view class="corner tr" />
          <view class="corner bl" />
          <view class="corner br" />

          <view class="portrait" :class="{ 'portrait--text': !hasPortrait }">
            <image v-if="hasPortrait" class="portrait__img" :src="card.portraitUrl || ''" mode="aspectFill" />
            <template v-else>
              <text class="portrait__initial">{{ card.name.slice(0, 1) }}</text>
              <text class="portrait__fallback">文字卡 · 立绘资源缺失</text>
            </template>
            <view class="portrait__veil" />
            <text class="portrait__no" data-micro-label>NO. {{ card.cardNo }} · 固定发放</text>
            <text class="portrait__q">{{ card.summary || '本场角色由门店安排。' }}</text>
          </view>

          <view class="name">
            <view class="name__line">
              <text class="name__zh">{{ card.name }}</text>
              <text class="name__idx" data-micro-label>角色 {{ card.cardNo }}</text>
            </view>
            <view class="name__role">
              <text class="name__archetype">{{ card.archetype || '本场角色' }}</text>
              <view class="name__rule" />
              <text class="name__theme" data-micro-label>{{ themeName }}</text>
            </view>
          </view>

          <view class="tags">
            <text v-for="tag in card.tags" :key="tag" class="tags__item">{{ tag }}</text>
          </view>
          <text class="issued" data-micro-label>已发放 · 不可更换</text>
          <IxWaxSeal class="role-card__wax" text="封" size="sm" :crack="cracked" />
        </view>

        <view class="role-card__face role-card__back">
          <view class="frame" />
          <text class="back__eyebrow" data-micro-label>ROLE CARD / 本场</text>
          <text class="back__name">{{ card.name }} · {{ card.archetype }}</text>
          <view class="back__block">
            <text class="back__label" data-micro-label>角色简介</text>
            <text class="back__text">{{ card.summary || '门店将在核销后说明本场角色。' }}</text>
          </view>
          <view class="back__block">
            <text class="back__label" data-micro-label>本场服装</text>
            <text v-if="card.costumes.length" class="back__text">
              {{ card.costumes.map((item) => item.name).join(' / ') }}
            </text>
            <text v-else class="back__text">服装以门店现场安排为准。</text>
          </view>
          <view class="back__block">
            <text class="back__label" data-micro-label>台词与本场任务</text>
            <text class="back__text">台词与本场任务由门店在核销后说明，页面不提前展示。</text>
          </view>
          <!-- 背面下半屏不空白：封条说明任务交付方式 -->
          <view class="back__seal">
            <IxWaxSeal text="密" size="sm" />
            <text class="back__seal-tx">本场任务与台词，开场后由 DM 亲手交给你。</text>
          </view>
          <view class="back__meta">{{ shopName }}<template v-if="roomName"> · {{ roomName }}</template></view>
        </view>
      </view>
    </view>

    <!-- 卡下 4 格 meta：19:00 开演 / 本场厅 / 已核销 / N 套可试装 -->
    <view class="role-card__meta">
      <view v-for="item in meta" :key="item.label" class="meta-cell">
        <text class="meta-cell__v">{{ item.value }}</text>
        <text class="meta-cell__s" data-micro-label>{{ item.label }}</text>
      </view>
    </view>

    <view class="role-card__actions">
      <view
        class="ix-btn ix-btn--ghost role-card__flip"
        hover-class="ix-btn--pressed"
        @tap="toggleFlip"
      >
        {{ flipped ? '看角色正面' : '看本场信息' }}
      </view>
      <view class="ix-btn role-card__save" hover-class="ix-btn--pressed" @tap="emit('save')">保存角色卡</view>
    </view>
    <text class="role-card__note">角色卡到场即领，与分享、点赞无关。</text>
  </view>
</template>

<style lang="scss" scoped>
.role-card-wrap {
  display: flex;
  flex-direction: column;
  gap: 20rpx;
  animation: ix-card-enter 480ms cubic-bezier(0.2, 0.8, 0.2, 1) backwards;
}

.role-card {
  position: relative;
  height: 960rpx;
  perspective: 1200px;
}

.role-card__inner {
  position: relative;
  width: 100%;
  height: 100%;
  transform-style: preserve-3d;
  transition: transform 480ms cubic-bezier(0.2, 0.8, 0.2, 1);
}

.role-card__inner--flip {
  transform: rotateY(180deg);
}

.role-card__face {
  position: absolute;
  inset: 0;
  border-radius: 12rpx;
  overflow: hidden;
  padding: 18rpx;
  background: linear-gradient(155deg, #25131a 0%, #1a0c11 55%, #220f16 100%);
  border: 1rpx solid rgba(230, 180, 92, 0.5);
  box-shadow: 0 36rpx 64rpx rgba(0, 0, 0, 0.7), 0 0 0 8rpx rgba(230, 180, 92, 0.06);
  backface-visibility: hidden;
  -webkit-backface-visibility: hidden;
}

.role-card__back {
  transform: rotateY(180deg);
  display: flex;
  flex-direction: column;
  gap: 20rpx;
  padding: 44rpx 34rpx;
}

// 低端机/关闭动效：不做 rotateY，用 120ms 透明度切面
.reduce-motion .role-card__inner {
  transform-style: flat;
  transition: none;
}

.reduce-motion .role-card__inner--flip .role-card__front {
  opacity: 0;
  visibility: hidden;
}

.reduce-motion .role-card__inner--flip .role-card__back {
  transform: none;
  opacity: 1;
  visibility: visible;
}

.reduce-motion .role-card__back {
  opacity: 0;
  visibility: hidden;
  transition: opacity 120ms ease;
}

@keyframes role-fade-in {
  from {
    opacity: 0;
  }
  to {
    opacity: 1;
  }
}

.reduce-motion .role-card-wrap {
  animation: role-fade-in 120ms ease-out backwards;
}

.frame {
  position: absolute;
  inset: 18rpx;
  border: 1rpx solid rgba(230, 180, 92, 0.42);
  border-radius: 6rpx;
  pointer-events: none;

  &::after {
    content: '';
    position: absolute;
    inset: 10rpx;
    border: 1rpx solid rgba(230, 180, 92, 0.16);
  }
}

.corner {
  position: absolute;
  width: 40rpx;
  height: 40rpx;
  border: 1rpx solid $i-gold;
  opacity: 0.75;
  z-index: 7;
}

.corner.tl {
  left: 28rpx;
  top: 28rpx;
  border-right: none;
  border-bottom: none;
}

.corner.tr {
  right: 28rpx;
  top: 28rpx;
  border-left: none;
  border-bottom: none;
}

.corner.bl {
  left: 28rpx;
  bottom: 28rpx;
  border-right: none;
  border-top: none;
}

.corner.br {
  right: 28rpx;
  bottom: 28rpx;
  border-left: none;
  border-top: none;
}

.portrait {
  position: absolute;
  left: 36rpx;
  right: 36rpx;
  top: 36rpx;
  height: 580rpx;
  overflow: hidden;
  border-radius: 4rpx;
  background: linear-gradient(160deg, #2b1820, #170a0e);
}

.portrait--text {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 14rpx;
  border: 1rpx dashed rgba(230, 180, 92, 0.42);
}

.portrait__img {
  width: 100%;
  height: 100%;
}

.portrait__initial {
  font-family: $i-serif;
  font-weight: 900;
  font-size: 140rpx;
  color: rgba(243, 217, 164, 0.8);
}

.portrait__fallback {
  font-size: 12px;
  color: $i-muted;
}

.portrait__veil {
  position: absolute;
  inset: 0;
  background: linear-gradient(180deg, rgba(20, 8, 12, 0.05) 40%, rgba(26, 12, 17, 0.92) 100%);
}

.portrait__no {
  position: absolute;
  left: 18rpx;
  top: 16rpx;
  font-family: $i-mono;
  font-size: 18rpx;
  letter-spacing: 0.18em;
  color: rgba(243, 217, 164, 0.8);
  border: 1rpx solid rgba(230, 180, 92, 0.35);
  padding: 4rpx 10rpx;
  background: rgba(15, 7, 10, 0.4);
}

.portrait__q {
  position: absolute;
  left: 24rpx;
  right: 24rpx;
  bottom: 20rpx;
  font-family: $i-serif;
  font-size: 13px;
  line-height: 1.5;
  color: #f6e9d2;
}

.name {
  position: absolute;
  left: 36rpx;
  right: 36rpx;
  top: 632rpx;
}

.name__line {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
}

// 44px（375）：卡面最大信息，金色高亮
.name__zh {
  font-family: $i-serif;
  font-weight: 900;
  font-size: 88rpx;
  line-height: 1;
  color: $i-gold-pale;
}

.name__idx {
  font-family: $i-mono;
  font-size: 18rpx;
  letter-spacing: 0.14em;
  color: $i-gold;
}

.name__role {
  display: flex;
  align-items: center;
  gap: 14rpx;
  margin-top: 12rpx;
}

.name__archetype {
  font-size: 12px;
  letter-spacing: 0.1em;
  color: $i-gold-pale;
}

.name__rule {
  flex: 1;
  height: 1rpx;
  background: linear-gradient(90deg, rgba(230, 180, 92, 0.5), transparent);
}

.name__theme {
  font-family: $i-mono;
  font-size: 18rpx;
  letter-spacing: 0.12em;
  color: $i-muted;
}

.tags {
  position: absolute;
  left: 36rpx;
  bottom: 40rpx;
  display: flex;
  gap: 10rpx;
}

.tags__item {
  font-size: 12px;
  letter-spacing: 0.06em;
  color: #e4d5be;
  border: 1rpx solid rgba(230, 180, 92, 0.28);
  padding: 4rpx 12rpx;
  border-radius: 2rpx;
}

.issued {
  position: absolute;
  right: 36rpx;
  bottom: 42rpx;
  font-family: $i-mono;
  font-size: 18rpx;
  letter-spacing: 0.1em;
  color: $i-gold;
}

.role-card__wax {
  position: absolute;
  right: 10rpx;
  top: 10rpx;
  z-index: 9;
}

.role-card__meta {
  display: flex;
  margin-top: 18rpx;
  padding: 16rpx 0;
  border-top: 1rpx solid rgba(230, 180, 92, 0.22);
  border-bottom: 1rpx solid rgba(230, 180, 92, 0.22);
}

.meta-cell {
  flex: 1;
  padding-left: 18rpx;
  border-left: 1rpx solid rgba(230, 180, 92, 0.16);

  &:first-child {
    padding-left: 0;
    border-left: none;
  }
}

.meta-cell__v {
  display: block;
  font-family: $i-mono;
  font-size: 13px;
  font-weight: 600;
  color: $i-ink;
}

.meta-cell__s {
  display: block;
  margin-top: 4rpx;
  font-size: 9px;
  letter-spacing: 0.1em;
  color: $i-muted;
}

.back__eyebrow {
  font-family: $i-mono;
  font-size: 18rpx;
  letter-spacing: 0.2em;
  color: $i-gold;
}

.back__name {
  font-family: $i-serif;
  font-weight: 900;
  font-size: 46rpx;
  color: #f7ead3;
  line-height: 1.2;
}

.back__block {
  display: flex;
  flex-direction: column;
  gap: 8rpx;
}

.back__label {
  font-family: $i-mono;
  font-size: 18rpx;
  letter-spacing: 0.16em;
  color: $i-muted;
}

.back__text {
  font-size: 13px;
  line-height: 1.65;
  color: #e6dac6;
}

.back__meta {
  margin-top: auto;
  font-size: 12px;
  color: $i-muted;
}

.back__seal {
  margin-top: auto;
  display: flex;
  align-items: center;
  gap: 18rpx;
  padding: 18rpx 20rpx;
  border: 1rpx dashed rgba(230, 180, 92, 0.32);
  border-radius: 4rpx;
}

.back__seal-tx {
  flex: 1;
  font-size: 12px;
  line-height: 1.6;
  color: $i-muted;
}

.role-card__actions {
  display: flex;
  gap: 20rpx;
}

.role-card__flip {
  width: 240rpx;
  flex: none;
  font-size: 13px;
}

.role-card__save {
  flex: 1;
}

.role-card__note {
  text-align: center;
  font-size: 13px;
  line-height: 1.55;
  color: $i-ink-2;
}

@media (max-width: 340px) {
  .role-card {
    height: 900rpx;
  }

  .portrait {
    height: 520rpx;
  }

  .name {
    top: 572rpx;
  }

  .name__zh {
    font-size: 76rpx;
  }

  .back__text {
    font-size: 24rpx;
  }
}
</style>
