<script setup lang="ts">
import { onLaunch, onShow } from '@dcloudio/uni-app';
import { refreshUnread } from './utils/unread';

onLaunch(() => {
  // 全局只保留“动效开关”，关闭后页面信息与操作不变（design-system §7.4）
  const motion = uni.getStorageSync('sh_motion');
  if (motion === '') {
    uni.setStorageSync('sh_motion', 'on');
  }
});

onShow(() => {
  // 未读红点唯一来源：/mini/messages/unread-count
  void refreshUnread();
});
</script>

<style lang="scss">
@import '@storyhouse/design-tokens/tokens.scss';
@import './styles/theme.scss';
@import './styles/animations.scss';

page {
  background: $m-bg;
  color: $m-ink2;
  font-family: -apple-system, BlinkMacSystemFont, 'PingFang SC', 'Noto Sans CJK SC', sans-serif;
  font-size: 28rpx;
  line-height: 1.6;
  -webkit-font-smoothing: antialiased;
}
</style>
