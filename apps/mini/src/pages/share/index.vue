<script setup lang="ts">
import { computed, ref } from 'vue';
import { onLoad, onShareAppMessage } from '@dcloudio/uni-app';
import type { OrderDetail, ShareCardResult } from '@storyhouse/types';
import { api, ensureLogin, getUserName } from '@/utils/api';
import { buildPosterSvg, downloadPoster } from '@/utils/poster';
import { downloadPng, exportSvgAsPng } from '@/utils/tryon-export';
import { dateLabel, timeOf } from '@/utils/format';

interface ShareLanding {
  shareNo: string;
  inviterName?: string;
  needText: string;
  shareable: boolean;
  shop: { id: string; name: string; address: string; phone: string | null };
  theme: { id: string; name: string; coverUrl: string | null };
  slot: {
    id: string;
    startAt: string;
    roomName: string;
    soldSeats: number;
    minPlayers: number;
    remainingSeats: number;
    status: string;
  };
}

const slotId = ref('');
const orderId = ref('');
const shareNo = ref('');
const landing = ref<ShareLanding | null>(null);
const share = ref<ShareCardResult | null>(null);
const fallback = ref<{ title: string; copy: string } | null>(null);
const fallbackWhen = ref('');
const copyText = ref('');
const loading = ref(true);
const saving = ref(false);
const aiFailed = ref(false);
const coverFailed = ref(false);
const orderCancelled = ref(false);
const fallbackNeedText = ref('');
const error = ref('');
const motionOn = ref(uni.getStorageSync('sh_motion') !== 'off');
const rootClass = computed(() => (motionOn.value ? 'sh-page' : 'sh-page reduce-motion'));

/** 分享卡昵称：当前登录玩家；未登录回落「一位玩家」，不再写死（AC-B25-3-08） */
const nickname = ref(getUserName() || '一位玩家');
/** 接收者态：只带 shareNo 进入时，不展示“帮我转发”的动作 */
const isReceiver = computed(() => Boolean(shareNo.value) && !slotId.value && !orderId.value);
const inviterName = computed(() => landing.value?.inviterName || nickname.value);
const title = computed(() => share.value?.title ?? fallback.value?.title ?? '一起来开场');
const needText = computed(() => landing.value?.needText || fallbackNeedText.value);
const shareable = computed(() => landing.value?.shareable !== false && !orderCancelled.value);
const shopName = computed(() => landing.value?.shop.name ?? '');
const coverUrl = computed(() => landing.value?.theme.coverUrl ?? '');
const whenText = computed(() => {
  const startAt = landing.value?.slot.startAt ?? fallbackWhen.value;
  return startAt ? `${dateLabel(startAt)} ${timeOf(startAt)}` : '';
});
const shareUrl = computed(
  () =>
    share.value?.shareUrl ??
    (shareNo.value
      ? `/pages/share/index?shareNo=${shareNo.value}`
      : `/pages/slots/index?slotId=${slotId.value}`),
);
let visitTracked = false;

/** 分享埋点：失败静默，不影响分享主链路 */
function trackShare(event: string, props?: Record<string, unknown>): void {
  void api
    .trackEvent({
      event,
      themeId: landing.value?.theme.id,
      slotId: slotId.value || landing.value?.slot.id,
      source: 'mini',
      props: { shareNo: shareNo.value || null, ...(props ?? {}) },
    })
    .catch(() => undefined);
}

/** 分享打开归因：写 share_visit（免登录也能记），失败静默 */
async function trackVisit(no: string): Promise<void> {
  if (!no || visitTracked) {
    return;
  }
  visitTracked = true;
  try {
    await api.trackShareVisit({ shareNo: no, entryScene: 'poster' });
  } catch {
    visitTracked = false;
  }
}

function goBack(): void {
  uni.navigateBack({ fail: () => uni.switchTab({ url: '/pages/orders/index' }) });
}

/** 三个主题各一句邀请语（运营文档 social-mechanics §2.3/§3.3/§4.3），AI 失败时兜底 */
const THEME_INVITES: Array<{ key: string; copy: string }> = [
  { key: '雾港', copy: '我不是凶手，因为那晚我根本不在码头。' },
  { key: '民国', copy: '第七个人还没来。' },
  { key: '星尘', copy: '房费不收钱，收一段记忆。' },
];

function inviteOf(themeName: string, fallbackText: string): string {
  const matched = THEME_INVITES.find((item) => themeName.includes(item.key));
  return matched ? matched.copy : fallbackText;
}

/** AI-03 失败时用模板文案兜底，保留场次真实信息 */
async function loadFallback(): Promise<void> {
  if (!orderId.value) {
    fallback.value = { title: '一起来开场', copy: '这场戏还差几个人，一起来？' };
    return;
  }
  try {
    const res = await api.getOrder(orderId.value);
    const detail: OrderDetail = res.data;
    const startAt = detail.order.slotStartAt ?? detail.slot?.startAt ?? '';
    fallbackWhen.value = startAt;
    const need = detail.slot ? Math.max(0, detail.slot.minPlayers - detail.slot.soldSeats) : 0;
    const status = detail.slot?.status ?? '';
    orderCancelled.value = status === 'CANCELLED' || status === 'DONE';
    fallbackNeedText.value = orderCancelled.value
      ? '本场已取消'
      : need > 0
        ? `还差 ${need} 人`
        : '已成局，等你入场';
    const themeName = detail.order.themeName ?? detail.slot?.themeName ?? '本场主题';
    fallback.value = {
      title: orderCancelled.value ? '本场已取消' : need > 0 ? `还差 ${need} 人成局` : '已成局，等你入场',
      copy: inviteOf(themeName, `${themeName} · ${nickname.value} 邀请你一起开场`),
    };
  } catch {
    fallback.value = { title: '一起来开场', copy: '这场戏还差几个人，一起来？' };
  }
}

/** 从订单进入：生成分享卡（需登录），再取落地信息统一字段 */
async function loadFromSlot(): Promise<void> {
  try {
    await ensureLogin();
    nickname.value = getUserName() || '一位玩家';
    const res = await api.aiShareCard({ slotId: slotId.value, nickname: nickname.value });
    share.value = res.data.result;
    shareNo.value = share.value.shareNo ?? '';
    if (shareNo.value) {
      try {
        const info = await api.getShareLanding(shareNo.value);
        landing.value = info.data as ShareLanding;
      } catch {
        landing.value = null;
      }
      void trackVisit(shareNo.value);
    }
  } catch {
    // AI 失败不阻断分享（AC-B25-3-22）
    aiFailed.value = true;
    await loadFallback();
  }
}

/** 邀请语统一 40 字上限：AI 文案、落地文案与海报同一口径，避免长短不一 */
function clampCopy(value: string | null | undefined): string {
  return String(value ?? '').slice(0, 40);
}

async function load(): Promise<void> {
  loading.value = true;
  error.value = '';
  if (shareNo.value) {
    // 从分享卡进入：先免登录渲染阅读进度，再补 AI 文案（AC-B25-3-03）
    try {
      const info = await api.getShareLanding(shareNo.value);
      landing.value = info.data as ShareLanding;
      copyText.value = clampCopy(info.data.needText);
      // 阅读进度先渲染，AI 文案随后补上：未登录也能看
      loading.value = false;
      void trackVisit(shareNo.value);
      // 接收者态：不再生成新分享卡，避免一次邀请被重复计数
      if (isReceiver.value) {
        return;
      }
    } catch (err) {
      error.value = (err as Error).message;
      loading.value = false;
      return;
    }
  }

  if (!landing.value && !slotId.value) {
    error.value = '缺少场次信息，无法生成分享卡';
    loading.value = false;
    return;
  }

  try {
    await ensureLogin();
    nickname.value = getUserName() || '一位玩家';
    const res = await api.aiShareCard({
      slotId: slotId.value || landing.value?.slot.id || '',
      nickname: nickname.value,
    });
    share.value = res.data.result;
    shareNo.value = share.value.shareNo || shareNo.value;
    copyText.value = clampCopy(share.value.copy);
  } catch {
    aiFailed.value = true;
    await loadFallback();
    if (!copyText.value) {
      copyText.value = clampCopy(
        fallback.value?.copy ??
          (landing.value ? `${landing.value.needText} · ${nickname.value} 邀请你` : ''),
      );
    }
  } finally {
    if (!copyText.value) {
      copyText.value = clampCopy(landing.value?.needText ?? '这场戏还差几个人，一起来？');
    }
    loading.value = false;
  }
}

/** 可编辑邀请语，失焦回写 share_link.card_copy（≤40 字，由 maxlength 兜底） */
async function persistCopy(): Promise<void> {
  if (!shareNo.value) return;
  copyText.value = copyText.value.slice(0, 40);
  try {
    await api.updateShareCopy(shareNo.value, copyText.value);
  } catch {
    // 回写失败不影响本次分享文案
  }
}

function savePoster(): void {
  if (!shareable.value) {
    uni.showToast({ title: '本场已取消，无法分享', icon: 'none' });
    return;
  }
  saving.value = true;
  try {
    // Q-14：没有真实小程序码，海报不绘制任何二维码图形，改为「小程序搜：戏舍」
    const svg = buildPosterSvg({
      title: title.value,
      copy: clampCopy(copyText.value),
      shareNo: shareNo.value || slotId.value,
      footer: '小程序搜：戏舍',
      shopName: shopName.value,
      whenText: whenText.value,
      needText: needText.value,
      coverUrl: coverUrl.value || undefined,
    });
    void savePosterFile(svg);
  } finally {
    saving.value = false;
  }
}

/** H5 必须交付 PNG（SVG 在微信/相册不可直接使用）；小程序端仍走原保存能力 */
async function savePosterFile(svg: string): Promise<void> {
  // #ifdef H5
  try {
    const png = await exportSvgAsPng(svg);
    const saved = downloadPng(png.dataUrl, `storyhouse-${shareNo.value || slotId.value}.png`);
    trackShare('share_poster_save', { saved, format: 'png' });
    uni.showToast({
      title: saved ? '海报已保存为 PNG，去微信分享吧' : '保存失败，可长按图片保存',
      icon: 'none',
    });
    return;
  } catch {
    // 画布不可用时回落 SVG，至少不空转
  }
  // #endif
  const downloaded = downloadPoster(svg, `storyhouse-${shareNo.value || slotId.value}.svg`);
  trackShare('share_poster_save', { saved: downloaded, format: 'svg' });
  uni.showToast({
    title: downloaded ? '海报已保存，去微信分享吧' : '保存失败，可长按图片保存',
    icon: 'none',
  });
}

/** 分享落地出口：直接进该场次选场页并保留 shareNo 归因，1 步即可加入 */
function openLanding(): void {
  const themeId = landing.value?.theme.id;
  if (!themeId) {
    goBack();
    return;
  }
  trackShare('share_click', { channel: 'landing' });
  const slotQuery = landing.value?.slot.id ? `&slotId=${landing.value.slot.id}` : '';
  uni.navigateTo({
    url: `/pages/slots/index?themeId=${themeId}&entryScene=share&shareNo=${encodeURIComponent(shareNo.value)}${slotQuery}`,
  });
}

/** 接收者：先看主题（不强推下单），同样保留归因 */
function openThemeOnly(): void {
  const themeId = landing.value?.theme.id;
  if (!themeId) return;
  uni.navigateTo({
    url: `/pages/theme/index?id=${themeId}&entryScene=share&shareNo=${encodeURIComponent(shareNo.value)}`,
  });
}

function copyInvite(): void {
  uni.setClipboardData({
    data: `${title.value}\n${copyText.value}${whenText.value ? `\n${whenText.value}` : ''}${needText.value ? `\n${needText.value}` : ''}`,
    success: () => uni.showToast({ title: '邀请文案已复制', icon: 'success' }),
    fail: () => uni.showToast({ title: '复制失败，请手动选择', icon: 'none' }),
  });
}

onShareAppMessage(() => ({
  title: copyText.value || title.value,
  path: shareNo.value
    ? `/pages/share/index?shareNo=${shareNo.value}`
    : `/pages/slots/index?slotId=${slotId.value}`,
}));

onLoad((options) => {
  slotId.value = String(options?.slotId ?? '');
  orderId.value = String(options?.orderId ?? '');
  shareNo.value = String(options?.shareNo ?? '');
  if (shareNo.value) {
    // 分享卡进入：不需要登录即可阅读进度
    void load();
    return;
  }
  if (!slotId.value) {
    error.value = '缺少场次信息，无法生成分享卡';
    loading.value = false;
    return;
  }
  void loadFromSlot().finally(() => {
    copyText.value = clampCopy(share.value?.copy ?? fallback.value?.copy ?? '');
    loading.value = false;
  });
});
</script>

<template>
  <view :class="rootClass">
    <view class="sh-nav">
      <view class="sh-nav__back" @tap="goBack">‹</view>
      <view class="sh-nav__title">邀请同场</view>
      <view class="nav-space" />
    </view>

    <view v-if="loading" class="skeleton poster-skeleton" />
    <template v-else>
      <view v-if="error" class="error-state">
        <view class="error-state__title">{{ error }}</view>
        <view class="sh-btn sh-btn--ghost error-state__btn" @tap="goBack">返回</view>
      </view>

      <template v-else>
        <view class="poster">
          <image
            v-if="coverUrl && !coverFailed"
            class="poster__cover"
            :src="coverUrl"
            mode="aspectFill"
            @error="coverFailed = true"
          />
          <view class="poster__shade" />
          <view class="poster__content">
            <view>
              <view class="poster__brand">戏舍 · STORYHOUSE</view>
              <view class="poster__inviter">{{ isReceiver ? inviterName : nickname }} 邀请你</view>
              <view class="poster__title">{{ title }}</view>
              <view class="poster__copy">{{ copyText }}</view>
            </view>
            <view class="info-block">
              <view class="info-block__shop">{{ shopName || '戏舍门店' }}</view>
              <view v-if="whenText" class="info-block__when">{{ whenText }}</view>
              <view v-if="needText" class="info-block__need">{{ needText }}</view>
              <view class="info-block__note">微信搜「戏舍」小程序进店；到店出示票根核销码</view>
            </view>
          </view>
        </view>

        <view v-if="!shareable" class="tip tip--danger">本场已取消，邀请已结束</view>
        <view v-else-if="aiFailed" class="tip">AI 文案生成失败，已使用模板文案，可编辑后分享</view>
        <view v-else-if="error" class="tip">{{ error }}</view>

        <view v-if="!isReceiver" class="edit-card">
          <view class="edit-card__head">
            <text class="edit-card__title">邀请语</text>
            <text class="edit-card__count sh-mono">{{ copyText.length }}/40</text>
          </view>
          <input
            v-model="copyText"
            class="edit-card__input"
            :maxlength="40"
            placeholder="写一句邀请语"
            placeholder-class="input-placeholder"
            @blur="persistCopy"
          />
          <view class="edit-card__hint">编辑后分享会记住这句邀请语</view>
        </view>

        <!-- 接收者态：只给「加入这场」与「先看主题」，不要求转发 -->
        <view v-if="isReceiver" class="actions">
          <view v-if="landing" class="sh-btn" :class="{ 'sh-btn--disabled': !shareable }" @tap="openLanding">
            加入这场{{ whenText ? ` ${timeOf(landing.slot.startAt)}` : '' }}{{ needText ? ` · ${needText}` : '' }}
          </view>
          <view class="sh-btn sh-btn--ghost" @tap="openThemeOnly">先看主题</view>
          <text class="share-note">邀请来自 {{ inviterName }}；角色卡在核销后发放，与分享无关。</text>
        </view>

        <view v-else class="actions">
          <button class="sh-btn" open-type="share" :disabled="!shareable" @tap="trackShare('share_click', { channel: 'friend' })">分享给好友</button>
          <text class="share-note">分享不设奖励，也不解锁角色卡。</text>
          <view v-if="landing" class="sh-btn sh-btn--ghost" @tap="openLanding">进入这场戏</view>
          <view
            class="sh-btn sh-btn--ghost"
            :class="{ 'sh-btn--disabled': saving || !shareable }"
            @tap="savePoster"
          >
            {{ saving ? '生成中…' : '保存海报' }}
          </view>
          <view class="sh-btn sh-btn--ghost" :class="{ 'sh-btn--disabled': !shareable }" @tap="copyInvite">
            复制邀请文案
          </view>
        </view>
        <view class="foot-note">场次进度实时同步，同场玩家一起看到成局状态</view>
      </template>
    </template>
  </view>
</template>

<style lang="scss" scoped>
.nav-space {
  width: 64rpx;
}

.poster-skeleton {
  height: 550rpx;
  margin-top: 24rpx;
}

.poster {
  position: relative;
  width: 100%;
  aspect-ratio: 5 / 4;
  margin-top: 24rpx;
  border: 1rpx solid $m-line;
  border-radius: 28rpx;
  overflow: hidden;
  background:
    radial-gradient(120% 90% at 80% 0%, rgba(63, 209, 180, 0.3), transparent 60%),
    linear-gradient(140deg, #0a0e10 0%, #111a1c 55%, #1b2622 100%);
  animation: sh-rise 800ms $e-out both;
}

.poster__cover {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
}

.poster__shade {
  position: absolute;
  inset: 0;
  background: linear-gradient(180deg, rgba(6, 10, 11, 0.15) 0%, rgba(6, 10, 11, 0.82) 100%);
}

.poster__content {
  position: relative;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  height: 100%;
  padding: 30rpx;
  box-sizing: border-box;
}

.poster__brand {
  color: $m-gold;
  font-size: 20rpx;
  letter-spacing: 0.28em;
}

.poster__inviter {
  margin-top: 16rpx;
  color: $m-muted;
  font-size: 21rpx;
}

.poster__title {
  margin-top: 8rpx;
  color: $m-ink;
  font-family: 'Noto Serif CJK SC', 'Songti SC', serif;
  font-size: 46rpx;
  line-height: 1.3;
}

.poster__copy {
  margin-top: 10rpx;
  color: $m-ink2;
  font-size: 23rpx;
  line-height: 1.6;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.info-block {
  padding: 18rpx 20rpx;
  border: 1rpx solid $m-line;
  border-radius: 18rpx;
  background: rgba(10, 14, 16, 0.62);
}

.info-block__shop {
  color: $m-ink;
  font-size: 24rpx;
  font-weight: 650;
}

.info-block__when {
  margin-top: 4rpx;
  color: $m-muted;
  font-size: 20rpx;
}

.info-block__need {
  margin-top: 6rpx;
  color: $m-brand;
  font-size: 21rpx;
}

.info-block__note {
  margin-top: 8rpx;
  color: $m-faint;
  font-size: 17rpx;
  line-height: 1.5;
}

.tip {
  margin-top: 18rpx;
  color: $m-amber;
  font-size: 22rpx;
  text-align: center;
}

.tip--danger {
  color: $m-red;
}

.edit-card {
  margin-top: 22rpx;
  padding: 20rpx 22rpx;
  border: 1rpx solid $m-line;
  border-radius: 22rpx;
  background: $m-card;
}

.edit-card__head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
}

.edit-card__title {
  color: $m-ink2;
  font-size: 23rpx;
}

.edit-card__count {
  color: $m-faint;
  font-size: 19rpx;
}

.edit-card__input {
  margin-top: 10rpx;
  height: 76rpx;
  padding: 0 18rpx;
  border: 1rpx solid $m-line;
  border-radius: 16rpx;
  color: $m-ink;
  font-size: 24rpx;
}

.edit-card__hint {
  margin-top: 8rpx;
  color: $m-faint;
  font-size: 19rpx;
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

.error-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 16rpx;
  padding: 150rpx 24rpx;
}

.error-state__title {
  color: $m-ink;
  font-size: 28rpx;
  text-align: center;
  line-height: 1.6;
}

.error-state__btn {
  width: 240rpx;
}

.foot-note {
  margin-top: 20rpx;
  color: $m-faint;
  font-size: 20rpx;
  text-align: center;
}

.share-note {
  display: block;
  margin-top: 14rpx;
  text-align: center;
  font-size: 24rpx;
  line-height: 1.5;
  color: $i-ink-2;
}
</style>
