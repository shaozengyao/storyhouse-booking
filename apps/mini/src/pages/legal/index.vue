<script setup lang="ts">
import { computed, ref } from 'vue';
import { onLoad } from '@dcloudio/uni-app';
import { api, ensureLogin } from '@/utils/api';

// TODO(Q-11)：以下三段为产品起草稿（v0.9），上线前由法务替换全文并核定版本号与生效日期。
const POLICY_VERSION = '0.9';
const EFFECTIVE_DATE = '2026-12-16';

const sections = [
  {
    key: 'terms',
    title: '用户协议',
    version: POLICY_VERSION,
    body: [
      '本协议是你与戏舍（下称“我们”）就小程序预约、拼场、包场与到店体验服务达成的约定。',
      '你在下单前需确认已阅读并同意本协议、隐私政策与退款规则；勾选即视为同意。',
      '请如实填写联系人信息，因信息错误导致无法入场或退款失败的，由你自行承担相应后果。',
    ],
  },
  {
    key: 'privacy',
    title: '隐私政策',
    version: POLICY_VERSION,
    body: [
      '我们仅在下单时获取手机号，用于订单通知、到店核销与售后联系。',
      '定位仅用于到店核销的到场校验，不用于轨迹记录；拒绝授权不影响浏览与下单。',
      '我们不会将你的手机号用于与本次服务无关的营销推送；可在「我的 › 协议与隐私」查看全文。',
    ],
  },
  {
    key: 'refund',
    title: '退款规则',
    version: POLICY_VERSION,
    body: [
      '开场前 24 小时取消：全额原路退款。',
      '开场前 24 小时内取消：以门店排期与当日成本为准，可协商改期或部分退款。',
      '拼场未达最低人数：系统自动取消并全额原路退款，通常 1–3 个工作日到账。',
    ],
  },
] as const;

const showSummary = ref(false);
const submitting = ref(false);
const motionOn = ref(uni.getStorageSync('sh_motion') !== 'off');
const rootClass = computed(() => (motionOn.value ? 'sh-page' : 'sh-page reduce-motion'));
const summaryKey = `sh_privacy_summary_${POLICY_VERSION}`;

function goBack(): void {
  uni.navigateBack({ fail: () => uni.switchTab({ url: '/pages/profile/index' }) });
}

/** 首次进入展示隐私摘要；拒绝不影响浏览（AC-B25-3-17） */
async function answer(granted: boolean): Promise<void> {
  if (submitting.value) {
    return;
  }
  submitting.value = true;
  uni.setStorageSync(summaryKey, granted ? 'granted' : 'denied');
  showSummary.value = false;
  try {
    await ensureLogin();
    await api.recordConsent({
      consentType: 'PRIVACY',
      version: POLICY_VERSION,
      granted,
      scene: 'legal_page',
    });
  } catch {
    // 未登录或落库失败不回滚本地选择，避免阻断浏览
  } finally {
    submitting.value = false;
    uni.showToast({ title: granted ? '已同意隐私摘要' : '已拒绝，仍可继续浏览', icon: 'none' });
  }
}

onLoad(() => {
  if (!uni.getStorageSync(summaryKey)) {
    showSummary.value = true;
  }
});
</script>

<template>
  <view :class="rootClass">
    <view class="sh-nav">
      <view class="sh-nav__back" @tap="goBack">‹</view>
      <view class="sh-nav__title">协议与隐私</view>
      <view class="nav-space" />
    </view>

    <view v-for="section in sections" :key="section.key" class="section">
      <view class="section__head">
        <text class="section__title">{{ section.title }}</text>
        <text class="section__meta sh-mono">v{{ section.version }} · {{ EFFECTIVE_DATE }}</text>
      </view>
      <view class="card">
        <view v-for="(line, index) in section.body" :key="index" class="para">{{ line }}</view>
      </view>
    </view>

    <view class="foot-note">
      以上为当前版本（v{{ POLICY_VERSION }}）。版本更新后会在首次进入时再次提示。
    </view>

    <view v-if="showSummary" class="mask">
      <view class="sheet">
        <view class="sheet__title">隐私摘要</view>
        <view class="sheet__body">
          我们仅在下单时获取手机号；定位仅用于到店核销；可在「我的 › 协议与隐私」查看全文。
        </view>
        <view class="sheet__actions">
          <view class="sh-btn sh-btn--ghost flex1" @tap="answer(false)">拒绝</view>
          <view class="sh-btn flex1" @tap="answer(true)">同意</view>
        </view>
        <view class="sheet__tip">拒绝不影响浏览与下单，仅不记录授权留痕。</view>
      </view>
    </view>
  </view>
</template>

<style lang="scss" scoped>
.nav-space {
  width: 64rpx;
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

.section__meta {
  color: $m-faint;
  font-size: 19rpx;
}

.card {
  padding: 24rpx;
  border: 1rpx solid $m-line;
  border-radius: 24rpx;
  background: $m-card;
}

.para {
  color: $m-muted;
  font-size: 23rpx;
  line-height: 1.8;
}

.para + .para {
  margin-top: 14rpx;
}

.foot-note {
  margin-top: 28rpx;
  color: $m-faint;
  font-size: 20rpx;
  line-height: 1.7;
}

.mask {
  position: fixed;
  inset: 0;
  z-index: 30;
  background: rgba(4, 7, 8, 0.72);
  display: flex;
  align-items: flex-end;
}

.sheet {
  width: 100%;
  padding: 32rpx 32rpx calc(32rpx + env(safe-area-inset-bottom));
  border-radius: 32rpx 32rpx 0 0;
  background: $m-panel;
  border-top: 1rpx solid $m-line;
  animation: sh-rise 320ms $e-out both;
}

.sheet__title {
  color: $m-ink;
  font-size: 32rpx;
  font-weight: 650;
}

.sheet__body {
  margin-top: 12rpx;
  color: $m-ink2;
  font-size: 24rpx;
  line-height: 1.7;
}

.sheet__actions {
  display: flex;
  gap: 18rpx;
  margin-top: 26rpx;
}

.sheet__tip {
  margin-top: 14rpx;
  color: $m-faint;
  font-size: 20rpx;
  text-align: center;
}

.flex1 {
  flex: 1;
}
</style>
