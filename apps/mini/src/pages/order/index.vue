<script setup lang="ts">
import { computed, ref } from 'vue';
import { onLoad } from '@dcloudio/uni-app';
import type { PublicSlot, Theme, ThemeSlotAddon } from '@storyhouse/types';
import { api, ensureLogin } from '@/utils/api';
import { DEMO_MODE } from '@/utils/features';
import { money, timeOf, dateLabel } from '@/utils/format';
import { resolveShopContext } from '@/utils/shop-context';
import {
  depositPreview,
  orderModeOf,
  packageSeats,
  type OrderMode,
} from '@/utils/order-pricing';
import { contentSummary, resolveContentFlags } from '@/utils/content-flags';
import ContentNoticeSheet from '@/components/ContentNoticeSheet.vue';

const slotId = ref('');
const themeId = ref('1');
const date = ref('');
const shopId = ref('');
const mode = ref<OrderMode>('GROUP');
const shareNo = ref('');
const qrScene = ref('');
const qrCodeId = ref('');
const theme = ref<Theme | null>(null);
const slot = ref<PublicSlot | null>(null);
const seats = ref(2);
const savedContact = uni.getStorageSync('sh_contact') as { name?: string; phone?: string } | '';
const contactName = ref(savedContact ? (savedContact.name ?? '') : '');
const contactPhone = ref(savedContact ? (savedContact.phone ?? '') : '');
const rulesAccepted = ref(false);
const noticeOpen = ref(false);
const submitting = ref(false);
const loading = ref(true);
const error = ref('');
/** 预校验/通道失败统一 inline 红条，不用全屏 toast 盖住票根 */
const payError = ref('');
const focusedField = ref<'name' | 'phone' | ''>('');
const fieldErrors = ref<{ name: string; phone: string }>({ name: '', phone: '' });
const motionOn = ref(uni.getStorageSync('sh_motion') !== 'off');
const rootClass = computed(() => (motionOn.value ? 'sh-page' : 'sh-page reduce-motion'));
const isPackage = computed(() => mode.value === 'PACKAGE');
/** C-07：包场固定满员且不可改人数，金额取包场价 */
const orderSeats = computed(() =>
  slot.value && isPackage.value ? packageSeats(slot.value) : seats.value,
);
const total = computed(() => {
  if (!slot.value) return 0;
  return isPackage.value
    ? (slot.value.packagePrice ?? 0)
    : (slot.value.seatPrice ?? 0) * seats.value;
});
/** 定金与后端 calcDeposit 同口径：拼场不再拿总价当定金，尾款 = 总价 − 定金 */
const deposit = computed(() => {
  if (!slot.value) return 0;
  return depositPreview(total.value, slot.value.depositType, slot.value.depositValue);
});
/** 到店尾款：1 人单与多人单统一口径 */
const balance = computed(() => Math.max(0, total.value - deposit.value));
/** 内容提示与适龄提示合并进现有唯一勾选，不新增勾选框（P0-4） */
const contentFlags = computed(() => resolveContentFlags(theme.value?.ageNotice));
const noticeSummary = computed(() => contentSummary(contentFlags.value));

/** B2.7 本场可加购项：开关开启时可在线预订（不预付，到店付款）；关闭时只读展示 */
const slotAddons = ref<ThemeSlotAddon[]>([]);
const addonNotice = ref('');
const addonOnlineEnabled = ref(false);
interface AddonPick {
  qty: number;
  size: string;
  note: string;
}
const addonPicks = ref<Record<string, AddonPick>>({});

async function loadSlotAddons(): Promise<void> {
  if (!slotId.value) return;
  try {
    const res = await api.themeAddons(themeId.value, slotId.value);
    slotAddons.value = res.data.addons ?? [];
    addonNotice.value = res.data.notice ?? '';
    addonOnlineEnabled.value = res.data.onlinePurchaseEnabled === true;
    const picks: Record<string, AddonPick> = {};
    for (const addon of slotAddons.value) {
      picks[addon.id] = { qty: 0, size: addon.sizes?.[0] ?? '', note: '' };
    }
    addonPicks.value = picks;
  } catch {
    slotAddons.value = [];
  }
}

function pickOf(addon: ThemeSlotAddon): AddonPick {
  if (!addonPicks.value[addon.id]) {
    addonPicks.value[addon.id] = { qty: 0, size: addon.sizes?.[0] ?? '', note: '' };
  }
  return addonPicks.value[addon.id];
}

/** 名称已含类型时不重复渲染类型标签（“精妆 精妆”“开场跟拍 跟拍”） */
function addonTypeOf(addon: ThemeSlotAddon): string {
  const name = String(addon.name ?? '').trim();
  const label = String(addon.skuTypeLabel ?? '').trim();
  if (!label) return '';
  if (name.includes(label) || label.includes(name)) return '';
  return label;
}

function addonSelectable(addon: ThemeSlotAddon): boolean {
  return (
    addonOnlineEnabled.value &&
    addon.onlineReservable === true &&
    !addon.soldOut &&
    !addon.blockedReason
  );
}

function changeAddonQty(addon: ThemeSlotAddon, delta: number): void {
  if (!addonSelectable(addon)) return;
  const pick = pickOf(addon);
  const max = Math.max(1, Math.min(20, addon.remaining));
  pick.qty = Math.min(max, Math.max(0, pick.qty + delta));
}

/** 加购合计只做展示，不计入票款支付；到店付款 */
const addonTotal = computed(() =>
  slotAddons.value.reduce(
    (sum, addon) => sum + (addonPicks.value[addon.id]?.qty ?? 0) * addon.price,
    0,
  ),
);

const addonItems = computed(() =>
  slotAddons.value
    .map((addon) => ({ addon, pick: addonPicks.value[addon.id] }))
    .filter((item) => (item.pick?.qty ?? 0) > 0)
    .map((item) => ({
      skuId: item.addon.id,
      qty: item.pick!.qty,
      size: item.pick!.size || undefined,
      note: item.pick!.note.trim() || undefined,
    })),
);

const addonSelectedText = computed(() =>
  addonItems.value.length ? `另到店付款 ${money(addonTotal.value)}` : '',
);

function openContentNotice(): void {
  noticeOpen.value = true;
  void api
    .trackEvent({
      event: 'content_notice_open',
      themeId: themeId.value,
      shopId: theme.value?.shopId,
      slotId: slotId.value,
      source: 'mini',
      props: { code: contentFlags.value.map((flag) => flag.code) },
    })
    .catch(() => undefined);
}

function goBack(): void {
  uni.navigateBack();
}

function step(delta: number): void {
  if (isPackage.value) return;
  const min = 1;
  const max = slot.value ? Math.min(slot.value.remainingSeats, 8) : 8;
  seats.value = Math.min(max, Math.max(min, seats.value + delta));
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

function validate(): boolean {
  const errors = { name: '', phone: '' };
  if (!contactName.value.trim()) {
    errors.name = '请填写联系人姓名';
  }
  if (!/^1\d{10}$/.test(contactPhone.value.trim())) {
    errors.phone = '请填 11 位手机号';
  }
  fieldErrors.value = errors;
  return !errors.name && !errors.phone;
}

async function submit(): Promise<void> {
  if (!rulesAccepted.value) {
    uni.showToast({ title: '请先勾选规则与适龄提示', icon: 'none' });
    return;
  }
  if (!slot.value) return;
  if (!validate()) {
    return;
  }
  payError.value = '';
  submitting.value = true;
  try {
    await ensureLogin();
    const created = await api.createOrder({
      slotId: slot.value.id,
      mode: mode.value,
      seats: orderSeats.value,
      contactName: contactName.value,
      contactPhone: contactPhone.value,
      rulesAccepted: true,
      idempotencyKey: `mini-${slot.value.id}-${Date.now()}`,
      shareNo: shareNo.value || undefined,
      qrCodeId: qrCodeId.value || undefined,
    });
    uni.setStorageSync('sh_contact', {
      name: contactName.value.trim(),
      phone: contactPhone.value.trim(),
    });

    // B2.7-3：票款下单成功后提交加购预订（只占容量、不预付，到店付款）。
    // 预订失败不回滚票款订单，提示后可到订单详情重试或到店加购。
    if (addonItems.value.length) {
      try {
        await api.reserveAddons(
          created.data.orderId,
          addonItems.value,
          `mini-addon-${created.data.orderId}-${Date.now()}`,
        );
      } catch (addonError) {
        uni.showToast({
          title: `加购预订未成功：${(addonError as Error).message}`,
          icon: 'none',
          duration: 2500,
        });
      }
    }

    // 演示模式：由服务端模拟支付并回写订单状态；客户端不直接调用回调、不自行宣布成功
    if (DEMO_MODE) {
      await api.prepay(created.data.orderId);
      await api.settleDemoOrder(created.data.orderId);
      uni.redirectTo({ url: `/pages/success/index?orderId=${created.data.orderId}` });
      return;
    }

    // 生产：真实支付通道接入后在此调用 uni.requestPayment，并以服务端订单状态为准
    uni.redirectTo({ url: `/pages/order-detail/index?orderId=${created.data.orderId}` });
  } catch (err) {
    // 过期场次/售罄等预校验失败：inline 提示 + 轻震，不弹全屏 toast
    payError.value = (err as Error).message || '下单未完成，请重试';
    vibrateOnError();
  } finally {
    submitting.value = false;
  }
}

onLoad(async (options) => {
  slotId.value = String(options?.slotId ?? '');
  themeId.value = String(options?.themeId ?? '1');
  date.value = String(options?.date ?? '');
  shopId.value = String(options?.shopId ?? '');
  mode.value = options?.mode === 'PACKAGE' ? 'PACKAGE' : 'GROUP';
  shareNo.value = String(options?.shareNo ?? '');
  qrScene.value = String(options?.qr ?? '');
  if (qrScene.value) {
    // 物料码归因：解析 scene 后随订单提交 qrCodeId，失败不阻断下单
    try {
      const qr = await api.resolveQr(qrScene.value);
      qrCodeId.value = qr.data.qrCodeId;
    } catch {
      qrCodeId.value = '';
    }
  }
  try {
    if (slotId.value) {
      const slotRes = await api.getPublicSlot(slotId.value);
      slot.value = slotRes.data;
      themeId.value = slotRes.data.themeId;
    } else {
      if (!shopId.value) {
        const context = await resolveShopContext({ shareNo: shareNo.value, scene: qrScene.value });
        shopId.value = context?.shopId ?? '';
      }
      if (!shopId.value) {
        throw new Error('请扫描门店或海报上的小程序码进入');
      }
      const listRes = await api.listSlots(shopId.value, themeId.value, date.value);
      slot.value = listRes.data[0] ?? null;
      if (slot.value) {
        themeId.value = slot.value.themeId;
      }
    }
    const themeRes = await api.getTheme(themeId.value);
    theme.value = themeRes.data;
    await loadSlotAddons();
    if (slot.value) {
      // 场次售卖模式是唯一权威：包场场次一律按包场下单，避免旧链接缺 mode 时价格与人数口径错（C-07）
      mode.value = orderModeOf(slot.value.saleMode);
      // 包场人数固定满员；拼场沿用默认 2 人（不超过余位）
      seats.value = isPackage.value
        ? packageSeats(slot.value)
        : Math.min(2, Math.max(1, slot.value.remainingSeats));
      if (isPackage.value && slot.value.soldSeats > 0) {
        error.value = '这场已经有人拼场，只能拼场下单';
      }
    }
  } catch (err) {
    error.value = (err as Error).message;
  } finally {
    loading.value = false;
  }
});
</script>

<template>
  <view :class="rootClass">
    <view class="sh-nav">
      <view class="sh-nav__back" @tap="goBack">‹</view>
      <view class="sh-nav__title">入场登记</view>
      <view class="nav-space" />
    </view>

    <view v-if="loading" class="skeleton card" />
    <view v-else-if="error" class="error">{{ error }}</view>
    <template v-else-if="theme && slot">
      <view class="card enter">
        <view class="card__kicker" data-micro-label>本场信息 / ENTRY</view>
        <view class="card__title">{{ theme.name }}</view>
        <view class="card__meta"
          >{{ dateLabel(slot.startAt) }} · {{ timeOf(slot.startAt) }} · {{ slot.roomName }}</view
        >
        <view class="card__tags">
          <text class="sh-chip sh-chip--on">{{ isPackage ? '包场' : '拼场' }}</text>
          <template v-if="isPackage">
            <text class="sh-chip">满员 {{ orderSeats }} 人</text>
            <text class="sh-chip">整场锁定</text>
          </template>
          <template v-else>
            <text class="sh-chip">{{ slot.minPlayers }} 人成局</text>
            <text v-if="Math.max(0, slot.minPlayers - slot.soldSeats) > 0" class="sh-chip">
              还差 {{ Math.max(0, slot.minPlayers - slot.soldSeats) }} 人
            </text>
          </template>
        </view>
        <view class="card__note">登记后进入支付；角色在本场核销后发放。</view>
      </view>

      <view class="section">
        <view class="section__title">选择人数</view>
        <view v-if="isPackage" class="stepper">
          <view class="stepper__value sh-mono">{{ orderSeats }}</view>
          <view class="stepper__hint">包场 · 满员 {{ orderSeats }} 人，不可修改</view>
        </view>
        <view v-else class="stepper">
          <view class="stepper__btn" @tap="step(-1)">−</view>
          <view class="stepper__value sh-mono">{{ seats }}</view>
          <view class="stepper__btn" @tap="step(1)">+</view>
          <view class="stepper__hint">上限 {{ Math.min(slot.remainingSeats, 8) }} 人</view>
        </view>
      </view>

      <view class="section">
        <view class="section__title">联系人</view>
        <view class="field">
          <text class="field__label">姓名</text>
          <view class="field__control">
            <input
              v-model="contactName"
              class="field__input"
              :class="{
                'field__input--focus': focusedField === 'name',
                'field__input--error': !!fieldErrors.name,
              }"
              placeholder="用于现场核对"
              placeholder-class="input-placeholder"
              :cursor-spacing="20"
              adjust-position
              @focus="focusedField = 'name'"
              @blur="focusedField = ''"
            />
            <view v-if="fieldErrors.name" class="field__error">{{ fieldErrors.name }}</view>
          </view>
        </view>
        <view class="field">
          <text class="field__label">手机号</text>
          <view class="field__control">
            <input
              v-model="contactPhone"
              class="field__input sh-mono"
              :class="{
                'field__input--focus': focusedField === 'phone',
                'field__input--error': !!fieldErrors.phone,
              }"
              type="number"
              maxlength="11"
              placeholder="接收成局通知"
              placeholder-class="input-placeholder"
              :cursor-spacing="20"
              adjust-position
              @focus="focusedField = 'phone'"
              @blur="focusedField = ''"
            />
            <view v-if="fieldErrors.phone" class="field__error">{{ fieldErrors.phone }}</view>
          </view>
        </view>
      </view>

      <view v-if="slotAddons.length" class="section addons">
        <view class="section__head">
          <text class="section__title">本场可加购</text>
          <text class="section__more">{{
            addonOnlineEnabled ? '在线预订 · 到店付款' : '到店加购'
          }}</text>
        </view>
        <view
          v-for="addon in slotAddons"
          :key="addon.id"
          class="addon"
          :class="{ 'addon--off': addon.soldOut || Boolean(addon.blockedReason) }"
        >
          <view class="addon__body">
            <view class="addon__name">
              {{ addon.name }}
              <text v-if="addonTypeOf(addon)" class="addon__type">{{ addonTypeOf(addon) }}</text>
            </view>
            <view class="addon__meta">
              <text v-if="addon.durationMin > 0">{{ addon.durationMin }} 分钟</text>
              <text v-if="addon.suggestArriveAt"
                >建议 {{ timeOf(addon.suggestArriveAt) }} 到店</text
              >
              <text v-if="addon.depositAmount > 0"
                >押金 {{ money(addon.depositAmount) }}（另计）</text
              >
            </view>
            <view class="addon__rule">{{ addon.refundRuleText }}</view>

            <template v-if="addonSelectable(addon) && pickOf(addon).qty > 0">
              <view v-if="addon.sizes && addon.sizes.length" class="addon__sizes">
                <text
                  v-for="size in addon.sizes"
                  :key="size"
                  class="addon-size"
                  :class="{ 'addon-size--on': pickOf(addon).size === size }"
                  @tap="pickOf(addon).size = size"
                >
                  {{ size }}
                </text>
              </view>
              <input
                v-model="addonPicks[addon.id].note"
                class="addon__note-input"
                placeholder="备注（如过敏、发长、拍摄偏好；选填）"
                placeholder-class="input-placeholder"
                :maxlength="60"
                :cursor-spacing="20"
                adjust-position
              />
            </template>
          </view>
          <view class="addon__side">
            <text class="addon__price sh-mono">{{ money(addon.price) }}</text>
            <text v-if="addon.soldOut" class="addon__state addon__state--off">{{
              addon.soldOutText
            }}</text>
            <text v-else-if="addon.blockedReason" class="addon__state addon__state--off">{{
              addon.blockedReason
            }}</text>
            <template v-else-if="addonSelectable(addon)">
              <view class="addon__stepper">
                <view class="addon__step" @tap.stop="changeAddonQty(addon, -1)">−</view>
                <text class="addon__qty sh-mono">{{ pickOf(addon).qty }}</text>
                <view class="addon__step" @tap.stop="changeAddonQty(addon, 1)">+</view>
              </view>
              <text class="addon__state">余 {{ addon.remaining }} 位</text>
            </template>
            <text v-else class="addon__state sh-mono">余 {{ addon.remaining }} 位</text>
          </view>
        </view>
        <view class="addon__note">
          {{ addonOnlineEnabled ? '在线预订不预付，到店付款；最终以门店确认为准' : addonNotice }}
        </view>
      </view>

      <view class="section fee">
        <view class="fee__row">
          <text>{{ isPackage ? '包场费用' : '拼场费用' }}</text>
          <text class="sh-mono">{{ money(total) }}</text>
        </view>
        <view class="fee__row">
          <text>{{ isPackage ? '线上定金（预计）' : '线上定金' }}</text>
          <text class="sh-mono">{{ money(deposit) }}</text>
        </view>
        <view class="fee__row">
          <text>到店尾款</text>
          <text class="sh-mono">{{ money(balance) }}</text>
        </view>
        <view v-if="addonItems.length" class="fee__row fee__row--addon">
          <text>加购（{{ addonItems.length }} 项 · 到店付款）</text>
          <text class="sh-mono">{{ money(addonTotal) }}</text>
        </view>
        <view class="fee__tip">
          {{
            isPackage
              ? '包场锁定整场名额，开场前 4 小时可退；定金与尾款以支付页和门店规则为准。'
              : '未成局自动原路退款；到店尾款以门店规则为准。'
          }}
          <template v-if="addonItems.length">加购服务不预付，到店付款并以门店确认为准。</template>
        </view>
      </view>

      <view v-if="contentFlags.length" class="notice-line" @tap="openContentNotice">
        <text class="notice-line__text">本场含 {{ noticeSummary }}</text>
        <text class="notice-line__more">查看全部 ›</text>
      </view>

      <view
        class="rules"
        :class="{ 'rules--on': rulesAccepted }"
        @tap="rulesAccepted = !rulesAccepted"
      >
        <view class="rules__box">{{ rulesAccepted ? '✓' : '' }}</view>
        <view class="rules__text">
          {{
            isPackage
              ? '我已阅读并同意适龄提示、开场前 4 小时退改规则与包场订单退款说明'
              : '我已阅读并同意适龄提示、开场前 4 小时退改规则与拼场未成局自动退款说明'
          }}<template v-if="noticeSummary">；本场含 {{ noticeSummary }}，已了解内容提示</template>
        </view>
      </view>

      <view v-if="payError" class="pay-error">{{ payError }}</view>

      <view class="sh-bottom-bar">
        <view>
          <view class="price__label">线上定金</view>
          <view class="price__value sh-mono">{{ money(deposit) }}</view>
          <view class="price__addon">总价 {{ money(total) }} · 尾款 {{ money(balance) }}</view>
          <view v-if="addonSelectedText" class="price__addon">{{ addonSelectedText }}</view>
        </view>
        <view
          class="sh-btn flex1"
          :class="{ 'sh-btn--disabled': !rulesAccepted || submitting }"
          @tap="submit"
        >
          {{ submitting ? '提交中…' : '去支付' }}
        </view>
      </view>

      <ContentNoticeSheet
        :visible="noticeOpen"
        :flags="contentFlags"
        :age-notice="theme.ageNotice"
        @close="noticeOpen = false"
      />
    </template>
  </view>
</template>

<style lang="scss" scoped>
.nav-space {
  width: 64rpx;
}

.card {
  margin-top: 20rpx;
  padding: 26rpx;
  border: 1rpx solid rgba(230, 180, 92, 0.2);
  background: linear-gradient(150deg, #17241f, #0d1512);
  border-radius: 6rpx;
}

.card__kicker {
  font-family: $i-mono;
  font-size: 9px;
  letter-spacing: 0.18em;
  color: $i-gold;
}

.card__title {
  margin-top: 10rpx;
  color: $i-ink;
  font-family: 'Noto Serif CJK SC', 'Songti SC', serif;
  font-size: 21px;
  letter-spacing: 0.04em;
}

.card__meta {
  margin-top: 6rpx;
  color: $i-muted;
  font-size: 13px;
}

.card__note {
  margin-top: 16rpx;
  padding-top: 14rpx;
  border-top: 1rpx dashed rgba(230, 180, 92, 0.22);
  font-size: 12px;
  line-height: 1.6;
  color: $i-ink-2;
}

.card__tags {
  margin-top: 16rpx;
  display: flex;
  gap: 12rpx;
  flex-wrap: wrap;
}

/* 全局 chip 22rpx 在 320 会掉到 9px，这里按信息文本抬到 12px */
.card__tags .sh-chip {
  font-size: 12px;
}

.section {
  margin-top: 32rpx;
}

.section__title {
  color: $m-ink;
  font-size: 13px;
  font-weight: 650;
  margin-bottom: 14rpx;
}

/* B2.7-1 加购块标题行：标题与「到店加购」两端对齐，避免挤在一起 */
.section__head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  margin-bottom: 14rpx;
}

.section__head .section__title {
  margin-bottom: 0;
}

.section__more {
  color: $m-muted;
  font-size: 12px;
}

.stepper {
  display: flex;
  align-items: center;
  gap: 18rpx;
}

.stepper__btn {
  width: 72rpx;
  height: 72rpx;
  border-radius: 20rpx;
  border: 1rpx solid $m-line;
  background: $m-card;
  color: $m-ink;
  font-size: 17px;
  display: flex;
  align-items: center;
  justify-content: center;
}

.stepper__value {
  width: 84rpx;
  text-align: center;
  color: $m-ink;
  font-size: 18px;
  font-weight: 650;
}

.stepper__hint {
  color: $m-muted;
  font-size: 12px;
}

.field {
  display: flex;
  align-items: flex-start;
  gap: 18rpx;
  margin-bottom: 18rpx;
}

.field__label {
  width: 128rpx;
  padding-top: 32rpx;
  color: $m-ink2;
  font-size: 13px;
  line-height: 40rpx;
}

.field__control {
  flex: 1;
  min-width: 0;
}

.field__input {
  width: 100%;
  height: 96rpx;
  padding: 0 28rpx;
  border: 1rpx solid $m-line;
  border-radius: 20rpx;
  background-color: #0d1416;
  color: $m-ink;
  font-size: 14px;
  line-height: 96rpx;
  box-sizing: border-box;
}

.field__input::placeholder {
  color: $m-muted;
}

.field__input--focus {
  border-color: $m-brand;
  box-shadow: 0 0 0 3rpx rgba(63, 209, 180, 0.22);
}

.field__input--error {
  border-color: $m-red;
}

.field__error {
  margin-top: 6rpx;
  color: $m-red;
  font-size: 12px;
  line-height: 36rpx;
}

.fee {
  padding: 22rpx;
  border: 1rpx solid $m-line;
  border-radius: 24rpx;
  background: $m-card;
}

/* B2.7-1 本场可加购（只读） */
.addon {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16rpx;
  padding: 20rpx;
  border: 1rpx solid $m-line;
  border-radius: 18rpx;
  background: $m-card;
}

.addon + .addon {
  margin-top: 12rpx;
}

.addon--off {
  opacity: 0.55;
}

.addon__body {
  flex: 1;
  min-width: 0;
}

.addon__name {
  color: $m-ink;
  font-size: 13px;
  font-weight: 600;
}

.addon__type {
  margin-left: 8rpx;
  padding: 2rpx 8rpx;
  border: 1rpx solid $m-line;
  border-radius: 6rpx;
  color: $m-muted;
  font-size: 12px;
  font-weight: 400;
}

.addon__meta {
  display: flex;
  flex-wrap: wrap;
  gap: 12rpx;
  margin-top: 6rpx;
  color: $m-muted;
  font-size: 12px;
}

.addon__rule {
  margin-top: 6rpx;
  color: $m-muted;
  font-size: 12px;
}

.addon__side {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 4rpx;
  white-space: nowrap;
}

.addon__price {
  color: $m-ink;
  font-size: 14px;
  font-weight: 650;
}

.addon__state {
  color: $m-muted;
  font-size: 12px;
}

.addon__state--off {
  color: $m-muted;
}

.addon__note {
  margin-top: 10rpx;
  color: $m-muted;
  font-size: 12px;
}

/* B2.7-3 线上预订：尺码、备注与数量步进 */
.addon__sizes {
  display: flex;
  flex-wrap: wrap;
  gap: 10rpx;
  margin-top: 10rpx;
}

.addon-size {
  min-width: 56rpx;
  padding: 6rpx 14rpx;
  border: 1rpx solid $m-line;
  border-radius: 10rpx;
  color: $m-muted;
  font-size: 12px;
  text-align: center;
}

.addon-size--on {
  border-color: $m-brand;
  color: $m-brand;
  background: $m-tint;
}

.addon__note-input {
  margin-top: 10rpx;
  width: 100%;
  height: 64rpx;
  padding: 0 16rpx;
  border: 1rpx solid $m-line;
  border-radius: 12rpx;
  background-color: #0d1416;
  color: $m-ink;
  font-size: 12px;
  line-height: 64rpx;
  box-sizing: border-box;
}

.addon__stepper {
  display: flex;
  align-items: center;
  gap: 8rpx;
  margin-top: 4rpx;
}

.addon__step {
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

.addon__qty {
  min-width: 36rpx;
  text-align: center;
  color: $m-ink;
  font-size: 13px;
}

.fee__row--addon {
  color: $m-amber;
}

.price__addon {
  margin-top: 2rpx;
  color: $m-muted;
  font-size: 12px;
}

.fee__row {
  display: flex;
  justify-content: space-between;
  color: $m-ink2;
  font-size: 13px;
  padding: 6rpx 0;
}

.fee__tip {
  margin-top: 10rpx;
  color: $m-muted;
  font-size: 12px;
  line-height: 1.5;
}

.notice-line {
  margin-top: 24rpx;
  display: flex;
  align-items: center;
  gap: 10rpx;
  color: $m-amber;
  font-size: 13px;
}

.notice-line__text {
  flex: 1;
  min-width: 0;
}

.notice-line__more {
  color: $m-amber;
  font-size: 12px;
}

.rules {
  margin-top: 18rpx;
  display: flex;
  gap: 14rpx;
  padding: 18rpx;
  border: 1rpx solid $m-line;
  border-radius: 20rpx;
  background: $m-card-2;
}

.rules--on {
  border-color: $m-brandline;
  background: $m-tint;
}

.rules__box {
  width: 40rpx;
  height: 40rpx;
  border-radius: 10rpx;
  border: 1rpx solid $m-line;
  color: $m-on-brand;
  background: $m-card;
  font-size: 13px;
  display: flex;
  align-items: center;
  justify-content: center;
}

.rules--on .rules__box {
  background: $m-brand;
  border-color: $m-brand;
}

.rules__text {
  flex: 1;
  color: $m-muted;
  font-size: 12px;
  line-height: 1.7;
}

.sh-bottom-bar {
  justify-content: space-between;
}

.price__label {
  color: $m-muted;
  font-size: 12px;
}

.price__value {
  color: $m-amber;
  font-size: 17px;
  font-weight: 650;
}

.flex1 {
  flex: 1;
}

.error {
  margin-top: 30rpx;
  color: $m-red;
  font-size: 13px;
}

/* 预校验失败：贴在底栏上方，不遮挡票根与表单 */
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
  animation: sh-rise 160ms ease-out both;
}

@media (max-width: 340px) {
  .pay-error {
    bottom: calc(146rpx + env(safe-area-inset-bottom));
  }
}
</style>
