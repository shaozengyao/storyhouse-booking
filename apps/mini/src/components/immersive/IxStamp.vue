<script setup lang="ts">
import { computed } from 'vue';

const props = withDefaults(
  defineProps<{ text: string; tone?: 'red' | 'gold' | 'cyan'; animate?: boolean }>(),
  { tone: 'red', animate: false },
);
const cls = computed(() => [
  'ix-stamp',
  `ix-stamp--${props.tone}`,
  props.animate ? 'ix-stamp-in' : '',
]);
</script>

<template>
  <view :class="cls">{{ text }}</view>
</template>
