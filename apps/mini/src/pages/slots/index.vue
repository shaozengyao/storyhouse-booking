<script setup lang="ts">
import { computed, ref } from 'vue';
import { onLoad } from '@dcloudio/uni-app';
import type { Theme } from '@storyhouse/types';
import { api } from '@/utils/api';
import { dayChip, GROUP_STATE_LABELS, money, timeOf } from '@/utils/format';
import { resolveShopContext } from '@/utils/shop-context';
import { orderModeOf, packageDepositPreview, depositPreview } from '@/utils/order-pricing';
import type { PublicSlot } from '@storyhouse/types';

const themeId = ref('1');
const shopId = ref('');
const theme = ref<Theme | null>(null);
const activeDate = ref(dayChip(0).date);
const dates = ref(Array.from({ length: 7 }, (_, index) => dayChip(index)));
const slots = ref<PublicSlot[]>([]);
const loading = ref(true);
const error = ref('');
const selected = ref<PublicSlot | null>(null);
const sheetOpen = ref(false);
const shareNo = ref('');
const qrScene = ref('');
const targetSlotId = ref('');
const motionOn = ref(uni.getStorageSync('sh_motion') !== 'off');
const rootClass = computed(() => (motionOn.value ? 'sh-page' : 'sh-page reduce-motion'));
/** B2.7-3：本主题是否支持在线预订加购（到店付款），只做提示，不在此页选 SKU */
const addonOnlineHint = ref('');

/** 选场漏斗埋点：slotId 必须进 DTO，服务端据此落 object_type=slot；失败静默 */
function track(event: string, props?: Record<string, unknown>, slotId?: string): void {
  void api
    .trackEvent({
      event,
      themeId: themeId.value,
      shopId: shopId.value,
      slotId,
      source: 'mini',
      props: { ...props, shareNo: shareNo.value || null },
    })
    .catch(() => undefined);
}

async function loadSlots(): Promise<void> {
  loading.value = true;
  error.value = '';
  try {
    const res = await api.listSlots(shopId.value, themeId.value, activeDate.value);
    slots.value = res.data;
    if (targetSlotId.value) {
      const target = slots.value.find((item) => item.id === targetSlotId.value);
      targetSlotId.value = '';
      if (target) {
        openSheet(target);
      }
    }
  } catch (err) {
    error.value = (err as Error).message;
  } finally {
    setTimeout(() => {
      loading.value = false;
    }, 420);
  }
}

function chooseDate(date: string): void {
  activeDate.value = date;
  void loadSlots();
}

/** 受邀链接可能落在今天之外的日期：补一个日期 chip，保证落地即定位（PL-13） */
function ensureDateChip(startAt: string): string {
  const date = String(startAt).slice(0, 10);
  if (dates.value.some((item) => item.date === date)) {
    return date;
  }
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const target = new Date(String(startAt).replace(' ', 'T'));
  const offset = Math.round(
    (new Date(target.getFullYear(), target.getMonth(), target.getDate()).getTime() - today) /
      86400000,
  );
  dates.value = [dayChip(offset), ...dates.value];
  return date;
}

/** 场次状态文案：优先服务端下发，避免各页对 LOCKED 口径不一 */
function slotStateText(slot: PublicSlot): string {
  return slot.stateText || GROUP_STATE_LABELS[slot.groupState] || '可预订';
}

/** 不可订：使用服务端原因；拼场 LOCKED 在截止前仍可加入，不显示「已截止」 */
function slotBlockedReason(slot: PublicSlot): string | null {
  if (slot.orderable === false) {
    return slot.orderBlockedReason || '该场次当前不可预订，请选择其他场次';
  }
  return null;
}

/** PL-04 唯一差额口径：diff ≤ 0 时不再显示「还差 0 人」 */
function diffOf(slot: PublicSlot): number {
  if (slot.saleMode === 'PACKAGE') return 0;
  return Math.max(0, Number(slot.minPlayers ?? 0) - Number(slot.soldSeats ?? 0));
}

/** 拼场单座定金预览：与后端同口径，不再把票价当定金 */
function seatDepositOf(slot: PublicSlot): number {
  return depositPreview(Number(slot.seatPrice) || 0, slot.depositType, slot.depositValue);
}

function openSheet(slot: PublicSlot): void {
  const blocked = slotBlockedReason(slot);
  if (blocked) {
    uni.showToast({ title: blocked, icon: 'none' });
    return;
  }
  // 兼容未下发 orderable 的旧响应：包场已被订走 / 已成局仍拦截
  if (slot.orderable === undefined) {
    if (slot.saleMode === 'PACKAGE') {
      if (slot.soldSeats > 0) {
        uni.showToast({ title: '这场包场已被订走', icon: 'none' });
        return;
      }
      if (slot.status === 'CONFIRMED') {
        uni.showToast({ title: '该场次已成局', icon: 'none' });
        return;
      }
    } else if (slot.status === 'CONFIRMED' || slot.remainingSeats <= 0) {
      uni.showToast({ title: '该场次已成局', icon: 'none' });
      return;
    }
  }
  selected.value = slot;
  sheetOpen.value = true;
  track('slot_view', { mode: slot.saleMode }, slot.id);
}

function closeSheet(): void {
  sheetOpen.value = false;
}

function confirm(): void {
  if (!selected.value) return;
  track('slot_order_click', { mode: selected.value.saleMode }, selected.value.id);
  uni.navigateTo({
    url: `/pages/order/index?slotId=${selected.value.id}&themeId=${themeId.value}&date=${activeDate.value}&mode=${orderModeOf(selected.value.saleMode)}&shareNo=${shareNo.value}&qr=${qrScene.value}`,
  });
}

function goBack(): void {
  uni.navigateBack();
}

onLoad(async (options) => {
  if (options?.themeId) themeId.value = String(options.themeId);
  if (options?.shopId) shopId.value = String(options.shopId);
  if (options?.shareNo) shareNo.value = String(options.shareNo);
  if (options?.qr) qrScene.value = String(options.qr);
  if (options?.slotId) targetSlotId.value = String(options.slotId);
  if (shareNo.value) {
    // 分享进入：记录访问归因，失败不阻断选场
    void api
      .trackShareVisit({ shareNo: shareNo.value, entryScene: 'slots' })
      .catch(() => undefined);
  }
  // 受邀链接定位：以 slotId 为权威，落到对应日期并打开该场确认单，不停在今天 tab
  if (targetSlotId.value) {
    try {
      const targetRes = await api.getPublicSlot(targetSlotId.value);
      const target = targetRes.data;
      if (options?.themeId && String(options.themeId) !== target.themeId) {
        // 跨场次/跨主题分享：切到链接指向的主题，避免静默变成自然流量
        uni.showToast({ title: '已切换到邀请对应的场次', icon: 'none' });
      }
      themeId.value = target.themeId;
      activeDate.value = ensureDateChip(target.startAt);
    } catch {
      // 场次失效/下架：保留 themeId，由下方列表兜底
    }
  }
  try {
    const res = await api.getTheme(themeId.value);
    theme.value = res.data;
    if (!shopId.value) shopId.value = res.data.shopId;
  } catch {
    // 主题加载失败不阻断场次列表
  }
  if (!shopId.value) {
    // 兜底走门店上下文；仍无上下文则不请求任何门店数据（不默认落到 1 号店）
    const context = await resolveShopContext({ shareNo: shareNo.value, scene: qrScene.value });
    shopId.value = context?.shopId ?? '';
  }
  if (!shopId.value) {
    error.value = '请扫描门店或海报上的小程序码进入';
    loading.value = false;
    return;
  }
  // 加购可预订提示：失败不阻断选场
  void api
    .themeAddons(themeId.value)
    .then((res) => {
      const usable = (res.data.addons ?? []).filter((item) => item.onlineReservable);
      addonOnlineHint.value =
        res.data.onlinePurchaseEnabled && usable.length
          ? `本场可在线预订妆造/跟拍，到店付款 · ${usable
              .map((item) => item.name)
              .slice(0, 3)
              .join(' / ')}`
          : '';
    })
    .catch(() => {
      addonOnlineHint.value = '';
    });
  await loadSlots();
});
</script>

<template>
  <view :class="rootClass">
    <view class="sh-nav">
      <view class="sh-nav__back" @tap="goBack">‹</view>
      <view class="sh-nav__title">选场 · 对号入座</view>
      <view class="nav-space" />
    </view>

    <view class="theme-line">
      <text class="theme-line__name">{{ theme?.name ?? '场次列表' }}</text>
      <text class="theme-line__meta"
        >{{ theme?.durationMin ?? 120 }} 分钟 · {{ theme?.minPlayers }}–{{
          theme?.maxPlayers
        }}
        人</text
      >
    </view>

    <scroll-view scroll-x class="dates" :show-scrollbar="false">
      <view
        v-for="item in dates"
        :key="item.date"
        class="date"
        :class="{ 'date--on': item.date === activeDate }"
        @tap="chooseDate(item.date)"
      >
        <text class="date__week">{{ item.week }}</text>
        <text class="date__day sh-mono">{{ item.label }}</text>
      </view>
    </scroll-view>

    <view class="rule-bar">
      拼场：人满开场，未满自动退款 · 包场：锁定整场名额 · 开场前 4 小时可退
    </view>
    <view class="rule-bar rule-bar--mono">每张票对应一个场次；点一行看确认单。</view>
    <view v-if="addonOnlineHint" class="addon-hint">{{ addonOnlineHint }}</view>

    <view v-if="loading" class="list">
      <view v-for="i in 3" :key="i" class="slot skeleton" />
    </view>
    <view v-else-if="error" class="error">{{ error }}</view>
    <view v-else class="list">
      <view
        v-for="(slot, index) in slots"
        :key="slot.id"
        class="slot"
        :class="{ 'slot--off': slot.orderable === false }"
        :style="{ animationDelay: `${index * 42}ms` }"
        @tap="openSheet(slot)"
      >
        <view class="slot__head">
          <view class="slot__time sh-mono">{{ timeOf(slot.startAt) }}</view>
          <view class="slot__room"
            >{{ slot.roomName }} · {{ slot.saleMode === 'PACKAGE' ? '包场' : '拼场' }}</view
          >
          <view class="slot__state" :class="`state--${slot.groupState.toLowerCase()}`">
            {{ slotStateText(slot) }}
          </view>
        </view>
        <view class="slot__meta-row">
          <template v-if="slot.saleMode === 'PACKAGE'">
            <text class="slot__full">{{ slot.soldSeats > 0 ? '已被订走' : '整场可包' }}</text>
            <text class="slot__count sh-mono">满员 {{ slot.maxPlayers }} 人</text>
          </template>
          <template v-else>
            <text v-if="diffOf(slot) > 0" class="slot__diff">还差 {{ diffOf(slot) }} 人</text>
            <text
              v-else-if="slot.groupState === 'READY' || slot.status === 'CONFIRMED'"
              class="slot__full"
              >已成局</text
            >
            <text v-else class="slot__full">已满员，待成局</text>
            <text v-if="slot.groupDeadline" class="slot__deadline">
              {{ timeOf(slot.groupDeadline) }} 截止
            </text>
            <text class="slot__count sh-mono">已拼 {{ slot.soldSeats }}/{{ slot.maxPlayers }}</text>
          </template>
        </view>
        <view v-if="slot.saleMode === 'PACKAGE'" class="slot__foot">
          <view class="slot__price sh-mono"
            >{{ money(slot.packagePrice) }}<text class="unit">/场</text></view
          >
          <view class="slot__left">包场 · 共 {{ slot.maxPlayers }} 人</view>
        </view>
        <view v-else class="slot__foot">
          <view class="slot__price sh-mono"
            >{{ money(slot.seatPrice) }}<text class="unit">/人</text></view
          >
          <view class="slot__left"
            >余 {{ slot.remainingSeats }} 位 · 定金 {{ money(seatDepositOf(slot)) }}</view
          >
        </view>
      </view>
      <view v-if="!slots.length" class="empty">当天暂无可约场次，换个日期看看</view>
    </view>

    <view v-if="sheetOpen && selected" class="sheet-mask fade-in" @tap="closeSheet">
      <view class="sheet" @tap.stop>
        <view class="sheet__grip" />
        <view class="sheet__head">
          <view>
            <view class="sheet__title"
              >{{ timeOf(selected.startAt) }} · {{ selected.roomName }}</view
            >
            <view class="sheet__meta">
              {{
                selected.saleMode === 'PACKAGE'
                  ? `包场 · 共 ${selected.maxPlayers} 人`
                  : `已拼 ${selected.soldSeats}/${selected.maxPlayers} 人`
              }}
            </view>
          </view>
          <view class="sheet__close" @tap="closeSheet">×</view>
        </view>
        <template v-if="selected.saleMode === 'PACKAGE'">
          <view class="sheet__row">
            <text>包场价</text>
            <text class="sh-mono">{{ money(selected.packagePrice) }}/场</text>
          </view>
          <view class="sheet__row">
            <text>人数</text>
            <text class="sh-mono">满员 {{ selected.maxPlayers }} 人</text>
          </view>
          <view class="sheet__row">
            <text>线上定金</text>
            <text class="sh-mono">{{ money(packageDepositPreview(selected)) }}</text>
          </view>
          <view class="sheet__rule">包场锁定整场名额，开场前 4 小时可退，不支持部分退。</view>
          <view class="sh-btn" @tap="confirm">确认包场 · {{ money(selected.packagePrice) }}</view>
        </template>
        <template v-else>
          <view class="sheet__progress">
            <view class="slot__bar">
              <view
                class="slot__fill progress-grow"
                :style="{
                  width: `${Math.min(100, (selected.soldSeats / selected.maxPlayers) * 100)}%`,
                }"
              />
            </view>
            <text class="slot__count sh-mono"
              >{{ selected.soldSeats }}/{{ selected.maxPlayers }}</text
            >
          </view>
          <view class="sheet__row">
            <text>拼场价</text>
            <text class="sh-mono">{{ money(selected.seatPrice) }}/人</text>
          </view>
          <view class="sheet__row">
            <text>成局差额</text>
            <text class="sh-mono">
              {{ diffOf(selected) > 0 ? `还差 ${diffOf(selected)} 人` : '已满员，待成局' }}
            </text>
          </view>
          <view v-if="selected.groupDeadline" class="sheet__row">
            <text>拼场截止</text>
            <text class="sh-mono">{{ timeOf(selected.groupDeadline) }}</text>
          </view>
          <view class="sheet__rule">未达最小人数将自动全额退定金，1–3 个工作日原路到账。</view>
          <view class="sh-btn" @tap="confirm">确认拼场</view>
        </template>
      </view>
    </view>
  </view>
</template>

<style lang="scss" scoped>
.nav-space {
  width: 64rpx;
}

.theme-line {
  margin-top: 12rpx;
  display: flex;
  align-items: baseline;
  justify-content: space-between;
}

.theme-line__name {
  color: $m-ink;
  font-family: 'Noto Serif CJK SC', 'Songti SC', serif;
  font-size: 38rpx;
  letter-spacing: 0.04em;
}

.theme-line__meta {
  color: $m-muted;
  font-size: 21rpx;
}

.dates {
  margin-top: 24rpx;
  white-space: nowrap;
}

.date {
  display: inline-flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  width: 108rpx;
  height: 124rpx;
  margin-right: 14rpx;
  border: 1rpx solid $m-line;
  border-radius: 22rpx;
  background: $m-card;
}

.date--on {
  border-color: $m-brandline;
  background: $m-tint;
}

.date__week {
  color: $m-muted;
  font-size: 20rpx;
}

.date--on .date__week {
  color: $m-brand;
}

.date__day {
  margin-top: 4rpx;
  color: $m-ink;
  font-size: 26rpx;
  font-weight: 600;
}

.rule-bar {
  margin-top: 20rpx;
  padding: 14rpx 18rpx;
  border: 1rpx solid $m-line;
  border-radius: 16rpx;
  background: $m-card-2;
  color: $m-muted;
  font-size: 21rpx;
}

.rule-bar--mono {
  margin-top: 10rpx;
  border-color: $i-line-soft;
  background: transparent;
  font-family: $i-mono;
  font-size: 17rpx;
  letter-spacing: 0.04em;
  color: $i-faint;
}

/* B2.7-3：本主题支持在线预订加购的提示 */
.addon-hint {
  margin-top: 12rpx;
  padding: 12rpx 18rpx;
  border: 1rpx solid $m-brandline;
  border-radius: 16rpx;
  background: $m-tint;
  color: $m-brand;
  font-size: 20rpx;
}

.list {
  margin-top: 22rpx;
  display: flex;
  flex-direction: column;
  gap: 18rpx;
}

.slot {
  position: relative;
  padding: 22rpx 24rpx;
  border: 1rpx solid rgba(230, 180, 92, 0.22);
  border-radius: 6rpx;
  background: linear-gradient(150deg, #17241f, #0d1512);
  animation: sh-rise 500ms cubic-bezier(0.16, 1, 0.3, 1) both;
}

.slot--off {
  opacity: 0.6;
}

.slot__head {
  display: flex;
  align-items: center;
  gap: 14rpx;
  padding-bottom: 14rpx;
  border-bottom: 1rpx dashed rgba(230, 180, 92, 0.22);
}

.slot__time {
  color: $i-gold;
  font-size: 34rpx;
  font-weight: 650;
}

.slot__room {
  flex: 1;
  color: $m-muted;
  font-size: 22rpx;
}

.slot__state {
  padding: 4rpx 14rpx;
  border-radius: 999rpx;
  font-size: 19rpx;
  border: 1rpx solid $m-line;
  color: $m-muted;
}

.state--waiting {
  border-color: $m-amberline;
  background: $m-amber-bg;
  color: $m-amber;
}

.state--ready {
  border-color: $m-blueline;
  background: $m-blue-bg;
  color: $m-blue;
}

.slot__meta-row {
  margin-top: 18rpx;
  display: flex;
  align-items: baseline;
  gap: 14rpx;
}

.slot__diff {
  color: $m-amber;
  font-size: 23rpx;
  font-weight: 600;
}

.slot__full {
  color: $m-muted;
  font-size: 23rpx;
}

.slot__deadline {
  color: $m-faint;
  font-size: 20rpx;
}

/* PL-04 禁止渐变进度：卡片内不再渲染进度条，仅保留文本口径 */

.slot__bar {
  flex: 1;
  height: 10rpx;
  border-radius: 999rpx;
  background: $m-card-2;
  overflow: hidden;
}

.slot__fill {
  height: 100%;
  border-radius: 999rpx;
  background: linear-gradient(90deg, $m-brand, $m-amber);
}

.slot__count {
  color: $m-muted;
  font-size: 21rpx;
}

.slot__foot {
  margin-top: 16rpx;
  display: flex;
  align-items: baseline;
  justify-content: space-between;
}

.slot__price {
  color: $m-amber;
  font-size: 30rpx;
  font-weight: 650;
}

.unit {
  font-size: 20rpx;
  color: $m-muted;
}

.slot__left {
  color: $m-muted;
  font-size: 20rpx;
}

.empty {
  padding: 60rpx 0;
  text-align: center;
  color: $m-faint;
  font-size: 24rpx;
}

.sheet-mask {
  position: fixed;
  inset: 0;
  z-index: 90;
  background: rgba(3, 6, 7, 0.72);
  display: flex;
  align-items: flex-end;
}

.sheet {
  width: 100%;
  padding: 18rpx 32rpx calc(28rpx + env(safe-area-inset-bottom));
  border-radius: 40rpx 40rpx 0 0;
  border-top: 1rpx solid $m-line;
  background: $m-card;
  animation: sh-rise 300ms cubic-bezier(0.34, 1.3, 0.44, 1) both;
}

.sheet__grip {
  width: 72rpx;
  height: 8rpx;
  margin: 0 auto 20rpx;
  border-radius: 999rpx;
  background: $m-line;
}

.sheet__head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
}

.sheet__title {
  color: $m-ink;
  font-size: 32rpx;
  font-weight: 650;
}

.sheet__meta {
  margin-top: 4rpx;
  color: $m-muted;
  font-size: 22rpx;
}

.sheet__close {
  width: 56rpx;
  height: 56rpx;
  border-radius: 50%;
  border: 1rpx solid $m-line;
  color: $m-muted;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 32rpx;
}

.sheet__progress {
  margin-top: 22rpx;
  display: flex;
  align-items: center;
  gap: 14rpx;
}

.sheet__row {
  margin-top: 18rpx;
  display: flex;
  justify-content: space-between;
  color: $m-ink2;
  font-size: 24rpx;
}

.sheet__rule {
  margin: 18rpx 0 24rpx;
  padding: 14rpx 18rpx;
  border-radius: 16rpx;
  background: $m-card-2;
  color: $m-muted;
  font-size: 21rpx;
  line-height: 1.6;
}

.error {
  margin-top: 30rpx;
  color: $m-red;
}
</style>
