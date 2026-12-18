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
const rootClass = computed(() => {
  const classes = ['sh-page'];
  if (!motionOn.value) classes.push('reduce-motion');
  // 落地/分享卡数据就绪后再播入场，避免空壳动画
  if (!loading.value) classes.push('ix-page-ready');
  return classes.join(' ');
});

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
/** 三个主题各一句可填空主张：切换只改本地状态，海报与复制文案跟随 */
const CLAIM_TABS = [
  { key: 'fog', label: '雾港·立场', claim: '我不是凶手，因为' },
  { key: 'republic', label: '民国·画面', claim: '那天晚上，我看见' },
  { key: 'stardust', label: '星尘·故事', claim: '如果能留下一段记忆，我会选' },
];
const activeClaim = ref(0);
const claimText = computed(() => `${CLAIM_TABS[activeClaim.value].claim}____`);
const roomName = computed(() => landing.value?.slot.roomName ?? '');
/** 人数：已拼 / 满员（落地数据只有 soldSeats + remainingSeats） */
const seatText = computed(() => {
  const slot = landing.value?.slot;
  if (!slot) return '';
  const total = Number(slot.soldSeats ?? 0) + Number(slot.remainingSeats ?? 0);
  return total > 0 ? `${slot.soldSeats}/${total} 人` : '';
});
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
    data: `${claimText.value}\n${title.value}\n${copyText.value}${whenText.value ? `\n${whenText.value}` : ''}${needText.value ? `\n${needText.value}` : ''}`,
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
        <view class="claims">
          <view class="claims__tabs">
            <view
              v-for="(tab, index) in CLAIM_TABS"
              :key="tab.key"
              class="claims__tab"
              :class="{ 'claims__tab--on': index === activeClaim }"
              @tap="activeClaim = index"
            >
              {{ tab.label }}
            </view>
          </view>
        </view>

        <view class="poster">
          <view class="poster__head">
            <text class="poster__brand" data-micro-label>戏舍 · STORYHOUSE</text>
            <text class="poster__inviter">{{ isReceiver ? inviterName : nickname }} 邀请你</text>
            <text v-if="needText" class="poster__need">{{ needText }}</text>
          </view>
          <view class="poster__claim">{{ claimText }}</view>
          <view class="poster__blank" />
          <image
            v-if="coverUrl && !coverFailed"
            class="poster__still"
            :src="coverUrl"
            mode="aspectFill"
            @error="coverFailed = true"
          />
          <view class="poster__meta">
            <view v-if="whenText" class="poster__row">
              <text class="poster__k">时间</text>
              <text class="poster__v sh-mono">{{ whenText }}</text>
            </view>
            <view v-if="roomName" class="poster__row">
              <text class="poster__k">厅</text>
              <text class="poster__v">{{ roomName }}</text>
            </view>
            <view v-if="seatText" class="poster__row">
              <text class="poster__k">人数</text>
              <text class="poster__v">{{ seatText }}</text>
            </view>
          </view>
          <view class="poster__admit">
            <text class="poster__admit-text">ADMIT ONE</text>
            <text v-if="shopName" class="poster__shop">{{ shopName }}</text>
          </view>
        </view>

        <view v-if="!shareable" class="tip tip--danger">本场已取消，邀请已结束</view>
        <view v-else-if="aiFailed" class="tip">已换成推荐文案，可直接编辑后分享</view>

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
          <view
            v-if="landing"
            class="sh-btn"
            :class="{ 'sh-btn--disabled': !shareable }"
            hover-class="ix-btn--pressed"
            @tap="openLanding"
          >
            加入这场{{ whenText ? ` ${timeOf(landing.slot.startAt)}` : '' }}{{ needText ? ` · ${needText}` : '' }}
          </view>
          <view class="sh-btn sh-btn--ghost" hover-class="ix-btn--pressed" @tap="openThemeOnly">先看主题</view>
          <text class="share-note">邀请来自 {{ inviterName }}；角色卡在核销后发放，与分享无关。</text>
        </view>

        <view v-else class="actions">
          <view
            class="ix-btn ix-btn--ghost"
            :class="{ 'ix-btn--disabled': saving || !shareable }"
            hover-class="ix-btn--pressed"
            @tap="savePoster"
          >
            {{ saving ? '生成中…' : '保存海报' }}
          </view>
          <button
            class="ix-btn ix-btn--gold"
            hover-class="ix-btn--pressed"
            open-type="share"
            :disabled="!shareable"
            @tap="trackShare('share_click', { channel: 'friend' })"
          >
            分享给好友
          </button>
          <view class="actions__links">
            <text class="actions__link" @tap="copyInvite">复制邀请文案</text>
            <text v-if="landing" class="actions__link" @tap="openLanding">进入这场戏 ›</text>
          </view>
          <text class="share-note">分享不设奖励，也不解锁角色卡。</text>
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
  height: 800rpx;
  margin-top: 20rpx;
}

/* 主题主张 tab：切换只改本地状态，海报与文案跟随 */
.claims {
  margin-top: 20rpx;
}

.claims__tabs {
  display: flex;
  gap: 8rpx;
}

.claims__tab {
  flex: 1;
  min-width: 0;
  height: 68rpx;
  display: flex;
  align-items: center;
  justify-content: center;
  border: 1rpx solid $i-line-soft;
  border-radius: 4rpx;
  color: $i-muted;
  font-size: $i-fs-note;
  white-space: nowrap;
}

.claims__tab--on {
  border-color: rgba(230, 180, 92, 0.45);
  background: rgba(230, 180, 92, 0.1);
  color: $i-gold;
}

/* 海报：主张句 32px + 留白 + 剧照（有图才显示）+ 日期/厅/人数 + ADMIT ONE */
.poster {
  position: relative;
  display: flex;
  flex-direction: column;
  margin-top: 20rpx;
  padding: 28rpx;
  min-height: 800rpx;
  border: 1rpx solid rgba(230, 180, 92, 0.24);
  border-radius: 6rpx;
  background:
    radial-gradient(120% 80% at 82% 0%, rgba(230, 180, 92, 0.12), transparent 58%),
    linear-gradient(155deg, #101c18, #080e0c 60%, #14100b);
  overflow: hidden;
  animation: sh-rise 600ms $e-out both;
}

.poster__head {
  display: flex;
  flex-direction: column;
  gap: 6rpx;
}

/* 纯装饰英文微标签 */
.poster__brand {
  color: $i-gold;
  font-size: $i-fs-label;
  letter-spacing: 0.24em;
}

.poster__inviter {
  color: $i-ink-2;
  font-size: $i-fs-receiver;
}

.poster__need {
  color: $i-gold;
  font-size: $i-fs-receiver-note;
}

.poster__claim {
  margin-top: 26rpx;
  color: $i-ink;
  font-family: $i-serif;
  font-size: 32px;
  font-weight: 700;
  line-height: 1.34;
  letter-spacing: 0.02em;
}

.poster__blank {
  flex: 1 1 auto;
  min-height: 40rpx;
}

.poster__still {
  width: 100%;
  height: 300rpx;
  border-radius: 4rpx;
  border: 1rpx solid rgba(244, 237, 224, 0.12);
}

.poster__meta {
  margin-top: 18rpx;
  display: flex;
  flex-direction: column;
  gap: 6rpx;
}

.poster__row {
  display: flex;
  align-items: baseline;
  gap: 12rpx;
}

.poster__k {
  flex: none;
  width: 56rpx;
  color: $i-faint;
  font-size: $i-fs-receiver-note;
  letter-spacing: 0.08em;
}

.poster__v {
  flex: 1;
  min-width: 0;
  color: $i-ink-2;
  font-size: $i-fs-receiver;
}

.poster__admit {
  margin-top: 20rpx;
  padding-top: 14rpx;
  border-top: 1rpx dashed rgba(244, 237, 224, 0.18);
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12rpx;
}

.poster__admit-text {
  flex: none;
  color: $i-gold;
  font-family: $i-mono;
  font-size: $i-fs-note;
  letter-spacing: 0.3em;
}

.poster__shop {
  flex: 1;
  min-width: 0;
  text-align: right;
  color: $i-muted;
  font-size: $i-fs-note;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.tip {
  margin-top: 18rpx;
  color: $m-amber;
  font-size: $i-fs-note;
  text-align: center;
}

.tip--danger {
  color: $m-red;
}

.edit-card {
  margin-top: 22rpx;
  padding: 20rpx 22rpx;
  border: 1rpx solid $m-line;
  border-radius: 6rpx;
  background: $m-card;
}

.edit-card__head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
}

.edit-card__title {
  color: $m-ink2;
  font-size: $i-fs-note;
}

.edit-card__count {
  color: $m-faint;
  font-size: $i-fs-note;
}

.edit-card__input {
  margin-top: 10rpx;
  height: 76rpx;
  padding: 0 18rpx;
  border: 1rpx solid $m-line;
  border-radius: 4rpx;
  color: $m-ink;
  font-size: $i-fs-body;
}

.edit-card__hint {
  margin-top: 8rpx;
  color: $m-faint;
  font-size: $i-fs-note;
}

.actions {
  display: flex;
  flex-direction: column;
  gap: 16rpx;
  margin-top: 28rpx;
}

.actions .ix-btn {
  font-size: 15px;
}

@media (max-width: 340px) {
  .actions .ix-btn {
    font-size: 13px;
  }
}

.actions__links {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16rpx;
  padding: 2rpx 4rpx;
}

.actions__link {
  color: $i-ink-2;
  font-size: $i-fs-body;
  padding: 10rpx 0;
}

button.ix-btn {
  width: 100%;
  margin: 0;
  line-height: normal;
}

button.ix-btn::after {
  border: 0;
}

button.ix-btn--gold[disabled] {
  background: #22302b;
  color: $i-faint;
  box-shadow: none;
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
  font-size: 14px;
  text-align: center;
  line-height: 1.6;
}

.error-state__btn {
  width: 240rpx;
}

.foot-note {
  margin-top: 20rpx;
  color: $m-faint;
  font-size: $i-fs-note;
  text-align: center;
}

.share-note {
  display: block;
  margin-top: 14rpx;
  text-align: center;
  font-size: $i-fs-receiver-note;
  line-height: 1.5;
  color: $i-ink-2;
}
</style>
