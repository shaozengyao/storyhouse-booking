<script setup lang="ts">
import { onLaunch } from '@dcloudio/uni-app';

onLaunch(() => {
  // 全局只保留“动效开关”，关闭后页面信息与操作不变（design-system §7.4）
  const motion = uni.getStorageSync('sh_motion');
  if (motion === '') {
    uni.setStorageSync('sh_motion', 'on');
  }
});
</script>

<style lang="scss">
@import '@storyhouse/design-tokens/tokens.scss';
@import './styles/theme.scss';
@import './styles/animations.scss';

page {
  background: $sh-bg;
  color: $sh-ink-2;
  font-family: -apple-system, BlinkMacSystemFont, 'PingFang SC', 'Noto Sans CJK SC', sans-serif;
  font-size: 28rpx;
  line-height: 1.6;
  -webkit-font-smoothing: antialiased;
}
</style>
