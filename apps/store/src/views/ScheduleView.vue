<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { ElMessage, ElMessageBox } from 'element-plus';
import { ArrowLeft, ArrowRight, Plus, Refresh } from '@element-plus/icons-vue';
import StatusPill from '@/components/StatusPill.vue';
import {
  slotsApi,
  type CastingAutoAssignResult,
  type CastingBoard,
  type CastingBoardOrder,
  type SlotConflictResult,
} from '@/api/slots';
import { shopsApi } from '@/api/shops';
import { checklistsApi } from '@/api/ops';
import { useShopStore } from '@/stores/shop';
import { cashierState, openCashier } from '@/utils/cashier';
import type { Room, Slot, SlotDetail, Staff, Theme } from '@/types/domain';
import {
  addDaysStr,
  dateTime,
  dayLabel,
  money,
  ROLE_TYPE_LABELS,
  SALE_MODE_LABELS,
  SLOT_STATUS,
  timeOf,
  todayStr,
} from '@/utils/format';
import {
  blocksLayoutWidth,
  buildBoardRows,
  calcPpm,
  currentTimePx,
  DAY_START_HOUR,
  type SlotBlock,
} from '@/utils/schedule';

const router = useRouter();
const shopStore = useShopStore();

const END_HOUR = 24;

const date = ref(todayStr());
const rooms = ref<Room[]>([]);
const slots = ref<Slot[]>([]);
const themes = ref<Theme[]>([]);
const staff = ref<Staff[]>([]);
const loading = ref(false);
const statusFilter = ref('');
const themeFilter = ref('');
const riskOnly = ref(false);
const freeOnly = ref(false);

const drawerOpen = ref(false);
const detail = ref<SlotDetail | null>(null);
const conflicts = ref<SlotConflictResult | null>(null);
const activeTab = ref('overview');
const detailLoading = ref(false);

const conflictOpen = ref(false);
const conflictBlock = ref<SlotBlock | null>(null);

const createOpen = ref(false);
const createForm = reactive({
  themeId: '',
  roomId: '',
  date: todayStr(),
  time: '19:00',
  saleMode: 'MIXED',
  packagePrice: 0,
  seatPrice: 0,
  bufferMin: 30,
  minPlayers: 4,
  maxPlayers: 8,
  note: '',
  publishNow: true,
});

const assignOpen = ref(false);
const assignForm = reactive({
  roleType: 'DM',
  staffId: '',
  characterName: '',
  feeAmount: 0,
});

const boardRef = ref<HTMLElement | null>(null);
const boardWidth = ref(720);
let boardObserver: ResizeObserver | null = null;
const nowTick = ref(Date.now());

// B2.6 二期：本场选角工作台
const casting = ref<CastingBoard | null>(null);
const castingLoading = ref(false);
const castDialogOpen = ref(false);
const castSaving = ref(false);
const castForm = reactive({ characterId: '', orderId: '' });
const releaseOpen = ref(false);
const releaseSaving = ref(false);
const releaseForm = reactive({ orderId: '', orderNo: '', reason: '' });
const rejectOpen = ref(false);
const rejectSaving = ref(false);
const rejectForm = reactive({ orderId: '', orderNo: '', playerName: '', reason: '' });
const changeRejectOpen = ref(false);
const changeRejectSaving = ref(false);
const changeRejectForm = reactive({ orderId: '', orderNo: '', playerName: '', reason: '' });
const changeApproving = ref(false);
const autoAssigning = ref(false);
const autoResult = ref<CastingAutoAssignResult | null>(null);

function payStatusText(status: string): string {
  return status === 'PAID' ? '已付款' : status === 'PARTIAL' ? '部分付款' : '未付款';
}

async function loadCasting(slotId: string): Promise<void> {
  castingLoading.value = true;
  try {
    casting.value = await slotsApi.castingBoard(slotId);
  } catch (err) {
    ElMessage.error((err as Error).message);
    casting.value = null;
  } finally {
    castingLoading.value = false;
  }
}

watch(activeTab, (tab) => {
  if (tab === 'casting' && detail.value) {
    void loadCasting(detail.value.slot.id);
  }
});

function openCastAssign(characterId?: string, orderId?: string): void {
  if (!casting.value?.window.operable) {
    ElMessage.warning(casting.value?.window.blockedReason ?? '当前场次不可调整角色');
    return;
  }
  castForm.characterId = characterId ?? '';
  castForm.orderId = orderId ?? '';
  castDialogOpen.value = true;
}

async function submitCastAssign(): Promise<void> {
  if (!detail.value) return;
  if (!castForm.characterId || !castForm.orderId) {
    ElMessage.warning('请选择角色与订单');
    return;
  }
  castSaving.value = true;
  try {
    casting.value = await slotsApi.castingAssign(detail.value.slot.id, {
      characterId: castForm.characterId,
      orderId: castForm.orderId,
    });
    castDialogOpen.value = false;
    ElMessage.success('已分配，玩家端立即生效');
    void load();
  } catch (err) {
    ElMessage.error((err as Error).message);
  } finally {
    castSaving.value = false;
  }
}

function openRelease(orderId: string, orderNo: string): void {
  if (!casting.value?.window.operable) {
    ElMessage.warning(casting.value?.window.blockedReason ?? '当前场次不可调整角色');
    return;
  }
  releaseForm.orderId = orderId;
  releaseForm.orderNo = orderNo;
  releaseForm.reason = '';
  releaseOpen.value = true;
}

async function submitRelease(): Promise<void> {
  if (!detail.value) return;
  if (releaseForm.reason.trim().length < 2) {
    ElMessage.warning('请填写释放原因（至少 2 个字），玩家会看到');
    return;
  }
  releaseSaving.value = true;
  try {
    casting.value = await slotsApi.castingRelease(detail.value.slot.id, {
      orderId: releaseForm.orderId,
      reason: releaseForm.reason.trim(),
    });
    releaseOpen.value = false;
    ElMessage.success('已释放，角色回到可分配池');
  } catch (err) {
    ElMessage.error((err as Error).message);
  } finally {
    releaseSaving.value = false;
  }
}

/** 拒绝并说明：原因 ≥5 字，玩家端显示「未匹配 + 原因」 */
function openReject(order: CastingBoardOrder): void {
  if (!casting.value?.window.operable) {
    ElMessage.warning(casting.value?.window.blockedReason ?? '当前场次不可调整角色');
    return;
  }
  rejectForm.orderId = order.orderId;
  rejectForm.orderNo = order.orderNo;
  rejectForm.playerName = order.playerName;
  rejectForm.reason = '';
  rejectOpen.value = true;
}

async function submitReject(): Promise<void> {
  if (!detail.value) return;
  if (rejectForm.reason.trim().length < 5) {
    ElMessage.warning('请填写拒绝原因（至少 5 个字），玩家会看到');
    return;
  }
  rejectSaving.value = true;
  try {
    casting.value = await slotsApi.castingReject(detail.value.slot.id, {
      orderId: rejectForm.orderId,
      reason: rejectForm.reason.trim(),
    });
    rejectOpen.value = false;
    ElMessage.success('已拒绝，玩家端显示「未匹配」及原因');
  } catch (err) {
    ElMessage.error((err as Error).message);
  } finally {
    rejectSaving.value = false;
  }
}

/** 同意玩家更换：释放旧角色，玩家可重新登记；不影响其他角色 */
async function approveChange(orderId: string, orderNo: string, playerName: string): Promise<void> {
  if (!detail.value) return;
  if (!casting.value?.window.operable) {
    ElMessage.warning(casting.value?.window.blockedReason ?? '当前场次不可调整角色');
    return;
  }
  try {
    await ElMessageBox.confirm(
      `同意 ${orderNo}（${playerName}）的更换申请后，当前角色会释放并回到可分配池，玩家可重新登记。确认同意？`,
      '同意更换申请',
      { confirmButtonText: '确认同意', cancelButtonText: '取消', type: 'warning' },
    );
  } catch {
    return;
  }
  changeApproving.value = true;
  try {
    casting.value = await slotsApi.castingApproveChange(detail.value.slot.id, { orderId });
    ElMessage.success('已同意更换，角色已释放，可继续为玩家改派');
  } catch (err) {
    ElMessage.error((err as Error).message);
  } finally {
    changeApproving.value = false;
  }
}

function openChangeReject(orderId: string, orderNo: string, playerName: string): void {
  if (!casting.value?.window.operable) {
    ElMessage.warning(casting.value?.window.blockedReason ?? '当前场次不可调整角色');
    return;
  }
  changeRejectForm.orderId = orderId;
  changeRejectForm.orderNo = orderNo;
  changeRejectForm.playerName = playerName;
  changeRejectForm.reason = '';
  changeRejectOpen.value = true;
}

async function submitChangeReject(): Promise<void> {
  if (!detail.value) return;
  if (changeRejectForm.reason.trim().length < 5) {
    ElMessage.warning('请填写拒绝原因（至少 5 个字），玩家会看到');
    return;
  }
  changeRejectSaving.value = true;
  try {
    casting.value = await slotsApi.castingRejectChange(detail.value.slot.id, {
      orderId: changeRejectForm.orderId,
      reason: changeRejectForm.reason.trim(),
    });
    changeRejectOpen.value = false;
    ElMessage.success('已拒绝更换申请，玩家仍保留当前角色');
  } catch (err) {
    ElMessage.error((err as Error).message);
  } finally {
    changeRejectSaving.value = false;
  }
}

/** 一键按第一意愿分配：成功、冲突、被拒绝跳过都展示，不静默跳过/覆盖 */
async function runAutoAssign(overrideReject = false): Promise<void> {
  if (!detail.value) return;
  autoAssigning.value = true;
  try {
    const result = await slotsApi.castingAutoAssign(detail.value.slot.id, { overrideReject });
    autoResult.value = result;
    ElMessage.success(
      `已分配 ${result.stats.assignedCount} 单，冲突 ${result.stats.conflictCount} 单` +
        (result.stats.skippedRejectedCount
          ? `，跳过已拒绝 ${result.stats.skippedRejectedCount} 单`
          : ''),
    );
    await loadCasting(detail.value.slot.id);
  } catch (err) {
    ElMessage.error((err as Error).message);
  } finally {
    autoAssigning.value = false;
  }
}

/** 店长二次确认后才覆盖「已拒绝」的单 */
async function confirmOverrideReject(): Promise<void> {
  const count = autoResult.value?.skippedRejected.length ?? 0;
  if (!count) return;
  try {
    await ElMessageBox.confirm(
      `有 ${count} 单已被门店拒绝，覆盖后会给这些单重新分配角色，玩家端「未匹配」将被替换。确认覆盖？`,
      '覆盖已拒绝的订单',
      { confirmButtonText: '确认覆盖并分配', cancelButtonText: '不覆盖', type: 'warning' },
    );
  } catch {
    return;
  }
  await runAutoAssign(true);
}

/** 撤销本次一键分配：只撤 source=AUTO，人工分配不动 */
async function undoAutoAssign(): Promise<void> {
  if (!detail.value || !casting.value?.autoBatchId) return;
  try {
    await ElMessageBox.confirm(
      '将撤销本场最近一次「一键按第一意愿」的分配，人工分配的角色不受影响。确认撤销？',
      '撤销一键分配',
      { confirmButtonText: '确认撤销', cancelButtonText: '取消', type: 'warning' },
    );
  } catch {
    return;
  }
  autoAssigning.value = true;
  try {
    const result = await slotsApi.castingUndoAutoAssign(detail.value.slot.id, {
      autoBatchId: casting.value.autoBatchId,
    });
    autoResult.value = null;
    ElMessage.success(`已撤销 ${result.stats.undoneCount} 单自动分配`);
    await loadCasting(detail.value.slot.id);
  } catch (err) {
    ElMessage.error((err as Error).message);
  } finally {
    autoAssigning.value = false;
  }
}

const hours = Array.from({ length: END_HOUR - DAY_START_HOUR + 1 }, (_, index) => DAY_START_HOUR + index);
const ppm = computed(() => calcPpm(boardWidth.value));
const layoutWidth = computed(() => blocksLayoutWidth(ppm.value));

const riskCount = computed(
  () =>
    slots.value.filter(
      (slot) =>
        slot.status === 'LOCKED' ||
        (slot.status === 'CONFIRMED' && new Date(slot.startAt).getTime() - Date.now() < 30 * 60 * 1000),
    ).length,
);
const freeCount = computed(
  () => slots.value.filter((slot) => slot.status === 'PUBLISHED' && slot.remainingSeats > 0).length,
);

const filteredSlots = computed(() =>
  slots.value.filter((slot) => {
    if (statusFilter.value && slot.status !== statusFilter.value) return false;
    if (themeFilter.value && slot.themeId !== themeFilter.value) return false;
    if (riskOnly.value && slot.status !== 'LOCKED' && slot.status !== 'CONFIRMED') return false;
    if (freeOnly.value && !(slot.status === 'PUBLISHED' && slot.remainingSeats > 0)) return false;
    return true;
  }),
);

const rows = computed(() =>
  buildBoardRows(
    rooms.value.map((room) => ({
      id: room.id,
      name: room.name,
      capacity: room.capacity,
      bufferMin: room.bufferMin,
    })),
    filteredSlots.value,
    ppm.value,
  ),
);

const timelineLeft = computed(() => {
  const px = currentTimePx(ppm.value, new Date(nowTick.value));
  return date.value === todayStr() ? px : null;
});

const legendItems = [
  { status: 'available', label: '可约' },
  { status: 'pending', label: '待成局' },
  { status: 'confirmed', label: '已成局' },
  { status: 'in_progress', label: '进行中' },
  { status: 'resetting', label: '待复位' },
  { status: 'conflict', label: '冲突' },
] as const;

const assignCandidates = computed(() =>
  staff.value.filter((item) => item.roleTypes.includes(assignForm.roleType)),
);

const selectedTheme = computed(() => themes.value.find((item) => item.id === createForm.themeId));

async function load(): Promise<void> {
  const shopId = shopStore.activeShopId || shopStore.activeShop?.id;
  if (!shopId) {
    return;
  }
  loading.value = true;
  try {
    const [slotResult, roomList, themeList, staffList] = await Promise.all([
      slotsApi.list(shopId, { from: date.value, to: date.value }),
      shopsApi.rooms(shopId),
      shopsApi.themes(shopId),
      shopsApi.staff(shopId),
    ]);
    slots.value = slotResult.list;
    rooms.value = roomList;
    themes.value = themeList;
    staff.value = staffList;
  } finally {
    loading.value = false;
  }
}

async function openDetail(slotId: string): Promise<void> {
  drawerOpen.value = true;
  activeTab.value = 'overview';
  casting.value = null;
  autoResult.value = null;
  detailLoading.value = true;
  try {
    const [slotDetail, conflict] = await Promise.all([
      slotsApi.detail(slotId),
      slotsApi.conflicts(slotId),
    ]);
    detail.value = slotDetail;
    conflicts.value = conflict;
  } finally {
    detailLoading.value = false;
  }
}

function openBlock(block: SlotBlock): void {
  if (block.conflict) {
    conflictBlock.value = block;
    conflictOpen.value = true;
    return;
  }
  void openDetail(block.slots[0].id);
}

function openConflictSlot(slotId: string): void {
  conflictOpen.value = false;
  void openDetail(slotId);
}

async function refreshDetail(): Promise<void> {
  if (detail.value) {
    await openDetail(detail.value.slot.id);
  }
  await load();
}

function shiftDate(days: number): void {
  date.value = addDaysStr(date.value, days);
}

function openCreate(roomId?: string, hour?: number): void {
  Object.assign(createForm, {
    themeId: themes.value[0]?.id ?? '',
    roomId: roomId ?? rooms.value[0]?.id ?? '',
    date: date.value,
    time: hour !== undefined ? `${String(hour).padStart(2, '0')}:00` : '19:00',
    saleMode: 'MIXED',
    packagePrice: 0,
    seatPrice: 0,
    bufferMin: 30,
    minPlayers: 4,
    maxPlayers: 8,
    note: '',
    publishNow: true,
  });
  createOpen.value = true;
}

watch(
  () => createForm.themeId,
  () => {
    const theme = selectedTheme.value;
    if (!theme) {
      return;
    }
    createForm.packagePrice = theme.pricePackage / 100;
    createForm.seatPrice = theme.priceSeat / 100;
    createForm.bufferMin = theme.bufferMin;
    createForm.minPlayers = theme.minPlayers;
    createForm.maxPlayers = theme.maxPlayers;
  },
  { immediate: true },
);

async function submitCreate(): Promise<void> {
  const shopId = shopStore.activeShopId;
  if (!createForm.themeId || !createForm.roomId) {
    ElMessage.warning('请选择主题与场地');
    return;
  }
  const payload = {
    shopId,
    themeId: createForm.themeId,
    roomId: createForm.roomId,
    startAt: `${createForm.date}T${createForm.time}:00+08:00`,
    saleMode: createForm.saleMode,
    packagePrice: Math.round(createForm.packagePrice * 100),
    seatPrice: Math.round(createForm.seatPrice * 100),
    bufferMin: createForm.bufferMin,
    minPlayers: createForm.minPlayers,
    maxPlayers: createForm.maxPlayers,
    note: createForm.note || undefined,
  };

  loading.value = true;
  try {
    const created = await slotsApi.create(payload);
    if (createForm.publishNow) {
      await slotsApi.publish(created.slot.id);
    }
    ElMessage.success(createForm.publishNow ? '场次已创建并发布' : '草稿已保存');
    createOpen.value = false;
    await load();
  } finally {
    loading.value = false;
  }
}

async function publishSlot(): Promise<void> {
  if (!detail.value) {
    return;
  }
  await slotsApi.publish(detail.value.slot.id);
  ElMessage.success('场次已发布');
  await refreshDetail();
}

async function startSlot(): Promise<void> {
  if (!detail.value) {
    return;
  }
  await slotsApi.start(detail.value.slot.id);
  ElMessage.success('已开场');
  await refreshDetail();
}

async function completeSlot(): Promise<void> {
  if (!detail.value) {
    return;
  }
  await slotsApi.complete(detail.value.slot.id);
  ElMessage.success('已结束，进入待复位');
  await refreshDetail();
}

async function cancelSlot(): Promise<void> {
  if (!detail.value) {
    return;
  }
  const { value } = await ElMessageBox.prompt('请输入取消原因（会写审计并通知已付款玩家）', '取消场次', {
    inputValue: '门店调整排期',
    confirmButtonText: '确认取消',
    cancelButtonText: '返回',
  });
  await slotsApi.cancel(detail.value.slot.id, value);
  ElMessage.success('场次已取消');
  await refreshDetail();
}

async function forceConfirm(): Promise<void> {
  if (!detail.value) {
    return;
  }
  const { value } = await ElMessageBox.prompt('还差 1 人，确认放行成局？请填写原因', '手动放行', {
    inputValue: '老玩家复购，差 1 人放行',
    confirmButtonText: '放行成局',
    cancelButtonText: '返回',
  });
  await slotsApi.forceConfirm(detail.value.slot.id, value);
  ElMessage.success('已手动放行，场次成局');
  await refreshDetail();
}

async function dissolveGroup(): Promise<void> {
  if (!detail.value) {
    return;
  }
  const { value } = await ElMessageBox.prompt('解散后将为已付款玩家发起退款，请填写原因', '解散拼场', {
    inputValue: '拼场未成局，解散并退款',
    confirmButtonText: '确认解散',
    cancelButtonText: '返回',
  });
  await slotsApi.dissolve(detail.value.slot.id, value);
  ElMessage.success('已解散并进入退款流程');
  await refreshDetail();
}

function openAssign(roleType = 'DM'): void {
  assignForm.roleType = roleType;
  assignForm.staffId = '';
  assignForm.characterName = '';
  assignForm.feeAmount = 0;
  assignOpen.value = true;
}

watch(
  () => assignForm.roleType,
  () => {
    assignForm.staffId = assignCandidates.value[0]?.id ?? '';
    assignForm.feeAmount = (assignCandidates.value[0]?.perShowFee ?? 0) / 100;
  },
  { immediate: true },
);

watch(
  () => assignForm.staffId,
  () => {
    const person = staff.value.find((item) => item.id === assignForm.staffId);
    assignForm.feeAmount = (person?.perShowFee ?? 0) / 100;
  },
);

async function submitAssign(): Promise<void> {
  if (!detail.value || !assignForm.staffId) {
    ElMessage.warning('请选择人员');
    return;
  }
  await slotsApi.assign(detail.value.slot.id, {
    roleType: assignForm.roleType,
    staffId: assignForm.staffId,
    characterName: assignForm.characterName || undefined,
    feeAmount: Math.round(assignForm.feeAmount * 100),
  });
  ElMessage.success('已派单，等待人员确认');
  assignOpen.value = false;
  await refreshDetail();
}

function goChecklist(): void {
  if (!detail.value) {
    return;
  }
  void router.push({ name: 'checklist', query: { slotId: detail.value.slot.id } });
}

async function openChecklist(): Promise<void> {
  if (!detail.value) {
    return;
  }
  await checklistsApi.get(detail.value.slot.id, 'OPEN');
  goChecklist();
}

function measureBoard(): void {
  if (boardRef.value) {
    boardWidth.value = boardRef.value.clientWidth - 24;
  }
}

let clockTimer: number | null = null;
onMounted(async () => {
  await shopStore.ensureLoaded();
  await load();
  measureBoard();
  if (typeof ResizeObserver !== 'undefined' && boardRef.value) {
    boardObserver = new ResizeObserver(() => measureBoard());
    boardObserver.observe(boardRef.value);
  }
  clockTimer = window.setInterval(() => {
    nowTick.value = Date.now();
  }, 60_000);
});

onBeforeUnmount(() => {
  boardObserver?.disconnect();
  if (clockTimer !== null) {
    window.clearInterval(clockTimer);
  }
});

watch(date, load);

// C-01：收银台开单成功后刷新排期与当前抽屉，避免名额/订单数滞后
watch(
  () => cashierState.version,
  async () => {
    await load();
    if (drawerOpen.value && detail.value) {
      await openDetail(detail.value.slot.id);
    }
  },
);
</script>

<template>
  <div class="page">
    <div class="page-head">
      <div>
        <div class="page-title">排期看板</div>
        <div class="page-sub">房间 × 时间轴按天查看，点击场次打开抽屉处理订单、派单与检查</div>
      </div>
      <div class="toolbar">
        <el-button-group>
          <el-button @click="shiftDate(-1)"><el-icon><ArrowLeft /></el-icon></el-button>
          <el-button @click="date = todayStr()">今天</el-button>
          <el-button @click="shiftDate(1)"><el-icon><ArrowRight /></el-icon></el-button>
        </el-button-group>
        <el-date-picker
          v-model="date"
          type="date"
          value-format="YYYY-MM-DD"
          :clearable="false"
          style="width: 140px"
        />
        <el-select v-model="themeFilter" placeholder="全部主题" clearable style="width: 130px">
          <el-option v-for="theme in themes" :key="theme.id" :label="theme.name" :value="theme.id" />
        </el-select>
        <el-select v-model="statusFilter" placeholder="全部状态" clearable style="width: 120px">
          <el-option v-for="(item, key) in SLOT_STATUS" :key="key" :label="item.label" :value="key" />
        </el-select>
        <el-button :loading="loading" @click="load"><el-icon><Refresh /></el-icon></el-button>
        <el-button type="primary" @click="openCreate()"><el-icon><Plus /></el-icon>新建场次</el-button>
      </div>
    </div>

    <div class="card board" ref="boardRef">
      <div class="board-head">
        <div class="board-date">{{ dayLabel(date) }}</div>
        <div class="filter-chips">
          <button class="chip" :class="{ on: riskOnly }" @click="riskOnly = !riskOnly">
            仅看风险 <span class="mono">{{ riskCount }}</span>
          </button>
          <button class="chip" :class="{ on: freeOnly }" @click="freeOnly = !freeOnly">
            仅看有空位 <span class="mono">{{ freeCount }}</span>
          </button>
          <button v-if="riskOnly || freeOnly" class="chip chip--clear" @click="riskOnly = false; freeOnly = false">
            清除筛选
          </button>
        </div>
      </div>

      <div class="board-scroll">
        <div class="board-inner" :style="{ width: `${layoutWidth + 64}px` }">
          <div class="timeline-head">
            <div class="room-col">场地</div>
            <div class="hours" :style="{ width: `${layoutWidth}px` }">
              <span
                v-for="hour in hours"
                :key="hour"
                class="hour"
                :style="{ left: `${(hour - DAY_START_HOUR) * 60 * ppm}px` }"
              >
                {{ String(hour).padStart(2, '0') }}:00
              </span>
            </div>
          </div>

          <div v-for="row in rows" :key="row.roomId" class="timeline-row">
            <div class="room-col room-col--row">
              <div class="room-name" :title="row.roomName">{{ row.roomName }}</div>
              <div class="room-sub">{{ row.capacity }} 人 · {{ row.bufferMin }}′</div>
            </div>
            <div class="lane" :style="{ width: `${layoutWidth}px` }">
              <div class="grid-lines">
                <span
                  v-for="hour in hours"
                  :key="hour"
                  class="grid-line"
                  :style="{ left: `${(hour - DAY_START_HOUR) * 60 * ppm}px` }"
                />
              </div>

              <i
                v-if="timelineLeft !== null"
                class="now-line"
                :style="{ left: `${timelineLeft}px` }"
                aria-hidden="true"
              />

              <button
                v-for="block in row.blocks"
                :key="block.key"
                class="slot"
                :data-status="block.status"
                :data-tier="block.tier"
                :style="{ left: `${block.leftPx}px`, width: `${block.widthPx}px` }"
                :title="
                  block.conflict
                    ? `${block.label} · ${block.conflictReason}`
                    : `${block.startLabel} ${block.slots[0].themeName} ${block.label} ${block.sold}/${block.capacity}`
                "
                :aria-label="
                  block.conflict
                    ? block.label
                    : `${block.startLabel} ${block.slots[0].themeName} ${block.label} ${block.sold}/${block.capacity}`
                "
                @click="openBlock(block)"
              >
                <template v-if="block.conflict">
                  <div class="slot-line slot-line--strong">
                    ! {{ block.tier === 'A' ? block.label : `冲突 · ${block.slots.length} 场` }}
                  </div>
                  <template v-if="block.tier === 'A'">
                    <div class="conflict-item" v-for="slot in block.slots" :key="slot.id">
                      {{ timeOf(slot.startAt) }} {{ slot.themeName }} {{ slot.durationMin }}′
                      {{ slot.soldSeats }}/{{ slot.maxPlayers }}
                      {{ SLOT_STATUS[slot.status]?.label ?? slot.status }}
                    </div>
                    <div class="slot-line slot-line--muted">{{ block.conflictReason }}</div>
                  </template>
                </template>
                <template v-else>
                  <div class="slot-line slot-line--time">
                    <span class="mono">{{ block.tier === 'A' ? `${block.startLabel}–${block.endLabel}` : block.startLabel }}</span>
                    <span v-if="block.tier !== 'A'" class="slot-dot" />
                    <span v-if="block.tier === 'A'" class="slot-cap mono">{{ block.sold }}/{{ block.capacity }}</span>
                    <span v-else-if="block.tier === 'B'" class="slot-short">{{ block.shortLabel }}</span>
                  </div>
                  <div v-if="block.tier === 'A'" class="slot-theme">{{ block.slots[0].themeName }}</div>
                  <div v-if="block.tier === 'A'" class="slot-line slot-line--state">
                    <span>{{ block.label }}</span>
                    <span class="slot-dm">{{ block.dmName || '' }}</span>
                  </div>
                  <div v-else-if="block.tier === 'B'" class="slot-line slot-line--sub">{{ block.label }}</div>
                  <div v-if="block.tier === 'C' && block.widthPx >= 33" class="slot-line slot-line--micro mono">
                    {{ block.startLabel }}
                  </div>
                  <i v-if="block.connectedToPrev" class="joint-chip">连场</i>
                </template>
              </button>

              <button class="lane-add" @click="openCreate(row.roomId, 19)">+</button>
            </div>
          </div>

          <div v-if="!rooms.length" class="empty">暂无场地数据，请先在基础配置中创建场地</div>
        </div>
      </div>

      <div class="legend">
        <span v-for="item in legendItems" :key="item.status" class="legend-item">
          <i class="legend-swatch" :data-status="item.status" />
          {{ item.label }}
        </span>
        <el-popover placement="top" trigger="click" width="180">
          <template #reference>
            <button class="legend-more">更多状态</button>
          </template>
          <div class="legend-more-list">
            <span><i class="legend-swatch" data-status="neutral" />草稿 / 已完成</span>
            <span><i class="legend-swatch" data-status="neutral" />已取消（默认隐藏）</span>
          </div>
        </el-popover>
      </div>
    </div>

    <el-drawer v-model="conflictOpen" size="560px" title="冲突详情" destroy-on-close>
      <template v-if="conflictBlock">
        <div class="hint-bar warn">
          {{ conflictBlock.conflictReason }} · 共 {{ conflictBlock.slots.length }} 场重叠
          {{ conflictBlock.overlapMin }} 分钟
        </div>
        <div
          v-for="slot in conflictBlock.slots"
          :key="slot.id"
          class="conflict-row"
          @click="openConflictSlot(slot.id)"
        >
          <div>
            <div class="strong">{{ timeOf(slot.startAt) }}–{{ timeOf(slot.endAt) }} · {{ slot.themeName }}</div>
            <div class="small muted">
              {{ slot.roomName }} · {{ slot.durationMin }} 分钟 · {{ slot.soldSeats }}/{{ slot.maxPlayers }} 人
            </div>
          </div>
          <StatusPill kind="slot" :status="slot.status" size="sm" />
        </div>
        <div class="small muted mt">处理方式：改期 / 换房 / 取消，请进入任一场次抽屉操作。</div>
      </template>
    </el-drawer>

    <el-drawer v-model="drawerOpen" size="640px" :with-header="false" destroy-on-close>
      <div v-if="detail" class="drawer">
        <div class="drawer-head">
          <div>
            <div class="drawer-title">{{ detail.slot.themeName }}</div>
            <div class="drawer-sub">
              {{ dateTime(detail.slot.startAt) }} · {{ detail.slot.roomName }} ·
              {{ SALE_MODE_LABELS[detail.slot.saleMode] }}
            </div>
          </div>
          <StatusPill kind="slot" :status="detail.slot.status" />
        </div>

        <div class="drawer-actions">
          <el-button
            v-if="['PUBLISHED', 'LOCKED', 'CONFIRMED'].includes(detail.slot.status)"
            size="small"
            type="primary"
            plain
            @click="openCashier(detail.slot.id)"
          >
            代客开单
          </el-button>
          <el-button v-if="detail.slot.status === 'DRAFT'" type="primary" size="small" @click="publishSlot">
            发布场次
          </el-button>
          <el-button
            v-if="['PUBLISHED', 'LOCKED', 'CONFIRMED'].includes(detail.slot.status)"
            size="small"
            @click="openAssign('DM')"
          >
            派单
          </el-button>
          <el-button
            v-if="['LOCKED', 'PUBLISHED'].includes(detail.slot.status)"
            size="small"
            type="warning"
            plain
            @click="forceConfirm"
          >
            差 1 人放行
          </el-button>
          <el-button
            v-if="['LOCKED', 'PUBLISHED'].includes(detail.slot.status)"
            size="small"
            type="danger"
            plain
            @click="dissolveGroup"
          >
            解散退款
          </el-button>
          <el-button v-if="detail.slot.status === 'CONFIRMED'" type="primary" size="small" @click="startSlot">
            开场
          </el-button>
          <el-button v-if="detail.slot.status === 'IN_PROGRESS'" size="small" @click="completeSlot">
            结束并复位
          </el-button>
          <el-button
            v-if="['CONFIRMED', 'IN_PROGRESS', 'RESETTING'].includes(detail.slot.status)"
            size="small"
            @click="goChecklist"
          >
            现场检查
          </el-button>
          <el-button
            v-if="!['CANCELLED', 'DONE'].includes(detail.slot.status)"
            size="small"
            type="danger"
            text
            @click="cancelSlot"
          >
            取消场次
          </el-button>
        </div>

        <div class="stats">
          <div><span class="muted">已售</span> {{ detail.slot.soldSeats }}/{{ detail.slot.maxPlayers }}</div>
          <div><span class="muted">包场价</span> {{ money(detail.slot.packagePrice) }}</div>
          <div><span class="muted">人均</span> {{ money(detail.slot.seatPrice) }}</div>
          <div>
            <span class="muted">拼场截止</span>
            {{ detail.slot.groupDeadline ? timeOf(detail.slot.groupDeadline) : '包场无' }}
          </div>
        </div>

        <el-tabs v-model="activeTab" class="drawer-tabs">
          <el-tab-pane label="概览" name="overview">
            <div class="section-title">人员需求与到岗</div>
            <div v-for="role in detail.roles" :key="role.roleType" class="role-row">
              <span>{{ ROLE_TYPE_LABELS[role.roleType] ?? role.roleType }} × {{ role.count }}</span>
              <span class="small muted">
                已确认
                {{
                  detail.tasks.filter(
                    (task) =>
                      task.roleType === role.roleType &&
                      ['CONFIRMED', 'CHECKED_IN', 'DONE'].includes(task.status),
                  ).length
                }}
                / {{ role.count }}
              </span>
              <el-button size="small" text type="primary" @click="openAssign(role.roleType)">派单</el-button>
            </div>
            <div v-if="conflicts?.roomConflicts.length" class="hint-bar warn">
              检测到场地时段冲突：{{ conflicts.roomConflicts.length }} 条，请调整排期
            </div>
          </el-tab-pane>

          <el-tab-pane :label="`订单 ${detail.orders.length}`" name="orders">
            <div v-if="detail.orders.length">
              <div v-for="order in detail.orders" :key="String(order.id)" class="list-row">
                <div>
                  <div class="strong">{{ order.orderNo }} · {{ order.contactName }}</div>
                  <div class="small muted">
                    {{ order.mode === 'PACKAGE' ? '包场' : '拼场' }} · {{ order.seats }} 人 · 总额
                    {{ money(Number(order.totalAmount)) }} · 已付 {{ money(Number(order.paidAmount)) }}
                  </div>
                </div>
                <StatusPill kind="order" :status="String(order.status)" size="sm" />
              </div>
            </div>
            <div v-else class="empty">暂无订单</div>
          </el-tab-pane>

          <el-tab-pane :label="`人员 ${detail.tasks.length}`" name="tasks">
            <div v-if="detail.tasks.length">
              <div v-for="task in detail.tasks" :key="task.id" class="list-row">
                <div>
                  <div class="strong">{{ task.staffName }} · {{ ROLE_TYPE_LABELS[task.roleType] }}</div>
                  <div class="small muted">
                    {{ task.characterName || '角色待定' }} · 费用 {{ money(task.feeAmount) }}
                  </div>
                </div>
                <el-tag size="small" :type="task.status === 'CONFIRMED' ? 'primary' : 'warning'">
                  {{ task.status === 'PENDING' ? '待确认' : task.status === 'CONFIRMED' ? '已确认' : task.status }}
                </el-tag>
              </div>
            </div>
            <div v-else class="empty">暂无派单，点击上方「派单」安排人员</div>
          </el-tab-pane>

          <el-tab-pane :label="`选角 ${casting ? casting.stats.assignedCount : 0}/${casting ? casting.stats.characterCount : detail ? '…' : 0}`" name="casting">
            <div v-if="castingLoading" class="empty">加载中…</div>
            <div v-else-if="casting">
              <div class="cast-stats">
                <span>角色 {{ casting.stats.assignedCount }}/{{ casting.stats.characterCount }} 已定</span>
                <span>意愿 {{ casting.stats.orderCount }} 单 · 待处理 {{ casting.stats.pendingOrderCount }}</span>
                <span v-if="casting.stats.unmatchedOrderCount">未匹配 {{ casting.stats.unmatchedOrderCount }}</span>
                <span v-if="!casting.window.operable" class="cast-lock">{{ casting.window.blockedReason }}</span>
                <el-button
                  size="small"
                  class="cast-auto"
                  :loading="autoAssigning"
                  :disabled="!casting.window.operable || !casting.stats.pendingOrderCount"
                  @click="runAutoAssign(false)"
                >
                  按第一意愿一键分配
                </el-button>
                <el-button
                  v-if="casting.autoBatchId"
                  size="small"
                  text
                  type="warning"
                  :loading="autoAssigning"
                  :disabled="!casting.window.operable"
                  @click="undoAutoAssign"
                >
                  撤销本次自动分配
                </el-button>
              </div>

              <div v-if="autoResult" class="auto-result">
                <div class="auto-result__line">
                  一键分配：成功 {{ autoResult.stats.assignedCount }} · 冲突
                  {{ autoResult.stats.conflictCount }}
                  <span v-if="autoResult.stats.skippedRejectedCount" class="auto-conflict">
                    · 跳过已拒绝 {{ autoResult.stats.skippedRejectedCount }}
                  </span>
                  <el-button size="small" text @click="autoResult = null">收起</el-button>
                </div>
                <div v-for="item in autoResult.assigned" :key="`ok-${item.orderId}`" class="auto-result__row">
                  <span class="auto-ok">已分配</span>
                  {{ item.orderNo }} → {{ item.characterName || item.characterId }}
                </div>
                <div
                  v-for="item in autoResult.conflicts"
                  :key="`cf-${item.orderId}`"
                  class="auto-result__row auto-conflict"
                >
                  <span>冲突</span>
                  {{ item.orderNo }} → {{ item.characterName || item.characterId }}：{{ item.reason }}
                </div>
                <div
                  v-for="item in autoResult.skippedRejected"
                  :key="`sk-${item.orderId}`"
                  class="auto-result__row auto-conflict"
                >
                  <span>跳过</span>
                  {{ item.orderNo }}：{{ item.reason }}
                </div>
                <el-button
                  v-if="autoResult.skippedRejected.length"
                  size="small"
                  type="warning"
                  plain
                  class="auto-override"
                  :disabled="!casting.window.operable"
                  @click="confirmOverrideReject"
                >
                  覆盖已拒绝的 {{ autoResult.skippedRejected.length }} 单并分配
                </el-button>
              </div>

              <div class="section-title">角色池</div>
              <div v-for="item in casting.characters" :key="item.id" class="role-row cast-role">
                <div class="cast-role-main">
                  <span class="strong">{{ item.name }}</span>
                  <span class="small muted">{{ item.archetype || '—' }} · 难度 {{ item.difficulty }}</span>
                </div>
                <span v-if="item.cast" class="cast-owner">
                  {{ item.cast.orderNo }} · {{ item.cast.playerName }}
                  <el-tag v-if="item.cast.changeRequested" size="small" type="warning">申请更换</el-tag>
                  <el-tag v-else-if="item.cast.changeRejected" size="small" type="info">
                    更换被拒
                  </el-tag>
                </span>
                <span v-else class="small muted">未分配</span>
                <div class="cast-actions">
                  <el-button
                    v-if="item.cast?.changeRequested"
                    size="small"
                    type="warning"
                    :loading="changeApproving"
                    :disabled="!casting.window.operable"
                    @click="approveChange(item.cast.orderId, item.cast.orderNo, item.cast.playerName)"
                  >
                    同意更换
                  </el-button>
                  <el-button
                    v-if="item.cast?.changeRequested"
                    size="small"
                    text
                    type="danger"
                    :disabled="!casting.window.operable"
                    @click="openChangeReject(item.cast.orderId, item.cast.orderNo, item.cast.playerName)"
                  >
                    拒绝申请
                  </el-button>
                  <el-button
                    size="small"
                    :disabled="!casting.window.operable"
                    @click="openCastAssign(item.id, item.cast?.orderId)"
                  >
                    {{ item.cast ? '改派' : '分配' }}
                  </el-button>
                  <el-button
                    v-if="item.cast"
                    size="small"
                    text
                    type="danger"
                    :disabled="!casting.window.operable"
                    @click="openRelease(item.cast.orderId, item.cast.orderNo)"
                  >
                    释放
                  </el-button>
                </div>
              </div>
              <div v-if="!casting.characters.length" class="empty">本主题还没有上架角色</div>

              <div class="section-title">意愿清单（{{ casting.orders.length }} 单）</div>
              <div v-for="order in casting.orders" :key="order.orderId" class="list-row cast-order">
                <div class="cast-order-main">
                  <div class="strong">
                    {{ order.orderNo }} · {{ order.playerName }}
                    <span class="small muted">{{ order.seats }} 人</span>
                    <el-tag
                      size="small"
                      :type="order.cast ? 'success' : order.rejected ? 'danger' : 'info'"
                    >
                      {{ order.stateText }}
                    </el-tag>
                    <el-tag size="small" :type="order.payStatus === 'PAID' ? 'success' : 'warning'">
                      {{ payStatusText(order.payStatus) }}
                    </el-tag>
                  </div>
                  <div class="small muted">
                    意愿：
                    <template v-if="order.intents.length">
                      {{ order.intents.map((it) => `${it.rank}. ${it.name || '已下架角色'}`).join(' / ') }}
                    </template>
                    <template v-else>未登记意愿</template>
                  </div>
                  <div v-if="order.cast" class="small cast-mark">
                    已分配 {{ order.cast.characterName || order.cast.characterId }}
                    <span v-if="order.cast.changeRequested" class="cast-change">
                      玩家申请更换：{{ order.cast.changeReason || '未填写原因' }}
                    </span>
                    <span v-else-if="order.cast.changeRejected" class="cast-change">
                      更换申请已拒绝：{{ order.cast.changeRejectReason || '未填写原因' }}
                    </span>
                  </div>
                  <div v-else-if="order.rejected" class="small cast-mark">
                    未匹配：{{ order.rejectReason || '门店未匹配到合适角色' }}
                  </div>
                </div>
                <div class="cast-actions">
                  <el-button
                    v-if="order.cast?.changeRequested"
                    size="small"
                    type="warning"
                    :loading="changeApproving"
                    :disabled="!casting.window.operable"
                    @click="approveChange(order.orderId, order.orderNo, order.playerName)"
                  >
                    同意更换
                  </el-button>
                  <el-button
                    v-if="order.cast?.changeRequested"
                    size="small"
                    text
                    type="danger"
                    :disabled="!casting.window.operable"
                    @click="openChangeReject(order.orderId, order.orderNo, order.playerName)"
                  >
                    拒绝申请
                  </el-button>
                  <el-button
                    size="small"
                    :disabled="!casting.window.operable || !casting.characters.length"
                    @click="openCastAssign(undefined, order.orderId)"
                  >
                    分配
                  </el-button>
                  <el-button
                    v-if="!order.cast"
                    size="small"
                    text
                    type="warning"
                    :disabled="!casting.window.operable"
                    @click="openReject(order)"
                  >
                    拒绝
                  </el-button>
                </div>
              </div>
              <div v-if="!casting.orders.length" class="empty">本场暂无订单</div>
            </div>
            <div v-else class="empty">暂无选角数据</div>
          </el-tab-pane>

          <el-tab-pane label="检查" name="checks">
            <div v-if="detail.checklists.length">
              <div v-for="item in detail.checklists" :key="item.type" class="list-row">
                <div class="strong">{{ item.type === 'OPEN' ? '开场检查' : '复位检查' }}</div>
                <el-tag size="small" :type="item.status === 'COMPLETED' ? 'success' : 'info'">
                  {{ item.status === 'COMPLETED' ? '已完成' : '未完成' }}
                </el-tag>
              </div>
            </div>
            <div v-else class="empty">尚未生成检查记录，开场前请完成检查</div>
            <el-button size="small" class="mt" @click="openChecklist">生成开场检查</el-button>
          </el-tab-pane>

          <el-tab-pane label="日志" name="logs">
            <div v-if="detail.logs.length">
              <div v-for="(log, index) in detail.logs" :key="index" class="log-row">
                <span class="small muted">{{ dateTime(log.createdAt) }}</span>
                <span class="strong">{{ log.action }}</span>
                <span class="small">{{ log.reason || '' }}</span>
              </div>
            </div>
            <div v-else class="empty">暂无操作记录</div>
          </el-tab-pane>
        </el-tabs>
      </div>
      <div v-else class="empty">{{ detailLoading ? '加载中…' : '请选择场次' }}</div>
    </el-drawer>

    <el-dialog v-model="createOpen" title="新建场次" width="520px">
      <el-form label-width="86px" label-position="left">
        <el-form-item label="主题">
          <el-select v-model="createForm.themeId" style="width: 100%">
            <el-option v-for="theme in themes" :key="theme.id" :label="theme.name" :value="theme.id" />
          </el-select>
        </el-form-item>
        <el-form-item label="场地">
          <el-select v-model="createForm.roomId" style="width: 100%">
            <el-option
              v-for="room in rooms"
              :key="room.id"
              :label="room.name"
              :value="room.id"
              :disabled="!room.themeIds.includes(createForm.themeId)"
            />
          </el-select>
        </el-form-item>
        <el-form-item label="开场时间">
          <div class="row-line">
            <el-date-picker v-model="createForm.date" type="date" value-format="YYYY-MM-DD" style="width: 150px" />
            <el-time-picker v-model="createForm.time" format="HH:mm" value-format="HH:mm" style="width: 110px" />
          </div>
        </el-form-item>
        <el-form-item label="售卖模式">
          <el-radio-group v-model="createForm.saleMode">
            <el-radio-button value="MIXED">拼场/包场</el-radio-button>
            <el-radio-button value="GROUP">仅拼场</el-radio-button>
            <el-radio-button value="PACKAGE">仅包场</el-radio-button>
          </el-radio-group>
        </el-form-item>
        <el-form-item label="包场价">
          <el-input-number v-model="createForm.packagePrice" :min="0" :step="10" />
          <span class="small muted ml">元</span>
        </el-form-item>
        <el-form-item label="人均价">
          <el-input-number v-model="createForm.seatPrice" :min="0" :step="10" />
          <span class="small muted ml">元</span>
        </el-form-item>
        <el-form-item label="人数范围">
          <div class="row-line">
            <el-input-number
              v-model="createForm.minPlayers"
              :min="1"
              :max="20"
              controls-position="right"
              style="width: 100px"
            />
            <span class="muted">—</span>
            <el-input-number
              v-model="createForm.maxPlayers"
              :min="1"
              :max="30"
              controls-position="right"
              style="width: 100px"
            />
          </div>
        </el-form-item>
        <el-form-item label="复位缓冲">
          <el-input-number v-model="createForm.bufferMin" :min="0" :max="120" :step="5" />
          <span class="small muted ml">分钟</span>
        </el-form-item>
        <el-form-item label="备注">
          <el-input v-model="createForm.note" placeholder="选填，便于协作" />
        </el-form-item>
        <el-form-item label=" ">
          <el-checkbox v-model="createForm.publishNow">创建后立即发布</el-checkbox>
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="createOpen = false">取消</el-button>
        <el-button type="primary" :loading="loading" @click="submitCreate">创建</el-button>
      </template>
    </el-dialog>

    <el-dialog v-model="assignOpen" title="派单" width="440px">
      <el-form label-width="76px" label-position="left">
        <el-form-item label="角色">
          <el-select v-model="assignForm.roleType" style="width: 100%">
            <el-option v-for="(label, key) in ROLE_TYPE_LABELS" :key="key" :label="label" :value="key" />
          </el-select>
        </el-form-item>
        <el-form-item label="人员">
          <el-select v-model="assignForm.staffId" style="width: 100%" placeholder="选择本店人员">
            <el-option
              v-for="person in assignCandidates"
              :key="person.id"
              :label="`${person.name} · ${person.employmentType === 'FULL' ? '全职' : '兼职'}`"
              :value="person.id"
            />
          </el-select>
          <div v-if="!assignCandidates.length" class="small muted">
            没有匹配技能的人员，请先在基础配置维护技能
          </div>
        </el-form-item>
        <el-form-item label="角色名">
          <el-input v-model="assignForm.characterName" placeholder="如：港务长（选填）" />
        </el-form-item>
        <el-form-item label="费用">
          <el-input-number v-model="assignForm.feeAmount" :min="0" :step="10" />
          <span class="small muted ml">元 / 场</span>
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="assignOpen = false">取消</el-button>
        <el-button type="primary" @click="submitAssign">派单</el-button>
      </template>
    </el-dialog>

    <el-dialog v-model="castDialogOpen" title="分配角色" width="440px">
      <el-form label-width="76px" label-position="left">
        <el-form-item label="角色">
          <el-select v-model="castForm.characterId" style="width: 100%" placeholder="选择角色">
            <el-option
              v-for="item in casting?.characters ?? []"
              :key="item.id"
              :label="item.cast ? `${item.name}（已分配给 ${item.cast.orderNo}）` : item.name"
              :value="item.id"
            />
          </el-select>
        </el-form-item>
        <el-form-item label="订单">
          <el-select v-model="castForm.orderId" style="width: 100%" placeholder="选择订单">
            <el-option
              v-for="order in casting?.orders ?? []"
              :key="order.orderId"
              :label="`${order.orderNo} · ${order.playerName}（${order.stateText}）`"
              :value="order.orderId"
            />
          </el-select>
        </el-form-item>
      </el-form>
      <div class="small muted">
        同场同角色只能分配给一单；改派会先释放原角色，玩家端显示「已更换」。
      </div>
      <template #footer>
        <el-button @click="castDialogOpen = false">取消</el-button>
        <el-button type="primary" :loading="castSaving" @click="submitCastAssign">确定分配</el-button>
      </template>
    </el-dialog>

    <el-dialog v-model="releaseOpen" title="释放角色" width="420px">
      <div class="small muted">
        {{ releaseForm.orderNo }} 的角色将回到可分配池，玩家状态变为「已释放」，且不消耗玩家的修改次数。
      </div>
      <el-input
        v-model="releaseForm.reason"
        class="mt"
        maxlength="100"
        show-word-limit
        placeholder="释放原因（玩家可见，至少 2 个字）"
      />
      <template #footer>
        <el-button @click="releaseOpen = false">取消</el-button>
        <el-button type="danger" :loading="releaseSaving" @click="submitRelease">确认释放</el-button>
      </template>
    </el-dialog>

    <el-dialog v-model="rejectOpen" title="拒绝并说明" width="440px">
      <div class="small muted">
        {{ rejectForm.orderNo }} · {{ rejectForm.playerName }} 将不分配角色，玩家端显示「未匹配」及原因，可改选一次或到店沟通。
      </div>
      <el-input
        v-model="rejectForm.reason"
        class="mt"
        type="textarea"
        :rows="3"
        maxlength="100"
        show-word-limit
        placeholder="拒绝原因（玩家可见，至少 5 个字）"
      />
      <template #footer>
        <el-button @click="rejectOpen = false">取消</el-button>
        <el-button type="warning" :loading="rejectSaving" @click="submitReject">确认拒绝</el-button>
      </template>
    </el-dialog>
    <el-dialog v-model="changeRejectOpen" title="拒绝更换申请" width="440px">
      <div class="small muted">
        {{ changeRejectForm.orderNo }} · {{ changeRejectForm.playerName }}
        仍保留当前角色，玩家会看到「更换申请未通过」及原因。
      </div>
      <el-input
        v-model="changeRejectForm.reason"
        class="mt"
        type="textarea"
        :rows="3"
        maxlength="100"
        show-word-limit
        placeholder="拒绝原因（玩家可见，至少 5 个字）"
      />
      <template #footer>
        <el-button @click="changeRejectOpen = false">取消</el-button>
        <el-button type="warning" :loading="changeRejectSaving" @click="submitChangeReject">
          确认拒绝
        </el-button>
      </template>
    </el-dialog>
  </div>
</template>

<style scoped>
.board {
  padding: 10px 12px 0;
}

.board-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-bottom: 8px;
  flex-wrap: wrap;
}

.board-date {
  font-size: 13px;
  font-weight: 600;
}

.filter-chips {
  display: flex;
  gap: 6px;
  align-items: center;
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

.chip--clear {
  border-style: dashed;
}

.board-scroll {
  overflow-x: auto;
  overflow-y: hidden;
}

.board-inner {
  min-width: 100%;
}

.timeline-head,
.timeline-row {
  display: flex;
}

.timeline-head {
  position: sticky;
  top: 0;
  z-index: 4;
  height: 28px;
  border-bottom: 1px solid var(--line);
  background: var(--panel);
  color: var(--muted);
  font-size: 10.5px;
}

.room-col {
  position: sticky;
  left: 0;
  z-index: 5;
  flex: 0 0 64px;
  width: 64px;
  padding-right: 6px;
  background: var(--panel);
}

.room-col--row {
  display: flex;
  flex-direction: column;
  justify-content: center;
  min-height: 88px;
  padding: 8px 6px 8px 0;
  border-right: 1px solid var(--line-2);
}

.room-name {
  overflow: hidden;
  font-size: 12px;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.room-sub {
  margin-top: 2px;
  color: var(--muted);
  font-size: 10px;
}

.hours {
  position: relative;
  height: 28px;
}

.hour {
  position: absolute;
  top: 6px;
  color: var(--muted);
  font-size: 10px;
  transform: translateX(-50%);
}

.hour:first-child {
  transform: none;
}

.timeline-row {
  border-bottom: 1px dashed var(--line-2);
}

.timeline-row:last-child {
  border-bottom: 0;
}

.lane {
  position: relative;
  height: 88px;
}

.grid-lines {
  position: absolute;
  inset: 0;
}

.grid-line {
  position: absolute;
  top: 0;
  bottom: 0;
  border-left: 1px dashed var(--line-2);
}

.now-line {
  position: absolute;
  top: 0;
  bottom: 0;
  z-index: 2;
  width: 2px;
  background: var(--brand);
  pointer-events: none;
}

.now-line::before {
  content: '';
  position: absolute;
  top: -3px;
  left: -2px;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--brand);
}

.slot {
  position: absolute;
  top: 8px;
  z-index: 3;
  display: flex;
  flex-direction: column;
  gap: 1px;
  height: 72px;
  padding: 4px 4px 4px var(--slot-pad-x);
  overflow: hidden;
  border: 1px solid currentColor;
  border-left: 3px solid currentColor;
  border-radius: 6px;
  background: var(--panel-2);
  color: var(--muted);
  text-align: left;
  cursor: pointer;
}

.slot:hover {
  filter: brightness(1.08);
}

.slot:focus-visible {
  outline: 2px solid var(--brand);
  outline-offset: 1px;
}

.slot[data-status='available'] {
  background: var(--brand-tint);
  color: var(--brand);
}

.slot[data-status='pending'] {
  border-style: dashed;
  border-left-style: solid;
  background: var(--amber-tint);
  color: var(--amber);
}

.slot[data-status='confirmed'] {
  background: var(--blue-tint);
  color: var(--blue);
}

.slot[data-status='in_progress'] {
  background: var(--green-tint);
  color: var(--green);
}

.slot[data-status='resetting'] {
  background-color: var(--gray-tint);
  background-image: repeating-linear-gradient(
    45deg,
    rgba(156, 169, 165, 0.1) 0 1px,
    transparent 1px var(--stripe-gap)
  );
  color: var(--gray);
}

.slot[data-status='conflict'] {
  background-color: var(--red-tint);
  background-image: repeating-linear-gradient(
    135deg,
    rgba(242, 121, 111, 0.14) 0 2px,
    transparent 2px var(--stripe-gap)
  );
  color: var(--red);
}

.slot[data-tier='B'] {
  padding: 4px;
}

.slot[data-tier='C'],
.slot[data-tier='D'] {
  padding: 3px 2px 3px 3px;
}

.slot-line {
  display: flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
  font-size: 10px;
  line-height: 13px;
  color: var(--ink-2);
  white-space: nowrap;
}

.slot-line--time {
  font-size: 10.5px;
  color: var(--ink-2);
}

.slot-line--strong {
  overflow: hidden;
  color: inherit;
  font-size: 11px;
  font-weight: 600;
  text-overflow: ellipsis;
}

.slot-line--state {
  color: inherit;
  font-size: 10px;
  font-weight: 500;
}

.slot-line--sub {
  overflow: hidden;
  color: inherit;
  font-size: 9.5px;
  text-overflow: ellipsis;
}

.slot-line--muted {
  overflow: hidden;
  color: var(--ink-2);
  font-size: 9.5px;
  text-overflow: ellipsis;
}

.slot-line--micro {
  font-size: 9px;
}

.slot-theme {
  overflow: hidden;
  min-width: 0;
  color: var(--ink);
  font-size: 12px;
  font-weight: 500;
  line-height: 16px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.slot-cap {
  margin-left: auto;
  color: var(--muted);
  font-size: 9.5px;
}

.slot-short {
  color: inherit;
  font-size: 10px;
}

.slot-dm {
  margin-left: auto;
  overflow: hidden;
  max-width: 72px;
  text-overflow: ellipsis;
  color: var(--faint);
  font-size: 9.5px;
}

.slot-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: currentColor;
}

.conflict-item {
  overflow: hidden;
  color: var(--ink-2);
  font-size: 9.5px;
  line-height: 13px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.joint-chip {
  position: absolute;
  top: -7px;
  left: -1px;
  padding: 0 4px;
  border-radius: 3px;
  background: var(--panel-3);
  color: var(--muted);
  font-size: 8px;
  font-style: normal;
  line-height: 12px;
}

.lane-add {
  position: absolute;
  right: 2px;
  top: 50%;
  z-index: 1;
  width: 22px;
  height: 22px;
  transform: translateY(-50%);
  border: 1px dashed var(--line);
  border-radius: 50%;
  background: var(--panel);
  color: var(--muted);
  font-size: 12px;
  line-height: 1;
  opacity: 0;
  cursor: pointer;
}

.lane:hover .lane-add {
  opacity: 1;
}

.legend {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 14px;
  min-height: 44px;
  margin-top: 8px;
  padding: 0 2px;
  border-top: 1px solid var(--line-2);
  color: var(--muted);
  font-size: 10.5px;
}

.legend-item {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}

.legend-swatch {
  width: 18px;
  height: 12px;
  border: 1px solid currentColor;
  border-left: 3px solid currentColor;
  border-radius: 3px;
  background: var(--gray-tint);
  color: var(--gray);
}

.legend-swatch[data-status='available'] {
  background: var(--brand-tint);
  color: var(--brand);
}

.legend-swatch[data-status='pending'] {
  border-style: dashed;
  border-left-style: solid;
  background: var(--amber-tint);
  color: var(--amber);
}

.legend-swatch[data-status='confirmed'] {
  background: var(--blue-tint);
  color: var(--blue);
}

.legend-swatch[data-status='in_progress'] {
  background: var(--green-tint);
  color: var(--green);
}

.legend-swatch[data-status='resetting'] {
  background-image: repeating-linear-gradient(
    45deg,
    rgba(156, 169, 165, 0.1) 0 1px,
    transparent 1px var(--stripe-gap)
  );
}

.legend-swatch[data-status='conflict'] {
  background-image: repeating-linear-gradient(
    135deg,
    rgba(242, 121, 111, 0.14) 0 2px,
    transparent 2px var(--stripe-gap)
  );
  color: var(--red);
}

.legend-more {
  border: 0;
  background: transparent;
  color: var(--muted);
  font-size: 10.5px;
  text-decoration: underline;
  cursor: pointer;
}

.legend-more-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
  font-size: 11px;
}

.legend-more-list span {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.conflict-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 10px 0;
  border-bottom: 1px dashed var(--line-2);
  cursor: pointer;
}

.conflict-row:hover {
  background: var(--brand-tint);
}

.drawer {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 2px 4px 16px;
}

.drawer-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}

.drawer-title {
  font-size: 17px;
  font-weight: 700;
}

.drawer-sub {
  margin-top: 2px;
  color: var(--muted);
  font-size: 11.5px;
}

.drawer-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.stats {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 6px;
  padding: 8px 10px;
  border-radius: 8px;
  background: var(--panel-2);
  font-size: 11.5px;
}

.section-title {
  margin: 6px 0;
  color: var(--muted);
  font-size: 11px;
}

.role-row {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 5px 0;
  border-bottom: 1px dashed var(--line-2);
  font-size: 12px;
}

.list-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 7px 0;
  border-bottom: 1px dashed var(--line-2);
  font-size: 12px;
}

.log-row {
  display: flex;
  gap: 8px;
  padding: 4px 0;
  border-bottom: 1px dashed var(--line-2);
  font-size: 11.5px;
}

.hint-bar.warn {
  border-color: var(--amber-line);
  background: var(--amber-tint);
  color: var(--amber);
}

/* B2.6 二期：选角工作台（320/375 窄屏不横向溢出） */
.cast-stats {
  display: flex;
  flex-wrap: wrap;
  gap: 6px 14px;
  padding: 7px 10px;
  border-radius: 8px;
  background: var(--panel-2);
  font-size: 11.5px;
}

.cast-lock {
  color: var(--amber);
}

.cast-role,
.cast-order {
  flex-wrap: wrap;
}

.cast-role-main,
.cast-order-main {
  min-width: 0;
  flex: 1 1 160px;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 8px;
}

.cast-owner {
  font-size: 11.5px;
  color: var(--muted);
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.cast-mark {
  color: var(--muted);
}

.cast-change {
  color: var(--amber);
  margin-left: 6px;
}

.cast-actions {
  display: flex;
  flex: 0 0 auto;
  gap: 4px;
  min-height: 28px;
}

.cast-auto {
  margin-left: auto;
}

.auto-result {
  margin-top: 8px;
  padding: 8px 10px;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: var(--panel-2);
  font-size: 11.5px;
}

.auto-result__line {
  display: flex;
  align-items: center;
  gap: 6px;
  color: var(--muted);
}

.auto-result__row {
  margin-top: 4px;
  color: var(--muted);
}

.auto-ok {
  color: var(--green);
  margin-right: 4px;
}

.auto-conflict {
  color: var(--amber);
}

.auto-conflict span {
  margin-right: 4px;
}

.auto-override {
  margin-top: 8px;
}

.mt {
  margin-top: 8px;
}

.ml {
  margin-left: 6px;
}

.warn {
  margin-top: 8px;
}

:deep(.el-tabs__header) {
  margin-bottom: 6px;
}

@media (max-width: 767px) {
  .board {
    display: none;
  }
}
</style>
