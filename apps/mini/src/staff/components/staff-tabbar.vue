<script setup lang="ts">
const props = defineProps<{ active: 'home' | 'checkin' | 'leave' | 'income' }>();

const items = [
  { key: 'home', label: '任务', icon: '≡', url: '/staff/pages/home/index' },
  { key: 'checkin', label: '打卡', icon: '◷', url: '/staff/pages/checkin/index' },
  { key: 'leave', label: '请假', icon: '▤', url: '/staff/pages/leave/index' },
  { key: 'income', label: '收入', icon: '¥', url: '/staff/pages/income/index' },
] as const;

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
      <text class="st-tabbar__icon">{{ item.icon }}</text>
      <text>{{ item.label }}</text>
    </view>
  </view>
</template>

<style lang="scss" scoped>
@import '../styles/staff.scss';
</style>
