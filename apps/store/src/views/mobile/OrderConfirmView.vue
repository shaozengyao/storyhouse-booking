<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage } from 'element-plus';
import { publicApi } from '@/api/public';
import { ordersApi, paymentsApi } from '@/api/orders';
import { eventsApi } from '@/api/ops';
import { useAuthStore } from '@/stores/auth';
import type { PublicSlot, Theme } from '@/types/domain';
import { DEMO_MODE } from '@/utils/features';
import { dateTime, money, timeOf } from '@/utils/format';

const route = useRoute();
const router = useRouter();
const auth = useAuthStore();

const theme = ref<(Theme & { slots: PublicSlot[] }) | null>(null);
const slot = ref<PublicSlot | null>(null);
const mode = ref<'GROUP' | 'PACKAGE'>((route.query.mode as 'GROUP' | 'PACKAGE') ?? 'GROUP');
const submitting = ref(false);
const loading = ref(false);

const form = reactive({
  contactName: auth.user?.name ?? '',
  contactPhone: auth.user?.phone ?? '',
  seats: 2,
  remark: '',
  rulesAccepted: false,
});

const remaining = computed(() => slot.value?.remainingSeats ?? 0);
const totalAmount = computed(() => {
  if (!slot.value) {
    return 0;
  }
  return mode.value === 'PACKAGE'
    ? slot.value.packagePrice
    : slot.value.seatPrice * form.seats;
});
const depositAmount = computed(() => {
  const total = totalAmount.value;
  const seats = mode.value === 'PACKAGE' ? slot.value?.maxPlayers ?? 1 : form.seats;
  return Math.min(total, Math.max(Math.ceil((total * 0.3) / 100) * 100, 5000 * seats));
});

function switchMode(next: 'GROUP' | 'PACKAGE'): void {
  mode.value = next;
  if (next === 'PACKAGE' && slot.value) {
    form.seats = slot.value.maxPlayers;
  }
}

async function load(): Promise<void> {
  loading.value = true;
  try {
    const detail = await publicApi.theme(String(route.query.themeId ?? ''));
    theme.value = detail;
    slot.value = detail.slots.find((item) => item.id === String(route.query.slotId)) ?? null;
    if (!slot.value) {
      ElMessage.warning('场次已不可预订，请重新选择');
      await router.replace({ name: 'm-slots', params: { themeId: detail.id } });
      return;
    }
    if (!['PUBLISHED', 'LOCKED'].includes(slot.value.status)) {
      ElMessage.warning('该场次已成局，暂不接受新订单');
      await router.replace({ name: 'm-slots', params: { themeId: detail.id } });
      return;
    }
    form.seats = mode.value === 'PACKAGE' ? slot.value.maxPlayers : Math.min(2, remaining.value);
    if (mode.value === 'PACKAGE') {
      form.seats = slot.value.maxPlayers;
    }
  } finally {
    loading.value = false;
  }
}

async function submit(): Promise<void> {
  if (!slot.value) {
    return;
  }
  if (!/^1[3-9]\d{9}$/.test(form.contactPhone)) {
    ElMessage.warning('请输入正确的手机号');
    return;
  }
  if (!form.contactName.trim()) {
    ElMessage.warning('请填写联系人姓名');
    return;
  }
  if (!form.rulesAccepted) {
    ElMessage.warning('请先确认适龄提示与退改规则');
    return;
  }
  if (mode.value === 'GROUP' && form.seats > remaining.value) {
    ElMessage.warning(`剩余名额不足（仅剩 ${remaining.value} 个）`);
    return;
  }

  submitting.value = true;
  try {
    const order = await ordersApi.create(
      {
        slotId: slot.value.id,
        mode: mode.value,
        seats: form.seats,
        contactName: form.contactName.trim(),
        contactPhone: form.contactPhone,
        rulesAccepted: true,
        remark: form.remark || undefined,
        idempotencyKey: `m-${slot.value.id}-${Date.now()}`,
      },
      `m-${slot.value.id}-${Date.now()}`,
    );

    void eventsApi.track('player_order_create', {
      shopId: slot.value.themeId ? '1' : undefined,
      slotId: slot.value.id,
      orderId: order.orderId,
      source: 'H5',
    });

    // 演示模式：由服务端模拟支付并回写状态；生产不在此宣布支付成功
    if (DEMO_MODE) {
      await paymentsApi.prepay(order.orderId);
      await paymentsApi.mockSettle(order.orderId);
      ElMessage.success('演示支付已完成');
    } else {
      ElMessage.info('订单已创建，支付结果请以订单页为准');
    }
    await router.replace({ name: 'm-order', params: { orderId: order.orderId } });
  } catch {
    // 错误提示由拦截器处理
  } finally {
    submitting.value = false;
  }
}

onMounted(load);
</script>

<template>
  <div class="confirm" v-loading="loading">
    <div class="head">
      <button class="back" @click="$router.back()">←</button>
      <div class="title">确认订单</div>
    </div>

    <template v-if="slot && theme">
      <div class="card">
        <div class="theme-name">{{ theme.name }}</div>
        <div class="meta">
          {{ dateTime(slot.startAt) }} · {{ slot.roomName }} ·
          {{ timeOf(slot.startAt) }}–{{ timeOf(slot.endAt) }}
        </div>
        <div class="meta small">
          已拼 {{ slot.soldSeats }}/{{ slot.maxPlayers }} 人，余 {{ slot.remainingSeats }}
        </div>
      </div>

      <div class="card">
        <div class="mode-switch">
          <button
            class="mode"
            :class="{ on: mode === 'GROUP' }"
            :disabled="slot.saleMode === 'PACKAGE'"
            @click="switchMode('GROUP')"
          >
            拼场 · {{ money(slot.seatPrice) }}/人
          </button>
          <button
            class="mode"
            :class="{ on: mode === 'PACKAGE' }"
            :disabled="slot.saleMode === 'GROUP' || slot.soldSeats > 0"
            @click="switchMode('PACKAGE')"
          >
            包场 · {{ money(slot.packagePrice) }}
          </button>
        </div>

        <div v-if="mode === 'GROUP'" class="field">
          <span class="label">人数</span>
          <el-input-number v-model="form.seats" :min="1" :max="Math.max(1, remaining)" size="small" />
          <span class="small muted">还差 {{ Math.max(0, slot.minPlayers - slot.soldSeats) }} 人成局</span>
        </div>
        <div v-else class="field">
          <span class="label">人数</span>
          <span>整场 {{ slot.maxPlayers }} 人</span>
        </div>

        <div class="field">
          <span class="label">联系人</span>
          <el-input v-model="form.contactName" size="small" placeholder="姓名" />
        </div>
        <div class="field">
          <span class="label">手机号</span>
          <el-input v-model="form.contactPhone" size="small" maxlength="11" placeholder="用于接收场次通知" />
        </div>
        <div class="field">
          <span class="label">备注</span>
          <el-input v-model="form.remark" size="small" placeholder="特殊需求（选填）" />
        </div>

        <el-checkbox v-model="form.rulesAccepted" class="rules">
          我已阅读并同意适龄提示、开场前 4 小时退改规则；
          {{ mode === 'GROUP' ? '拼场未成局将全额退款' : '包场支付后即成局' }}
        </el-checkbox>
      </div>

      <div class="card summary">
        <div class="line"><span>场次金额</span><span>{{ money(totalAmount) }}</span></div>
        <div class="line"><span>应付定金（30%，不低于 50 元/人）</span><span>{{ money(depositAmount) }}</span></div>
        <div class="line total"><span>本次支付</span><span>{{ money(depositAmount) }}</span></div>
      </div>

      <div v-if="DEMO_MODE" class="hint">演示模式：提交后由服务端模拟支付，不产生真实扣款。</div>

      <button class="pay" :disabled="submitting" @click="submit">
        {{ submitting ? '处理中…' : `确认并支付 ${money(depositAmount)}` }}
      </button>
    </template>
  </div>
</template>

<style scoped>
.confirm {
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

.theme-name {
  font-size: 15px;
  font-weight: 700;
}

.meta {
  margin-top: 3px;
  color: var(--muted);
  font-size: 11.5px;
}

.mode-switch {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
  margin-bottom: 10px;
}

.mode {
  padding: 8px 0;
  border: 1px solid var(--line);
  border-radius: 9px;
  background: #fff;
  color: var(--ink-2);
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}

.mode.on {
  border-color: var(--brand);
  background: var(--panel-2);
  color: var(--brand);
}

.mode:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

.field {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 0;
  font-size: 12px;
}

.label {
  width: 56px;
  color: var(--muted);
  font-size: 11.5px;
}

.rules {
  margin-top: 8px;
  font-size: 10.5px;
  white-space: normal;
  line-height: 1.6;
}

.line {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 3px 0;
  font-size: 12px;
}

.line.total {
  margin-top: 4px;
  padding-top: 6px;
  border-top: 1px dashed var(--line-2);
  font-weight: 700;
}

.line.total span:last-child {
  color: #c2410c;
  font-size: 16px;
}

.hint {
  padding: 7px 10px;
  border-radius: 8px;
  background: #fdf7e8;
  color: #8a6118;
  font-size: 10.5px;
}

.pay {
  padding: 12px;
  border: 0;
  border-radius: 99px;
  background: linear-gradient(135deg, #0f766e, #22a699);
  color: #fff;
  font-size: 14px;
  font-weight: 700;
  cursor: pointer;
}

.pay:disabled {
  opacity: 0.6;
}
</style>
