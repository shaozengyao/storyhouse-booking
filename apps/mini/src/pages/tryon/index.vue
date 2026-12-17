<script setup lang="ts">
import { computed, ref } from 'vue';
import { onLoad, onShareAppMessage } from '@dcloudio/uni-app';
import type { Theme, ThemeCharacter, ThemeCostume } from '@storyhouse/types';
import { api } from '@/utils/api';
import { downloadPoster } from '@/utils/poster';
import { buildTryonCardSvg, buildTryonShareCopy } from '@/utils/tryon-card';

/**
 * B2.6 无脸模板试装：
 * - 选角色 + 服装，本地拼一张概念卡；
 * - 不调用任何生成接口、不采集照片、不做人脸识别；
 * - 卡面文案不承诺「像你」或真实着装效果。
 */
const themeId = ref('1');
const initialCharacterId = ref('');
const initialCostumeId = ref('');
const theme = ref<Theme | null>(null);
const loading = ref(true);
const error = ref('');
const selectedCharacterId = ref('');
const selectedCostumeId = ref('');
const cardVisible = ref(false);
const failing = ref<string[]>([]);
const motionOn = ref(uni.getStorageSync('sh_motion') !== 'off');
const rootClass = computed(() => (motionOn.value ? 'sh-page' : 'sh-page reduce-motion'));

const characters = computed<ThemeCharacter[]>(() => theme.value?.characters ?? []);
const character = computed<ThemeCharacter | null>(
  () => characters.value.find((item) => item.id === selectedCharacterId.value) ?? null,
);
const costumes = computed<ThemeCostume[]>(() => character.value?.costumes ?? []);
const costume = computed<ThemeCostume | null>(
  () => costumes.value.find((item) => item.id === selectedCostumeId.value) ?? null,
);
const canGenerate = computed(() => Boolean(character.value && costume.value));
const shareCopy = computed(() =>
  buildTryonShareCopy({
    themeName: theme.value?.name ?? '戏舍主题',
    characterName: character.value?.name ?? '',
    costumeName: costume.value?.name ?? '',
    archetype: character.value?.archetype ?? '',
  }),
);
const cardSvg = computed(() =>
  buildTryonCardSvg({
    themeName: theme.value?.name ?? '戏舍主题',
    shopName: theme.value?.shopName ?? '',
    characterName: character.value?.name ?? '',
    archetype: character.value?.archetype ?? '',
    costumeName: costume.value?.name ?? '',
    sizes: costume.value?.sizes ?? '',
    rentable: Boolean(costume.value?.rentable),
    portraitUrl: character.value?.portraitUrl ?? undefined,
    costumeImageUrl: costume.value?.imageUrl ?? undefined,
  }),
);

function markFailed(key: string): void {
  if (!failing.value.includes(key)) {
    failing.value = [...failing.value, key];
  }
}

function track(event: string, props?: Record<string, unknown>): void {
  void api
    .trackEvent({
      event,
      themeId: themeId.value,
      shopId: theme.value?.shopId,
      source: 'mini',
      props,
    })
    .catch(() => undefined);
}

async function load(): Promise<void> {
  loading.value = true;
  error.value = '';
  try {
    const res = await api.getTheme(themeId.value);
    theme.value = res.data;
    const list = res.data.characters ?? [];
    const preferred = list.find((item) => item.id === initialCharacterId.value && item.tryonable)
      ?? list.find((item) => item.tryonable)
      ?? list[0];
    selectedCharacterId.value = preferred?.id ?? '';
    pickDefaultCostume(preferred, initialCostumeId.value);
    track('tryon_view', { characterId: selectedCharacterId.value || null });
  } catch (err) {
    error.value = (err as Error).message;
  } finally {
    loading.value = false;
  }
}

function pickDefaultCostume(target: ThemeCharacter | undefined, preferredId?: string): void {
  const list = target?.costumes ?? [];
  const preferred = list.find((item) => item.id === preferredId);
  selectedCostumeId.value = preferred?.id ?? list[0]?.id ?? '';
  cardVisible.value = false;
}

function selectCharacter(target: ThemeCharacter): void {
  selectedCharacterId.value = target.id;
  pickDefaultCostume(target);
  track('tryon_character_pick', { characterId: target.id });
}

function selectCostume(target: ThemeCostume): void {
  selectedCostumeId.value = target.id;
  cardVisible.value = false;
  track('tryon_costume_pick', { costumeId: target.id });
}

function generate(): void {
  if (!canGenerate.value) {
    uni.showToast({
      title: character.value ? '该角色暂无服装，暂不可试装' : '请先选择角色',
      icon: 'none',
    });
    return;
  }
  cardVisible.value = true;
  track('tryon_card_generate', { characterId: selectedCharacterId.value, costumeId: selectedCostumeId.value });
}

function saveCard(): void {
  const name = `storyhouse-tryon-${themeId.value}-${selectedCharacterId.value || 'role'}.svg`;
  const saved = downloadPoster(cardSvg.value, name);
  track('tryon_card_save', { saved });
  uni.showToast({
    title: saved ? '概念卡已保存，可分享给朋友' : '已生成，可截图保存或分享',
    icon: 'none',
  });
}

function shareCard(): void {
  // #ifdef H5
  uni.setClipboardData({
    data: shareCopy.value,
    success: () => uni.showToast({ title: '分享文案已复制', icon: 'success' }),
    fail: () => uni.showToast({ title: '复制失败，请手动选择', icon: 'none' }),
  });
  // #endif
  track('tryon_card_share', { channel: 'poster' });
}

function goSlots(): void {
  const query = selectedCharacterId.value ? `&characterId=${selectedCharacterId.value}` : '';
  uni.navigateTo({ url: `/pages/slots/index?themeId=${themeId.value}&entryScene=tryon${query}` });
}

function goBack(): void {
  uni.navigateBack({ fail: () => uni.switchTab({ url: '/pages/home/index' }) });
}

function goTheme(): void {
  uni.redirectTo({ url: `/pages/theme/index?id=${themeId.value}` });
}

onShareAppMessage(() => ({
  title: shareCopy.value,
  path: `/pages/tryon/index?themeId=${themeId.value}&characterId=${selectedCharacterId.value}`,
}));

onLoad((options) => {
  if (options?.themeId) themeId.value = String(options.themeId);
  if (options?.characterId) initialCharacterId.value = String(options.characterId);
  if (options?.costumeId) initialCostumeId.value = String(options.costumeId);
  void load();
});
</script>

<template>
  <view :class="rootClass">
    <view class="sh-nav">
      <view class="sh-nav__back" @tap="goBack">‹</view>
      <view class="sh-nav__title">模板试装</view>
      <view class="nav-space" />
    </view>

    <view v-if="loading" class="skeleton tryon-skeleton" />
    <view v-else-if="error" class="error">
      {{ error }}
      <view class="sh-btn sh-btn--ghost retry" @tap="load">重试</view>
    </view>
    <template v-else-if="theme">
      <view class="intro">
        <view class="intro__title">无脸模板试装</view>
        <view class="intro__desc">
          选角色 + 服装，生成一张概念卡。不采集人脸照片、不调用生成模型，现场以门店实际服装为准。
        </view>
        <view class="intro__chips">
          <text class="sh-chip">不上传照片</text>
          <text class="sh-chip">本地合成</text>
          <text class="sh-chip">可保存分享</text>
        </view>
      </view>

      <view v-if="!characters.length" class="empty">
        <view class="empty__text">这家店还没上架可扮演角色，先看场次吧</view>
        <view class="sh-btn sh-btn--ghost empty__btn" @tap="goTheme">返回主题</view>
      </view>

      <template v-else>
        <view class="section">
          <view class="section__head">
            <text class="section__title">第 1 步 · 选角色</text>
            <text class="section__hint">{{ characters.length }} 位</text>
          </view>
          <scroll-view scroll-x class="role-strip">
            <view
              v-for="item in characters"
              :key="item.id"
              class="role-chip"
              :class="{ 'role-chip--on': item.id === selectedCharacterId }"
              @tap="selectCharacter(item)"
            >
              <view class="role-chip__avatar">
                <image
                  v-if="item.portraitUrl && !failing.includes(`role-${item.id}`)"
                  class="role-chip__img"
                  :src="item.portraitUrl"
                  mode="aspectFill"
                  @error="markFailed(`role-${item.id}`)"
                />
                <text v-else class="role-chip__fallback">{{ item.name }}</text>
              </view>
              <view class="role-chip__body">
                <view class="role-chip__name">{{ item.name }}</view>
                <view class="role-chip__role">{{ item.archetype || '角色' }}</view>
                <view class="role-chip__meta">{{ item.costumeCount }} 套服装</view>
              </view>
            </view>
          </scroll-view>
        </view>

        <view class="section">
          <view class="section__head">
            <text class="section__title">第 2 步 · 选服装</text>
            <text class="section__hint">{{ costumes.length }} 套</text>
          </view>
          <view v-if="costumes.length" class="costume-grid">
            <view
              v-for="item in costumes"
              :key="item.id"
              class="costume-item"
              :class="{ 'costume-item--on': item.id === selectedCostumeId }"
              @tap="selectCostume(item)"
            >
              <view class="costume-item__visual">
                <image
                  v-if="item.imageUrl && !failing.includes(`costume-${item.id}`)"
                  class="costume-item__img"
                  :src="item.imageUrl"
                  mode="aspectFill"
                  @error="markFailed(`costume-${item.id}`)"
                />
                <text v-else class="costume-item__mono">{{ item.name }}</text>
              </view>
              <view class="costume-item__name">{{ item.name }}</view>
              <view class="costume-item__meta">
                {{ item.rentable ? '可租' : '现场穿着' }}<text v-if="item.sizes"> · {{ item.sizes }}</text>
              </view>
            </view>
          </view>
          <view v-else class="empty-hint">该角色暂无上架服装，换一个角色试试。</view>
        </view>

        <view class="generate">
          <view
            class="sh-btn"
            :class="{ 'sh-btn--disabled': !canGenerate }"
            @tap="generate"
          >
            {{ cardVisible ? '重新生成概念卡' : '生成概念卡' }}
          </view>
          <view v-if="!canGenerate" class="generate__reason">
            {{ character ? '该角色暂无服装，暂不可试装' : '请先选择角色' }}
          </view>
          <view v-else class="generate__hint">本地合成，不消耗网络请求与次数</view>
        </view>

        <view v-if="cardVisible && character && costume" class="card enter">
          <view class="card__head">
            <text class="card__brand">戏舍 · 角色概念卡</text>
            <text class="card__theme">{{ theme.name }}</text>
          </view>
          <view class="card__visuals">
            <view class="card__panel">
              <image
                v-if="character.portraitUrl && !failing.includes(`card-role-${character.id}`)"
                class="card__img"
                :src="character.portraitUrl"
                mode="aspectFill"
                @error="markFailed(`card-role-${character.id}`)"
              />
              <text v-else class="card__mono">{{ character.name }}</text>
              <text class="card__tag">角色</text>
            </view>
            <view class="card__panel">
              <image
                v-if="costume.imageUrl && !failing.includes(`card-costume-${costume.id}`)"
                class="card__img"
                :src="costume.imageUrl"
                mode="aspectFill"
                @error="markFailed(`card-costume-${costume.id}`)"
              />
              <text v-else class="card__mono card__mono--gold">{{ costume.name }}</text>
              <text class="card__tag">服装</text>
            </view>
          </view>
          <view class="card__name">{{ character.name }}</view>
          <view class="card__role">{{ character.archetype || '角色' }} · {{ costume.name }}</view>
          <view class="card__meta">
            {{ costume.sizes ? `尺码 ${costume.sizes} · ` : '' }}{{ costume.rentable ? '可租' : '到店可选' }}
          </view>
          <view class="card__note">模板试穿：不采集人脸、不使用生成模型，仅作风格示意；现场以门店实际服装为准。</view>
          <view class="card__footer">{{ theme.shopName || '戏舍门店' }} · 小程序搜：戏舍</view>
        </view>

        <view v-if="cardVisible" class="actions">
          <button class="sh-btn" open-type="share" @tap="shareCard">分享概念卡</button>
          <view class="sh-btn sh-btn--ghost" @tap="saveCard">保存概念卡</view>
          <view class="sh-btn sh-btn--ghost" @tap="goSlots">看这个角色的场次</view>
        </view>
        <view class="foot-note">试装与预订互不阻断；角色分配以门店现场安排为准。</view>
      </template>
    </template>
  </view>
</template>

<style lang="scss" scoped>
.nav-space {
  width: 64rpx;
}

.tryon-skeleton {
  height: 420rpx;
  margin-top: 24rpx;
}

.intro {
  margin-top: 20rpx;
  padding: 26rpx;
  border: 1rpx solid $m-line;
  border-radius: 26rpx;
  background: $m-card;
}

.intro__title {
  color: $m-ink;
  font-size: 32rpx;
  font-weight: 650;
}

.intro__desc {
  margin-top: 10rpx;
  color: $m-muted;
  font-size: 23rpx;
  line-height: 1.7;
}

.intro__chips {
  display: flex;
  flex-wrap: wrap;
  gap: 10rpx;
  margin-top: 14rpx;
}

.section {
  margin-top: 32rpx;
}

.section__head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  margin-bottom: 14rpx;
}

.section__title {
  color: $m-ink;
  font-size: 28rpx;
  font-weight: 650;
}

.section__hint {
  color: $m-muted;
  font-size: 21rpx;
}

.role-strip {
  white-space: nowrap;
}

.role-chip {
  display: inline-flex;
  align-items: center;
  gap: 14rpx;
  width: 320rpx;
  margin-right: 16rpx;
  padding: 16rpx;
  vertical-align: top;
  border: 1rpx solid $m-line;
  border-radius: 22rpx;
  background: $m-card;
}

.role-chip--on {
  border-color: $m-goldline;
  background: $m-gold-bg;
}

.role-chip__avatar {
  width: 88rpx;
  height: 88rpx;
  border-radius: 18rpx;
  border: 1rpx solid $m-line;
  background: $m-card-2;
  color: $m-brand;
  font-size: 38rpx;
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
  flex-shrink: 0;
}

.role-chip__img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.role-chip__fallback {
  padding: 0 8rpx;
  color: $m-ink2;
  font-size: 24rpx;
  line-height: 1.3;
  text-align: center;
}

.role-chip__body {
  min-width: 0;
}

.role-chip__name {
  color: $m-ink;
  font-size: 26rpx;
  font-weight: 600;
}

.role-chip__role {
  margin-top: 2rpx;
  color: $m-muted;
  font-size: 21rpx;
  overflow: hidden;
  text-overflow: ellipsis;
}

.role-chip__meta {
  margin-top: 2rpx;
  color: $m-faint;
  font-size: 19rpx;
}

.costume-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 16rpx;
}

.costume-item {
  padding: 12rpx;
  border: 1rpx solid $m-line;
  border-radius: 22rpx;
  background: $m-card;
}

.costume-item--on {
  border-color: $m-goldline;
  box-shadow: 0 0 0 2rpx rgba(217, 182, 120, 0.24);
}

.costume-item__visual {
  height: 220rpx;
  border-radius: 16rpx;
  border: 1rpx solid $m-line2;
  background: linear-gradient(150deg, #1b2b28, #0d1416 62%, #1a1712);
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
}

.costume-item__img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.costume-item__mono {
  padding: 0 14rpx;
  color: $m-ink2;
  font-size: 24rpx;
  line-height: 1.4;
  text-align: center;
  word-break: break-all;
}

.costume-item__name {
  margin-top: 10rpx;
  color: $m-ink2;
  font-size: 24rpx;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.costume-item__meta {
  margin-top: 2rpx;
  color: $m-muted;
  font-size: 20rpx;
}

.empty {
  margin-top: 40rpx;
  padding: 60rpx 24rpx;
  border: 1rpx dashed $m-line;
  border-radius: 24rpx;
  text-align: center;
}

.empty__text {
  color: $m-muted;
  font-size: 24rpx;
  line-height: 1.7;
}

.empty__btn {
  width: 240rpx;
  height: 76rpx;
  margin: 22rpx auto 0;
  font-size: 24rpx;
}

.empty-hint {
  padding: 26rpx;
  border: 1rpx dashed $m-line;
  border-radius: 20rpx;
  color: $m-muted;
  font-size: 23rpx;
}

.generate {
  margin-top: 32rpx;
}

.generate__hint {
  margin-top: 10rpx;
  color: $m-faint;
  font-size: 20rpx;
  text-align: center;
}

.generate__reason {
  margin-top: 10rpx;
  color: $m-amber;
  font-size: 21rpx;
  text-align: center;
}

.card {
  margin-top: 30rpx;
  padding: 26rpx;
  border: 1rpx solid $m-goldline;
  border-radius: 28rpx;
  background:
    radial-gradient(120% 90% at 82% 0%, rgba(63, 209, 180, 0.22), transparent 62%),
    linear-gradient(150deg, #0a0e10 0%, #111a1c 58%, #1b2622 100%);
}

.card__head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
}

.card__brand {
  color: $m-gold;
  font-size: 19rpx;
  letter-spacing: 0.16em;
}

.card__theme {
  color: $m-muted;
  font-size: 20rpx;
}

.card__visuals {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 14rpx;
  margin-top: 18rpx;
}

.card__panel {
  position: relative;
  height: 300rpx;
  border: 1rpx solid $m-line;
  border-radius: 18rpx;
  background: $m-card;
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
}

.card__img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.card__mono {
  padding: 0 24rpx;
  color: $m-ink;
  font-family: 'Noto Serif CJK SC', 'Songti SC', serif;
  font-size: 34rpx;
  line-height: 1.4;
  text-align: center;
  opacity: 0.9;
}

.card__mono--gold {
  color: $m-gold;
}

.card__tag {
  position: absolute;
  left: 12rpx;
  bottom: 12rpx;
  padding: 2rpx 12rpx;
  border-radius: 999rpx;
  background: rgba(8, 12, 14, 0.66);
  color: $m-muted;
  font-size: 18rpx;
}

.card__name {
  margin-top: 20rpx;
  color: $m-ink;
  font-family: 'Noto Serif CJK SC', 'Songti SC', serif;
  font-size: 46rpx;
  font-weight: 650;
}

.card__role {
  margin-top: 6rpx;
  color: $m-brand;
  font-size: 23rpx;
}

.card__meta {
  margin-top: 6rpx;
  color: $m-muted;
  font-size: 21rpx;
}

.card__note {
  margin-top: 16rpx;
  padding-top: 14rpx;
  border-top: 1rpx solid $m-line2;
  color: $m-faint;
  font-size: 19rpx;
  line-height: 1.7;
}

.card__footer {
  margin-top: 10rpx;
  color: $m-gold;
  font-size: 20rpx;
}

.actions {
  display: flex;
  flex-direction: column;
  gap: 16rpx;
  margin-top: 26rpx;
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

.foot-note {
  margin-top: 20rpx;
  color: $m-faint;
  font-size: 20rpx;
  text-align: center;
}

.error {
  padding: 80rpx 24rpx;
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

@media screen and (max-width: 350px) {
  .costume-item__visual {
    height: 190rpx;
  }

  .card__panel {
    height: 260rpx;
  }
}
</style>
