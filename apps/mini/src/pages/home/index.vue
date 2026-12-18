<script setup lang="ts">
import { computed, ref } from 'vue';
import { onLoad, onPullDownRefresh, onShow } from '@dcloudio/uni-app';
import type { Order, PublicSlot, Shop, Theme } from '@storyhouse/types';
import ReadonlyBanner from '@/components/ReadonlyBanner.vue';
import IxCountdown from '@/components/immersive/IxCountdown.vue';
import IxGrain from '@/components/immersive/IxGrain.vue';
import IxStamp from '@/components/immersive/IxStamp.vue';
import IxTicket from '@/components/immersive/IxTicket.vue';
import IxWaxSeal from '@/components/immersive/IxWaxSeal.vue';
import { api, ensureLogin } from '@/utils/api';
import { dateStr, money, timeOf, dateLabel } from '@/utils/format';
import { orderStatusText } from '@/utils/order-status';
import { FEATURES } from '@/utils/features';
import { resolveShopContext, type ShopContext } from '@/utils/shop-context';

const loading = ref(true);
const themes = ref<Theme[]>([]);
const tonight = ref<PublicSlot[]>([]);
const error = ref('');
const motionOn = ref(uni.getStorageSync('sh_motion') !== 'off');
const coverFailed = ref<Record<string, boolean>>({});
const dailyOfferEnabled = ref(FEATURES.dailyOffers);
const shopContext = ref<ShopContext | null>(null);
const shop = ref<Shop | null>(null);
const entrance = ref<{ scene?: string; shareNo?: string }>({});
/** 分享落地：受邀进入时展示邀请人与场次进度（不伪造） */
const invite = ref<{
  inviterName: string;
  needText: string;
  shop: { name: string };
  slot: { id: string; startAt: string };
} | null>(null);

/** 外层票箱：当前最需要处理的一张票（进行中 > 待到场 > 待成局 > 待支付） */
const myTicket = ref<Order | null>(null);
const ticketRoleName = ref('');
const ticketRoleHint = ref('角色核销后揭晓');
const loadedOnce = ref(false);

const rootClass = computed(() => (motionOn.value ? 'sh-page' : 'sh-page reduce-motion'));
const hasTicket = computed(() => Boolean(myTicket.value));
/** 门店未识别：上锁箱子，只给两条真实出路 */
const locked = computed(() => !loading.value && !error.value && !shopContext.value);
const ticketStampTone = computed<'red' | 'gold' | 'cyan'>(() => {
  const status = String(myTicket.value?.status ?? '');
  if (status === 'ONGOING') return 'cyan';
  if (status === 'UPCOMING') return 'red';
  return 'gold';
});
const boxOpen = computed(() => Boolean(myTicket.value?.checkedInAt) || myTicket.value?.status === 'ONGOING');
const heroTheme = computed<Theme | null>(() => themes.value[0] ?? null);

const THEME_TYPE_LABELS: Record<string, string> = {
  SCRIPT: '剧本杀',
  ESCAPE: '剧情密室',
  NPC_HALL: '互动馆',
};
function themeTypeLabel(type: string): string {
  return THEME_TYPE_LABELS[type] ?? '主题';
}

const WEEK_LABELS = ['日', '一', '二', '三', '四', '五', '六'];
function weekOf(iso: string | null | undefined): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return `周${WEEK_LABELS[date.getDay()]}`;
}

function hookOf(theme: Theme): string {
  const points = (Array.isArray(theme.sellingPoints) ? theme.sellingPoints : [])
    .map((item) => String(item ?? '').trim())
    .filter(Boolean);
  if (points.length) return points[0];
  return String(theme.description ?? '').replace(/\s+/g, ' ').trim();
}

function markCoverFailed(themeId: string): void {
  coverFailed.value = { ...coverFailed.value, [themeId]: true };
}

/** 有票优先：等服务端状态刷新，避免把已取消的票放首屏 */
async function loadTicket(): Promise<void> {
  try {
    await ensureLogin();
    const res = await api.listMyOrders({ pageSize: 20 });
    const priority: Record<string, number> = { ONGOING: 0, UPCOMING: 1, GROUPING: 2, TO_PAY: 3 };
    const active = res.data.list
      .filter((item) => item.status in priority)
      .sort((a, b) => {
        const diff = (priority[String(a.status)] ?? 9) - (priority[String(b.status)] ?? 9);
        if (diff !== 0) return diff;
        return String(a.slotStartAt ?? '').localeCompare(String(b.slotStartAt ?? ''));
      });
    myTicket.value = active[0] ?? null;
    ticketRoleName.value = '';
    ticketRoleHint.value = '角色核销后揭晓';
    if (myTicket.value) {
      try {
        const cast = await api.orderCharacter(myTicket.value.id);
        if ((cast.data.state === 'ASSIGNED' || cast.data.state === 'CHANGED') && cast.data.character) {
          ticketRoleName.value = cast.data.character.name;
          ticketRoleHint.value = '角色已锁定 · 核销后揭晓';
        }
      } catch {
        ticketRoleName.value = '';
        ticketRoleHint.value = '角色核销后揭晓';
      }
    }
  } catch {
    // 未登录 / 登录失败：按无票处理，不阻断主题浏览
    myTicket.value = null;
    ticketRoleName.value = '';
    ticketRoleHint.value = '角色核销后揭晓';
  }
}

async function load(): Promise<void> {
  loading.value = true;
  error.value = '';
  try {
    const context = await resolveShopContext(entrance.value);
    shopContext.value = context;
    if (entrance.value.shareNo) {
      try {
        const landing = await api.getShareLanding(entrance.value.shareNo);
        invite.value = landing.data as unknown as typeof invite.value;
      } catch {
        invite.value = null;
      }
    }
    if (!context) {
      themes.value = [];
      tonight.value = [];
      shop.value = null;
      myTicket.value = null;
      return;
    }
    const [themeRes, slotRes] = await Promise.all([
      api.listThemes(context.shopId),
      api.listSlots(context.shopId, '', dateStr(0)),
    ]);
    themes.value = themeRes.data;
    tonight.value = slotRes.data.slice(0, 4);
    try {
      const shopRes = await api.getShop(context.shopId);
      shop.value = shopRes.data;
    } catch {
      shop.value = null;
    }
    if (FEATURES.dailyOffers) {
      try {
        const feature = await api.dailyOfferFeature(context.shopId);
        dailyOfferEnabled.value = Boolean(feature.data.enabled);
      } catch {
        dailyOfferEnabled.value = false;
      }
    }
    await loadTicket();
  } catch (err) {
    error.value = (err as Error).message;
  } finally {
    setTimeout(() => {
      loading.value = false;
      loadedOnce.value = true;
    }, 520);
  }
}

/** 分享/门店码归因：从首页进主题时继续携带，避免链路断在首页 */
function attribution(): string {
  const pairs: string[] = [];
  if (entrance.value.shareNo) pairs.push(`shareNo=${encodeURIComponent(entrance.value.shareNo)}`);
  if (entrance.value.scene) pairs.push(`qr=${encodeURIComponent(entrance.value.scene)}`);
  return pairs.length ? `&${pairs.join('&')}` : '';
}

function openTheme(themeId: string): void {
  uni.navigateTo({ url: `/pages/theme/index?id=${themeId}&entryScene=home${attribution()}` });
}

/** 受邀进入：保留 shareNo 进接收者页，加入后定位原场次 */
function openInvite(): void {
  if (!entrance.value.shareNo) return;
  uni.navigateTo({
    url: `/pages/share/index?shareNo=${encodeURIComponent(entrance.value.shareNo)}`,
  });
}

function openToday(): void {
  uni.navigateTo({
    url: `/pages/today/index${shopContext.value ? `?shopId=${shopContext.value.shopId}` : ''}`,
  });
}

function openShop(): void {
  if (!shopContext.value) return;
  uni.navigateTo({ url: `/pages/shop/index?id=${shopContext.value.shopId}` });
}

function openTicket(): void {
  if (!myTicket.value) return;
  uni.navigateTo({ url: `/pages/order-detail/index?orderId=${myTicket.value.id}` });
}

function openBox(): void {
  if (!myTicket.value) return;
  uni.navigateTo({ url: `/pages/box/index?orderId=${myTicket.value.id}` });
}

function openCheckin(): void {
  if (!myTicket.value) return;
  uni.navigateTo({ url: `/pages/checkin/index?orderId=${myTicket.value.id}` });
}

function scanEntrance(): void {
  const scanner = (uni as unknown as {
    scanCode?: (options: {
      success?: (res: { path?: string; result?: string }) => void;
      fail?: () => void;
    }) => void;
  }).scanCode;
  if (!scanner) {
    uni.showModal({
      title: '扫门店码',
      content: '当前版本不支持应用内扫码，请用微信「扫一扫」门店海报上的小程序码进入。',
      showCancel: false,
      confirmText: '知道了',
    });
    return;
  }
  scanner({
    success: (res) => {
      const raw = res.path || res.result || '';
      const matched = /scene=([^&]+)/.exec(raw);
      if (!matched) {
        uni.showModal({
          title: '这张码不是门店码',
          content: '请扫门店或海报上的小程序码，或从朋友发你的邀请进入。',
          showCancel: false,
          confirmText: '知道了',
        });
        return;
      }
      entrance.value = { scene: decodeURIComponent(matched[1]) };
      void load();
    },
    fail: () => undefined,
  });
}

function explainInvite(): void {
  uni.showModal({
    title: '从邀请进入',
    content: '打开朋友分享的邀请卡片，会直接进入对应门店与场次。',
    showCancel: false,
    confirmText: '知道了',
  });
}

function contactShop(): void {
  uni.showModal({
    title: '需要帮助',
    content: '请到店联系工作人员，或在小程序内留言。',
    showCancel: false,
    confirmText: '知道了',
  });
}

onLoad((options) => {
  entrance.value = {
    scene: options?.scene ? decodeURIComponent(String(options.scene)) : undefined,
    shareNo: options?.shareNo ? String(options.shareNo) : undefined,
  };
  void load();
});

onShow(() => {
  // 从票根/箱子返回时刷新票态；首次进入由 onLoad 负责
  if (loadedOnce.value) {
    void loadTicket();
  }
});

onPullDownRefresh(async () => {
  await load();
  uni.stopPullDownRefresh();
});
</script>

<template>
  <view :class="rootClass">
    <view class="top">
      <view class="brand" @tap="openShop">
        <text class="brand__zh">戏舍</text>
        <view class="brand__vr" />
        <text class="brand__en" data-micro-label>STORYHOUSE</text>
      </view>
      <view class="avatar">{{ (shop?.name || 'S').slice(0, 1) }}</view>
    </view>

    <view v-if="shop" class="store">
      <view class="store__left">
        <view class="store__pin" />
        <text class="store__name">{{ shop.name }}</text>
        <text v-if="shop.city" class="store__city">· {{ shop.city }}</text>
      </view>
      <text class="store__mono" data-micro-label>MY STUB / 01</text>
    </view>

    <ReadonlyBanner />

    <template v-if="loading">
      <view class="skeleton sk-hero" />
      <view class="skeleton sk-ticket" />
      <view class="skeleton sk-row" />
    </template>

    <view v-else-if="error" class="state">
      <text class="state__title">没加载出来。</text>
      <text class="state__sub">网络中断，点这里重试。</text>
      <view class="ix-btn ix-btn--ghost state__btn" hover-class="ix-btn--pressed" @tap="load">重新加载</view>
    </view>

    <view v-else-if="locked" class="state state--lock">
      <view class="lock">
        <view class="lock__shackle" />
        <view class="lock__body">
          <view class="lock__hole" />
        </view>
      </view>
      <text class="state__title">箱子还锁着。</text>
      <text class="state__sub">扫门店码，或从朋友发你的邀请进入。</text>
      <view class="state__actions">
        <view class="ix-btn state__btn" hover-class="ix-btn--pressed" @tap="scanEntrance">扫门店码</view>
        <view class="ix-btn ix-btn--ghost state__btn" hover-class="ix-btn--pressed" @tap="explainInvite">从邀请进入</view>
      </view>
      <text class="state__link" @tap="contactShop">门店码失效？联系门店</text>
    </view>

    <template v-else>
      <view v-if="invite" class="invite" @tap="openInvite">
        <view class="invite__tx">
          <text class="invite__line">{{ invite.inviterName }} 邀请你</text>
          <text class="invite__meta sh-mono">
            {{ dateLabel(invite.slot.startAt) }} {{ timeOf(invite.slot.startAt) }} · {{ invite.needText }}
          </text>
        </view>
        <text class="invite__go">加入这场 ›</text>
      </view>

      <!-- 有票：首屏只出票根与一个主行动 -->
      <template v-if="hasTicket && myTicket">
        <view class="hero">
          <text class="ix-display">你有票。</text>
          <view v-if="myTicket.status === 'UPCOMING'" class="hero__cd">
            <IxCountdown label="DOORS OPEN IN" :target="myTicket.slotStartAt" />
          </view>
          <view v-else class="hero__cd">
            <text class="hero__cd-label" data-micro-label>THIS TICKET</text>
            <text class="hero__cd-value">{{ orderStatusText(myTicket) }}</text>
          </view>
        </view>

        <IxTicket class="ticket enter" :rotate="true">
          <template #main>
            <view class="tk-top">
              <view>
                <text class="tk-brand">戏舍</text>
                <text class="tk-brand__en" data-micro-label>STORYHOUSE · {{ shop?.name || '本店' }}</text>
              </view>
              <text class="tk-admit" data-micro-label>ADMIT ONE</text>
            </view>

            <text class="tk-title">{{ myTicket.themeName || '主题场次' }}</text>

            <view class="tk-when">
              <text class="tk-date">{{ String(myTicket.slotStartAt ?? '').slice(5, 10).replace('-', '.') }}</text>
              <text class="tk-week">{{ weekOf(myTicket.slotStartAt) }}</text>
              <view class="tk-time">
                <text class="tk-time__value">{{ timeOf(myTicket.slotStartAt) }}</text>
                <text class="tk-time__hint">开场</text>
              </view>
            </view>

            <view class="tk-meta">
              <view class="tk-meta__item">
                <text class="tk-meta__b">{{ myTicket.roomName || '本场厅' }}</text>
                <text class="tk-meta__s">厅</text>
              </view>
              <view class="tk-meta__item">
                <text class="tk-meta__b">{{ myTicket.seats }} 人</text>
                <text class="tk-meta__s">{{ myTicket.mode === 'PACKAGE' ? '包场' : '拼场' }}</text>
              </view>
              <view class="tk-meta__item">
                <text class="tk-meta__b">{{ money(myTicket.totalAmount) }}</text>
                <text class="tk-meta__s">合计</text>
              </view>
              <view class="tk-meta__item tk-meta__item--extra">
                <text class="tk-meta__b sh-mono">{{ myTicket.orderNo.slice(-4) }}</text>
                <text class="tk-meta__s">票号</text>
              </view>
            </view>

            <view class="tk-role">
              <view class="tk-role__left">
                <text class="tk-role__label">本场你演</text>
                <text class="tk-role__name" :class="{ 'tk-role__name--pending': !ticketRoleName }">
                  {{ ticketRoleName || ticketRoleHint }}
                </text>
                <text v-if="ticketRoleName" class="tk-role__tip">{{ ticketRoleHint }}</text>
              </view>
              <IxStamp :text="orderStatusText(myTicket)" :tone="ticketStampTone" animate />
            </view>
          </template>
          <template #stub>
            <text class="tk-stub__mono">NO. {{ myTicket.orderNo }}</text>
            <text class="tk-stub__hint">
              {{ myTicket.status === 'GROUPING' ? `待成局 · 截止 ${timeOf(myTicket.groupDeadline)}` : '提前 15 分钟到店' }}
            </text>
            <IxWaxSeal class="tk-wax" text="票" size="sm" />
          </template>
        </IxTicket>

        <view class="cta">
          <view class="ix-btn cta__main" hover-class="ix-btn--pressed" @tap="openTicket">看票根</view>
          <view class="cta__side" hover-class="cta__side--pressed" @tap="openCheckin">
            <text class="cta__side-title">到店核销码</text>
            <text class="cta__side-code sh-mono">{{ myTicket.checkinCode || '见票根' }}</text>
          </view>
        </view>

        <view class="boxlink" @tap="openBox">
          <view class="boxlink__key">
            <view class="boxlink__key-hole" />
          </view>
          <view class="boxlink__tx">
            <text class="boxlink__title">{{ boxOpen ? '本场道具箱 · 已开' : '本场道具箱 · 还锁着' }}</text>
            <text class="boxlink__sub">
              {{ boxOpen ? '核销完成，去箱子看看本场角色。' : '核销后，角色卡和第一件道具会一起放进来。' }}
            </text>
          </view>
          <text class="boxlink__go">{{ boxOpen ? '打开 ›' : '核销后开 ›' }}</text>
        </view>

        <!-- 首屏下半屏补位：同店今晚还有位（最多 2 张迷你票） -->
        <view v-if="tonight.length" class="also">
          <view class="also__head">
            <text class="also__title">桌上还有</text>
            <text class="also__more" @tap="openToday">全部场次 ›</text>
          </view>
          <view class="also__row">
            <view
              v-for="item in tonight.slice(0, 2)"
              :key="item.id"
              class="also__card"
              @tap="openTheme(item.themeId)"
            >
              <text class="also__time sh-mono">{{ timeOf(item.startAt) }}</text>
              <text class="also__name">{{ item.themeName }}</text>
              <text class="also__meta">{{ item.roomName }} · 余 {{ item.remainingSeats }}</text>
              <text class="also__price sh-mono">
                {{ money(item.seatPrice) }}<text class="also__unit">/人</text>
              </text>
            </view>
          </view>
        </view>
      </template>

      <!-- 无票：主题票堆 -->
      <template v-else>
        <view class="hero">
          <text class="ix-display">今晚想看哪一场？</text>
          <view class="hero__cd">
            <text class="hero__cd-label hero__cd-meta">{{ themes.length }} 部在演</text>
            <text class="hero__cd-value">{{ tonight[0] ? `最近 ${timeOf(tonight[0].startAt)}` : '待排期' }}</text>
          </view>
        </view>

        <scroll-view scroll-x class="stack" :show-scrollbar="false">
          <view class="stack__inner">
            <view
              v-for="(theme, index) in themes"
              :key="theme.id"
              class="stack__card ix-paper"
              :class="`stack__card--${index % 3}`"
              @tap="openTheme(theme.id)"
            >
              <image
                v-if="theme.coverUrl && !coverFailed[theme.id]"
                class="stack__cover"
                :src="theme.coverUrl"
                mode="aspectFill"
                @error="markCoverFailed(theme.id)"
              />
              <view class="stack__veil" />
              <view class="stack__head">
                <text class="stack__type">{{ themeTypeLabel(theme.type) }}</text>
                <text class="stack__when">{{ theme.nextSlotAt ? '可约' : '待排期' }}</text>
              </view>
              <view class="stack__body">
                <text class="stack__title">{{ theme.name }}</text>
                <text class="stack__hook">{{ hookOf(theme) }}</text>
                <view class="stack__tags">
                  <text v-for="tag in (theme.tags || []).slice(0, 3)" :key="tag" class="stack__tag">{{ tag }}</text>
                </view>
                <view class="stack__meta">
                  <text>{{ theme.durationMin }} 分钟</text>
                  <text>·</text>
                  <text>{{ theme.minPlayers }}–{{ theme.maxPlayers }} 人</text>
                  <text>·</text>
                  <text>{{ theme.ageMin }}+</text>
                </view>
                <view class="stack__foot">
                  <text class="stack__price">{{ money(theme.priceSeat) }}<text class="stack__unit"> 起</text></text>
                  <text class="stack__next">{{ theme.nextSlotAt ? `最近 ${String(theme.nextSlotAt).slice(11, 16)}` : '看场次' }}</text>
                </view>
              </view>
            </view>
            <view v-if="!themes.length" class="stack__empty">
              <text>这家店还没有上架主题。</text>
              <text class="stack__empty-sub">可以先去「今日」看看其他场次。</text>
            </view>
          </view>
        </scroll-view>

        <view class="quick">
          <view class="ix-btn ix-btn--ghost quick__btn" hover-class="ix-btn--pressed" @tap="openToday">今日可约</view>
          <view v-if="dailyOfferEnabled" class="quick__link" @tap="openToday">看全部场次 ›</view>
        </view>

        <view class="section">
          <view class="section__head">
            <text class="section__title">今晚还有位</text>
            <text class="section__more">{{ tonight.length }} 场</text>
          </view>
          <scroll-view scroll-x class="tonight" :show-scrollbar="false">
            <view class="tonight__inner">
              <view v-for="slot in tonight" :key="slot.id" class="tonight__card" @tap="openTheme(slot.themeId)">
                <text class="tonight__time">{{ timeOf(slot.startAt) }}</text>
                <text class="tonight__name">{{ slot.themeName }}</text>
                <text class="tonight__meta">{{ slot.roomName }} · 余 {{ slot.remainingSeats }}</text>
                <text class="tonight__price">{{ money(slot.seatPrice) }}<text class="tonight__unit">/人</text></text>
              </view>
              <view v-if="!tonight.length" class="tonight__empty">今晚暂无余位，看看明天</view>
            </view>
          </scroll-view>
        </view>

        <view v-if="shop" class="shop-card" @tap="openShop">
          <view>
            <text class="shop-card__name">{{ shop.name }}</text>
            <text class="shop-card__addr">{{ shop.address }}</text>
            <text class="shop-card__time">
              {{ shop.businessOpenTime ? String(shop.businessOpenTime).slice(0, 5) : '' }}
              <template v-if="shop.businessOpenTime && shop.businessCloseTime"> – </template>
              {{ shop.businessCloseTime ? String(shop.businessCloseTime).slice(0, 5) : '' }}
            </text>
          </view>
          <text class="shop-card__action">门店详情 ›</text>
        </view>
      </template>
    </template>

    <IxGrain />
  </view>
</template>

<style lang="scss" scoped>
.top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 16rpx 0 0;
}

.brand {
  display: flex;
  align-items: baseline;
  gap: 16rpx;
}

.brand__zh {
  font-family: $i-serif;
  font-weight: 900;
  font-size: 38rpx;
  letter-spacing: 0.06em;
  color: $i-ink;
}

.brand__vr {
  width: 1rpx;
  height: 26rpx;
  background: $i-line;
  align-self: center;
}

.brand__en {
  font-family: $i-mono;
  font-size: 9px;
  letter-spacing: 0.2em;
  color: $i-muted;
}

.avatar {
  width: 66rpx;
  height: 66rpx;
  border-radius: 50%;
  border: 1rpx solid rgba(230, 180, 92, 0.5);
  display: flex;
  align-items: center;
  justify-content: center;
  font-family: $i-serif;
  font-size: 13px;
  color: $i-gold;
  background: rgba(230, 180, 92, 0.06);
}

.store {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-top: 18rpx;
}

.store__left {
  display: flex;
  align-items: center;
  gap: 8rpx;
  min-width: 0;
}

.store__pin {
  width: 8rpx;
  height: 8rpx;
  border-radius: 50%;
  background: $i-vermilion;
  flex: none;
}

.store__name {
  font-size: 12px;
  color: $i-ink-2;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.store__city {
  font-size: 12px;
  color: $i-muted;
}

.store__mono {
  font-family: $i-mono;
  font-size: 9px;
  letter-spacing: 0.14em;
  color: $i-faint;
  flex: none;
}

.hero {
  margin-top: 26rpx;
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 20rpx;
}

.hero .ix-display {
  font-size: 56rpx;
}

.hero__cd {
  text-align: right;
  flex: none;
}

.hero__cd-label {
  display: block;
  font-family: $i-mono;
  font-size: 9px;
  letter-spacing: 0.16em;
  color: $i-muted;
}

// “N 部在演”是信息不是装饰，单独抬到 12px
.hero__cd-meta {
  font-family: $i-sans;
  font-size: 12px;
  letter-spacing: 0.04em;
  color: $i-ink-2;
}

.hero__cd-value {
  display: block;
  margin-top: 6rpx;
  font-family: $i-mono;
  font-size: 13px;
  color: $i-gold;
}

.ticket {
  margin-top: 30rpx;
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
  letter-spacing: 0.16em;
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
  letter-spacing: 0.18em;
  color: $i-vermilion-deep;
  border: 1rpx solid rgba(179, 34, 26, 0.55);
  padding: 6rpx 10rpx;
  transform: rotate(3deg);
}

.tk-title {
  display: block;
  margin-top: 20rpx;
  font-family: $i-serif;
  font-weight: 900;
  font-size: 36px;
  line-height: 1.05;
  letter-spacing: -0.02em;
  color: $i-paper-ink;
}

.tk-when {
  display: flex;
  align-items: flex-end;
  gap: 16rpx;
  margin-top: 18rpx;
  padding-bottom: 14rpx;
  border-bottom: 1rpx solid rgba(33, 26, 18, 0.28);
}

.tk-date {
  font-family: $i-mono;
  font-size: 22px;
  letter-spacing: -0.04em;
  line-height: 0.9;
  color: $i-paper-ink;
}

.tk-week {
  font-family: $i-mono;
  font-size: 12px;
  color: $i-paper-ink-2;
  padding-bottom: 4rpx;
}

.tk-time {
  margin-left: auto;
  text-align: right;
}

.tk-time__value {
  display: block;
  font-family: $i-mono;
  font-size: 32px;
  letter-spacing: -0.04em;
  line-height: 0.9;
  color: $i-vermilion-deep;
}

.tk-time__hint {
  display: block;
  margin-top: 6rpx;
  font-size: 12px;
  letter-spacing: 0.1em;
  color: $i-paper-ink-2;
}

.tk-meta {
  display: flex;
  margin-top: 16rpx;
}

.tk-meta__item {
  flex: 1;
  padding-left: 14rpx;
  border-left: 1rpx solid rgba(33, 26, 18, 0.16);

  &:first-child {
    padding-left: 0;
    border-left: none;
  }
}

.tk-meta__b {
  display: block;
  font-size: 13px;
  font-weight: 700;
  color: $i-paper-ink;
}

.tk-meta__s {
  display: block;
  margin-top: 4rpx;
  font-size: 12px;
  letter-spacing: 0.04em;
  color: $i-paper-ink-2;
}

.tk-role {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16rpx;
  margin-top: 16rpx;
}

.tk-role__left {
  min-width: 0;
  max-width: 72%;
}

.tk-role__label {
  display: block;
  font-family: $i-mono;
  font-size: 12px;
  letter-spacing: 0.06em;
  color: $i-paper-ink-2;
}

.tk-role__name {
  display: block;
  margin-top: 4rpx;
  font-family: $i-serif;
  font-weight: 700;
  font-size: 13px;
  color: $i-vermilion-deep;
  line-height: 1.4;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.tk-role__name--pending {
  color: $i-paper-ink;
}

.tk-role__tip {
  display: block;
  margin-top: 2rpx;
  font-size: 12px;
  color: $i-paper-ink-2;
}

/* 印章承载状态信息，不跟随 18rpx 缩到 9px */
.tk-role .ix-stamp {
  font-size: 12px;
}

.tk-stub__mono {
  font-family: $i-mono;
  font-size: 12px;
  letter-spacing: 0.04em;
  color: $i-paper-ink;
}

.tk-stub__hint {
  font-size: 12px;
  color: $i-paper-ink-2;
  margin-right: 84rpx;
}

.tk-wax {
  position: absolute;
  left: 50%;
  top: -36rpx;
  margin-left: -34rpx;
  z-index: 6;
}

.cta {
  display: flex;
  gap: 18rpx;
  margin-top: 28rpx;
}

.cta__main {
  flex: 1;
  justify-content: flex-start;
  padding-left: 34rpx;
}

.cta__side {
  width: 200rpx;
  height: $i-h-btn;
  flex: none;
  border: 1rpx solid $i-line;
  border-radius: $i-r-sm;
  background: rgba(255, 255, 255, 0.03);
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 4rpx;
  transition: background 90ms ease-out;
}

.cta__side--pressed {
  background: rgba(244, 237, 224, 0.08);
}

.cta__side-title {
  font-size: 13px;
  color: $i-ink-2;
}

.cta__side-code {
  font-family: $i-mono;
  font-size: 13px;
  letter-spacing: 0.08em;
  color: $i-ink;
}

.boxlink {
  margin-top: 22rpx;
  padding: 22rpx;
  border: 1rpx solid rgba(230, 180, 92, 0.22);
  border-radius: $i-r-sm;
  background: linear-gradient(110deg, rgba(230, 180, 92, 0.08), rgba(230, 180, 92, 0.02));
  display: flex;
  align-items: center;
  gap: 20rpx;
}

.boxlink__key {
  width: 60rpx;
  height: 60rpx;
  border: 1rpx solid rgba(230, 180, 92, 0.45);
  border-radius: 50%;
  position: relative;
  flex: none;
  display: flex;
  align-items: center;
  justify-content: center;
}

.boxlink__key-hole {
  width: 14rpx;
  height: 14rpx;
  border: 3rpx solid $i-gold;
  border-radius: 50%;
  position: relative;

  &::after {
    content: '';
    position: absolute;
    left: 4rpx;
    top: 10rpx;
    width: 3rpx;
    height: 12rpx;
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
  margin-top: 6rpx;
  font-size: 12px;
  line-height: 1.5;
  color: $i-ink-2;
}

.boxlink__go {
  font-family: $i-mono;
  font-size: 12px;
  letter-spacing: 0.04em;
  color: $i-muted;
  flex: none;
}

/* 首屏下半屏补位：两张迷你票（无 tonight 数据时整块不渲染） */
.also {
  margin-top: 26rpx;
}

.also__head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  margin-bottom: 12rpx;
}

.also__title {
  font-size: 13px;
  letter-spacing: 0.06em;
  color: $i-ink-2;
}

.also__more {
  font-size: 12px;
  color: $i-muted;
}

.also__row {
  display: flex;
  gap: 16rpx;
}

.also__card {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 4rpx;
  padding: 18rpx 20rpx;
  border: 1rpx solid $i-line;
  border-radius: $i-r-sm;
  background: linear-gradient(150deg, #17241f, #0d1512);
}

.also__time {
  font-size: 15px;
  color: $i-gold;
}

.also__name {
  font-size: 13px;
  color: $i-ink;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.also__meta {
  font-size: 12px;
  color: $i-muted;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.also__price {
  margin-top: 4rpx;
  font-size: 13px;
  color: $i-ink-2;
}

.also__unit {
  font-size: 12px;
  color: $i-muted;
}

.stack {
  margin-top: 30rpx;
  white-space: nowrap;
}

.stack__inner {
  display: inline-flex;
  gap: 18rpx;
  padding-right: 12rpx;
}

.stack__card {
  position: relative;
  width: 570rpx;
  height: 660rpx;
  flex: none;
  overflow: hidden;
  border-radius: $i-r-sm;
  border: 1rpx solid rgba(230, 180, 92, 0.24);
  transform: rotate(-0.8deg);

  &:nth-child(2n) {
    transform: rotate(0.6deg);
  }
}

.stack__card--1 {
  border-color: rgba(232, 160, 180, 0.28);
}

.stack__card--2 {
  border-color: rgba(59, 240, 210, 0.22);
}

.stack__cover {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
}

.stack__veil {
  position: absolute;
  inset: 0;
  background: linear-gradient(180deg, rgba(12, 21, 18, 0.15) 20%, rgba(10, 14, 12, 0.92) 78%);
}

.stack__head {
  position: relative;
  display: flex;
  justify-content: space-between;
  padding: 24rpx;
}

.stack__type {
  font-family: $i-mono;
  font-size: 12px;
  letter-spacing: 0.08em;
  color: $i-gold-pale;
}

.stack__when {
  font-family: $i-mono;
  font-size: 12px;
  color: $i-ink-2;
}

.stack__body {
  position: absolute;
  left: 26rpx;
  right: 26rpx;
  bottom: 26rpx;
}

.stack__title {
  display: block;
  font-family: $i-serif;
  font-weight: 900;
  font-size: 52rpx;
  line-height: 1.1;
  color: $i-ink;
  white-space: normal;
  max-height: 2.2em;
  overflow: hidden;
}

.stack__hook {
  margin-top: 10rpx;
  font-size: 12px;
  line-height: 1.55;
  color: $i-ink-2;
  white-space: normal;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.stack__tags {
  display: flex;
  gap: 10rpx;
  margin-top: 14rpx;
  flex-wrap: wrap;
}

.stack__tag {
  font-size: 12px;
  color: $i-ink-2;
  border: 1rpx solid $i-line;
  padding: 4rpx 10rpx;
  border-radius: 2rpx;
}

.stack__meta {
  display: flex;
  gap: 8rpx;
  margin-top: 12rpx;
  font-size: 12px;
  color: $i-muted;
}

.stack__foot {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  margin-top: 16rpx;
  padding-top: 14rpx;
  border-top: 1rpx solid $i-line;
}

.stack__price {
  font-family: $i-mono;
  font-size: 34rpx;
  color: $i-gold;
}

.stack__unit {
  font-size: 12px;
  color: $i-muted;
}

.stack__next {
  font-size: 12px;
  color: $i-ink-2;
}

.stack__empty {
  width: 570rpx;
  padding: 48rpx 36rpx;
  border: 1rpx dashed $i-line;
  border-radius: $i-r-sm;
  display: flex;
  flex-direction: column;
  gap: 12rpx;
  color: $i-ink-2;
  font-size: 13px;
}

.stack__empty-sub {
  color: $i-muted;
  font-size: 12px;
}

.quick {
  display: flex;
  align-items: center;
  gap: 20rpx;
  margin-top: 24rpx;
}

.quick__btn {
  width: 280rpx;
  flex: none;
}

.quick__link {
  font-size: 12px;
  color: $i-muted;
}

.section {
  margin-top: 36rpx;
}

.section__head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  margin-bottom: 16rpx;
}

.section__title {
  font-size: 13px;
  letter-spacing: 0.06em;
  color: $i-ink-2;
}

.section__more {
  font-family: $i-mono;
  font-size: 12px;
  color: $i-muted;
}

.tonight {
  white-space: nowrap;
}

.tonight__inner {
  display: inline-flex;
  gap: 16rpx;
}

.tonight__card {
  display: flex;
  flex-direction: column;
  gap: 4rpx;
  width: 280rpx;
  flex: none;
  padding: 20rpx;
  border: 1rpx solid $i-line;
  border-radius: 2rpx;
  background: linear-gradient(150deg, #17241f, #0d1512);
}

.tonight__time {
  font-family: $i-mono;
  font-size: 32rpx;
  color: $i-gold;
}

.tonight__name {
  font-size: 13px;
  color: $i-ink;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.tonight__meta {
  font-size: 12px;
  color: $i-muted;
}

.tonight__price {
  margin-top: 8rpx;
  font-family: $i-mono;
  font-size: 13px;
  color: $i-ink-2;
}

.tonight__unit {
  font-size: 12px;
  color: $i-muted;
}

.tonight__empty {
  padding: 28rpx;
  color: $i-muted;
  font-size: 12px;
}

.shop-card {
  margin-top: 40rpx;
  padding: 24rpx;
  border: 1rpx solid $i-line;
  border-radius: $i-r-sm;
  background: rgba(255, 255, 255, 0.02);
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.shop-card__name {
  display: block;
  color: $i-ink;
  font-size: 13px;
}

.shop-card__addr,
.shop-card__time {
  display: block;
  margin-top: 6rpx;
  color: $i-muted;
  font-size: 12px;
}

.shop-card__action {
  font-size: 12px;
  color: $i-gold;
  flex: none;
}

.state {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 14rpx;
  margin-top: 140rpx;
  text-align: center;
}

.state__title {
  font-family: $i-serif;
  font-weight: 900;
  font-size: 44rpx;
  color: $i-ink;
}

.state__sub {
  font-size: 13px;
  line-height: 1.6;
  color: $i-ink-2;
}

.state__actions {
  display: flex;
  gap: 18rpx;
  margin-top: 20rpx;
}

.state__btn {
  width: 260rpx;
}

.state__link {
  margin-top: 18rpx;
  font-size: 12px;
  color: $i-muted;
  text-decoration: underline;
}

/* 受邀进入：一行身份 + 一行场次，点击进接收者页 */
.invite {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16rpx;
  margin-top: 24rpx;
  padding: 20rpx 24rpx;
  border: 1rpx solid rgba(230, 180, 92, 0.28);
  border-radius: 6rpx;
  background: rgba(230, 180, 92, 0.08);
}

.invite__tx {
  flex: 1;
  min-width: 0;
}

.invite__line {
  display: block;
  color: $i-ink;
  font-size: 13px;
}

.invite__meta {
  display: block;
  margin-top: 4rpx;
  color: $i-ink-2;
  font-size: 12px;
}

.invite__go {
  flex-shrink: 0;
  color: $i-gold;
  font-size: 12px;
}

.lock {
  position: relative;
  width: 150rpx;
  height: 170rpx;
  margin-bottom: 12rpx;
}

.lock__shackle {
  position: absolute;
  left: 50%;
  top: 0;
  width: 92rpx;
  height: 92rpx;
  margin-left: -46rpx;
  border: 10rpx solid rgba(230, 180, 92, 0.55);
  border-bottom: none;
  border-radius: 46rpx 46rpx 0 0;
}

.lock__body {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  height: 108rpx;
  border: 3rpx solid rgba(230, 180, 92, 0.55);
  border-radius: 10rpx;
  background: linear-gradient(160deg, rgba(230, 180, 92, 0.14), rgba(230, 180, 92, 0.03));
  display: flex;
  align-items: center;
  justify-content: center;
}

.lock__hole {
  width: 22rpx;
  height: 22rpx;
  border-radius: 50%;
  border: 4rpx solid $i-gold;
  position: relative;

  &::after {
    content: '';
    position: absolute;
    left: 7rpx;
    top: 16rpx;
    width: 4rpx;
    height: 20rpx;
    background: $i-gold;
  }
}

.skeleton {
  background: linear-gradient(90deg, #121d19, #182722, #121d19);
  border-radius: 12rpx;
  animation: skeleton 1.2s ease-in-out infinite;
}

.sk-hero {
  height: 90rpx;
  margin-top: 30rpx;
}

.sk-ticket {
  height: 560rpx;
  margin-top: 30rpx;
}

.sk-row {
  height: 120rpx;
  margin-top: 24rpx;
}

.sh-mono {
  font-family: $i-mono;
}

@media (max-width: 340px) {
  .stack__card {
    width: 512rpx;
    height: 600rpx;
  }

  .stack__title {
    font-size: 46rpx;
  }

  /* 320：票根只留 4 项主信息（厅/人数、合计、核销码、倒计时），字号不缩 */
  .ticket {
    margin-top: 20rpx;
  }

  /* 320 存根窄，火漆会压住到店提示，直接隐藏装饰 */
  .tk-wax {
    display: none;
  }

  .tk-title {
    margin-top: 12rpx;
    font-size: 32px;
  }

  .tk-when {
    margin-top: 12rpx;
    padding-bottom: 10rpx;
  }

  .tk-date {
    font-size: 20px;
  }

  .tk-time__value {
    font-size: 28px;
  }

  .tk-meta {
    margin-top: 10rpx;
  }

  .tk-meta__item--extra,
  .tk-role {
    display: none;
  }

  .cta {
    margin-top: 20rpx;
  }

  .cta__side {
    width: 176rpx;
    height: $i-h-btn-320;
  }

  .state__btn {
    width: 240rpx;
  }
}
</style>
