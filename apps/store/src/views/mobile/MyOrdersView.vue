<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { ordersApi } from '@/api/orders';
import type { Order } from '@/types/domain';
import { dateTime, money, ORDER_STATUS, statusOf } from '@/utils/format';

const orders = ref<Order[]>([]);
const loading = ref(false);

async function load(): Promise<void> {
  loading.value = true;
  try {
    const result = await ordersApi.list({ page: 1, pageSize: 50 });
    orders.value = result.list;
  } finally {
    loading.value = false;
  }
}

onMounted(load);
</script>

<template>
  <div class="orders" v-loading="loading">
    <div class="head">
      <div class="title">我的订单</div>
      <div class="sub">共 {{ orders.length }} 单</div>
    </div>

    <div v-if="orders.length" class="list">
      <div
        v-for="order in orders"
        :key="order.id"
        class="card"
        @click="$router.push({ name: 'm-order', params: { orderId: order.id } })"
      >
        <div class="top">
          <span class="theme">{{ order.themeName }}</span>
          <el-tag size="small" :type="statusOf(ORDER_STATUS, order.status).type">
            {{ statusOf(ORDER_STATUS, order.status).label }}
          </el-tag>
        </div>
        <div class="meta">{{ dateTime(order.slotStartAt) }} · {{ order.roomName }}</div>
        <div class="meta small">
          {{ order.mode === 'PACKAGE' ? '包场' : '拼场' }} · {{ order.seats }} 人 ·
          单号 {{ order.orderNo }}
        </div>
        <div class="foot">
          <span class="amount">{{ money(order.totalAmount) }}</span>
          <span class="small muted">已付 {{ money(order.paidAmount) }}</span>
        </div>
      </div>
    </div>
    <div v-else-if="!loading" class="empty">
      还没有订单，去首页挑一个主题吧
      <div class="mt">
        <router-link :to="{ name: 'm-home' }" class="link">去逛逛 →</router-link>
      </div>
    </div>
  </div>
</template>

<style scoped>
.orders {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.title {
  font-size: 17px;
  font-weight: 700;
}

.sub {
  color: var(--sh-muted);
  font-size: 11px;
}

.list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.card {
  padding: 11px 12px;
  border: 1px solid var(--sh-line);
  border-radius: 12px;
  background: #fff;
  cursor: pointer;
}

.top {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.theme {
  font-size: 14px;
  font-weight: 700;
}

.meta {
  margin-top: 3px;
  color: var(--sh-text-2);
  font-size: 11.5px;
}

.meta.small {
  color: var(--sh-muted);
  font-size: 10.5px;
}

.foot {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  margin-top: 6px;
  padding-top: 6px;
  border-top: 1px dashed var(--sh-line-2);
}

.amount {
  color: #c2410c;
  font-size: 15px;
  font-weight: 700;
}

.mt {
  margin-top: 8px;
}

.link {
  color: var(--sh-primary);
  font-size: 12px;
}
</style>
