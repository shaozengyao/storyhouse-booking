<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { ElMessage, ElMessageBox } from 'element-plus';
import { ArrowLeft, ArrowRight, Plus, Refresh } from '@element-plus/icons-vue';
import { slotsApi, type SlotConflictResult } from '@/api/slots';
import { shopsApi } from '@/api/shops';
import { checklistsApi } from '@/api/ops';
import { useShopStore } from '@/stores/shop';
import type { Room, Slot, SlotDetail, Staff, Theme } from '@/types/domain';
import {
  addDaysStr,
  dateTime,
  dayLabel,
  money,
  ORDER_STATUS,
  ROLE_TYPE_LABELS,
  SALE_MODE_LABELS,
  SLOT_STATUS,
  statusOf,
  timeOf,
  todayStr,
} from '@/utils/format';

const router = useRouter();
const shopStore = useShopStore();

const START_HOUR = 10;
const END_HOUR = 24;
const TOTAL_MIN = (END_HOUR - START_HOUR) * 60;

const date = ref(todayStr());
const rooms = ref<Room[]>([]);
const slots = ref<Slot[]>([]);
const themes = ref<Theme[]>([]);
const staff = ref<Staff[]>([]);
const loading = ref(false);
const statusFilter = ref('');
const themeFilter = ref('');

const drawerOpen = ref(false);
const detail = ref<SlotDetail | null>(null);
const conflicts = ref<SlotConflictResult | null>(null);
const activeTab = ref('overview');
const detailLoading = ref(false);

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

const hours = Array.from({ length: END_HOUR - START_HOUR + 1 }, (_, index) => START_HOUR + index);

const roomRows = computed(() =>
  rooms.value.map((room) => ({
    room,
    slots: slots.value.filter(
      (slot) =>
        slot.roomId === room.id &&
        (!statusFilter.value || slot.status === statusFilter.value) &&
        (!themeFilter.value || slot.themeId === themeFilter.value),
    ),
  })),
);

const assignCandidates = computed(() =>
  staff.value.filter((item) => item.roleTypes.includes(assignForm.roleType)),
);

const selectedTheme = computed(() => themes.value.find((item) => item.id === createForm.themeId));

function minuteOf(iso: string): number {
  const text = iso.slice(11, 16);
  const [hour, minute] = text.split(':').map(Number);
  return (hour - START_HOUR) * 60 + minute;
}

function slotStyle(slot: Slot): Record<string, string> {
  const left = Math.max(0, minuteOf(slot.startAt));
  const width = Math.min(TOTAL_MIN - left, slot.durationMin);
  return {
    left: `${(left / TOTAL_MIN) * 100}%`,
    width: `${Math.max(3, (width / TOTAL_MIN) * 100)}%`,
  };
}

function slotTone(slot: Slot): string {
  return `tone-${slot.status.toLowerCase()}`;
}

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

onMounted(async () => {
  await shopStore.ensureLoaded();
  await load();
});

watch(date, load);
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
          <el-option
            v-for="(item, key) in SLOT_STATUS"
            :key="key"
            :label="item.label"
            :value="key"
          />
        </el-select>
        <el-button :loading="loading" @click="load"><el-icon><Refresh /></el-icon></el-button>
        <el-button type="primary" @click="openCreate()"><el-icon><Plus /></el-icon>新建场次</el-button>
      </div>
    </div>

    <div class="card board">
      <div class="board-head">
        <div class="board-date">{{ dayLabel(date) }}</div>
        <div class="legend">
          <span v-for="(item, key) in SLOT_STATUS" :key="key" class="legend-item">
            <i :class="`dot tone-${String(key).toLowerCase()}`" />{{ item.label }}
          </span>
        </div>
      </div>

      <div class="timeline-head">
        <div class="room-col">场地</div>
        <div class="hours">
          <span v-for="hour in hours" :key="hour" class="hour">{{ String(hour).padStart(2, '0') }}:00</span>
        </div>
      </div>

      <div v-for="row in roomRows" :key="row.room.id" class="timeline-row">
        <div class="room-col">
          <div class="room-name">{{ row.room.name }}</div>
          <div class="small muted">{{ row.room.capacity }} 人 · 缓冲 {{ row.room.bufferMin }}′</div>
        </div>
        <div class="lane">
          <div class="grid-lines">
            <span v-for="hour in hours" :key="hour" class="grid-line" />
          </div>
          <button
            class="slot-card"
            :class="slotTone(slot)"
            v-for="slot in row.slots"
            :key="slot.id"
            :style="slotStyle(slot)"
            @click="openDetail(slot.id)"
          >
            <div class="slot-time">{{ timeOf(slot.startAt) }}–{{ timeOf(slot.endAt) }}</div>
            <div class="slot-name">{{ slot.themeName }}</div>
            <div class="slot-meta">
              {{ slot.soldSeats }}/{{ slot.maxPlayers }} 人
              <template v-if="slot.pendingTaskCount"> · 待确认 {{ slot.pendingTaskCount }}</template>
            </div>
          </button>
          <button class="lane-add" @click="openCreate(row.room.id, 19)">+</button>
        </div>
      </div>

      <div v-if="!roomRows.length" class="empty">暂无场地数据，请先在基础配置中创建场地</div>
    </div>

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
          <el-tag :type="statusOf(SLOT_STATUS, detail.slot.status).type" effect="dark">
            {{ statusOf(SLOT_STATUS, detail.slot.status).label }}
          </el-tag>
        </div>

        <div class="drawer-actions">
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
          <el-button v-if="detail.slot.status === 'CONFIRMED'" type="success" size="small" @click="startSlot">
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
          <div><span class="muted">拼场截止</span> {{ detail.slot.groupDeadline ? timeOf(detail.slot.groupDeadline) : '包场无' }}</div>
        </div>

        <el-tabs v-model="activeTab" class="drawer-tabs">
          <el-tab-pane label="概览" name="overview">
            <div class="section-title">人员需求与到岗</div>
            <div v-for="role in detail.roles" :key="role.roleType" class="role-row">
              <span>{{ ROLE_TYPE_LABELS[role.roleType] ?? role.roleType }} × {{ role.count }}</span>
              <span class="small muted">
                已确认
                {{ detail.tasks.filter((task) => task.roleType === role.roleType && ['CONFIRMED', 'CHECKED_IN', 'DONE'].includes(task.status)).length }}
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
                    {{ order.mode === 'PACKAGE' ? '包场' : '拼场' }} · {{ order.seats }} 人 ·
                    总额 {{ money(Number(order.totalAmount)) }} · 已付 {{ money(Number(order.paidAmount)) }}
                  </div>
                </div>
                <el-tag size="small" :type="statusOf(ORDER_STATUS, String(order.status)).type">
                  {{ statusOf(ORDER_STATUS, String(order.status)).label }}
                </el-tag>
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
            <el-input-number v-model="createForm.minPlayers" :min="1" :max="20" controls-position="right" style="width: 100px" />
            <span class="muted">—</span>
            <el-input-number v-model="createForm.maxPlayers" :min="1" :max="30" controls-position="right" style="width: 100px" />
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
            <el-option
              v-for="(label, key) in ROLE_TYPE_LABELS"
              :key="key"
              :label="label"
              :value="key"
            />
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
  </div>
</template>

<style scoped>
.board {
  padding: 10px 12px 12px;
}

.board-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-bottom: 8px;
}

.board-date {
  font-size: 13px;
  font-weight: 600;
}

.legend {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  color: var(--muted);
  font-size: 10.5px;
}

.legend-item {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.dot {
  width: 8px;
  height: 8px;
  border-radius: 2px;
  background: var(--line);
}

.timeline-head,
.timeline-row {
  display: grid;
  grid-template-columns: 128px minmax(0, 1fr);
  gap: 8px;
}

.timeline-head {
  padding: 4px 0;
  border-bottom: 1px solid var(--line);
  color: var(--muted);
  font-size: 10.5px;
}

.hours {
  display: grid;
  grid-template-columns: repeat(15, 1fr);
}

.hour:last-child {
  text-align: right;
}

.timeline-row {
  border-bottom: 1px dashed var(--line-2);
}

.timeline-row:last-child {
  border-bottom: 0;
}

.room-col {
  padding: 8px 0;
  font-size: 12px;
}

.room-name {
  font-weight: 600;
}

.lane {
  position: relative;
  min-height: 58px;
  border-left: 1px solid var(--line-2);
}

.grid-lines {
  position: absolute;
  inset: 0;
  display: grid;
  grid-template-columns: repeat(15, 1fr);
}

.grid-line {
  border-left: 1px dashed var(--line-2);
}

.slot-card {
  position: absolute;
  top: 6px;
  bottom: 6px;
  display: flex;
  flex-direction: column;
  gap: 1px;
  overflow: hidden;
  padding: 4px 6px;
  border: 1px solid transparent;
  border-radius: 6px;
  background: var(--panel-2);
  color: var(--ink);
  text-align: left;
  cursor: pointer;
  transition: transform 0.12s ease;
}

.slot-card:hover {
  transform: translateY(-1px);
  box-shadow: 0 4px 12px -6px rgba(15, 23, 42, 0.35);
}

.slot-time {
  font-size: 10px;
  opacity: 0.8;
}

.slot-name {
  overflow: hidden;
  font-size: 11.5px;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.slot-meta {
  font-size: 10px;
  opacity: 0.75;
}

.tone-draft {
  border-color: var(--gray-line);
  background: var(--gray-tint);
  color: var(--gray);
}

.tone-published {
  border-color: var(--brand-line);
  background: var(--brand-tint);
  color: var(--brand);
}

.tone-locked {
  border-color: var(--amber-line);
  background: var(--amber-tint);
  color: var(--amber);
}

.tone-confirmed {
  border-color: var(--blue-line);
  background: var(--blue-tint);
  color: var(--blue);
}

.tone-in_progress {
  border-color: var(--green-line);
  background: var(--green-tint);
  color: var(--green);
}

.tone-resetting {
  border-color: var(--gray-line);
  background: var(--gray-tint);
  color: var(--gray);
}

.tone-done {
  border-color: var(--line);
  background: var(--panel-2);
  color: var(--muted);
}

.tone-cancelled {
  border-color: var(--red-line);
  background: var(--red-tint);
  color: var(--red);
  text-decoration: line-through;
}

.dot.tone-draft {
  background: var(--gray);
}

.dot.tone-published {
  background: var(--brand);
}

.dot.tone-locked {
  background: var(--amber);
}

.dot.tone-confirmed {
  background: var(--blue);
}

.dot.tone-in_progress {
  background: var(--green);
}

.dot.tone-resetting {
  background: var(--gray);
}

.dot.tone-done {
  background: var(--muted);
}

.dot.tone-cancelled {
  background: var(--red);
}

.lane-add {
  position: absolute;
  right: 2px;
  top: 50%;
  width: 18px;
  height: 18px;
  transform: translateY(-50%);
  border: 1px dashed var(--line);
  border-radius: 50%;
  background: var(--panel);
  color: var(--muted);
  font-size: 11px;
  line-height: 1;
  opacity: 0;
  cursor: pointer;
}

.lane:hover .lane-add {
  opacity: 1;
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
  margin-top: 8px;
  border-color: var(--amber-line);
  background: var(--amber-tint);
  color: var(--amber);
}

.mt {
  margin-top: 8px;
}

.ml {
  margin-left: 6px;
}

:deep(.el-tabs__header) {
  margin-bottom: 6px;
}
</style>
