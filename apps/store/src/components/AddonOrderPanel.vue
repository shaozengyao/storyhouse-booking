<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { addonsApi, type CashierAddonResult, type CashierAddonOption } from '@/api/addons';
import { refundsApi } from '@/api/refunds';
import { useAuthStore } from '@/stores/auth';
import { dateTime, money, timeOf } from '@/utils/format';

const props = defineProps<{ orderId: string; canManage: boolean }>();
const emit = defineEmits<{ refresh: [] }>();
const auth = useAuthStore();
const canRefund = computed(() => auth.user?.roles.includes('SHOP_MANAGER') ?? false);
/** B2.7-3 改价仅店长（后端二次校验 50%–120% 与原因） */
const canReprice = canRefund;

const loading = ref(false);
const submitting = ref(false);
const error = ref('');
const board = ref<CashierAddonResult | null>(null);
const addForm = reactive({ skuId: '', qty: 1, collectMode: 'LATER' as 'IMMEDIATE' | 'LATER' });
const addonIdempotencyKey = ref('');

const addons = computed(() => board.value?.addons ?? []);
/** B2.7-3：待门店确认的线上预订数量（面板顶部提示，避免漏确认） */
const reservedCount = computed(
  () => addons.value.filter((item) => item.active && item.status === 'RESERVED').length,
);
const payments = computed(() => board.value?.payments ?? []);
const options = computed(() => board.value?.skuOptions ?? []);
const selectedOption = computed<CashierAddonOption | null>(
  () => options.value.find((item) => item.id === addForm.skuId) ?? null,
);
const payable = computed(() => board.value?.summary.payable === true);
const addAmountFen = computed(() =>
  selectedOption.value ? selectedOption.value.price * addForm.qty : 0,
);

function resetIdempotencyKey(): void {
  addonIdempotencyKey.value = `addon-${props.orderId}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

async function load(): Promise<void> {
  if (!props.orderId) return;
  loading.value = true;
  error.value = '';
  try {
    board.value = await addonsApi.orderAddons(props.orderId);
    if (!options.value.some((item) => item.id === addForm.skuId)) {
      addForm.skuId = options.value.find((item) => item.selectable)?.id ?? '';
    }
    if (!addonIdempotencyKey.value) resetIdempotencyKey();
  } catch (err) {
    error.value = (err as Error).message;
  } finally {
    loading.value = false;
  }
}

function pickSku(skuId: string): void {
  addForm.skuId = skuId;
  const option = options.value.find((item) => item.id === skuId);
  addForm.qty = option ? Math.max(1, Math.min(addForm.qty, option.remaining || 1)) : 1;
}

async function submitAdd(): Promise<void> {
  if (!addForm.skuId) {
    ElMessage.warning('请选择加购项');
    return;
  }
  const option = selectedOption.value;
  if (option && !option.selectable) {
    ElMessage.warning(option.blockedReason ?? '该加购项当前不可选');
    return;
  }
  submitting.value = true;
  try {
    board.value = await addonsApi.add(
      props.orderId,
      {
        skuId: addForm.skuId,
        qty: addForm.qty,
        collectMode: addForm.collectMode,
        payMethod: addForm.collectMode === 'IMMEDIATE' ? 'CASH' : undefined,
      },
      addonIdempotencyKey.value,
    );
    ElMessage.success('加购已开单');
    resetIdempotencyKey();
    addForm.qty = 1;
    emit('refresh');
  } catch (err) {
    // B2.7-1 收尾：加购失败后换幂等键，避免同键复用失败结果导致无法重试
    resetIdempotencyKey();
    ElMessage.error((err as Error).message);
  } finally {
    submitting.value = false;
  }
}

async function collect(addon: CashierAddonResult['addons'][number]): Promise<void> {
  if (submitting.value) return;
  const due = Math.max(0, addon.amount - addon.paidAmount);
  try {
    const result = await ElMessageBox.prompt(
      `应收 ${money(addon.amount)}，已收 ${money(addon.paidAmount)}，本次收款（元）`,
      `登记收款 · ${addon.skuName}`,
      {
        inputValue: (due / 100).toFixed(2),
        inputPattern: /^\d+(\.\d{1,2})?$/,
        inputErrorMessage: '请输入正确金额',
        confirmButtonText: '确认收款',
        cancelButtonText: '取消',
      },
    );
    const amount = Math.round(Number(result.value) * 100);
    if (!Number.isInteger(amount) || amount <= 0) {
      ElMessage.warning('收款金额需大于 0');
      return;
    }
    // 每次收款动作一个幂等键：连点/重试不会重复入账（同键同体回放首次结果）
    const idempotencyKey = `addon-pay-${props.orderId}-${addon.id}-${Date.now()}-${Math.random()
      .toString(36)
      .slice(2, 8)}`;
    submitting.value = true;
    board.value = await addonsApi.collect(
      props.orderId,
      addon.id,
      {
        amount,
        payMethod: 'CASH',
        collectedNote: '收银台加购收款',
      },
      idempotencyKey,
    );
    ElMessage.success('收款已登记');
    emit('refresh');
  } catch (err) {
    if (err instanceof Error && err.message) ElMessage.error(err.message);
  } finally {
    submitting.value = false;
  }
}

async function changeStatus(
  addon: CashierAddonResult['addons'][number],
  status: 'IN_SERVICE' | 'DONE' | 'CANCELLED',
): Promise<void> {
  let reason: string | undefined;
  if (status === 'CANCELLED') {
    try {
      const result = await ElMessageBox.prompt('取消原因（玩家可见）', `取消 · ${addon.skuName}`, {
        inputValue: '',
        confirmButtonText: '确认取消',
        cancelButtonText: '返回',
      });
      reason = result.value?.trim();
    } catch {
      return;
    }
  }
  submitting.value = true;
  try {
    board.value = await addonsApi.setStatus(props.orderId, addon.id, { status, reason });
    ElMessage.success(
      status === 'IN_SERVICE'
        ? '已开始服务'
        : status === 'DONE'
          ? '已标记完成'
          : '已取消并释放容量',
    );
    emit('refresh');
  } catch (err) {
    ElMessage.error((err as Error).message);
  } finally {
    submitting.value = false;
  }
}

/** B2.7-3：确认玩家线上预订 → 待收款（重复点击幂等，由后端保证） */
async function confirmReservation(addon: CashierAddonResult['addons'][number]): Promise<void> {
  if (submitting.value) return;
  submitting.value = true;
  try {
    board.value = await addonsApi.confirm(props.orderId, addon.id);
    ElMessage.success('已确认预订，待到店收款');
    emit('refresh');
  } catch (err) {
    ElMessage.error((err as Error).message);
  } finally {
    submitting.value = false;
  }
}

/** B2.7-3：改价沿用 50%–120% + 原因 ≥5 字 + 店长权限（后端二次校验） */
async function repriceAddon(addon: CashierAddonResult['addons'][number]): Promise<void> {
  let priceText = '';
  try {
    const result = await ElMessageBox.prompt(
      `当前单价 ${money(addon.unitPrice)} × ${addon.qty}，新单价（元，限原价 50%–120%）`,
      `改价 · ${addon.skuName}`,
      {
        inputValue: (addon.unitPrice / 100).toFixed(2),
        inputPattern: /^\d+(\.\d{1,2})?$/,
        inputErrorMessage: '请输入正确金额',
        confirmButtonText: '下一步',
        cancelButtonText: '返回',
      },
    );
    priceText = result.value;
  } catch {
    return;
  }
  let reason = '';
  try {
    const result = await ElMessageBox.prompt('改价原因（玩家可见，至少 5 个字）', '改价原因', {
      inputValue: '',
      inputPattern: /^.{5,}$/,
      inputErrorMessage: '请填写至少 5 个字的原因',
      confirmButtonText: '确认改价',
      cancelButtonText: '返回',
    });
    reason = result.value.trim();
  } catch {
    return;
  }
  const unitPrice = Math.round(Number(priceText) * 100);
  submitting.value = true;
  try {
    board.value = await addonsApi.reprice(props.orderId, addon.id, { unitPrice, reason });
    ElMessage.success('已改价，玩家端与收银台同步');
    emit('refresh');
  } catch (err) {
    ElMessage.error((err as Error).message);
  } finally {
    submitting.value = false;
  }
}

const STATUS_TAG: Record<string, 'success' | 'warning' | 'info' | 'danger'> = {
  RESERVED: 'warning',
  PENDING: 'warning',
  PAID: 'success',
  IN_SERVICE: 'success',
  DONE: 'info',
  CANCELLED: 'info',
  REFUNDED: 'danger',
};

/** B2.7-2：只退这一项加购（票款与角色不受影响），进入退款队列待审批 */
async function refundAddon(addon: CashierAddonResult['addons'][number]): Promise<void> {
  let reason = '';
  try {
    const result = await ElMessageBox.prompt(
      `退「${addon.skuName}」已收 ${money(addon.paidAmount)}，审核后原路退回。退款原因（玩家可见）`,
      '申请退款',
      {
        inputValue: '顾客取消该加购项',
        inputPattern: /^.{5,}$/,
        inputErrorMessage: '请填写至少 5 个字的原因',
        confirmButtonText: '提交退款',
        cancelButtonText: '返回',
      },
    );
    reason = result.value.trim();
  } catch {
    return;
  }
  submitting.value = true;
  try {
    await refundsApi.createItemized({
      orderId: props.orderId,
      scope: 'ADDON',
      addonIds: [addon.id],
      reason,
    });
    ElMessage.success('已提交退款，请在退款队列逐项审批');
    emit('refresh');
  } catch (err) {
    ElMessage.error((err as Error).message);
  } finally {
    submitting.value = false;
  }
}

watch(() => props.orderId, load, { immediate: true });
// 改 SKU / 数量 / 收款方式后必须换幂等键：同键不同请求体会被后端判 422
watch(
  () => [addForm.skuId, addForm.qty, addForm.collectMode],
  () => resetIdempotencyKey(),
);
</script>

<template>
  <div class="addon-panel">
    <div class="section-title">加购服务</div>
    <div v-if="loading" class="empty">加载加购项…</div>
    <div v-else-if="error" class="empty error-text">{{ error }}</div>
    <template v-else-if="board">
      <div class="sum-line">
        <span
          >加购应收 <b class="mono">{{ money(board.summary.addonAmount) }}</b></span
        >
        <span class="muted">已收 {{ money(board.summary.addonPaid) }}</span>
        <span v-if="board.summary.addonDue > 0" class="due"
          >待收 {{ money(board.summary.addonDue) }}</span
        >
        <span v-if="reservedCount > 0" class="due">线上预订待确认 {{ reservedCount }} 项</span>
        <span v-if="board.summary.depositAmount > 0" class="muted">
          押金 {{ money(board.summary.depositAmount) }}（不计营收）
        </span>
      </div>

      <div v-if="!addons.length" class="empty">该订单暂无加购项，可在下方到店加购</div>
      <div
        v-for="addon in addons"
        :key="addon.id"
        class="addon-row"
        :class="{ off: !addon.active }"
      >
        <div class="addon-main">
          <div class="addon-name">
            {{ addon.skuName }} × {{ addon.qty }}
            <el-tag size="small" :type="STATUS_TAG[addon.status] ?? 'info'">{{
              addon.statusText
            }}</el-tag>
            <el-tag v-if="addon.source === 'ONLINE'" size="small" type="success" effect="plain">
              线上预订
            </el-tag>
            <span v-if="addon.skuOffline" class="off-tag">该服务已下架</span>
          </div>
          <div class="addon-meta">
            <span>{{ addon.skuTypeLabel }}</span>
            <span v-if="addon.size">尺码 {{ addon.size }}</span>
            <span v-if="addon.serviceStartAt" class="mono">
              {{ dateTime(addon.serviceStartAt) }}
              <template v-if="addon.serviceEndAt"> — {{ timeOf(addon.serviceEndAt) }}</template>
            </span>
            <span v-if="addon.resourceName">{{ addon.resourceName }}</span>
            <span v-if="addon.source === 'ONLINE' && addon.reserveExpireAt" class="warn">
              保留至 {{ dateTime(addon.reserveExpireAt) }}
            </span>
            <span class="muted">{{ addon.refundRuleText || addon.refundRuleCode }}</span>
          </div>
          <div v-if="addon.note" class="addon-cancel">玩家备注：{{ addon.note }}</div>
          <div v-if="addon.cancelReason" class="addon-cancel">
            取消原因：{{ addon.cancelReason }}
          </div>
        </div>
        <div class="addon-side">
          <div class="mono addon-amount">{{ money(addon.amount) }}</div>
          <div class="small muted">已收 {{ money(addon.paidAmount) }}</div>
          <div v-if="canManage && addon.active" class="addon-actions">
            <el-button
              v-if="addon.status === 'RESERVED'"
              link
              type="primary"
              size="small"
              :loading="submitting"
              @click="confirmReservation(addon)"
            >
              确认预订
            </el-button>
            <el-button
              v-if="['RESERVED', 'PENDING'].includes(addon.status)"
              link
              type="primary"
              size="small"
              @click="collect(addon)"
            >
              登记收款
            </el-button>
            <el-button
              v-if="canReprice && ['RESERVED', 'PENDING'].includes(addon.status)"
              link
              type="warning"
              size="small"
              :loading="submitting"
              @click="repriceAddon(addon)"
            >
              改价
            </el-button>
            <el-button
              v-if="addon.status === 'PAID'"
              link
              type="primary"
              size="small"
              :loading="submitting"
              @click="changeStatus(addon, 'IN_SERVICE')"
            >
              开始服务
            </el-button>
            <el-button
              v-if="addon.status === 'IN_SERVICE'"
              link
              type="primary"
              size="small"
              :loading="submitting"
              @click="changeStatus(addon, 'DONE')"
            >
              完成
            </el-button>
            <el-button
              v-if="['RESERVED', 'PENDING', 'PAID', 'IN_SERVICE'].includes(addon.status)"
              link
              type="danger"
              size="small"
              :loading="submitting"
              @click="changeStatus(addon, 'CANCELLED')"
            >
              取消
            </el-button>
            <el-button
              v-if="
                canRefund &&
                addon.active &&
                addon.paidAmount > 0 &&
                (addon.refundedAmount ?? 0) < addon.paidAmount
              "
              link
              type="warning"
              size="small"
              :loading="submitting"
              @click="refundAddon(addon)"
            >
              退款
            </el-button>
          </div>
        </div>
      </div>

      <div v-if="payments.length" class="pay-list">
        <div v-for="pay in payments" :key="pay.id" class="pay-row">
          <span class="mono">{{ money(pay.amount) }}</span>
          <span class="muted">{{ pay.provider }}</span>
          <span class="muted">{{ dateTime(pay.paidAt) }}</span>
          <span class="muted">{{ pay.collectedByName || '收银台' }}</span>
        </div>
      </div>

      <template v-if="canManage && payable">
        <div class="add-line">
          <el-select
            :model-value="addForm.skuId"
            size="small"
            placeholder="选择加购项"
            style="width: 220px"
            @update:model-value="pickSku(String($event))"
          >
            <el-option
              v-for="option in options"
              :key="option.id"
              :value="option.id"
              :label="`${option.name} · ${money(option.price)} · 余 ${option.remaining}`"
              :disabled="!option.selectable"
            />
          </el-select>
          <el-input-number v-model="addForm.qty" size="small" :min="1" :max="20" />
          <el-select v-model="addForm.collectMode" size="small" style="width: 120px">
            <el-option label="当场收款" value="IMMEDIATE" />
            <el-option label="先挂账" value="LATER" />
          </el-select>
          <span class="small muted">合计 {{ money(addAmountFen) }}</span>
          <el-button type="primary" size="small" :loading="submitting" @click="submitAdd">
            加购开单
          </el-button>
        </div>
        <div v-if="selectedOption" class="hint-line">
          <span v-if="selectedOption.suggestArriveAt" class="muted">
            建议到场 {{ dateTime(selectedOption.suggestArriveAt) }}
          </span>
          <span v-if="selectedOption.soldOut" class="warn">本场已约满，可到店咨询</span>
          <span v-else-if="selectedOption.blockedReason" class="warn">{{
            selectedOption.blockedReason
          }}</span>
          <span class="muted">退款规则：{{ selectedOption.refundRuleText }}</span>
        </div>
      </template>
      <div v-else-if="!payable" class="small muted">订单当前状态不可加购</div>
    </template>
  </div>
</template>

<style scoped>
.addon-panel {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 10px 0;
  border-top: 1px solid var(--line-2);
}

.section-title {
  font-size: 12px;
  font-weight: 600;
}

.sum-line {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
  padding: 6px 8px;
  border: 1px dashed var(--line);
  border-radius: 6px;
  font-size: 12px;
}

.sum-line b {
  color: var(--brand);
}

.due {
  color: var(--amber);
}

.addon-row {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
  padding: 8px 8px;
  border: 1px solid var(--line);
  border-radius: 6px;
  background: var(--panel-2);
}

.addon-row.off {
  opacity: 0.62;
}

.addon-main {
  min-width: 0;
  flex: 1;
}

.addon-name {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  font-size: 12.5px;
  font-weight: 600;
}

.off-tag {
  color: var(--red);
  font-size: 11px;
  font-weight: 400;
}

.addon-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  margin-top: 2px;
  color: var(--muted);
  font-size: 11px;
}

.addon-cancel {
  margin-top: 2px;
  color: var(--amber);
  font-size: 11px;
}

.addon-side {
  text-align: right;
  white-space: nowrap;
}

.addon-amount {
  font-size: 13px;
  font-weight: 600;
}

.addon-actions {
  display: flex;
  justify-content: flex-end;
  gap: 2px;
  margin-top: 2px;
}

.pay-list {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 4px 0;
}

.pay-row {
  display: flex;
  gap: 12px;
  font-size: 11px;
}

.add-line {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  padding-top: 6px;
  border-top: 1px dashed var(--line);
}

.hint-line {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  font-size: 11px;
}

.warn {
  color: var(--amber);
}

.empty {
  padding: 14px 8px;
  color: var(--muted);
  font-size: 12px;
  text-align: center;
}

.error-text {
  color: var(--red);
}

.mono {
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
}
</style>
