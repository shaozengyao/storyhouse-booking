<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { Refresh } from '@element-plus/icons-vue';
import {
  financeApi,
  type ReconcileDiff,
  type ReconcileHeartbeat,
  type ReconcileOnlineChannel,
  type ReconciliationOrderRow,
  type ReconciliationResult,
  type ReconcileRun,
  type TransactionRow,
} from '@/api/finance';
import { useAuthStore } from '@/stores/auth';
import { useShopStore } from '@/stores/shop';
import { addDaysStr, dateTime, money, stamp, todayStr } from '@/utils/format';

const auth = useAuthStore();
const shopStore = useShopStore();

const from = ref(addDaysStr(todayStr(), -1));
const to = ref(addDaysStr(todayStr(), -1));
const summary = ref<ReconciliationResult | null>(null);
const loading = ref(false);
const error = ref('');
const diffDate = ref(addDaysStr(todayStr(), -1));
const diffRows = ref<ReconciliationOrderRow[]>([]);
const diffLoading = ref(false);
const diffTotal = ref(0);
const diffPage = ref(1);
const diffPages = computed(() => Math.max(1, Math.ceil(diffTotal.value / 20)));

const txType = ref('');
const txMethod = ref('');
const txRows = ref<TransactionRow[]>([]);
const txLoading = ref(false);
const txTotal = ref(0);
const txPage = ref(1);
const txPages = computed(() => Math.max(1, Math.ceil(txTotal.value / 20)));

// ---- B3-2b 日终批次 + 差异队列 ----
const isNarrow = ref(false);
const compact = ref(false);
let narrowQuery: MediaQueryList | null = null;
let compactQuery: MediaQueryList | null = null;

const runDate = ref(addDaysStr(todayStr(), -1));
const runs = ref<ReconcileRun[]>([]);
const runsLoading = ref(false);
const runTotal = ref(0);
const runPage = ref(1);
const runPageSize = 10;
const runPages = computed(() => Math.max(1, Math.ceil(runTotal.value / runPageSize)));
const heartbeat = ref<ReconcileHeartbeat | null>(null);
const onlineChannel = ref<ReconcileOnlineChannel | null>(null);
const selectedRunId = ref('');
const queueRun = ref<ReconcileRun | null>(null);

const queueRows = ref<ReconcileDiff[]>([]);
const queueLoading = ref(false);
const queueTotal = ref(0);
const queuePage = ref(1);
const queuePageSize = 20;
const queuePages = computed(() => Math.max(1, Math.ceil(queueTotal.value / queuePageSize)));
const queueStatus = ref('OPEN');
const queueBizType = ref('');

const running = ref(false);
const resolveVisible = ref(false);
const resolveTarget = ref<ReconcileDiff | null>(null);
const resolution = ref<'SUPPLEMENT' | 'SUSPEND' | 'IGNORE'>('SUPPLEMENT');
const resolveReason = ref('');
const resolving = ref(false);

const canRepair = computed(() => auth.user?.roles.includes('SHOP_MANAGER') ?? false);
const canOperate = computed(
  () => auth.user?.roles.some((role) => role === 'SHOP_MANAGER' || role === 'FINANCE') ?? false,
);
const diffPositive = computed(() => (summary.value?.summary.diff ?? 0) > 0);
const diffNegative = computed(() => (summary.value?.summary.diff ?? 0) < 0);

const RUN_STATUS: Record<
  string,
  { label: string; type: 'primary' | 'success' | 'warning' | 'danger' | 'info' }
> = {
  PENDING: { label: '待执行', type: 'info' },
  RUNNING: { label: '执行中', type: 'primary' },
  MATCHED: { label: '账实一致', type: 'success' },
  DIFF: { label: '有差异', type: 'warning' },
  RESOLVED: { label: '差异已结案', type: 'success' },
  PARTIAL: { label: '部分失败', type: 'warning' },
  FAILED: { label: '失败', type: 'danger' },
};

const DIFF_STATUS: Record<
  string,
  { label: string; type: 'primary' | 'success' | 'warning' | 'danger' | 'info' }
> = {
  OPEN: { label: '待处理', type: 'warning' },
  RESOLVED: { label: '已结案', type: 'success' },
  IGNORED: { label: '已忽略', type: 'info' },
};

const RESOLUTION_OPTIONS: Array<{
  value: 'SUPPLEMENT' | 'SUSPEND' | 'IGNORE';
  label: string;
  hint: string;
}> = [
  { value: 'SUPPLEMENT', label: '补录', hint: '已在业务侧补登记，注明补录单号/凭证' },
  { value: 'SUSPEND', label: '挂账', hint: '暂不调整，留待后续核销，注明挂账原因' },
  { value: 'IGNORE', label: '忽略', hint: '确认无需处理（如口径差异），注明依据' },
];

const methodLabels: Record<string, string> = {
  WECHAT: '微信',
  CASH: '现金',
  OFFLINE_TRANSFER: '线下转账',
  GROUPON: '团购',
  OTHER: '其他',
  ORIGINAL: '原路退回',
};

function runStatusOf(status: string): {
  label: string;
  type: 'primary' | 'success' | 'warning' | 'danger' | 'info';
} {
  return RUN_STATUS[status] ?? { label: status, type: 'info' };
}

function diffStatusOf(status: string): {
  label: string;
  type: 'primary' | 'success' | 'warning' | 'danger' | 'info';
} {
  return DIFF_STATUS[status] ?? { label: status, type: 'info' };
}

async function loadSummary(): Promise<void> {
  const shopId = shopStore.activeShopId;
  if (!shopId) return;
  loading.value = true;
  error.value = '';
  try {
    summary.value = await financeApi.reconciliation({ shopId, from: from.value, to: to.value });
  } catch (err) {
    error.value = (err as Error).message;
  } finally {
    loading.value = false;
  }
}

async function loadDiff(): Promise<void> {
  const shopId = shopStore.activeShopId;
  if (!shopId) return;
  diffLoading.value = true;
  try {
    const result = await financeApi.reconciliationOrders({
      shopId,
      date: diffDate.value,
      page: diffPage.value,
      pageSize: 20,
    });
    diffRows.value = result.list;
    diffTotal.value = result.total;
  } catch {
    diffRows.value = [];
    diffTotal.value = 0;
  } finally {
    diffLoading.value = false;
  }
}

async function loadTx(): Promise<void> {
  const shopId = shopStore.activeShopId;
  if (!shopId) return;
  txLoading.value = true;
  try {
    const result = await financeApi.transactions({
      shopId,
      from: from.value,
      to: to.value,
      type: txType.value || undefined,
      payMethod: txMethod.value || undefined,
      page: txPage.value,
      pageSize: 20,
    });
    txRows.value = result.list;
    txTotal.value = result.total;
  } catch {
    txRows.value = [];
    txTotal.value = 0;
  } finally {
    txLoading.value = false;
  }
}

async function loadRuns(selectLatest = false): Promise<void> {
  const shopId = shopStore.activeShopId;
  if (!shopId) return;
  runsLoading.value = true;
  try {
    const result = await financeApi.reconcileRuns({
      shopId,
      date: runDate.value,
      page: runPage.value,
      pageSize: runPageSize,
    });
    runs.value = result.list;
    runTotal.value = result.total;
    heartbeat.value = result.heartbeat;
    onlineChannel.value = result.onlineChannel;
    if (
      selectLatest ||
      !selectedRunId.value ||
      !result.list.some((run) => run.id === selectedRunId.value)
    ) {
      selectedRunId.value = result.list[0]?.id ?? '';
      queuePage.value = 1;
    }
    await loadQueue();
  } catch {
    runs.value = [];
    runTotal.value = 0;
    queueRows.value = [];
    queueTotal.value = 0;
  } finally {
    runsLoading.value = false;
  }
}

async function loadQueue(): Promise<void> {
  const shopId = shopStore.activeShopId;
  if (!shopId) return;
  if (!selectedRunId.value) {
    queueRows.value = [];
    queueTotal.value = 0;
    queueRun.value = null;
    return;
  }
  queueLoading.value = true;
  try {
    const result = await financeApi.reconcileDiffs({
      reconcileId: selectedRunId.value,
      shopId,
      date: runDate.value,
      status: queueStatus.value || undefined,
      bizType: queueBizType.value || undefined,
      page: queuePage.value,
      pageSize: queuePageSize,
    });
    queueRows.value = result.list;
    queueTotal.value = result.total;
    queueRun.value = result.reconcile;
    onlineChannel.value = result.onlineChannel;
    const index = runs.value.findIndex((run) => run.id === result.reconcile.id);
    if (index >= 0) {
      runs.value[index] = result.reconcile;
    }
  } catch {
    queueRows.value = [];
    queueTotal.value = 0;
  } finally {
    queueLoading.value = false;
  }
}

async function executeRun(shopId?: string, date?: string): Promise<void> {
  const targetShop = shopId ?? shopStore.activeShopId;
  if (!targetShop) {
    ElMessage.warning('请先选择门店');
    return;
  }
  const targetDate = date ?? runDate.value;
  try {
    await ElMessageBox.confirm(
      `对 ${targetDate}（Asia/Shanghai）执行日终对账？同日重复执行不会重复入队，已结案差异保持原结论。`,
      shopId ? '重跑日终对账' : '执行日终对账',
      { type: 'warning', confirmButtonText: '执行', cancelButtonText: '取消' },
    );
  } catch {
    return;
  }
  running.value = true;
  try {
    const result = await financeApi.createReconcileRun({ shopId: targetShop, date: targetDate });
    if (result.status === 'PARTIAL') {
      ElMessage.warning(
        `部分门店失败：${result.failedShops.map((shop) => `${shop.shopName}（${shop.reason}）`).join('；')}`,
      );
    } else if (result.status === 'FAILED') {
      ElMessage.error(
        result.failedShops.map((shop) => `${shop.shopName}：${shop.reason}`).join('；') ||
          '对账失败',
      );
    } else if (result.status === 'MATCHED') {
      ElMessage.success('账实一致，日终对账完成');
    } else if (result.status === 'RESOLVED') {
      ElMessage.success('差异已全部结案，批次收敛为已结案');
    } else {
      const run = result.results[0];
      ElMessage.warning(
        `存在差异：金额差 ${money(run?.netDelta ?? 0)}，笔数差 ${run?.countDelta ?? 0}，请到差异队列处理`,
      );
    }
    runDate.value = targetDate;
    runPage.value = 1;
    selectedRunId.value = '';
    await loadRuns(true);
  } catch {
    // 错误提示由 http 拦截器统一展示
  } finally {
    running.value = false;
  }
}

function selectRun(run: ReconcileRun | Record<string, unknown>): void {
  selectedRunId.value = String((run as ReconcileRun).id);
  queuePage.value = 1;
  void loadQueue();
}

function openResolve(row: ReconcileDiff | Record<string, unknown>): void {
  resolveTarget.value = row as ReconcileDiff;
  resolution.value = 'SUPPLEMENT';
  resolveReason.value = '';
  resolveVisible.value = true;
}

async function submitResolve(): Promise<void> {
  const target = resolveTarget.value;
  if (!target) return;
  const reason = resolveReason.value.trim();
  if (reason.length < 2) {
    ElMessage.warning('请填写结案原因（至少 2 个字符）');
    return;
  }
  resolving.value = true;
  try {
    const result = await financeApi.resolveReconcileDiff(target.id, {
      resolution: resolution.value,
      reason,
    });
    ElMessage.success(result.alreadyResolved ? '该差异已按同一结论结案' : '差异已结案');
    resolveVisible.value = false;
    await loadRuns();
  } catch {
    // 错误提示由 http 拦截器统一展示
  } finally {
    resolving.value = false;
  }
}

function changeRunPage(next: number): void {
  runPage.value = next;
  void loadRuns();
}

function changeQueuePage(next: number): void {
  queuePage.value = next;
  void loadQueue();
}

function syncNarrow(event: MediaQueryListEvent | MediaQueryList): void {
  isNarrow.value = event.matches;
}

function syncCompact(event: MediaQueryListEvent | MediaQueryList): void {
  compact.value = event.matches;
}

async function refreshAll(): Promise<void> {
  diffPage.value = 1;
  txPage.value = 1;
  diffDate.value = from.value;
  runPage.value = 1;
  await Promise.all([loadSummary(), loadDiff(), loadTx(), loadRuns(true)]);
}

// Element Plus 表格插槽行类型为 DefaultRow，这里按渲染字段读取
async function repair(
  row: { orderId: string; orderNo: string } | Record<string, unknown>,
): Promise<void> {
  const target = row as { orderId: string; orderNo: string };
  try {
    await ElMessageBox.confirm(
      `以流水为准修复订单 ${target.orderNo}？将回写实收/已退金额并写审计。`,
      '差异修复',
      { type: 'warning', confirmButtonText: '确认修复', cancelButtonText: '取消' },
    );
  } catch {
    return;
  }
  try {
    await financeApi.repair(target.orderId);
    ElMessage.success('已按流水回写订单金额');
    await refreshAll();
  } catch (err) {
    ElMessage.error((err as Error).message);
  }
}

watch([from, to], () => {
  diffDate.value = from.value;
  diffPage.value = 1;
  txPage.value = 1;
  void loadSummary();
  void loadDiff();
  void loadTx();
});

onMounted(async () => {
  narrowQuery = window.matchMedia('(max-width: 767px)');
  compactQuery = window.matchMedia('(max-width: 1200px)');
  syncNarrow(narrowQuery);
  syncCompact(compactQuery);
  narrowQuery.addEventListener('change', syncNarrow);
  compactQuery.addEventListener('change', syncCompact);
  await shopStore.ensureLoaded();
  await refreshAll();
});

onBeforeUnmount(() => {
  narrowQuery?.removeEventListener('change', syncNarrow);
  compactQuery?.removeEventListener('change', syncCompact);
});
</script>

<template>
  <div class="page">
    <div class="page-head">
      <div>
        <div class="page-title">对账</div>
        <div class="page-sub">应收 / 订单实收 / 流水实收 / 差异 · 口径统一由服务端视图计算</div>
      </div>
      <div class="toolbar">
        <el-button
          size="small"
          :type="from === todayStr() ? 'primary' : 'default'"
          plain
          @click="
            from = todayStr();
            to = todayStr();
          "
        >
          今天
        </el-button>
        <el-button
          size="small"
          :type="to === addDaysStr(todayStr(), -1) ? 'primary' : 'default'"
          plain
          @click="
            from = addDaysStr(todayStr(), -1);
            to = addDaysStr(todayStr(), -1);
          "
        >
          昨天
        </el-button>
        <el-date-picker v-model="from" type="date" value-format="YYYY-MM-DD" style="width: 130px" />
        <span class="muted">至</span>
        <el-date-picker v-model="to" type="date" value-format="YYYY-MM-DD" style="width: 130px" />
        <el-button :loading="loading" @click="refreshAll"
          ><el-icon><Refresh /></el-icon
        ></el-button>
      </div>
    </div>

    <div v-if="isNarrow" class="desktop-hint">
      <div class="desktop-hint__title">对账请使用桌面端</div>
      <div class="desktop-hint__text">
        日终批次与差异队列需要 ≥768px 宽度的电脑浏览器；手机端不提供导出与对账操作。
      </div>
    </div>

    <template v-else>
      <div class="channel-bar">
        <div class="channel-main">
          <el-tag
            size="small"
            :type="onlineChannel?.connected ? 'success' : 'warning'"
            effect="plain"
          >
            {{ onlineChannel?.label ?? '线上通道状态未知' }}
          </el-tag>
          <span class="small muted">{{ onlineChannel?.notice }}</span>
        </div>
        <div class="channel-heartbeat">
          <span class="small" :class="heartbeat?.healthy ? 'text-ok' : 'text-warn'">
            日终任务：
            {{
              heartbeat?.lastRunDate
                ? `${heartbeat.lastRunDate} · ${heartbeat.note}`
                : (heartbeat?.note ?? '尚未执行')
            }}
          </span>
          <el-tag v-if="heartbeat?.failedShops?.length" size="small" type="danger" effect="plain">
            失败 {{ heartbeat.failedShops.length }} 家
          </el-tag>
        </div>
      </div>

      <div class="card">
        <div class="card-head">
          <h2>日终批次</h2>
          <div class="row-line">
            <el-date-picker
              v-model="runDate"
              type="date"
              value-format="YYYY-MM-DD"
              size="small"
              style="width: 132px"
              @change="
                runPage = 1;
                selectedRunId = '';
                loadRuns(true);
              "
            />
            <el-button
              v-if="canOperate"
              size="small"
              type="primary"
              :loading="running"
              @click="executeRun()"
            >
              执行日终
            </el-button>
            <el-button size="small" :loading="runsLoading" @click="loadRuns()">
              <el-icon><Refresh /></el-icon>
            </el-button>
            <span class="small muted">共 {{ runTotal }} 个批次 · Asia/Shanghai</span>
          </div>
        </div>
        <el-table
          :data="runs"
          size="small"
          empty-text="该日还没有日终批次，点击「执行日终」生成"
          :show-overflow-tooltip="true"
        >
          <el-table-column label="日期" width="104">
            <template #default="{ row }">{{ row.date }}</template>
          </el-table-column>
          <el-table-column label="状态" width="108">
            <template #default="{ row }">
              <el-tag size="small" :type="runStatusOf(row.status).type" effect="plain">
                {{ runStatusOf(row.status).label }}
              </el-tag>
            </template>
          </el-table-column>
          <el-table-column label="票款" width="152">
            <template #default="{ row }"
              >{{ row.ticketCount }} 笔 / {{ money(row.ticketFen) }}</template
            >
          </el-table-column>
          <el-table-column label="加购" width="146">
            <template #default="{ row }"
              >{{ row.addonCount }} 笔 / {{ money(row.addonFen) }}</template
            >
          </el-table-column>
          <el-table-column label="退款" width="146">
            <template #default="{ row }"
              >{{ row.refundCount }} 笔 / {{ money(row.refundFen) }}</template
            >
          </el-table-column>
          <el-table-column v-if="!compact" label="台账" width="146">
            <template #default="{ row }"
              >{{ row.ledgerCount }} 笔 / {{ money(row.ledgerFen) }}</template
            >
          </el-table-column>
          <el-table-column label="金额差" width="110">
            <template #default="{ row }">
              <span :class="row.netDelta === 0 ? 'text-ok' : 'text-danger'">{{
                money(row.netDelta)
              }}</span>
            </template>
          </el-table-column>
          <el-table-column label="笔数差" width="84">
            <template #default="{ row }">
              <span :class="{ 'text-danger': row.countDelta !== 0 }">{{ row.countDelta }}</span>
            </template>
          </el-table-column>
          <el-table-column label="差异队列" width="102">
            <template #default="{ row }">
              <el-button size="small" text type="primary" @click="selectRun(row)">
                {{ row.openDiffCount }} 待处理
              </el-button>
            </template>
          </el-table-column>
          <el-table-column v-if="!compact" label="触发/操作人" width="112">
            <template #default="{ row }">
              {{ row.triggerType === 'CRON' ? '日终任务' : (row.operatorName ?? '手工') }}
            </template>
          </el-table-column>
          <el-table-column v-if="!compact" label="完成时间" width="132">
            <template #default="{ row }">{{ stamp(row.finishedAt ?? row.startedAt) }}</template>
          </el-table-column>
          <el-table-column label="操作" width="148" fixed="right">
            <template #default="{ row }">
              <el-button
                v-if="(row.status === 'FAILED' || row.status === 'PARTIAL') && canOperate"
                size="small"
                text
                type="warning"
                @click="executeRun(row.shopId, row.date)"
              >
                重跑
              </el-button>
              <el-button size="small" text type="primary" @click="selectRun(row)">差异</el-button>
            </template>
          </el-table-column>
        </el-table>
        <div v-if="runTotal > runPageSize" class="pager">
          <el-button size="small" :disabled="runPage <= 1" @click="changeRunPage(runPage - 1)"
            >上一页</el-button
          >
          <span class="small muted">{{ runPage }} / {{ runPages }}</span>
          <el-button
            size="small"
            :disabled="runPage >= runPages"
            @click="changeRunPage(runPage + 1)"
            >下一页</el-button
          >
        </div>
        <div class="foot-note">
          {{
            onlineChannel?.connected
              ? '线上通道已配置：对账包含线上流水；'
              : '线上通道未接入：仅覆盖线下登记口径，mock 支付不计入支付成功数；'
          }}押金仅展示，不计金额。失败门店可单独重跑，不影响其他门店的批次结果。
        </div>
      </div>

      <div class="card">
        <div class="card-head">
          <h2>差异队列</h2>
          <div class="row-line">
            <span v-if="queueRun" class="small muted">
              批次 {{ queueRun.date }} · {{ queueRun.shopName }}
            </span>
            <el-select
              v-model="queueStatus"
              size="small"
              style="width: 118px"
              @change="
                queuePage = 1;
                loadQueue();
              "
            >
              <el-option label="待处理" value="OPEN" />
              <el-option label="已结案" value="RESOLVED" />
              <el-option label="已忽略" value="IGNORED" />
              <el-option label="全部" value="ALL" />
            </el-select>
            <el-select
              v-model="queueBizType"
              size="small"
              clearable
              placeholder="全部业务流"
              style="width: 130px"
              @change="
                queuePage = 1;
                loadQueue();
              "
            >
              <el-option label="票款" value="PAYMENT" />
              <el-option label="加购" value="ADDON" />
              <el-option label="退款" value="REFUND" />
            </el-select>
            <span class="small muted">共 {{ queueTotal }} 条</span>
            <el-button size="small" :loading="queueLoading" @click="loadQueue">
              <el-icon><Refresh /></el-icon>
            </el-button>
          </div>
        </div>
        <div
          v-if="queueRun && queueRun.openDiffCount === 0 && queueRun.resolvedDiffCount > 0"
          class="queue-tip"
        >
          该批次差异已全部结案，批次状态为「差异已结案」。
        </div>
        <el-table
          :data="queueRows"
          size="small"
          empty-text="没有差异，账实一致"
          :show-overflow-tooltip="true"
        >
          <el-table-column label="业务流" width="84">
            <template #default="{ row }">{{ row.bizTypeLabel }}</template>
          </el-table-column>
          <el-table-column prop="bizKey" label="业务键" width="150" />
          <el-table-column label="差异类型" width="128">
            <template #default="{ row }">{{ row.diffTypeLabel }}</template>
          </el-table-column>
          <el-table-column label="业务侧" width="110">
            <template #default="{ row }">
              {{ row.bizFen === null ? '—' : money(row.bizFen) }}
            </template>
          </el-table-column>
          <el-table-column label="台账侧" width="110">
            <template #default="{ row }">
              {{ row.ledgerFen === null ? '—' : money(row.ledgerFen) }}
            </template>
          </el-table-column>
          <el-table-column label="差额" width="110">
            <template #default="{ row }">
              <span class="text-danger">{{ money(row.deltaFen ?? 0) }}</span>
            </template>
          </el-table-column>
          <el-table-column label="状态" width="92">
            <template #default="{ row }">
              <el-tag size="small" :type="diffStatusOf(row.status).type" effect="plain">
                {{ diffStatusOf(row.status).label }}
              </el-tag>
            </template>
          </el-table-column>
          <el-table-column label="结论/原因" min-width="180">
            <template #default="{ row }">
              <span v-if="row.resolutionLabel"
                >{{ row.resolutionLabel }} · {{ row.note ?? '—' }}</span
              >
              <span v-else class="muted">待结案</span>
            </template>
          </el-table-column>
          <el-table-column v-if="!compact" label="结案人/时间" width="154">
            <template #default="{ row }">
              {{ row.resolvedByName ?? '—' }}
              <span v-if="row.resolvedAt" class="small muted"> · {{ stamp(row.resolvedAt) }}</span>
            </template>
          </el-table-column>
          <el-table-column label="操作" width="92" fixed="right">
            <template #default="{ row }">
              <el-button
                v-if="row.status === 'OPEN' && canOperate"
                size="small"
                text
                type="primary"
                @click="openResolve(row)"
              >
                结案
              </el-button>
              <span v-else-if="row.status === 'OPEN'" class="small muted">只读</span>
              <span v-else class="small muted">已结案</span>
            </template>
          </el-table-column>
        </el-table>
        <div v-if="queueTotal > queuePageSize" class="pager">
          <el-button size="small" :disabled="queuePage <= 1" @click="changeQueuePage(queuePage - 1)"
            >上一页</el-button
          >
          <span class="small muted">{{ queuePage }} / {{ queuePages }}</span>
          <el-button
            size="small"
            :disabled="queuePage >= queuePages"
            @click="changeQueuePage(queuePage + 1)"
            >下一页</el-button
          >
        </div>
        <div class="foot-note">
          退款按负数计入台账，差额 = 业务 − 台账。结案必须选择补录/挂账/忽略并填写原因（≥2
          字），结论写审计且不可覆盖； 需变更时请重新执行日终对账。
        </div>
      </div>

      <div v-if="error" class="error-banner">
        <span>{{ error }}</span>
        <el-button size="small" text @click="loadSummary">重试</el-button>
      </div>

      <div class="metric-grid">
        <div class="metric">
          <div class="metric-label">应收（订单总额）</div>
          <div class="metric-value">{{ money(summary?.summary.shouldReceive ?? 0) }}</div>
          <div class="metric-foot">按创建日</div>
        </div>
        <div class="metric">
          <div class="metric-label">订单实收</div>
          <div class="metric-value">{{ money(summary?.summary.orderNet ?? 0) }}</div>
          <div class="metric-foot">paid − refunded，按支付日</div>
        </div>
        <div class="metric">
          <div class="metric-label">流水实收</div>
          <div class="metric-value">{{ money(summary?.summary.flowNet ?? 0) }}</div>
          <div class="metric-foot">支付成功 − 退款成功</div>
        </div>
        <div class="metric" :class="{ 'metric--diff': (summary?.summary.diff ?? 0) !== 0 }">
          <div class="metric-label">差异</div>
          <div class="metric-value" :class="{ 'text-danger': (summary?.summary.diff ?? 0) !== 0 }">
            {{ money(summary?.summary.diff ?? 0) }}
          </div>
          <div class="metric-foot">
            {{ diffPositive ? '订单实收高于流水' : diffNegative ? '流水高于订单实收' : '账实一致' }}
          </div>
        </div>
      </div>

      <div class="card">
        <div class="card-head">
          <h2>日终汇总</h2>
          <span class="small muted"
            >差异日 {{ summary?.diffDays ?? 0 }} 天 · 更新于
            {{ dateTime(summary?.updatedAt) }}</span
          >
        </div>
        <el-table :data="summary?.byDay ?? []" size="small" :show-overflow-tooltip="true">
          <el-table-column prop="bizDate" label="日期" width="110" />
          <el-table-column label="应收" width="120">
            <template #default="{ row }">{{ money(row.shouldReceive) }}</template>
          </el-table-column>
          <el-table-column label="订单实收" width="120">
            <template #default="{ row }">{{ money(row.orderNet) }}</template>
          </el-table-column>
          <el-table-column label="流水实收" width="120">
            <template #default="{ row }">{{ money(row.flowNet) }}</template>
          </el-table-column>
          <el-table-column label="差异" width="120">
            <template #default="{ row }">
              <span :class="{ 'text-danger': row.diff !== 0 }">{{ money(row.diff) }}</span>
            </template>
          </el-table-column>
          <el-table-column label="提示" min-width="180">
            <template #default="{ row }">
              <span v-if="row.diff === 0" class="muted">账实一致</span>
              <span v-else class="text-warn">存在差异，查看下方差异清单</span>
            </template>
          </el-table-column>
        </el-table>
        <div class="foot-note">{{ summary?.note }}</div>
      </div>

      <div class="card">
        <div class="card-head">
          <h2>差异清单</h2>
          <div class="row-line">
            <el-date-picker
              v-model="diffDate"
              type="date"
              value-format="YYYY-MM-DD"
              size="small"
              style="width: 130px"
              @change="
                diffPage = 1;
                loadDiff();
              "
            />
            <span class="small muted">共 {{ diffTotal }} 笔</span>
            <el-button size="small" :loading="diffLoading" @click="loadDiff">刷新</el-button>
          </div>
        </div>
        <el-table :data="diffRows" size="small" empty-text="这一天账实一致，没有差异订单">
          <el-table-column prop="orderNo" label="订单号" width="150" />
          <el-table-column label="订单实收" width="110">
            <template #default="{ row }">{{ money(row.orderNet) }}</template>
          </el-table-column>
          <el-table-column label="流水实收" width="110">
            <template #default="{ row }">{{ money(row.flowNet) }}</template>
          </el-table-column>
          <el-table-column label="差异" width="110">
            <template #default="{ row }">
              <span class="text-danger">{{ money(row.diff) }}</span>
            </template>
          </el-table-column>
          <el-table-column prop="reasonHint" label="可能原因" min-width="150" />
          <el-table-column prop="status" label="订单状态" width="120" />
          <el-table-column label="操作" width="90">
            <template #default="{ row }">
              <el-button v-if="canRepair" size="small" text type="primary" @click="repair(row)"
                >修复</el-button
              >
              <span v-else class="muted small">仅店长</span>
            </template>
          </el-table-column>
        </el-table>
        <div v-if="diffTotal > 20" class="pager">
          <el-button
            size="small"
            :disabled="diffPage <= 1"
            @click="
              diffPage -= 1;
              loadDiff();
            "
            >上一页</el-button
          >
          <span class="small muted">{{ diffPage }} / {{ diffPages }}</span>
          <el-button
            size="small"
            :disabled="diffPage >= diffPages"
            @click="
              diffPage += 1;
              loadDiff();
            "
            >下一页</el-button
          >
        </div>
      </div>

      <div class="card">
        <div class="card-head">
          <h2>支付 / 退款流水</h2>
          <div class="row-line">
            <el-select
              v-model="txType"
              size="small"
              placeholder="全部类型"
              clearable
              style="width: 120px"
              @change="
                txPage = 1;
                loadTx();
              "
            >
              <el-option label="收款" value="PAY" />
              <el-option label="退款" value="REFUND" />
            </el-select>
            <el-select
              v-model="txMethod"
              size="small"
              placeholder="全部方式"
              clearable
              style="width: 130px"
              @change="
                txPage = 1;
                loadTx();
              "
            >
              <el-option label="微信" value="WECHAT" />
              <el-option label="现金" value="CASH" />
              <el-option label="线下转账" value="OFFLINE_TRANSFER" />
              <el-option label="团购" value="GROUPON" />
              <el-option label="其他" value="OTHER" />
              <el-option label="原路退回" value="ORIGINAL" />
            </el-select>
            <span class="small muted">共 {{ txTotal }} 笔</span>
          </div>
        </div>
        <el-table :data="txRows" size="small" empty-text="这一天还没有收款记录">
          <el-table-column label="时间" width="150">
            <template #default="{ row }">{{ dateTime(row.at) }}</template>
          </el-table-column>
          <el-table-column prop="tradeNo" label="流水号" min-width="150" show-overflow-tooltip />
          <el-table-column label="类型" width="80">
            <template #default="{ row }">
              <el-tag
                size="small"
                :type="row.type === 'PAY' ? 'success' : 'warning'"
                effect="plain"
              >
                {{ row.type === 'PAY' ? '收款' : '退款' }}
              </el-tag>
            </template>
          </el-table-column>
          <el-table-column label="金额" width="110">
            <template #default="{ row }">{{ money(row.amount) }}</template>
          </el-table-column>
          <el-table-column label="方式" width="100">
            <template #default="{ row }">{{ methodLabels[row.method] ?? row.method }}</template>
          </el-table-column>
          <el-table-column prop="status" label="状态" width="90" />
          <el-table-column prop="orderNo" label="订单号" width="150" />
          <el-table-column label="登记人/备注" min-width="150">
            <template #default="{ row }">
              <span>{{ row.collectedByName ?? row.collectedBy ?? '—' }}</span>
              <span v-if="row.collectedNote" class="small muted"> · {{ row.collectedNote }}</span>
            </template>
          </el-table-column>
        </el-table>
        <div v-if="txTotal > 20" class="pager">
          <el-button
            size="small"
            :disabled="txPage <= 1"
            @click="
              txPage -= 1;
              loadTx();
            "
            >上一页</el-button
          >
          <span class="small muted">{{ txPage }} / {{ txPages }}</span>
          <el-button
            size="small"
            :disabled="txPage >= txPages"
            @click="
              txPage += 1;
              loadTx();
            "
            >下一页</el-button
          >
        </div>
      </div>
    </template>

    <el-dialog v-model="resolveVisible" title="差异结案" width="470px">
      <div v-if="resolveTarget" class="resolve-body">
        <div class="resolve-summary">
          <span class="muted">业务键</span>
          <span class="mono">{{ resolveTarget.bizKey }}</span>
          <span class="muted">差异</span>
          <span>{{ resolveTarget.diffTypeLabel }} · {{ money(resolveTarget.deltaFen ?? 0) }}</span>
        </div>
        <el-radio-group v-model="resolution" class="resolve-options">
          <el-radio v-for="option in RESOLUTION_OPTIONS" :key="option.value" :value="option.value">
            {{ option.label }}
            <span class="small muted">· {{ option.hint }}</span>
          </el-radio>
        </el-radio-group>
        <el-input
          v-model="resolveReason"
          type="textarea"
          :rows="3"
          maxlength="200"
          show-word-limit
          placeholder="必填：补录单号 / 挂账说明 / 忽略原因（≥2 字）"
        />
        <div class="foot-note">
          结案结论与原因会写入审计并锁定；如需变更，请重新执行日终对账后再处理。
        </div>
      </div>
      <template #footer>
        <el-button size="small" @click="resolveVisible = false">取消</el-button>
        <el-button size="small" type="primary" :loading="resolving" @click="submitResolve"
          >确认结案</el-button
        >
      </template>
    </el-dialog>
  </div>
</template>

<style scoped>
.metric--diff {
  border-color: var(--amber-line);
}

.text-danger {
  color: var(--red);
}

.text-warn {
  color: var(--amber);
}

.text-ok {
  color: var(--green, #2f9e6f);
}

.channel-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
  padding: 8px 12px;
  border: 1px solid var(--line);
  border-radius: var(--r-btn);
  background: var(--panel-2, var(--panel));
}

.channel-main,
.channel-heartbeat {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.queue-tip {
  margin-bottom: 8px;
  padding: 6px 10px;
  border: 1px dashed var(--line);
  border-radius: 6px;
  color: var(--muted);
  font-size: 11px;
}

.desktop-hint {
  padding: 26px 20px;
  border: 1px dashed var(--line);
  border-radius: var(--r-btn);
  background: var(--panel);
  text-align: center;
}

.desktop-hint__title {
  font-size: 15px;
  font-weight: 600;
}

.desktop-hint__text {
  margin-top: 6px;
  color: var(--muted);
  font-size: 12px;
}

.resolve-body {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.resolve-summary {
  display: grid;
  grid-template-columns: 64px minmax(0, 1fr);
  gap: 4px 10px;
  font-size: 12px;
}

.resolve-options {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 6px;
}

.resolve-options :deep(.el-radio) {
  height: auto;
  margin-right: 0;
  white-space: normal;
}

.error-banner {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 12px;
  border: 1px solid rgba(245, 108, 108, 0.36);
  border-radius: 6px;
  background: rgba(245, 108, 108, 0.1);
  color: var(--red);
  font-size: 12px;
}

.foot-note {
  margin-top: 8px;
  color: var(--muted);
  font-size: 11px;
  line-height: 1.7;
}

.pager {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 8px;
}
</style>
