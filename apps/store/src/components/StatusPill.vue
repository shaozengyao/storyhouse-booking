<script setup lang="ts">
import { computed } from 'vue';
import { ORDER_STATUS, SLOT_STATUS, orderSemantic, slotSemantic } from '@/utils/format';

const props = withDefaults(
  defineProps<{
    kind?: 'slot' | 'order';
    status: string;
    label?: string;
    size?: 'sm' | 'md';
  }>(),
  { kind: 'slot', size: 'md' },
);

const semantic = computed(() =>
  props.kind === 'order' ? orderSemantic(props.status) : slotSemantic(props.status),
);

const text = computed(() => {
  if (props.label) {
    return props.label;
  }
  const map = props.kind === 'order' ? ORDER_STATUS : SLOT_STATUS;
  return map[props.status]?.label ?? '未知状态';
});
</script>

<template>
  <span class="pill" :data-status="semantic" :class="`pill--${size}`">
    <i class="pill__dot" />
    {{ text }}
  </span>
</template>

<style scoped>
.pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 22px;
  padding: 0 9px;
  border: 1px solid var(--gray-line);
  border-radius: 999px;
  background: var(--gray-tint);
  color: var(--gray);
  font-size: 11px;
  font-weight: 500;
  line-height: 16px;
  white-space: nowrap;
  opacity: 1;
}

.pill--sm {
  height: 18px;
  padding: 0 7px;
  font-size: 10px;
}

.pill__dot {
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: currentColor;
}

.pill[data-status='available'] {
  border-color: var(--brand-line);
  background: var(--brand-tint);
  color: var(--brand);
}

.pill[data-status='pending'] {
  border-color: var(--amber-line);
  background: var(--amber-tint);
  color: var(--amber);
}

.pill[data-status='confirmed'] {
  border-color: var(--blue-line);
  background: var(--blue-tint);
  color: var(--blue);
}

.pill[data-status='in_progress'] {
  border-color: var(--green-line);
  background: var(--green-tint);
  color: var(--green);
}

.pill[data-status='resetting'],
.pill[data-status='neutral'] {
  border-color: var(--gray-line);
  background: var(--gray-tint);
  color: var(--gray);
}

.pill[data-status='conflict'] {
  border-color: var(--red-line);
  background: var(--red-tint);
  color: var(--red);
}
</style>
