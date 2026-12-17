<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { Refresh } from '@element-plus/icons-vue';
import { refundsApi, type RefundDetailResult, type RefundItemView, type RefundRow } from '@/api/refunds';
import { useShopStore } from '@/stores/shop';
import { dateTime, money, timeOf } from '@/utils/format';

type QueueKey = 'REQUESTED' | 'PROCESSING' | 'FAILED' | 'STALE';

const shopStore = useShopStore();
const queue = ref<QueueKey>('REQUESTED');
const rows = ref<RefundRow[]>([]);
const meta = ref<{ modeText: string; retryLimit: number } | null>(null);
const total = ref(0);
const page = ref(1);
const loading = ref(false);
const error = ref('');

const detailOpen = ref(false);
const detail = ref<RefundDetailResult | null>(null);
const detailLoading = ref(false);

const rejectOpen = ref(false);
const rejectTarget = ref<RefundRow | null>(null);
const rejectReason = ref('');

const itemRejectOpen = ref(false);
const itemRejectTarget = ref<{ refundId: string; item: RefundItemView } | null>(null);
const itemRejectReason = ref('');

const manualOpen = ref(false);
const manualTarget = ref<RefundRow | null>(null);
const manualForm = reactive({ amountYuan: 0, payMethod: 'CASH', collectedNote: '' });
const manualSubmitting = ref(false);

const tabs: Array<{ key: QueueKey; label: string }> = [
  { key: 'REQUESTED', label: '待审批' },
  { key: 'PROCESSING', label: '处理中' },
  { key: 'FAILED', label: '失败' },
  { key: 'STALE', label: '滞留' },
];

const statusText: Record<string, string> = {
  REQUESTED: '待审批',
  PENDING: '已批准待执行',
  PROCESSING: '渠道处理中',
  SUCCESS: '已退款',
  FAILED: '退款失败',
  REJECTED: '已驳回',
};

const pageSize = 20;
const pages = computed(() => Math.max(1, Math.ceil(total.value / pageSize)));

function waitingText(minutes: number): string {
  if (minutes >= 60) return `${Math.floor(minutes / 60)} 小时 ${minutes % 60} 分`;
  return `${minutes} 分钟`;
}

function sourceText(source: string): string {
  return source === 'PLAYER' ? '玩家申请' : source === 'SYSTEM' ? '系统' : '门店发起';
}

const itemStatusText: Record<string, string> = {
  REQUESTED: '待审批',
  APPROVED: '已批准',
  SUCCESS: '已退款',
  FAILED: '退款失败',
  REJECTED: '已驳回',
  EXCLUDED: '不可退',
};

function canHandleItem(item: RefundItemView): boolean {
  const status = String(detail.value?.refund.status ?? '');
  return !['SUCCESS', 'REJECTED'].includes(status) && ['REQUESTED', 'APPROVED'].includes(item.status);
}

async function approveItem(item: RefundItemView): Promise<void> {
  const refundId = String(detail.value?.refund.refundId ?? '');
  if (!refundId) return;
  try {
    detail.value = await refundsApi.approveItem(refundId, item.id);
    ElMessage.success(`已批准「${item.itemName}」`);
    await load();
  } catch (err) {
    ElMessage.error((err as Error).message);
  }
}

function openItemReject(item: RefundItemView): void {
  itemRejectTarget.value = { refundId: String(detail.value?.refund.refundId ?? ''), item };
  itemRejectReason.value = '';
  itemRejectOpen.value = true;
}

async function submitItemReject(): Promise<void> {
  if (!itemRejectTarget.value) return;
  if (itemRejectReason.value.trim().length < 5) {
    ElMessage.warning('请填写驳回原因（至少 5 个字）');
    return;
  }
  try {
    detail.value = await refundsApi.rejectItem(
      itemRejectTarget.value.refundId,
      itemRejectTarget.value.item.id,
      itemRejectReason.value.trim(),
    );
    ElMessage.success('该分项已驳回，玩家会看到原因');
    itemRejectOpen.value = false;
    await load();
  } catch (err) {
    ElMessage.error((err as Error).message);
  }
}

async function load(): Promise<void> {
  const shopId = shopStore.activeShopId;
  if (!shopId) return;
  loading.value = true;
  error.value = '';
  try {
    const result = await refundsApi.list({
      shopId,
      queue: queue.value,
      page: page.value,
      pageSize,
    });
    rows.value = result.list;
    total.value = result.total;
    meta.value = result.meta;
  } catch (err) {
    error.value = (err as Error).message;
    rows.value = [];
    total.value = 0;
  } finally {
    loading.value = false;
  }
}

function setQueue(key: QueueKey): void {
  queue.value = key;
  page.value = 1;
  void load();
}

async function openDetail(row: any): Promise<void> {
  detailOpen.value = true;
  detailLoading.value = true;
  try {
    detail.value = await refundsApi.detail(row.refundId);
  } catch (err) {
    ElMessage.error((err as Error).message);
  } finally {
    detailLoading.value = false;
  }
}

async function approve(row: any): Promise<void> {
  try {
    await ElMessageBox.confirm(`批准退款 ${row.refundNo}（${money(row.amount)}）？`, '批准退款', {
      type: 'warning',
      confirmButtonText: '批准',
      cancelButtonText: '取消',
    });
  } catch {
    return;
  }
  try {
    await refundsApi.approve(row.refundId);
    ElMessage.success('已批准，等待退款执行');
    await load();
  } catch (err) {
    ElMessage.error((err as Error).message);
  }
}

function openReject(row: any): void {
  rejectTarget.value = row;
  rejectReason.value = '';
  rejectOpen.value = true;
}

async function submitReject(): Promise<void> {
  if (!rejectTarget.value) return;
  if (rejectReason.value.trim().length < 5) {
    ElMessage.warning('请填写驳回原因（至少 5 个字）');
    return;
  }
  try {
    await refundsApi.reject(rejectTarget.value.refundId, rejectReason.value.trim());
    ElMessage.success('已驳回，玩家会看到原因');
    rejectOpen.value = false;
    await load();
  } catch (err) {
    ElMessage.error((err as Error).message);
  }
}

async function retry(row: any): Promise<void> {
  const needsConfirm = row.retryCount >= (meta.value?.retryLimit ?? 3);
  if (needsConfirm) {
    try {
      await ElMessageBox.confirm(
        `该退款单已重试 ${row.retryCount} 次，建议转线下处理或生成工单。确认继续重试？`,
        '重试退款',
        { type: 'warning', confirmButtonText: '继续重试', cancelButtonText: '取消' },
      );
    } catch {
      return;
    }
  }
  try {
    await refundsApi.retry(row.refundId, needsConfirm);
    ElMessage.success('已重新加入退款队列');
    await load();
  } catch (err) {
    ElMessage.error((err as Error).message);
  }
}

function openManual(row: any): void {
  manualTarget.value = row;
  manualForm.amountYuan = Number((row.amount / 100).toFixed(2));
  manualForm.payMethod = 'CASH';
  manualForm.collectedNote = '';
  manualOpen.value = true;
}

async function submitManual(): Promise<void> {
  if (!manualTarget.value) return;
  const amount = Math.round((Number(manualForm.amountYuan) || 0) * 100);
  if (amount !== manualTarget.value.amount) {
    ElMessage.warning('登记金额与应退金额不一致，请核对');
    return;
  }
  manualSubmitting.value = true;
  try {
    await refundsApi.manual(manualTarget.value.refundId, {
      amount,
      payMethod: manualForm.payMethod,
      note: manualForm.collectedNote.trim() || undefined,
    });
    ElMessage.success('线下退款已登记，订单金额已回写');
    manualOpen.value = false;
    await load();
  } catch (err) {
    ElMessage.error((err as Error).message);
  } finally {
    manualSubmitting.value = false;
  }
}

async function createTicket(row: any): Promise<void> {
  try {
    const result = await refundsApi.ticket(row.refundId);
    ElMessage.success(result.duplicated ? `已有工单 ${result.ticketNo}` : `已生成工单 ${result.ticketNo}`);
  } catch (err) {
    ElMessage.error((err as Error).message);
  }
}

onMounted(async () => {
  await shopStore.ensureLoaded();
  await load();
});
</script>

<template>
  <div class="page">
    <div class="page-head">
      <div>
        <div class="page-title">退款队列</div>
        <div class="page-sub">待审批 / 处理中 / 失败 / 滞留 · 退款不改订单主状态</div>
      </div>
      <div class="toolbar">
        <el-alert
          v-if="meta"
          :title="meta.modeText"
          type="info"
          :closable="false"
          show-icon
          class="mode-alert"
        />
        <el-button :loading="loading" @click="load"><el-icon><Refresh /></el-icon></el-button>
      </div>
    </div>

    <div class="tabs" role="tablist">
      <button
        v-for="tab in tabs"
        :key="tab.key"
        type="button"
        role="tab"
        :aria-selected="queue === tab.key"
        :class="{ on: queue === tab.key }"
        @click="setQueue(tab.key)"
      >
        {{ tab.label }}
        <span v-if="queue === tab.key" class="count">{{ total }}</span>
      </button>
    </div>

    <div v-if="error" class="error-banner">
      <span>{{ error }}</span>
      <el-button size="small" text @click="load">重试</el-button>
    </div>

    <div class="card">
      <el-table
        v-loading="loading"
        :data="rows"
        size="small"
        empty-text="当前队列没有退款单"
        @row-click="openDetail"
      >
        <el-table-column label="退款单 / 订单" min-width="180">
          <template #default="{ row }">
            <div class="strong">{{ row.refundNo }}</div>
            <div class="small muted">{{ row.orderNo }} · {{ row.themeName }}</div>
            <div v-if="row.itemNames" class="small muted item-names">{{ row.itemNames }}</div>
          </template>
        </el-table-column>
        <el-table-column label="金额" width="110">
          <template #default="{ row }">{{ money(row.amount) }}</template>
        </el-table-column>
        <el-table-column label="来源" width="90">
          <template #default="{ row }">{{ sourceText(row.requestSource) }}</template>
        </el-table-column>
        <el-table-column label="原因" min-width="130" show-overflow-tooltip>
          <template #default="{ row }">{{ row.reason || '—' }}</template>
        </el-table-column>
        <el-table-column label="申请时间" width="140">
          <template #default="{ row }">{{ dateTime(row.requestedAt) }}</template>
        </el-table-column>
        <el-table-column label="等待" width="100">
          <template #default="{ row }">{{ waitingText(row.waitingMinutes) }}</template>
        </el-table-column>
        <el-table-column label="状态" width="110">
          <template #default="{ row }">
            <el-tag
              size="small"
              effect="plain"
              :type="row.status === 'FAILED' ? 'danger' : row.status === 'REQUESTED' ? 'warning' : 'info'"
            >
              {{ statusText[row.status] ?? row.status }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column label="操作" width="260" fixed="right">
          <template #default="{ row }">
            <template v-if="queue === 'REQUESTED'">
              <el-button size="small" type="primary" @click.stop="approve(row)">批准</el-button>
              <el-button size="small" @click.stop="openReject(row)">驳回</el-button>
            </template>
            <template v-else-if="queue === 'FAILED'">
              <el-button size="small" type="primary" plain @click.stop="retry(row)">重试</el-button>
              <el-button size="small" @click.stop="openManual(row)">线下登记</el-button>
              <el-button size="small" text @click.stop="createTicket(row)">工单</el-button>
            </template>
            <template v-else>
              <el-button size="small" @click.stop="openManual(row)">线下登记</el-button>
              <el-button size="small" text @click.stop="createTicket(row)">工单</el-button>
            </template>
          </template>
        </el-table-column>
      </el-table>
      <div v-if="total > pageSize" class="pager">
        <el-button size="small" :disabled="page <= 1" @click="page -= 1; load()">上一页</el-button>
        <span class="small muted">{{ page }} / {{ pages }}</span>
        <el-button size="small" :disabled="page >= pages" @click="page += 1; load()">下一页</el-button>
      </div>
    </div>

    <el-drawer v-model="detailOpen" title="退款详情" size="520px" destroy-on-close>
      <div v-if="detailLoading" class="empty">加载中…</div>
      <div v-else-if="detail" class="detail">
        <div class="detail-head">
          <div>
            <div class="strong">{{ detail.refund.refundNo }}</div>
            <div class="small muted">{{ detail.refund.orderNo }} · {{ detail.refund.orderStatus }}</div>
          </div>
          <el-tag size="small" effect="plain">{{ statusText[String(detail.refund.status)] ?? detail.refund.status }}</el-tag>
        </div>
        <div class="grid">
          <div><span class="muted">应退</span>{{ money(Number(detail.refund.amount ?? 0)) }}</div>
          <div><span class="muted">已付</span>{{ money(Number(detail.refund.paidAmount ?? 0)) }}</div>
          <div><span class="muted">已退</span>{{ money(Number(detail.refund.refundedAmount ?? 0)) }}</div>
          <div><span class="muted">来源</span>{{ sourceText(String(detail.refund.requestSource ?? 'SHOP')) }}</div>
          <div><span class="muted">申请</span>{{ dateTime(detail.refund.requestedAt as string) }}</div>
          <div><span class="muted">批准</span>{{ dateTime(detail.refund.approvedAt as string) }}</div>
          <div v-if="detail.refund.rejectReason"><span class="muted">驳回原因</span>{{ detail.refund.rejectReason }}</div>
          <div v-if="detail.refund.failReason"><span class="muted">失败原因</span>{{ detail.refund.failReason }}</div>
        </div>
        <div class="section">退款原因</div>
        <div class="small">{{ detail.refund.reason || '—' }}</div>

        <div class="section">退款分项（票款 / 加购 / 押金）</div>
        <div v-if="!detail.items?.length" class="small muted">历史退款单未拆项，按整单金额结算</div>
        <div v-for="item in detail.items" :key="item.id" class="item-row">
          <div class="item-main">
            <div class="item-name">
              {{ item.itemName }}
              <span class="item-type">{{ item.itemTypeLabel }}</span>
            </div>
            <div class="small muted">{{ item.ruleText }}</div>
            <div v-if="item.rejectReason" class="small warn-text">{{ item.rejectReason }}</div>
          </div>
          <div class="item-side">
            <div class="mono">{{ money(item.amount) }}</div>
            <el-tag
              size="small"
              effect="plain"
              :type="item.status === 'REJECTED' || item.status === 'EXCLUDED' ? 'info' : item.status === 'SUCCESS' ? 'success' : 'warning'"
            >
              {{ item.statusText || itemStatusText[item.status] || item.status }}
            </el-tag>
            <div v-if="canHandleItem(item)" class="item-actions">
              <el-button v-if="item.status === 'REQUESTED'" size="small" type="primary" @click="approveItem(item)">
                批准
              </el-button>
              <el-button size="small" @click="openItemReject(item)">驳回</el-button>
            </div>
          </div>
        </div>

        <div class="section">退款历史</div>
        <div v-for="item in detail.refundHistory" :key="String(item.id)" class="row-item">
          <span>{{ item.refundNo }}</span>
          <span class="small muted">
            {{ money(Number(item.amount)) }} · {{ statusText[String(item.status)] ?? item.status }} ·
            {{ dateTime(item.requestedAt as string) }}
          </span>
        </div>

        <div class="section">支付流水</div>
        <div v-for="pay in detail.payments" :key="String(pay.id)" class="row-item">
          <span>{{ pay.outTradeNo }}</span>
          <span class="small muted">{{ money(Number(pay.amount)) }} · {{ pay.provider }} · {{ timeOf(pay.paidAt as string) }}</span>
        </div>
      </div>
    </el-drawer>

    <el-dialog v-model="rejectOpen" title="驳回退款申请" width="420px">
      <div class="small muted mb">驳回原因会展示给玩家，请说明可执行的处理方式。</div>
      <el-input v-model="rejectReason" type="textarea" :rows="3" maxlength="200" show-word-limit placeholder="例：距开场不足 4 小时，可改签或到店协商" />
      <template #footer>
        <el-button @click="rejectOpen = false">取消</el-button>
        <el-button type="danger" @click="submitReject">确认驳回</el-button>
      </template>
    </el-dialog>

    <el-dialog v-model="itemRejectOpen" title="驳回退款分项" width="420px">
      <div v-if="itemRejectTarget" class="small muted mb">
        {{ itemRejectTarget.item.itemName }} · {{ money(itemRejectTarget.item.amount) }}
      </div>
      <el-input v-model="itemRejectReason" type="textarea" :rows="3" maxlength="200" show-word-limit placeholder="例：已开始服务，按规则不可退" />
      <template #footer>
        <el-button @click="itemRejectOpen = false">取消</el-button>
        <el-button type="danger" @click="submitItemReject">确认驳回</el-button>
      </template>
    </el-dialog>

    <el-dialog v-model="manualOpen" title="线下退款登记" width="420px">
      <div v-if="manualTarget" class="small muted mb">
        {{ manualTarget.refundNo }} · 应退 {{ money(manualTarget.amount) }}，登记金额必须一致
      </div>
      <el-form label-width="76px" size="small">
        <el-form-item label="退款金额">
          <el-input-number v-model="manualForm.amountYuan" :min="0" :precision="2" controls-position="right" style="width: 100%" />
        </el-form-item>
        <el-form-item label="退款方式">
          <el-select v-model="manualForm.payMethod">
            <el-option label="现金" value="CASH" />
            <el-option label="线下转账" value="TRANSFER" />
            <el-option label="其他" value="OTHER" />
          </el-select>
        </el-form-item>
        <el-form-item label="备注">
          <el-input v-model="manualForm.collectedNote" maxlength="100" placeholder="转账流水 / 凭证号（选填）" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="manualOpen = false">取消</el-button>
        <el-button type="primary" :loading="manualSubmitting" @click="submitManual">确认已退款</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<style scoped>
.tabs {
  display: flex;
  gap: 6px;
}

.tabs button {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 6px 12px;
  border: 1px solid var(--line);
  border-radius: 7px;
  background: var(--panel);
  color: var(--ink-2);
  font-size: 12px;
  cursor: pointer;
}

.tabs button.on {
  border-color: var(--brand-line);
  background: var(--brand-tint);
  color: var(--brand);
  font-weight: 600;
}

.count {
  padding: 0 5px;
  border-radius: 99px;
  background: var(--panel-2);
  font-size: 10px;
}

.mode-alert {
  width: auto;
  padding: 2px 10px;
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

.detail {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.detail-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding-bottom: 8px;
  border-bottom: 1px solid var(--line-2);
}

.grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 4px 12px;
  font-size: 12px;
}

.grid span {
  margin-right: 6px;
}

.section {
  margin-top: 6px;
  padding-top: 8px;
  border-top: 1px solid var(--line-2);
  color: var(--muted);
  font-size: 11px;
}

.row-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 5px 0;
  border-bottom: 1px dashed var(--line-2);
  font-size: 12px;
}

.item-names {
  margin-top: 2px;
  font-size: 11px;
}

.item-row {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
  padding: 7px 0;
  border-bottom: 1px dashed var(--line-2);
}

.item-main {
  min-width: 0;
  flex: 1;
}

.item-name {
  font-size: 12.5px;
  font-weight: 600;
}

.item-type {
  margin-left: 6px;
  color: var(--muted);
  font-size: 11px;
  font-weight: 400;
}

.item-side {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 3px;
  white-space: nowrap;
}

.item-actions {
  display: flex;
  gap: 4px;
}

.warn-text {
  color: var(--amber);
}

.pager {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 8px;
}

.empty {
  padding: 30px;
  color: var(--muted);
  text-align: center;
}
</style>
