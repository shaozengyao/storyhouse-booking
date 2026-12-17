<script setup lang="ts">
import { computed, ref } from 'vue';
import { onLoad } from '@dcloudio/uni-app';
import { API_BASE_URL, getToken } from '@/utils/api';
import {
  loadStoredGateState,
  MINI_CLIENT_VERSION,
  recheckClientGate,
  type ClientPlatform,
} from '@/utils/client-version';

interface UpgradeGuide {
  steps?: string[];
  upgradeUrl?: string;
}

const platform = ref<ClientPlatform>('mini');
const currentVersion = ref(MINI_CLIENT_VERSION);
const minVersion = ref('');
const checking = ref(false);
const rootClass = 'upgrade';

const stored = loadStoredGateState();
if (stored) {
  currentVersion.value = stored.clientVersion || currentVersion.value;
  minVersion.value = stored.minSupportedVersion || '';
}

const guide = ref<UpgradeGuide>({});
try {
  const raw = uni.getStorageSync('sh_upgrade_guide');
  if (raw) {
    guide.value = JSON.parse(raw) as UpgradeGuide;
  }
} catch {
  guide.value = {};
}

const steps = computed(() =>
  guide.value.steps?.length
    ? guide.value.steps
    : [
        '退出小程序后重新进入，微信会自动加载最新版本',
        '若仍提示版本过低：在微信「发现 → 小程序」中删除本小程序，再重新搜索进入',
        '仍无法更新时请联系门店前台协助升级',
      ],
);

onLoad((query?: Record<string, string | undefined>) => {
  if (query?.platform === 'staff') {
    platform.value = 'staff';
  }
  if (query?.current) {
    currentVersion.value = query.current;
  }
  if (query?.min) {
    minVersion.value = query.min;
  }
});

function relaunch(): void {
  // #ifdef H5
  window.location.reload();
  // #endif
  // #ifndef H5
  const exit = (uni as unknown as { exitMiniProgram?: (options: unknown) => void })
    .exitMiniProgram;
  if (exit) {
    exit({
      fail: () => {
        uni.reLaunch({ url: '/pages/home/index' });
      },
    });
    return;
  }
  uni.reLaunch({ url: '/pages/home/index' });
  // #endif
}

async function retry(): Promise<void> {
  if (checking.value) {
    return;
  }
  checking.value = true;
  try {
    const state = await recheckClientGate({
      platform: platform.value,
      baseUrl: API_BASE_URL,
      token: getToken(),
    });
    if (!state.blocked) {
      uni.reLaunch({ url: '/pages/home/index' });
      return;
    }
    uni.showToast({ title: '仍为旧版本，请按上方步骤更新', icon: 'none' });
  } finally {
    checking.value = false;
  }
}

function copySupport(): void {
  uni.setClipboardData({
    data: `请协助升级小程序至 ${minVersion.value || '最新版本'}（当前 ${currentVersion.value}）`,
    success: () => uni.showToast({ title: '已复制，可发送给门店', icon: 'none' }),
  });
}
</script>

<template>
  <view :class="rootClass">
    <view class="upgrade__glow" />
    <view class="upgrade__body">
      <view class="upgrade__badge">↑</view>
      <view class="upgrade__title">需要更新小程序</view>
      <view class="upgrade__desc">
        当前版本已停止服务，升级后即可继续浏览与下单。你的订单与账号信息不会丢失。
      </view>

      <view class="upgrade__version">
        <view class="upgrade__version-item">
          <text class="upgrade__version-label">当前版本</text>
          <text class="upgrade__version-value upgrade__version-value--old">v{{ currentVersion }}</text>
        </view>
        <view class="upgrade__version-arrow">→</view>
        <view class="upgrade__version-item">
          <text class="upgrade__version-label">最低版本</text>
          <text class="upgrade__version-value">v{{ minVersion || '最新' }}</text>
        </view>
      </view>

      <view class="upgrade__steps">
        <view v-for="(step, index) in steps" :key="index" class="upgrade__step">
          <text class="upgrade__step-index">{{ index + 1 }}</text>
          <text class="upgrade__step-text">{{ step }}</text>
        </view>
      </view>

      <view
        v-if="guide.upgradeUrl"
        class="upgrade__url"
        @tap="copySupport"
      >
        {{ guide.upgradeUrl }}
      </view>

      <button class="upgrade__btn" hover-class="upgrade__btn--hover" @tap="relaunch">
        重新进入小程序
      </button>
      <button
        class="upgrade__btn upgrade__btn--ghost"
        :disabled="checking"
        hover-class="upgrade__btn--hover"
        @tap="retry"
      >
        {{ checking ? '检测中…' : '我已更新，重新检测' }}
      </button>
      <view class="upgrade__support" @tap="copySupport">无法更新？点此复制求助信息发给门店</view>
    </view>
  </view>
</template>

<style scoped lang="scss">
.upgrade {
  position: relative;
  min-height: 100vh;
  padding: 48px 20px calc(32px + env(safe-area-inset-bottom));
  box-sizing: border-box;
  background:
    radial-gradient(320px 240px at 76% -6%, rgba(63, 209, 180, 0.18), transparent 70%),
    $m-bg;
  color: $m-ink2;
  overflow-x: hidden;
}

.upgrade__glow {
  position: absolute;
  top: -80px;
  right: -60px;
  width: 220px;
  height: 220px;
  border-radius: 50%;
  background: rgba(63, 209, 180, 0.12);
  filter: blur(36px);
  pointer-events: none;
}

.upgrade__body {
  position: relative;
  width: 100%;
  max-width: 440px;
  margin: 0 auto;
  padding: 24px 20px 20px;
  box-sizing: border-box;
  border: 1px solid $m-line;
  border-radius: $m-r-card;
  background: rgba(17, 26, 28, 0.92);
  box-shadow: $m-shadow;
}

.upgrade__badge {
  width: 48px;
  height: 48px;
  margin-bottom: 16px;
  border-radius: 14px;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 24px;
  font-weight: 700;
  color: $m-on-brand;
  background: linear-gradient(135deg, $m-brand2, $m-brand);
}

.upgrade__title {
  font-size: 22px;
  line-height: 1.35;
  font-weight: 700;
  color: $m-ink;
}

.upgrade__desc {
  margin-top: 8px;
  font-size: 14px;
  line-height: 1.6;
  color: $m-muted;
  word-break: break-word;
}

.upgrade__version {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-top: 18px;
  padding: 12px 14px;
  border: 1px solid $m-line2;
  border-radius: $m-r-sm;
  background: $m-card-2;
}

.upgrade__version-item {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.upgrade__version-label {
  font-size: 12px;
  color: $m-faint;
}

.upgrade__version-value {
  font-size: 16px;
  font-weight: 650;
  color: $m-brand;
  word-break: break-all;
}

.upgrade__version-value--old {
  color: $m-red;
}

.upgrade__version-arrow {
  font-size: 16px;
  color: $m-faint;
}

.upgrade__steps {
  margin-top: 18px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.upgrade__step {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  font-size: 14px;
  line-height: 1.55;
  color: $m-ink2;
}

.upgrade__step-index {
  flex: 0 0 auto;
  width: 20px;
  height: 20px;
  margin-top: 1px;
  border-radius: 50%;
  font-size: 12px;
  line-height: 20px;
  text-align: center;
  color: $m-brand;
  background: $m-tint;
  border: 1px solid $m-brandline;
}

.upgrade__step-text {
  flex: 1;
  min-width: 0;
  word-break: break-word;
}

.upgrade__url {
  margin-top: 14px;
  padding: 10px 12px;
  font-size: 12px;
  line-height: 1.5;
  color: $m-blue;
  border: 1px solid $m-blueline;
  border-radius: $m-r-sm;
  background: $m-blue-bg;
  word-break: break-all;
}

.upgrade__btn {
  width: 100%;
  height: 48px;
  min-height: 48px;
  margin-top: 18px;
  border: none;
  border-radius: $m-r-btn;
  font-size: 16px;
  font-weight: 650;
  line-height: 48px;
  color: $m-on-brand;
  background: linear-gradient(135deg, $m-brand2, $m-brand);
}

.upgrade__btn::after {
  border: none;
}

.upgrade__btn--ghost {
  margin-top: 10px;
  color: $m-ink2;
  background: transparent;
  border: 1px solid $m-line;
}

.upgrade__btn--hover {
  opacity: 0.82;
}

.upgrade__support {
  margin-top: 16px;
  padding: 6px 0;
  font-size: 12px;
  line-height: 1.5;
  text-align: center;
  color: $m-faint;
}
</style>
