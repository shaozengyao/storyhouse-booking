<script setup lang="ts">
import { computed, ref } from 'vue';
import { onLoad } from '@dcloudio/uni-app';
import type { AiResult, TryonResult } from '@storyhouse/types';
import { api, ensureLogin } from '@/utils/api';
import { DEMO_MODE } from '@/utils/features';
import { money } from '@/utils/format';

const themeId = ref('1');
const shopId = ref('');
const slotId = ref('');
const roles = ['主角', '侦探', '记者', '神秘客'];
const styles = ['电影感', '民国胶片', '冷调悬疑'];
const role = ref(roles[0]);
const style = ref(styles[0]);
const authorized = ref(false);
const loading = ref(false);
const error = ref('');
const result = ref<AiResult<TryonResult> | null>(null);
const gate = ref<'loading' | 'enabled' | 'disabled'>('loading');
const motionOn = ref(uni.getStorageSync('sh_motion') !== 'off');
const rootClass = computed(() => (motionOn.value ? 'sh-page' : 'sh-page reduce-motion'));

function goBack(): void {
  uni.navigateBack({ fail: () => uni.switchTab({ url: '/pages/home/index' }) });
}

async function generate(): Promise<void> {
  if (!authorized.value) {
    uni.showToast({ title: '请先勾选照片授权', icon: 'none' });
    return;
  }
  loading.value = true;
  error.value = '';
  result.value = null;
  try {
    await ensureLogin();
    // 加载与转场实现点：骨架至少停留 1.2s，避免闪屏（design-spec §7.4.2）
    const [res] = await Promise.all([
      api.aiTryon({ themeId: themeId.value, role: role.value, style: style.value, authorized: true }),
      new Promise((resolve) => setTimeout(resolve, 1200)),
    ]);
    result.value = res.data;
  } catch (err) {
    error.value = (err as Error).message;
  } finally {
    loading.value = false;
  }
}

function saveHint(): void {
  uni.showToast({
    title: '长按图片保存',
    icon: 'none',
  });
}

function orderHint(): void {
  if (slotId.value) {
    uni.navigateTo({ url: `/pages/slots/index?themeId=${themeId.value}` });
  } else {
    uni.switchTab({ url: '/pages/home/index' });
  }
}

onLoad(async (options) => {
  if (options?.themeId) themeId.value = String(options.themeId);
  if (options?.slotId) slotId.value = String(options.slotId);
  try {
    const themeRes = await api.getTheme(themeId.value);
    shopId.value = themeRes.data.shopId;
  } catch {
    shopId.value = '';
  }
  try {
    // 门店/主题级开关：必须携带 shopId；关闭或读取失败都不渲染本页内容
    const flags = await api.aiFeatureFlags({
      shopId: shopId.value || undefined,
      themeId: themeId.value,
    });
    gate.value = flags.data.entries?.tryon ? 'enabled' : 'disabled';
  } catch {
    gate.value = 'disabled';
    uni.showToast({ title: 'AI 定妆照暂不可用', icon: 'none' });
  }
  if (gate.value === 'disabled') {
    // 关闭态直接回首页，不展示介绍页 / 灰块 / 空白
    uni.switchTab({ url: '/pages/home/index' });
  }
});
</script>

<template>
  <view :class="rootClass">
    <view class="sh-nav">
      <view class="sh-nav__back" @tap="goBack">‹</view>
      <view class="sh-nav__title">AI 定妆照</view>
      <view class="nav-space" />
    </view>

    <template v-if="gate === 'enabled'">
    <view class="intro enter">
      <view class="intro__pill">试点</view>
      <view class="intro__title">先看看你在这部戏里的样子</view>
      <view class="intro__sub">选择角色与风格，生成 2 张专属定妆照。AI 服务失败不影响正常下单。</view>
    </view>

    <template>
      <view class="section">
        <view class="section__title">角色</view>
        <view class="chips">
          <view v-for="item in roles" :key="item" class="chip" :class="{ 'chip--on': role === item }" @tap="role = item">{{ item }}</view>
        </view>
      </view>

      <view class="section">
        <view class="section__title">风格</view>
        <view class="chips">
          <view v-for="item in styles" :key="item" class="chip" :class="{ 'chip--on': style === item }" @tap="style = item">{{ item }}</view>
        </view>
      </view>

      <view class="auth" :class="{ 'auth--on': authorized }" @tap="authorized = !authorized">
        <view class="auth__box">{{ authorized ? '✓' : '' }}</view>
        <view class="auth__text">同意使用我的照片生成本次图像；照片仅用于本次生成，不用于模型训练</view>
      </view>

      <view v-if="loading" class="result">
        <view class="loading">
          <view class="loading__pulse" />
          <view class="loading__text">正在读剧本、打光、上妆…</view>
          <view class="loading__sub sh-mono">通常 8–15 秒</view>
        </view>
        <view class="result__grid">
          <view v-for="i in 2" :key="i" class="photo skeleton" />
        </view>
      </view>

      <view v-else-if="result" class="result">
        <view class="result__head">
          <text class="result__title">{{ result.result.roleName }} · {{ result.result.style }}</text>
          <text class="result__badge">AI 生成</text>
        </view>
        <view class="result__grid">
          <view v-for="(image, index) in result.result.images" :key="index" class="photo" @tap="saveHint">
            <image :src="image.url" mode="aspectFill" class="photo__img" />
            <view class="photo__tag">AI 生成 · {{ image.watermark }}</view>
          </view>
        </view>
        <view v-if="DEMO_MODE" class="result__meta sh-mono">
          {{ result.provider }} · {{ result.model }} · {{ result.usage.latencyMs }}ms · 成本 {{ money(result.cost) }}
        </view>
        <view class="result__actions">
          <view class="sh-btn sh-btn--ghost" @tap="generate">再生成一组</view>
          <view class="sh-btn" @tap="orderHint">去看场次</view>
        </view>
      </view>

      <view v-else-if="error" class="error">
        {{ error }}
        <view class="sh-btn sh-btn--ghost retry" @tap="generate">重试</view>
      </view>

      <view v-else class="placeholder">
        <view class="placeholder__frame">
          <view class="placeholder__mark">S</view>
          <view class="placeholder__text">你的定妆照会出现在这里</view>
        </view>
      </view>

      <view v-if="!result && !loading" class="sh-bottom-bar">
        <view class="sh-btn flex1" :class="{ 'sh-btn--disabled': !authorized }" @tap="generate">生成我的定妆照</view>
      </view>
    </template>
    </template>
  </view>
</template>

<style lang="scss" scoped>
.nav-space {
  width: 64rpx;
}

.intro {
  margin-top: 20rpx;
}

.intro__pill {
  display: inline-flex;
  padding: 2rpx 12rpx;
  border: 1rpx solid $m-goldline;
  border-radius: 999rpx;
  color: $m-gold;
  font-size: 20rpx;
}

.intro__title {
  margin-top: 10rpx;
  color: $m-ink;
  font-family: 'Noto Serif CJK SC', 'Songti SC', serif;
  font-size: 46rpx;
  line-height: 1.3;
}

.intro__sub {
  margin-top: 10rpx;
  color: $m-muted;
  font-size: 23rpx;
}

.section {
  margin-top: 32rpx;
}

.section__title {
  color: $m-ink;
  font-size: 27rpx;
  font-weight: 650;
  margin-bottom: 14rpx;
}

.chips {
  display: flex;
  flex-wrap: wrap;
  gap: 12rpx;
}

.chip {
  padding: 12rpx 24rpx;
  border: 1rpx solid $m-line;
  border-radius: 999rpx;
  background: $m-card;
  color: $m-muted;
  font-size: 23rpx;
}

.chip--on {
  border-color: $m-goldline;
  background: $m-gold-bg;
  color: $m-gold;
}

.auth {
  margin-top: 30rpx;
  display: flex;
  gap: 14rpx;
  padding: 18rpx;
  border: 1rpx solid $m-line;
  border-radius: 20rpx;
  background: $m-card-2;
}

.auth--on {
  border-color: $m-brandline;
  background: $m-tint;
}

.auth__box {
  width: 40rpx;
  height: 40rpx;
  border-radius: 10rpx;
  border: 1rpx solid $m-line;
  background: $m-card;
  color: $m-on-brand;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 24rpx;
}

.auth--on .auth__box {
  background: $m-brand;
  border-color: $m-brand;
}

.auth__text {
  flex: 1;
  color: $m-muted;
  font-size: 21rpx;
  line-height: 1.6;
}

.result {
  margin-top: 30rpx;
}

.result__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 14rpx;
}

.result__title {
  color: $m-ink;
  font-size: 28rpx;
  font-weight: 650;
}

.result__badge {
  padding: 4rpx 12rpx;
  border: 1rpx solid $m-goldline;
  border-radius: 999rpx;
  color: $m-gold;
  font-size: 18rpx;
}

.result__grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 14rpx;
}

.photo {
  position: relative;
  height: 420rpx;
  border-radius: 22rpx;
  overflow: hidden;
  border: 1rpx solid $m-line;
  background: $m-card;
}

.photo__img {
  width: 100%;
  height: 100%;
}

.photo__tag {
  position: absolute;
  left: 12rpx;
  bottom: 12rpx;
  padding: 4rpx 10rpx;
  border-radius: 8rpx;
  background: rgba(3, 6, 7, 0.7);
  color: $m-gold;
  font-size: 16rpx;
}

.result__meta {
  margin-top: 12rpx;
  color: $m-faint;
  font-size: 18rpx;
}

.result__actions {
  margin-top: 22rpx;
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 14rpx;
}

.loading {
  padding: 38rpx 0;
  text-align: center;
}

.loading__pulse {
  width: 120rpx;
  height: 120rpx;
  margin: 0 auto 20rpx;
  border-radius: 50%;
  background: radial-gradient(circle, rgba(217, 182, 120, 0.55), transparent 68%);
  animation: sh-fade-in 900ms ease-in-out infinite alternate;
}

.loading__text {
  color: $m-ink;
  font-size: 27rpx;
}

.loading__sub {
  margin-top: 6rpx;
  color: $m-faint;
  font-size: 19rpx;
}

.placeholder {
  margin-top: 32rpx;
}

.placeholder__frame {
  height: 520rpx;
  border: 1rpx dashed $m-line;
  border-radius: 28rpx;
  background: linear-gradient(150deg, #131c1d, #0b1113);
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 18rpx;
}

.placeholder__mark {
  width: 96rpx;
  height: 96rpx;
  border-radius: 26rpx;
  border: 1rpx solid $m-goldline;
  color: $m-gold;
  font-family: 'Noto Serif CJK SC', serif;
  font-size: 46rpx;
  display: flex;
  align-items: center;
  justify-content: center;
}

.placeholder__text {
  color: $m-faint;
  font-size: 22rpx;
}

.error {
  margin-top: 30rpx;
  padding: 24rpx;
  border: 1rpx solid $m-redline;
  border-radius: 20rpx;
  background: $m-red-bg;
  color: $m-red;
  font-size: 23rpx;
}

.retry {
  margin-top: 16rpx;
}

.flex1 {
  flex: 1;
}
</style>
