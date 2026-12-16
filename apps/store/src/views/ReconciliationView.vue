<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { Refresh } from '@element-plus/icons-vue';
import {
  financeApi,
  type ReconciliationOrderRow,
  type ReconciliationResult,
  type TransactionRow,
} from '@/api/finance';
import { useAuthStore } from '@/stores/auth';
import { useShopStore } from '@/stores/shop';
import { addDaysStr, dateTime, money, todayStr } from '@/utils/format';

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

const canRepair = computed(() => auth.user?.roles.includes('SHOP_MANAGER') ?? false);
const diffPositive = computed(() => (summary.value?.summary.diff ?? 0) > 0);
const diffNegative = computed(() => (summary.value?.summary.diff ?? 0) < 0);

const methodLabels: Record<string, string> = {
  WECHAT: '微信',
  CASH: '现金',
  OFFLINE_TRANSFER: '线下转账',
  GROUPON: '团购',
  OTHER: '其他',
  ORIGINAL: '原路退回',
};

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

async function refreshAll(): Promise<void> {
  diffPage.value = 1;
  txPage.value = 1;
  diffDate.value = from.value;
  await Promise.all([loadSummary(), loadDiff(), loadTx()]);
}

// Element Plus 表格插槽行类型为 DefaultRow，这里按渲染字段读取
async function repair(row: { orderId: string; orderNo: string } | Record<string, unknown>): Promise<void> {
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
  await shopStore.ensureLoaded();
  await refreshAll();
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
        <el-button size="small" :type="from === todayStr() ? 'primary' : 'default'" plain @click="from = todayStr(); to = todayStr()">
          今天
        </el-button>
        <el-button size="small" :type="to === addDaysStr(todayStr(), -1) ? 'primary' : 'default'" plain @click="from = addDaysStr(todayStr(), -1); to = addDaysStr(todayStr(), -1)">
          昨天
        </el-button>
        <el-date-picker v-model="from" type="date" value-format="YYYY-MM-DD" style="width: 130px" />
        <span class="muted">至</span>
        <el-date-picker v-model="to" type="date" value-format="YYYY-MM-DD" style="width: 130px" />
        <el-button :loading="loading" @click="refreshAll"><el-icon><Refresh /></el-icon></el-button>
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
        <span class="small muted">差异日 {{ summary?.diffDays ?? 0 }} 天 · 更新于 {{ dateTime(summary?.updatedAt) }}</span>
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
          <el-date-picker v-model="diffDate" type="date" value-format="YYYY-MM-DD" size="small" style="width: 130px" @change="diffPage = 1; loadDiff()" />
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
            <el-button v-if="canRepair" size="small" text type="primary" @click="repair(row)">修复</el-button>
            <span v-else class="muted small">仅店长</span>
          </template>
        </el-table-column>
      </el-table>
      <div v-if="diffTotal > 20" class="pager">
        <el-button size="small" :disabled="diffPage <= 1" @click="diffPage -= 1; loadDiff()">上一页</el-button>
        <span class="small muted">{{ diffPage }} / {{ diffPages }}</span>
        <el-button size="small" :disabled="diffPage >= diffPages" @click="diffPage += 1; loadDiff()">下一页</el-button>
      </div>
    </div>

    <div class="card">
      <div class="card-head">
        <h2>支付 / 退款流水</h2>
        <div class="row-line">
          <el-select v-model="txType" size="small" placeholder="全部类型" clearable style="width: 120px" @change="txPage = 1; loadTx()">
            <el-option label="收款" value="PAY" />
            <el-option label="退款" value="REFUND" />
          </el-select>
          <el-select v-model="txMethod" size="small" placeholder="全部方式" clearable style="width: 130px" @change="txPage = 1; loadTx()">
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
            <el-tag size="small" :type="row.type === 'PAY' ? 'success' : 'warning'" effect="plain">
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
        <el-button size="small" :disabled="txPage <= 1" @click="txPage -= 1; loadTx()">上一页</el-button>
        <span class="small muted">{{ txPage }} / {{ txPages }}</span>
        <el-button size="small" :disabled="txPage >= txPages" @click="txPage += 1; loadTx()">下一页</el-button>
      </div>
    </div>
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
