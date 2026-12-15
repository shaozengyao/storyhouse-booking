<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage } from 'element-plus';
import { publicApi } from '@/api/public';
import type { PublicSlot, Theme } from '@/types/domain';
import { addDaysStr, dayLabel, money, timeOf, todayStr } from '@/utils/format';

const route = useRoute();
const router = useRouter();
const theme = ref<(Theme & { slots: PublicSlot[] }) | null>(null);
const activeDate = ref(todayStr());
const loading = ref(false);

const dates = computed(() => Array.from({ length: 7 }, (_, index) => addDaysStr(todayStr(), index)));
const slots = computed(() =>
  (theme.value?.slots ?? []).filter((slot) => slot.startAt.slice(0, 10) === activeDate.value),
);

async function load(): Promise<void> {
  loading.value = true;
  try {
    theme.value = await publicApi.theme(String(route.params.themeId));
  } finally {
    loading.value = false;
  }
}

function choose(slot: PublicSlot, mode: 'GROUP' | 'PACKAGE'): void {
  if (!['PUBLISHED', 'LOCKED'].includes(slot.status)) {
    ElMessage.warning('该场次已成局，暂不接受新订单');
    return;
  }
  if (mode === 'PACKAGE' && slot.soldSeats > 0) {
    ElMessage.warning('该场次已有拼场订单，暂不支持包场');
    return;
  }
  if (mode === 'GROUP' && slot.groupDeadline && new Date(slot.groupDeadline) <= new Date()) {
    ElMessage.warning('该场次拼场已截止，可选择包场');
    return;
  }
  void router.push({
    name: 'm-confirm',
    query: { slotId: slot.id, mode, themeId: theme.value?.id },
  });
}

onMounted(load);
</script>

<template>
  <div class="slots" v-loading="loading">
    <div class="head">
      <button class="back" @click="$router.back()">←</button>
      <div>
        <div class="title">{{ theme?.name ?? '选择场次' }}</div>
        <div class="sub">选择日期与场次，支持拼场与包场</div>
      </div>
    </div>

    <div class="date-strip">
      <button
        v-for="day in dates"
        :key="day"
        class="date-chip"
        :class="{ on: day === activeDate }"
        @click="activeDate = day"
      >
        {{ dayLabel(day) }}
      </button>
    </div>

    <div v-if="slots.length" class="list">
      <div v-for="slot in slots" :key="slot.id" class="card">
        <div class="top">
          <div class="time">{{ timeOf(slot.startAt) }} – {{ timeOf(slot.endAt) }}</div>
          <span class="state" :class="slot.groupState.toLowerCase()">
            {{
              slot.status === 'CONFIRMED'
                ? '已成局'
                : slot.groupState === 'READY'
                  ? '已成局'
                  : slot.groupState === 'WAITING'
                    ? '拼场中'
                    : '可预订'
            }}
          </span>
        </div>
        <div class="meta">
          {{ slot.roomName }} · {{ slot.soldSeats }}/{{ slot.maxPlayers }} 人 ·
          余 {{ slot.remainingSeats }}
        </div>
        <div class="prices">
          <span v-if="slot.saleMode !== 'PACKAGE'">拼场 {{ money(slot.seatPrice) }}/人</span>
          <span v-if="slot.saleMode !== 'GROUP'">包场 {{ money(slot.packagePrice) }}</span>
        </div>
        <div class="actions">
          <button
            class="ghost"
            :disabled="slot.status === 'CONFIRMED' || slot.remainingSeats <= 0 || slot.saleMode === 'PACKAGE'"
            @click="choose(slot, 'GROUP')"
          >
            拼场
          </button>
          <button
            class="solid"
            :disabled="slot.status === 'CONFIRMED' || slot.soldSeats > 0 || slot.saleMode === 'GROUP'"
            @click="choose(slot, 'PACKAGE')"
          >
            包场
          </button>
        </div>
      </div>
    </div>
    <div v-else class="empty">当日暂无场次</div>
  </div>
</template>

<style scoped>
.slots {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.head {
  display: flex;
  align-items: center;
  gap: 10px;
}

.back {
  width: 28px;
  height: 28px;
  border: 1px solid var(--sh-line);
  border-radius: 50%;
  background: #fff;
  color: var(--sh-text-2);
  cursor: pointer;
}

.title {
  font-size: 16px;
  font-weight: 700;
}

.sub {
  color: var(--sh-muted);
  font-size: 11px;
}

.date-strip {
  display: flex;
  gap: 6px;
  overflow-x: auto;
  padding-bottom: 2px;
}

.date-chip {
  flex-shrink: 0;
  padding: 5px 10px;
  border: 1px solid var(--sh-line);
  border-radius: 99px;
  background: #fff;
  color: var(--sh-text-2);
  font-size: 11px;
  cursor: pointer;
}

.date-chip.on {
  border-color: var(--sh-primary);
  background: var(--sh-soft);
  color: var(--sh-primary);
  font-weight: 600;
}

.list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.card {
  padding: 11px 12px;
  border: 1px solid var(--sh-line);
  border-radius: 12px;
  background: #fff;
}

.top {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.time {
  font-size: 15px;
  font-weight: 700;
}

.state {
  padding: 1px 7px;
  border-radius: 99px;
  font-size: 10.5px;
}

.state.ready {
  background: #dff3ee;
  color: #0f766e;
}

.state.waiting {
  background: #fdf1db;
  color: #9a6a12;
}

.state.empty {
  background: var(--sh-panel-2);
  color: var(--sh-muted);
}

.meta {
  margin-top: 3px;
  color: var(--sh-muted);
  font-size: 11px;
}

.prices {
  display: flex;
  gap: 12px;
  margin-top: 5px;
  font-size: 11.5px;
}

.actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 8px;
}

.ghost,
.solid {
  padding: 5px 14px;
  border-radius: 99px;
  font-size: 11.5px;
  font-weight: 600;
  cursor: pointer;
}

.ghost {
  border: 1px solid var(--sh-primary);
  background: #fff;
  color: var(--sh-primary);
}

.solid {
  border: 1px solid var(--sh-primary);
  background: var(--sh-primary);
  color: #fff;
}

.ghost:disabled,
.solid:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}
</style>
