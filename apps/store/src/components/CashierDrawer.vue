<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import { ElMessage } from 'element-plus';
import { cashierApi, type CashierSlot } from '@/api/cashier';
import { useAuthStore } from '@/stores/auth';
import { useShopStore } from '@/stores/shop';
import {
  cashierState,
  closeCashier,
  notifyCashierChanged,
  openCashier,
} from '@/utils/cashier';
import { addDaysStr, money, timeOf, todayStr } from '@/utils/format';

const auth = useAuthStore();
const shopStore = useShopStore();

const visible = computed({
  get: () => cashierState.open,
  set: (value: boolean) => (value ? openCashier(cashierState.slotId) : closeCashier()),
});

const canOverride = computed(() => auth.user?.roles.includes('SHOP_MANAGER') ?? false);
const loading = ref(false);
const submitting = ref(false);
const slots = ref<CashierSlot[]>([]);
const error = ref('');
const idempotencyKey = ref('');

const form = reactive({
  date: todayStr(),
  keyword: '',
  slotId: '',
  mode: 'GROUP' as 'PACKAGE' | 'GROUP',
  seats: 1,
  contactName: '',
  contactPhone: '',
  collectMode: 'IMMEDIATE' as 'IMMEDIATE' | 'LATER',
  payMethod: 'CASH',
  collectedYuan: 0,
  overrideYuan: 0,
  overrideReason: '',
  note: '',
});

const selected = computed(() => slots.value.find((slot) => slot.slotId === form.slotId) ?? null);
const pricingFen = computed(() => {
  if (!selected.value) return 0;
  return form.mode === 'PACKAGE'
    ? selected.value.packagePrice
    : selected.value.seatPrice * form.seats;
});
const overrideFen = computed(() => Math.round((Number(form.overrideYuan) || 0) * 100));
const expectedFen = computed(() => (overrideFen.value > 0 ? overrideFen.value : pricingFen.value));
const maxSeats = computed(() => {
  if (!selected.value) return 1;
  return form.mode === 'PACKAGE' ? selected.value.maxPlayers : Math.max(1, selected.value.remaining);
});

function resetForm(): void {
  form.slotId = cashierState.slotId || '';
  form.mode = 'GROUP';
  form.seats = 1;
  form.contactName = '';
  form.contactPhone = '';
  form.collectMode = 'IMMEDIATE';
  form.payMethod = 'CASH';
  form.collectedYuan = 0;
  form.overrideYuan = 0;
  form.overrideReason = '';
  form.note = '';
  idempotencyKey.value = `cashier-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  syncMode();
}

function syncMode(): void {
  const slot = selected.value;
  if (!slot) return;
  if (slot.saleMode === 'PACKAGE') form.mode = 'PACKAGE';
  else if (slot.saleMode === 'GROUP') form.mode = 'GROUP';
  form.seats = form.mode === 'PACKAGE' ? slot.maxPlayers : Math.min(Math.max(1, form.seats), slot.remaining || 1);
  syncCollected();
}

function syncCollected(): void {
  form.collectedYuan = Number((expectedFen.value / 100).toFixed(2));
}

function pickSlot(slot: CashierSlot): void {
  form.slotId = slot.slotId;
  syncMode();
}

async function loadSlots(): Promise<void> {
  const shopId = shopStore.activeShopId;
  if (!shopId) return;
  loading.value = true;
  error.value = '';
  try {
    const result = await cashierApi.slots({
      shopId,
      from: form.date,
      to: form.date,
      keyword: form.keyword.trim() || undefined,
      includeFull: '1',
    });
    slots.value = result.list;
    if (!form.slotId && result.list.length) {
      pickSlot(result.list[0]);
    } else if (form.slotId && !result.list.some((slot) => slot.slotId === form.slotId)) {
      form.slotId = result.list[0]?.slotId ?? '';
      if (form.slotId) syncMode();
    }
  } catch (err) {
    error.value = (err as Error).message;
    slots.value = [];
  } finally {
    loading.value = false;
  }
}

async function submit(): Promise<void> {
  const slot = selected.value;
  if (!slot) {
    ElMessage.warning('请先选择场次');
    return;
  }
  if (!form.contactName.trim()) {
    ElMessage.warning('请填写联系人姓名');
    return;
  }
  if (!/^1[3-9]\d{9}$/.test(form.contactPhone)) {
    ElMessage.warning('请填写 11 位手机号，用于到店核对');
    return;
  }
  if (form.overrideYuan > 0 && form.overrideReason.trim().length < 5) {
    ElMessage.warning('请说明改价原因（至少 5 个字）');
    return;
  }
  const collectedFen = Math.round((Number(form.collectedYuan) || 0) * 100);
  if (form.collectMode === 'IMMEDIATE' && collectedFen <= 0) {
    ElMessage.warning('请填写实收金额');
    return;
  }

  submitting.value = true;
  try {
    const result = await cashierApi.createOrder(
      {
        slotId: slot.slotId,
        mode: form.mode,
        seats: form.mode === 'PACKAGE' ? slot.maxPlayers : form.seats,
        contactName: form.contactName.trim(),
        contactPhone: form.contactPhone,
        collectMode: form.collectMode,
        payMethod: form.collectMode === 'IMMEDIATE' ? form.payMethod : undefined,
        paidAmount: form.collectMode === 'IMMEDIATE' ? collectedFen : 0,
        note: form.note.trim() || undefined,
        overrideAmount: form.overrideYuan > 0 ? overrideFen.value : undefined,
        overrideReason: form.overrideYuan > 0 ? form.overrideReason.trim() : undefined,
      },
      idempotencyKey.value,
    );
    ElMessage.success(`已开单 ${result.orderNo}${result.tip ? ` · ${result.tip}` : ''}`);
    if (form.overrideYuan > 0) {
      ElMessage.info('改价已写入审计，可在订单变更记录查看');
    }
    notifyCashierChanged();
    visible.value = false;
    resetForm();
  } catch (err) {
    // B2.7-1 收尾：开单失败后重置幂等键，避免同键复用失败结果导致「刷新页面」死路
    idempotencyKey.value = `cashier-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    ElMessage.error((err as Error).message);
  } finally {
    submitting.value = false;
  }
}

watch(
  () => cashierState.open,
  (open) => {
    if (!open) return;
    resetForm();
    void loadSlots();
  },
  { immediate: true },
);

watch(
  () => [form.slotId, form.mode, form.seats],
  () => {
    if (!selected.value) return;
    const slot = selected.value;
    if (form.mode === 'PACKAGE') form.seats = slot.maxPlayers;
    else form.seats = Math.min(Math.max(1, form.seats), Math.max(1, slot.remaining));
    if (form.overrideYuan <= 0) syncCollected();
    // 场次/模式/人数变化后必须换幂等键：否则同键不同请求体会被判 422 或回放旧结果
    idempotencyKey.value = `cashier-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  },
);

watch(
  () => form.date,
  () => {
    void loadSlots();
  },
);

watch(
  () => form.overrideYuan,
  () => {
    if (form.overrideYuan > 0) syncCollected();
    else syncCollected();
  },
);

function slotDisabled(slot: CashierSlot): boolean {
  return slot.remaining <= 0 || slot.status === 'CONFIRMED';
}

function quickDate(days: number): void {
  form.date = addDaysStr(todayStr(), days);
}
</script>

<template>
  <el-drawer v-model="visible" title="收银台 · 代客开单" size="560px" class="cashier-drawer">
    <div class="cashier">
      <div class="row-line">
        <el-date-picker
          v-model="form.date"
          type="date"
          value-format="YYYY-MM-DD"
          :clearable="false"
          style="width: 140px"
        />
        <el-button size="small" text @click="quickDate(0)">今天</el-button>
        <el-button size="small" text @click="quickDate(1)">明天</el-button>
        <el-input
          v-model="form.keyword"
          size="small"
          placeholder="搜索主题/场地"
          clearable
          style="width: 150px"
          @keyup.enter="loadSlots"
          @clear="loadSlots"
        />
        <el-button size="small" :loading="loading" @click="loadSlots">查询</el-button>
      </div>

      <div class="section-label">选择场次</div>
      <div v-if="loading" class="empty">场次加载中…</div>
      <div v-else-if="error" class="empty error-text">{{ error }}</div>
      <div v-else-if="!slots.length" class="empty">近 7 天没有可开单的场次，先去排期页建场</div>
      <div v-else class="slot-list">
        <button
          v-for="slot in slots"
          :key="slot.slotId"
          type="button"
          class="slot"
          :class="{ on: slot.slotId === form.slotId, off: slotDisabled(slot) }"
          :disabled="slotDisabled(slot)"
          @click="pickSlot(slot)"
        >
          <span class="slot-time">{{ timeOf(slot.startAt) }}</span>
          <span class="slot-main">
            <span class="slot-name">{{ slot.themeName }}</span>
            <span class="slot-meta">
              {{ slot.roomName }} ·
              {{ slot.saleMode === 'PACKAGE' ? '包场' : slot.saleMode === 'MIXED' ? '拼场/包场' : '拼场' }}
              · 余 {{ slot.remaining }}/{{ slot.maxPlayers }}
            </span>
          </span>
          <span class="slot-price">
            {{ money(slot.saleMode === 'PACKAGE' ? slot.packagePrice : slot.seatPrice) }}
            <em>{{ slot.saleMode === 'PACKAGE' ? '/场' : '/人' }}</em>
          </span>
        </button>
      </div>

      <template v-if="selected">
        <div class="section-label">订单信息</div>
        <div class="grid">
          <el-select v-if="selected.saleMode === 'MIXED'" v-model="form.mode" size="small">
            <el-option label="拼场" value="GROUP" />
            <el-option label="包场" value="PACKAGE" />
          </el-select>
          <el-input-number
            v-model="form.seats"
            size="small"
            :min="1"
            :max="maxSeats"
            :disabled="form.mode === 'PACKAGE'"
          />
          <span class="hint">
            {{ form.mode === 'PACKAGE' ? `包场固定满员 ${selected.maxPlayers} 人` : `可选 1–${maxSeats} 人` }}
          </span>
        </div>
        <div class="grid">
          <el-input v-model="form.contactName" size="small" placeholder="联系人姓名" maxlength="20" />
          <el-input v-model="form.contactPhone" size="small" placeholder="11 位手机号" maxlength="11" />
        </div>

        <div class="section-label">收款</div>
        <el-radio-group v-model="form.collectMode" size="small">
          <el-radio-button value="IMMEDIATE">当场收款</el-radio-button>
          <el-radio-button value="LATER">先锁位后收款</el-radio-button>
        </el-radio-group>

        <div class="amount-line">
          <span>应收 <b class="mono">{{ money(expectedFen) }}</b></span>
          <span class="muted">定价 {{ money(pricingFen) }}</span>
          <span v-if="form.overrideYuan > 0" class="override-tag">已改价</span>
        </div>

        <template v-if="form.collectMode === 'IMMEDIATE'">
          <div class="grid">
            <el-select v-model="form.payMethod" size="small">
              <el-option label="现金" value="CASH" />
              <el-option label="线下转账" value="TRANSFER" />
              <el-option label="团购券" value="GROUPON" />
              <el-option label="其他" value="OTHER" />
              <el-option label="微信" value="WECHAT" />
            </el-select>
            <el-input-number
              v-model="form.collectedYuan"
              size="small"
              :min="0"
              :precision="2"
              :step="1"
              controls-position="right"
            />
            <span class="hint">实收（元）</span>
          </div>
          <el-input v-model="form.note" size="small" placeholder="收款备注 / 券号（选填）" maxlength="100" />
        </template>
        <div v-else class="hint block">开单后保留 30 分钟，可在订单详情「登记收款」补齐。</div>

        <template v-if="canOverride">
          <div class="section-label">改价（仅店长）</div>
          <div class="grid">
            <el-input-number
              v-model="form.overrideYuan"
              size="small"
              :min="0"
              :precision="2"
              :step="1"
              controls-position="right"
            />
            <el-input v-model="form.overrideReason" size="small" placeholder="改价原因（至少 5 个字）" maxlength="200" />
            <span class="hint">幅度限定价 50%–120%</span>
          </div>
        </template>

        <div class="foot">
          <el-button @click="visible = false">取消</el-button>
          <el-button type="primary" :loading="submitting" @click="submit">
            {{ form.collectMode === 'IMMEDIATE' ? `确认开单 · 收 ${money(Math.round((Number(form.collectedYuan) || 0) * 100))}` : '确认开单 · 锁位' }}
          </el-button>
        </div>
      </template>
    </div>
  </el-drawer>
</template>

<style scoped>
.cashier {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding-bottom: 16px;
}

.section-label {
  margin-top: 4px;
  color: var(--muted);
  font-size: 11px;
  letter-spacing: 0.4px;
}

.slot-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
  max-height: 230px;
  overflow: auto;
  padding-right: 2px;
}

.slot {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  padding: 8px 10px;
  border: 1px solid var(--line);
  border-radius: 7px;
  background: var(--panel-2);
  color: var(--ink);
  text-align: left;
  cursor: pointer;
}

.slot:hover {
  border-color: var(--brand-line);
}

.slot.on {
  border-color: var(--brand-line);
  background: var(--brand-tint);
  box-shadow: inset 0 0 0 1px var(--brand-line);
}

.slot.off {
  cursor: not-allowed;
  opacity: 0.5;
}

.slot-time {
  width: 46px;
  color: var(--brand);
  font-size: 12px;
  font-weight: 600;
}

.slot-main {
  flex: 1;
  min-width: 0;
}

.slot-name {
  display: block;
  font-size: 12.5px;
  font-weight: 600;
}

.slot-meta {
  color: var(--muted);
  font-size: 11px;
}

.slot-price {
  font-size: 12px;
  font-weight: 600;
  white-space: nowrap;
}

.slot-price em {
  color: var(--muted);
  font-size: 10px;
  font-style: normal;
  font-weight: 400;
}

.grid {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.hint {
  color: var(--muted);
  font-size: 11px;
}

.hint.block {
  display: block;
}

.amount-line {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 6px 8px;
  border: 1px dashed var(--line);
  border-radius: 6px;
  font-size: 12px;
}

.amount-line b {
  color: var(--brand);
}

.override-tag {
  padding: 0 6px;
  border-radius: 99px;
  background: var(--amber-tint);
  color: var(--amber);
  font-size: 10px;
}

.mono {
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
}

.empty {
  padding: 22px 10px;
  color: var(--muted);
  font-size: 12px;
  text-align: center;
}

.error-text {
  color: var(--red);
}

.foot {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 8px;
  padding-top: 10px;
  border-top: 1px solid var(--line-2);
}
</style>
