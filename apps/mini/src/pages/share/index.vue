<script setup lang="ts">
import { computed, ref } from 'vue';
import { onLoad } from '@dcloudio/uni-app';
import type { OrderDetail, ShareCardResult } from '@storyhouse/types';
import { api, ensureLogin } from '@/utils/api';
import { DEMO_MODE } from '@/utils/features';
import { buildPosterSvg, downloadPoster } from '@/utils/poster';
import { buildMockQr } from '@/utils/qr-mock';
import { dateLabel, timeOf } from '@/utils/format';

const slotId = ref('');
const orderId = ref('');
const share = ref<ShareCardResult | null>(null);
const fallback = ref<{ title: string; copy: string } | null>(null);
const loading = ref(true);
const saving = ref(false);
const error = ref('');
const motionOn = ref(uni.getStorageSync('sh_motion') !== 'off');
const rootClass = computed(() => (motionOn.value ? 'sh-page' : 'sh-page reduce-motion'));

const title = computed(() => share.value?.title ?? fallback.value?.title ?? '一起来开场');
const copy = computed(() => share.value?.copy ?? fallback.value?.copy ?? '这场戏还差几个人，一起来？');
const shareNo = computed(() => share.value?.shareNo ?? share.value?.shareId ?? slotId.value);
const shareUrl = computed(
  () => share.value?.shareUrl ?? `/pages/slots/index?slotId=${slotId.value}&shareNo=${shareNo.value}`,
);
const qrMatrix = computed(() => buildMockQr(`${shareUrl.value}`));
const imageUrl = computed(() => share.value?.imageUrl ?? '');
let visitTracked = false;

/** 分享打开归因：写 share_visit，并累加分享卡打开/访问计数 */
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

async function loadFallback(): Promise<void> {
  if (!orderId.value) {
    fallback.value = { title: '一起来开场', copy: '这场戏还差几个人，一起来？' };
    return;
  }
  try {
    const res = await api.getOrder(orderId.value);
    const detail: OrderDetail = res.data;
    const when = `${dateLabel(detail.order.slotStartAt ?? detail.slot?.startAt)} ${timeOf(detail.order.slotStartAt ?? detail.slot?.startAt)}`;
    const need = detail.slot
      ? Math.max(0, detail.slot.minPlayers - detail.slot.soldSeats)
      : 0;
    fallback.value = {
      title: need > 0 ? `还差 ${need} 人成局` : '已成局，等你入场',
      copy: `${detail.order.themeName ?? detail.slot?.themeName ?? '本场主题'} · ${when}，一起来？`,
    };
  } catch {
    fallback.value = { title: '一起来开场', copy: '这场戏还差几个人，一起来？' };
  }
}

async function load(): Promise<void> {
  if (!slotId.value) {
    error.value = '缺少场次信息，无法生成分享卡';
    loading.value = false;
    return;
  }
  loading.value = true;
  try {
    await ensureLogin();
    const [res] = await Promise.all([
      api.aiShareCard({ slotId: slotId.value, nickname: '小满' }),
      new Promise((resolve) => setTimeout(resolve, 800)),
    ]);
    share.value = res.data.result;
    void trackVisit(shareNo.value);
  } catch {
    // AI-03 失败不阻断分享：回落模板文案，图片区用渐变占位
    error.value = 'AI 文案生成失败，已使用模板文案';
    await loadFallback();
  } finally {
    loading.value = false;
  }
}

function savePoster(): void {
  saving.value = true;
  try {
    const svg = buildPosterSvg({
      title: title.value,
      copy: copy.value,
      shareNo: shareNo.value,
      footer: '扫码一起开场',
      demo: DEMO_MODE,
    });
    const downloaded = downloadPoster(svg, `storyhouse-${shareNo.value}.svg`);
    uni.showToast({
      title: downloaded ? (DEMO_MODE ? '海报已下载（演示文件）' : '海报已下载') : '请长按海报保存到相册',
      icon: 'none',
    });
  } finally {
    saving.value = false;
  }
}

function copyText(): void {
  uni.setClipboardData({
    data: `${title.value}\n${copy.value}\n${shareUrl.value}`,
    success: () => uni.showToast({ title: '邀请文案已复制', icon: 'success' }),
    fail: () => uni.showToast({ title: '复制失败，请手动选择', icon: 'none' }),
  });
}

onLoad((options) => {
  slotId.value = String(options?.slotId ?? '');
  orderId.value = String(options?.orderId ?? '');
  if (options?.shareNo) {
    void trackVisit(String(options.shareNo));
  }
  void load();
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
      <view class="poster" :class="{ 'poster--fallback': !imageUrl }">
        <image v-if="imageUrl" class="poster__bg" :src="imageUrl" mode="aspectFill" />
        <view class="poster__shade" />
        <view class="poster__content">
          <view class="poster__brand">戏舍 · STORYHOUSE</view>
          <view class="poster__title">{{ title }}</view>
          <view class="poster__copy">{{ copy }}</view>
          <view class="poster__foot">
            <view class="qr">
              <view v-for="(row, y) in qrMatrix" :key="y" class="qr__row">
                <view
                  v-for="(cell, x) in row"
                  :key="x"
                  class="qr__cell"
                  :class="{ 'qr__cell--on': cell }"
                />
              </view>
            </view>
            <view class="poster__hint">
              <view class="poster__hint-title">扫码一起开场</view>
              <view v-if="DEMO_MODE" class="poster__hint-sub">演示二维码 · 分享卡 5:4</view>
              <view class="poster__hint-sub">AI 生成文案，可编辑后分享</view>
            </view>
          </view>
        </view>
      </view>

      <view v-if="error" class="tip">{{ error }}</view>

      <view class="actions">
        <view class="sh-btn" :class="{ 'sh-btn--disabled': saving }" @tap="savePoster">
          {{ saving ? '生成中…' : '保存海报' }}
        </view>
        <view class="sh-btn sh-btn--ghost" @tap="copyText">复制邀请文案</view>
      </view>
      <view class="foot-note">
        {{ DEMO_MODE ? 'H5 演示可直接下载海报文件；小程序端请长按图片保存，未接入微信转发' : '小程序端请长按图片保存到相册' }}
      </view>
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

.poster__bg {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  opacity: 0.9;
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

.poster__title {
  margin-top: 16rpx;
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
}

.poster__foot {
  display: flex;
  align-items: flex-end;
  gap: 22rpx;
}

.qr {
  width: 152rpx;
  padding: 10rpx;
  border-radius: 12rpx;
  background: #f4f8f6;
  animation: sh-rise 500ms $e-out both;
  animation-delay: 550ms;
}

.qr__row {
  display: flex;
}

.qr__cell {
  width: 6rpx;
  height: 6rpx;
  background: #f4f8f6;
}

.qr__cell--on {
  background: #0a0e10;
}

.poster__hint {
  flex: 1;
  padding-bottom: 6rpx;
}

.poster__hint-title {
  color: $m-ink;
  font-size: 24rpx;
  font-weight: 650;
}

.poster__hint-sub {
  margin-top: 4rpx;
  color: $m-muted;
  font-size: 19rpx;
}

.tip {
  margin-top: 18rpx;
  color: $m-amber;
  font-size: 22rpx;
  text-align: center;
}

.actions {
  display: flex;
  flex-direction: column;
  gap: 18rpx;
  margin-top: 32rpx;
}

.foot-note {
  margin-top: 20rpx;
  color: $m-faint;
  font-size: 20rpx;
  text-align: center;
}
</style>
