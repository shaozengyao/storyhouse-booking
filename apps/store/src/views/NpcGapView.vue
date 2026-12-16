<script setup lang="ts">
import { computed, onMounted, onUnmounted, reactive, ref, watch } from 'vue';
import { ElMessage } from 'element-plus';
import { Refresh } from '@element-plus/icons-vue';
import { slotsApi } from '@/api/slots';
import {
  ATTENDANCE_LABEL,
  staffGapApi,
  type AttendanceStatus,
  type GapBoard,
  type GapCandidate,
  type GapRole,
} from '@/api/staff-gap';
import { useShopStore } from '@/stores/shop';
import type { Slot } from '@/types/domain';
import { ROLE_TYPE_LABELS, dateTime, statusOf, SLOT_STATUS, timeOf, todayStr } from '@/utils/format';

const shopStore = useShopStore();
const date = ref(todayStr());
const slots = ref<Slot[]>([]);
const boards = reactive<Record<string, GapBoard>>({});
const selectedSlotId = ref('');
const loading = ref(false);
const inviting = ref('');
const selection = reactive<Record<string, string[]>>({});

const board = computed(() => boards[selectedSlotId.value] ?? null);

const totals = computed(() => {
  const list = Object.values(boards);
  return {
    slots: list.length,
    gap: list.reduce((sum, item) => sum + item.summary.gap, 0),
    pending: list.reduce((sum, item) => sum + item.summary.pending, 0),
    absent: list.reduce((sum, item) => sum + (item.summary.absent ?? 0), 0),
    waiting: list.reduce(
      (sum, item) => sum + item.invites.filter((invite) => invite.status === 'SENT').length,
      0,
    ),
  };
});

function gapOf(slotId: string): number | null {
  const item = boards[slotId];
  return item ? item.summary.gap : null;
}

function pendingOf(slotId: string): number | null {
  const item = boards[slotId];
  return item ? item.summary.pending : null;
}

async function load(): Promise<void> {
  const shopId = shopStore.activeShopId;
  if (!shopId) {
    return;
  }
  loading.value = true;
  try {
    const result = await slotsApi.list(shopId, { from: date.value, to: date.value });
    slots.value = result.list.filter((slot) => slot.status !== 'DRAFT');
    // 缺口看板按场次并行拉取（单店单日场次有限，超过 12 场只拉前 12 场，避免一次打爆接口）
    const targets = slots.value.slice(0, 12);
    const results = await Promise.allSettled(targets.map((slot) => staffGapApi.board(slot.id)));
    results.forEach((item, index) => {
      if (item.status === 'fulfilled') {
        boards[targets[index].id] = item.value;
      }
    });
    if (!selectedSlotId.value && slots.value.length) {
      selectedSlotId.value = targets[0]?.id ?? slots.value[0].id;
    }
  } finally {
    loading.value = false;
  }
}

async function refreshBoard(slotId: string): Promise<void> {
  if (!slotId) {
    return;
  }
  boards[slotId] = await staffGapApi.board(slotId);
}

function onSelectionChange(roleType: string, rows: unknown[]): void {
  selection[roleType] = (rows as GapCandidate[]).map((row) => row.staffId);
}

function selectedOf(roleType: string): string[] {
  return selection[roleType] ?? [];
}

function candidateStatus(row: GapCandidate): string {
  if (!row.invite) {
    return '';
  }
  if (row.invite.status === 'SENT') {
    return '待回应';
  }
  if (row.invite.status === 'DECLINED') {
    return row.invite.declineReason ? `已拒绝：${row.invite.declineReason}` : '已拒绝';
  }
  if (row.invite.status === 'EXPIRED') {
    return '邀请已过期';
  }
  if (row.invite.status === 'ACCEPTED') {
    return '已接受';
  }
  return '';
}

async function submitInvite(role: GapRole): Promise<void> {
  if (!selectedSlotId.value) {
    return;
  }
  const staffIds = selectedOf(role.roleType);
  if (!staffIds.length) {
    ElMessage.warning('请先勾选候选人');
    return;
  }
  if (staffIds.length > 3) {
    ElMessage.warning('一次最多邀请 3 人');
    return;
  }
  inviting.value = role.roleType;
  try {
    const result = await staffGapApi.invite(selectedSlotId.value, { roleType: role.roleType, staffIds });
    const parts = [`已通知 ${result.invited.length} 人（站内信·MOCK_SENT）`];
    if (result.skipped.length) {
      parts.push(`跳过 ${result.skipped.length} 人：${result.skipped.map((item) => item.reason).join('；')}`);
    }
    ElMessage.success(parts.join('，'));
    selection[role.roleType] = [];
    await refreshBoard(selectedSlotId.value);
  } finally {
    inviting.value = '';
  }
}

function selectSlot(slotId: string): void {
  selectedSlotId.value = slotId;
}

/** 员工在手机上接受邀请后，门店这一屏要自己跟上：15s 轮询 + 回到前台立即刷新 */
let timer: ReturnType<typeof setInterval> | null = null;

async function silentRefresh(): Promise<void> {
  const slotId = selectedSlotId.value;
  if (!slotId || inviting.value) {
    return;
  }
  try {
    await refreshBoard(slotId);
  } catch {
    // 轮询失败不打扰操作，下一次自动重试
  }
}

function onVisible(): void {
  if (document.visibilityState === 'visible') {
    void silentRefresh();
  }
}

async function recordAttendance(taskId: string, status: AttendanceStatus): Promise<void> {
  try {
    const result = await staffGapApi.attendance(taskId, status);
    const parts = [`已登记${ATTENDANCE_LABEL[status]}`];
    if (result.credit?.applied) {
      parts.push(`信用 ${result.credit.delta > 0 ? '+' : ''}${result.credit.delta} → ${result.credit.scoreAfter}`);
    }
    if (result.credit?.error) {
      parts.push(`记分失败：${result.credit.error}`);
    }
    ElMessage.success(parts.join('，'));
    await refreshBoard(selectedSlotId.value);
  } catch (err) {
    ElMessage.error((err as Error).message);
  }
}

watch(date, load);

onMounted(async () => {
  await shopStore.ensureLoaded();
  await load();
  timer = setInterval(() => void silentRefresh(), 15000);
  document.addEventListener('visibilitychange', onVisible);
});

onUnmounted(() => {
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
  document.removeEventListener('visibilitychange', onVisible);
});
</script>

<template>
  <div class="page">
    <div class="page-head">
      <div>
        <div class="page-title">NPC 缺口</div>
        <div class="page-sub">按场次/角色看缺口，本店替补池按出勤信用排序，一键站内通知</div>
      </div>
      <div class="toolbar">
        <el-date-picker v-model="date" type="date" value-format="YYYY-MM-DD" style="width: 140px" />
        <el-button :loading="loading" @click="load"><el-icon><Refresh /></el-icon></el-button>
      </div>
    </div>

    <div class="metric-grid">
      <div class="metric">
        <div class="metric-label">今日场次</div>
        <div class="metric-value">{{ totals.slots }}</div>
        <div class="metric-foot">已发布及以后状态</div>
      </div>
      <div class="metric">
        <div class="metric-label">缺口人数</div>
        <div class="metric-value" :class="{ warn: totals.gap > 0 }">{{ totals.gap }}</div>
        <div class="metric-foot">按角色需求 − 已确认</div>
      </div>
      <div class="metric">
        <div class="metric-label">待确认</div>
        <div class="metric-value">{{ totals.pending }}</div>
        <div class="metric-foot">已派单未接，不计入已补</div>
      </div>
      <div class="metric">
        <div class="metric-label">爽约</div>
        <div class="metric-value" :class="{ warn: totals.absent > 0 }">{{ totals.absent }}</div>
        <div class="metric-foot">不算已补，缺口已回加</div>
      </div>
      <div class="metric">
        <div class="metric-label">待回应邀请</div>
        <div class="metric-value">{{ totals.waiting }}</div>
        <div class="metric-foot">N-21 已发，等员工回应</div>
      </div>
    </div>

    <div class="columns">
      <div class="card">
        <div class="card-head">
          <h2>场次缺口</h2>
          <span class="small muted">共 {{ slots.length }} 场</span>
        </div>
        <el-table
          :data="slots"
          size="small"
          highlight-current-row
          :current-row-key="selectedSlotId"
          row-key="id"
          empty-text="今日没有已发布的场次"
          @row-click="(row: Slot) => selectSlot(row.id)"
        >
          <el-table-column label="场次" min-width="150">
            <template #default="{ row }">
              <div class="strong">{{ row.themeName }}</div>
              <div class="small muted">{{ timeOf(row.startAt) }} · {{ row.roomName }}</div>
            </template>
          </el-table-column>
          <el-table-column label="状态" width="90">
            <template #default="{ row }">
              <el-tag size="small" :type="statusOf(SLOT_STATUS, row.status).type">
                {{ statusOf(SLOT_STATUS, row.status).label }}
              </el-tag>
            </template>
          </el-table-column>
          <el-table-column label="缺口" width="76">
            <template #default="{ row }">
              <span v-if="gapOf(row.id) === null" class="small muted">—</span>
              <span v-else class="gap-num" :class="{ warn: (gapOf(row.id) ?? 0) > 0 }">
                {{ gapOf(row.id) }}
              </span>
            </template>
          </el-table-column>
          <el-table-column label="待确认" width="76">
            <template #default="{ row }">
              <span class="small muted">{{ pendingOf(row.id) ?? 0 }}</span>
            </template>
          </el-table-column>
          <el-table-column label="操作" width="80">
            <template #default="{ row }">
              <el-button size="small" text type="primary" @click.stop="selectSlot(row.id)">处理</el-button>
            </template>
          </el-table-column>
        </el-table>
      </div>

      <div class="side">
        <div v-if="!board" class="card empty-card">
          <div class="small muted">选择左侧场次查看缺口与候选池</div>
        </div>
        <template v-else>
          <div class="card">
            <div class="card-head">
              <h2>{{ board.slot.themeName }}</h2>
              <span class="small muted">{{ dateTime(board.slot.startAt) }} · {{ board.slot.roomName }}</span>
            </div>
            <div class="coverage">
              <div class="coverage-row">
                <span>需求 / 已补 / 待确认<template v-if="board.summary.absent > 0"> / 爽约</template></span>
                <span class="small" :class="{ warn: board.summary.gap > 0 }">
                  {{ board.summary.required }} / {{ board.summary.confirmed }} /
                  {{ board.summary.pending }}<template v-if="board.summary.absent > 0"> / {{ board.summary.absent }}</template>
                  <template v-if="board.summary.gap > 0"> · 缺 {{ board.summary.gap }}</template>
                </span>
              </div>
            </div>
          </div>

          <div v-for="role in board.roles" :key="role.roleType" class="card">
            <div class="card-head">
              <h2>
                {{ role.roleLabel }}
                <span class="small" :class="role.gap > 0 ? 'warn' : 'muted'">
                  {{ role.confirmed }}/{{ role.required }}
                  <template v-if="role.gap > 0"> · 缺 {{ role.gap }}</template>
                  <template v-else> · 已补齐</template>
                </span>
              </h2>
              <span v-if="role.pending > 0" class="small muted">待确认 {{ role.pending }}</span>
            </div>

            <template v-if="role.gap > 0">
              <el-table
                :data="role.candidates"
                size="small"
                empty-text="本店暂无可补位人选（时段冲突或未登记技能）"
                @selection-change="(rows: unknown[]) => onSelectionChange(role.roleType, rows)"
              >
                <el-table-column type="selection" width="40" />
                <el-table-column label="候选人" min-width="110">
                  <template #default="{ row }">
                    <div>{{ row.name }}</div>
                    <div class="small muted">
                      {{ row.roles.map((item: string) => ROLE_TYPE_LABELS[item] ?? item).join('/') }}
                    </div>
                  </template>
                </el-table-column>
                <el-table-column label="信用" width="92">
                  <template #default="{ row }">
                    <el-tag
                      size="small"
                      :type="row.level === 'PRIORITY' ? 'success' : row.level === 'RISK' ? 'warning' : 'info'"
                    >
                      {{ row.score }} {{ row.levelLabel }}
                    </el-tag>
                  </template>
                </el-table-column>
                <el-table-column label="出勤" width="120">
                  <template #default="{ row }">
                    <div class="small">
                      接 {{ row.acceptCount }} · 拒 {{ row.declineCount }} · 爽 {{ row.noShowCount }}
                    </div>
                    <div class="small muted">
                      {{ row.lastAttendAt ? `最近 ${dateTime(row.lastAttendAt)}` : '暂无出勤记录' }}
                    </div>
                  </template>
                </el-table-column>
                <el-table-column label="邀请" width="120">
                  <template #default="{ row }">
                    <span class="small" :class="{ warn: row.invite?.status === 'DECLINED' }">
                      {{ candidateStatus(row as GapCandidate) || '未邀请' }}
                    </span>
                  </template>
                </el-table-column>
              </el-table>
              <el-button
                type="primary"
                size="small"
                class="invite-btn"
                :loading="inviting === role.roleType"
                :disabled="selectedOf(role.roleType).length === 0"
                @click="submitInvite(role)"
              >
                一键通知（{{ selectedOf(role.roleType).length }}/3）
              </el-button>
              <div class="small muted invite-tip">
                站内信 + 订阅消息；未接真实通道时落 notification_record 并标记 MOCK_SENT，同场同人只发 1 条
              </div>
            </template>
            <div v-else class="small muted">该角色已补齐，无需补位</div>
          </div>

          <div v-if="board.invites.length" class="card">
            <div class="card-head">
              <h2>邀请记录</h2>
              <span class="small muted">{{ board.invites.length }} 条</span>
            </div>
            <div v-for="item in board.invites" :key="item.inviteId" class="invite-row">
              <span>{{ item.staffName }} · {{ ROLE_TYPE_LABELS[item.requiredRole] ?? item.requiredRole }}</span>
              <span v-if="item.status === 'ACCEPTED' && item.taskId" class="invite-actions">
                <el-button size="small" text type="primary" @click="recordAttendance(item.taskId, 'PRESENT')">到场</el-button>
                <el-button size="small" text type="warning" @click="recordAttendance(item.taskId, 'LATE')">迟到</el-button>
                <el-button size="small" text type="danger" @click="recordAttendance(item.taskId, 'ABSENT')">爽约</el-button>
              </span>
              <span v-else class="small" :class="{ warn: item.status === 'DECLINED' }">
                {{ item.status === 'SENT' ? '待回应' : item.status === 'ACCEPTED' ? '已接受' : item.declineReason || '已拒绝' }}
                <template v-if="item.cooldownUntil">（冷却至 {{ dateTime(item.cooldownUntil) }}）</template>
              </span>
            </div>
          </div>
        </template>
      </div>
    </div>
  </div>
</template>

<style scoped>
.columns {
  display: grid;
  grid-template-columns: minmax(0, 1.15fr) minmax(340px, 1fr);
  gap: 10px;
}

.side {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.empty-card {
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 160px;
}

.coverage {
  margin: 8px 0 0;
  padding: 8px 10px;
  border-radius: 8px;
  background: var(--panel-2);
}

.coverage-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 12px;
}

.gap-num {
  font-weight: 650;
}

.warn {
  color: var(--amber);
}

.invite-btn {
  margin-top: 8px;
  width: 100%;
}

.invite-tip {
  margin-top: 6px;
}

.invite-actions {
  display: flex;
  gap: 2px;
}

.invite-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 6px 0;
  border-bottom: 1px dashed var(--line-2);
  font-size: 12px;
}

@media (max-width: 1160px) {
  .columns {
    grid-template-columns: 1fr;
  }
}
</style>
