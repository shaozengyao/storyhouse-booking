<script setup lang="ts">
/** 全局静态噪点层：一张点阵整层叠加，不参与滚动与点击 */
withDefaults(defineProps<{ opacity?: number }>(), { opacity: 0.14 });
</script>

<template>
  <view class="ix-grain" :style="{ opacity: String(opacity) }" />
</template>
