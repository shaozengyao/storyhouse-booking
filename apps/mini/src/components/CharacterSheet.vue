<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { ThemeCharacter, ThemeCostume } from '@storyhouse/types';
import CostumeSheet from './CostumeSheet.vue';

const props = defineProps<{
  visible: boolean;
  character: ThemeCharacter | null;
  themeName?: string;
}>();

const emit = defineEmits<{
  (event: 'close'): void;
  (event: 'tryon', characterId: string, costumeId?: string): void;
  (event: 'slots', characterId: string): void;
}>();

const portraitFailed = ref(false);
const failedCostumeIds = ref<string[]>([]);
const activeCostume = ref<ThemeCostume | null>(null);

const costumes = computed(() => props.character?.costumes ?? []);
const difficulty = computed(() => {
  const value = Number(props.character?.difficulty ?? 0);
  return value >= 1 && value <= 5 ? value : 0;
});
const tryonable = computed(() => costumes.value.length > 0);

watch(
  () => props.character?.id,
  () => {
    portraitFailed.value = false;
    failedCostumeIds.value = [];
    activeCostume.value = null;
  },
);

watch(
  () => props.visible,
  (open) => {
    if (!open) {
      activeCostume.value = null;
    }
  },
);

function markCostumeFailed(id: string): void {
  if (!failedCostumeIds.value.includes(id)) {
    failedCostumeIds.value = [...failedCostumeIds.value, id];
  }
}

function openCostume(costume: ThemeCostume): void {
  activeCostume.value = costume;
}

function tryonFromSheet(costume: ThemeCostume): void {
  const character = props.character;
  if (!character) return;
  activeCostume.value = null;
  emit('tryon', character.id, costume.id);
}
</script>

<template>
  <view v-if="visible && character" class="ch-mask fade-in" @tap="$emit('close')">
    <view class="ch-sheet" @tap.stop>
      <view class="ch-grip" />
      <view class="ch-head">
        <view>
          <view class="ch-name">{{ character.name }}</view>
          <view class="ch-sub">{{ themeName }}</view>
        </view>
        <text class="ch-close" @tap="$emit('close')">×</text>
      </view>

      <scroll-view scroll-y class="ch-body">
        <view class="ch-visual">
          <image
            v-if="character.portraitUrl && !portraitFailed"
            class="ch-image"
            :src="character.portraitUrl"
            mode="aspectFill"
            @error="portraitFailed = true"
          />
          <view v-else class="ch-placeholder">
            <text class="ch-placeholder__word">{{ character.name }}</text>
            <text class="ch-placeholder__hint">定妆照整理中</text>
          </view>
          <view class="ch-visual__veil" />
          <view class="ch-visual__role">
            <text class="sh-chip sh-chip--on">{{ character.archetype || '角色' }}</text>
            <text v-if="character.isCrossGender" class="sh-chip">可反串</text>
            <text v-if="character.emotionalLine === 'HEAVY'" class="sh-chip">情感线较重</text>
          </view>
        </view>

        <view v-if="difficulty" class="ch-line">
          <text class="ch-line__label">扮演难度</text>
          <view class="meter">
            <view v-for="dot in 5" :key="dot" class="meter__dot" :class="{ 'meter__dot--on': dot <= difficulty }" />
          </view>
          <text class="ch-line__value sh-mono">{{ difficulty }}/5</text>
        </view>

        <view v-if="character.summary" class="ch-summary">{{ character.summary }}</view>
        <view v-if="character.bio" class="ch-bio">{{ character.bio }}</view>

        <view v-if="character.fitTags.length" class="ch-tags">
          <text v-for="tag in character.fitTags" :key="tag" class="sh-chip">适合 {{ tag }}</text>
        </view>

        <view class="ch-costume-head">
          <text class="ch-costume-title">服装 · {{ costumes.length }} 套</text>
          <text v-if="!tryonable" class="ch-costume-hint">暂无可试服装</text>
        </view>
        <scroll-view v-if="costumes.length" scroll-x class="ch-costumes">
          <view
            v-for="costume in costumes"
            :key="costume.id"
            class="ch-costume"
            @tap="openCostume(costume)"
          >
            <image
              v-if="costume.imageUrl && !failedCostumeIds.includes(costume.id)"
              class="ch-costume__img"
              :src="costume.imageUrl"
              mode="aspectFill"
              @error="markCostumeFailed(costume.id)"
            />
            <view v-else class="ch-costume__img ch-costume__img--empty">
              <text class="ch-costume__empty-name">{{ costume.name }}</text>
              <text class="ch-costume__empty-hint">试装照整理中</text>
            </view>
            <view class="ch-costume__name">{{ costume.name }}</view>
            <view class="ch-costume__meta">
              {{ costume.rentable ? '可租' : '现场穿着' }}<text v-if="costume.sizes"> · {{ costume.sizes }}</text>
            </view>
          </view>
        </scroll-view>
        <view v-else class="ch-empty">
          门店还没上架这个角色的服装，先看场次；有服装后会开放模板试装。
        </view>

        <view class="ch-note">试装为无脸模板合成，不采集人脸照片；现场以门店实际服装为准。</view>
      </scroll-view>

      <view class="ch-foot">
        <view class="ch-foot__col">
          <view
            class="sh-btn sh-btn--ghost ch-foot__btn"
            :class="{ 'sh-btn--disabled': !tryonable }"
            @tap="tryonable && emit('tryon', character.id)"
          >
            试装 TA
          </view>
          <text v-if="!tryonable" class="ch-foot__reason">该角色暂无服装，暂不可试装</text>
        </view>
        <view class="sh-btn ch-foot__btn" @tap="emit('slots', character.id)">看 TA 的场次</view>
      </view>
    </view>
  </view>

  <CostumeSheet
    v-if="visible && character"
    :visible="Boolean(activeCostume)"
    :costume="activeCostume"
    :theme-name="themeName"
    :character-name="character.name"
    @close="activeCostume = null"
    @tryon="tryonFromSheet"
  />
</template>

<style lang="scss" scoped>
@keyframes ch-sheet-up {
  from {
    transform: translate3d(0, 100%, 0);
  }
  to {
    transform: translate3d(0, 0, 0);
  }
}

.ch-mask {
  position: fixed;
  inset: 0;
  z-index: 60;
  background: rgba(4, 8, 9, 0.66);
  display: flex;
  align-items: flex-end;
}

.ch-sheet {
  width: 100%;
  height: 78vh;
  border-radius: 32rpx 32rpx 0 0;
  border-top: 1rpx solid $m-line;
  background: $m-panel;
  display: flex;
  flex-direction: column;
  animation: ch-sheet-up 260ms $e-out both;
}

.ch-grip {
  width: 72rpx;
  height: 6rpx;
  margin: 16rpx auto 0;
  border-radius: 999rpx;
  background: $m-line;
}

.ch-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  padding: 18rpx 32rpx 12rpx;
}

.ch-name {
  color: $m-ink;
  font-family: 'Noto Serif CJK SC', 'Songti SC', serif;
  font-size: 40rpx;
  font-weight: 650;
}

.ch-sub {
  margin-top: 4rpx;
  color: $m-muted;
  font-size: 22rpx;
}

.ch-close {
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

.ch-body {
  flex: 1;
  min-height: 0;
  padding: 0 32rpx;
  box-sizing: border-box;
}

.ch-visual {
  position: relative;
  height: 420rpx;
  border-radius: 24rpx;
  border: 1rpx solid $m-line;
  background: linear-gradient(150deg, #1b2b28, #0d1416 62%, #1a1712);
  overflow: hidden;
}

.ch-image {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.ch-placeholder {
  height: 100%;
  padding: 26rpx;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  justify-content: flex-end;
  gap: 6rpx;
  background:
    radial-gradient(120% 90% at 84% 8%, rgba(63, 209, 180, 0.26), transparent 62%),
    linear-gradient(150deg, #1b2b28, #0d1416 62%, #1a1712);
}

.ch-placeholder__word {
  color: $m-ink;
  font-family: 'Noto Serif CJK SC', 'Songti SC', serif;
  font-size: 52rpx;
  letter-spacing: 0.06em;
}

.ch-placeholder__hint {
  color: $m-faint;
  font-size: 20rpx;
}

.ch-visual__veil {
  position: absolute;
  inset: 0;
  background: linear-gradient(180deg, transparent 55%, rgba(6, 10, 11, 0.82) 100%);
}

.ch-visual__role {
  position: absolute;
  left: 24rpx;
  bottom: 20rpx;
  display: flex;
  flex-wrap: wrap;
  gap: 10rpx;
}

.ch-line {
  display: flex;
  align-items: center;
  gap: 12rpx;
  margin-top: 18rpx;
}

.ch-line__label {
  color: $m-muted;
  font-size: 23rpx;
}

.ch-line__value {
  color: $m-ink2;
  font-size: 22rpx;
}

.meter {
  display: inline-flex;
  gap: 5rpx;
}

.meter__dot {
  width: 12rpx;
  height: 12rpx;
  border-radius: 50%;
  background: $m-line2;
}

.meter__dot--on {
  background: $m-brand;
}

.ch-summary {
  margin-top: 16rpx;
  color: $m-ink;
  font-size: 28rpx;
  line-height: 1.7;
}

.ch-bio {
  margin-top: 10rpx;
  color: $m-muted;
  font-size: 24rpx;
  line-height: 1.75;
}

.ch-tags {
  display: flex;
  flex-wrap: wrap;
  gap: 10rpx;
  margin-top: 16rpx;
}

.ch-costume-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  margin-top: 28rpx;
}

.ch-costume-title {
  color: $m-ink;
  font-size: 27rpx;
  font-weight: 650;
}

.ch-costume-hint {
  color: $m-faint;
  font-size: 21rpx;
}

.ch-costumes {
  margin-top: 14rpx;
  white-space: nowrap;
}

.ch-costume {
  display: inline-block;
  width: 220rpx;
  margin-right: 16rpx;
  vertical-align: top;
}

.ch-costume__img {
  width: 220rpx;
  height: 280rpx;
  border-radius: 18rpx;
  border: 1rpx solid $m-line;
  background: $m-card;
  object-fit: cover;
}

.ch-costume__img--empty {
  padding: 16rpx;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  justify-content: flex-end;
  gap: 4rpx;
  background:
    radial-gradient(120% 80% at 88% 8%, rgba(217, 182, 120, 0.24), transparent 62%),
    linear-gradient(150deg, #262019, #12100d 62%, #1b2422);
}

.ch-costume__empty-name {
  color: $m-ink;
  font-family: 'Noto Serif CJK SC', 'Songti SC', serif;
  font-size: 24rpx;
  line-height: 1.4;
  white-space: normal;
}

.ch-costume__empty-hint {
  color: $m-faint;
  font-size: 18rpx;
}

.ch-costume__name {
  margin-top: 8rpx;
  color: $m-ink2;
  font-size: 24rpx;
  overflow: hidden;
  text-overflow: ellipsis;
}

.ch-costume__meta {
  margin-top: 2rpx;
  color: $m-muted;
  font-size: 20rpx;
}

.ch-empty {
  margin-top: 14rpx;
  padding: 22rpx;
  border: 1rpx dashed $m-line;
  border-radius: 18rpx;
  color: $m-muted;
  font-size: 22rpx;
  line-height: 1.7;
}

.ch-note {
  margin: 24rpx 0 10rpx;
  color: $m-faint;
  font-size: 20rpx;
  line-height: 1.7;
}

.ch-foot {
  display: flex;
  gap: 16rpx;
  padding: 18rpx 32rpx calc(22rpx + env(safe-area-inset-bottom));
}

.ch-foot__col {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 6rpx;
}

.ch-foot__btn {
  flex: 1;
  height: 88rpx;
  font-size: 27rpx;
}

.ch-foot__reason {
  color: $m-amber;
  font-size: 19rpx;
  text-align: center;
}
</style>
