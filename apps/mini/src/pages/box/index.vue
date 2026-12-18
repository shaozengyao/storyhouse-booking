<script setup lang="ts">
import { computed, ref } from 'vue';
import { onLoad, onShow } from '@dcloudio/uni-app';
import type { MiniOrderBox } from '@storyhouse/types';
import IxGrain from '@/components/immersive/IxGrain.vue';
import IxRoleCard from '@/components/immersive/IxRoleCard.vue';
import IxStamp from '@/components/immersive/IxStamp.vue';
import IxWaxSeal from '@/components/immersive/IxWaxSeal.vue';
import { api, ensureLogin } from '@/utils/api';
import { dateLabel, timeOf } from '@/utils/format';

const orderId = ref('');
const box = ref<MiniOrderBox | null>(null);
const loading = ref(true);
const error = ref('');
const cardOpen = ref(false);
const opening = ref(false);
const motionOn = ref(uni.getStorageSync('sh_motion') !== 'off');
const rootClass = computed(() => (motionOn.value ? 'sh-page' : 'sh-page reduce-motion'));
const empty = ref(false);

const state = computed(() => box.value?.box.state ?? 'LOCKED');
const hasCard = computed(() => Boolean(box.value?.card));
const opened = computed(() => Boolean(box.value?.box.opened));
const headSub = computed(() => {
  if (!box.value) return '';
  if (state.value === 'PENDING_CARD') return '本场已核销，角色卡等待门店发放。';
  if (state.value === 'READY' || state.value === 'FINISHED') return '角色卡已经放进来。';
  if (state.value === 'MISSED') return '本场未到场，名额已释放。';
  if (state.value === 'CLOSED') return '本场已取消，箱子不再开启。';
  return '到店核销后，角色卡和第一件道具会一起放进来。';
});

const stateTone = computed<'red' | 'gold' | 'cyan'>(() => {
  if (state.value === 'READY' || state.value === 'FINISHED') return 'cyan';
  if (state.value === 'LOCKED' || state.value === 'PENDING_CARD') return 'gold';
  return 'red';
});

async function resolveOrderId(): Promise<string> {
  if (orderId.value) return orderId.value;
  await ensureLogin();
  const res = await api.listMyOrders({ pageSize: 20 });
  const list = res.data.list;
  const checked = list.find((item) => Boolean(item.checkedInAt) || item.status === 'ONGOING');
  const active = list.find((item) =>
    ['UPCOMING', 'GROUPING', 'TO_PAY', 'FINISHED'].includes(String(item.status)),
  );
  return (checked ?? active)?.id ?? '';
}

async function load(): Promise<void> {
  loading.value = true;
  error.value = '';
  empty.value = false;
  try {
    await ensureLogin();
    const target = await resolveOrderId();
    if (!target) {
      empty.value = true;
      box.value = null;
      return;
    }
    const res = await api.orderBox(target);
    box.value = res.data;
    if (res.data.box.opened && res.data.card && !opening.value) {
      opening.value = true;
      setTimeout(() => {
        opening.value = false;
      }, motionOn.value ? 620 : 120);
    }
  } catch (err) {
    error.value = (err as Error).message;
  } finally {
    loading.value = false;
  }
}

function goBack(): void {
  uni.navigateBack({ fail: () => uni.switchTab({ url: '/pages/home/index' }) });
}

function openTicket(): void {
  if (!box.value) return;
  uni.navigateTo({ url: `/pages/order-detail/index?orderId=${box.value.orderId}` });
}

function openCheckin(): void {
  if (!box.value) return;
  uni.navigateTo({ url: `/pages/checkin/index?orderId=${box.value.orderId}` });
}

function goThemes(): void {
  uni.switchTab({ url: '/pages/home/index' });
}

function openCard(): void {
  if (!hasCard.value) return;
  cardOpen.value = true;
}

function closeCard(): void {
  cardOpen.value = false;
}

/** 保存：有立绘走预览长按保存；文字卡复制卡面文字，不伪造图片 */
function saveCard(): void {
  const card = box.value?.card;
  if (!card) return;
  if (card.portraitUrl && !card.assetMissing) {
    uni.previewImage({
      urls: [card.portraitUrl],
      fail: () => uni.showToast({ title: '没打开图片，可稍后重试', icon: 'none' }),
    });
    uni.showToast({ title: '长按图片可保存', icon: 'none' });
    return;
  }
  const lines = [
    `${card.name} · ${card.archetype || '本场角色'}`,
    card.summary,
    '角色卡到场即领，与分享、点赞无关。',
  ].filter(Boolean);
  uni.setClipboardData({
    data: lines.join('\n'),
    success: () => uni.showToast({ title: '已复制角色卡文字', icon: 'none' }),
    fail: () => uni.showToast({ title: '没复制成功，可截图保存', icon: 'none' }),
  });
}

onLoad((options) => {
  orderId.value = String(options?.orderId ?? '');
  void load();
});

onShow(() => {
  if (box.value) void load();
});
</script>

<template>
  <view :class="rootClass">
    <view class="ix-nav">
      <view class="ix-nav__back" @tap="goBack">‹</view>
      <text class="ix-nav__title">MY BOX / 本场道具箱</text>
      <text class="ix-nav__side">···</text>
    </view>

    <view v-if="loading" class="skeleton sk-stage" />

    <view v-else-if="error" class="state">
      <text class="state__title">箱子暂时打不开。</text>
      <text class="state__sub">{{ error }}</text>
      <view class="ix-btn ix-btn--ghost state__btn" @tap="load">稍后重试</view>
    </view>

    <view v-else-if="empty" class="state">
      <view class="empty-lock">
        <view class="empty-lock__shackle" />
        <view class="empty-lock__body" />
      </view>
      <text class="state__title">还没有可开的本场。</text>
      <text class="state__sub">先选一场，核销后这里会出现你的角色卡。</text>
      <view class="ix-btn state__btn" @tap="goThemes">看看主题</view>
    </view>

    <template v-else-if="box">
      <view class="head">
        <view class="ix-eyebrow"><view class="ix-eyebrow__line" />{{ box.box.stateText }} · {{ opened ? '已开箱' : '核销后开箱' }}</view>
        <text class="ix-title head__title">{{ opened ? '箱子开了。' : '箱子还锁着。' }}</text>
        <text class="head__sub">{{ headSub }}</text>
      </view>

      <!-- 外层票箱 / 内层道具箱 -->
      <view class="stage" :class="{ 'stage--opened': opened, 'stage--opening': opening }">
        <view class="lid">
          <text class="lid__label" data-micro-label>戏舍 · 本场道具箱</text>
          <text class="lid__no" data-micro-label>NO. {{ box.orderNo.slice(-4) }} / {{ box.seats }} PAX</text>
          <view class="latch" />
        </view>
        <!-- 箱缝光：盖与箱体之间一条 6px 渐变，只动 opacity，不做 blur -->
        <view class="seam" />
        <view class="inside" />
        <text class="stage__tag" data-micro-label>内层 / INNER TRAY</text>

        <template v-if="hasCard && box.card">
          <view class="ccard" @tap="openCard">
            <image
              v-if="box.card.portraitUrl && !box.card.assetMissing"
              class="ccard__img"
              :src="box.card.portraitUrl"
              mode="aspectFill"
            />
            <view v-else class="ccard__text">
              <text class="ccard__initial">{{ box.card.name.slice(0, 1) }}</text>
              <text class="ccard__fallback">文字卡</text>
            </view>
            <view class="ccard__veil" />
            <view class="ccard__frame" />
            <text class="ccard__no" data-micro-label>ROLE CARD · {{ box.card.cardNo }}</text>
            <view class="ccard__name">
              <text class="ccard__zh">{{ box.card.name }}</text>
              <text class="ccard__archetype">{{ box.card.archetype }} · 你的角色</text>
            </view>
            <text class="ccard__issued" data-micro-label>已发放 / 固定发放</text>
            <IxWaxSeal class="ccard__wax" text="封" size="sm" />
          </view>

          <view class="props">
            <view class="prop">
              <text class="prop__label" data-micro-label>02 / 道具</text>
              <text class="prop__state">已到手</text>
              <view class="prop__ticket" />
              <text class="prop__name">道具现场发放</text>
            </view>
          </view>
        </template>

        <view v-else class="locked">
          <view class="locked__icon">
            <view class="locked__shackle" />
            <view class="locked__body"><view class="locked__hole" /></view>
          </view>
          <text class="locked__title">{{ state === 'PENDING_CARD' ? '角色卡还没放进来。' : '箱子还锁着。' }}</text>
          <text class="locked__sub">{{ box.box.hint }}</text>
          <!-- 锁定态只保留页面底部一个主 CTA，箱内不再放第二个红色按钮 -->
          <text class="locked__tip">核销后开箱</text>
        </view>
      </view>

      <view class="head-actions">
        <IxStamp :text="box.box.stateText" :tone="stateTone" />
        <text class="head-actions__hint">{{ box.playerStatusText }} · {{ dateLabel(box.slotStartAt) }} {{ timeOf(box.slotStartAt) }}</text>
      </view>

      <view class="list">
        <view class="row">
          <text class="row__i" data-micro-label>01</text>
          <view class="row__tx">
            <text class="row__b">本场信息</text>
            <text class="row__s">{{ box.roomName }} · {{ timeOf(box.slotStartAt) }} · {{ box.seats }} 人</text>
          </view>
          <text class="row__st">已就绪</text>
        </view>
        <view class="row">
          <text class="row__i" data-micro-label>02</text>
          <view class="row__tx">
            <text class="row__b">开场提示</text>
            <text class="row__s">开场前 15 分钟到店 · 迟到请联系门店</text>
          </view>
          <text class="row__st">{{ opened ? '已就绪' : '核销后可用' }}</text>
        </view>
        <view class="row">
          <text class="row__i" data-micro-label>03</text>
          <view class="row__tx">
            <text class="row__b">门店</text>
            <text class="row__s">{{ box.shopName }}</text>
          </view>
          <text class="row__st">{{ box.checkedInAt ? '已核销' : '未核销' }}</text>
        </view>
      </view>

      <view class="acts">
        <view v-if="hasCard" class="ix-btn acts__main" hover-class="ix-btn--pressed" @tap="openCard">
          打开角色卡
        </view>
        <view
          v-else-if="state === 'PENDING_CARD'"
          class="ix-btn acts__main"
          hover-class="ix-btn--pressed"
          @tap="load"
        >
          刷新角色卡
        </view>
        <view
          v-else-if="state === 'LOCKED'"
          class="ix-btn acts__main"
          hover-class="ix-btn--pressed"
          @tap="openCheckin"
        >
          到店验券
        </view>
        <view v-else class="ix-btn acts__main" hover-class="ix-btn--pressed" @tap="openTicket">看票根</view>
        <view
          v-if="hasCard"
          class="ix-btn ix-btn--ghost acts__side"
          hover-class="ix-btn--pressed"
          @tap="saveCard"
        >
          保存这张卡
        </view>
        <view v-else class="ix-btn ix-btn--ghost acts__side" hover-class="ix-btn--pressed" @tap="openTicket">
          看票根
        </view>
      </view>
      <text class="fixednote">角色卡到场即领，<text class="fixednote__b">与分享、点赞无关</text>。</text>
    </template>

    <!-- 角色卡全屏态：同一路由，不新增页面 -->
    <view v-if="cardOpen && box && box.card" class="card-layer">
      <view class="card-layer__top">
        <view class="ix-nav__back" @tap="closeCard">‹</view>
        <text class="card-layer__title">道具箱 / 角色卡</text>
        <text class="card-layer__close" @tap="closeCard">关闭</text>
      </view>
      <view class="card-layer__head">
        <view class="ix-eyebrow"><view class="ix-eyebrow__line" />DEALT TO YOU · 已拆封</view>
        <text class="card-layer__line">你拿到了这张卡。{{ box.card.name }}，今晚归你演。</text>
        <text class="card-layer__sub">本场演谁，卡就发给谁。台词与本场任务由门店在核销后说明。</text>
      </view>
      <IxRoleCard
        :card="box.card"
        :theme-name="box.themeName"
        :shop-name="box.shopName"
        :room-name="box.roomName"
        :slot-start-at="box.slotStartAt"
        :checked-in="Boolean(box.checkedInAt)"
        @save="saveCard"
      />
    </view>

    <IxGrain />
  </view>
</template>

<style lang="scss" scoped>
.head {
  margin-top: 24rpx;
}

.head__title {
  display: block;
  margin-top: 16rpx;
  font-size: 52rpx;
  line-height: 1.1;
}

.head__sub {
  display: block;
  margin-top: 12rpx;
  font-size: 13px;
  line-height: 1.6;
  color: $i-ink-2;
}

.stage {
  position: relative;
  margin-top: 28rpx;
  height: 640rpx;
  border-radius: 10rpx;
  border: 1rpx solid rgba(230, 180, 92, 0.26);
  background: radial-gradient(80% 60% at 50% 40%, #18251f 0%, #0d1512 70%, #0a100d 100%);
  box-shadow: 0 40rpx 72rpx rgba(0, 0, 0, 0.6), inset 0 2rpx 0 rgba(255, 255, 255, 0.08);
  overflow: hidden;
}

.lid {
  position: absolute;
  left: 0;
  right: 0;
  top: 0;
  height: 72rpx;
  border-bottom: 1rpx solid rgba(230, 180, 92, 0.25);
  background: linear-gradient(180deg, #22362c, #15231d);
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 26rpx;
  transform-origin: top center;
  z-index: 6;
}

.stage--opening .lid {
  animation: ix-lid-open 520ms cubic-bezier(0.2, 0.8, 0.2, 1) both;
}

// 箱缝光：盖抬起时从缝里透出的一条光，只动 opacity
.seam {
  position: absolute;
  left: 0;
  right: 0;
  top: 70rpx;
  height: 6px;
  z-index: 5;
  opacity: 0;
  pointer-events: none;
  background: linear-gradient(
    180deg,
    rgba(255, 224, 160, 0) 0%,
    rgba(255, 215, 140, 0.9) 50%,
    rgba(255, 224, 160, 0) 100%
  );
}

.stage--opening .seam {
  animation: ix-seam-glow 520ms cubic-bezier(0.2, 0.8, 0.2, 1) both;
}

@keyframes ix-box-card-rise {
  from {
    opacity: 0;
    transform: translateY(8px) rotate(-4deg);
  }
  to {
    opacity: 1;
    transform: translateY(0) rotate(-4deg);
  }
}

@keyframes ix-box-prop-rise {
  from {
    opacity: 0;
    transform: translateY(8px);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}

// 卡片/道具从箱内上移 8px，比盖子晚 80ms 起，形成因果
.stage--opening .ccard {
  animation: ix-box-card-rise 520ms cubic-bezier(0.2, 0.8, 0.2, 1) 80ms both;
}

.stage--opening .prop {
  animation: ix-box-prop-rise 520ms cubic-bezier(0.2, 0.8, 0.2, 1) 120ms both;
}

.lid__label {
  font-family: $i-mono;
  font-size: 9px;
  letter-spacing: 0.16em;
  color: rgba(243, 217, 164, 0.75);
}

.lid__no {
  font-family: $i-mono;
  font-size: 9px;
  letter-spacing: 0.1em;
  color: rgba(243, 217, 164, 0.55);
}

.latch {
  position: absolute;
  left: 50%;
  top: 44rpx;
  transform: translateX(-50%);
  width: 72rpx;
  height: 48rpx;
  border-radius: 4rpx;
  border: 1rpx solid rgba(230, 180, 92, 0.55);
  background: linear-gradient(180deg, #c99643, #8a6124);
  box-shadow: 0 6rpx 12rpx rgba(0, 0, 0, 0.5);
  display: flex;
  align-items: center;
  justify-content: center;

  &::after {
    content: '';
    width: 14rpx;
    height: 18rpx;
    border: 3rpx solid #2a1b08;
    border-bottom: none;
    border-radius: 8rpx 8rpx 0 0;
  }
}

.inside {
  position: absolute;
  left: 22rpx;
  right: 22rpx;
  top: 98rpx;
  bottom: 22rpx;
  border: 1rpx solid rgba(230, 180, 92, 0.14);
  border-radius: 6rpx;
  background: radial-gradient(100% 90% at 40% 0%, rgba(230, 180, 92, 0.08), rgba(0, 0, 0, 0.18));
}

.stage__tag {
  position: absolute;
  top: 112rpx;
  right: 30rpx;
  font-family: $i-mono;
  font-size: 9px;
  letter-spacing: 0.14em;
  color: rgba(243, 217, 164, 0.55);
}

.ccard {
  position: absolute;
  left: 40rpx;
  top: 130rpx;
  width: 292rpx;
  height: 400rpx;
  border-radius: 8rpx;
  transform: rotate(-4deg);
  background: linear-gradient(155deg, #2a151d, #1a0c11 60%, #241018);
  border: 1rpx solid rgba(230, 180, 92, 0.55);
  box-shadow: 0 28rpx 48rpx rgba(0, 0, 0, 0.65);
  overflow: hidden;
  z-index: 4;
}

.ccard__img {
  width: 100%;
  height: 100%;
}

.ccard__text {
  width: 100%;
  height: 100%;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8rpx;
}

.ccard__initial {
  font-family: $i-serif;
  font-weight: 900;
  font-size: 120rpx;
  color: rgba(243, 217, 164, 0.8);
}

.ccard__fallback {
  font-size: 12px;
  color: $i-muted;
}

.ccard__veil {
  position: absolute;
  inset: 0;
  background: linear-gradient(180deg, rgba(20, 8, 12, 0.05) 32%, rgba(20, 9, 13, 0.96) 82%);
}

.ccard__frame {
  position: absolute;
  inset: 10rpx;
  border: 1rpx solid rgba(230, 180, 92, 0.35);
  border-radius: 3rpx;
  z-index: 3;
}

.ccard__no {
  position: absolute;
  left: 20rpx;
  top: 18rpx;
  font-family: $i-mono;
  font-size: 9px;
  letter-spacing: 0.16em;
  color: rgba(243, 217, 164, 0.8);
  border: 1rpx solid rgba(230, 180, 92, 0.35);
  padding: 4rpx 8rpx;
  background: rgba(15, 7, 10, 0.45);
  z-index: 3;
}

.ccard__name {
  position: absolute;
  left: 20rpx;
  right: 20rpx;
  bottom: 46rpx;
  z-index: 3;
}

.ccard__zh {
  display: block;
  font-family: $i-serif;
  font-weight: 900;
  font-size: 48rpx;
  line-height: 1;
  color: #f7ead3;
}

.ccard__archetype {
  display: block;
  margin-top: 8rpx;
  font-size: 12px;
  letter-spacing: 0.1em;
  color: $i-gold-pale;
}

.ccard__issued {
  position: absolute;
  left: 20rpx;
  bottom: 18rpx;
  font-family: $i-mono;
  font-size: 9px;
  letter-spacing: 0.14em;
  color: $i-gold;
  z-index: 3;
}

.ccard__wax {
  position: absolute;
  right: -14rpx;
  top: -14rpx;
  z-index: 5;
}

.props {
  position: absolute;
  right: 32rpx;
  top: 140rpx;
  width: 230rpx;
  z-index: 4;
}

.prop {
  position: relative;
  height: 168rpx;
  border: 1rpx solid $i-line;
  border-radius: 4rpx;
  background: linear-gradient(150deg, rgba(255, 255, 255, 0.05), rgba(255, 255, 255, 0.01));
  margin-bottom: 16rpx;
  padding: 14rpx 16rpx;

  &:nth-child(2) {
    transform: rotate(1.4deg);
  }
}

.prop__label {
  display: block;
  font-family: $i-mono;
  font-size: 9px;
  letter-spacing: 0.14em;
  color: $i-faint;
}

.prop__state {
  position: absolute;
  right: 12rpx;
  top: 10rpx;
  font-family: $i-mono;
  font-size: 12px;
  letter-spacing: 0.1em;
  color: $i-cyan;
  border: 1rpx solid rgba(59, 240, 210, 0.35);
  padding: 2rpx 6rpx;
}

.prop__state--off {
  color: $i-faint;
  border-color: $i-line;
}

.prop__key {
  position: absolute;
  left: 18rpx;
  top: 48rpx;
  width: 70rpx;
  height: 70rpx;
}

.prop__ring {
  width: 30rpx;
  height: 30rpx;
  border: 4rpx solid $i-gold;
  border-radius: 50%;
}

.prop__shaft {
  position: absolute;
  left: 26rpx;
  top: 22rpx;
  width: 46rpx;
  height: 4rpx;
  background: $i-gold;
  transform: rotate(28deg);
  transform-origin: left center;
}

.prop__ticket {
  position: absolute;
  left: 16rpx;
  top: 54rpx;
  width: 56rpx;
  height: 40rpx;
  border: 1rpx solid rgba(230, 180, 92, 0.4);
  background: linear-gradient(160deg, #f2e8d5, #dcc9a9);
  transform: rotate(-6deg);

  &::after {
    content: '';
    position: absolute;
    left: 0;
    top: 0;
    bottom: 0;
    width: 16rpx;
    background: #b3221a;
  }
}

.prop__name {
  position: absolute;
  left: 88rpx;
  right: 12rpx;
  bottom: 16rpx;
  font-size: 12px;
  line-height: 1.4;
  line-height: 1.4;
  color: $i-ink-2;
}

.locked {
  position: absolute;
  left: 40rpx;
  right: 40rpx;
  top: 50%;
  transform: translateY(-40%);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 14rpx;
  text-align: center;
}

.locked__icon {
  position: relative;
  width: 120rpx;
  height: 136rpx;
  margin-bottom: 8rpx;
}

.locked__shackle {
  position: absolute;
  left: 50%;
  top: 0;
  width: 74rpx;
  height: 74rpx;
  margin-left: -37rpx;
  border: 8rpx solid rgba(230, 180, 92, 0.5);
  border-bottom: none;
  border-radius: 37rpx 37rpx 0 0;
}

.locked__body {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  height: 88rpx;
  border: 3rpx solid rgba(230, 180, 92, 0.5);
  border-radius: 8rpx;
  background: linear-gradient(160deg, rgba(230, 180, 92, 0.14), rgba(230, 180, 92, 0.03));
  display: flex;
  align-items: center;
  justify-content: center;
}

.locked__hole {
  width: 18rpx;
  height: 18rpx;
  border-radius: 50%;
  border: 3rpx solid $i-gold;
  position: relative;

  &::after {
    content: '';
    position: absolute;
    left: 6rpx;
    top: 12rpx;
    width: 3rpx;
    height: 16rpx;
    background: $i-gold;
  }
}

.locked__title {
  font-family: $i-serif;
  font-size: 32rpx;
  color: $i-ink;
}

.locked__sub {
  font-size: 13px;
  line-height: 1.6;
  color: $i-ink-2;
}

.locked__actions {
  margin-top: 8rpx;
}

// 锁定态箱内只留一句文字提示，主 CTA 只在页面底部
.locked__tip {
  margin-top: 10rpx;
  padding: 6rpx 20rpx;
  border: 1rpx solid rgba(230, 180, 92, 0.35);
  border-radius: 4rpx;
  font-family: $i-mono;
  font-size: 12px;
  letter-spacing: 0.14em;
  color: $i-gold;
}

.clue {
  position: absolute;
  left: 40rpx;
  right: 32rpx;
  bottom: 24rpx;
  height: 88rpx;
  border-radius: 4rpx;
  border: 1rpx solid rgba(240, 71, 46, 0.3);
  background: linear-gradient(100deg, rgba(240, 71, 46, 0.14), rgba(240, 71, 46, 0.03));
  display: flex;
  align-items: center;
  gap: 14rpx;
  padding: 0 16rpx;
  z-index: 4;
}

.clue__lock {
  width: 36rpx;
  height: 36rpx;
  border: 1rpx solid rgba(255, 128, 105, 0.5);
  border-radius: 50%;
  position: relative;
  flex: none;

  &::before {
    content: '';
    position: absolute;
    left: 11rpx;
    top: 7rpx;
    width: 9rpx;
    height: 9rpx;
    border: 1rpx solid #ff8069;
    border-radius: 50%;
  }

  &::after {
    content: '';
    position: absolute;
    left: 16rpx;
    top: 19rpx;
    width: 1rpx;
    height: 7rpx;
    background: #ff8069;
  }
}

.clue__tx {
  flex: 1;
  min-width: 0;
}

.clue__title {
  display: block;
  font-size: 18rpx;
  color: #ff9a85;
}

.clue__sub {
  display: block;
  margin-top: 4rpx;
  font-size: 16rpx;
  color: $i-muted;
}

.clue__time {
  font-family: $i-mono;
  font-size: 22rpx;
  color: #ff8069;
}

.head-actions {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-top: 24rpx;
}

.head-actions__hint {
  font-family: $i-mono;
  font-size: 12px;
  color: $i-muted;
}

.list {
  margin-top: 24rpx;
}

.row {
  display: flex;
  align-items: center;
  gap: 16rpx;
  padding: 18rpx 0;
  border-bottom: 1rpx solid $i-line-soft;
}

.row__i {
  width: 44rpx;
  height: 44rpx;
  border: 1rpx solid rgba(230, 180, 92, 0.35);
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  font-family: $i-mono;
  font-size: 9px;
  color: $i-gold;
  flex: none;
}

.row__tx {
  flex: 1;
  min-width: 0;
}

.row__b {
  display: block;
  font-size: 13px;
  color: $i-ink;
}

.row__s {
  display: block;
  margin-top: 4rpx;
  font-size: 12px;
  color: $i-muted;
}

.row__st {
  font-family: $i-mono;
  font-size: 12px;
  letter-spacing: 0.06em;
  color: $i-cyan;
  flex: none;
}

.acts {
  display: flex;
  gap: 18rpx;
  margin-top: 28rpx;
}

.acts__main {
  flex: 1;
}

.acts__side {
  width: 236rpx;
  flex: none;
  font-size: 13px;
}

.fixednote {
  display: block;
  margin-top: 20rpx;
  text-align: center;
  font-size: 13px;
  line-height: 1.55;
  color: $i-ink-2;
}

.fixednote__b {
  color: $i-gold;
}

.card-layer {
  position: fixed;
  inset: 0;
  z-index: 120;
  padding: 44rpx 32rpx calc(32rpx + env(safe-area-inset-bottom));
  overflow-y: auto;
  animation: ix-page-enter 200ms ease-out backwards;
  background:
    radial-gradient(85% 55% at 50% 38%, rgba(230, 180, 92, 0.14) 0%, rgba(230, 180, 92, 0.03) 42%, transparent 62%),
    radial-gradient(120% 80% at 50% 110%, rgba(179, 34, 26, 0.35) 0%, transparent 55%),
    linear-gradient(180deg, #1b0d12 0%, #12070b 45%, #080505 100%);
}

.card-layer__top {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.card-layer__title {
  font-family: $i-mono;
  font-size: 12px;
  letter-spacing: 0.18em;
  color: $i-muted;
}

.card-layer__close {
  font-size: 13px;
  color: $i-ink-2;
}

.card-layer__head {
  margin: 22rpx 0 24rpx;
}

.card-layer__line {
  display: block;
  margin-top: 16rpx;
  font-family: $i-serif;
  font-weight: 900;
  font-size: 42rpx;
  line-height: 1.24;
  color: $i-ink;
}

.card-layer__sub {
  display: block;
  margin-top: 12rpx;
  font-size: 13px;
  line-height: 1.55;
  color: $i-ink-2;
}

.state {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 14rpx;
  margin-top: 160rpx;
  text-align: center;
}

.state__title {
  font-family: $i-serif;
  font-weight: 900;
  font-size: 40rpx;
  color: $i-ink;
}

.state__sub {
  font-size: 13px;
  line-height: 1.6;
  color: $i-ink-2;
}

.state__btn {
  width: 260rpx;
  margin-top: 16rpx;
}

.empty-lock {
  position: relative;
  width: 120rpx;
  height: 140rpx;
}

.empty-lock__shackle {
  position: absolute;
  left: 50%;
  top: 0;
  width: 74rpx;
  height: 74rpx;
  margin-left: -37rpx;
  border: 8rpx solid rgba(230, 180, 92, 0.45);
  border-bottom: none;
  border-radius: 37rpx 37rpx 0 0;
}

.empty-lock__body {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  height: 88rpx;
  border: 3rpx solid rgba(230, 180, 92, 0.45);
  border-radius: 8rpx;
}

.skeleton {
  background: linear-gradient(90deg, #121d19, #182722, #121d19);
  border-radius: 12rpx;
  animation: skeleton 1.2s ease-in-out infinite;
}

.sk-stage {
  height: 620rpx;
  margin-top: 28rpx;
}

// 关闭动效：不位移，直接显示（盖子停在抬起后的位置）
.reduce-motion .stage--opening .lid,
.reduce-motion .stage--opening .ccard,
.reduce-motion .stage--opening .prop {
  animation: none;
}

.reduce-motion .seam {
  opacity: 1;
  animation: none;
}

@media (max-width: 340px) {
  .stage {
    height: 600rpx;
  }

  /* 320：箱内预览只留姓名与编号，避免文字挤压 */
  .ccard__archetype,
  .ccard__issued {
    display: none;
  }

  .ccard__zh {
    font-size: 40rpx;
  }  .ccard {
    width: 250rpx;
    height: 348rpx;
    left: 30rpx;
    top: 120rpx;
  }

  .props {
    right: 24rpx;
    width: 200rpx;
  }

  .prop {
    height: 148rpx;
  }

  .head__title {
    font-size: 46rpx;
  }

  .card-layer__line {
    font-size: 36rpx;
  }

  .acts__side {
    width: 200rpx;
  }
}
</style>
