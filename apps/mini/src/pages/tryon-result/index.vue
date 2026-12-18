<script setup lang="ts">
import { computed, ref } from 'vue';
import { onLoad, onShareAppMessage } from '@dcloudio/uni-app';
import type { Theme, ThemeCharacter, ThemeCostume } from '@storyhouse/types';
import { api, API_BASE_URL, ensureLogin } from '@/utils/api';
import { downloadPoster } from '@/utils/poster';
import { downloadPng, exportSvgAsPng } from '@/utils/tryon-export';
import { buildTryonCardSvg, buildTryonShareCopy } from '@/utils/tryon-card';
import {
  MAX_TRYON_RETRIES,
  canRetryTryon,
  mapTryonFailure,
  type TryonEngine,
  type TryonFailure,
} from '@/utils/tryon-flow';

/**
 * 试装结果页（B3-4b）：
 * - 模板引擎：本地合成概念卡，不调用 AI、不消耗配额；
 * - AI 引擎：调用现有 POST /api/ai/tryon-tasks，结果一律标注「AI 生成 · 概念效果」；
 * - 失败可重试 ≤2 次，随时可改用模板；不采集照片、不做人脸/换脸/真人照。
 */
const themeId = ref('1');
const characterId = ref('');
const costumeId = ref('');
const engine = ref<TryonEngine>('template');
const style = ref('电影感');
const theme = ref<Theme | null>(null);
const loading = ref(true);
const loadError = ref('');
const state = ref<'generating' | 'success' | 'failed'>('generating');
const failure = ref<TryonFailure | null>(null);
const retries = ref(0);
const aiImages = ref<Array<{ url: string; width: number; height: number; watermark: string }>>([]);
const aiProvider = ref('mock');
const aiMock = computed(() => aiProvider.value === 'mock');
const activeAiIndex = ref(0);
const failing = ref<string[]>([]);
const motionOn = ref(uni.getStorageSync('sh_motion') !== 'off');
const rootClass = computed(() => (motionOn.value ? 'sh-page' : 'sh-page reduce-motion'));
const saving = ref(false);

const characters = computed<ThemeCharacter[]>(() => theme.value?.characters ?? []);
const character = computed<ThemeCharacter | null>(
  () => characters.value.find((item) => item.id === characterId.value) ?? null,
);
const costume = computed<ThemeCostume | null>(() => {
  const list = character.value?.costumes ?? [];
  return list.find((item) => item.id === costumeId.value) ?? list[0] ?? null;
});
const coverUrl = computed(() => theme.value?.assets?.find((item) => item.assetType === 'COVER')?.url
  ?? theme.value?.assets?.[0]?.url
  ?? character.value?.portraitUrl
  ?? '');
const shareCopy = computed(() =>
  buildTryonShareCopy({
    themeName: theme.value?.name ?? '戏舍主题',
    characterName: character.value?.name ?? '',
    costumeName: costume.value?.name ?? '',
    archetype: character.value?.archetype ?? '',
  }),
);
const canRetry = computed(() => canRetryTryon(retries.value));
const retryLeft = computed(() => Math.max(0, MAX_TRYON_RETRIES - retries.value));
const engineLabel = computed(() =>
  engine.value === 'ai' ? 'AI 生成 · 概念效果' : '角色 + 服装参考',
);
const steps = computed(() =>
  engine.value === 'ai'
    ? ['读取角色设定', '匹配服装与配色', '合成概念图']
    : ['读取角色设定', '匹配服装与配色', '排版概念卡'],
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

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitMin(startedAt: number, minMs: number): Promise<void> {
  const rest = minMs - (Date.now() - startedAt);
  if (rest > 0) {
    await sleep(rest);
  }
}

async function load(): Promise<void> {
  loading.value = true;
  loadError.value = '';
  try {
    const res = await api.getTheme(themeId.value);
    theme.value = res.data;
    const list = res.data.characters ?? [];
    if (!list.some((item) => item.id === characterId.value)) {
      characterId.value = list.find((item) => item.tryonable)?.id ?? list[0]?.id ?? '';
    }
    if (!costume.value) {
      costumeId.value = character.value?.costumes?.[0]?.id ?? '';
    }
    void resolveFlags();
    void generate();
  } catch (err) {
    loadError.value = (err as Error).message;
  } finally {
    loading.value = false;
  }
}

async function resolveFlags(): Promise<void> {
  try {
    const flags = await api.aiFeatureFlags({ themeId: themeId.value, shopId: theme.value?.shopId });
    aiProvider.value = flags.data.provider;
    if (engine.value === 'ai' && (!flags.data.entries.tryon || flags.data.mock)) {
      // 演示/内部走查：保留 AI 直链，但明示为 mock 概念合成
      aiProvider.value = flags.data.mock ? 'mock' : flags.data.provider;
    }
  } catch {
    // 入口判定失败不影响模板结果
  }
}

async function generate(): Promise<void> {
  if (!character.value || !costume.value) {
    state.value = 'failed';
    failure.value = {
      title: '角色或服装不可用',
      detail: '返回重选一个已有服装的角色再试。',
      retryable: false,
    };
    return;
  }
  state.value = 'generating';
  failure.value = null;
  track('tryon_generate_start', {
    themeId: themeId.value,
    characterId: characterId.value,
    costumeId: costume.value?.id ?? '',
    engine: engine.value,
  });
  const startedAt = Date.now();
  try {
    if (engine.value === 'ai') {
      await ensureLogin();
      const res = await api.aiTryon({
        themeId: themeId.value,
        role: character.value.name,
        style: style.value,
      });
      const images = res.data.result?.images ?? [];
      if (!images.length || !images[0]?.url) {
        throw new Error('返回图片为空');
      }
      aiImages.value = images;
      aiProvider.value = res.data.provider || 'mock';
      activeAiIndex.value = 0;
    }
    await waitMin(startedAt, engine.value === 'ai' ? 800 : 600);
    state.value = 'success';
    track('tryon_generate_success', {
      engine: engine.value,
      provider: engine.value === 'ai' ? aiProvider.value : 'template',
      mock: engine.value === 'ai' ? aiMock.value : false,
      imageCount: engine.value === 'ai' ? aiImages.value.length : 1,
    });
  } catch (err) {
    await waitMin(startedAt, engine.value === 'ai' ? 800 : 600);
    const raw = err as Error & { code?: number; statusCode?: number };
    failure.value = mapTryonFailure({
      code: raw.code,
      statusCode: raw.statusCode,
      message: raw.message,
    });
    state.value = 'failed';
    track('tryon_generate_fail', {
      engine: engine.value,
      code: raw.code ?? null,
      provider: engine.value === 'ai' ? aiProvider.value : 'template',
      mock: engine.value === 'ai' ? aiMock.value : false,
    });
  }
}

function retry(): void {
  if (!canRetry.value) {
    return;
  }
  retries.value += 1;
  track('tryon_retry', { engine: engine.value, attempt: retries.value });
  void generate();
}

function useTemplate(): void {
  track('tryon_fallback_template', { code: failure.value?.code ?? null });
  engine.value = 'template';
  retries.value = 0;
  void generate();
}

/** H5 下把门店图片转 data URI，避免下载后的 SVG 因外链图片变成空白 */
async function toDataUri(url?: string | null): Promise<string | undefined> {
  if (!url) {
    return undefined;
  }
  // #ifdef H5
  try {
    const absolute = url.startsWith('http') ? url : `${API_BASE_URL.replace(/\/api$/, '')}${url}`;
    const response = await fetch(absolute);
    const blob = await response.blob();
    return await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(new Error('图片读取失败'));
      reader.readAsDataURL(blob);
    });
  } catch {
    return url;
  }
  // #endif
  // #ifndef H5
  return url ?? undefined;
  // #endif
}

/** 服务端概念图是自包含 SVG data URI；保存前先还原成 SVG 文本，避免把 URL 当成图片存盘 */
function decodeSvgDataUri(url: string): string | null {
  const marker = 'data:image/svg+xml;charset=utf-8,';
  if (!url.startsWith(marker)) {
    return null;
  }
  try {
    return decodeURIComponent(url.slice(marker.length));
  } catch {
    return null;
  }
}

/**
 * H5 优先导出 PNG：相册/微信对 .svg 预览支持不稳定。
 * canvas 失败（跨域图片污染等）时回落 SVG；小程序端保持原保存逻辑。
 */
async function saveSvgResult(
  svg: string,
  baseName: string,
  engineName: 'ai' | 'template',
  label: string,
): Promise<void> {
  // #ifdef H5
  try {
    const png = await exportSvgAsPng(svg);
    const saved = downloadPng(png.dataUrl, `${baseName}.png`);
    track('tryon_card_save', { engine: engineName, format: 'png', saved });
    uni.showToast({
      title: saved ? `${label}已保存为 PNG` : '可长按图片保存',
      icon: 'none',
    });
    return;
  } catch {
    // 回落到 SVG 保存
  }
  // #endif
  const saved = downloadPoster(svg, `${baseName}.svg`);
  track('tryon_card_save', { engine: engineName, format: 'svg', saved });
  uni.showToast({
    title: saved ? `${label}已保存，可分享给朋友` : '保存失败，可长按图片或截图',
    icon: 'none',
  });
}

async function saveCard(): Promise<void> {
  if (saving.value) {
    return;
  }
  saving.value = true;
  try {
    if (engine.value === 'ai' && aiImages.value.length) {
      const image = aiImages.value[activeAiIndex.value] ?? aiImages.value[0];
      const svg = decodeSvgDataUri(image.url);
      if (!svg) {
        uni.showToast({ title: '可长按图片保存', icon: 'none' });
        return;
      }
      await saveSvgResult(svg, `storyhouse-tryon-${themeId.value}-ai`, 'ai', '概念图');
      return;
    }
    const [portrait, costumeImage] = await Promise.all([
      toDataUri(character.value?.portraitUrl),
      toDataUri(costume.value?.imageUrl),
    ]);
    const svg = buildTryonCardSvg({
      themeName: theme.value?.name ?? '戏舍主题',
      shopName: theme.value?.shopName ?? '',
      characterName: character.value?.name ?? '',
      archetype: character.value?.archetype ?? '',
      costumeName: costume.value?.name ?? '',
      sizes: costume.value?.sizes ?? '',
      rentable: Boolean(costume.value?.rentable),
      portraitUrl: portrait,
      costumeImageUrl: costumeImage,
    });
    await saveSvgResult(
      svg,
      `storyhouse-tryon-${themeId.value}-${characterId.value}`,
      'template',
      '概念卡',
    );
  } finally {
    saving.value = false;
  }
}

function shareCard(): void {
  // #ifdef H5
  uni.setClipboardData({
    data: shareCopy.value,
    success: () => uni.showToast({ title: '分享文案已复制', icon: 'success' }),
    fail: () => uni.showToast({ title: '复制失败，请手动选择', icon: 'none' }),
  });
  // #endif
  track('tryon_card_share', { engine: engine.value, channel: 'poster' });
}

function goSlots(): void {
  const query = characterId.value ? `&characterId=${characterId.value}` : '';
  uni.navigateTo({ url: `/pages/slots/index?themeId=${themeId.value}&entryScene=tryon${query}` });
}

function goBack(): void {
  uni.navigateBack({ fail: () => uni.switchTab({ url: '/pages/home/index' }) });
}

function goTheme(): void {
  uni.redirectTo({ url: `/pages/theme/index?id=${themeId.value}` });
}

onShareAppMessage(() => ({
  title: `${shareCopy.value}（概念卡）`,
  path: `/pages/theme/index?id=${themeId.value}&entryScene=tryon&characterId=${characterId.value}`,
  imageUrl: character.value?.portraitUrl ?? coverUrl.value,
}));

onLoad((options) => {
  if (options?.themeId) themeId.value = String(options.themeId);
  if (options?.characterId) characterId.value = String(options.characterId);
  if (options?.costumeId) costumeId.value = String(options.costumeId);
  if (options?.engine === 'ai') engine.value = 'ai';
  if (options?.style) style.value = String(options.style);
  void load();
});
</script>

<template>
  <view :class="rootClass">
    <view class="sh-nav">
      <view class="sh-nav__back" @tap="goBack">‹</view>
      <view class="sh-nav__title">试装概念卡</view>
      <button class="nav-share" open-type="share" @tap="shareCard">分享</button>
    </view>

    <view v-if="loading" class="state-loading">
      <view class="skeleton poster-skeleton" />
      <view class="skeleton line-skeleton" />
      <view class="skeleton line-skeleton line-skeleton--short" />
    </view>

    <view v-else-if="loadError" class="state-error">
      <view class="state-error__text">{{ loadError }}</view>
      <view class="sh-btn sh-btn--ghost state-error__btn" @tap="load">重试</view>
    </view>

    <template v-else>
      <view class="head">
        <view class="head__tags">
          <text class="tag tag--on">{{ engineLabel }}</text>
          <text class="tag">不采集人脸</text>
          <text class="tag">可保存分享</text>
        </view>
        <view class="head__title">{{ theme?.name || '戏舍主题' }}</view>
        <view class="head__desc">
          {{ character?.name || '角色' }} · {{ costume?.name || '服装' }}
          <text v-if="engine === 'template'"> · 本地合成</text>
          <text v-else> · 风格 {{ style }}</text>
        </view>
      </view>

      <!-- 生成中：三步进度，不显示假百分比 -->
      <view v-if="state === 'generating'" class="generating">
        <view class="skeleton poster-skeleton poster-skeleton--gen" />
        <view class="gen-steps">
          <view v-for="(step, index) in steps" :key="step" class="gen-step">
            <text class="gen-step__dot">{{ index + 1 }}</text>
            <text class="gen-step__text">{{ step }}</text>
          </view>
        </view>
        <view class="gen-note">
          {{ engine === 'ai' ? '正在合成概念图，通常不超过 20 秒…' : '正在排版概念卡…' }}
        </view>
      </view>

      <!-- 成功 -->
      <template v-else-if="state === 'success'">
        <view v-if="engine === 'ai'" class="ai-result enter">
          <view class="ai-tip" v-if="aiMock">演示环境：概念示意由门店素材合成，非真实模型出图。</view>
          <scroll-view scroll-x class="ai-strip" :show-scrollbar="false">
            <view v-for="(image, index) in aiImages" :key="index" class="ai-slide">
              <view class="ai-frame">
                <image class="ai-img" :src="image.url" mode="widthFix" />
                <text class="ai-badge">AI 生成 · 概念效果</text>
                <view class="tryon-stamp tryon-stamp--ai">不是本场角色</view>
              </view>
              <view
                class="ai-dot"
                :class="{ 'ai-dot--on': index === activeAiIndex }"
                @tap="activeAiIndex = index"
              >
                概念图 {{ index + 1 }}
              </view>
            </view>
          </scroll-view>
          <view class="ai-visual-note">概念效果，非实拍、非真人照；现场以门店实际服装为准。</view>
          <view class="compliance">
            <text class="compliance__title">这是试装示意，不是本场角色。</text>
            <text class="compliance__legal">
              概念效果不采集人脸、不使用真人换脸；现场以门店实际服装为准。
            </text>
          </view>
        </view>

        <view v-else class="card enter">
          <view class="card__head">
            <text class="card__brand">戏舍 · 角色概念卡</text>
            <text class="card__tagline">角色 + 服装参考</text>
          </view>
          <!-- 合规：卡面固定盖「不是本场角色」，保存图同款 -->
          <view class="tryon-stamp">不是本场角色</view>
          <view class="card__visuals">
            <view class="card__panel">
              <image
                v-if="character?.portraitUrl && !failing.includes('role')"
                class="card__img"
                :src="character.portraitUrl"
                mode="aspectFill"
                @error="markFailed('role')"
              />
              <text v-else class="card__mono">{{ character?.name || '角色' }}</text>
              <text class="card__cap">角色</text>
            </view>
            <view class="card__panel">
              <image
                v-if="costume?.imageUrl && !failing.includes('costume')"
                class="card__img"
                :src="costume.imageUrl"
                mode="aspectFill"
                @error="markFailed('costume')"
              />
              <text v-else class="card__mono card__mono--gold">{{ costume?.name || '服装' }}</text>
              <text class="card__cap">服装</text>
            </view>
          </view>
          <view class="card__name">{{ character?.name || '角色' }}</view>
          <view class="card__role">
            {{ character?.archetype || '角色' }} · {{ costume?.name || '门店服装' }}
          </view>
          <view class="card__meta">
            {{ costume?.sizes ? `尺码 ${costume.sizes} · ` : '' }}{{ costume?.rentable ? '可租' : '到店可选' }}
          </view>
          <view class="card__footer">{{ theme?.shopName || '戏舍门店' }} · 小程序搜：戏舍</view>
        </view>

        <!-- 卡下声明：20px 粗体 + 14px 合规块，暗光下可读 -->
        <view class="compliance">
          <text class="compliance__title">这是试装示意，不是本场角色。</text>
          <text class="compliance__legal">
            角色与服装参考卡：不采集人脸、不使用生成模型，仅作风格示意；现场以门店实际服装为准。
          </text>
        </view>

        <view class="info">
          <view class="info__row" v-if="character?.fitTags?.length">
            <text class="info__label">适合</text>
            <text class="info__value">{{ character.fitTags.slice(0, 3).join(' · ') }}</text>
          </view>
          <view class="info__row" v-if="character">
            <text class="info__label">难度</text>
            <text class="info__value">{{ character.difficulty }}/5</text>
          </view>
          <view class="info__row">
            <text class="info__label">标签</text>
            <text class="info__value">{{ engineLabel }}</text>
          </view>
        </view>

        <view class="actions">
          <view class="sh-btn" @tap="saveCard">{{ engine === 'ai' ? '保存概念图' : '保存概念卡' }}</view>
          <button class="sh-btn sh-btn--ghost" open-type="share" @tap="shareCard">分享给好友</button>
          <view class="sh-btn sh-btn--ghost" @tap="goSlots">看这个角色的场次</view>
        </view>
      </template>

      <!-- 失败 -->
      <view v-else class="failed enter">
        <view class="failed__mark">!</view>
        <view class="failed__title">{{ failure?.title || '这次没合成成功' }}</view>
        <view class="failed__detail">{{ failure?.detail }}</view>
        <view v-if="engine === 'ai'" class="failed__retry">
          已重试 {{ retries }}/{{ MAX_TRYON_RETRIES }} 次<text v-if="canRetry">，还可重试 {{ retryLeft }} 次</text>
        </view>
        <view class="actions">
          <view
            v-if="engine === 'ai' && canRetry && failure?.retryable"
            class="sh-btn"
            @tap="retry"
          >
            重试（{{ retryLeft }}）
          </view>
          <view
            v-if="engine === 'ai'"
            class="sh-btn"
            :class="{ 'sh-btn--ghost': canRetry && failure?.retryable }"
            @tap="useTemplate"
          >
            改用角色 + 服装参考
          </view>
          <view class="sh-btn sh-btn--ghost" @tap="goTheme">返回重选</view>
        </view>
      </view>

      <view class="foot-note">试装概念卡仅作风格示意，不是本场角色；本场角色在核销后发放。</view>
    </template>
  </view>
</template>

<style lang="scss" scoped>
.nav-share {
  width: 96rpx;
  height: 56rpx;
  margin: 0;
  padding: 0;
  border: 1rpx solid $m-line;
  border-radius: 999rpx;
  background: rgba(17, 26, 28, 0.86);
  color: $m-ink2;
  font-size: 12px;
  line-height: 54rpx;
  text-align: center;
}

.nav-share::after {
  border: 0;
}

.poster-skeleton {
  height: 720rpx;
  margin-top: 24rpx;
  border-radius: 26rpx;
}

.poster-skeleton--gen {
  height: 660rpx;
}

.line-skeleton {
  height: 32rpx;
  margin-top: 20rpx;
}

.line-skeleton--short {
  width: 60%;
}

.state-loading,
.state-error {
  padding-bottom: 40rpx;
}

.state-error {
  padding-top: 120rpx;
  text-align: center;
}

.state-error__text {
  color: $m-red;
  font-size: 13px;
}

.state-error__btn {
  width: 220rpx;
  height: 76rpx;
  margin: 24rpx auto 0;
  font-size: 13px;
}

.head {
  margin-top: 18rpx;
}

.head__tags {
  display: flex;
  flex-wrap: wrap;
  gap: 10rpx;
}

.tag {
  display: inline-flex;
  align-items: center;
  height: 44rpx;
  padding: 0 16rpx;
  border: 1rpx solid $m-line;
  border-radius: 999rpx;
  background: $m-card-2;
  color: $m-muted;
  font-size: 12px;
}

.tag--on {
  border-color: $m-brandline;
  background: $m-tint;
  color: $m-brand;
}

.head__title {
  margin-top: 16rpx;
  color: $m-ink;
  font-size: 40rpx;
  font-weight: 650;
  font-family: 'Noto Serif CJK SC', 'Songti SC', serif;
}

.head__desc {
  margin-top: 6rpx;
  color: $m-muted;
  font-size: 13px;
}

.generating {
  margin-top: 20rpx;
}

.gen-steps {
  display: flex;
  flex-direction: column;
  gap: 12rpx;
  margin-top: 22rpx;
  padding: 22rpx;
  border: 1rpx solid $m-line;
  border-radius: 22rpx;
  background: $m-card;
}

.gen-step {
  display: flex;
  align-items: center;
  gap: 14rpx;
}

.gen-step__dot {
  width: 36rpx;
  height: 36rpx;
  border-radius: 50%;
  background: $m-tint;
  border: 1rpx solid $m-brandline;
  color: $m-brand;
  font-size: 12px;
  line-height: 34rpx;
  text-align: center;
}

.gen-step__text {
  color: $m-ink2;
  font-size: 13px;
}

.gen-note {
  margin-top: 14rpx;
  color: $m-muted;
  font-size: 12px;
  text-align: center;
}

.card {
  position: relative;
  margin-top: 20rpx;
  padding: 24rpx;
  border: 1rpx solid $m-goldline;
  border-radius: 26rpx;
  background:
    radial-gradient(120% 90% at 82% 0%, rgba(63, 209, 180, 0.2), transparent 62%),
    linear-gradient(150deg, #0a0e10 0%, #111a1c 58%, #1b2622 100%);
}

// 合规章：卡面固定「不是本场角色」，导出图同款
.tryon-stamp {
  position: absolute;
  left: 20rpx;
  top: 33%;
  z-index: 4;
  padding: 8rpx 16rpx;
  border: 3rpx solid #f0472e;
  color: #f0472e;
  font-size: 12px;
  font-weight: 700;
  letter-spacing: 0.12em;
  line-height: 1.3;
  opacity: 0.9;
  pointer-events: none;
  transform: rotate(-8deg);
  background: rgba(8, 12, 14, 0.18);
}

.tryon-stamp--ai {
  left: 16rpx;
  top: 38%;
}

.compliance {
  margin-top: 16rpx;
  padding: 16rpx 20rpx;
  border-left: 4rpx solid rgba(240, 71, 46, 0.7);
  background: rgba(240, 71, 46, 0.06);
}

.compliance__title {
  display: block;
  font-size: 20px;
  font-weight: 700;
  line-height: 1.4;
  color: $m-ink;
}

.compliance__legal {
  display: block;
  margin-top: 8rpx;
  font-size: 14px;
  line-height: 1.6;
  color: $m-ink2;
}

.card__head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
}

.card__brand {
  color: $m-gold;
  font-size: 12px;
  letter-spacing: 0.14em;
}

.card__tagline {
  color: $m-brand;
  font-size: 12px;
}

.card__visuals {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12rpx;
  margin-top: 16rpx;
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
  padding: 0 20rpx;
  color: $m-ink;
  font-family: 'Noto Serif CJK SC', 'Songti SC', serif;
  font-size: 34rpx;
  line-height: 1.4;
  text-align: center;
}

.card__mono--gold {
  color: $m-gold;
}

.card__cap {
  position: absolute;
  left: 12rpx;
  bottom: 12rpx;
  padding: 2rpx 12rpx;
  border-radius: 999rpx;
  background: rgba(8, 12, 14, 0.66);
  color: $m-ink2;
  font-size: 12px;
}

.card__name {
  margin-top: 18rpx;
  color: $m-ink;
  font-family: 'Noto Serif CJK SC', 'Songti SC', serif;
  font-size: 44rpx;
  font-weight: 650;
}

.card__role {
  margin-top: 4rpx;
  color: $m-brand;
  font-size: 13px;
}

.card__meta {
  margin-top: 4rpx;
  color: $m-muted;
  font-size: 12px;
}

.card__note {
  margin-top: 14rpx;
  padding-top: 12rpx;
  border-top: 1rpx solid $m-line2;
  color: $m-muted;
  font-size: 14px;
  line-height: 1.7;
}

.card__footer {
  margin-top: 8rpx;
  color: $m-gold;
  font-size: 12px;
}

.ai-result {
  margin-top: 20rpx;
}

.ai-tip {
  margin-bottom: 12rpx;
  padding: 12rpx 16rpx;
  border: 1rpx dashed $m-line;
  border-radius: 14rpx;
  color: $m-amber;
  font-size: 12px;
  line-height: 1.6;
}

.ai-strip {
  white-space: nowrap;
}

.ai-slide {
  display: inline-block;
  width: 84%;
  margin-right: 16rpx;
  vertical-align: top;
}

.ai-frame {
  position: relative;
  border: 1rpx solid $m-goldline;
  border-radius: 24rpx;
  overflow: hidden;
  background: $m-card;
  line-height: 0;
}

.ai-img {
  width: 100%;
}

.ai-badge {
  position: absolute;
  left: 16rpx;
  top: 16rpx;
  padding: 6rpx 14rpx;
  border-radius: 999rpx;
  background: rgba(8, 12, 14, 0.72);
  color: $m-brand;
  font-size: 12px;
  line-height: 1.4;
}

.ai-dot {
  margin-top: 10rpx;
  color: $m-muted;
  font-size: 12px;
  text-align: center;
}

.ai-dot--on {
  color: $m-brand;
}

.ai-visual-note {
  margin-top: 10rpx;
  color: $m-muted;
  font-size: 12px;
  line-height: 1.6;
}

.info {
  margin-top: 18rpx;
  padding: 18rpx 20rpx;
  border: 1rpx solid $m-line;
  border-radius: 20rpx;
  background: $m-card;
}

.info__row {
  display: flex;
  align-items: baseline;
  gap: 16rpx;
  padding: 8rpx 0;
}

.info__label {
  width: 72rpx;
  color: $m-muted;
  font-size: 12px;
}

.info__value {
  flex: 1;
  color: $m-ink2;
  font-size: 13px;
  line-height: 1.5;
}

.actions {
  display: flex;
  flex-direction: column;
  gap: 14rpx;
  margin-top: 22rpx;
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

.failed {
  margin-top: 60rpx;
  padding: 40rpx 24rpx;
  border: 1rpx solid $m-line;
  border-radius: 24rpx;
  background: $m-card;
}

.failed__mark {
  width: 72rpx;
  height: 72rpx;
  margin: 0 auto;
  border-radius: 50%;
  border: 1rpx solid $m-goldline;
  color: $m-gold;
  font-size: 36rpx;
  line-height: 70rpx;
  text-align: center;
}

.failed__title {
  margin-top: 18rpx;
  color: $m-ink;
  font-size: 30rpx;
  font-weight: 650;
  text-align: center;
}

.failed__detail {
  margin-top: 8rpx;
  color: $m-muted;
  font-size: 13px;
  line-height: 1.7;
  text-align: center;
}

.failed__retry {
  margin-top: 10rpx;
  color: $m-muted;
  font-size: 12px;
  text-align: center;
}

.foot-note {
  margin-top: 20rpx;
  color: $m-muted;
  font-size: 12px;
  text-align: center;
  line-height: 1.6;
}

@media screen and (max-width: 350px) {
  .card__panel {
    height: 250rpx;
  }

  .poster-skeleton--gen {
    height: 560rpx;
  }

  .head__title {
    font-size: 34rpx;
  }

  .card__name {
    font-size: 38rpx;
  }

  .ai-slide {
    width: 90%;
  }
}
</style>
