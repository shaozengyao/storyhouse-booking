<script setup lang="ts">
import { onLaunch, onShow } from '@dcloudio/uni-app';
import { API_BASE_URL, getToken } from './utils/api';
import { ensureClientGate } from './utils/client-version';
import { refreshUnread } from './utils/unread';

onLaunch(() => {
  // 全局只保留“动效开关”，关闭后页面信息与操作不变（design-system §7.4）
  const motion = uni.getStorageSync('sh_motion');
  if (motion === '') {
    uni.setStorageSync('sh_motion', 'on');
  }
  // B3-3c：启动后第一个业务请求前完成版本校验
  void ensureClientGate({ platform: 'mini', baseUrl: API_BASE_URL, token: getToken() });
});

onShow(() => {
  // 未读红点唯一来源：/mini/messages/unread-count
  void refreshUnread();
});
</script>

<style lang="scss">
@import '@storyhouse/design-tokens/tokens.scss';
@import './styles/theme.scss';
@import './styles/immersive.scss';
@import './styles/animations.scss';

page {
  background: $m-bg;
  color: $m-ink2;
  font-family: -apple-system, BlinkMacSystemFont, 'PingFang SC', 'Noto Sans CJK SC', sans-serif;
  font-size: 28rpx;
  line-height: 1.6;
  -webkit-font-smoothing: antialiased;
}

/* #ifdef H5 */
// H5 tabBar 标签不随 rpx 缩小；小程序 tabBar 由原生渲染，不受影响
.uni-tabbar__label {
  font-size: 12px !important;
  line-height: 1.2;
}
/* #endif */
</style>
