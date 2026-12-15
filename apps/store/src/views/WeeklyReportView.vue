<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { ElMessage, ElMessageBox } from 'element-plus';
import { weeklyApi, type WeeklyPushResult, type WeeklyReport } from '@/api/b2';
import { useAuthStore } from '@/stores/auth';
import { useShopStore } from '@/stores/shop';
import { money, todayStr } from '@/utils/format';

const auth = useAuthStore();
const shopStore = useShopStore();
const router = useRouter();

const report = ref<WeeklyReport | null>(null);
const loading = ref(false);
const pushing = ref(false);
const pushResult = ref<WeeklyPushResult | null>(null);
const errorMessage = ref('');

const canPush = computed(() => Boolean(auth.user?.roles.includes('SHOP_MANAGER')));

function mondayOf(day: string): string {
  const date = new Date(`${day}T00:00:00Z`);
  const weekday = date.getUTCDay();
  date.setUTCDate(date.getUTCDate() - ((weekday + 6) % 7));
  return date.toISOString().slice(0, 10);
}

function shift(day: string, days: number): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

const weekStart = ref(mondayOf(todayStr()));
const weekLabel = computed(() => {
  const end = shift(weekStart.value, 6);
  return `${weekStart.value.slice(5)} – ${end.slice(5)}`;
});
const isCurrentWeek = computed(() => weekStart.value === mondayOf(todayStr()));

function percent(value: number): string {
  return `${Math.round(value * 1000) / 10}%`;
}

function delta(current: number, prev: number): { text: string; type: 'up' | 'down' | 'flat' } {
  if (!prev) {
    return { text: '—', type: 'flat' };
  }
  const diff = Math.round(((current - prev) / Math.abs(prev)) * 1000) / 10;
  if (diff === 0) {
    return { text: '持平', type: 'flat' };
  }
  return { text: `${diff > 0 ? '+' : ''}${diff}%`, type: diff > 0 ? 'up' : 'down' };
}

async function load(): Promise<void> {
  if (!shopStore.activeShopId) {
    return;
  }
  loading.value = true;
  try {
    report.value = await weeklyApi.get(shopStore.activeShopId, weekStart.value);
    pushResult.value = null;
  } catch (error) {
    errorMessage.value = (error as Error).message;
  } finally {
    loading.value = false;
  }
}

async function changeWeek(days: number): Promise<void> {
  weekStart.value = shift(weekStart.value, days);
  await load();
}

async function pushWeekly(): Promise<void> {
  if (!shopStore.activeShopId || !report.value) {
    return;
  }
  try {
    await ElMessageBox.confirm(
      '推送后店长会在站内收到本周经营周报；订阅消息/企微未接入，会标记为外部依赖。确认推送？',
      '推送经营周报',
      { type: 'warning', confirmButtonText: '推送', cancelButtonText: '取消' },
    );
  } catch {
    return;
  }
  pushing.value = true;
  try {
    pushResult.value = await weeklyApi.push(shopStore.activeShopId, weekStart.value);
    ElMessage.success(
      pushResult.value.inAppSent > 0
        ? `已推送站内消息给 ${pushResult.value.inAppSent} 位店长`
        : '推送失败，可重试',
    );
    await load();
  } finally {
    pushing.value = false;
  }
}

function goTodo(landing: string): void {
  void router.push(landing);
}

onMounted(async () => {
  await shopStore.ensureLoaded();
  await load();
});
</script>

<template>
  <div class="page" v-loading="loading">
    <div class="page-head">
      <div>
        <div class="page-title">经营周报</div>
        <div class="page-sub">
          本周场次、空场、拼场成功率与实收；实收 = 支付 − 退款，与看板同口径
        </div>
      </div>
      <div class="toolbar">
        <el-button size="small" @click="changeWeek(-7)">上一周</el-button>
        <span class="week-label">{{ weekLabel }}<span v-if="isCurrentWeek" class="small muted"> · 本周</span></span>
        <el-button size="small" @click="changeWeek(7)">下一周</el-button>
        <el-button size="small" :loading="loading" @click="load">刷新</el-button>
        <el-button type="primary" size="small" :disabled="!canPush || !report?.hasData" :loading="pushing" @click="pushWeekly">
          推送周报
        </el-button>
      </div>
    </div>

    <div v-if="errorMessage" class="error-bar">{{ errorMessage }}（已保留上次数据）</div>

    <div v-if="report && !report.hasData" class="card empty-state">
      <div class="strong">本周无经营数据</div>
      <div class="small muted">{{ report.weekStart }} 至 {{ report.weekEnd }} 没有排期或订单。</div>
    </div>

    <template v-else-if="report">
      <div class="metric-grid">
        <div class="metric">
          <div class="metric-label">实收</div>
          <div class="metric-value">{{ money(report.netRevenueFen) }}</div>
          <div class="metric-foot">
            支付 {{ money(report.grossPaidFen) }} · 退款 {{ money(report.refundedFen) }}
            <span :class="['delta', delta(report.netRevenueFen, report.prevWeek.netRevenueFen).type]">
              {{ delta(report.netRevenueFen, report.prevWeek.netRevenueFen).text }}
            </span>
          </div>
        </div>
        <div class="metric">
          <div class="metric-label">上座率</div>
          <div class="metric-value">{{ percent(report.seatRate) }}</div>
          <div class="metric-foot">
            实到 {{ report.attendance }} / 容量 {{ report.capacity }}
            <span :class="['delta', delta(report.seatRate, report.prevWeek.seatRate).type]">
              {{ delta(report.seatRate, report.prevWeek.seatRate).text }}
            </span>
          </div>
        </div>
        <div class="metric">
          <div class="metric-label">空场</div>
          <div class="metric-value">{{ report.emptySlotCount }} 场</div>
          <div class="metric-foot">空场率 {{ percent(report.emptyRate) }} · 共 {{ report.slotCount }} 场</div>
        </div>
        <div class="metric">
          <div class="metric-label">拼场成功率</div>
          <div class="metric-value">{{ percent(report.groupSuccessRate) }}</div>
          <div class="metric-foot">
            成局 {{ report.groupSuccessCount }} / {{ report.groupOrderCount }} 单拼场
            <span :class="['delta', delta(report.groupSuccessRate, report.prevWeek.groupSuccessRate).type]">
              {{ delta(report.groupSuccessRate, report.prevWeek.groupSuccessRate).text }}
            </span>
          </div>
        </div>
      </div>

      <div v-if="pushResult" class="push-bar">
        站内 {{ pushResult.channels.inApp === 'SENT' ? `已送达 ${pushResult.inAppSent} 位店长` : '推送失败，可重试' }}；
        订阅消息 / 企微 <span class="strong">EXTERNAL_BLOCKED</span>（{{ pushResult.externalDependency }}）
      </div>

      <div class="columns">
        <div class="card">
          <div class="card-head">
            <h2>当前待办</h2>
            <span class="small muted">与看板 5 个待办 chip 同口径</span>
          </div>
          <div v-if="!report.todo.length" class="small muted">暂无待办</div>
          <div v-for="item in report.todo" :key="item.key" class="todo-row" @click="goTodo(item.landing)">
            <span>{{ item.label }}</span>
            <span class="todo-count" :class="{ zero: item.count === 0 }">{{ item.count }}</span>
            <span class="small muted">去处理 ›</span>
          </div>
          <div class="suggestion">{{ report.suggestion }}</div>
        </div>

        <div class="card">
          <div class="card-head">
            <h2>主题 Top 3</h2>
            <span class="small muted">按订单数</span>
          </div>
          <el-table :data="report.topThemes" size="small" empty-text="本周无订单">
            <el-table-column prop="name" label="主题" min-width="140" />
            <el-table-column prop="orders" label="订单" width="70" />
            <el-table-column label="支付" width="100">
              <template #default="{ row }">{{ money(row.grossPaidFen) }}</template>
            </el-table-column>
          </el-table>
          <div class="small muted foot">
            共 {{ report.orderCount }} 单 · 客单价 {{ money(report.avgTicketFen) }} · 已完成 {{ report.completedOrderCount }} 单
          </div>
        </div>
      </div>

      <div class="small muted footnote">
        口径：场次按开场日归属；实收按支付时间 − 退款成功时间；上座分母为已开场场次容量。
        生成于 {{ report.generatedAt.slice(0, 16).replace('T', ' ') }} · v{{ report.version }}
      </div>
    </template>
  </div>
</template>

<style scoped>
.toolbar {
  display: flex;
  align-items: center;
  gap: 8px;
}
.week-label {
  font-weight: 600;
  min-width: 110px;
  text-align: center;
}
.error-bar {
  padding: 8px 12px;
  border-radius: 8px;
  background: var(--m-danger-bg, #fdecec);
  color: var(--m-danger, #c45656);
  font-size: 12px;
}
.empty-state {
  display: flex;
  flex-direction: column;
  gap: 6px;
  align-items: flex-start;
}
.delta.up {
  color: var(--m-success, #2f9e7e);
}
.delta.down {
  color: var(--m-danger, #c45656);
}
.delta.flat {
  color: var(--m-muted);
}
.push-bar {
  padding: 8px 12px;
  border-radius: 8px;
  background: var(--m-card-2);
  font-size: 12px;
}
.columns {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 12px;
}
.todo-row {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 0;
  border-bottom: 1px dashed var(--m-line);
  cursor: pointer;
}
.todo-row:last-of-type {
  border-bottom: none;
}
.todo-count {
  font-weight: 700;
  min-width: 28px;
}
.todo-count.zero {
  color: var(--m-muted);
  font-weight: 400;
}
.suggestion {
  margin-top: 10px;
  font-size: 12px;
  color: var(--m-muted);
  line-height: 1.6;
}
.foot {
  margin-top: 8px;
}
.footnote {
  font-size: 11px;
}
@media (max-width: 1023px) {
  .columns {
    grid-template-columns: 1fr;
  }
}
</style>
