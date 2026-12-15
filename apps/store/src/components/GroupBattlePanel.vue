<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { useRoute } from 'vue-router';
import { ElMessage, ElMessageBox } from 'element-plus';
import StatusPill from '@/components/StatusPill.vue';
import { remindersApi } from '@/api/ops';
import { slotsApi } from '@/api/slots';
import { useShopStore } from '@/stores/shop';
import type { Slot, SlotDetail, SlotReminderLog, SlotReminderState } from '@/types/domain';
import { money, timeOf, todayStr } from '@/utils/format';
import { matchesBattleChip, type BattleChip } from '@/utils/battle';

const emit = defineEmits<{ changed: [] }>();

const route = useRoute();
const shopStore = useShopStore();
const loading = ref(false);
const slots = ref<Slot[]>([]);
const now = ref(Date.now());
type Filter = 'all' | 'soon' | BattleChip | 'noDm';
const routeFilter = route.query.filter;
const filter = ref<Filter>(
  routeFilter === 'grouping' || routeFilter === 'diff1' ? routeFilter : 'all',
);

const drawerOpen = ref(false);
const detail = ref<SlotDetail | null>(null);

const reminderStates = ref<Record<string, SlotReminderState>>({});
const remindingId = ref('');
const logOpen = ref(false);
const logLoading = ref(false);
const logSlot = ref<Slot | null>(null);
const reminderLogs = ref<SlotReminderLog[]>([]);

const releaseOpen = ref(false);
const releaseTarget = ref<Slot | null>(null);
const releaseReason = ref('');
const releaseConfirmed = ref(false);
const releasing = ref(false);

let timer: number | null = null;
let stateTimer: number | null = null;

interface BattleRow {
  slot: Slot;
  paid: number;
  target: number;
  diff: number;
  deadlineAt: number | null;
  overdue: boolean;
  diff1: boolean;
  grouping: boolean;
  lockDiff1: boolean;
  noDm: boolean;
  urgency: 'red' | 'amber' | 'none';
  remainText: string;
}

const rows = computed<BattleRow[]>(() => {
  const current = now.value;
  return slots.value
    .filter((slot) => slot.saleMode !== 'PACKAGE')
    .filter((slot) => ['LOCKED', 'PUBLISHED'].includes(slot.status))
    .map((slot) => {
      const paid = Number(slot.soldSeats ?? 0);
      const target = Math.max(1, Number(slot.minPlayers ?? 0));
      const diff = Math.max(0, target - paid);
      const deadlineAt = slot.groupDeadline ? new Date(slot.groupDeadline).getTime() : null;
      const minutes = deadlineAt === null ? null : Math.round((deadlineAt - current) / 60000);
      const overdue = deadlineAt !== null && deadlineAt <= current;
      const urgency: BattleRow['urgency'] =
        overdue
          ? 'none'
          : minutes !== null && minutes <= 5
            ? 'red'
            : minutes !== null && minutes <= 30
              ? 'amber'
              : 'none';
      const remainText =
        deadlineAt === null
          ? '未设截止'
          : overdue
            ? `已截止 ${Math.max(1, Math.abs(minutes ?? 0))} 分钟`
            : minutes !== null
              ? formatRemain(deadlineAt - current)
              : '—';
      return {
        slot,
        paid,
        target,
        diff,
        deadlineAt,
        overdue,
        diff1: diff === 1 && !overdue,
        // 与 PS-37 拼场/放行 chip 同一口径（§7.0.1 R1/R3）
        grouping: matchesBattleChip(slot, 'grouping', current),
        lockDiff1: matchesBattleChip(slot, 'diff1', current),
        noDm: !slot.staffNames,
        urgency,
        remainText,
      };
    })
    .sort((a, b) => {
      if (a.deadlineAt === null) return 1;
      if (b.deadlineAt === null) return -1;
      return a.deadlineAt - b.deadlineAt;
    });
});

const filtered = computed(() => {
  if (filter.value === 'all') return rows.value;
  if (filter.value === 'soon') {
    return rows.value.filter(
      (row) =>
        row.deadlineAt !== null && row.deadlineAt - now.value <= 30 * 60 * 1000,
    );
  }
  if (filter.value === 'grouping') return rows.value.filter((row) => row.grouping);
  if (filter.value === 'diff1') return rows.value.filter((row) => row.lockDiff1);
  return rows.value.filter((row) => row.noDm);
});

const summary = computed(() => ({
  release: rows.value.filter((row) => row.lockDiff1).length,
  soon: rows.value.filter(
    (row) => !row.overdue && row.deadlineAt !== null && row.deadlineAt - now.value <= 30 * 60 * 1000,
  ).length,
  overdue: rows.value.filter((row) => row.overdue).length,
}));

const releaseImpact = computed(() => {
  const slot = releaseTarget.value;
  if (!slot) return { players: 0, empty: 0, cost: 0 };
  const players = Number(slot.soldSeats ?? 0);
  return {
    players,
    empty: Math.max(0, Number(slot.minPlayers ?? 0) - players),
    cost: Math.max(0, Number(slot.minPlayers ?? 0) - players) * Number(slot.seatPrice ?? 0),
  };
});

const releaseReady = computed(
  () => releaseReason.value.trim().length >= 4 && releaseConfirmed.value,
);

const updatedLabel = computed(() => {
  const date = new Date(now.value);
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
});

function formatRemain(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

async function load(): Promise<void> {
  const shopId = shopStore.activeShopId;
  if (!shopId) return;
  loading.value = true;
  try {
    const result = await slotsApi.list(shopId, { from: todayStr(), to: todayStr() });
    slots.value = result.list;
    await loadReminderStates();
  } finally {
    loading.value = false;
  }
}

async function loadReminderStates(): Promise<void> {
  const shopId = shopStore.activeShopId;
  if (!shopId || !slots.value.length) {
    reminderStates.value = {};
    return;
  }
  try {
    reminderStates.value = await remindersApi.slotStates(
      shopId,
      slots.value.map((slot) => slot.id),
    );
  } catch {
    // 回执失败不影响拼场主操作
  }
}

function reminderOf(row: BattleRow): SlotReminderState | null {
  return reminderStates.value[row.slot.id] ?? null;
}

function remindLocked(row: BattleRow): boolean {
  const state = reminderOf(row);
  return Boolean(state?.remindAgainAt && new Date(state.remindAgainAt).getTime() > now.value);
}

function remindLockText(row: BattleRow): string {
  const state = reminderOf(row);
  if (!state?.remindAgainAt) return '';
  const at = new Date(state.remindAgainAt);
  return `${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')} 后可再次提醒`;
}

function reminderLabel(row: BattleRow): string {
  const state = reminderOf(row);
  if (!state || state.state === 'UNREMINDED') return '未提醒';
  const time = state.lastAt ? timeOf(state.lastAt) : '';
  if (state.state === 'READ') return `已读 ${time}`;
  return `已提醒 ${time}`;
}

async function openDetail(slot: Slot): Promise<void> {
  drawerOpen.value = true;
  detail.value = await slotsApi.detail(slot.id);
}

function openRelease(row: BattleRow): void {
  if (row.overdue) {
    ElMessage.warning(`已截止，只能解散退款`);
    return;
  }
  if (row.diff !== 1) {
    ElMessage.info('仅剩 1 人未满时可放行；先发送邀请提醒');
    return;
  }
  releaseTarget.value = row.slot;
  releaseReason.value = '';
  releaseConfirmed.value = false;
  releaseOpen.value = true;
}

async function submitRelease(): Promise<void> {
  if (!releaseTarget.value || !releaseReady.value) return;
  releasing.value = true;
  try {
    await slotsApi.forceConfirm(releaseTarget.value.id, releaseReason.value.trim());
    ElMessage.success(`${Number(releaseTarget.value.soldSeats ?? 0)} 位玩家已收到已成局通知`);
    releaseOpen.value = false;
    await load();
    emit('changed');
  } finally {
    releasing.value = false;
  }
}

async function remind(row: BattleRow): Promise<void> {
  if (row.overdue || remindLocked(row)) {
    return;
  }
  try {
    await ElMessageBox.confirm(
      `向还差 ${row.diff} 人的场次发送站内提醒？30 分钟内不可重复发送。`,
      '发送提醒',
      { confirmButtonText: '发送提醒', cancelButtonText: '取消' },
    );
  } catch {
    return;
  }
  remindingId.value = row.slot.id;
  try {
    const result = await remindersApi.remind(row.slot.id);
    ElMessage.success(`已向 ${result.sent} 位玩家发送站内提醒`);
    await loadReminderStates();
  } catch {
    // 具体原因由 http 拦截器提示（如剩余锁定时长）
  } finally {
    remindingId.value = '';
  }
}

async function openLogs(row: BattleRow): Promise<void> {
  logSlot.value = row.slot;
  logOpen.value = true;
  logLoading.value = true;
  try {
    reminderLogs.value = await remindersApi.logs(row.slot.id);
  } finally {
    logLoading.value = false;
  }
}

async function dissolve(row: BattleRow): Promise<void> {
  let reason = '';
  try {
    const result = await ElMessageBox.prompt(
      `解散后将为已付款玩家发起退款（${row.paid} 人），请填写原因并二次确认。`,
      '解散拼场',
      {
        inputValue: '拼场未成局，门店解散',
        confirmButtonText: '确认解散并退款',
        cancelButtonText: '返回',
        inputValidator: (value: string) => (value?.trim().length >= 4 ? true : '原因至少 4 个字'),
      },
    );
    reason = String(result.value ?? '').trim();
  } catch {
    return;
  }
  await slotsApi.dissolve(row.slot.id, reason);
  ElMessage.success('已解散，退款待处理');
  await load();
  emit('changed');
}

async function dissolveDetail(): Promise<void> {
  const slot = detail.value?.slot;
  if (!slot) return;
  const target = rows.value.find((row) => row.slot.id === slot.id);
  if (target) {
    await dissolve(target);
    return;
  }
  await ElMessageBox.confirm('解散后将为已付款玩家发起退款，确认解散？', '解散拼场', {
    confirmButtonText: '确认解散并退款',
    cancelButtonText: '返回',
    type: 'warning',
  });
  await slotsApi.dissolve(slot.id, '拼场未成局，门店解散');
  ElMessage.success('已解散，退款待处理');
  drawerOpen.value = false;
  await load();
  emit('changed');
}

function onVisibility(): void {
  if (document.hidden && timer !== null) {
    window.clearInterval(timer);
    timer = null;
  } else if (!document.hidden && timer === null) {
    timer = window.setInterval(() => {
      now.value = Date.now();
    }, 1000);
  }
}

onMounted(async () => {
  await shopStore.ensureLoaded();
  await load();
  timer = window.setInterval(() => {
    now.value = Date.now();
  }, 1000);
  // 提醒回执 60s 轮询：玩家读后下一次轮询转「已读」，不整页刷新
  stateTimer = window.setInterval(() => void loadReminderStates(), 60000);
  document.addEventListener('visibilitychange', onVisibility);
});

onBeforeUnmount(() => {
  if (timer !== null) window.clearInterval(timer);
  if (stateTimer !== null) window.clearInterval(stateTimer);
  document.removeEventListener('visibilitychange', onVisibility);
});
</script>

<template>
  <div class="battle" v-loading="loading">
    <div class="battle-head">
      <span class="battle-title">拼场作战</span>
      <span class="small muted">按截止时间升序 · 数据更新至 {{ updatedLabel }}</span>
      <button class="refresh" type="button" @click="load">刷新</button>
    </div>

    <div class="summary">
      <span><b class="mono">{{ summary.release }}</b> 待放行</span>
      <span><b class="mono">{{ summary.soon }}</b> 30 分钟内截止</span>
      <span><b class="mono">{{ summary.overdue }}</b> 已逾期</span>
    </div>

    <div class="chips">
      <button type="button" class="chip" :class="{ on: filter === 'all' }" @click="filter = 'all'">全部</button>
      <button type="button" class="chip" :class="{ on: filter === 'soon' }" @click="filter = 'soon'">30分钟内</button>
      <button type="button" class="chip" :class="{ on: filter === 'grouping' }" @click="filter = 'grouping'">拼场</button>
      <button type="button" class="chip" :class="{ on: filter === 'diff1' }" @click="filter = 'diff1'">放行</button>
      <button type="button" class="chip" :class="{ on: filter === 'noDm' }" @click="filter = 'noDm'">缺DM</button>
    </div>

    <div v-if="filtered.length" class="list">
      <div
        v-for="row in filtered"
        :key="row.slot.id"
        class="row"
        :class="`urgency-${row.urgency}`"
        @click="openDetail(row.slot)"
      >
        <div class="col-main">
          <span class="row-time mono">{{ timeOf(row.slot.startAt) }}</span>
          <span class="row-theme">{{ row.slot.themeName }}</span>
          <span class="row-room">{{ row.slot.roomName }}</span>
        </div>
        <div class="col-progress">
          <span class="bar"><i :style="{ width: `${Math.min(100, (row.paid / row.target) * 100)}%` }" /></span>
          <span class="mono">{{ row.paid }}/{{ row.target }}</span>
          <span class="diff" :class="{ one: row.diff === 1 }">还差 {{ row.diff }} 人</span>
        </div>
        <div class="col-deadline">
          <span class="small muted">{{ row.slot.groupDeadline ? `${timeOf(row.slot.groupDeadline)} 截止` : '未设截止' }}</span>
          <span class="mono remain" :class="row.urgency">{{ row.remainText }}</span>
        </div>
        <div class="col-remind" @click.stop>
          <el-tooltip :disabled="!remindLocked(row)" :content="remindLockText(row)" placement="top">
            <button
              type="button"
              class="remind-btn"
              :class="`remind--${reminderOf(row)?.state?.toLowerCase() ?? 'unreminded'}`"
              :disabled="row.overdue || remindLocked(row)"
              @click="remind(row)"
            >
              <span class="remind-dot" />
              {{ remindingId === row.slot.id ? '发送中…' : reminderLabel(row) }}
            </button>
          </el-tooltip>
          <button type="button" class="remind-log" @click="openLogs(row)">记录</button>
        </div>
        <div class="col-paid mono">已付 {{ row.paid }}</div>
        <div class="col-action" @click.stop>
          <button
            v-if="!row.overdue && row.diff === 1"
            type="button"
            class="action-primary"
            @click="openRelease(row)"
          >
            放行成局
          </button>
          <button v-else-if="row.overdue" type="button" class="action-disabled" disabled>
            已截止，只能解散退款
          </button>
          <button type="button" class="action-danger" @click="dissolve(row)">解散退款</button>
        </div>
      </div>
    </div>

    <div v-else class="empty">
      {{ filter === 'all' ? '今天没有需要盯的拼场' : '没有符合条件的拼场' }}
      <button v-if="filter !== 'all'" class="link" type="button" @click="filter = 'all'">清除筛选</button>
    </div>
    <el-drawer v-model="logOpen" size="480px" :title="`提醒记录 · ${logSlot?.themeName ?? ''}`">
      <el-table v-loading="logLoading" :data="reminderLogs" size="small" empty-text="暂无提醒记录">
        <el-table-column label="时间" width="140">
          <template #default="{ row }">
            <span class="mono">{{ (row.createdAt ?? '').slice(5, 16).replace('T', ' ') }}</span>
          </template>
        </el-table-column>
        <el-table-column label="方式" width="90">
          <template #default="{ row }">
            <el-tag size="small" effect="plain">{{ row.source === 'MANUAL' ? '手动' : '自动' }}</el-tag>
          </template>
        </el-table-column>
        <el-table-column prop="sceneCode" label="场景" width="80" />
        <el-table-column label="玩家已读" width="120">
          <template #default="{ row }">
            <span class="small muted">{{ row.readAt ? row.readAt.slice(11, 16) : '未读' }}</span>
          </template>
        </el-table-column>
      </el-table>
    </el-drawer>

    <el-drawer v-model="drawerOpen" size="480px" title="场次与已付玩家">
      <template v-if="detail">
        <div class="detail-head">
          <div>
            <div class="strong">{{ timeOf(detail.slot.startAt) }} · {{ detail.slot.themeName }}</div>
            <div class="small muted">
              {{ detail.slot.roomName }} · {{ detail.slot.soldSeats }}/{{ detail.slot.minPlayers }} 人 ·
              截止 {{ detail.slot.groupDeadline ? timeOf(detail.slot.groupDeadline) : '未设' }}
            </div>
          </div>
          <StatusPill kind="slot" :status="detail.slot.status" />
        </div>
        <div class="section">已付玩家</div>
        <div v-if="detail.orders.length">
          <div v-for="order in detail.orders" :key="String(order.id)" class="order-row">
            <span>{{ order.contactName }} · {{ order.seats }} 人</span>
            <span class="small muted mono">#{{ String(order.orderNo).slice(-4) }}</span>
            <span class="small muted">{{ order.payTime ? timeOf(String(order.payTime)) : '已付' }}</span>
          </div>
        </div>
        <div v-else class="empty small">暂无已付玩家</div>
        <div class="detail-actions">
          <el-button size="small" @click="openDetail(detail.slot)">刷新</el-button>
          <el-button size="small" type="danger" plain @click="dissolveDetail">解散退款</el-button>
        </div>
      </template>
    </el-drawer>

    <el-dialog v-model="releaseOpen" title="确认放行成局" width="440px">
      <template v-if="releaseTarget">
        <div class="impact">
          <div><span>影响玩家</span><b>{{ releaseImpact.players }} 位</b></div>
          <div><span>空位</span><b>{{ releaseImpact.empty }} 位</b></div>
          <div><span>门店承担</span><b>{{ money(releaseImpact.cost) }}</b></div>
        </div>
        <el-input
          v-model="releaseReason"
          type="textarea"
          :rows="3"
          maxlength="120"
          show-word-limit
          placeholder="放行原因（至少 4 个字）"
        />
        <el-checkbox v-model="releaseConfirmed" class="confirm-box">我确认放行不可撤回</el-checkbox>
        <div v-if="!releaseReady" class="small muted">需填写原因（≥4 字）并勾选不可撤回</div>
      </template>
      <template #footer>
        <el-button @click="releaseOpen = false">取消</el-button>
        <el-button type="primary" :disabled="!releaseReady" :loading="releasing" @click="submitRelease">
          确认放行 · 承担 {{ money(releaseImpact.cost) }}
        </el-button>
      </template>
    </el-dialog>
  </div>
</template>

<style scoped>
.battle {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.battle-head {
  display: flex;
  align-items: baseline;
  gap: 10px;
}

.battle-title {
  font-size: 15px;
  font-weight: 650;
}

.refresh {
  margin-left: auto;
  border: 0;
  background: transparent;
  color: var(--brand);
  font-size: 12px;
  cursor: pointer;
}

.summary {
  display: flex;
  gap: 18px;
  min-height: 32px;
  align-items: center;
  color: var(--muted);
  font-size: 11.5px;
}

.summary b {
  margin-right: 3px;
  color: var(--ink);
  font-size: 16px;
}

.chips {
  display: flex;
  gap: 6px;
}

.chip {
  height: 28px;
  padding: 0 12px;
  border: 1px solid var(--line);
  border-radius: 999px;
  background: var(--panel-2);
  color: var(--muted);
  font-size: 11px;
  cursor: pointer;
}

.chip.on {
  border-color: var(--brand-line);
  background: var(--brand-tint);
  color: var(--brand);
}

.list {
  border: 1px solid var(--line);
  border-radius: 10px;
  background: var(--panel);
  overflow: hidden;
}

.row {
  display: grid;
  grid-template-columns: minmax(220px, 1fr) 170px 140px 116px 70px 190px;
  gap: 12px;
  align-items: center;
  min-height: 64px;
  padding: 0 12px;
  border-bottom: 1px solid var(--line-2);
  border-left: 4px solid transparent;
  cursor: pointer;
}

.row:last-child {
  border-bottom: 0;
}

.row.urgency-amber {
  border-left-color: var(--amber);
}

.row.urgency-red {
  border-left-color: var(--red);
}

.row:hover {
  background: var(--panel-2);
}

.col-main {
  display: flex;
  align-items: baseline;
  gap: 8px;
  min-width: 0;
}

.row-time {
  color: var(--ink);
  font-size: 13px;
  font-weight: 600;
}

.row-theme {
  overflow: hidden;
  font-size: 13px;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.row-room {
  color: var(--muted);
  font-size: 11px;
}

.col-progress {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 12px;
}

.bar {
  flex: 1;
  height: 6px;
  border-radius: 999px;
  background: var(--line-2);
  overflow: hidden;
}

.bar i {
  display: block;
  height: 100%;
  background: var(--brand);
}

.diff {
  color: var(--muted);
  font-size: 11px;
}

.diff.one {
  color: var(--amber);
}

.col-deadline {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.remain.amber {
  color: var(--amber);
}

.remain.red {
  color: var(--red);
}

.col-paid {
  color: var(--muted);
  font-size: 11px;
}

.col-remind {
  display: flex;
  flex-direction: column;
  gap: 2px;
  align-items: flex-start;
}

.remind-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--muted);
  font-size: 11px;
  cursor: pointer;
}

.remind-btn:disabled {
  color: var(--faint);
  cursor: not-allowed;
}

.remind-dot {
  width: 6px;
  height: 6px;
  border: 1px solid currentColor;
  border-radius: 50%;
}

.remind--reminded {
  color: var(--amber);
}

.remind--read {
  color: var(--green, #4caf7d);
}

.remind-log {
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--brand);
  font-size: 10.5px;
  cursor: pointer;
}

.col-action {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 6px;
}

.action-primary,
.action-ghost,
.action-disabled,
.action-danger {
  height: 32px;
  padding: 0 12px;
  border-radius: 6px;
  font-size: 11.5px;
  cursor: pointer;
}

.action-primary {
  border: 1px solid var(--brand-line);
  background: var(--brand-tint);
  color: var(--brand);
  font-weight: 600;
}

.action-ghost {
  border: 1px solid var(--line);
  background: var(--panel);
  color: var(--ink-2);
}

.action-disabled {
  border: 1px solid var(--line-2);
  background: var(--panel-2);
  color: var(--faint);
  cursor: not-allowed;
}

.action-danger {
  border: 0;
  background: transparent;
  color: var(--red);
}

.empty {
  padding: 40px 16px;
  border: 1px dashed var(--line);
  border-radius: 10px;
  color: var(--muted);
  font-size: 12px;
  text-align: center;
}

.link {
  margin-left: 8px;
  border: 0;
  background: transparent;
  color: var(--brand);
  font-size: 12px;
  text-decoration: underline;
  cursor: pointer;
}

.detail-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
}

.section {
  margin: 12px 0 4px;
  padding-bottom: 4px;
  border-bottom: 1px solid var(--line-2);
  color: var(--muted);
  font-size: 11px;
}

.order-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 0;
  border-bottom: 1px dashed var(--line-2);
  font-size: 12px;
}

.detail-actions {
  display: flex;
  gap: 8px;
  margin-top: 12px;
}

.impact {
  display: grid;
  gap: 6px;
  margin-bottom: 12px;
  padding: 10px;
  border-radius: 8px;
  background: var(--panel-2);
  font-size: 12px;
}

.impact div {
  display: flex;
  justify-content: space-between;
}

.impact span {
  color: var(--muted);
}

.confirm-box {
  margin-top: 10px;
}

@media (max-width: 1139px) {
  .row {
    grid-template-columns: minmax(150px, 1fr) 130px 120px 108px;
  }

  .col-paid,
  .col-deadline {
    display: none;
  }
}
</style>
