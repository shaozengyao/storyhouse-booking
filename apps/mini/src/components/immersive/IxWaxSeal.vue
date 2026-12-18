<script setup lang="ts">
import { computed } from 'vue';

const props = withDefaults(
  defineProps<{ text?: string; size?: 'sm' | 'md' | 'lg'; crack?: boolean }>(),
  { text: '封', size: 'md', crack: false },
);
const cls = computed(() => ['ix-wax', props.size === 'sm' ? 'ix-wax--sm' : '']);
</script>

<template>
  <view :class="cls">
    <text>{{ text }}</text>
    <!-- 揭蜡：裂缝 160ms + 2 粒碎屑 400ms，只播一次；不做爆炸粒子 -->
    <template v-if="crack">
      <view class="ix-wax__crack" />
      <view class="ix-wax__bit ix-wax__bit--a" />
      <view class="ix-wax__bit ix-wax__bit--b" />
    </template>
  </view>
</template>
