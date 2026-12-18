<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';

const props = withDefaults(
  defineProps<{
    target?: string | null;
    label?: string;
    mode?: 'clock' | 'phrase';
    prefix?: string;
  }>(),
  { target: null, label: '', mode: 'clock', prefix: '' },
);
const emit = defineEmits<{ (e: 'finished'): void }>();

const now = ref(Date.now());
let timer: ReturnType<typeof setInterval> | null = null;

const remain = computed(() => {
  if (!props.target) return null;
  const time = new Date(props.target).getTime();
  if (Number.isNaN(time)) return null;
  return Math.max(0, time - now.value);
});

const done = computed(() => remain.value === 0);

const clock = computed(() => {
  const ms = remain.value;
  if (ms === null) return '';
  const total = Math.floor(ms / 1000);
  const days = Math.floor(total / 86400);
  const hours = Math.floor((total % 86400) / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  const pad = (value: number) => String(value).padStart(2, '0');
  return days > 0 ? `${days}D ${pad(hours)}:${pad(minutes)}` : `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`;
});

const phrase = computed(() => {
  const ms = remain.value;
  if (ms === null) return '';
  if (ms <= 0) return '已开场';
  const total = Math.floor(ms / 1000);
  const days = Math.floor(total / 86400);
  const hours = Math.floor((total % 86400) / 3600);
  const minutes = Math.ceil((total % 3600) / 60);
  if (days > 0) return `${days} 天 ${hours} 小时`;
  if (hours > 0) return `${hours} 小时 ${minutes} 分`;
  if (minutes > 0) return `${minutes} 分`;
  return `${total} 秒`;
});

onMounted(() => {
  timer = setInterval(() => {
    now.value = Date.now();
    if (done.value) {
      emit('finished');
      if (timer) {
        clearInterval(timer);
        timer = null;
      }
    }
  }, 1000);
});

onBeforeUnmount(() => {
  if (timer) clearInterval(timer);
});
</script>

<template>
  <view v-if="target" class="count">
    <text v-if="label" class="count__label">{{ label }}</text>
    <text class="count__value">{{ prefix }}{{ mode === 'clock' ? clock : phrase }}</text>
  </view>
</template>

<style lang="scss" scoped>
.count {
  display: flex;
  flex-direction: column;
  gap: 4rpx;
}

.count__label {
  font-family: $i-mono;
  font-size: 18rpx;
  letter-spacing: 0.18em;
  color: $i-muted;
}

.count__value {
  font-family: $i-mono;
  font-variant-numeric: tabular-nums;
  font-size: 36rpx;
  font-weight: 600;
  color: $i-gold;
  letter-spacing: 0.02em;
}
</style>
