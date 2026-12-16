<script setup lang="ts">
import { computed, ref } from 'vue';
import { onLoad } from '@dcloudio/uni-app';

const themeId = ref('1');
const motionOn = ref(uni.getStorageSync('sh_motion') !== 'off');
const rootClass = computed(() => (motionOn.value ? 'sh-page' : 'sh-page reduce-motion'));

function goBack(): void {
  uni.navigateBack({ fail: () => uni.switchTab({ url: '/pages/home/index' }) });
}

function goSlots(): void {
  uni.navigateTo({ url: `/pages/slots/index?themeId=${themeId.value}` });
}

onLoad((options) => {
  if (options?.themeId) themeId.value = String(options.themeId);
});
</script>

<template>
  <view :class="rootClass">
    <view class="sh-nav">
      <view class="sh-nav__back" @tap="goBack">‹</view>
      <view class="sh-nav__title">角色试装</view>
      <view class="nav-space" />
    </view>

    <view class="intro enter">
      <view class="intro__pill">即将上线</view>
      <view class="intro__title">试装能力还在打磨中</view>
      <view class="intro__sub">
        当前仅提供无脸模板示意，暂不支持真人照片；我们不会收集、上传或保存任何人脸信息。
      </view>
    </view>

    <view class="preview enter" style="animation-delay: 60ms">
      <view class="preview__frame">
        <view class="preview__head" />
        <view class="preview__body" />
        <view class="preview__tag sh-mono">NO-FACE TEMPLATE</view>
      </view>
      <view class="preview__caption">无脸模板示意 · 不代表最终生成效果</view>
    </view>

    <view class="note">
      该功能仍在开发中，不影响浏览、选场与下单；开放后会在此页说明可用范围。
    </view>

    <view class="sh-bottom-bar">
      <view class="sh-btn flex1" @tap="goSlots">去看场次</view>
    </view>
  </view>
</template>

<style lang="scss" scoped>
.nav-space {
  width: 64rpx;
}

.intro {
  margin-top: 24rpx;
}

.intro__pill {
  display: inline-flex;
  padding: 2rpx 14rpx;
  border: 1rpx solid $m-line;
  border-radius: 999rpx;
  color: $m-muted;
  font-size: 20rpx;
}

.intro__title {
  margin-top: 12rpx;
  color: $m-ink;
  font-family: 'Noto Serif CJK SC', 'Songti SC', serif;
  font-size: 46rpx;
  line-height: 1.3;
}

.intro__sub {
  margin-top: 12rpx;
  color: $m-muted;
  font-size: 24rpx;
  line-height: 1.7;
}

.preview {
  margin-top: 32rpx;
}

.preview__frame {
  position: relative;
  height: 440rpx;
  border: 1rpx dashed $m-line;
  border-radius: 28rpx;
  background: linear-gradient(150deg, #131c1d, #0b1113);
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
}

.preview__head {
  width: 96rpx;
  height: 96rpx;
  border-radius: 50%;
  border: 2rpx solid $m-line;
  background: rgba(255, 255, 255, 0.03);
}

.preview__body {
  position: absolute;
  bottom: 48rpx;
  width: 220rpx;
  height: 140rpx;
  border: 2rpx solid $m-line;
  border-bottom: none;
  border-radius: 110rpx 110rpx 0 0;
  background: rgba(255, 255, 255, 0.03);
}

.preview__tag {
  position: absolute;
  top: 24rpx;
  right: 24rpx;
  color: $m-faint;
  font-size: 18rpx;
  letter-spacing: 0.12em;
}

.preview__caption {
  margin-top: 12rpx;
  color: $m-faint;
  font-size: 20rpx;
  text-align: center;
}

.note {
  margin-top: 28rpx;
  padding: 18rpx 20rpx;
  border: 1rpx solid $m-line;
  border-radius: 18rpx;
  background: $m-card;
  color: $m-muted;
  font-size: 22rpx;
  line-height: 1.7;
}

.flex1 {
  flex: 1;
}
</style>
