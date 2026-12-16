<script setup lang="ts">
const props = defineProps<{
  active: 'home' | 'schedule' | 'checkin' | 'leave' | 'my';
  /** 「我的」审批角标（仅店长） */
  approvalCount?: number;
  /** 「任务」待接红点 */
  taskDot?: boolean;
}>();

const items = [
  { key: 'home', label: '任务', url: '/staff/pages/home/index' },
  { key: 'schedule', label: '场次', url: '/staff/pages/schedule/index' },
  { key: 'checkin', label: '打卡', url: '/staff/pages/checkin/index' },
  { key: 'leave', label: '请假', url: '/staff/pages/leave/index' },
  { key: 'my', label: '我的', url: '/staff/pages/my/index' },
] as const;

/** 24×24 线性图标（内联 SVG，避免文字字形当图标） */
const PATHS: Record<string, string> = {
  home: 'M4 6h16M4 12h16M4 18h10',
  schedule: 'M7 3v3M17 3v3M4 8h16M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1zM8 12h3v3H8z',
  checkin: 'M12 7v5l3 2M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z',
  leave: 'M7 3v3M17 3v3M4 8h16M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z',
  my: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21c0-3.3 3.6-5 8-5s8 1.7 8 5',
};

function iconSrc(key: string, on: boolean): string {
  const color = on ? '#3FD1B4' : '#7B8984';
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" ` +
    `fill="none" stroke="${color}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">` +
    `<path d="${PATHS[key]}"/></svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

function go(url: string): void {
  uni.reLaunch({ url });
}
</script>

<template>
  <view class="st-tabbar">
    <view
      v-for="item in items"
      :key="item.key"
      class="st-tabbar__item"
      :class="{ 'st-tabbar__item--on': props.active === item.key }"
      @tap="go(item.url)"
    >
      <image class="st-tabbar__icon" :src="iconSrc(item.key, props.active === item.key)" />
      <text>{{ item.label }}</text>
      <text v-if="item.key === 'home' && props.taskDot" class="st-tabbar__dot" />
      <text
        v-if="item.key === 'my' && (props.approvalCount ?? 0) > 0"
        class="st-tabbar__badge"
      >
        {{ props.approvalCount }}
      </text>
    </view>
  </view>
</template>

<style lang="scss" scoped>
@import '../styles/staff.scss';

.st-tabbar__dot {
  position: absolute;
  top: 14rpx;
  right: 50%;
  transform: translateX(30rpx);
  width: 16rpx;
  height: 16rpx;
  border-radius: 50%;
  background: #ff6b6b;
}
</style>
