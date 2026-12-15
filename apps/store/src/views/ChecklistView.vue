<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { ElMessage } from 'element-plus';
import { Refresh } from '@element-plus/icons-vue';
import ChecklistPanel from '@/components/ChecklistPanel.vue';
import StatusPill from '@/components/StatusPill.vue';
import { checklistsApi } from '@/api/ops';
import { slotsApi } from '@/api/slots';
import { useShopStore } from '@/stores/shop';
import type { ChecklistDetail, Slot, SlotDetail } from '@/types/domain';
import { dateTime, timeOf, todayStr } from '@/utils/format';
import { resolveTodo } from '@/utils/todo';

const route = useRoute();
const shopStore = useShopStore();

const date = ref(todayStr());
const slots = ref<Slot[]>([]);
const slotId = ref('');
const initialTodo = resolveTodo(route.query.todo);
const type = ref<'OPEN' | 'RESET'>(
  initialTodo?.route === 'checklist' && initialTodo.filter === 'RESET' ? 'RESET' : 'OPEN',
);
const checklist = ref<ChecklistDetail | null>(null);
const slotDetail = ref<SlotDetail | null>(null);
const checked = ref<Record<string, boolean>>({});
const notes = ref<Record<string, string>>({});
const loading = ref(false);
const saving = ref(false);

const selectedSlot = computed(() => slots.value.find((slot) => slot.id === slotId.value));
const missingRequired = computed(() =>
  (checklist.value?.items ?? []).filter((item) => item.required && !checked.value[item.itemKey]),
);
const requiredDone = computed(() => missingRequired.value.length === 0);
const dmPresent = computed(
  () =>
    (slotDetail.value?.tasks ?? []).some(
      (task) =>
        task.roleType === 'DM' && ['CONFIRMED', 'CHECKED_IN', 'DONE'].includes(task.status),
    ),
);
const slotConfirmed = computed(() =>
  ['CONFIRMED', 'IN_PROGRESS'].includes(selectedSlot.value?.status ?? ''),
);
const timeReached = computed(() => {
  if (!selectedSlot.value) return false;
  const start = new Date(selectedSlot.value.startAt).getTime();
  const end = new Date(selectedSlot.value.endAt).getTime();
  return Date.now() >= start - 60 * 60 * 1000 && Date.now() <= end;
});

const guardReasons = computed(() => {
  if (type.value !== 'OPEN') return [];
  const reasons: string[] = [];
  if (!requiredDone.value) reasons.push(`必检项还差 ${missingRequired.value.length} 项`);
  if (!dmPresent.value) reasons.push('DM 未到岗或未确认流程');
  if (!slotConfirmed.value) reasons.push('场次尚未成局');
  if (!timeReached.value) reasons.push('未到开场时间窗（开场前 60 分钟起）');
  return reasons;
});

const primaryDisabled = computed(() =>
  type.value === 'OPEN' ? guardReasons.value.length > 0 : !requiredDone.value,
);

const primaryLabel = computed(() => {
  if (type.value === 'RESET') {
    return requiredDone.value ? '完成复位' : `完成复位（${missingRequired.value.length} 项未完成）`;
  }
  return checklist.value?.status === 'COMPLETED' ? '开场' : '完成检查';
});

async function loadSlots(): Promise<void> {
  const shopId = shopStore.activeShopId;
  if (!shopId) {
    return;
  }
  const result = await slotsApi.list(shopId, { from: date.value, to: date.value });
  slots.value = result.list.filter((slot) =>
    ['CONFIRMED', 'IN_PROGRESS', 'RESETTING', 'DONE', 'LOCKED', 'PUBLISHED'].includes(slot.status),
  );

  const querySlotId = typeof route.query.slotId === 'string' ? route.query.slotId : '';
  if (querySlotId && slots.value.some((slot) => slot.id === querySlotId)) {
    slotId.value = querySlotId;
  } else if (!slots.value.some((slot) => slot.id === slotId.value) && slots.value.length) {
    slotId.value = slots.value[0].id;
  }
}

async function loadChecklist(): Promise<void> {
  if (!slotId.value) {
    checklist.value = null;
    slotDetail.value = null;
    return;
  }
  loading.value = true;
  try {
    const [result, detail] = await Promise.all([
      checklistsApi.get(slotId.value, type.value),
      slotsApi.detail(slotId.value).catch(() => null),
    ]);
    checklist.value = result;
    slotDetail.value = detail;
    checked.value = Object.fromEntries(result.items.map((item) => [item.itemKey, item.checked]));
    notes.value = Object.fromEntries(
      result.items.map((item) => [item.itemKey, item.note ?? '']),
    );
  } finally {
    loading.value = false;
  }
}

async function save(): Promise<void> {
  if (!checklist.value) {
    return;
  }
  saving.value = true;
  try {
    const items = checklist.value.items.map((item) => ({
      itemKey: item.itemKey,
      checked: Boolean(checked.value[item.itemKey]),
      note: notes.value[item.itemKey] || undefined,
    }));
    checklist.value = await checklistsApi.save(slotId.value, type.value, items);
    ElMessage.success('检查进度已保存');
  } finally {
    saving.value = false;
  }
}

async function onPrimary(): Promise<void> {
  if (!checklist.value || primaryDisabled.value) {
    return;
  }
  saving.value = true;
  try {
    await save();
    if (checklist.value.status !== 'COMPLETED') {
      checklist.value = await checklistsApi.complete(slotId.value, type.value);
      ElMessage.success(type.value === 'RESET' ? '复位完成，场地已释放' : '开场检查完成');
      return;
    }
    if (type.value === 'OPEN' && selectedSlot.value) {
      await slotsApi.start(selectedSlot.value.id);
      ElMessage.success('已开场');
      await loadSlots();
      await loadChecklist();
    } else {
      ElMessage.success('复位完成，场地已释放');
    }
  } finally {
    saving.value = false;
  }
}

watch([slotId, type], loadChecklist);

watch(date, async () => {
  await loadSlots();
});

onMounted(async () => {
  await shopStore.ensureLoaded();
  await loadSlots();
  await loadChecklist();
});
</script>

<template>
  <div class="page">
    <div class="page-head">
      <div>
        <div class="page-title">现场检查</div>
        <div class="page-sub">开场与复位检查留痕，必检项未完成不可开场</div>
      </div>
      <div class="toolbar">
        <el-date-picker v-model="date" type="date" value-format="YYYY-MM-DD" style="width: 140px" />
        <el-select v-model="slotId" placeholder="选择场次" style="width: 260px">
          <el-option
            v-for="slot in slots"
            :key="slot.id"
            :label="`${timeOf(slot.startAt)} ${slot.themeName} · ${
              ['CONFIRMED', 'IN_PROGRESS'].includes(slot.status) ? '已成局' : '待成局'
            }`"
            :value="slot.id"
          />
        </el-select>
        <el-button :loading="loading" @click="loadChecklist"><el-icon><Refresh /></el-icon></el-button>
      </div>
    </div>

    <div v-if="selectedSlot" class="card head-card">
      <div class="slot-info">
        <div class="slot-title">{{ selectedSlot.themeName }} · {{ selectedSlot.roomName }}</div>
        <div class="small muted">
          {{ dateTime(selectedSlot.startAt) }} · 已售 {{ selectedSlot.soldSeats }}/{{
            selectedSlot.maxPlayers
          }}
        </div>
      </div>
      <el-radio-group v-model="type" size="small">
        <el-radio-button value="OPEN">开场检查</el-radio-button>
        <el-radio-button value="RESET">复位检查</el-radio-button>
      </el-radio-group>
      <span v-if="initialTodo" class="small muted">已按「{{ initialTodo.label }}」定位</span>
      <StatusPill kind="slot" :status="selectedSlot.status" />
    </div>

    <div v-if="checklist" class="card panel-card">
      <ChecklistPanel
        :detail="checklist"
        :checked="checked"
        :notes="notes"
        variant="desktop"
        :primary-label="primaryLabel"
        :primary-disabled="primaryDisabled"
        :reasons="guardReasons"
        :saving="saving"
        @primary="onPrimary"
      />
      <div class="save-row">
        <el-button :loading="saving" @click="save">保存进度</el-button>
        <span class="small muted">
          {{
            type === 'OPEN'
              ? '开场条件：必检完成 + DM 到岗 + 场次已成局 + 时间窗内'
              : '复位完成后场地自动释放'
          }}
        </span>
      </div>
    </div>

    <div v-else class="card empty">当日暂无可检查场次，请先在排期看板成局或选择其他日期</div>
  </div>
</template>

<style scoped>
.head-card {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
}

.slot-info {
  flex: 1;
  min-width: 200px;
}

.slot-title {
  font-size: 14px;
  font-weight: 600;
}

.panel-card {
  padding: 14px;
}

.save-row {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-top: 10px;
  padding-top: 10px;
  border-top: 1px solid var(--line-2);
}
</style>
