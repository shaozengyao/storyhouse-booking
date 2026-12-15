<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage } from 'element-plus';
import { publicApi } from '@/api/public';
import { eventsApi } from '@/api/ops';
import type { PublicSlot, Theme } from '@/types/domain';
import {
  addDaysStr,
  dayLabel,
  money,
  ROLE_TYPE_LABELS,
  THEME_TYPE_LABELS,
  timeOf,
  todayStr,
} from '@/utils/format';

const route = useRoute();
const router = useRouter();
const theme = ref<(Theme & { slots: PublicSlot[] }) | null>(null);
const loading = ref(false);
const activeDate = ref(todayStr());

const dates = computed(() =>
  Array.from({ length: 7 }, (_, index) => addDaysStr(todayStr(), index)),
);

const slotsOfDay = computed(() =>
  (theme.value?.slots ?? []).filter((slot) => slot.startAt.slice(0, 10) === activeDate.value),
);

async function load(): Promise<void> {
  loading.value = true;
  try {
    theme.value = await publicApi.theme(String(route.params.themeId));
    const firstDate = theme.value.slots[0]?.startAt.slice(0, 10);
    if (firstDate) {
      activeDate.value = firstDate;
    }
    void eventsApi.track('player_theme_view', { themeId: route.params.themeId });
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
  <div class="detail" v-loading="loading">
    <template v-if="theme">
      <div class="hero" :class="`hero-${theme.type}`">
        <div class="hero-type">{{ THEME_TYPE_LABELS[theme.type] ?? theme.type }}</div>
        <div class="hero-name">{{ theme.name }}</div>
        <div class="hero-meta">
          {{ theme.durationMin }} 分钟 · {{ theme.minPlayers }}-{{ theme.maxPlayers }} 人 ·
          {{ theme.ageMin }} 岁以上
        </div>
      </div>

      <div class="stat-row">
        <div class="stat">
          <div class="stat-label">人均</div>
          <div class="stat-value">{{ money(theme.priceSeat) }}</div>
        </div>
        <div class="stat">
          <div class="stat-label">包场</div>
          <div class="stat-value">{{ money(theme.pricePackage) }}</div>
        </div>
        <div class="stat">
          <div class="stat-label">门店</div>
          <div class="stat-value small-value">{{ theme.shopName }}</div>
        </div>
      </div>

      <div class="block">
        <div class="block-title">主题介绍</div>
        <p class="desc">{{ theme.description }}</p>
        <div class="tags">
          <span v-for="tag in theme.tags" :key="tag" class="tag">{{ tag }}</span>
        </div>
      </div>

      <div class="block">
        <div class="block-title">角色配置</div>
        <div v-for="role in theme.roles" :key="role.roleType + role.difficulty" class="role-row">
          <span>{{ ROLE_TYPE_LABELS[role.roleType] ?? role.roleType }}</span>
          <span class="small muted">{{ role.count }} 人 · 难度 {{ role.difficulty }}</span>
        </div>
      </div>

      <div class="block notice">
        <div class="block-title">适龄与规则提示</div>
        <p class="desc">{{ theme.ageNotice }}</p>
        <p class="desc small muted">
          开场前 4 小时可自助取消或改签；定金按订单金额 30% 收取，且不低于 50 元/人。
        </p>
      </div>

      <div class="block">
        <div class="block-title">可预约场次</div>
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

        <div v-if="slotsOfDay.length" class="slot-list">
          <div v-for="slot in slotsOfDay" :key="slot.id" class="slot">
            <div class="slot-main">
              <div class="slot-time">{{ timeOf(slot.startAt) }} – {{ timeOf(slot.endAt) }}</div>
              <div class="slot-meta">
                {{ slot.roomName }} · 已拼 {{ slot.soldSeats }}/{{ slot.maxPlayers }}
                <template v-if="slot.status === 'CONFIRMED'"> · 已成局</template>
                <template v-else-if="slot.groupState === 'WAITING'"> · 还差 {{ slot.minPlayers - slot.soldSeats }} 人成局</template>
              </div>
            </div>
            <div class="slot-actions">
              <button
                v-if="slot.saleMode !== 'PACKAGE'"
                class="btn ghost"
                :disabled="slot.status === 'CONFIRMED' || slot.remainingSeats <= 0"
                @click="choose(slot, 'GROUP')"
              >
                拼场 {{ money(slot.seatPrice) }}
              </button>
              <button
                v-if="slot.saleMode !== 'GROUP'"
                class="btn solid"
                :disabled="slot.status === 'CONFIRMED' || slot.soldSeats > 0"
                @click="choose(slot, 'PACKAGE')"
              >
                包场 {{ money(slot.packagePrice) }}
              </button>
            </div>
          </div>
        </div>
        <div v-else class="empty">当日暂无可约场次，试试其他日期</div>
      </div>

      <button class="primary-cta" @click="$router.push({ name: 'm-slots', params: { themeId: theme.id } })">
        查看全部场次
      </button>
    </template>
    <div v-else-if="!loading" class="empty">主题不存在或已下架</div>
  </div>
</template>

<style scoped>
.detail {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.hero {
  padding: 16px 14px;
  border-radius: 14px;
  color: #fff;
}

.hero-SCRIPT {
  background: linear-gradient(135deg, #1f3a5f, #3a7d9c);
}

.hero-ESCAPE {
  background: linear-gradient(135deg, #4a2b45, #a35f70);
}

.hero-NPC_HALL {
  background: linear-gradient(135deg, #1f4d4a, #3f9c7d);
}

.hero-type {
  font-size: 10.5px;
  opacity: 0.85;
}

.hero-name {
  margin-top: 4px;
  font-size: 22px;
  font-weight: 800;
  letter-spacing: -0.4px;
}

.hero-meta {
  margin-top: 4px;
  font-size: 11.5px;
  opacity: 0.88;
}

.stat-row {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 8px;
}

.stat {
  padding: 8px 10px;
  border: 1px solid var(--sh-line);
  border-radius: 10px;
  background: #fff;
}

.stat-label {
  color: var(--sh-muted);
  font-size: 10.5px;
}

.stat-value {
  margin-top: 1px;
  color: #c2410c;
  font-size: 16px;
  font-weight: 700;
}

.small-value {
  color: var(--sh-text);
  font-size: 12px;
  font-weight: 600;
}

.block {
  padding: 12px;
  border: 1px solid var(--sh-line);
  border-radius: 12px;
  background: #fff;
}

.block-title {
  margin-bottom: 6px;
  font-size: 13px;
  font-weight: 700;
}

.desc {
  margin: 0;
  color: var(--sh-text-2);
  font-size: 12px;
  line-height: 1.75;
}

.tags {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  margin-top: 6px;
}

.tag {
  padding: 1px 7px;
  border-radius: 99px;
  background: var(--sh-panel-2);
  color: var(--sh-text-2);
  font-size: 10.5px;
}

.role-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 5px 0;
  border-bottom: 1px dashed var(--sh-line-2);
  font-size: 12px;
}

.role-row:last-child {
  border-bottom: 0;
}

.notice {
  background: #f7fbf9;
}

.date-strip {
  display: flex;
  gap: 6px;
  margin-bottom: 8px;
  overflow-x: auto;
  padding-bottom: 2px;
}

.date-chip {
  flex-shrink: 0;
  padding: 4px 9px;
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

.slot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 9px 0;
  border-bottom: 1px dashed var(--sh-line-2);
}

.slot:last-child {
  border-bottom: 0;
}

.slot-time {
  font-size: 13px;
  font-weight: 600;
}

.slot-meta {
  margin-top: 2px;
  color: var(--sh-muted);
  font-size: 10.5px;
}

.slot-actions {
  display: flex;
  gap: 6px;
}

.btn {
  padding: 4px 9px;
  border-radius: 8px;
  font-size: 11px;
  font-weight: 600;
  cursor: pointer;
}

.btn.ghost {
  border: 1px solid var(--sh-primary);
  background: #fff;
  color: var(--sh-primary);
}

.btn.solid {
  border: 1px solid var(--sh-primary);
  background: var(--sh-primary);
  color: #fff;
}

.btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.primary-cta {
  padding: 11px;
  border: 0;
  border-radius: 99px;
  background: linear-gradient(135deg, #0f766e, #22a699);
  color: #fff;
  font-size: 14px;
  font-weight: 700;
  cursor: pointer;
  box-shadow: 0 12px 24px -16px rgba(15, 118, 110, 0.9);
}
</style>
