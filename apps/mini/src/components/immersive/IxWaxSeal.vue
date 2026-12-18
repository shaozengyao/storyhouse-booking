<script setup lang="ts">
import { computed } from 'vue';

const props = withDefaults(
  defineProps<{ text?: string; size?: 'sm' | 'md' | 'lg' }>(),
  { text: '封', size: 'md' },
);
const cls = computed(() => ['ix-wax', props.size === 'sm' ? 'ix-wax--sm' : '']);
</script>

<template>
  <view :class="cls"><text>{{ text }}</text></view>
</template>
