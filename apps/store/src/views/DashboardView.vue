<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage } from 'element-plus';
import { Refresh } from '@element-plus/icons-vue';
import { aiApi, eventsApi, reportsApi } from '@/api/ops';
import { ordersApi } from '@/api/orders';
import StatusPill from '@/components/StatusPill.vue';
import { useShopStore } from '@/stores/shop';
import type { ReportOverview } from '@/types/domain';
import { money, timeOf, todayStr } from '@/utils/format';
import { FEATURES } from '@/utils/features';
import { resolveTodo } from '@/utils/todo';

const route = useRoute();
const router = useRouter();
const shopStore = useShopStore();
const overview = ref<ReportOverview | null>(null);
const aiFlags = ref<{
  provider: string;
  mock: boolean;
  enabled: boolean;
  shopEnabled: boolean;
  themeEnabled: boolean;
  entries: { tryon: boolean; shareCard: boolean; materials: boolean; compliance: boolean };
} | null>(null);
const loading = ref(false);
const checkinCount = ref(0);
const today = todayStr();

const kpis = computed(() => overview.value?.kpis);
const pending = computed(() => overview.value?.pending ?? {});

const pendingItems = computed(() => [
  { key: 'pendingGroup', label: '待成局', value: pending.value.pendingGroup ?? 0, to: 'orders' },
  { key: 'pendingDispatch', label: '待派单', value: pending.value.pendingDispatch ?? 0, to: 'dispatch' },
  { key: 'pendingConfirm', label: '待确认', value: pending.value.pendingConfirm ?? 0, to: 'dispatch' },
  { key: 'pendingOpen', label: '待开场检查', value: pending.value.pendingOpen ?? 0, to: 'checklist' },
  { key: 'pendingReset', label: '待复位', value: pending.value.pendingReset ?? 0, to: 'checklist' },
  { key: 'refundFailed', label: '退款失败', value: pending.value.refundFailed ?? 0, to: 'orders' },
]);

/** PS-37 chip 带来的 ?todo=，PS-02 必须消费并落到对应筛选 */
const activeTodo = computed(() => resolveTodo(route.query.todo));
const activeTodoValue = computed(
  () => pendingItems.value.find((item) => item.key === activeTodo.value?.key)?.value ?? 0,
);

async function load(): Promise<void> {
  const shopId = shopStore.activeShopId || shopStore.activeShop?.id;
  if (!shopId) {
    return;
  }
  loading.value = true;
  try {
    overview.value = (await reportsApi.overview(shopId, today)) as ReportOverview;
  } finally {
    loading.value = false;
  }
}

async function loadAi(): Promise<void> {
  try {
    aiFlags.value = await aiApi.flags(shopStore.activeShopId);
  } catch {
    aiFlags.value = null;
  }
}

async function loadCheckinCount(): Promise<void> {
  const shopId = shopStore.activeShopId;
  if (!shopId) return;
  try {
    const result = await ordersApi.list({
      shopId,
      date: today,
      status: 'CONFIRMED',
      page: 1,
      pageSize: 1,
    });
    checkinCount.value = result.total;
  } catch {
    checkinCount.value = 0;
  }
}

function openOrdersTab(tab: 'group' | 'checkin'): void {
  void router.push({ name: 'orders', query: { tab } });
}

function gotoTab(to: string, todo?: string): void {
  void router.push({ name: to, query: todo ? { todo } : {} });
}

function openActiveTodo(): void {
  const todo = activeTodo.value;
  if (!todo) {
    return;
  }
  gotoTab(todo.route, todo.key);
}

function clearTodo(): void {
  const query = { ...route.query };
  delete query.todo;
  void router.replace({ name: 'dashboard', query });
}

function openDailyOffers(): void {
  void router.push({ name: 'orders', query: { panel: 'daily' } });
}

function openTryon(): void {
  void eventsApi.track('ai_tryon_entry_click', {
    shopId: shopStore.activeShopId,
    source: 'dashboard',
  });
  const provider = aiFlags.value?.provider ?? 'mock';
  ElMessage.info(
    provider === 'mock'
      ? 'AI 当前为 mock：定妆照 / 分享卡 / 物料 / 合规检查已接入；真实模型通过 AI_PROVIDER 切换'
      : `AI 当前使用 ${provider}，请确认网关与预算配置`,
  );
}

onMounted(async () => {
  await shopStore.ensureLoaded();
  await Promise.all([load(), loadAi(), loadCheckinCount()]);
});
</script>

<template>
  <div class="page">
    <div class="page-head">
      <div>
        <div class="page-title">今日</div>
        <div class="page-sub">{{ today }} · 今日运营概览与待处理事项</div>
      </div>
      <div class="toolbar">
        <el-button :loading="loading" @click="load">
          <el-icon><Refresh /></el-icon>
          刷新
        </el-button>
        <el-button v-if="FEATURES.dailyOffers" type="primary" plain @click="openDailyOffers">今日可约池</el-button>
        <el-button type="primary" @click="gotoTab('schedule')">排期看板</el-button>
      </div>
    </div>

    <div class="metric-grid">
      <div class="metric">
        <div class="metric-label">今日场次</div>
        <div class="metric-value">{{ kpis?.todaySlots ?? 0 }}</div>
        <div class="metric-foot">已发布 {{ kpis?.publishedSlots ?? 0 }} 场</div>
      </div>
      <div class="metric">
        <div class="metric-label">今日订单</div>
        <div class="metric-value">{{ kpis?.todayOrders ?? 0 }}</div>
        <div class="metric-foot">拼场成功率 {{ kpis?.groupSuccessRate ?? 0 }}%</div>
      </div>
      <div class="metric">
        <div class="metric-label">上座率</div>
        <div class="metric-value">{{ kpis?.occupancyRate ?? 0 }}%</div>
        <div class="metric-foot">按已开场场次计算</div>
      </div>
      <div class="metric">
        <div class="metric-label">今日营收</div>
        <div class="metric-value">{{ money(kpis?.revenue ?? 0) }}</div>
        <div class="metric-foot">客单价 {{ money(kpis?.avgTicket ?? 0) }}</div>
      </div>
    </div>

    <div class="card">
      <div class="card-head">
        <h2>待处理</h2>
        <span class="small muted">点击进入对应页面</span>
      </div>
      <div v-if="activeTodo" class="todo-banner">
        <span>已定位待办：{{ activeTodo.label }} · {{ activeTodoValue }} 条</span>
        <el-button size="small" type="primary" plain @click="openActiveTodo">去处理</el-button>
        <el-button size="small" text @click="clearTodo">清除筛选</el-button>
      </div>
      <div class="pending-row">
        <button
          v-for="item in pendingItems"
          :key="item.key"
          class="pending"
          :class="{ zero: item.value === 0, active: activeTodo?.key === item.key }"
          @click="gotoTab(item.to, item.key)"
        >
          <span class="pending-value">{{ item.value }}</span>
          <span class="pending-label">{{ item.label }}</span>
        </button>
      </div>
    </div>

    <div class="columns">
      <div class="card">
        <div class="card-head">
          <h2>今日场次</h2>
          <span class="small muted">共 {{ overview?.timeline.length ?? 0 }} 场</span>
        </div>
        <div v-if="overview?.timeline.length" class="timeline">
          <div v-for="slot in overview.timeline" :key="slot.id" class="timeline-row">
            <div class="time">{{ timeOf(slot.startAt) }}</div>
            <div class="info">
              <div class="name">
                {{ slot.themeName }}
                <span class="room">{{ slot.roomName }}</span>
              </div>
              <div class="small muted">
                {{ slot.soldSeats }}/{{ slot.maxPlayers }} 人 · 订单 {{ slot.orderCount }}
                <span v-if="slot.pendingTasks"> · 待确认任务 {{ slot.pendingTasks }}</span>
              </div>
            </div>
            <StatusPill kind="slot" :status="slot.status" size="sm" />
          </div>
        </div>
        <div v-else class="empty">今日暂无场次，去排期看板创建第一场</div>
      </div>

      <div class="side">
        <div v-if="aiFlags?.enabled !== false" class="card ai-card">
          <div class="card-head">
            <h2>AI 能力</h2>
            <span class="badge-soon">V2 · {{ aiFlags?.provider ?? 'mock' }}</span>
          </div>
          <p class="ai-text">
            AI-01 定妆照、AI-03 分享卡、AI-07 物料、AI-08 合规检查已接入；开发期统一 mock，
            切换真实模型只改环境变量，不影响下单与履约。
          </p>
          <el-button class="ai-button" @click="openTryon">
            查看 AI 能力（{{ aiFlags?.provider ?? 'mock' }}）
          </el-button>
        </div>
        <div v-else class="card">
          <div class="card-head">
            <h2>AI 能力</h2>
            <span class="badge-soon">已关闭</span>
          </div>
          <p class="ai-text">门店 AI 能力已关闭，可在「设置 · 主题」中重新开启。</p>
        </div>

        <div class="card">
          <div class="card-head">
            <h2>快捷入口</h2>
          </div>
          <div class="quick">
            <el-button plain @click="gotoTab('schedule')">新建场次</el-button>
            <el-button plain @click="gotoTab('orders')">订单池</el-button>
            <el-button plain @click="openOrdersTab('group')">
              拼场作战（待放行 {{ pending.pendingGroup ?? 0 }}）
            </el-button>
            <el-button plain @click="openOrdersTab('checkin')">
              核销（待核销 {{ checkinCount }}）
            </el-button>
            <el-button plain @click="gotoTab('dispatch')">派单</el-button>
            <el-button plain @click="gotoTab('checklist')">现场检查</el-button>
          </div>
        </div>

        <div class="card">
          <div class="card-head">
            <h2>运营提示</h2>
          </div>
          <ul class="tips">
            <li>拼场截止前 2 小时仍未成局，可手动放行（差 1 人）或解散退款。</li>
            <li>开场需完成开场检查且 DM 已确认，否则无法开场。</li>
            <li>取消与退款会写入审计日志，可在场次抽屉查看。</li>
          </ul>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.pending-row {
  display: grid;
  grid-template-columns: repeat(6, minmax(0, 1fr));
  gap: 8px;
}

.pending {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 8px 10px;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: var(--panel-2);
  text-align: left;
  cursor: pointer;
  transition: border-color var(--d-1) var(--e-out), background var(--d-1) var(--e-out);
}

.pending:hover {
  border-color: var(--brand-line);
  background: var(--brand-tint);
}

.pending.zero {
  opacity: 0.55;
}

.pending.active {
  border-color: var(--brand-line);
  background: var(--brand-tint);
  box-shadow: inset 0 0 0 1px var(--brand-line);
}

.todo-banner {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 10px;
  padding: 8px 10px;
  border: 1px solid var(--brand-line);
  border-radius: 6px;
  background: var(--brand-tint);
  font-size: 11.5px;
}

.todo-banner span {
  margin-right: auto;
}

.pending-value {
  font-size: 18px;
  font-weight: 700;
  line-height: 1.2;
}

.pending-label {
  color: var(--muted);
  font-size: 11px;
}

.columns {
  display: grid;
  grid-template-columns: minmax(0, 1.55fr) minmax(0, 1fr);
  gap: 10px;
}

.side {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.timeline {
  display: flex;
  flex-direction: column;
}

.timeline-row {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 7px 0;
  border-bottom: 1px dashed var(--line-2);
}

.timeline-row:last-child {
  border-bottom: 0;
}

.time {
  width: 46px;
  color: var(--brand);
  font-size: 12px;
  font-weight: 600;
}

.info {
  flex: 1;
  min-width: 0;
}

.name {
  overflow: hidden;
  font-size: 12.5px;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.room {
  margin-left: 6px;
  color: var(--muted);
  font-size: 11px;
  font-weight: 400;
}

.badge-soon {
  padding: 1px 6px;
  border-radius: 99px;
  background: var(--panel-2);
  color: var(--muted);
  font-size: 10px;
}

.ai-text {
  margin: 0 0 8px;
  color: var(--muted);
  font-size: 11.5px;
  line-height: 1.7;
}

.ai-button {
  width: 100%;
}

.quick {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.tips {
  margin: 0;
  padding-left: 16px;
  color: var(--ink-2);
  font-size: 11.5px;
  line-height: 1.9;
}

@media (max-width: 1160px) {
  .columns {
    grid-template-columns: 1fr;
  }

  .pending-row {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
}
</style>
