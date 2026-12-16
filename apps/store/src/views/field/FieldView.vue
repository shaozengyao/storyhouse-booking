<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage } from 'element-plus';
import { ArrowDown, ArrowLeft, MoreFilled } from '@element-plus/icons-vue';
import ChecklistPanel from '@/components/ChecklistPanel.vue';
import CheckinDesk from '@/components/CheckinDesk.vue';
import StatusPill from '@/components/StatusPill.vue';
import { checklistsApi } from '@/api/ops';
import { slotsApi } from '@/api/slots';
import { useAuthStore } from '@/stores/auth';
import { useShopStore } from '@/stores/shop';
import type { ChecklistDetail, Slot, SlotDetail } from '@/types/domain';
import { timeOf, todayStr } from '@/utils/format';
type Segment = 'OPEN' | 'RESET' | 'CHECKIN';

const route = useRoute();
const router = useRouter();
const auth = useAuthStore();
const shopStore = useShopStore();

const date = todayStr();
const slots = ref<Slot[]>([]);
const slotId = ref('');
const segment = ref<Segment>('OPEN');
const checklist = ref<ChecklistDetail | null>(null);
const slotDetail = ref<SlotDetail | null>(null);
const checked = ref<Record<string, boolean>>({});
const notes = ref<Record<string, string>>({});
const loading = ref(false);
const saving = ref(false);
const switchOpen = ref(false);
const noticeVisible = ref(sessionStorage.getItem('sh_field_notice') !== 'off');

const selectedSlot = computed(() => slots.value.find((slot) => slot.id === slotId.value));

const missingRequired = computed(() =>
  (checklist.value?.items ?? []).filter((item) => item.required && !checked.value[item.itemKey]),
);

const requiredDone = computed(() => missingRequired.value.length === 0);
const dmPresent = computed(
  () =>
    (slotDetail.value?.tasks ?? []).some(
      (task) =>
        task.roleType === 'DM' &&
        ['CONFIRMED', 'CHECKED_IN', 'DONE'].includes(task.status),
    ),
);
const slotConfirmed = computed(() =>
  ['CONFIRMED', 'IN_PROGRESS'].includes(selectedSlot.value?.status ?? ''),
);
const timeReached = computed(() => {
  if (!selectedSlot.value) return false;
  const start = new Date(selectedSlot.value.startAt).getTime();
  const end = new Date(selectedSlot.value.endAt).getTime();
  const now = Date.now();
  return now >= start - 60 * 60 * 1000 && now <= end;
});

const guardReasons = computed(() => {
  if (segment.value !== 'OPEN') return [];
  const reasons: string[] = [];
  if (!requiredDone.value) reasons.push(`必检项还差 ${missingRequired.value.length} 项`);
  if (!dmPresent.value) reasons.push('DM 未到岗或未确认流程');
  if (!slotConfirmed.value) reasons.push('场次尚未成局');
  if (!timeReached.value) reasons.push('未到开场时间窗（开场前 60 分钟起）');
  return reasons;
});

const primaryDisabled = computed(() =>
  segment.value === 'OPEN'
    ? guardReasons.value.length > 0
    : !requiredDone.value,
);

const primaryLabel = computed(() => {
  if (segment.value === 'RESET') {
    return requiredDone.value ? '完成复位' : `完成复位（${missingRequired.value.length} 项未完成）`;
  }
  if (checklist.value?.status === 'COMPLETED') {
    return '开场';
  }
  return `完成检查并开场${
    missingRequired.value.length ? `（${missingRequired.value.length} 项未完成）` : ''
  }`;
});

const distanceLabel = computed(() => {
  if (!selectedSlot.value) return '';
  const diff = Math.round(
    (new Date(selectedSlot.value.startAt).getTime() - Date.now()) / 60000,
  );
  if (diff > 0) return `距开场 ${diff} 分钟`;
  if (diff === 0) return '正点开场';
  return `已开场 ${Math.abs(diff)} 分钟`;
});

function draftKey(): string {
  return `sh_field_draft_${slotId.value}_${segment.value}`;
}

function loadDraft(): { checked: Record<string, boolean>; notes: Record<string, string> } | null {
  try {
    const raw = localStorage.getItem(draftKey());
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function saveDraft(): void {
  if (!checklist.value) return;
  localStorage.setItem(draftKey(), JSON.stringify({ checked: checked.value, notes: notes.value }));
}

async function loadSlots(): Promise<void> {
  const shopId = shopStore.activeShopId;
  if (!shopId) return;
  const result = await slotsApi.list(shopId, { from: date, to: date });
  slots.value = result.list.filter((slot) =>
    ['CONFIRMED', 'IN_PROGRESS', 'RESETTING', 'DONE', 'LOCKED', 'PUBLISHED'].includes(slot.status),
  );
  const querySlotId = typeof route.query.slotId === 'string' ? route.query.slotId : '';
  if (querySlotId && slots.value.some((slot) => slot.id === querySlotId)) {
    slotId.value = querySlotId;
  } else if (!slots.value.some((slot) => slot.id === slotId.value)) {
    slotId.value = slots.value[0]?.id ?? '';
  }
}

async function loadSlotDetail(): Promise<void> {
  if (!slotId.value) {
    slotDetail.value = null;
    return;
  }
  try {
    slotDetail.value = await slotsApi.detail(slotId.value);
  } catch {
    slotDetail.value = null;
  }
}

async function loadChecklist(): Promise<void> {
  if (!slotId.value || segment.value === 'CHECKIN') {
    checklist.value = null;
    return;
  }
  loading.value = true;
  try {
    const result = await checklistsApi.get(slotId.value, segment.value);
    checklist.value = result;
    const draft = loadDraft();
    checked.value = Object.fromEntries(
      result.items.map((item) => [
        item.itemKey,
        draft?.checked?.[item.itemKey] ?? item.checked,
      ]),
    );
    notes.value = Object.fromEntries(
      result.items.map((item) => [item.itemKey, draft?.notes?.[item.itemKey] ?? item.note ?? '']),
    );
  } finally {
    loading.value = false;
  }
}

async function saveChecklist(): Promise<void> {
  if (!checklist.value) return;
  const items = checklist.value.items.map((item) => ({
    itemKey: item.itemKey,
    checked: Boolean(checked.value[item.itemKey]),
    note: notes.value[item.itemKey] || undefined,
  }));
  checklist.value = await checklistsApi.save(slotId.value, segment.value, items);
}

async function onPrimary(): Promise<void> {
  if (!checklist.value || primaryDisabled.value) return;
  saving.value = true;
  try {
    await saveChecklist();
    if (checklist.value.status !== 'COMPLETED') {
      checklist.value = await checklistsApi.complete(slotId.value, segment.value);
    }
    if (segment.value === 'OPEN' && slotConfirmed.value && selectedSlot.value) {
      await slotsApi.start(selectedSlot.value.id);
      ElMessage.success('已开场，祝演出顺利');
      await loadSlots();
      await loadSlotDetail();
      await loadChecklist();
    } else if (segment.value === 'RESET') {
      ElMessage.success('复位完成，场地已释放');
      await loadSlots();
    } else {
      ElMessage.success('检查已完成');
    }
    localStorage.removeItem(draftKey());
  } finally {
    saving.value = false;
  }
}

function goBack(): void {
  void router.push({ name: 'dashboard' });
}

function dismissNotice(): void {
  noticeVisible.value = false;
  sessionStorage.setItem('sh_field_notice', 'off');
}

function pickSlot(id: string): void {
  slotId.value = id;
  switchOpen.value = false;
}

function onMore(command: string): void {
  if (command === 'exit') {
    auth.logout();
    void router.replace({ name: 'login' });
    return;
  }
  void router.push({ name: command });
}

watch([slotId, segment], async () => {
  await Promise.all([loadSlotDetail(), loadChecklist()]);
});

watch([checked, notes], saveDraft, { deep: true });

onMounted(async () => {
  await shopStore.ensureLoaded();
  await loadSlots();
  await Promise.all([loadSlotDetail(), loadChecklist()]);
});
</script>

<template>
  <div class="field">
    <header class="field-bar">
      <button class="bar-btn" type="button" aria-label="返回工作台" @click="goBack">
        <el-icon><ArrowLeft /></el-icon>
      </button>
      <div class="bar-title">
        现场 · {{ selectedSlot?.themeName ?? '今日场次' }}
        <span v-if="selectedSlot" class="bar-time mono">{{ timeOf(selectedSlot.startAt) }}</span>
      </div>
      <el-dropdown trigger="click" @command="onMore">
        <button class="bar-btn" type="button" aria-label="更多">
          <el-icon><MoreFilled /></el-icon>
        </button>
        <template #dropdown>
          <el-dropdown-menu>
            <el-dropdown-item command="schedule">排期看板</el-dropdown-item>
            <el-dropdown-item command="dashboard">工作台</el-dropdown-item>
            <el-dropdown-item command="exit" divided>退出登录</el-dropdown-item>
          </el-dropdown-menu>
        </template>
      </el-dropdown>
      <span class="bar-avatar">{{ auth.user?.name?.slice(0, 1) ?? '店' }}</span>
    </header>

    <div v-if="noticeVisible" class="notice">
      <span>手机模式：仅保留 开场 / 复位 / 核销</span>
      <button class="notice-close" type="button" aria-label="关闭提示" @click="dismissNotice">×</button>
    </div>

    <button class="session-switch" type="button" @click="switchOpen = true">
      <span class="session-date">{{ date }}</span>
      <span class="session-main">
        {{ selectedSlot ? `${timeOf(selectedSlot.startAt)} ${selectedSlot.themeName}` : '今日暂无可开场场次' }}
      </span>
      <span class="session-side">
        <span class="session-room">{{ selectedSlot?.roomName ?? '—' }}</span>
        <StatusPill v-if="selectedSlot" kind="slot" :status="selectedSlot.status" size="sm" />
        <el-icon><ArrowDown /></el-icon>
      </span>
    </button>

    <div class="segmented" role="tablist">
      <button
        type="button"
        role="tab"
        :aria-selected="segment === 'OPEN'"
        :class="{ on: segment === 'OPEN' }"
        @click="segment = 'OPEN'"
      >
        开场检查
      </button>
      <button
        type="button"
        role="tab"
        :aria-selected="segment === 'RESET'"
        :class="{ on: segment === 'RESET' }"
        @click="segment = 'RESET'"
      >
        复位
      </button>
      <button
        type="button"
        role="tab"
        :aria-selected="segment === 'CHECKIN'"
        :class="{ on: segment === 'CHECKIN' }"
        @click="segment = 'CHECKIN'"
      >
        核销
      </button>
    </div>

    <main class="field-main">
      <div v-if="loading" class="empty">检查清单加载中…</div>

      <ChecklistPanel
        v-else-if="segment !== 'CHECKIN' && checklist"
        :detail="checklist"
        :checked="checked"
        :notes="notes"
        variant="field"
        :primary-label="primaryLabel"
        :primary-disabled="primaryDisabled"
        :reasons="guardReasons"
        :saving="saving"
        :extra="distanceLabel"
        @primary="onPrimary"
      />

      <template v-else-if="segment === 'CHECKIN'">
        <CheckinDesk variant="field" />
      </template>

      <div v-else class="empty">
        当日暂无可检查场次
        <button class="empty-link" type="button" @click="goBack">返回工作台</button>
      </div>
    </main>

    <el-drawer v-model="switchOpen" direction="btt" size="80%" title="切换场次">
      <div class="switch-list">
        <button
          v-for="slot in slots"
          :key="slot.id"
          type="button"
          class="switch-row"
          :class="{ on: slot.id === slotId }"
          @click="pickSlot(slot.id)"
        >
          <span class="switch-time mono">{{ timeOf(slot.startAt) }}</span>
          <span class="switch-theme">{{ slot.themeName }}</span>
          <span class="switch-room">{{ slot.roomName }}</span>
          <StatusPill kind="slot" :status="slot.status" size="sm" />
        </button>
        <div v-if="!slots.length" class="empty">今天没有可开场的场次</div>
      </div>
    </el-drawer>
  </div>
</template>

<style scoped>
.field {
  display: flex;
  flex-direction: column;
  min-height: 100vh;
  min-height: 100dvh;
  background: var(--bg);
}

.field-bar {
  position: sticky;
  top: 0;
  z-index: 15;
  display: flex;
  align-items: center;
  gap: 6px;
  height: 56px;
  padding: 0 8px;
  background: var(--panel);
  border-bottom: 1px solid var(--line);
}

.bar-btn {
  display: grid;
  place-items: center;
  width: 44px;
  height: 44px;
  border: 0;
  border-radius: 10px;
  background: transparent;
  color: var(--ink-2);
  font-size: 18px;
  cursor: pointer;
}

.bar-title {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  color: var(--ink);
  font-size: 16px;
  font-weight: 600;
  line-height: 22px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.bar-time {
  margin-left: 6px;
  color: var(--muted);
  font-size: 12px;
  font-weight: 500;
}

.bar-avatar {
  display: grid;
  place-items: center;
  width: 28px;
  height: 28px;
  margin: 0 6px;
  border-radius: 50%;
  background: var(--brand-tint);
  color: var(--brand);
  font-size: 11px;
  font-weight: 700;
}

.notice {
  display: flex;
  align-items: center;
  gap: 8px;
  height: 28px;
  padding: 0 16px;
  background: var(--panel-2);
  color: var(--muted);
  font-size: 11.5px;
  line-height: 16px;
}

.notice span {
  flex: 1;
}

.notice-close {
  width: 32px;
  height: 28px;
  border: 0;
  background: transparent;
  color: var(--muted);
  font-size: 16px;
  cursor: pointer;
}

.session-switch {
  position: sticky;
  top: 56px;
  z-index: 14;
  display: grid;
  grid-template-columns: 64px minmax(0, 1fr) auto;
  gap: 8px;
  align-items: center;
  height: 56px;
  padding: 0 16px;
  border: 0;
  border-bottom: 1px solid var(--line);
  background: var(--panel);
  text-align: left;
  cursor: pointer;
}

.session-date {
  color: var(--muted);
  font-size: 11.5px;
}

.session-main {
  overflow: hidden;
  color: var(--ink);
  font-size: 13.5px;
  font-weight: 600;
  line-height: 18px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.session-side {
  display: flex;
  align-items: center;
  gap: 6px;
  color: var(--muted);
  font-size: 11.5px;
}

.segmented {
  position: sticky;
  top: 112px;
  z-index: 13;
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 4px;
  height: 44px;
  padding: 4px;
  background: var(--panel);
  border-bottom: 1px solid var(--line);
}

.segmented button {
  height: 36px;
  border: 1px solid transparent;
  border-radius: 10px;
  background: transparent;
  color: var(--muted);
  font-size: 13px;
  cursor: pointer;
}

.segmented button.on {
  border-color: var(--brand-line);
  background: var(--brand-tint);
  color: var(--brand);
  font-weight: 600;
}

.field-main {
  flex: 1;
  padding: 4px 16px 0;
}

.empty {
  padding: 34px 16px;
  color: var(--muted);
  font-size: 12px;
  text-align: center;
}

.empty-link {
  display: block;
  margin: 12px auto 0;
  border: 0;
  background: transparent;
  color: var(--brand);
  font-size: 12px;
  text-decoration: underline;
}

.switch-list {
  display: flex;
  flex-direction: column;
}

.switch-row {
  display: grid;
  grid-template-columns: 52px minmax(0, 1fr) auto auto;
  gap: 10px;
  align-items: center;
  min-height: 56px;
  padding: 0 4px;
  border: 0;
  border-bottom: 1px solid var(--line-2);
  background: transparent;
  color: var(--ink);
  text-align: left;
  cursor: pointer;
}

.switch-row.on {
  background: var(--brand-tint);
}

.switch-time {
  color: var(--brand);
  font-size: 13px;
  font-weight: 600;
}

.switch-theme {
  overflow: hidden;
  font-size: 13.5px;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.switch-room {
  color: var(--muted);
  font-size: 11.5px;
}

@media (min-width: 768px) {
  .field-main {
    width: 100%;
    max-width: 760px;
    margin: 0 auto;
  }

  .field-bar,
  .notice,
  .session-switch,
  .segmented {
    padding-right: max(16px, calc((100vw - 760px) / 2));
    padding-left: max(16px, calc((100vw - 760px) / 2));
  }
}
</style>
