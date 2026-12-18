<script setup lang="ts">
import { computed, getCurrentInstance, nextTick, ref } from 'vue';
import { onLoad, onShareAppMessage } from '@dcloudio/uni-app';
import type { Shop, Theme, ThemeCharacter, ThemeCostume } from '@storyhouse/types';
import { api } from '@/utils/api';
import { money } from '@/utils/format';
import {
  drawThemePoster,
  loadPosterImage,
  posterCanvasSize,
  savePosterFile,
  type PosterRatio,
  type ThemePosterAssets,
  type ThemePosterCharacter,
  type ThemePosterInput,
} from '@/utils/theme-poster';

const TYPE_LABELS: Record<string, string> = {
  SCRIPT: '剧本杀',
  ESCAPE: '剧情密室',
  NPC_HALL: '互动馆',
};

const themeId = ref('1');
const characterId = ref('');
const costumeId = ref('');
const entryScene = ref('theme');
const theme = ref<Theme | null>(null);
const shop = ref<Shop | null>(null);
const character = ref<ThemeCharacter | null>(null);
const costume = ref<ThemeCostume | null>(null);
const ratio = ref<PosterRatio>('9:16');
const loading = ref(true);
const rendering = ref(false);
const saving = ref(false);
const error = ref('');
const motionOn = ref(uni.getStorageSync('sh_motion') !== 'off');
const rootClass = computed(() => (motionOn.value ? 'sh-page' : 'sh-page reduce-motion'));

const instance = getCurrentInstance();
const canvasSize = computed(() => posterCanvasSize(ratio.value));
const stageScale = computed(() => {
  const windowWidth = uni.getSystemInfoSync().windowWidth || 375;
  const available = windowWidth - uni.upx2px(64);
  return Math.min(1, Math.max(0.4, available / canvasSize.value.width));
});

const typeLabel = computed(
  () => TYPE_LABELS[String(theme.value?.type ?? '')] ?? String(theme.value?.type ?? '主题'),
);
const coverUrl = computed(
  () => theme.value?.assets?.find((item) => item.assetType === 'COVER' && item.url)?.url ?? '',
);
const sellingPoint = computed(
  () => (theme.value?.sellingPoints ?? []).filter(Boolean)[0] ?? theme.value?.name ?? '',
);
const stills = computed(() =>
  (theme.value?.assets ?? [])
    .filter((item) => item.assetType === 'GALLERY' && item.url)
    .map((item) => item.url)
    .slice(0, 3),
);
const topic = computed(() => `#${theme.value?.name ?? '戏舍'}试装挑战#`);
const mode = computed<'character' | 'theme'>(() => (character.value ? 'character' : 'theme'));

const posterInput = computed<ThemePosterInput>(() => ({
  shopName: shop.value?.name ?? theme.value?.shopName ?? '戏舍门店',
  topic: topic.value,
  theme: {
    name: theme.value?.name ?? '戏舍主题',
    typeLabel: typeLabel.value,
    sellingPoint: sellingPoint.value,
    tags: theme.value?.tags ?? [],
    durationMin: theme.value?.durationMin ?? 0,
    minPlayers: theme.value?.minPlayers ?? 0,
    maxPlayers: theme.value?.maxPlayers ?? 0,
    ageMin: theme.value?.ageMin ?? 0,
    priceText: theme.value ? `${money(theme.value.priceSeat)} 起` : '',
  },
  character: character.value
    ? ({
        name: character.value.name,
        archetype: character.value.archetype,
        costumeName: costume.value?.name ?? '',
        sizes: costume.value?.sizes ?? '',
        difficulty: character.value.difficulty,
        fitTags: character.value.fitTags,
      } satisfies ThemePosterCharacter)
    : undefined,
}));

const shareCopy = computed(() =>
  character.value
    ? `我在《${theme.value?.name ?? ''}》演 ${character.value.name}`
    : `《${theme.value?.name ?? ''}》${sellingPoint.value}`,
);

let renderToken = 0;

function pickCharacter(): void {
  const id = characterId.value;
  if (!id) {
    character.value = null;
    return;
  }
  const found = (theme.value?.characters ?? []).find((item) => String(item.id) === id) ?? null;
  character.value = found;
  if (!found) {
    costume.value = null;
    return;
  }
  const costumes = found.costumes ?? [];
  const matched = costumeId.value
    ? costumes.find((item) => String(item.id) === costumeId.value)
    : undefined;
  const withImage = costumes.find((item) => item.imageUrl);
  costume.value = matched ?? withImage ?? costumes[0] ?? null;
}

/** 角色版前景优先级：立绘 → 服装图 → 封面 */
function foregroundUrl(): string {
  const current = character.value;
  if (!current) return coverUrl.value;
  return current.portraitUrl || costume.value?.imageUrl || coverUrl.value;
}

async function load(): Promise<void> {
  loading.value = true;
  error.value = '';
  try {
    const res = await api.getTheme(themeId.value);
    theme.value = res.data;
    pickCharacter();
    if (res.data.shopId) {
      try {
        const shopRes = await api.getShop(res.data.shopId);
        shop.value = shopRes.data;
      } catch {
        shop.value = null;
      }
    }
    await nextTick();
    // 先结束 loading，让 canvas 进入渲染树后再绘制
    loading.value = false;
    await nextTick();
    await render();
    void track('theme_poster_view', { mode: mode.value, characterId: character.value?.id ?? null });
  } catch (err) {
    error.value = (err as Error).message;
  } finally {
    loading.value = false;
  }
}

function track(event: string, props?: Record<string, unknown>): void {
  void api
    .trackEvent({
      event,
      themeId: themeId.value,
      shopId: theme.value?.shopId,
      source: 'mini',
      props: { entryScene: entryScene.value, ...(props ?? {}) },
    })
    .catch(() => undefined);
}

async function render(): Promise<void> {
  if (!theme.value) return;
  const token = ++renderToken;
  rendering.value = true;
  const [background, foreground, ...rest] = await Promise.all([
    loadPosterImage(coverUrl.value),
    loadPosterImage(foregroundUrl()),
    ...(character.value ? [] : stills.value.map((url) => loadPosterImage(url))),
  ]);
  if (token !== renderToken) return;

  const assets: ThemePosterAssets = {
    background,
    foreground,
    stills: character.value ? [] : rest,
  };
  await nextTick();
  try {
    const ctx = uni.createCanvasContext('theme-poster', instance?.proxy as never);
    drawThemePoster(ctx as never, posterInput.value, assets, ratio.value);
    await new Promise<void>((resolve) => {
      ctx.draw(false, () => resolve());
    });
  } catch {
    error.value = '海报生成失败，请重试';
  } finally {
    if (token === renderToken) {
      rendering.value = false;
    }
  }
}

function switchRatio(next: PosterRatio): void {
  if (ratio.value === next) return;
  ratio.value = next;
  void nextTick().then(() => render());
}

function save(): void {
  if (rendering.value) {
    uni.showToast({ title: '海报生成中，请稍候', icon: 'none' });
    return;
  }
  if (!theme.value) return;
  saving.value = true;
  const size = canvasSize.value;
  uni.canvasToTempFilePath(
    {
      canvasId: 'theme-poster',
      width: size.width,
      height: size.height,
      destWidth: size.width * 2,
      destHeight: size.height * 2,
      fileType: 'png',
      quality: 1,
      success: (res) => {
        const name = `storyhouse-theme-${themeId.value}-${mode.value}-${ratio.value.replace(':', 'x')}.png`;
        void savePosterFile(res.tempFilePath, name).then((saved) => {
          saving.value = false;
          track('theme_poster_save', { mode: mode.value, saved });
          uni.showToast({
            title: saved ? '海报已保存，去微信分享吧' : '保存失败，可长按图片保存',
            icon: 'none',
          });
        });
      },
      fail: () => {
        saving.value = false;
        uni.showToast({ title: '可长按图片保存', icon: 'none' });
      },
    },
    instance?.proxy as never,
  );
}

function openCharacterSlots(): void {
  if (!character.value) return;
  uni.navigateTo({
    url: `/pages/slots/index?themeId=${themeId.value}&characterId=${character.value.id}`,
  });
}

function shareToFriend(): void {
  track('theme_poster_share', { mode: mode.value });
  // #ifdef H5
  uni.showToast({ title: '请保存海报后转发给好友', icon: 'none' });
  // #endif
}

/** 换角色：回到主题详情的角色区重新选 */
function changeCharacter(): void {
  uni.navigateTo({
    url: `/pages/theme/index?id=${themeId.value}&entryScene=character`,
  });
}

function goBack(): void {
  uni.navigateBack({ fail: () => uni.switchTab({ url: '/pages/home/index' }) });
}

onShareAppMessage(() => ({
  title: shareCopy.value,
  path: `/pages/theme/index?id=${themeId.value}&entryScene=poster${
    character.value ? `&characterId=${character.value.id}` : ''
  }`,
}));

onLoad((options) => {
  if (options?.themeId || options?.id) themeId.value = String(options.themeId ?? options.id);
  if (options?.characterId) characterId.value = String(options.characterId);
  if (options?.costumeId) costumeId.value = String(options.costumeId);
  if (options?.entryScene) entryScene.value = String(options.entryScene);
  void load();
});
</script>

<template>
  <view :class="rootClass">
    <view class="sh-nav">
      <view class="sh-nav__back" @tap="goBack">‹</view>
      <view class="sh-nav__title">{{ mode === 'character' ? '试装概念海报' : '主题海报' }}</view>
      <view class="sh-nav__save" @tap="save">保存</view>
    </view>

    <view v-if="loading" class="stage stage--loading skeleton" />
    <view v-else-if="error && !theme" class="error">{{ error }}</view>
    <template v-else-if="theme">
      <view class="ratio-tabs">
        <view
          class="ratio-tab"
          :class="{ 'ratio-tab--on': ratio === '9:16' }"
          @tap="switchRatio('9:16')"
        >
          9:16 海报
        </view>
        <view
          class="ratio-tab"
          :class="{ 'ratio-tab--on': ratio === '3:4' }"
          @tap="switchRatio('3:4')"
        >
          3:4 备用
        </view>
        <text class="ratio-hint">导出 1080 宽</text>
      </view>

      <view
        class="stage"
        :style="{
          height: `${canvasSize.height * stageScale}px`,
          width: `${canvasSize.width * stageScale}px`,
        }"
      >
        <canvas
          id="theme-poster"
          canvas-id="theme-poster"
          class="stage__canvas"
          :style="{
            width: `${canvasSize.width}px`,
            height: `${canvasSize.height}px`,
            transform: `scale(${stageScale})`,
          }"
        />
        <view v-if="rendering" class="stage__mask">生成中…</view>
      </view>

      <view class="poster-note">
        <text class="poster-note__dot" />
        <text class="poster-note__text">
          画面为试装概念或氛围示意，不代表本场角色；现场以门店实际服装为准，分享后可在微信小程序搜索「戏舍」
        </text>
      </view>

      <view class="actions">
        <view class="sh-btn" :class="{ 'sh-btn--disabled': saving || rendering }" @tap="save">
          {{ saving ? '保存中…' : '保存海报' }}
        </view>
        <button class="sh-btn sh-btn--ghost" open-type="share" @tap="shareToFriend">
          分享给好友
        </button>
        <view v-if="character" class="row-actions">
          <view class="sh-btn sh-btn--ghost row-actions__btn" @tap="changeCharacter">换一张面具</view>
          <view class="sh-btn sh-btn--ghost row-actions__btn" @tap="openCharacterSlots">
            看 TA 的场次
          </view>
        </view>
      </view>
      <view class="foot-note">主题海报由封面与主题信息本地合成，可保存或转发给同伴</view>
      <view v-if="error" class="tip">{{ error }}</view>
    </template>
  </view>
</template>

<style lang="scss" scoped>
.sh-nav__save {
  width: 64rpx;
  text-align: right;
  color: $m-brand;
  font-size: 26rpx;
}

.ratio-tabs {
  display: flex;
  align-items: center;
  gap: 12rpx;
  margin-top: 12rpx;
}

.ratio-tab {
  height: 60rpx;
  padding: 0 24rpx;
  border-radius: 999rpx;
  border: 1rpx solid $m-line;
  background: $m-card-2;
  color: $m-muted;
  font-size: 24rpx;
  display: flex;
  align-items: center;
}

.ratio-tab--on {
  border-color: $m-brandline;
  background: $m-tint;
  color: $m-brand;
}

.ratio-hint {
  margin-left: auto;
  color: $m-faint;
  font-size: 20rpx;
}

.stage {
  position: relative;
  margin: 24rpx auto 0;
  border: 1rpx solid $m-line;
  border-radius: 12rpx;
  overflow: hidden;
  background: #080c0e;
}

.stage--loading {
  width: 100%;
  height: 900rpx;
  margin-top: 24rpx;
}

.stage__canvas {
  display: block;
  transform-origin: top left;
}

.stage__mask {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(6, 10, 11, 0.62);
  color: $m-ink2;
  font-size: 24rpx;
  letter-spacing: 0.08em;
}

.poster-note {
  display: flex;
  align-items: flex-start;
  gap: 10rpx;
  margin-top: 18rpx;
  padding: 14rpx 18rpx;
  border: 1rpx solid $m-line;
  border-radius: 14rpx;
  background: $m-card-2;
}

.poster-note__dot {
  width: 10rpx;
  height: 10rpx;
  margin-top: 10rpx;
  border-radius: 50%;
  background: $m-brand;
  flex-shrink: 0;
}

.poster-note__text {
  flex: 1;
  color: $m-muted;
  font-size: 21rpx;
  line-height: 1.6;
}

.actions {
  display: flex;
  flex-direction: column;
  gap: 18rpx;
  margin-top: 28rpx;
}

button.sh-btn {
  width: 100%;
  margin: 0;
  padding: 0;
  border: 0;
  line-height: normal;
}

button.sh-btn::after {
  border: 0;
}

.row-actions {
  display: flex;
  gap: 16rpx;
}

.row-actions__btn {
  flex: 1;
}

.foot-note {
  margin-top: 20rpx;
  color: $m-faint;
  font-size: 20rpx;
  line-height: 1.6;
  text-align: center;
}

.tip {
  margin-top: 14rpx;
  color: $m-amber;
  font-size: 21rpx;
  text-align: center;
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
  .ratio-tab {
    height: 56rpx;
    padding: 0 20rpx;
    font-size: 22rpx;
  }

  .ratio-hint {
    font-size: 18rpx;
  }

  .row-actions {
    gap: 12rpx;
  }
}
</style>
