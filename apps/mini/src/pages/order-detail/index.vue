<script setup lang="ts">
import { computed, ref } from 'vue';
import { onLoad, onShow } from '@dcloudio/uni-app';
import type { OrderAddonItem, OrderCharacterState, OrderDetail } from '@storyhouse/types';
import ReadonlyBanner from '@/components/ReadonlyBanner.vue';
import IxCountdown from '@/components/immersive/IxCountdown.vue';
import IxGrain from '@/components/immersive/IxGrain.vue';
import IxStamp from '@/components/immersive/IxStamp.vue';
import IxTicket from '@/components/immersive/IxTicket.vue';
import IxWaxSeal from '@/components/immersive/IxWaxSeal.vue';
import { api, ensureLogin } from '@/utils/api';
import { DEMO_MODE } from '@/utils/features';
import { dateLabel, money, timeOf } from '@/utils/format';
import { amountSummaryOf } from '@/utils/order-pricing';
import {
  ORDER_ACTIONS,
  orderStatusText,
  primaryActionOf,
  refundStatusText,
  secondaryActionsOf,
  type OrderAction,
} from '@/utils/order-status';

type StepState = 'done' | 'active' | 'todo' | 'danger';

interface Step {
  key: string;
  label: string;
  note?: string;
  state: StepState;
}

const orderId = ref('');
const detail = ref<OrderDetail | null>(null);
const loading = ref(true);
const error = ref('');
const submitting = ref(false);
/** 支付失败：底部主按钮上方 inline 红条，不再用 toast 盖住票根 */
const payError = ref('');
const motionOn = ref(uni.getStorageSync('sh_motion') !== 'off');
const rootClass = computed(() => (motionOn.value ? 'sh-page' : 'sh-page reduce-motion'));

/** C-11 再来一场：完成态推荐同店最近可约主题 */
interface ReorderCard {
  themeId: string;
  themeName: string;
  startAt: string;
  seatPrice: number;
  remainingSeats: number;
}
const reorders = ref<ReorderCard[]>([]);
const reorderLoading = ref(false);
const favorited = ref(false);

const order = computed(() => detail.value?.order ?? null);
const slot = computed(() => detail.value?.slot ?? null);
/** 拼场还差人数：票根存根与状态卡共用同一口径 */
const groupNeed = computed(() =>
  slot.value ? Math.max(0, slot.value.minPlayers - slot.value.soldSeats) : 0,
);
/** B2.6-2b：订单详情的「我的角色」，与「我的角色」页共用同一份 5 态数据 */
const characterState = ref<OrderCharacterState | null>(null);
/** P1 本场道具箱：核销后开箱，角色卡从 box 接口派生 */
const boxState = ref<{
  state: string;
  stateText: string;
  hint: string;
  opened: boolean;
} | null>(null);
const paid = computed(() =>
  (detail.value?.payments ?? []).find((item) => item.status === 'SUCCESS'),
);
const refund = computed(() => (detail.value?.refunds ?? [])[0]);

/** B2.7 订单加购项：B2.7-1 只读；B2.7-3 可在线预订（不预付，到店付款） */
const addons = ref<OrderAddonItem[]>([]);
const addonNotice = ref('');
const addonOnlineText = computed(() => (addons.value.length ? '到店加购' : ''));
interface ReserveOption {
  id: string;
  name: string;
  skuTypeLabel: string;
  price: number;
  depositAmount: number;
  durationMin: number;
  sizes: string[];
  remaining: number;
  soldOut: boolean;
  soldOutText?: string;
  suggestArriveAt: string | null;
  refundRuleText: string;
  blockedReason: string | null;
  onlineReservable: boolean;
  onlineBlockedReason: string | null;
}
const reserveOptions = ref<ReserveOption[]>([]);
const onlineReservable = ref(false);
const reserveBlockedReason = ref('');
const reserveOpen = ref(false);
const addonBusy = ref(false);
interface ReservePick {
  qty: number;
  size: string;
  note: string;
}
const reservePicks = ref<Record<string, ReservePick>>({});

async function loadAddons(): Promise<void> {
  if (!orderId.value) return;
  try {
    const res = await api.orderAddons(orderId.value);
    addons.value = res.data.addons ?? [];
    addonNotice.value = res.data.onlineNotice ?? res.data.notice ?? '';
    onlineReservable.value = res.data.onlinePurchasable === true;
    reserveBlockedReason.value = res.data.onlineReserveBlockedReason ?? '';
    reserveOptions.value = (res.data.skuOptions ?? []) as ReserveOption[];
    if (!onlineReservable.value) {
      reserveOpen.value = false;
    }
  } catch {
    // 加购为增强信息，失败不阻断订单详情
    addons.value = [];
  }
}

function reservePickOf(option: ReserveOption): ReservePick {
  if (!reservePicks.value[option.id]) {
    reservePicks.value[option.id] = { qty: 0, size: option.sizes?.[0] ?? '', note: '' };
  }
  return reservePicks.value[option.id];
}

function changeReserveQty(option: ReserveOption, delta: number): void {
  if (!option.onlineReservable) return;
  const pick = reservePickOf(option);
  const max = Math.max(1, Math.min(20, option.remaining));
  pick.qty = Math.min(max, Math.max(0, pick.qty + delta));
}

const reserveItems = computed(() =>
  reserveOptions.value
    .map((option) => ({ option, pick: reservePicks.value[option.id] }))
    .filter((item) => (item.pick?.qty ?? 0) > 0)
    .map((item) => ({
      skuId: item.option.id,
      qty: item.pick!.qty,
      size: item.pick!.size || undefined,
      note: item.pick!.note.trim() || undefined,
    })),
);

const reserveTotal = computed(() =>
  reserveOptions.value.reduce(
    (sum, option) => sum + (reservePicks.value[option.id]?.qty ?? 0) * option.price,
    0,
  ),
);

async function submitReserve(): Promise<void> {
  if (!order.value || addonBusy.value) return;
  if (!reserveItems.value.length) {
    uni.showToast({ title: '请选择要预订的加购项', icon: 'none' });
    return;
  }
  addonBusy.value = true;
  try {
    await api.reserveAddons(
      order.value.id,
      reserveItems.value,
      `mini-addon-${order.value.id}-${Date.now()}`,
    );
    reservePicks.value = {};
    reserveOpen.value = false;
    uni.showToast({ title: '预订成功，到店付款', icon: 'success' });
    await loadAddons();
  } catch (err) {
    uni.showToast({ title: (err as Error).message, icon: 'none' });
  } finally {
    addonBusy.value = false;
  }
}

async function cancelReservation(item: OrderAddonItem): Promise<void> {
  if (!order.value || addonBusy.value) return;
  uni.showModal({
    title: '取消预订',
    content: `取消「${item.skuName}」预订后名额立即释放，未付款不产生退款。确定取消吗？`,
    confirmText: '取消预订',
    cancelText: '保留',
    success: async (res) => {
      if (!res.confirm || !order.value) return;
      addonBusy.value = true;
      try {
        await api.cancelOrderAddon(order.value.id, item.id);
        uni.showToast({ title: '已取消预订', icon: 'success' });
        await loadAddons();
      } catch (err) {
        uni.showToast({ title: (err as Error).message, icon: 'none' });
      } finally {
        addonBusy.value = false;
      }
    },
  });
}

const statusTone = computed(() => {
  const status = order.value?.status;
  if (!status) return 'muted';
  if (['UPCOMING', 'ONGOING'].includes(status)) return 'confirmed';
  if (['TO_PAY', 'GROUPING'].includes(status)) return 'pending';
  if (status === 'FINISHED') return 'done';
  if (['MISSED', 'CLOSED'].includes(status)) return 'muted';
  return 'muted';
});

const statusHint = computed(() => {
  const status = order.value?.status;
  if (status === 'TO_PAY')
    return `请在 ${timeOf(order.value?.payExpireAt)} 前完成支付，超时自动释放名额`;
  if (status === 'GROUPING') {
    return groupNeed.value > 0 ? '名额已锁定，未成局将原路全额退款' : '人数已达标，等待门店确认成局';
  }
  if (status === 'ONGOING') return '已到店，演出进行中，祝你玩得尽兴';
  if (status === 'FINISHED') return '本场已结束，期待下一场';
  if (status === 'CLOSED') {
    const sub = order.value?.refundSubStatus;
    if (sub === 'REQUESTED') return '退款申请已提交，等待门店确认';
    if (sub === 'PENDING') return '订单已取消，退款处理中，预计 1-3 个工作日到账';
    if (sub === 'DONE') return '订单已取消，退款已完成，请留意原支付渠道';
    if (sub === 'FAILED') return '订单已取消，退款异常，门店会尽快联系你';
    if (sub === 'REJECTED') {
      return `申请未通过${refund.value?.rejectReason ? `：${refund.value.rejectReason}` : ''}，如有疑问请联系门店`;
    }
    return '订单已取消';
  }
  if (status === 'UPCOMING') {
    const sub = order.value?.refundSubStatus;
    if (sub === 'REQUESTED') return '退款申请已提交，门店确认后原路退回';
    if (sub === 'PENDING') return '退款处理中，门店确认后原路退回';
    if (sub === 'REJECTED') {
      return `申请未通过${refund.value?.rejectReason ? `：${refund.value.rejectReason}` : ''}，订单可正常到场`;
    }
    if (sub === 'FAILED') return '退款异常，门店会尽快联系你';
    if (order.value?.canRequestRefund === false) {
      return '退款申请已撤回，本单不可再次申请，如需帮助请联系门店';
    }
    return '请提前 15 分钟到店，出示核销码入场';
  }
  if (status === 'MISSED') return '本场未到场，名额已释放';
  return '';
});

const steps = computed<Step[]>(() => {
  const current = order.value;
  if (!current) return [];
  const list: Step[] = [
    { key: 'create', label: '提交订单', note: timeOf(current.createdAt), state: 'done' },
  ];
  const paidTime = paid.value?.paidAt ? timeOf(paid.value.paidAt) : '';
  const isPaid = ['GROUPING', 'UPCOMING', 'ONGOING', 'FINISHED', 'CLOSED'].includes(current.status);

  if (current.status === 'TO_PAY') {
    list.push({
      key: 'pay',
      label: '支付定金',
      note: `截止 ${timeOf(current.payExpireAt)}`,
      state: 'active',
    });
    list.push({ key: 'group', label: '等待成局', state: 'todo' });
    list.push({ key: 'arrive', label: '到店核销', state: 'todo' });
    return list;
  }

  if (isPaid) {
    list.push({ key: 'pay', label: '支付成功', note: paidTime, state: 'done' });
  }

  if (current.status === 'GROUPING') {
    list.push({
      key: 'group',
      label: '拼场中',
      note: groupNeed.value > 0 ? `截止 ${timeOf(current.groupDeadline)}` : '人数已达标',
      state: 'active',
    });
    list.push({ key: 'arrive', label: '成局后到店核销', state: 'todo' });
    return list;
  }

  if (current.status === 'CLOSED') {
    const sub = current.refundSubStatus;
    if (!sub || sub === 'NONE') {
      list.push({
        key: 'cancel',
        label: '订单已取消',
        note: current.cancelReason ?? '门店调整',
        state: 'danger',
      });
      return list;
    }
    list.push({
      key: 'refund',
      label: refundStatusText(sub),
      note: refund.value ? `${money(refund.value.amount)} · ${refund.value.reason}` : '原路退回',
      state: sub === 'DONE' ? 'done' : sub === 'FAILED' ? 'danger' : 'active',
    });
    return list;
  }

  if (current.status === 'MISSED') {
    list.push({ key: 'noshow', label: '未到场', note: '名额已释放', state: 'danger' });
    return list;
  }

  const checkedIn = current.status === 'ONGOING' || current.status === 'FINISHED';
  list.push({ key: 'group', label: '拼场成局', note: '已确认开场', state: 'done' });
  list.push({
    key: 'arrive',
    label: '到店核销',
    note: checkedIn ? '已核销' : '出示核销码入场',
    state: checkedIn ? 'done' : 'active',
  });
  if (current.status === 'FINISHED') {
    list.push({ key: 'done', label: '已完成', note: '感谢到场', state: 'done' });
  }
  return list;
});

/** 退款申请中/已退款：票根隐藏核销码，与列表口径一致 */
const refundLocked = computed(() =>
  ['REQUESTED', 'PENDING', 'DONE', 'FAILED'].includes(String(order.value?.refundSubStatus ?? '')),
);

/** 票根能否展示核销码（与模板口径一致） */
const codeVisible = computed(
  () =>
    Boolean(order.value?.checkinCode) &&
    !refundLocked.value &&
    ['UPCOMING', 'ONGOING', 'FINISHED'].includes(String(order.value?.status)),
);

/** 存根一句话：拼场「还差 N 人」只在这里出现一次 */
const stubHint = computed(() => {
  const current = order.value;
  if (!current) return '';
  switch (current.status) {
    case 'GROUPING':
      return groupNeed.value > 0
        ? `待成局 · 还差 ${groupNeed.value} 人 · 截止 ${timeOf(current.groupDeadline)}`
        : '人数已达标 · 待门店确认成局';
    case 'TO_PAY':
      return `待支付 · 截止 ${timeOf(current.payExpireAt)}`;
    case 'UPCOMING':
      return '开场前 15 分钟到店 · 出示核销码';
    case 'ONGOING':
      return '已核销 · 祝你玩得尽兴';
    case 'FINISHED':
      return '本场已结束 · 票根留作纪念';
    case 'MISSED':
      return '本场未到场';
    case 'CLOSED':
      return refund.value ? '订单已取消 · 退款进度见下方' : '订单已取消';
    default:
      return '';
  }
});

/** 开场前还要做：角色 / 路线 / 核销码，全部由现有字段推导 */
const showPrep = computed(() => ['UPCOMING', 'ONGOING'].includes(String(order.value?.status)));

const prepRole = computed(() => {
  const name = characterState.value?.character?.name;
  return name ? `${name} · 核销后发放` : '核销后发放';
});

const prepRoute = computed(() => {
  const shop = String(order.value?.shopName ?? '').trim();
  const room = String(order.value?.roomName ?? slot.value?.roomName ?? '').trim();
  if (shop) return room ? `${shop} · ${room}` : shop;
  return '到店出示核销码';
});

const prepCode = computed(() => {
  const code = String(order.value?.checkinCode ?? '');
  if (!codeVisible.value || !code) return '核销码在票根';
  return `${code.slice(0, 3)} ${code.slice(3)}`;
});

const primaryAction = computed<OrderAction>(() =>
  order.value ? primaryActionOf(order.value) : ORDER_ACTIONS.REBOOK,
);
const primaryLabel = computed(() => primaryAction.value.label);
const secondaryActions = computed<OrderAction[]>(() =>
  order.value ? secondaryActionsOf(order.value) : [],
);

const primaryDisabled = computed(() => submitting.value || !order.value);

/** 金额四件套：总价 / 定金 / 尾款 / 实付，统一由订单字段推导（1 人单不再出现尾款=总价） */
const amounts = computed(() =>
  amountSummaryOf({
    totalAmount: order.value?.totalAmount,
    depositAmount: order.value?.depositAmount,
    paidAmount: order.value?.paidAmount,
  }),
);
const totalText = computed(() => (order.value?.amountVisible === false ? '门店端可见' : money(amounts.value.total)));
const depositText = computed(() => (order.value?.amountVisible === false ? '—' : money(amounts.value.deposit)));
const balanceText = computed(() => (order.value?.amountVisible === false ? '—' : money(amounts.value.balance)));
/** 已付金额：待支付订单显示 ¥0，不再用总价冒充实付 */
const paidText = computed(() => (order.value?.amountVisible === false ? '—' : money(amounts.value.paid)));
/** 底部金额：待支付显示「待付定金」，其余显示「实付」 */
const barLabel = computed(() => (amounts.value.payable > 0 ? '待付定金' : '实付'));
const barAmount = computed(() =>
  order.value?.amountVisible === false ? '—' : money(amounts.value.payable > 0 ? amounts.value.payable : amounts.value.paid),
);

function goBack(): void {
  uni.navigateBack({ fail: () => uni.switchTab({ url: '/pages/orders/index' }) });
}

async function loadCharacterState(): Promise<void> {
  if (!orderId.value) return;
  try {
    const res = await api.orderCharacter(orderId.value);
    characterState.value = res.data;
  } catch {
    // 角色信息为增强信息，失败不阻断订单详情
    characterState.value = null;
  }
}

async function loadBoxState(): Promise<void> {
  if (!orderId.value) return;
  try {
    const res = await api.orderBox(orderId.value);
    boxState.value = {
      state: res.data.box.state,
      stateText: res.data.box.stateText,
      hint: res.data.box.hint,
      opened: res.data.box.opened,
    };
  } catch {
    boxState.value = null;
  }
}

function openBox(): void {
  if (!orderId.value) return;
  uni.navigateTo({ url: `/pages/box/index?orderId=${orderId.value}` });
}

function goMyCharacters(): void {
  uni.navigateTo({ url: '/pages/my-characters/index' });
}

/** P1 商家准备度：角色卡总数取自主题角色配置；无数据源时明确「暂未接入」，不编造 */
const themeCharacterTotal = ref(0);

async function loadThemeCastSize(): Promise<void> {
  const slotId = order.value?.slotId;
  if (!slotId) return;
  try {
    const slotRes = await api.getPublicSlot(slotId);
    const res = await api.getTheme(slotRes.data.themeId);
    themeCharacterTotal.value = (res.data.characters ?? []).length;
  } catch {
    themeCharacterTotal.value = 0;
  }
}

function openMaterialPack(): void {
  uni.showToast({ title: '素材包暂未接入，开场前由门店统一发放', icon: 'none' });
}

async function load(): Promise<void> {
  if (!orderId.value) return;
  loading.value = true;
  error.value = '';
  try {
    await ensureLogin();
    const res = await api.getOrder(orderId.value);
    detail.value = res.data;
    await Promise.all([
      loadReorder(),
      loadAddons(),
      loadCharacterState(),
      loadBoxState(),
      loadThemeCastSize(),
    ]);
  } catch (err) {
    error.value = (err as Error).message;
  } finally {
    loading.value = false;
  }
}

/** 小程序轻震动；H5 不做假震动 */
function vibrateOnError(): void {
  // #ifdef MP
  const vibrate = uni.vibrateShort as unknown as (options?: {
    type?: 'heavy' | 'medium' | 'light';
  }) => void;
  try {
    vibrate({ type: 'light' });
  } catch {
    // 设备不支持震动时静默
  }
  // #endif
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function payNow(): Promise<void> {
  if (!order.value) return;
  payError.value = '';
  submitting.value = true;
  const startedAt = Date.now();
  try {
    if (!DEMO_MODE) {
      // 真实支付通道接入后在此调用 uni.requestPayment，并以服务端回调结果为准
      throw new Error('支付通道暂未开通，请联系门店到店付款');
    }
    await api.prepay(order.value.id);
    await api.settleDemoOrder(order.value.id);
    // 加载圈最短 400ms，避免一闪而过看起来像没反应
    const rest = 400 - (Date.now() - startedAt);
    if (rest > 0) await wait(rest);
    uni.redirectTo({ url: `/pages/success/index?orderId=${order.value.id}` });
  } catch (err) {
    const rest = 400 - (Date.now() - startedAt);
    if (rest > 0) await wait(rest);
    payError.value = (err as Error).message || '支付未完成，请重试';
    vibrateOnError();
  } finally {
    submitting.value = false;
  }
}

function goShare(): void {
  const target = slot.value?.id ?? order.value?.slotId;
  if (!target) return;
  uni.navigateTo({
    url: `/pages/share/index?slotId=${target}&orderId=${order.value?.id ?? ''}`,
  });
}

function goCheckin(): void {
  if (!order.value) return;
  uni.navigateTo({ url: `/pages/checkin/index?orderId=${order.value.id}` });
}

function goHome(): void {
  uni.switchTab({ url: '/pages/home/index' });
}

/**
 * C-11 再来一场：同店、未来 7 天最早有位，最多 3 张。
 * 数据复用公开场次接口（7 天内），按主题取最早可约场次后排序，无需新增接口。
 */
async function loadReorder(): Promise<void> {
  const current = order.value;
  if (!current || current.status !== 'FINISHED') {
    return;
  }
  reorderLoading.value = true;
  try {
    const res = await api.listSlots(current.shopId, '', '');
    const byTheme = new Map<string, ReorderCard>();
    for (const slot of res.data) {
      if (slot.remainingSeats <= 0) continue;
      if (!['PUBLISHED', 'LOCKED'].includes(String(slot.status))) continue;
      const existing = byTheme.get(slot.themeId);
      if (!existing || slot.startAt < existing.startAt) {
        byTheme.set(slot.themeId, {
          themeId: slot.themeId,
          themeName: slot.themeName ?? '主题场次',
          startAt: slot.startAt,
          seatPrice: slot.seatPrice,
          remainingSeats: slot.remainingSeats,
        });
      }
    }
    reorders.value = [...byTheme.values()]
      .sort((a, b) => (a.startAt < b.startAt ? -1 : 1))
      .slice(0, 3);
    try {
      const favorites = await api.listFavorites('SHOP');
      favorited.value = favorites.data.list.some((item) => item.shopId === current.shopId);
    } catch {
      favorited.value = false;
    }
  } catch {
    reorders.value = [];
  } finally {
    reorderLoading.value = false;
  }
}

function openReorder(card: ReorderCard): void {
  const current = order.value;
  if (!current) return;
  // 归因：reorder_click 带 orderId，看板可按来源拆分（AC-B25-3-13）
  void api
    .trackEvent({
      event: 'reorder_click',
      shopId: current.shopId,
      themeId: card.themeId,
      orderId: current.id,
      source: 'reorder',
      props: { from: 'reorder' },
    })
    .catch(() => undefined);
  uni.navigateTo({
    url: `/pages/theme/index?id=${card.themeId}&from=reorder&orderId=${current.id}`,
  });
}

async function followShop(): Promise<void> {
  const current = order.value;
  if (!current) return;
  try {
    const res = await api.toggleFavorite({ targetType: 'SHOP', targetId: current.shopId });
    favorited.value = res.data.favorited;
    uni.showToast({ title: res.data.message, icon: 'none' });
  } catch (err) {
    uni.showToast({ title: (err as Error).message, icon: 'none' });
  }
}

function scrollToReorder(): void {
  uni.pageScrollTo({ selector: '#reorder', duration: 300, fail: () => undefined });
}

function onPrimary(): void {
  if (submitting.value || !order.value) return;
  switch (primaryAction.value.key) {
    case 'PAY':
      void payNow();
      return;
    case 'INVITE':
      goShare();
      return;
    case 'CHECKIN_ARRIVE':
    case 'CHECKIN_CODE':
      goCheckin();
      return;
    case 'REFUND_PROGRESS':
      showRefundProgress();
      return;
    case 'REBOOK':
      if (order.value?.status === 'FINISHED') {
        // 「再约一场」滚动到推荐区，不再直接回首页（规格 §2.2 PL-09）
        scrollToReorder();
        return;
      }
      goHome();
      return;
    default:
      goHome();
  }
}

function onSecondary(action: OrderAction): void {
  switch (action.key) {
    case 'CANCEL':
    case 'CANCEL_REQUEST':
      cancelOrder(action.label);
      return;
    case 'WITHDRAW_REQUEST':
      withdrawRequest();
      return;
    case 'RESCHEDULE':
      requestReschedule();
      return;
    default:
      contactShop();
  }
}

/** 次要行动收进「···」菜单，主 CTA 只留底部一个 */
function openMoreActions(): void {
  const list = secondaryActions.value;
  if (!list.length) return;
  uni.showActionSheet({
    itemList: list.map((item) => item.label),
    success: (sheet) => {
      const action = list[sheet.tapIndex];
      if (action) onSecondary(action);
    },
    fail: () => undefined,
  });
}

/** 退款进度只展示中文状态与金额，不透出内部枚举（C-06） */
function showRefundProgress(): void {
  const current = refund.value;
  const content = current
    ? `退款状态：${current.statusText ?? refundStatusText(current.status)}\n退款金额：${money(current.amount)}${
        current.rejectReason ? `\n说明：${current.rejectReason}` : ''
      }\n退款单号：${current.refundNo}`
    : `退款状态：${refundStatusText(order.value?.refundSubStatus)}`;
  uni.showModal({
    title: '退款进度',
    content,
    showCancel: false,
    confirmText: '知道了',
  });
}

/** C-05 改签页：候选场次 + 差价预览 + 提交 */
function requestReschedule(): void {
  if (!order.value) return;
  uni.navigateTo({ url: `/pages/reschedule/index?orderId=${order.value.id}` });
}

/** C-04 撤回退款申请 */
function withdrawRequest(): void {
  if (!order.value) return;
  uni.showModal({
    title: '撤回退款申请',
    content: '撤回后订单恢复正常，可继续到店体验。确定撤回吗？',
    confirmText: '撤回申请',
    cancelText: '再想想',
    success: async (res) => {
      if (!res.confirm || !order.value) return;
      try {
        await api.withdrawRefund(order.value.id);
        uni.showToast({ title: '已撤回退款申请', icon: 'success' });
        await load();
      } catch (err) {
        uni.showToast({ title: (err as Error).message, icon: 'none' });
      }
    },
  });
}

function cancelOrder(actionLabel = '取消订单'): void {
  if (!order.value) return;
  const applying = actionLabel === '申请取消';
  if (applying) {
    uni.showActionSheet({
      itemList: ['临时有事无法到场', '行程有变', '其他原因'],
      success: async (sheet) => {
        if (!order.value) return;
        const codes: Array<'NO_TIME' | 'CHANGE_PLAN' | 'OTHER'> = [
          'NO_TIME',
          'CHANGE_PLAN',
          'OTHER',
        ];
        try {
          const result = await api.requestRefund(order.value.id, {
            reasonCode: codes[sheet.tapIndex] ?? 'OTHER',
          });
          uni.showToast({ title: result.data.statusText || '退款申请已提交', icon: 'none' });
          await load();
        } catch (err) {
          uni.showToast({ title: (err as Error).message, icon: 'none' });
        }
      },
      fail: () => undefined,
    });
    return;
  }
  uni.showModal({
    title: actionLabel,
    content: '未支付订单会直接取消并释放名额，确定取消吗？',
    confirmText: '确认取消',
    cancelText: '再想想',
    success: async (res) => {
      if (!res.confirm || !order.value) return;
      try {
        await api.cancelOrder(order.value.id, '玩家主动取消');
        uni.showToast({ title: '订单已取消', icon: 'success' });
        await load();
      } catch (err) {
        uni.showToast({ title: (err as Error).message, icon: 'none' });
      }
    },
  });
}

function contactShop(): void {
  uni.showModal({
    title: '联系门店',
    content: '请到店联系工作人员，或在小程序内留言。',
    showCancel: false,
    confirmText: '知道了',
  });
}

onLoad((options) => {
  orderId.value = String(options?.orderId ?? '');
  void load();
});

onShow(() => {
  if (detail.value) {
    void load();
  }
});
</script>

<template>
  <view :class="rootClass">
    <view class="sh-nav">
      <view class="sh-nav__back" @tap="goBack">‹</view>
      <view class="sh-nav__title">订单详情</view>
      <view v-if="secondaryActions.length" class="sh-nav__more" @tap="openMoreActions">···</view>
      <view v-else class="nav-space" />
    </view>

    <ReadonlyBanner />

    <view v-if="loading" class="skeleton head-skeleton" />
    <view v-else-if="error" class="error">
      {{ error }}
      <view class="sh-btn sh-btn--ghost retry" @tap="load">重试</view>
    </view>
    <template v-else-if="order">
      <view class="head">
        <view>
          <text class="head__title">你的票根</text>
          <text class="head__sub sh-mono">ORDER {{ order.orderNo }}</text>
        </view>
        <IxStamp :text="orderStatusText(order)" :tone="statusTone === 'confirmed' ? 'cyan' : 'gold'" />
      </view>

      <IxTicket class="ticket enter" :rotate="true">
        <template #main>
          <view class="tk-top">
            <view>
              <text class="tk-brand">戏舍</text>
              <text class="tk-brand__en" data-micro-label>STORYHOUSE · {{ order.shopName || '本店' }}</text>
            </view>
            <text class="tk-admit" data-micro-label>ADMIT {{ order.mode === 'PACKAGE' ? 'ALL' : 'ONE' }}</text>
          </view>
          <text class="tk-title">{{ order.themeName ?? slot?.themeName ?? '主题场次' }}</text>
          <view class="tk-when">
            <text class="tk-date">{{ String(order.slotStartAt ?? slot?.startAt ?? '').slice(5, 10).replace('-', '.') }}</text>
            <view class="tk-time">
              <text class="tk-time__value">{{ timeOf(order.slotStartAt ?? slot?.startAt) }}</text>
              <text class="tk-time__hint">开场</text>
            </view>
          </view>
          <view class="tk-grid">
            <view class="tk-grid__g">
              <text class="tk-grid__s">厅</text>
              <text class="tk-grid__b">{{ order.roomName ?? slot?.roomName ?? '本场厅' }}</text>
            </view>
            <view class="tk-grid__g">
              <text class="tk-grid__s">人数</text>
              <text class="tk-grid__b">{{ order.seats }} 人 · {{ order.mode === 'PACKAGE' ? '包场' : '拼场' }}</text>
            </view>
            <view class="tk-grid__g">
              <text class="tk-grid__s">总价</text>
              <text class="tk-grid__b sh-mono">{{ totalText }}</text>
            </view>
            <view class="tk-grid__g">
              <text class="tk-grid__s">已支付</text>
              <text class="tk-grid__b sh-mono">{{ paidText }}</text>
            </view>
            <view class="tk-grid__g tk-grid__g--extra">
              <text class="tk-grid__s">本场你演</text>
              <text class="tk-grid__b tk-grid__b--role">
                {{ characterState?.character?.name ?? '角色核销后揭晓' }}
              </text>
            </view>
            <view class="tk-grid__g tk-grid__g--extra">
              <text class="tk-grid__s">线上定金</text>
              <text class="tk-grid__b sh-mono">{{ depositText }}</text>
            </view>
            <view class="tk-grid__g tk-grid__g--extra">
              <text class="tk-grid__s">到店尾款</text>
              <text class="tk-grid__b sh-mono">{{ balanceText }}</text>
            </view>
          </view>
          <view v-if="codeVisible" class="tk-code">
            <text class="tk-code__s">到店核销码 / 6 位</text>
            <text class="tk-code__b sh-mono">{{ order.checkinCode?.slice(0, 3) }} {{ order.checkinCode?.slice(3) }}</text>
            <text class="tk-code__hint">向前台报这 6 位数字，本页不展示二维码</text>
          </view>
        </template>
        <template #stub>
          <text class="tk-stub__mono">{{ stubHint }}</text>
          <IxWaxSeal class="tk-wax" text="票" size="sm" />
        </template>
      </IxTicket>

      <view v-if="order.status === 'UPCOMING'" class="count-row">
        <IxCountdown label="DOORS OPEN IN / 距开场" :target="order.slotStartAt ?? slot?.startAt" mode="clock" />
        <text class="count-row__hint">开场前 15 分钟到店</text>
      </view>

      <view v-if="showPrep" class="prep-steps">
        <text class="prep-steps__title">开场前还要做</text>
        <view class="prep-step">
          <text class="prep-step__idx sh-mono" data-micro-label>01</text>
          <view class="prep-step__body">
            <text class="prep-step__label">角色</text>
            <text class="prep-step__value">{{ prepRole }}</text>
          </view>
        </view>
        <view class="prep-step">
          <text class="prep-step__idx sh-mono" data-micro-label>02</text>
          <view class="prep-step__body">
            <text class="prep-step__label">路线</text>
            <text class="prep-step__value">{{ prepRoute }}</text>
          </view>
        </view>
        <view class="prep-step">
          <text class="prep-step__idx sh-mono" data-micro-label>03</text>
          <view class="prep-step__body">
            <text class="prep-step__label">核销码</text>
            <text class="prep-step__value sh-mono">{{ prepCode }}</text>
          </view>
        </view>
      </view>

      <view class="status" :class="`status--${statusTone}`">
        <view class="status__label">{{ orderStatusText(order) }}</view>
        <view class="status__hint">{{ statusHint }}</view>
      </view>

      <view class="section">
        <view class="section__title">进度</view>
        <view class="timeline">
          <view
            v-for="(step, index) in steps"
            :key="step.key"
            class="step"
            :class="`step--${step.state}`"
          >
            <view class="step__rail">
              <view class="step__dot" />
              <view v-if="index < steps.length - 1" class="step__line" />
            </view>
            <view class="step__body">
              <view class="step__label">{{ step.label }}</view>
              <view v-if="step.note" class="step__note">{{ step.note }}</view>
            </view>
          </view>
        </view>
      </view>

      <view class="section">
        <view class="section__title">订单信息</view>
        <view class="rows">
          <view class="row"
            ><text class="row__label">订单号</text
            ><text class="row__value sh-mono">{{ order.orderNo }}</text></view
          >
          <view v-if="order.shopName" class="row"
            ><text class="row__label">门店</text
            ><text class="row__value">{{ order.shopName }}</text></view
          >
          <view class="row"
            ><text class="row__label">联系人</text
            ><text class="row__value">{{ order.contactName }}</text></view
          >
          <view class="row"
            ><text class="row__label">手机号</text
            ><text class="row__value sh-mono">{{ order.contactPhone }}</text></view
          >
          <view class="row"
            ><text class="row__label">总价</text
            ><text class="row__value sh-mono">{{ totalText }}</text></view
          >
          <view class="row"
            ><text class="row__label">线上定金</text
            ><text class="row__value sh-mono">{{ depositText }}</text></view
          >
          <view class="row"
            ><text class="row__label">到店尾款</text
            ><text class="row__value sh-mono">{{ balanceText }}</text></view
          >
          <view class="row"
            ><text class="row__label">实付金额</text
            ><text class="row__value sh-mono">{{ paidText }}</text></view
          >
          <view
            v-if="
              order.checkinCode &&
              !refundLocked &&
              ['UPCOMING', 'ONGOING', 'FINISHED'].includes(order.status)
            "
            class="row"
          >
            <text class="row__label">核销码</text>
            <text class="row__value sh-mono">{{ order.checkinCode }}</text>
          </view>
        </view>
      </view>

      <view v-if="characterState" class="section">
        <view class="section__head">
          <text class="section__title">我的角色</text>
          <text class="section__more section__more--link" @tap="goMyCharacters">角色中心 ›</text>
        </view>
        <view class="cast-state">
          <text class="cast-state__tag">{{ characterState.stateText }}</text>
          <text v-if="characterState.stateHint" class="cast-state__hint">
            {{ characterState.stateHint }}
          </text>
        </view>
        <view v-if="characterState.character" class="cast-card">
          <view class="cast-card__avatar">
            <image
              v-if="characterState.character.portraitUrl"
              class="cast-card__img"
              :src="characterState.character.portraitUrl"
              mode="aspectFill"
            />
            <text v-else class="cast-card__initial">{{ characterState.character.name.slice(0, 1) }}</text>
          </view>
          <view class="cast-card__body">
            <view class="cast-card__name">{{ characterState.character.name }}</view>
            <view class="cast-card__meta">
              {{ characterState.character.archetype || '角色' }} ·
              {{ characterState.character.costumeCount }} 套服装可试装
            </view>
            <view v-if="characterState.change.requested" class="cast-card__note">
              已申请更换，门店处理前仍保留当前角色
            </view>
          </view>
        </view>
        <view v-else-if="characterState.unmatched" class="cast-unmatched">
          未匹配：{{ characterState.unmatchedReason || '门店本场未能匹配到合适角色' }}
        </view>
        <view v-else class="cast-card__note">到店后由主持安排角色。</view>
        <view v-if="characterState.change.blockedReason" class="cast-note">
          {{ characterState.change.blockedReason }}
        </view>
        <view
          v-else-if="characterState.character && characterState.change.deadline"
          class="cast-note"
        >
          如需更换角色，请在开场前 4 小时（{{ dateLabel(characterState.change.deadline) }}
          {{ timeOf(characterState.change.deadline) }}）前申请。
        </view>
      </view>

      <view v-if="boxState" class="boxlink" @tap="openBox">
        <view class="boxlink__icon">
          <view class="boxlink__hole" />
        </view>
        <view class="boxlink__tx">
          <text class="boxlink__title">我的道具箱 · {{ boxState.stateText }}</text>
          <text class="boxlink__sub">{{ boxState.hint }}</text>
        </view>
        <text class="boxlink__go">{{ boxState.opened ? '打开 ›' : '查看 ›' }}</text>
      </view>

      <view class="section prep">
        <view class="section__title">门店准备度</view>
        <view class="rows">
          <view class="row">
            <text class="row__label">道具箱</text>
            <text class="row__value">{{ boxState ? boxState.stateText : '暂未接入' }}</text>
          </view>
          <view class="row">
            <text class="row__label">开箱状态</text>
            <text class="row__value">{{ boxState ? (boxState.opened ? '已开箱' : '未开箱') : '暂未接入' }}</text>
          </view>
          <view class="row">
            <text class="row__label">角色卡</text>
            <text class="row__value">
              {{
                themeCharacterTotal
                  ? characterState?.character
                    ? `已发放 1 / ${themeCharacterTotal} 张`
                    : `待发放 / 共 ${themeCharacterTotal} 张`
                  : '暂未接入'
              }}
            </text>
          </view>
        </view>
        <view class="prep__material" @tap="openMaterialPack">
          <text>素材包（剧照 / 角色卡）</text>
          <text class="prep__go">暂未接入 ›</text>
        </view>
      </view>

      <view v-if="addons.length || onlineReservable" class="section">
        <view class="section__head">
          <text class="section__title">加购服务</text>
          <text
            v-if="onlineReservable"
            class="section__more section__more--link"
            @tap="reserveOpen = !reserveOpen"
          >
            {{ reserveOpen ? '收起' : '在线预订 · 到店付款' }}
          </text>
          <text v-else class="section__more">{{ addonOnlineText }}</text>
        </view>
        <view v-if="!addons.length" class="addon-empty"
          >可在线预订妆造 / 跟拍 / 租赁，到店付款</view
        >
        <view v-for="item in addons" :key="item.id" class="addon-row">
          <view class="addon-row__body">
            <view class="addon-row__name">
              {{ item.skuName }} × {{ item.qty }}
              <text class="addon-row__status">{{ item.statusText }}</text>
            </view>
            <view class="addon-row__meta">
              <text v-if="item.size">尺码 {{ item.size }}</text>
              <text v-if="item.serviceStartAt" class="sh-mono"
                >{{ dateLabel(item.serviceStartAt) }} {{ timeOf(item.serviceStartAt) }}</text
              >
              <text v-if="item.suggestArriveAt">建议 {{ timeOf(item.suggestArriveAt) }} 到店</text>
              <text v-if="item.resourceName">{{ item.resourceName }}</text>
            </view>
            <view v-if="item.note" class="addon-row__rule">备注：{{ item.note }}</view>
            <view v-if="item.source === 'ONLINE' && item.reserveExpireAt" class="addon-row__rule">
              保留至 {{ dateLabel(item.reserveExpireAt) }}
              {{ timeOf(item.reserveExpireAt) }}，到店付款
            </view>
            <view v-if="item.refundRuleText" class="addon-row__rule">{{
              item.refundRuleText
            }}</view>
            <view v-if="item.cancelReason" class="addon-row__rule">{{ item.cancelReason }}</view>
            <view v-if="item.canCancel" class="addon-row__action" @tap="cancelReservation(item)">
              取消预订（未付款，不产生退款）
            </view>
          </view>
          <view class="addon-row__side">
            <text class="addon-row__amount sh-mono">{{ money(item.amount) }}</text>
            <text v-if="item.paidAmount > 0" class="addon-row__paid">已付</text>
          </view>
        </view>

        <view v-if="onlineReservable && reserveOpen" class="reserve-panel">
          <view class="reserve-panel__title">在线预订（到店付款，以门店确认为准）</view>
          <view v-if="!reserveOptions.length" class="reserve-empty">本场暂无可预订服务</view>
          <view
            v-for="option in reserveOptions"
            :key="option.id"
            class="reserve-item"
            :class="{ 'reserve-item--off': option.soldOut || Boolean(option.blockedReason) }"
          >
            <view class="reserve-item__body">
              <view class="reserve-item__name">
                {{ option.name }}
                <text class="reserve-item__type">{{ option.skuTypeLabel }}</text>
              </view>
              <view class="reserve-item__meta">
                <text v-if="option.durationMin > 0">{{ option.durationMin }} 分钟</text>
                <text v-if="option.suggestArriveAt"
                  >建议 {{ timeOf(option.suggestArriveAt) }} 到店</text
                >
                <text v-if="option.depositAmount > 0"
                  >押金 {{ money(option.depositAmount) }}（另计）</text
                >
              </view>
              <view class="reserve-item__rule">{{ option.refundRuleText }}</view>
              <template v-if="option.onlineReservable && reservePickOf(option).qty > 0">
                <view v-if="option.sizes && option.sizes.length" class="reserve-sizes">
                  <text
                    v-for="size in option.sizes"
                    :key="size"
                    class="reserve-size"
                    :class="{ 'reserve-size--on': reservePickOf(option).size === size }"
                    @tap="reservePickOf(option).size = size"
                  >
                    {{ size }}
                  </text>
                </view>
                <input
                  v-model="reservePicks[option.id].note"
                  class="reserve-note"
                  placeholder="备注（选填，如过敏、发长、拍摄偏好）"
                  placeholder-class="input-placeholder"
                  :maxlength="60"
                  :cursor-spacing="20"
                  adjust-position
                />
              </template>
            </view>
            <view class="reserve-item__side">
              <text class="reserve-item__price sh-mono">{{ money(option.price) }}</text>
              <template v-if="option.onlineReservable">
                <view class="reserve-stepper">
                  <view class="reserve-step" @tap="changeReserveQty(option, -1)">−</view>
                  <text class="reserve-qty sh-mono">{{ reservePickOf(option).qty }}</text>
                  <view class="reserve-step" @tap="changeReserveQty(option, 1)">+</view>
                </view>
                <text class="reserve-item__state">余 {{ option.remaining }} 位</text>
              </template>
              <text v-else class="reserve-item__state reserve-item__state--off">
                {{
                  option.soldOut
                    ? option.soldOutText || '本场已约满'
                    : option.onlineBlockedReason || option.blockedReason || '暂不可预订'
                }}
              </text>
            </view>
          </view>
          <view v-if="reserveOptions.length" class="reserve-footer">
            <view class="reserve-footer__sum">
              <text class="reserve-footer__label">加购合计（到店付款）</text>
              <text class="reserve-footer__amount sh-mono">{{ money(reserveTotal) }}</text>
            </view>
            <view
              class="sh-btn reserve-footer__btn"
              :class="{ 'sh-btn--disabled': addonBusy || !reserveItems.length }"
              @tap="submitReserve"
            >
              {{ addonBusy ? '提交中…' : '预订加购' }}
            </view>
          </view>
        </view>

        <view class="addon-note">{{ reserveBlockedReason || addonNotice }}</view>
      </view>

      <view v-if="refund" class="section">
        <view class="section__title">{{ order.status === 'CLOSED' ? '退款' : '退款进度' }}</view>
        <view class="rows">
          <view class="row"
            ><text class="row__label">退款单号</text
            ><text class="row__value sh-mono">{{ refund.refundNo }}</text></view
          >
          <view class="row"
            ><text class="row__label">金额</text
            ><text class="row__value sh-mono">{{ money(refund.amount) }}</text></view
          >
          <view class="row"
            ><text class="row__label">原因</text
            ><text class="row__value">{{ refund.reason }}</text></view
          >
          <view class="row">
            <text class="row__label">状态</text>
            <text class="row__value">{{
              refund.statusText ?? refundStatusText(refund.status)
            }}</text>
          </view>
          <view v-if="refund.rejectReason" class="row">
            <text class="row__label">说明</text>
            <text class="row__value">{{ refund.rejectReason }}</text>
          </view>
        </view>
        <view v-if="refund.items?.length" class="refund-items">
          <view class="refund-items__title">退款明细</view>
          <view v-for="(item, index) in refund.items" :key="item.id ?? index" class="refund-item">
            <view class="refund-item__head">
              <text class="refund-item__name">{{ item.itemName }}</text>
              <text class="refund-item__amount sh-mono">{{ money(item.amount) }}</text>
            </view>
            <view class="refund-item__meta">
              <text>{{ item.statusText }}</text>
              <text v-if="item.ruleText"> · {{ item.ruleText }}</text>
            </view>
            <view v-if="item.rejectReason" class="refund-item__reason">{{
              item.rejectReason
            }}</view>
          </view>
        </view>
      </view>

      <view v-if="order.status === 'FINISHED'" id="reorder" class="section reorder">
        <view class="section__head">
          <text class="section__title">下一场，换个故事</text>
          <text class="section__more" @tap="loadReorder">换一批</text>
        </view>
        <view v-if="reorderLoading" class="reorder__loading skeleton" />
        <view v-else-if="reorders.length" class="reorder__list">
          <view
            v-for="card in reorders"
            :key="card.themeId"
            class="reorder__card"
            @tap="openReorder(card)"
          >
            <view class="reorder__name">{{ card.themeName }}</view>
            <view class="reorder__meta"
              >{{ dateLabel(card.startAt) }} · {{ timeOf(card.startAt) }} · 余
              {{ card.remainingSeats }}</view
            >
            <view class="reorder__foot">
              <text class="reorder__price sh-mono">{{ money(card.seatPrice) }}</text>
              <text class="reorder__cta">去看</text>
            </view>
          </view>
        </view>
        <view v-else class="reorder__empty">
          <view class="reorder__empty-text">本店新戏筹备中，关注后开场提醒你</view>
          <view class="sh-btn sh-btn--ghost reorder__follow" @tap="followShop">
            {{ favorited ? '已关注本店' : '关注本店' }}
          </view>
        </view>
      </view>

      <view v-if="payError" class="pay-error">{{ payError }}</view>

      <view class="sh-bottom-bar">
        <view class="bar__amount">
          <view class="bar__label">{{ barLabel }}</view>
          <view class="bar__value sh-mono">{{ barAmount }}</view>
        </view>
        <view
          class="sh-btn flex1 pay-btn"
          :class="{ 'sh-btn--disabled': primaryDisabled }"
          @tap="onPrimary"
        >
          <view v-if="submitting" class="ix-btn__spin" />
          <text>{{ submitting ? '处理中…' : primaryLabel }}</text>
        </view>
      </view>
    </template>

    <IxGrain />
  </view>
</template>

<style lang="scss" scoped>
.nav-space {
  width: 64rpx;
}

.head {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  margin-top: 24rpx;
}

.head__title {
  display: block;
  font-family: $i-serif;
  font-weight: 900;
  font-size: 46rpx;
  color: $i-ink;
}

.head__sub {
  display: block;
  margin-top: 6rpx;
  font-size: 12px;
  letter-spacing: 0.04em;
  color: $i-muted;
}

/* 印章承载状态信息，不跟随 18rpx 缩到 9px */
.head .ix-stamp {
  font-size: 12px;
}

.ticket {
  margin-top: 22rpx;
}

.tk-top {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
}

.tk-brand {
  display: block;
  font-family: $i-serif;
  font-weight: 900;
  font-size: 12px;
  letter-spacing: 0.14em;
  color: $i-paper-ink;
}

.tk-brand__en {
  display: block;
  margin-top: 4rpx;
  font-family: $i-mono;
  font-size: 9px;
  letter-spacing: 0.2em;
  color: $i-paper-muted;
}

.tk-admit {
  font-family: $i-mono;
  font-size: 9px;
  letter-spacing: 0.16em;
  color: $i-vermilion-deep;
  border: 1rpx solid rgba(179, 34, 26, 0.55);
  padding: 4rpx 8rpx;
  transform: rotate(2deg);
}

.tk-title {
  display: block;
  margin-top: 14rpx;
  font-family: $i-serif;
  font-weight: 900;
  font-size: 26px;
  line-height: 1.1;
  color: $i-paper-ink;
}

.tk-when {
  display: flex;
  align-items: flex-end;
  gap: 16rpx;
  margin-top: 12rpx;
  padding-bottom: 12rpx;
  border-bottom: 1rpx solid rgba(33, 26, 18, 0.28);
}

.tk-date {
  font-family: $i-mono;
  font-size: 20px;
  letter-spacing: -0.04em;
  line-height: 0.9;
  color: $i-paper-ink;
}

.tk-time {
  margin-left: auto;
  text-align: right;
}

.tk-time__value {
  display: block;
  font-family: $i-mono;
  font-size: 24px;
  letter-spacing: -0.04em;
  line-height: 0.9;
  color: $i-vermilion-deep;
}

.tk-time__hint {
  display: block;
  margin-top: 4rpx;
  font-size: 12px;
  letter-spacing: 0.08em;
  color: $i-paper-ink-2;
}

.tk-grid {
  display: flex;
  flex-wrap: wrap;
  margin-top: 12rpx;
}

.tk-grid__g {
  width: 50%;
  box-sizing: border-box;
  padding: 8rpx 0 8rpx 14rpx;
  border-left: 1rpx solid rgba(33, 26, 18, 0.16);

  &:nth-child(odd) {
    padding-left: 0;
    border-left: none;
  }
}

.tk-grid__s {
  display: block;
  font-size: 12px;
  letter-spacing: 0.04em;
  color: $i-paper-ink-2;
}

.tk-grid__b {
  display: block;
  margin-top: 4rpx;
  font-size: 13px;
  font-weight: 700;
  color: $i-paper-ink;
  word-break: break-word;
}

.tk-grid__b--role {
  color: $i-vermilion-deep;
  font-family: $i-serif;
  font-size: 13px;
}

.tk-code {
  margin-top: 12rpx;
  padding-top: 12rpx;
  border-top: 1rpx dashed rgba(33, 26, 18, 0.3);
}

.tk-code__s {
  display: block;
  font-size: 12px;
  letter-spacing: 0.06em;
  color: $i-paper-ink-2;
}

.tk-code__b {
  display: block;
  margin-top: 4rpx;
  font-size: 40px;
  letter-spacing: 0.1em;
  line-height: 1.15;
  color: $i-paper-ink;
  white-space: nowrap;
}

.tk-code__hint {
  display: block;
  margin-top: 4rpx;
  font-size: 12px;
  line-height: 1.5;
  color: $i-paper-ink-2;
}

.tk-stub__mono {
  font-size: 12px;
  line-height: 1.5;
  color: $i-paper-ink-2;
  padding-right: 80rpx;
}

.tk-wax {
  position: absolute;
  right: 24rpx;
  top: -40rpx;
  z-index: 6;
}

/* 开场前还要做：角色 / 路线 / 核销码 三项清单 */
.prep-steps {
  margin-top: 22rpx;
  padding: 20rpx 24rpx;
  border: 1rpx solid rgba(230, 180, 92, 0.22);
  border-radius: 4rpx;
  background: rgba(230, 180, 92, 0.04);
}

.prep-steps__title {
  display: block;
  margin-bottom: 12rpx;
  font-size: 13px;
  letter-spacing: 0.06em;
  color: $i-gold;
}

.prep-step {
  display: flex;
  align-items: flex-start;
  gap: 12rpx;
  padding: 6rpx 0;
}

.prep-step__idx {
  flex: none;
  width: 40rpx;
  font-size: 9px;
  line-height: 20px;
  letter-spacing: 0.12em;
  color: $i-muted;
}

.prep-step__body {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2rpx;
}

.prep-step__label {
  font-size: 12px;
  color: $i-muted;
}

.prep-step__value {
  font-size: 13px;
  line-height: 1.5;
  color: $i-ink;
  word-break: break-word;
}

.count-row {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 16rpx;
  margin-top: 22rpx;
  padding: 20rpx 24rpx;
  border: 1rpx solid rgba(59, 240, 210, 0.28);
  border-radius: 4rpx;
  background: linear-gradient(110deg, rgba(59, 240, 210, 0.1), rgba(59, 240, 210, 0.02));
}

/* 青=时间：倒计时沿用设计包语义，金额仍是金色 */
.count-row :deep(.count__value) {
  color: $i-cyan;
}

.count-row__hint {
  font-size: 12px;
  color: $i-muted;
  flex: none;
}

.boxlink {
  display: flex;
  align-items: center;
  gap: 18rpx;
  margin-top: 24rpx;
  padding: 22rpx;
  border: 1rpx solid rgba(230, 180, 92, 0.22);
  border-radius: 4rpx;
  background: linear-gradient(110deg, rgba(230, 180, 92, 0.08), rgba(230, 180, 92, 0.02));
}

.boxlink__icon {
  width: 56rpx;
  height: 56rpx;
  border: 1rpx solid rgba(230, 180, 92, 0.45);
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  flex: none;
}

.boxlink__hole {
  width: 12rpx;
  height: 12rpx;
  border: 3rpx solid $i-gold;
  border-radius: 50%;
  position: relative;

  &::after {
    content: '';
    position: absolute;
    left: 3rpx;
    top: 9rpx;
    width: 3rpx;
    height: 10rpx;
    background: $i-gold;
  }
}

.boxlink__tx {
  flex: 1;
  min-width: 0;
}

.boxlink__title {
  display: block;
  font-size: 13px;
  color: $i-gold;
}

.boxlink__sub {
  display: block;
  margin-top: 4rpx;
  font-size: 12px;
  line-height: 1.5;
  color: $i-ink-2;
}

.boxlink__go {
  font-family: $i-mono;
  font-size: 12px;
  color: $i-muted;
  flex: none;
}

.prep__material {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-top: 12rpx;
  padding: 18rpx 26rpx;
  border: 1rpx dashed $m-line;
  border-radius: 22rpx;
  color: $m-muted;
  font-size: 12px;
}

.prep__go {
  color: $m-muted;
  font-size: 12px;
}

.status {
  margin-top: 20rpx;
  padding: 28rpx 28rpx 30rpx;
  border: 1rpx solid $m-line;
  border-radius: 28rpx;
  background: $m-card;
}

.status__label {
  font-size: 40rpx;
  font-weight: 700;
  font-family: 'Noto Serif CJK SC', 'Songti SC', serif;
  color: $m-ink;
}

.status__hint {
  margin-top: 8rpx;
  color: $m-muted;
  font-size: 13px;
  line-height: 1.6;
}

.status--pending {
  border-color: $m-amberline;
  background: $m-amber-bg;
}

.status--pending .status__label {
  color: $m-amber;
}

.status--confirmed {
  border-color: $m-blueline;
  background: $m-blue-bg;
}

.status--confirmed .status__label {
  color: $m-blue;
}

.status--done .status__label {
  color: $m-green;
}

.status--danger {
  border-color: $m-redline;
  background: $m-red-bg;
}

.status--danger .status__label {
  color: $m-red;
}

.status--muted .status__label {
  color: $m-muted;
}

.card {
  margin-top: 20rpx;
  padding: 26rpx;
  border: 1rpx solid $m-line;
  border-radius: 26rpx;
  background: $m-card;
}

.card__theme {
  color: $m-ink;
  font-size: 32rpx;
  font-weight: 650;
}

.card__meta {
  margin-top: 6rpx;
  color: $m-muted;
  font-size: 12px;
}

.card__tags {
  display: flex;
  gap: 12rpx;
  margin-top: 18rpx;
}

.section {
  margin-top: 36rpx;
}

.cast-state {
  display: flex;
  align-items: center;
  gap: 12rpx;
}

.cast-state__tag {
  flex-shrink: 0;
  padding: 2rpx 14rpx;
  border: 1rpx solid $m-goldline;
  border-radius: 999rpx;
  background: $m-gold-bg;
  color: $m-gold;
  font-size: 12px;
}

.cast-state__hint {
  flex: 1;
  color: $m-muted;
  font-size: 12px;
  line-height: 1.6;
}

.cast-card {
  display: flex;
  gap: 18rpx;
  margin-top: 16rpx;
  padding: 18rpx;
  border: 1rpx solid $m-goldline;
  border-radius: 20rpx;
  background: $m-gold-bg;
}

.cast-card__avatar {
  width: 104rpx;
  height: 104rpx;
  border-radius: 16rpx;
  overflow: hidden;
  flex-shrink: 0;
  background: $m-card-2;
  display: flex;
  align-items: center;
  justify-content: center;
}

.cast-card__img {
  width: 100%;
  height: 100%;
}

.cast-card__initial {
  color: $m-gold;
  font-size: 42rpx;
  font-weight: 700;
}

.cast-card__body {
  flex: 1;
  min-width: 0;
}

.cast-card__name {
  color: $m-ink;
  font-size: 13px;
  font-weight: 650;
}

.cast-card__meta {
  margin-top: 4rpx;
  color: $m-muted;
  font-size: 12px;
}

.cast-card__note {
  margin-top: 8rpx;
  color: $m-gold;
  font-size: 12px;
  line-height: 1.6;
}

.cast-unmatched {
  margin-top: 16rpx;
  padding: 14rpx 18rpx;
  border: 1rpx solid $m-amberline;
  border-radius: 16rpx;
  background: $m-amber-bg;
  color: $m-amber;
  font-size: 12px;
  line-height: 1.6;
}

.cast-note {
  margin-top: 10rpx;
  color: $m-muted;
  font-size: 12px;
  line-height: 1.6;
}

.section__title {
  margin-bottom: 18rpx;
  color: $m-ink;
  font-size: 13px;
  font-weight: 650;
}

.section__head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  margin-bottom: 18rpx;
}

.section__head .section__title {
  margin-bottom: 0;
}

.section__more {
  color: $m-muted;
  font-size: 12px;
}

.reorder__list {
  display: flex;
  flex-direction: column;
  gap: 16rpx;
}

.reorder__card {
  padding: 22rpx;
  border: 1rpx solid $m-line;
  border-radius: 24rpx;
  background: $m-card;
}

.reorder__name {
  color: $m-ink;
  font-size: 13px;
  font-weight: 650;
}

.reorder__meta {
  margin-top: 6rpx;
  color: $m-muted;
  font-size: 12px;
}

.reorder__foot {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  margin-top: 14rpx;
}

.reorder__price {
  color: $m-amber;
  font-size: 13px;
}

.reorder__cta {
  padding: 4rpx 16rpx;
  border: 1rpx solid $m-brandline;
  border-radius: 999rpx;
  color: $m-brand;
  font-size: 12px;
}

.reorder__empty {
  padding: 28rpx;
  border: 1rpx solid $m-line;
  border-radius: 24rpx;
  background: $m-card;
  text-align: center;
}

.reorder__empty-text {
  color: $m-muted;
  font-size: 12px;
}

.reorder__follow {
  width: 260rpx;
  height: 76rpx;
  margin: 18rpx auto 0;
  font-size: 13px;
}

.reorder__loading {
  height: 150rpx;
}

.timeline {
  padding: 22rpx 26rpx;
  border: 1rpx solid $m-line;
  border-radius: 26rpx;
  background: $m-card;
}

.step {
  display: flex;
  gap: 20rpx;
}

.step__rail {
  display: flex;
  flex-direction: column;
  align-items: center;
  width: 20rpx;
}

.step__dot {
  width: 16rpx;
  height: 16rpx;
  margin-top: 10rpx;
  border-radius: 50%;
  background: $m-faint;
}

.step__line {
  flex: 1;
  width: 2rpx;
  margin: 6rpx 0;
  background: $m-line;
  min-height: 44rpx;
}

.step__body {
  flex: 1;
  padding-bottom: 26rpx;
}

.step__label {
  color: $m-muted;
  font-size: 13px;
}

.step__note {
  margin-top: 4rpx;
  color: $m-muted;
  font-size: 12px;
}

.step--done .step__dot {
  background: $m-green;
}

.step--done .step__line {
  background: $m-greenline;
}

.step--done .step__label {
  color: $m-ink2;
}

.step--active .step__dot {
  background: $m-brand;
  box-shadow: 0 0 0 6rpx rgba(63, 209, 180, 0.18);
}

.step--active .step__label {
  color: $m-brand;
  font-weight: 650;
}

.step--danger .step__dot {
  background: $m-red;
}

.step--danger .step__label {
  color: $m-red;
}

.rows {
  padding: 8rpx 26rpx;
  border: 1rpx solid $m-line;
  border-radius: 26rpx;
  background: $m-card;
}

/* B2.7-2 退款分项：票款/加购/押金逐项中文展示 */
.refund-items {
  margin-top: 14rpx;
  padding: 16rpx 26rpx;
  border: 1rpx solid $m-line;
  border-radius: 22rpx;
  background: $m-card;
}

.refund-items__title {
  color: $m-ink;
  font-size: 13px;
  font-weight: 600;
}

.refund-item {
  padding: 12rpx 0;
  border-bottom: 1rpx dashed $m-line;
}

.refund-item:last-child {
  border-bottom: none;
}

.refund-item__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16rpx;
}

.refund-item__name {
  color: $m-ink;
  font-size: 13px;
}

.refund-item__amount {
  color: $m-brand;
  font-size: 13px;
}

.refund-item__meta {
  margin-top: 4rpx;
  color: $m-muted;
  font-size: 12px;
}

.refund-item__reason {
  margin-top: 4rpx;
  color: #b26a00;
  font-size: 12px;
}

/* B2.7-1 加购服务（只读） */
.addon-row {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16rpx;
  padding: 18rpx 26rpx;
  border: 1rpx solid $m-line;
  border-radius: 22rpx;
  background: $m-card;
}

.addon-row + .addon-row {
  margin-top: 12rpx;
}

.addon-row__body {
  flex: 1;
  min-width: 0;
}

.addon-row__name {
  color: $m-ink;
  font-size: 13px;
  font-weight: 600;
}

.addon-row__status {
  margin-left: 8rpx;
  padding: 2rpx 10rpx;
  border: 1rpx solid $m-line;
  border-radius: 99rpx;
  color: $m-muted;
  font-size: 12px;
  font-weight: 400;
}

.addon-row__meta {
  display: flex;
  flex-wrap: wrap;
  gap: 12rpx;
  margin-top: 6rpx;
  color: $m-muted;
  font-size: 12px;
}

.addon-row__rule {
  margin-top: 6rpx;
  color: $m-muted;
  font-size: 12px;
}

.addon-row__side {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 4rpx;
  white-space: nowrap;
}

.addon-row__amount {
  color: $m-ink;
  font-size: 13px;
  font-weight: 600;
}

.addon-row__paid {
  color: $m-muted;
  font-size: 12px;
}

.addon-note {
  margin-top: 10rpx;
  color: $m-muted;
  font-size: 12px;
}

/* B2.7-3 线上预订加购 */
.section__more--link {
  color: $m-brand;
}

.addon-empty {
  padding: 16rpx 26rpx;
  border: 1rpx dashed $m-line;
  border-radius: 18rpx;
  color: $m-muted;
  font-size: 12px;
}

.addon-row__action {
  margin-top: 8rpx;
  color: $m-brand;
  font-size: 12px;
}

.reserve-panel {
  margin-top: 16rpx;
  padding: 20rpx;
  border: 1rpx solid $m-brandline;
  border-radius: 20rpx;
  background: $m-tint;
}

.reserve-panel__title {
  color: $m-ink;
  font-size: 12px;
  font-weight: 600;
}

.reserve-empty {
  margin-top: 10rpx;
  color: $m-muted;
  font-size: 12px;
}

.reserve-item {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 14rpx;
  margin-top: 12rpx;
  padding: 16rpx;
  border: 1rpx solid $m-line;
  border-radius: 16rpx;
  background: $m-card;
}

.reserve-item--off {
  opacity: 0.6;
}

.reserve-item__body {
  flex: 1;
  min-width: 0;
}

.reserve-item__name {
  color: $m-ink;
  font-size: 13px;
  font-weight: 600;
}

.reserve-item__type {
  margin-left: 8rpx;
  padding: 2rpx 8rpx;
  border: 1rpx solid $m-line;
  border-radius: 6rpx;
  color: $m-muted;
  font-size: 12px;
  font-weight: 400;
}

.reserve-item__meta {
  display: flex;
  flex-wrap: wrap;
  gap: 10rpx;
  margin-top: 4rpx;
  color: $m-muted;
  font-size: 12px;
}

.reserve-item__rule {
  margin-top: 4rpx;
  color: $m-muted;
  font-size: 12px;
}

.reserve-item__side {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 4rpx;
  white-space: nowrap;
}

.reserve-item__price {
  color: $m-ink;
  font-size: 13px;
  font-weight: 650;
}

.reserve-item__state {
  color: $m-muted;
  font-size: 12px;
}

.reserve-item__state--off {
  color: $m-muted;
  white-space: normal;
  max-width: 220rpx;
  text-align: right;
}

.reserve-sizes {
  display: flex;
  flex-wrap: wrap;
  gap: 10rpx;
  margin-top: 10rpx;
}

.reserve-size {
  min-width: 52rpx;
  padding: 6rpx 14rpx;
  border: 1rpx solid $m-line;
  border-radius: 10rpx;
  color: $m-muted;
  font-size: 12px;
  text-align: center;
}

.reserve-size--on {
  border-color: $m-brand;
  color: $m-brand;
  background: $m-card;
}

.reserve-note {
  margin-top: 10rpx;
  width: 100%;
  height: 60rpx;
  padding: 0 14rpx;
  border: 1rpx solid $m-line;
  border-radius: 12rpx;
  background-color: #0d1416;
  color: $m-ink;
  font-size: 12px;
  line-height: 60rpx;
  box-sizing: border-box;
}

.reserve-stepper {
  display: flex;
  align-items: center;
  gap: 8rpx;
}

.reserve-step {
  width: 44rpx;
  height: 44rpx;
  border-radius: 10rpx;
  border: 1rpx solid $m-line;
  background: $m-card;
  color: $m-ink;
  font-size: 14px;
  display: flex;
  align-items: center;
  justify-content: center;
}

.reserve-qty {
  min-width: 34rpx;
  text-align: center;
  color: $m-ink;
  font-size: 13px;
}

.reserve-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16rpx;
  margin-top: 16rpx;
}

.reserve-footer__label {
  color: $m-muted;
  font-size: 12px;
}

.reserve-footer__amount {
  margin-left: 10rpx;
  color: $m-amber;
  font-size: 13px;
  font-weight: 650;
}

.reserve-footer__btn {
  min-width: 220rpx;
  height: 76rpx;
  line-height: 76rpx;
  font-size: 13px;
}

.row {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 20rpx;
  padding: 18rpx 0;
  border-bottom: 1rpx solid $m-line;
}

.row:last-child {
  border-bottom: none;
}

.row__label {
  color: $m-muted;
  font-size: 12px;
}

.row__value {
  flex: 1;
  text-align: right;
  color: $m-ink2;
  font-size: 13px;
  word-break: break-all;
}

.bar__amount {
  width: 180rpx;
  flex: none;
}

.bar__label {
  color: $m-muted;
  font-size: 12px;
}

.bar__value {
  color: $m-ink;
  font-size: 15px;
  font-weight: 650;
}

.flex1 {
  flex: 1;
}

/* 支付失败：inline 红条贴在底部主按钮上方，不遮挡票根 */
.pay-error {
  position: fixed;
  left: 0;
  right: 0;
  bottom: calc(150rpx + env(safe-area-inset-bottom));
  z-index: 21;
  margin: 0 $m-page-x;
  padding: 12rpx 20rpx;
  border: 1rpx solid $m-redline;
  border-radius: 8rpx;
  background: rgba(38, 20, 20, 0.96);
  color: $m-red;
  font-size: 12px;
  line-height: 1.5;
}

/* 三态（默认 / 加载 / 禁用）宽度不跳 */
.pay-btn {
  gap: 12rpx;
}

.sh-nav__more {
  width: 64rpx;
  height: 64rpx;
  display: flex;
  align-items: center;
  justify-content: center;
  border: 1rpx solid $i-line;
  border-radius: 50%;
  background: rgba(255, 255, 255, 0.03);
  color: $i-ink-2;
  font-family: $i-mono;
  font-size: 13px;
  letter-spacing: 0.06em;
}

.head-skeleton {
  height: 180rpx;
  margin-top: 24rpx;
}

.error {
  padding: 80rpx 24rpx;
  color: $m-red;
  font-size: 13px;
  text-align: center;
}

.retry {
  width: 220rpx;
  height: 76rpx;
  margin: 24rpx auto 0;
  font-size: 13px;
}

@media (max-width: 340px) {
  /* 320：票根只留 厅/人数、总价/已支付 + 核销码；其余进下方「订单信息」 */
  .tk-grid__g--extra {
    display: none;
  }

  .tk-title {
    font-size: 22px;
  }

  .tk-date {
    font-size: 18px;
  }

  .tk-time__value {
    font-size: 22px;
  }

  .tk-grid {
    margin-top: 8rpx;
  }

  .tk-grid__g {
    padding: 6rpx 0 6rpx 14rpx;
  }

  .tk-code {
    margin-top: 10rpx;
    padding-top: 10rpx;
  }

  .tk-code__b {
    font-size: 36px;
  }

  .prep-steps {
    margin-top: 18rpx;
    padding: 16rpx 20rpx;
  }

  .count-row {
    margin-top: 18rpx;
  }

  .pay-error {
    bottom: calc(146rpx + env(safe-area-inset-bottom));
  }
}
</style>
