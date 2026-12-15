<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage, ElMessageBox } from 'element-plus';
import { ordersApi, paymentsApi, type OrderDetailResult } from '@/api/orders';
import { publicApi } from '@/api/public';
import type { PublicSlot } from '@/types/domain';
import { DEMO_MODE } from '@/utils/features';
import { dateTime, money, ORDER_STATUS, statusOf, timeOf } from '@/utils/format';

const route = useRoute();
const router = useRouter();
const detail = ref<OrderDetailResult | null>(null);
const loading = ref(false);
const paying = ref(false);
const rescheduleOpen = ref(false);
const targetSlots = ref<PublicSlot[]>([]);
const targetSlotId = ref('');

const order = computed(() => detail.value?.order);
const slotInfo = computed(() => detail.value?.slot as Record<string, unknown> | null);
const groupProgress = computed(() => {
  if (!slotInfo.value || !order.value) {
    return { sold: 0, min: order.value?.minPlayers ?? 0 };
  }
  return {
    sold: Number(slotInfo.value.soldSeats ?? order.value.soldSeats),
    min: Number(slotInfo.value.minPlayers ?? order.value.minPlayers),
  };
});

async function load(): Promise<void> {
  loading.value = true;
  try {
    detail.value = await ordersApi.detail(String(route.params.orderId));
  } finally {
    loading.value = false;
  }
}

async function pay(): Promise<void> {
  if (!order.value) {
    return;
  }
  paying.value = true;
  try {
    if (!DEMO_MODE) {
      // 真实支付通道接入后在此发起支付；结果以服务端订单状态为准
      ElMessage.info('支付通道暂未接入，请以订单状态为准');
      return;
    }
    await paymentsApi.prepay(order.value.id);
    await paymentsApi.mockSettle(order.value.id);
    ElMessage.success('演示支付已完成');
    await load();
  } finally {
    paying.value = false;
  }
}

async function cancel(): Promise<void> {
  if (!order.value) {
    return;
  }
  await ElMessageBox.confirm(
    DEMO_MODE
      ? '取消后名额立即释放；已支付定金将原路退回（模拟）。'
      : '取消后名额立即释放；已支付定金将原路退回。',
    '取消订单',
    {
      confirmButtonText: '确认取消',
      cancelButtonText: '返回',
      type: 'warning',
    },
  );
  await ordersApi.cancel(order.value.id, '玩家取消');
  ElMessage.success('订单已取消，退款将按原路退回');
  await load();
}

async function openReschedule(): Promise<void> {
  if (!order.value) {
    return;
  }
  const date = order.value.slotStartAt.slice(0, 10);
  const slots = await publicApi.slots(order.value.shopId, order.value.themeId, date);
  targetSlots.value = slots.filter(
    (slot) => slot.id !== order.value!.slotId && slot.remainingSeats >= order.value!.seats,
  );
  targetSlotId.value = '';
  rescheduleOpen.value = true;
}

async function submitReschedule(): Promise<void> {
  if (!order.value || !targetSlotId.value) {
    ElMessage.warning('请选择目标场次');
    return;
  }
  const result = await ordersApi.reschedule(order.value.id, targetSlotId.value, '玩家改签');
  ElMessage.success('改签成功，请支付新订单定金');
  rescheduleOpen.value = false;
  await router.replace({ name: 'm-order', params: { orderId: result.orderId } });
}

onMounted(load);
</script>

<template>
  <div class="order" v-loading="loading">
    <div class="head">
      <button class="back" @click="$router.push({ name: 'm-orders' })">←</button>
      <div class="title">订单详情</div>
    </div>

    <template v-if="order">
      <div class="card status-card">
        <el-tag :type="statusOf(ORDER_STATUS, order.status).type" effect="dark">
          {{ statusOf(ORDER_STATUS, order.status).label }}
        </el-tag>
        <div class="status-title">
          {{ order.themeName }}
        </div>
        <div class="status-sub">{{ dateTime(order.slotStartAt) }} · {{ order.roomName }}</div>
      </div>

      <div v-if="order.status === 'CONFIRMED'" class="card code-card">
        <div class="code-label">到场核销码</div>
        <div class="code">{{ order.orderNo }}</div>
        <div class="small muted">请提前 15 分钟到店，向前台出示此单号</div>
      </div>

      <div v-if="order.status === 'PENDING_GROUP'" class="card">
        <div class="progress-title">拼场进度</div>
        <div class="progress-row">
          <el-progress
            :percentage="Math.min(100, Math.round((groupProgress.sold / Math.max(1, groupProgress.min)) * 100))"
            :stroke-width="8"
            :show-text="false"
            style="flex: 1"
          />
          <span class="small">{{ groupProgress.sold }}/{{ groupProgress.min }} 人</span>
        </div>
        <div class="small muted">
          还差 {{ Math.max(0, groupProgress.min - groupProgress.sold) }} 人成局，截止
          {{ order.groupDeadline ? timeOf(order.groupDeadline) : '开场前 2 小时' }}；未成局将全额退款。
        </div>
      </div>

      <div class="card">
        <div class="line"><span>订单号</span><span>{{ order.orderNo }}</span></div>
        <div class="line"><span>模式</span><span>{{ order.mode === 'PACKAGE' ? '包场' : '拼场' }}</span></div>
        <div class="line"><span>人数</span><span>{{ order.seats }} 人</span></div>
        <div class="line"><span>场次</span><span>{{ dateTime(order.slotStartAt) }}</span></div>
        <div class="line"><span>联系人</span><span>{{ order.contactName }} {{ order.contactPhone }}</span></div>
        <div class="line"><span>总额</span><span>{{ money(order.totalAmount) }}</span></div>
        <div class="line"><span>已付定金</span><span>{{ money(order.paidAmount) }}</span></div>
        <div v-if="order.refundedAmount" class="line">
          <span>已退款</span><span>{{ money(order.refundedAmount) }}</span>
        </div>
      </div>

      <div class="actions">
        <button v-if="order.status === 'PENDING_PAY'" class="primary" :disabled="paying" @click="pay">
          {{ paying ? '支付中…' : `支付定金 ${money(order.depositAmount)}` }}
        </button>
        <button
          v-if="['PENDING_PAY', 'PENDING_GROUP', 'CONFIRMED'].includes(order.status)"
          class="ghost"
          @click="cancel"
        >
          取消订单
        </button>
        <button
          v-if="['CONFIRMED', 'PENDING_GROUP'].includes(order.status)"
          class="ghost"
          @click="openReschedule"
        >
          改签
        </button>
      </div>

      <div class="small muted center">开场前 4 小时可自助取消或改签，超时请联系门店</div>
    </template>

    <el-dialog v-model="rescheduleOpen" title="改签场次" width="90%" style="max-width: 420px">
      <div v-if="targetSlots.length">
        <div
          v-for="slot in targetSlots"
          :key="slot.id"
          class="slot-option"
          :class="{ on: targetSlotId === slot.id }"
          @click="targetSlotId = slot.id"
        >
          <div>
            <div class="strong">{{ timeOf(slot.startAt) }}–{{ timeOf(slot.endAt) }}</div>
            <div class="small muted">{{ slot.roomName }} · 余 {{ slot.remainingSeats }}</div>
          </div>
          <span class="small">{{ money(slot.seatPrice) }}/人</span>
        </div>
      </div>
      <div v-else class="empty">当日暂无可改签场次</div>
      <template #footer>
        <el-button @click="rescheduleOpen = false">取消</el-button>
        <el-button type="primary" @click="submitReschedule">确认改签</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<style scoped>
.order {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.head {
  display: flex;
  align-items: center;
  gap: 10px;
}

.back {
  width: 28px;
  height: 28px;
  border: 1px solid var(--line);
  border-radius: 50%;
  background: #fff;
  cursor: pointer;
}

.title {
  font-size: 16px;
  font-weight: 700;
}

.card {
  padding: 12px;
  border: 1px solid var(--line);
  border-radius: 12px;
  background: #fff;
}

.status-card {
  background: linear-gradient(135deg, #f2fbf8, #ffffff);
}

.status-title {
  margin-top: 6px;
  font-size: 17px;
  font-weight: 700;
}

.status-sub {
  color: var(--muted);
  font-size: 11.5px;
}

.code-card {
  text-align: center;
}

.code-label {
  color: var(--muted);
  font-size: 11px;
}

.code {
  margin: 6px 0;
  padding: 10px;
  border: 1px dashed #9fd4ca;
  border-radius: 10px;
  background: #f4fbf9;
  color: var(--brand);
  font-family: 'SFMono-Regular', Consolas, monospace;
  font-size: 19px;
  font-weight: 700;
  letter-spacing: 1.2px;
}

.progress-title {
  margin-bottom: 6px;
  font-size: 12px;
  font-weight: 600;
}

.progress-row {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 4px;
}

.line {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 4px 0;
  border-bottom: 1px dashed var(--line-2);
  font-size: 12px;
}

.line:last-child {
  border-bottom: 0;
}

.line span:first-child {
  color: var(--muted);
}

.actions {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.primary,
.ghost {
  padding: 11px;
  border-radius: 99px;
  font-size: 13.5px;
  font-weight: 700;
  cursor: pointer;
}

.primary {
  border: 0;
  background: linear-gradient(135deg, #0f766e, #22a699);
  color: #fff;
}

.ghost {
  border: 1px solid var(--line);
  background: #fff;
  color: var(--ink-2);
}

.center {
  text-align: center;
}

.slot-option {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 6px;
  padding: 8px 10px;
  border: 1px solid var(--line);
  border-radius: 9px;
  font-size: 12px;
  cursor: pointer;
}

.slot-option.on {
  border-color: var(--brand);
  background: var(--panel-2);
}
</style>
