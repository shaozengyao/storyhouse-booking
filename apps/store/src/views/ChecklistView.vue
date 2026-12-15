<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { ElMessage } from 'element-plus';
import { Refresh } from '@element-plus/icons-vue';
import { checklistsApi } from '@/api/ops';
import { slotsApi } from '@/api/slots';
import { useShopStore } from '@/stores/shop';
import type { ChecklistDetail, Slot } from '@/types/domain';
import { dateTime, SLOT_STATUS, statusOf, timeOf, todayStr } from '@/utils/format';

const route = useRoute();
const shopStore = useShopStore();

const date = ref(todayStr());
const slots = ref<Slot[]>([]);
const slotId = ref('');
const type = ref<'OPEN' | 'RESET'>('OPEN');
const checklist = ref<ChecklistDetail | null>(null);
const checked = ref<Record<string, boolean>>({});
const notes = ref<Record<string, string>>({});
const loading = ref(false);
const saving = ref(false);

const selectedSlot = computed(() => slots.value.find((slot) => slot.id === slotId.value));
const progress = computed(() => {
  const items = checklist.value?.items ?? [];
  const total = items.length;
  const done = items.filter((item) => checked.value[item.itemKey]).length;
  return { total, done, percent: total ? Math.round((done / total) * 100) : 0 };
});

const canStart = computed(
  () =>
    selectedSlot.value?.status === 'CONFIRMED' &&
    type.value === 'OPEN' &&
    checklist.value?.status === 'COMPLETED',
);

async function loadSlots(): Promise<void> {
  const shopId = shopStore.activeShopId;
  if (!shopId) {
    return;
  }
  const result = await slotsApi.list(shopId, { from: date.value, to: date.value });
  slots.value = result.list.filter((slot) =>
    ['CONFIRMED', 'IN_PROGRESS', 'RESETTING', 'DONE'].includes(slot.status),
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
    return;
  }
  loading.value = true;
  try {
    const result = await checklistsApi.get(slotId.value, type.value);
    checklist.value = result;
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

async function complete(): Promise<void> {
  if (!checklist.value) {
    return;
  }
  saving.value = true;
  try {
    await save();
    checklist.value = await checklistsApi.complete(slotId.value, type.value);
    ElMessage.success(
      type.value === 'RESET' ? '复位完成，场地已释放' : '开场检查完成，可以开场',
    );
  } finally {
    saving.value = false;
  }
}

async function startSlot(): Promise<void> {
  if (!selectedSlot.value) {
    return;
  }
  try {
    await slotsApi.start(selectedSlot.value.id);
    ElMessage.success('已开场');
    await loadSlots();
    await loadChecklist();
  } catch {
    // 错误提示由 HTTP 拦截器统一展示（如未到开场时间）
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
        <el-select v-model="slotId" placeholder="选择场次" style="width: 240px">
          <el-option
            v-for="slot in slots"
            :key="slot.id"
            :label="`${timeOf(slot.startAt)} ${slot.themeName} · ${statusOf(SLOT_STATUS, slot.status).label}`"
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
          {{ dateTime(selectedSlot.startAt) }} · 已售 {{ selectedSlot.soldSeats }}/{{ selectedSlot.maxPlayers }}
        </div>
      </div>
      <el-radio-group v-model="type" size="small">
        <el-radio-button value="OPEN">开场检查</el-radio-button>
        <el-radio-button value="RESET">复位检查</el-radio-button>
      </el-radio-group>
      <el-tag :type="statusOf(SLOT_STATUS, selectedSlot.status).type">
        {{ statusOf(SLOT_STATUS, selectedSlot.status).label }}
      </el-tag>
    </div>

    <div v-if="checklist" class="card">
      <div class="progress-line">
        <div class="progress-text">
          完成 {{ progress.done }}/{{ progress.total }} 项
          <span class="small muted">
            （必检 {{ checklist.progress.requiredChecked }}/{{ checklist.progress.required }}）
          </span>
        </div>
        <el-progress
          :percentage="progress.percent"
          :stroke-width="6"
          :show-text="false"
          style="width: 180px"
        />
        <el-tag size="small" :type="checklist.status === 'COMPLETED' ? 'success' : 'info'">
          {{ checklist.status === 'COMPLETED' ? '已完成' : '进行中' }}
        </el-tag>
      </div>

      <div v-for="group in checklist.groups" :key="group.name" class="group">
        <div class="group-title">{{ group.name }}</div>
        <div v-for="item in group.items" :key="item.itemKey" class="item">
          <el-checkbox v-model="checked[item.itemKey]">
            {{ item.label }}
            <span v-if="item.required" class="required">*</span>
          </el-checkbox>
          <el-input
            v-model="notes[item.itemKey]"
            placeholder="备注（选填）"
            size="small"
            class="note"
          />
        </div>
      </div>

      <div class="actions">
        <el-button :loading="saving" @click="save">保存进度</el-button>
        <el-button type="primary" :loading="saving" @click="complete">完成检查</el-button>
        <el-button v-if="canStart" type="success" @click="startSlot">开场</el-button>
        <span v-else class="small muted">
          {{ type === 'OPEN' ? '完成开场检查且场次已成局后可开场' : '复位完成后场地自动释放' }}
        </span>
      </div>
    </div>

    <div v-else class="card empty">
      当日暂无可检查场次，请先在排期看板成局或选择其他日期
    </div>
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

.progress-line {
  display: flex;
  align-items: center;
  gap: 12px;
  padding-bottom: 10px;
  border-bottom: 1px solid var(--line-2);
}

.progress-text {
  flex: 1;
  font-size: 12px;
}

.group {
  margin-top: 10px;
}

.group-title {
  margin-bottom: 4px;
  color: var(--brand);
  font-size: 11px;
  font-weight: 600;
}

.item {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 220px;
  align-items: center;
  gap: 10px;
  padding: 3px 0;
}

.required {
  margin-left: 2px;
  color: var(--red);
}

.note :deep(.el-input__wrapper) {
  background: var(--panel-2);
}

.actions {
  position: sticky;
  bottom: 0;
  z-index: var(--z-table-head);
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 12px;
  padding: 10px 0 12px;
  border-top: 1px solid var(--line);
  background: var(--panel);
}
</style>
