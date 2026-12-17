<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage, ElMessageBox } from 'element-plus';
import { Refresh, Search } from '@element-plus/icons-vue';
import CheckinDesk from '@/components/CheckinDesk.vue';
import AddonOrderPanel from '@/components/AddonOrderPanel.vue';
import GroupBattlePanel from '@/components/GroupBattlePanel.vue';
import StatusPill from '@/components/StatusPill.vue';
import { offersApi, type DailyOfferCandidate } from '@/api/ops';
import { cashierApi } from '@/api/cashier';
import { ordersApi, type OrderDetailResult } from '@/api/orders';
import { slotsApi } from '@/api/slots';
import { shopsApi } from '@/api/shops';
import { useShopStore } from '@/stores/shop';
import { useAuthStore } from '@/stores/auth';
import { FEATURES } from '@/utils/features';
import type { Order, Slot, Theme } from '@/types/domain';
import {
  addDaysStr,
  CHANNEL_LABELS,
  dayLabel,
  dateTime,
  money,
  timeOf,
  todayStr,
} from '@/utils/format';

const shopStore = useShopStore();
const auth = useAuthStore();
const route = useRoute();
const router = useRouter();

/** B2.7-1 到店加购：前台/店长可开单、收款、标记服务（后端同样校验） */
const canManageAddon = computed(() => {
  const roles = auth.user?.roles ?? [];
  return roles.includes('SHOP_MANAGER') || roles.includes('FRONT_DESK');
});

async function reloadDetail(): Promise<void> {
  if (!detail.value) return;
  detail.value = await ordersApi.detail(detail.value.order.id);
}

type ViewTab = 'pool' | 'group' | 'checkin';

const viewTab = ref<ViewTab>(
  route.query.view === 'group' ? 'group' : normalizeTab(route.query.tab),
);
const search = ref('');
const searchRef = ref<HTMLInputElement | null>(null);
const badges = reactive({ pool: 0, group: 0, checkin: 0 });

function normalizeTab(value: unknown): ViewTab {
  return value === 'group' || value === 'checkin' ? value : 'pool';
}

function setViewTab(tab: ViewTab): void {
  viewTab.value = tab;
  const query = { ...route.query };
  if (tab === 'pool') {
    delete query.tab;
  } else {
    query.tab = tab;
  }
  void router.replace({ name: 'orders', query });
}

const tabs = [
  { key: 'ALL', label: '全部', status: '' },
  { key: 'PENDING_PAY', label: '待支付', status: 'PENDING_PAY' },
  { key: 'PENDING_GROUP', label: '待成局', status: 'PENDING_GROUP' },
  { key: 'CONFIRMED', label: '已成局', status: 'CONFIRMED,CHECKED_IN' },
  { key: 'REFUND', label: '退款', status: 'REFUNDING,REFUNDED,CANCELLED' },
];

const activeTab = ref(route.query.refund === 'pending' ? 'REFUND' : 'ALL');
/** 退款筛选（R5）：默认待处理 = 退款中 + 退款失败；已退款单独切换，不重复计 */
const refundMode = ref<'pending' | 'refunded'>('pending');
const filters = reactive({
  date: route.query.refund === 'pending' ? '' : todayStr(),
  channel: '',
  themeId: '',
});
const orders = ref<Order[]>([]);
const themes = ref<Theme[]>([]);
const loading = ref(false);
const total = ref(0);
const page = ref(1);
const pageSize = ref(20);

const drawerOpen = ref(false);
const detail = ref<OrderDetailResult | null>(null);
const revealedPhone = ref('');

const rescheduleOpen = ref(false);
const rescheduleTarget = ref('');
const targetSlots = ref<Slot[]>([]);
const rescheduleDate = ref(todayStr());

/** C-01 登记收款（定金/尾款/补差） */
const paymentOpen = ref(false);
const paymentOrder = ref<Order | null>(null);
const paymentSubmitting = ref(false);
const paymentKey = ref('');
const paymentForm = reactive({
  payType: 'FULL' as 'DEPOSIT' | 'FULL' | 'EXTRA',
  payMethod: 'CASH',
  amountYuan: 0,
  collectedNote: '',
});
const paymentRemaining = computed(() => {
  const order = paymentOrder.value;
  if (!order) return 0;
  return Math.max(0, Number(order.totalAmount ?? 0) - Number(order.paidAmount ?? 0));
});

function openPayment(order: Order): void {
  paymentOrder.value = order;
  paymentForm.payType = Number(order.paidAmount ?? 0) > 0 ? 'EXTRA' : 'FULL';
  paymentForm.payMethod = 'CASH';
  paymentForm.amountYuan = Number(
    (Math.max(0, Number(order.totalAmount ?? 0) - Number(order.paidAmount ?? 0)) / 100).toFixed(2),
  );
  paymentForm.collectedNote = '';
  paymentKey.value = `pay-${order.id}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  paymentOpen.value = true;
}

async function submitPayment(): Promise<void> {
  const order = paymentOrder.value;
  if (!order) return;
  const amount = Math.round((Number(paymentForm.amountYuan) || 0) * 100);
  if (amount <= 0) {
    ElMessage.warning('请填写收款金额');
    return;
  }
  if (amount > paymentRemaining.value) {
    ElMessage.warning('收款金额超过应收，请核对后再提交');
    return;
  }
  paymentSubmitting.value = true;
  try {
    await cashierApi.registerPayment(
      order.id,
      {
        payType: paymentForm.payType,
        payMethod: paymentForm.payMethod,
        amount,
        collectedNote: paymentForm.collectedNote.trim() || undefined,
      },
      paymentKey.value,
    );
    ElMessage.success('收款已登记');
    paymentOpen.value = false;
    detail.value = await ordersApi.detail(order.id);
    await load();
  } catch (err) {
    ElMessage.error((err as Error).message);
  } finally {
    paymentSubmitting.value = false;
  }
}

const currentStatus = computed(() => {
  // 退款 tab 用 refund 参数筛选（主状态仍可能是 CONFIRMED），不叠加主状态
  if (activeTab.value === 'REFUND') {
    return '';
  }
  return tabs.find((tab) => tab.key === activeTab.value)?.status ?? '';
});

const visibleOrders = computed(() => {
  const keyword = search.value.trim().toLowerCase();
  if (!keyword) {
    return orders.value;
  }
  return orders.value.filter(
    (order) =>
      order.orderNo.toLowerCase().includes(keyword) ||
      order.contactName.includes(keyword) ||
      (order.contactPhoneMasked ?? order.contactPhone ?? '').includes(keyword),
  );
});

async function loadBadges(): Promise<void> {
  const shopId = shopStore.activeShopId;
  if (!shopId) return;
  try {
    const [slotResult, confirmed] = await Promise.all([
      slotsApi.list(shopId, { from: todayStr(), to: todayStr() }),
      ordersApi.list({
        shopId,
        date: todayStr(),
        status: 'CONFIRMED',
        page: 1,
        pageSize: 1,
      }),
    ]);
    badges.checkin = confirmed.total;
    badges.group = slotResult.list.filter((slot) => {
      if (slot.saleMode === 'PACKAGE') return false;
      if (!['LOCKED', 'PUBLISHED'].includes(slot.status)) return false;
      const diff = Math.max(0, Number(slot.minPlayers ?? 0) - Number(slot.soldSeats ?? 0));
      const overdue =
        Boolean(slot.groupDeadline) &&
        new Date(String(slot.groupDeadline)).getTime() <= Date.now();
      return overdue || diff <= 2;
    }).length;
  } catch {
    // 角标失败不阻断主流程
  }
}

function isTypingTarget(target: EventTarget | null): boolean {
  const element = target as HTMLElement | null;
  if (!element) return false;
  return (
    ['INPUT', 'TEXTAREA', 'SELECT'].includes(element.tagName) ||
    Boolean(element.isContentEditable)
  );
}

function onKeydown(event: KeyboardEvent): void {
  if (event.metaKey || event.ctrlKey || event.altKey) return;
  if (event.key.toLowerCase() === 'k' && !isTypingTarget(event.target)) {
    event.preventDefault();
    setViewTab('checkin');
    return;
  }
  if (event.key === 'Escape') {
    if (isTypingTarget(event.target)) {
      (event.target as HTMLElement).blur();
      return;
    }
    if (viewTab.value !== 'pool') {
      setViewTab('pool');
    }
    return;
  }
  if (event.key === '/' && !isTypingTarget(event.target)) {
    event.preventDefault();
    setViewTab('pool');
    void nextTick(() => searchRef.value?.focus());
  }
}

async function load(): Promise<void> {
  const shopId = shopStore.activeShopId;
  if (!shopId) {
    return;
  }
  loading.value = true;
  try {
    const result = await ordersApi.list({
      shopId,
      status: currentStatus.value || undefined,
      date: filters.date || undefined,
      channel: filters.channel || undefined,
      themeId: filters.themeId || undefined,
      refund: activeTab.value === 'REFUND' ? refundMode.value : undefined,
      page: page.value,
      pageSize: pageSize.value,
    });
    orders.value = result.list;
    total.value = result.total;
    badges.pool = result.total;
  } finally {
    loading.value = false;
  }
}

async function openDetail(orderId: string): Promise<void> {
  drawerOpen.value = true;
  revealedPhone.value = '';
  detail.value = await ordersApi.detail(orderId);
}

/** 前台查看完整手机号：默认脱敏，查看明文需二次确认并写审计（D-06） */
async function revealPhone(): Promise<void> {
  if (!detail.value) {
    return;
  }
  let reason = '';
  try {
    const result = await ElMessageBox.prompt('查看完整手机号会记录审计，请填写用途', '查看完整手机号', {
      confirmButtonText: '确认查看',
      cancelButtonText: '取消',
      inputPlaceholder: '例如：当场核销联系玩家',
      inputValidator: (value: string) => (value?.trim() ? true : '请填写用途'),
    });
    reason = result.value ?? '';
  } catch {
    return;
  }
  const result = await ordersApi.revealPhone(detail.value.order.id, reason.trim());
  revealedPhone.value = result.contactPhone;
  ElMessage.success('已记录审计，60 秒内可查看');
}

async function doCheckin(order: Order): Promise<void> {
  try {
    await ordersApi.checkin(order.id);
    ElMessage.success('核销成功');
    await load();
  } catch {
    try {
      await ElMessageBox.confirm('当前不在核销时间窗，是否由前台手动核销？', '手动核销', {
        confirmButtonText: '手动核销',
        cancelButtonText: '取消',
        type: 'warning',
      });
    } catch {
      return;
    }
    await ordersApi.checkin(order.id, true);
    ElMessage.success('已手动核销');
    await load();
  }
}

async function doCancel(order: Order): Promise<void> {
  const { value } = await ElMessageBox.prompt('请输入取消原因', '取消订单', {
    inputValue: '玩家电话取消',
    confirmButtonText: '确认取消',
    cancelButtonText: '返回',
  });
  const result = await ordersApi.cancel(order.id, value);
  ElMessage.success(
    result.order.status === 'REFUNDING' ? '已取消，进入退款流程' : '订单已取消',
  );
  await load();
  if (drawerOpen.value) {
    detail.value = result;
  }
}

async function doRefund(order: Order): Promise<void> {
  await ElMessageBox.confirm(
    `确认退款 ${money((order.paidAmount ?? 0) - (order.refundedAmount ?? 0))}？V1 为模拟退款（线下原路退回）。`,
    '确认退款',
    { confirmButtonText: '确认退款', cancelButtonText: '返回', type: 'warning' },
  );
  const result = await ordersApi.refund(order.id, undefined, '门店退款');
  ElMessage.success('退款已完成（模拟）');
  await load();
  if (drawerOpen.value) {
    detail.value = result;
  }
}

async function openReschedule(order: Order): Promise<void> {
  rescheduleDate.value = order.slotStartAt.slice(0, 10);
  rescheduleTarget.value = '';
  rescheduleOpen.value = true;
  await loadTargets(order);
}

async function loadTargets(order: Order): Promise<void> {
  const shopId = shopStore.activeShopId;
  const result = await slotsApi.list(shopId, {
    from: rescheduleDate.value,
    to: rescheduleDate.value,
  });
  targetSlots.value = result.list.filter(
    (slot) =>
      slot.id !== order.slotId &&
      ['PUBLISHED', 'LOCKED'].includes(slot.status) &&
      slot.remainingSeats >= order.seats,
  );
}

async function submitReschedule(): Promise<void> {
  const order = detail.value?.order;
  if (!order || !rescheduleTarget.value) {
    ElMessage.warning('请选择目标场次');
    return;
  }
  await ordersApi.reschedule(order.id, rescheduleTarget.value, '玩家改签');
  ElMessage.success('改签成功，请提醒玩家支付新订单定金');
  rescheduleOpen.value = false;
  drawerOpen.value = false;
  await load();
}

async function forceConfirm(order: Order): Promise<void> {
  const { value } = await ElMessageBox.prompt('还差 1 人，确认放行？请填写原因', '手动放行', {
    inputValue: '差 1 人，店长放行',
    confirmButtonText: '放行成局',
    cancelButtonText: '返回',
  });
  await slotsApi.forceConfirm(order.slotId, value);
  ElMessage.success('已放行成局');
  await load();
  if (drawerOpen.value) {
    detail.value = await ordersApi.detail(order.id);
  }
}

async function dissolve(order: Order): Promise<void> {
  await ElMessageBox.confirm('解散后将为已付款玩家发起退款，确认解散？', '解散拼场', {
    confirmButtonText: '解散并退款',
    cancelButtonText: '返回',
    type: 'warning',
  });
  await slotsApi.dissolve(order.slotId, '拼场未成局，门店解散');
  ElMessage.success('已解散，退款待处理');
  await load();
  if (drawerOpen.value) {
    detail.value = await ordersApi.detail(order.id);
  }
}

// ---------------- 今日可约池（PS-30） ----------------
const offerOpen = ref(false);
const offerDate = ref(todayStr());
const offerLoading = ref(false);
const offerOnlyJoinable = ref(true);
const candidates = ref<DailyOfferCandidate[]>([]);
const offerDates = computed(() =>
  [0, 1, 2].map((offset) => {
    const date = addDaysStr(todayStr(), offset);
    return { date, label: offset === 0 ? '今天' : offset === 1 ? '明天' : '后天', sub: dayLabel(date) };
  }),
);
const visibleCandidates = computed(() =>
  candidates.value.filter((item) => !offerOnlyJoinable.value || item.canJoin),
);
const offerStats = computed(() => ({
  joinable: candidates.value.filter((item) => item.canJoin).length,
  published: candidates.value.filter((item) => item.offerStatus === 'PUBLISHED').length,
}));
/** B2-4 服务端开关与最低价保护：关闭时按钮禁用，特价不得低于原价 × 比例 */
const offerSettings = ref<{
  enabled: boolean;
  promoMinPriceRatio: number;
  notifyDailyLimit: number;
} | null>(null);

async function loadOfferSettings(): Promise<void> {
  const shopId = shopStore.activeShopId;
  if (!shopId) {
    return;
  }
  try {
    offerSettings.value = await offersApi.settings(shopId);
  } catch {
    offerSettings.value = null;
  }
}

async function loadCandidates(): Promise<void> {
  const shopId = shopStore.activeShopId;
  if (!shopId) {
    return;
  }
  offerLoading.value = true;
  try {
    candidates.value = await offersApi.candidates(shopId, offerDate.value);
  } finally {
    offerLoading.value = false;
  }
}

async function openOffers(): Promise<void> {
  offerOpen.value = true;
  await Promise.all([loadOfferSettings(), loadCandidates()]);
}

function onOpenSettings(): void {
  offerOpen.value = false;
  void router.push({ name: 'settings' });
}

async function joinOffer(item: DailyOfferCandidate): Promise<void> {
  const shopId = shopStore.activeShopId;
  if (!shopId) {
    return;
  }
  let input: string;
  try {
    const { value } = await ElMessageBox.prompt(
      `原价 ${money(item.originalPriceFen)}，请输入特价（元），不高于原价`,
      item.offerStatus === 'PUBLISHED' ? '调整特价' : '加入今日可约',
      {
        inputValue: String(Math.round((item.promoPriceFen || item.originalPriceFen) / 100)),
        confirmButtonText: '下一步',
        cancelButtonText: '取消',
      },
    );
    input = String(value ?? '').trim();
  } catch {
    return;
  }
  const yuan = Number(input);
  if (!Number.isFinite(yuan) || yuan <= 0) {
    ElMessage.warning('请输入有效的特价金额');
    return;
  }
  const promoPriceFen = Math.round(yuan * 100);
  if (promoPriceFen > item.originalPriceFen) {
    ElMessage.warning('特价不能高于原价');
    return;
  }
  const ratio = offerSettings.value?.promoMinPriceRatio ?? 0;
  if (ratio > 0 && promoPriceFen < Math.ceil(item.originalPriceFen * ratio)) {
    ElMessage.warning(
      `特价不能低于原价的 ${Math.round(ratio * 100)}%（最低 ${money(Math.ceil(item.originalPriceFen * ratio))}）`,
    );
    return;
  }
  try {
    await ElMessageBox.confirm(
      `特价 ${money(promoPriceFen)}（原价 ${money(item.originalPriceFen)}）将立即对小程序玩家可见，确认放出？`,
      '二次确认',
      { type: 'warning', confirmButtonText: '确认放出', cancelButtonText: '再想想' },
    );
  } catch {
    return;
  }
  await offersApi.publish(shopId, {
    slotId: item.slotId,
    offerDate: offerDate.value,
    promoPriceFen,
  });
  ElMessage.success('已加入今日可约，玩家端刷新后可见');
  await loadCandidates();
}

async function offlineOffer(item: DailyOfferCandidate): Promise<void> {
  const shopId = shopStore.activeShopId;
  if (!shopId || !item.offerId) {
    return;
  }
  try {
    await ElMessageBox.confirm('下线后玩家端不再展示该场次，确认？', '下线今日可约', {
      confirmButtonText: '确认下线',
      cancelButtonText: '取消',
    });
  } catch {
    return;
  }
  await offersApi.offline(shopId, item.offerId);
  ElMessage.success('已下线');
  await loadCandidates();
}

async function notifyOffer(item: DailyOfferCandidate): Promise<void> {
  const shopId = shopStore.activeShopId;
  if (!shopId || !item.offerId) {
    return;
  }
  const result = await offersApi.notify(shopId, item.offerId);
  ElMessage.success('已记录本次通知');
  if (result.notice) {
    ElMessage.info(result.notice);
  }
  await loadCandidates();
}

onMounted(async () => {
  await shopStore.ensureLoaded();
  const shopId = shopStore.activeShopId;
  if (shopId) {
    themes.value = await shopsApi.themes(shopId);
  }
  await load();
  await loadBadges();
  if (route.query.panel === 'daily') {
    await openOffers();
  }
  window.addEventListener('keydown', onKeydown);
});

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown);
});

watch(
  () => route.query.tab,
  (value) => {
    viewTab.value = normalizeTab(value);
  },
);

watch(
  () => route.query.view,
  (value) => {
    if (value === 'group') {
      viewTab.value = 'group';
    }
  },
);

watch(refundMode, () => {
  page.value = 1;
  void load();
});

watch([activeTab, () => filters.date, () => filters.channel, () => filters.themeId], () => {
  page.value = 1;
  void load();
});

watch(page, load);
</script>

<template>
  <div class="page">
    <div class="page-head">
      <div>
        <div class="page-title">订单</div>
        <div class="page-sub">订单池、拼场作战与现场核销</div>
      </div>
      <div v-if="viewTab === 'pool'" class="toolbar">
        <el-input
          ref="searchRef"
          v-model="search"
          placeholder="搜索订单号 / 联系人（/）"
          clearable
          style="width: 200px"
        >
          <template #prefix><el-icon><Search /></el-icon></template>
        </el-input>
        <el-date-picker v-model="filters.date" type="date" value-format="YYYY-MM-DD" style="width: 140px" />
        <el-select v-model="filters.themeId" placeholder="全部主题" clearable style="width: 130px">
          <el-option v-for="theme in themes" :key="theme.id" :label="theme.name" :value="theme.id" />
        </el-select>
        <el-select v-model="filters.channel" placeholder="全部渠道" clearable style="width: 120px">
          <el-option
            v-for="(label, key) in CHANNEL_LABELS"
            :key="key"
            :label="label"
            :value="key"
          />
        </el-select>
        <el-button :loading="loading" @click="load"><el-icon><Refresh /></el-icon></el-button>
        <el-button v-if="FEATURES.dailyOffers" type="primary" plain @click="openOffers">今日可约</el-button>
        <el-button plain @click="router.push({ name: 'refunds' })">退款队列</el-button>
      </div>
    </div>

    <div class="subnav" role="tablist">
      <button
        type="button"
        role="tab"
        :aria-selected="viewTab === 'pool'"
        :class="{ on: viewTab === 'pool' }"
        @click="setViewTab('pool')"
      >
        订单池 <span class="badge mono">{{ badges.pool }}</span>
      </button>
      <button
        type="button"
        role="tab"
        :aria-selected="viewTab === 'group'"
        :class="{ on: viewTab === 'group' }"
        @click="setViewTab('group')"
      >
        拼场作战 <span class="badge mono">{{ badges.group }}</span>
      </button>
      <button
        type="button"
        role="tab"
        :aria-selected="viewTab === 'checkin'"
        :class="{ on: viewTab === 'checkin' }"
        @click="setViewTab('checkin')"
      >
        核销台 <span class="badge mono">{{ badges.checkin }}</span>
      </button>
    </div>

    <div v-if="viewTab === 'pool'" class="card">
      <el-tabs v-model="activeTab" class="tabs">
        <el-tab-pane v-for="tab in tabs" :key="tab.key" :label="tab.label" :name="tab.key" />
      </el-tabs>

      <div v-if="activeTab === 'REFUND'" class="refund-bar">
        <el-radio-group v-model="refundMode" size="small">
          <el-radio-button value="pending">待处理</el-radio-button>
          <el-radio-button value="refunded">已退款</el-radio-button>
        </el-radio-group>
        <span class="small muted">待处理 = 退款中 + 退款失败；已退款不重复计</span>
      </div>

      <el-table :data="visibleOrders" v-loading="loading" size="small" empty-text="当前筛选下暂无订单">
        <el-table-column label="订单 / 联系人" min-width="170">
          <template #default="{ row }">
            <div class="strong">{{ row.orderNo }}</div>
            <div class="small muted">{{ row.contactName }} · {{ row.contactPhone }}</div>
          </template>
        </el-table-column>
        <el-table-column label="场次" min-width="190">
          <template #default="{ row }">
            <div>{{ row.themeName }} · {{ row.roomName }}</div>
            <div class="small muted">{{ dateTime(row.slotStartAt) }}</div>
          </template>
        </el-table-column>
        <el-table-column label="模式 / 人数" width="106">
          <template #default="{ row }">
            <div>{{ row.mode === 'PACKAGE' ? '包场' : '拼场' }}</div>
            <div class="small muted">{{ row.seats }} 人 · {{ CHANNEL_LABELS[row.channel] ?? row.channel }}</div>
          </template>
        </el-table-column>
        <el-table-column label="金额" width="132">
          <template #default="{ row }">
            <div>{{ money(row.totalAmount) }}</div>
            <div class="small muted">已付 {{ money(row.paidAmount) }}</div>
          </template>
        </el-table-column>
        <el-table-column label="状态" width="118">
          <template #default="{ row }">
            <StatusPill kind="order" :status="row.status" size="sm" />
            <el-tag
              v-if="row.status === 'CONFIRMED' && row.refundStatus === 'FAILED'"
              size="small"
              type="danger"
              effect="plain"
              class="refund-fail"
            >
              退款失败
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column label="操作" width="216" fixed="right">
          <template #default="{ row }">
            <el-button size="small" text type="primary" @click="openDetail(row.id)">详情</el-button>
            <el-button
              v-if="row.status === 'CONFIRMED'"
              size="small"
              text
              type="success"
              @click="doCheckin(row as Order)"
            >
              核销
            </el-button>
            <el-button
              v-if="row.status === 'PENDING_GROUP'"
              size="small"
              text
              type="warning"
              @click="forceConfirm(row as Order)"
            >
              放行
            </el-button>
            <el-button
              v-if="['PENDING_PAY', 'PENDING_GROUP', 'CONFIRMED'].includes(row.status)"
              size="small"
              text
              @click="doCancel(row as Order)"
            >
              取消
            </el-button>
            <el-button
              v-if="['REFUNDING', 'CANCELLED'].includes(row.status) && (row.paidAmount ?? 0) > (row.refundedAmount ?? 0)"
              size="small"
              text
              type="danger"
              @click="doRefund(row as Order)"
            >
              退款
            </el-button>
          </template>
        </el-table-column>
      </el-table>

      <div class="pager">
        <el-pagination
          v-model:current-page="page"
          :page-size="pageSize"
          :total="total"
          layout="total, prev, pager, next"
          small
        />
      </div>
    </div>

    <GroupBattlePanel v-else-if="viewTab === 'group'" @changed="loadBadges" />

    <CheckinDesk v-else variant="desktop" />

    <el-drawer v-model="drawerOpen" size="560px" :with-header="false" destroy-on-close class="order-detail-drawer">
      <div v-if="detail" class="detail">
        <div class="detail-head">
          <div>
            <div class="detail-title">{{ detail.order.orderNo }}</div>
            <div class="small muted">
              {{ detail.order.themeName }} · {{ detail.order.roomName }} ·
              {{ dateTime(detail.order.slotStartAt) }}
            </div>
          </div>
          <StatusPill kind="order" :status="detail.order.status" />
          <el-tag
            v-if="detail.order.status === 'CONFIRMED' && detail.order.refundStatus === 'FAILED'"
            size="small"
            type="danger"
            effect="plain"
          >
            退款失败
          </el-tag>
        </div>
        <div class="grid">
          <div><span class="muted">模式</span>{{ detail.order.mode === 'PACKAGE' ? '包场' : '拼场' }}</div>
          <div><span class="muted">人数</span>{{ detail.order.seats }} 人</div>
          <div><span class="muted">总额</span>{{ money(detail.order.totalAmount) }}</div>
          <div><span class="muted">定金</span>{{ money(detail.order.depositAmount) }}</div>
          <div><span class="muted">已付</span>{{ money(detail.order.paidAmount) }}</div>
          <div><span class="muted">已退</span>{{ money(detail.order.refundedAmount) }}</div>
          <div><span class="muted">渠道</span>{{ CHANNEL_LABELS[detail.order.channel] ?? detail.order.channel }}</div>
          <div>
            <span class="muted">联系手机</span>
            {{ revealedPhone || detail.order.contactPhone || detail.order.contactPhoneMasked }}
            <el-button
              v-if="detail.order.canRevealPhone && !revealedPhone"
              link
              type="primary"
              size="small"
              @click="revealPhone"
            >
              查看明文
            </el-button>
            <span v-if="revealedPhone" class="small muted">（查看已写审计）</span>
          </div>
          <div><span class="muted">拼场截止</span>{{ timeOf(detail.order.groupDeadline) }}</div>
        </div>

        <div class="actions">
          <el-button
            v-if="detail.order.status === 'CONFIRMED'"
            type="success"
            size="small"
            @click="doCheckin(detail.order)"
          >
            核销
          </el-button>
          <el-button
            v-if="['CONFIRMED', 'PENDING_GROUP'].includes(detail.order.status)"
            size="small"
            @click="openReschedule(detail.order)"
          >
            改签
          </el-button>
          <el-button
            v-if="detail.order.status === 'PENDING_GROUP'"
            size="small"
            type="warning"
            plain
            @click="forceConfirm(detail.order)"
          >
            放行成局
          </el-button>
          <el-button
            v-if="['PENDING_PAY', 'PENDING_GROUP', 'CONFIRMED'].includes(detail.order.status)"
            size="small"
            @click="doCancel(detail.order)"
          >
            取消
          </el-button>
          <el-button
            v-if="
              ['PENDING_PAY', 'PENDING_GROUP', 'CONFIRMED'].includes(detail.order.status) &&
              Number(detail.order.paidAmount ?? 0) < Number(detail.order.totalAmount ?? 0)
            "
            size="small"
            type="primary"
            plain
            @click="openPayment(detail.order)"
          >
            登记收款
          </el-button>
          <el-button
            v-if="(detail.order.paidAmount ?? 0) > (detail.order.refundedAmount ?? 0)"
            size="small"
            type="danger"
            plain
            @click="doRefund(detail.order)"
          >
            退款
          </el-button>
          <el-button
            v-if="detail.order.status === 'PENDING_GROUP'"
            size="small"
            text
            @click="dissolve(detail.order)"
          >
            解散拼场
          </el-button>
        </div>

        <div class="section">参与人</div>
        <div v-for="person in detail.participants" :key="person.id" class="row-item">
          <span>{{ person.name }} <span class="small muted">{{ person.phoneMasked ?? '' }}</span></span>
          <span class="small muted">{{ person.isLead ? '主联系人' : '同行' }}</span>
        </div>

        <div class="section">支付 / 退款</div>
        <div v-if="!detail.payments.length && !detail.refunds.length" class="empty">暂无支付记录</div>
        <div v-for="pay in detail.payments" :key="`pay-${pay.id}`" class="row-item">
          <span>
            {{ pay.outTradeNo }}
            <span v-if="pay.collectedNote" class="small muted">· {{ pay.collectedNote }}</span>
          </span>
          <span class="small">
            {{ money(Number(pay.amount)) }} · {{ pay.status }}
            <span v-if="pay.provider" class="muted">· {{ pay.provider }}</span>
          </span>
        </div>
        <div v-for="refund in detail.refunds" :key="`refund-${refund.id}`" class="row-item">
          <span class="muted">退款 {{ refund.refundNo }}</span>
          <span class="small">{{ money(Number(refund.amount)) }} · {{ refund.status }}</span>
        </div>

        <AddonOrderPanel
          :order-id="detail.order.id"
          :can-manage="canManageAddon"
          @refresh="reloadDetail"
        />
      </div>
    </el-drawer>

    <el-dialog v-model="paymentOpen" title="登记收款" width="420px">
      <div v-if="paymentOrder" class="small muted mb">
        {{ paymentOrder.orderNo }} · 应收 {{ money(paymentRemaining) }} ·
        已付 {{ money(paymentOrder.paidAmount) }}
      </div>
      <el-form label-width="76px" size="small">
        <el-form-item label="收款类型">
          <el-select v-model="paymentForm.payType">
            <el-option label="定金" value="DEPOSIT" />
            <el-option label="全款" value="FULL" />
            <el-option label="补差" value="EXTRA" />
          </el-select>
        </el-form-item>
        <el-form-item label="收款方式">
          <el-select v-model="paymentForm.payMethod">
            <el-option label="现金" value="CASH" />
            <el-option label="线下转账" value="TRANSFER" />
            <el-option label="团购券" value="GROUPON" />
            <el-option label="其他" value="OTHER" />
            <el-option label="微信" value="WECHAT" />
          </el-select>
        </el-form-item>
        <el-form-item label="收款金额">
          <el-input-number
            v-model="paymentForm.amountYuan"
            :min="0"
            :precision="2"
            :step="1"
            controls-position="right"
            style="width: 100%"
          />
        </el-form-item>
        <el-form-item label="备注">
          <el-input v-model="paymentForm.collectedNote" maxlength="100" placeholder="券号 / 转账流水（选填）" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="paymentOpen = false">取消</el-button>
        <el-button type="primary" :loading="paymentSubmitting" @click="submitPayment">确认收款</el-button>
      </template>
    </el-dialog>

    <el-dialog v-model="rescheduleOpen" title="订单改签" width="420px">
      <div class="small muted mb">仅可改签 1 次，且需在开场前 4 小时操作；新订单需重新支付定金，原支付原路退回。</div>
      <el-date-picker
        v-model="rescheduleDate"
        type="date"
        value-format="YYYY-MM-DD"
        style="width: 150px"
        @change="detail && loadTargets(detail.order)"
      />
      <el-select v-model="rescheduleTarget" placeholder="选择目标场次" style="width: 100%" class="mt">
        <el-option
          v-for="slot in targetSlots"
          :key="slot.id"
          :label="`${slot.themeName} · ${timeOf(slot.startAt)} · 余 ${slot.remainingSeats}`"
          :value="slot.id"
        />
      </el-select>
      <template #footer>
        <el-button @click="rescheduleOpen = false">取消</el-button>
        <el-button type="primary" @click="submitReschedule">确认改签</el-button>
      </template>
    </el-dialog>

    <!-- 今日可约池：放量与特价（PS-30） -->
    <el-drawer v-model="offerOpen" size="820px" title="今日可约池" destroy-on-close>
      <div class="small muted">
        只放未成局、有余位、未过截止的场次；特价不高于原价，放出后立即对小程序玩家可见。
      </div>
      <div v-if="offerSettings && !offerSettings.enabled" class="offer-bar offer-off">
        <span class="strong">今日可约已在门店设置中关闭</span>
        <span class="small muted">玩家端三处入口同时隐藏；开启后才能放量与推送。</span>
        <div class="grow" />
        <el-button size="small" @click="onOpenSettings">去设置</el-button>
      </div>
      <div class="offer-bar">
        <el-radio-group v-model="offerDate" size="small" @change="loadCandidates">
          <el-radio-button v-for="item in offerDates" :key="item.date" :value="item.date">
            {{ item.label }} {{ item.sub }}
          </el-radio-button>
        </el-radio-group>
        <el-checkbox v-model="offerOnlyJoinable">只看可加入</el-checkbox>
        <div class="grow" />
        <span class="small muted">
          可加入 {{ offerStats.joinable }} · 已放出 {{ offerStats.published }}
        </span>
      </div>

      <el-table
        :data="visibleCandidates"
        v-loading="offerLoading"
        size="small"
        empty-text="当天暂无可放出的场次"
      >
        <el-table-column label="场次" min-width="180">
          <template #default="{ row }">
            <div class="strong">{{ timeOf(row.startAt) }} · {{ row.themeName }}</div>
            <div class="small muted">
              {{ row.roomName }} · {{ row.saleMode === 'PACKAGE' ? '包场' : '拼场' }}
            </div>
          </template>
        </el-table-column>
        <el-table-column label="余位" width="84">
          <template #default="{ row }">{{ row.remainingSeats }}/{{ row.maxPlayers }}</template>
        </el-table-column>
        <el-table-column label="价格" width="128">
          <template #default="{ row }">
            <div v-if="row.promoPriceFen < row.originalPriceFen">
              <span class="offer-price">{{ money(row.promoPriceFen) }}</span>
              <span class="small muted strike">{{ money(row.originalPriceFen) }}</span>
            </div>
            <div v-else>{{ money(row.originalPriceFen) }}</div>
          </template>
        </el-table-column>
        <el-table-column label="状态" width="128">
          <template #default="{ row }">
            <el-tag v-if="row.offerStatus === 'PUBLISHED'" size="small" type="success">已放出</el-tag>
            <el-tag v-else-if="row.offerStatus === 'OFFLINE'" size="small" type="info">已下线</el-tag>
            <el-tag v-else size="small" type="info">{{ row.joinReason }}</el-tag>
          </template>
        </el-table-column>
        <el-table-column label="曝光 / 点击 / 成交" width="126">
          <template #default="{ row }">
            <span class="small muted">
              {{ row.exposureCount }} / {{ row.clickCount }} / {{ row.orderCount }}
            </span>
          </template>
        </el-table-column>
        <el-table-column label="操作" width="180" fixed="right">
          <template #default="{ row }">
            <el-button
              v-if="row.canJoin"
              link
              type="primary"
              size="small"
              :disabled="offerSettings ? !offerSettings.enabled : false"
              @click="joinOffer(row as DailyOfferCandidate)"
            >
              {{ row.offerStatus === 'PUBLISHED' ? '改特价' : '加入' }}
            </el-button>
            <el-button
              v-if="row.offerId && row.offerStatus === 'PUBLISHED'"
              link
              type="danger"
              size="small"
              @click="offlineOffer(row as DailyOfferCandidate)"
            >
              下线
            </el-button>
            <el-button
              v-if="row.offerId && row.offerStatus === 'PUBLISHED'"
              link
              size="small"
              :disabled="Boolean(row.notifiedAt) || (offerSettings ? !offerSettings.enabled : false)"
              @click="notifyOffer(row as DailyOfferCandidate)"
            >
              通知老客
            </el-button>
          </template>
        </el-table-column>
      </el-table>
      <div class="hint-bar">
        通知为 mock：只记录通知时间与审计，频率上限
        {{ offerSettings?.notifyDailyLimit ?? 1 }} 次/天/店，超出返回 409；
        特价不得低于原价的
        {{ Math.round((offerSettings?.promoMinPriceRatio ?? 0.5) * 100) }}%（服务端校验并写审计）。
      </div>
    </el-drawer>
  </div>
</template>

<style scoped>
.tabs {
  margin-bottom: 2px;
}

.refund-bar {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-bottom: 8px;
}

.refund-fail {
  margin-left: 4px;
}

.subnav {
  position: sticky;
  top: 52px;
  z-index: 21;
  display: flex;
  gap: 4px;
  height: 40px;
  margin: -10px -2px 0;
  padding: 0 2px;
  background: var(--bg);
  border-bottom: 1px solid var(--line);
}

.subnav button {
  position: relative;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 40px;
  padding: 0 12px;
  border: 0;
  background: transparent;
  color: var(--muted);
  font-size: 12.5px;
  cursor: pointer;
}

.subnav button.on {
  color: var(--brand);
  font-weight: 600;
}

.subnav button.on::after {
  content: '';
  position: absolute;
  right: 8px;
  bottom: -1px;
  left: 8px;
  height: 2px;
  background: var(--brand);
}

.badge {
  display: inline-grid;
  place-items: center;
  min-width: 18px;
  height: 18px;
  padding: 0 5px;
  border-radius: 999px;
  background: var(--panel-2);
  color: var(--muted);
  font-size: 10px;
}

.subnav button.on .badge {
  background: var(--brand-tint);
  color: var(--brand);
}

.pager {
  display: flex;
  justify-content: flex-end;
  padding-top: 8px;
}

.detail {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 2px 4px 20px;
}

.detail-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}

.detail-title {
  font-size: 16px;
  font-weight: 700;
}

.grid {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 6px;
  padding: 8px 10px;
  border-radius: 8px;
  background: var(--panel-2);
  font-size: 11.5px;
}

.grid span.muted {
  display: block;
  font-size: 10.5px;
}

.actions {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.section {
  margin-top: 4px;
  padding-bottom: 4px;
  border-bottom: 1px solid var(--line-2);
  color: var(--muted);
  font-size: 11px;
}

.row-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 4px 0;
  font-size: 12px;
}

.mb {
  margin-bottom: 8px;
}

.mt {
  margin-top: 8px;
}

.offer-bar {
  display: flex;
  align-items: center;
  gap: 12px;
  margin: 12px 0;
}

.grow {
  flex: 1;
}

.offer-price {
  color: var(--amber, #d9b678);
  font-weight: 600;
}

.strike {
  margin-left: 6px;
  text-decoration: line-through;
}
</style>

<style>
/* 订单详情抽屉在窄屏（320/375）铺满视口，避免加购面板被 560px 固定宽度裁切 */
.order-detail-drawer {
  max-width: 100vw;
}
</style>
