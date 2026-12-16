<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { ElMessage, ElMessageBox } from 'element-plus';
import { Refresh } from '@element-plus/icons-vue';
import { slotsApi, type SlotConflictResult } from '@/api/slots';
import { shopsApi } from '@/api/shops';
import { tasksApi } from '@/api/ops';
import { useShopStore } from '@/stores/shop';
import type { Slot, Staff, TaskItem } from '@/types/domain';
import {
  dateTime,
  money,
  ROLE_TYPE_LABELS,
  SLOT_STATUS,
  statusOf,
  TASK_STATUS,
  timeOf,
  todayStr,
} from '@/utils/format';

const shopStore = useShopStore();
const route = useRoute();
/** PS-37 缺DM chip 的落页参数：`?filter=pending&role=DM`，与计数同一 WHERE */
const filterPending = computed(() => route.query.filter === 'pending');
const roleFilter = computed(() => (typeof route.query.role === 'string' ? route.query.role : ''));
const filterLabel = computed(() => {
  if (!filterPending.value) {
    return '';
  }
  return roleFilter.value === 'DM' ? '缺DM' : '待派单';
});
const date = ref(todayStr());
const slots = ref<Slot[]>([]);
const tasks = ref<TaskItem[]>([]);
const staff = ref<Staff[]>([]);
const summary = reactive({ pending: 0, confirmed: 0, declined: 0, held: 0 });
const loading = ref(false);

const selectedSlotId = ref('');
const coverage = ref<SlotConflictResult | null>(null);
const assignForm = reactive({ roleType: 'DM', staffId: '', characterName: '', feeAmount: 0 });

const candidates = computed(() =>
  staff.value.filter((person) => person.roleTypes.includes(assignForm.roleType)),
);

const selectedSlot = computed(() => slots.value.find((slot) => slot.id === selectedSlotId.value));

const pendingTasks = computed(() => tasks.value.filter((task) => task.status === 'PENDING'));

async function load(): Promise<void> {
  const shopId = shopStore.activeShopId;
  if (!shopId) {
    return;
  }
  loading.value = true;
  try {
    const [slotResult, taskResult, staffList] = await Promise.all([
      slotsApi.list(shopId, { from: date.value, to: date.value }),
      tasksApi.list({
        shopId,
        date: date.value,
        status: filterPending.value ? 'PENDING' : undefined,
        role: roleFilter.value || undefined,
      }),
      shopsApi.staff(shopId),
    ]);
    slots.value = slotResult.list.filter((slot) => slot.status !== 'DRAFT');
    tasks.value = taskResult.list;
    summary.pending = taskResult.summary.pending;
    summary.confirmed = taskResult.summary.confirmed;
    summary.declined = taskResult.summary.declined;
    summary.held = taskResult.summary.held ?? 0;
    staff.value = staffList;
    if (!selectedSlotId.value && slots.value.length) {
      selectedSlotId.value = slots.value[0].id;
    }
  } finally {
    loading.value = false;
  }
}

async function loadCoverage(): Promise<void> {
  if (!selectedSlotId.value) {
    coverage.value = null;
    return;
  }
  coverage.value = await slotsApi.conflicts(selectedSlotId.value);
}

async function submitAssign(): Promise<void> {
  if (!selectedSlotId.value || !assignForm.staffId) {
    ElMessage.warning('请选择场次与人员');
    return;
  }
  await slotsApi.assign(selectedSlotId.value, {
    roleType: assignForm.roleType,
    staffId: assignForm.staffId,
    characterName: assignForm.characterName || undefined,
    feeAmount: Math.round(assignForm.feeAmount * 100),
  });
  ElMessage.success('派单成功，等待人员确认');
  assignForm.staffId = '';
  assignForm.characterName = '';
  await Promise.all([load(), loadCoverage()]);
}

async function accept(task: TaskItem): Promise<void> {
  await tasksApi.accept(task.id);
  ElMessage.success(`${task.staffName} 已接单`);
  await load();
}

async function decline(task: TaskItem): Promise<void> {
  const { value } = await ElMessageBox.prompt('请填写拒单原因（用于门店改派）', '拒单', {
    inputValue: '当天已有其他安排',
    confirmButtonText: '确认拒单',
    cancelButtonText: '返回',
  });
  await tasksApi.decline(task.id, value);
  ElMessage.success('已拒单，请及时改派');
  await load();
}

async function checkinTask(task: TaskItem): Promise<void> {
  await tasksApi.checkin(task.id);
  ElMessage.success('已签到');
  await load();
}

/** PS-08 冲突挂起：店长确认接单 */
async function confirmHold(task: TaskItem): Promise<void> {
  await tasksApi.confirmHold(task.id);
  ElMessage.success(`已确认 ${task.holdByStaffName ?? task.staffName} 接单`);
  await load();
}

/** PS-08 冲突挂起：改派他人（原任务转待改派，生成新的待接任务） */
async function reassignHold(task: TaskItem): Promise<void> {
  await ElMessageBox.confirm(
    `改派后将通知 ${task.holdByStaffName ?? task.staffName} 未获确认，并生成新的待接任务，是否继续？`,
    '改派他人',
    { confirmButtonText: '确认改派', cancelButtonText: '返回', type: 'warning' },
  );
  await tasksApi.reassignHold(task.id);
  ElMessage.success('已改派，原任务转待改派');
  await load();
}

watch(selectedSlotId, loadCoverage);

watch(
  () => assignForm.roleType,
  () => {
    assignForm.staffId = candidates.value[0]?.id ?? '';
  },
);

watch(
  () => assignForm.staffId,
  () => {
    const person = staff.value.find((item) => item.id === assignForm.staffId);
    assignForm.feeAmount = (person?.perShowFee ?? 0) / 100;
  },
);

watch(date, load);

onMounted(async () => {
  await shopStore.ensureLoaded();
  await load();
  await loadCoverage();
});
</script>

<template>
  <div class="page">
    <div class="page-head">
      <div>
        <div class="page-title">NPC 派单</div>
        <div class="page-sub">按场次补齐 DM / NPC / 场控，跟踪接单与到场</div>
      </div>
      <div class="toolbar">
        <el-date-picker v-model="date" type="date" value-format="YYYY-MM-DD" style="width: 140px" />
        <el-button :loading="loading" @click="load"><el-icon><Refresh /></el-icon></el-button>
      </div>
    </div>

    <div class="metric-grid">
      <div class="metric">
        <div class="metric-label">待确认</div>
        <div class="metric-value">{{ summary.pending }}</div>
        <div class="metric-foot">需人员接单</div>
      </div>
      <div v-if="summary.held > 0" class="metric">
        <div class="metric-label">确认中</div>
        <div class="metric-value">{{ summary.held }}</div>
        <div class="metric-foot">冲突挂起待处理</div>
      </div>
      <div class="metric">
        <div class="metric-label">已确认</div>
        <div class="metric-value">{{ summary.confirmed }}</div>
        <div class="metric-foot">含已到场</div>
      </div>
      <div class="metric">
        <div class="metric-label">已拒单</div>
        <div class="metric-value">{{ summary.declined }}</div>
        <div class="metric-foot">需要重新派单</div>
      </div>
      <div class="metric">
        <div class="metric-label">今日场次</div>
        <div class="metric-value">{{ slots.length }}</div>
        <div class="metric-foot">已发布及以后状态</div>
      </div>
    </div>

    <div class="columns">
      <div class="card">
        <div class="card-head">
          <h2>任务列表</h2>
          <span v-if="filterLabel" class="small muted">
            已按「{{ filterLabel }}」筛选 · {{ tasks.length }} 条
          </span>
          <span v-else class="small muted">共 {{ tasks.length }} 条</span>
        </div>
        <el-table
          :data="tasks"
          size="small"
          :empty-text="roleFilter === 'DM' ? '今日无待派 DM 任务' : '今日暂无派单任务'"
        >
          <el-table-column label="场次" min-width="150">
            <template #default="{ row }">
              <div class="strong">{{ row.themeName }}</div>
              <div class="small muted">{{ timeOf(row.slotStartAt) }} · {{ row.roomName }}</div>
            </template>
          </el-table-column>
          <el-table-column label="人员 / 角色" min-width="130">
            <template #default="{ row }">
              <div>{{ row.staffName }}</div>
              <div class="small muted">
                {{ ROLE_TYPE_LABELS[row.roleType] ?? row.roleType }}
                <template v-if="row.characterName"> · {{ row.characterName }}</template>
              </div>
            </template>
          </el-table-column>
          <el-table-column label="费用" width="86">
            <template #default="{ row }">{{ money(row.feeAmount) }}</template>
          </el-table-column>
          <el-table-column label="状态" width="88">
            <template #default="{ row }">
              <el-tag v-if="row.conflictHold === 'PENDING'" size="small" type="warning">确认中</el-tag>
              <el-tag v-else size="small" :type="statusOf(TASK_STATUS, row.status).type">
                {{ statusOf(TASK_STATUS, row.status).label }}
              </el-tag>
            </template>
          </el-table-column>
          <el-table-column label="操作" width="150">
            <template #default="{ row }">
              <template v-if="row.conflictHold === 'PENDING'">
                <el-button size="small" text type="primary" @click="confirmHold(row as TaskItem)">
                  确认接单
                </el-button>
                <el-button size="small" text @click="reassignHold(row as TaskItem)">改派他人</el-button>
              </template>
              <template v-else>
                <el-button v-if="row.status === 'PENDING'" size="small" text type="primary" @click="accept(row as TaskItem)">
                  接单
                </el-button>
                <el-button v-if="row.status === 'PENDING'" size="small" text @click="decline(row as TaskItem)">
                  拒单
                </el-button>
                <el-button
                  v-if="row.status === 'CONFIRMED'"
                  size="small"
                  text
                  type="success"
                  @click="checkinTask(row as TaskItem)"
                >
                  签到
                </el-button>
                <span v-if="['CHECKED_IN', 'DONE'].includes(row.status)" class="small muted">已完成</span>
              </template>
            </template>
          </el-table-column>
        </el-table>
      </div>

      <div class="side">
        <div class="card">
          <div class="card-head">
            <h2>新建派单</h2>
          </div>
          <el-select v-model="selectedSlotId" placeholder="选择场次" style="width: 100%">
            <el-option
              v-for="slot in slots"
              :key="slot.id"
              :label="`${timeOf(slot.startAt)} ${slot.themeName} · ${slot.roomName}`"
              :value="slot.id"
            />
          </el-select>
          <div v-if="selectedSlot" class="small muted mt">
            {{ dateTime(selectedSlot.startAt) }} ·
            {{ statusOf(SLOT_STATUS, selectedSlot.status).label }} ·
            {{ selectedSlot.soldSeats }}/{{ selectedSlot.maxPlayers }} 人
          </div>

          <div v-if="coverage" class="coverage">
            <div v-for="role in coverage.roleCoverage" :key="role.roleType" class="coverage-row">
              <span>{{ ROLE_TYPE_LABELS[role.roleType] ?? role.roleType }}</span>
              <span class="small" :class="{ gap: role.gap > 0 }">
                {{ role.confirmed }}/{{ role.required }}
                <template v-if="role.gap > 0"> · 缺 {{ role.gap }}</template>
              </span>
            </div>
            <div v-if="!coverage.roleCoverage.length" class="small muted">该场次未配置人员需求</div>
          </div>

          <el-form label-position="top" class="assign-form">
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
              <el-select v-model="assignForm.staffId" placeholder="选择人员" style="width: 100%">
                <el-option
                  v-for="person in candidates"
                  :key="person.id"
                  :label="`${person.name} · ${person.roleTypes.join('/')}`"
                  :value="person.id"
                />
              </el-select>
            </el-form-item>
            <el-form-item label="角色名（选填）">
              <el-input v-model="assignForm.characterName" placeholder="如：港务长" />
            </el-form-item>
            <el-form-item label="费用（元 / 场）">
              <el-input-number v-model="assignForm.feeAmount" :min="0" :step="10" style="width: 100%" />
            </el-form-item>
          </el-form>
          <el-button type="primary" style="width: 100%" @click="submitAssign">派单</el-button>
        </div>

        <div class="card">
          <div class="card-head">
            <h2>待确认提醒</h2>
          </div>
          <div v-if="pendingTasks.length" class="pending-list">
            <div v-for="task in pendingTasks" :key="task.id" class="pending-item">
              <span>{{ task.staffName }} · {{ task.themeName }}</span>
              <span class="small muted">{{ timeOf(task.slotStartAt) }}</span>
            </div>
          </div>
          <div v-else class="empty">所有任务已确认</div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.columns {
  display: grid;
  grid-template-columns: minmax(0, 1.5fr) minmax(300px, 0.9fr);
  gap: 10px;
}

.side {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.coverage {
  margin: 8px 0;
  padding: 8px 10px;
  border-radius: 8px;
  background: var(--panel-2);
}

.coverage-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 2px 0;
  font-size: 12px;
}

.gap {
  color: var(--amber);
}

.assign-form {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 0 10px;
}

.assign-form :deep(.el-form-item) {
  margin-bottom: 10px;
}

.pending-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.pending-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 5px 0;
  border-bottom: 1px dashed var(--line-2);
  font-size: 12px;
}

.mt {
  margin-top: 6px;
}

@media (max-width: 1160px) {
  .columns {
    grid-template-columns: 1fr;
  }
}
</style>
