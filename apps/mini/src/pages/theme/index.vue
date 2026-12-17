<script setup lang="ts">
import { computed, ref } from 'vue';
import { onLoad } from '@dcloudio/uni-app';
import type { Shop, Theme, ThemeAddonSku, ThemeCharacter } from '@storyhouse/types';
import { api } from '@/utils/api';
import { money, timeOf, dateLabel } from '@/utils/format';
import { contentSummary, resolveContentFlags, type ContentFlag } from '@/utils/content-flags';
import ContentNoticeSheet from '@/components/ContentNoticeSheet.vue';
import GalleryStrip from '@/components/GalleryStrip.vue';
import CharacterSheet from '@/components/CharacterSheet.vue';

const TYPE_LABELS: Record<string, string> = {
  SCRIPT: '剧本杀',
  ESCAPE: '剧情密室',
  NPC_HALL: '互动馆',
};

const themeId = ref('1');
const entryScene = ref('home');
const theme = ref<Theme | null>(null);
const shop = ref<Shop | null>(null);
const loading = ref(true);
const error = ref('');
const coverFailed = ref(false);
const noticeOpen = ref(false);
const preShowOpen = ref(false);
const motionOn = ref(uni.getStorageSync('sh_motion') !== 'off');
const rootClass = computed(() => (motionOn.value ? 'sh-page' : 'sh-page reduce-motion'));

/** 1–5 才渲染；0/缺省不渲染，不出现 0 或 —（AC-PX-02） */
function levelValue(value?: number): number {
  const level = Number(value ?? 0);
  return level >= 1 && level <= 5 ? level : 0;
}
const horrorLevel = computed(() => levelValue(theme.value?.horrorLevel));
const difficultyLevel = computed(() => levelValue(theme.value?.difficultyLevel));
const sellingPoints = computed(() =>
  (theme.value?.sellingPoints ?? []).filter((item) => Boolean(item)).slice(0, 3),
);
const typeLabel = computed(
  () => TYPE_LABELS[String(theme.value?.type ?? '')] ?? String(theme.value?.type ?? ''),
);
const assets = computed(() => theme.value?.assets ?? []);
const coverUrl = computed(
  () => assets.value.find((item) => item.assetType === 'COVER' && item.url)?.url ?? '',
);
const gallery = computed(() =>
  assets.value.filter((item) => item.assetType === 'GALLERY' && item.url).map((item) => item.url),
);
/** 内容提示：ageNotice 命中固定枚举；无提示时整块不渲染（AC-PX-05） */
const contentFlags = computed<ContentFlag[]>(() => resolveContentFlags(theme.value?.ageNotice));
const noticeSummary = computed(() => contentSummary(contentFlags.value));
const hasStrongFlag = computed(() => contentFlags.value.some((flag) => flag.strong));
const hasContentNotice = computed(
  () => contentFlags.value.length > 0 || Boolean(theme.value?.ageNotice),
);
const castCount = computed(() => Number(theme.value?.castSummary?.count ?? 0));
const characters = computed<ThemeCharacter[]>(() => theme.value?.characters ?? []);
const tryonableCharacters = computed(() => characters.value.filter((item) => item.tryonable));
/** 试装照：按角色服装展开，优先展示带图服装（演示内容包 §2.7/§3.7/§4.7） */
const tryonShots = computed(() =>
  characters.value
    .flatMap((character) =>
      (character.costumes ?? []).map((costume) => ({ character, costume })),
    )
    .sort((left, right) => Number(Boolean(right.costume.imageUrl)) - Number(Boolean(left.costume.imageUrl)))
    .slice(0, 8),
);
const failedCostumes = ref<string[]>([]);
function markCostumeFailed(key: string): void {
  if (!failedCostumes.value.includes(key)) {
    failedCostumes.value = [...failedCostumes.value, key];
  }
}
const costumeIncluded = computed(() => theme.value?.costumeIncluded === true);
/** B2.7-1：可加购项（到店加购，只读展示，不提供线上购买入口） */
const addons = computed<ThemeAddonSku[]>(() => theme.value?.addons ?? []);
const activeCharacter = ref<ThemeCharacter | null>(null);
const characterSheetOpen = ref(false);
const failedPortraits = ref<string[]>([]);
const filingNo = computed(() =>
  theme.value?.filingStatus === 'FILED' ? (theme.value.filingNo ?? '') : '',
);
const businessHours = computed(() => {
  const open = shop.value?.businessOpenTime ? String(shop.value.businessOpenTime).slice(0, 5) : '';
  const close = shop.value?.businessCloseTime
    ? String(shop.value.businessCloseTime).slice(0, 5)
    : '';
  return open && close ? `${open} – ${close}` : open || close;
});
/**
 * 角色横滑卡宽度：320 窄屏按 UI 稿收窄到 220rpx，375 保持 260rpx。
 * 用 upx2px 落成 px 绑定，避免预览容器里 `@media screen` 不生效时回落到 260rpx。
 */
const castCardWidth = (() => {
  const narrow = uni.getSystemInfoSync().windowWidth <= 350;
  return `${uni.upx2px(narrow ? 220 : 260)}px`;
})();

function track(event: string, props?: Record<string, unknown>): void {
  void api
    .trackEvent({
      event,
      themeId: themeId.value,
      shopId: theme.value?.shopId,
      source: 'mini',
      props,
    })
    .catch(() => undefined);
}

async function load(): Promise<void> {
  loading.value = true;
  error.value = '';
  try {
    const res = await api.getTheme(themeId.value);
    theme.value = res.data;
    track('theme_view', { entryScene: entryScene.value });
    await loadShop();
  } catch (err) {
    error.value = (err as Error).message;
  } finally {
    setTimeout(() => {
      loading.value = false;
    }, 500);
  }
}

/** 到场须知使用门店档案现有字段，不新建表（P0-4） */
async function loadShop(): Promise<void> {
  const shopId = theme.value?.shopId;
  if (!shopId) {
    shop.value = null;
    return;
  }
  try {
    const res = await api.getShop(shopId);
    shop.value = res.data;
  } catch {
    shop.value = null;
  }
}

function goBack(): void {
  uni.navigateBack({ fail: () => uni.switchTab({ url: '/pages/home/index' }) });
}

function openSlots(position: 'section' | 'bottom'): void {
  track('theme_slot_click', { position });
  uni.navigateTo({
    url: `/pages/slots/index?themeId=${themeId.value}&entryScene=${entryScene.value}`,
  });
}

function openShop(): void {
  const current = theme.value;
  if (!current?.shopId) return;
  uni.navigateTo({ url: `/pages/shop/index?id=${current.shopId}` });
}

function openContentNotice(): void {
  noticeOpen.value = true;
  track('content_notice_open', { code: contentFlags.value.map((flag) => flag.code) });
}

function togglePreShow(): void {
  if (!preShowOpen.value) {
    track('pre_show_open', { shopId: shop.value?.id ?? null });
  }
  preShowOpen.value = !preShowOpen.value;
}

function onGalleryView(index: number): void {
  track('gallery_view', { index });
}

function markPortraitFailed(id: string): void {
  if (!failedPortraits.value.includes(id)) {
    failedPortraits.value = [...failedPortraits.value, id];
  }
}

function openCharacter(character: ThemeCharacter): void {
  activeCharacter.value = character;
  characterSheetOpen.value = true;
  track('character_view', { characterId: character.id });
}

/** 无脸模板试装：只在本地合成概念卡，不上传照片、不调用生成接口 */
function openTryon(characterId?: string, costumeId?: string): void {
  const target = characterId || tryonableCharacters.value[0]?.id;
  if (!target) {
    uni.showToast({ title: '该主题暂无可试装的角色', icon: 'none' });
    return;
  }
  track('tryon_entry', { characterId: target });
  characterSheetOpen.value = false;
  const costumeQuery = costumeId ? `&costumeId=${costumeId}` : '';
  uni.navigateTo({
    url: `/pages/tryon/index?themeId=${themeId.value}&characterId=${target}${costumeQuery}`,
  });
}

function openMyCharacters(): void {
  uni.navigateTo({
    url: `/pages/my-characters/index?themeId=${themeId.value}&themeName=${encodeURIComponent(String(theme.value?.name ?? ''))}`,
  });
}

/** B2.7：线上预订开启时引导选场后下单；关闭时提示到店加购 */
function onAddonTap(addon: ThemeAddonSku): void {
  track('theme_addon_tap', { addonId: addon.id, skuType: addon.skuType, buyMode: addon.buyMode });
  if (addon.onlineReservable) {
    uni.navigateTo({
      url: `/pages/slots/index?themeId=${themeId.value}&shopId=${theme.value?.shopId ?? ''}`,
    });
    return;
  }
  uni.showToast({ title: `${addon.name}请在到店后向前台加购`, icon: 'none' });
}

function openCharacterSlots(characterId: string): void {
  characterSheetOpen.value = false;
  track('theme_slot_click', { position: 'character', characterId });
  uni.navigateTo({
    url: `/pages/slots/index?themeId=${themeId.value}&entryScene=${entryScene.value}&characterId=${characterId}`,
  });
}

function callShop(): void {
  const phone = shop.value?.phone;
  if (!phone) return;
  uni.makePhoneCall({ phoneNumber: phone, fail: () => undefined });
}

onLoad((options) => {
  if (options?.id) themeId.value = String(options.id);
  if (options?.entryScene) entryScene.value = String(options.entryScene);
  void load();
});
</script>

<template>
  <view :class="rootClass">
    <view class="sh-nav">
      <view class="sh-nav__back" @tap="goBack">‹</view>
      <view class="sh-nav__title">主题详情</view>
      <view class="nav-space" />
    </view>

    <view v-if="loading" class="cover skeleton" />
    <view v-else-if="error" class="error">{{ error }}</view>
    <template v-else-if="theme">
      <view class="cover enter">
        <image
          v-if="coverUrl && !coverFailed"
          class="cover__img"
          :src="coverUrl"
          mode="aspectFill"
          @error="coverFailed = true"
        />
        <view class="cover__glow" />
        <view class="cover__veil" />
        <view class="cover__mono sh-mono">STORYHOUSE · {{ typeLabel }}</view>
        <view class="cover__title">{{ theme.name }}</view>
        <view class="cover__tags">
          <text v-for="tag in theme.tags" :key="tag" class="sh-chip sh-chip--on">{{ tag }}</text>
        </view>
      </view>

      <view
        v-if="theme.shopName"
        class="shop-line enter"
        style="animation-delay: 24ms"
        @tap="openShop"
      >
        <text class="shop-line__name">{{ theme.shopName }}</text>
        <text class="shop-line__more">门店信息 ›</text>
      </view>

      <view class="facts enter" style="animation-delay: 32ms">
        <view class="fact">
          <view class="fact__value sh-mono">{{ theme.durationMin }}</view>
          <view class="fact__label">分钟</view>
        </view>
        <view class="fact">
          <view class="fact__value sh-mono">{{ theme.minPlayers }}–{{ theme.maxPlayers }}</view>
          <view class="fact__label">人数</view>
        </view>
        <view v-if="horrorLevel" class="fact">
          <view class="fact__value sh-mono">
            {{ horrorLevel }}
            <view class="meter">
              <view
                v-for="dot in 5"
                :key="`h-${dot}`"
                class="meter__dot"
                :class="{ 'meter__dot--on': dot <= horrorLevel }"
              />
            </view>
          </view>
          <view class="fact__label">恐怖度</view>
        </view>
        <view v-if="difficultyLevel" class="fact">
          <view class="fact__value sh-mono">
            {{ difficultyLevel }}
            <view class="meter">
              <view
                v-for="dot in 5"
                :key="`d-${dot}`"
                class="meter__dot"
                :class="{ 'meter__dot--on': dot <= difficultyLevel }"
              />
            </view>
          </view>
          <view class="fact__label">难度</view>
        </view>
      </view>

      <view v-if="sellingPoints.length" class="selling enter" style="animation-delay: 38ms">
        <text v-for="point in sellingPoints" :key="point" class="selling__item">{{ point }}</text>
      </view>

      <view
        v-if="hasContentNotice"
        class="notice-line enter"
        style="animation-delay: 44ms"
        @tap="openContentNotice"
      >
        <view v-if="hasStrongFlag" class="notice-line__alert" />
        <text class="notice-line__text">含 {{ noticeSummary || '适龄与内容提示' }}</text>
        <text class="notice-line__more">查看全部 ›</text>
      </view>

      <view class="section enter" style="animation-delay: 84ms">
        <view class="section__title">故事简介</view>
        <view class="desc">{{ theme.description }}</view>
        <view v-if="castCount > 0" class="cast-line">本场约 {{ castCount }} 位演职人员参与</view>
      </view>

      <view v-if="gallery.length" class="section enter" style="animation-delay: 108ms">
        <view class="section__title">剧照</view>
        <GalleryStrip :images="gallery" :theme-name="theme.name" @view="onGalleryView" />
      </view>

      <view v-if="characters.length" class="section enter" style="animation-delay: 126ms">
        <view class="section__head">
          <text class="section__title">角色与服装</text>
          <text class="section__more" @tap="openMyCharacters">角色意愿 ›</text>
        </view>
        <scroll-view scroll-x class="cast-strip">
          <view
            v-for="character in characters"
            :key="character.id"
            class="cast-card"
            :style="{ width: castCardWidth }"
            @tap="openCharacter(character)"
          >
            <view class="cast-card__visual">
              <image
                v-if="character.portraitUrl && !failedPortraits.includes(character.id)"
                class="cast-card__img"
                :src="character.portraitUrl"
                mode="aspectFill"
                @error="markPortraitFailed(character.id)"
              />
              <view v-else class="cast-card__fallback">
                <text class="cast-card__fallback-name">{{ character.name }}</text>
                <text class="cast-card__fallback-hint">定妆照整理中</text>
              </view>
              <view v-if="character.tryonable" class="cast-card__badge">可试装</view>
            </view>
            <view class="cast-card__body">
              <view class="cast-card__name">{{ character.name }}</view>
              <view class="cast-card__role">{{ character.archetype || '角色' }}</view>
              <view class="cast-card__meta">{{ character.costumeCount }} 套服装</view>
            </view>
            <view
              class="cast-card__tryon-hit"
              @tap.stop="character.tryonable && openTryon(character.id)"
            >
              <view
                class="cast-card__tryon"
                :class="{ 'cast-card__tryon--off': !character.tryonable }"
              >
                {{ character.tryonable ? '试装' : '待上架' }}
              </view>
            </view>
          </view>
        </scroll-view>
        <view class="cast-note">
          <text v-if="costumeIncluded">本场含基础换装 · </text>试装为模板示意，现场以门店服装为准
        </view>
      </view>

      <view v-if="tryonShots.length" class="section enter" style="animation-delay: 148ms">
        <view class="section__head">
          <text class="section__title">试装照</text>
          <text class="section__more">{{ tryonShots.length }} 套 · 可试装</text>
        </view>
        <scroll-view scroll-x class="shot-strip">
          <view
            v-for="shot in tryonShots"
            :key="shot.costume.id"
            class="shot-card"
            @tap="openTryon(shot.character.id, shot.costume.id)"
          >
            <view class="shot-card__visual">
              <image
                v-if="shot.costume.imageUrl && !failedCostumes.includes(shot.costume.id)"
                class="shot-card__img"
                :src="shot.costume.imageUrl"
                mode="aspectFill"
                @error="markCostumeFailed(shot.costume.id)"
              />
              <view v-else class="shot-card__fallback">
                <text class="shot-card__fallback-name">{{ shot.costume.name }}</text>
                <text class="shot-card__fallback-hint">试装照整理中</text>
              </view>
              <view v-if="shot.costume.rentable" class="shot-card__badge">可租</view>
            </view>
            <view class="shot-card__name">{{ shot.costume.name }}</view>
            <view class="shot-card__meta">
              {{ shot.character.name }}<text v-if="shot.costume.sizes"> · {{ shot.costume.sizes }}</text>
            </view>
          </view>
        </scroll-view>
      </view>

      <view v-if="addons.length" class="section enter" style="animation-delay: 168ms">
        <view class="section__head">
          <text class="section__title">妆造与跟拍</text>
          <text class="section__more">
            {{ addons.some((item) => item.onlineReservable) ? '在线预订 · 到店付款' : '到店加购' }}
          </text>
        </view>
        <view class="addon-list">
          <view v-for="addon in addons" :key="addon.id" class="addon-item" @tap="onAddonTap(addon)">
            <view class="addon-item__body">
              <view class="addon-item__name">
                {{ addon.name }}
                <text class="addon-item__type">{{ addon.skuTypeLabel }}</text>
              </view>
              <view v-if="addon.subtitle" class="addon-item__sub">{{ addon.subtitle }}</view>
              <view class="addon-item__meta">
                <text v-if="addon.durationMin > 0">{{ addon.durationMin }} 分钟</text>
                <text v-if="addon.leadMinutes > 0">建议提前 {{ addon.leadMinutes }} 分钟到店</text>
                <text v-if="addon.photosIncluded > 0">含 {{ addon.photosIncluded }} 张精修</text>
                <text v-if="addon.sizes.length">{{ addon.sizes.join('/') }}</text>
                <text v-if="addon.depositAmount > 0"
                  >押金 {{ money(addon.depositAmount) }}（另计）</text
                >
              </view>
              <view class="addon-item__rule">{{ addon.refundRuleText }}</view>
            </view>
            <view class="addon-item__side">
              <text class="addon-item__price">{{ money(addon.price) }}</text>
              <text class="addon-item__tag">{{ addon.buyModeText }}</text>
            </view>
          </view>
        </view>
        <view class="cast-note">
          {{
            addons.some((item) => item.onlineReservable)
              ? '在线预订不预付，到店付款；最终以门店确认为准'
              : '加购服务到店在前台办理，本页只做展示，不线上收款'
          }}
        </view>
      </view>

      <view class="section enter" style="animation-delay: 210ms">
        <view class="section__head">
          <text class="section__title">近期场次</text>
          <text class="section__more" @tap="openSlots('section')">全部场次 ›</text>
        </view>
        <view
          v-for="slot in (theme.slots ?? []).slice(0, 3)"
          :key="slot.id"
          class="slot"
          @tap="openSlots('section')"
        >
          <view class="slot__time sh-mono">{{ timeOf(slot.startAt) }}</view>
          <view class="slot__body">
            <view class="slot__name">{{ dateLabel(slot.startAt) }} · {{ slot.roomName }}</view>
            <view class="slot__meta"
              >已拼 {{ slot.soldSeats }}/{{ slot.maxPlayers }} 人 ·
              {{
                slot.groupState === 'READY'
                  ? '已成局'
                  : slot.groupState === 'WAITING'
                    ? '拼场中'
                    : '可预订'
              }}</view
            >
          </view>
          <view class="slot__price sh-mono">{{ money(slot.seatPrice) }}</view>
        </view>
        <view v-if="!(theme.slots ?? []).length" class="empty">近期暂无可约场次</view>
      </view>

      <view v-if="shop" class="section enter" style="animation-delay: 252ms">
        <view class="section__head" @tap="togglePreShow">
          <text class="section__title">剧场与到店</text>
          <text class="section__more">{{ preShowOpen ? '收起' : '展开' }}</text>
        </view>
        <view v-if="preShowOpen" class="pre-show">
          <view class="pre-row">
            <text class="pre-row__label">地址</text>
            <text class="pre-row__value">{{ shop.address }}</text>
          </view>
          <view v-if="businessHours" class="pre-row">
            <text class="pre-row__label">营业</text>
            <text class="pre-row__value sh-mono">{{ businessHours }}</text>
          </view>
          <view v-if="shop.phone" class="pre-row" @tap="callShop">
            <text class="pre-row__label">电话</text>
            <text class="pre-row__value pre-row__value--link sh-mono">{{ shop.phone }}</text>
          </view>
          <view class="pre-tip">建议提前 15 分钟到店换装</view>
          <view v-if="filingNo" class="pre-row">
            <text class="pre-row__label">备案号</text>
            <text class="pre-row__value sh-mono">{{ filingNo }}</text>
          </view>
        </view>
      </view>

      <view class="sh-bottom-bar detail-bar">
        <view class="price">
          <view class="price__label">拼场起</view>
          <view class="price__value sh-mono"
            >{{ money(theme.priceSeat) }}<text class="unit">/人</text></view
          >
          <view class="price__note">{{ costumeIncluded ? '含基础换装' : '服装到店可选' }}</view>
        </view>
        <view v-if="tryonableCharacters.length" class="bar-tryon" @tap="openTryon()">试装</view>
        <view class="sh-btn bar-cta" @tap="openSlots('bottom')">选择场次</view>
      </view>

      <CharacterSheet
        :visible="characterSheetOpen"
        :character="activeCharacter"
        :theme-name="theme.name"
        @close="characterSheetOpen = false"
        @tryon="openTryon"
        @slots="openCharacterSlots"
      />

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

.cover {
  position: relative;
  margin-top: 16rpx;
  height: 480rpx;
  border-radius: 36rpx;
  border: 1rpx solid $m-brandline;
  background: linear-gradient(150deg, #1b2b28, #0d1416 60%, #1a1712);
  overflow: hidden;
}

.cover__img {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.cover__glow {
  position: absolute;
  width: 620rpx;
  height: 620rpx;
  right: -180rpx;
  top: -220rpx;
  border-radius: 50%;
  background: radial-gradient(circle, rgba(63, 209, 180, 0.32), transparent 66%);
}

.cover__veil {
  position: absolute;
  inset: 0;
  background: linear-gradient(180deg, rgba(6, 10, 11, 0.08) 30%, rgba(6, 10, 11, 0.78) 100%);
}

.shop-line {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  margin-top: 18rpx;
  padding: 0 4rpx;
}

.shop-line__name {
  color: $m-ink2;
  font-size: 24rpx;
}

.shop-line__more {
  color: $m-brand;
  font-size: 21rpx;
}

.cover__mono {
  position: absolute;
  top: 32rpx;
  left: 32rpx;
  color: $m-gold;
  font-size: 18rpx;
  letter-spacing: 0.14em;
}

.cover__title {
  position: absolute;
  left: 32rpx;
  bottom: 100rpx;
  color: $m-ink;
  font-family: 'Noto Serif CJK SC', 'Songti SC', serif;
  font-size: 68rpx;
  font-weight: 600;
  letter-spacing: 0.06em;
  text-shadow: 0 12rpx 32rpx rgba(0, 0, 0, 0.55);
}

.cover__tags {
  position: absolute;
  left: 32rpx;
  bottom: 32rpx;
  display: flex;
  gap: 12rpx;
}

.facts {
  margin-top: 22rpx;
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  border: 1rpx solid $m-line;
  border-radius: 26rpx;
  background: $m-card;
  padding: 20rpx 0;
}

.fact {
  text-align: center;
  border-right: 1rpx solid $m-line2;
  padding: 0 6rpx;
}

.fact:last-child {
  border-right: none;
}

.fact__value {
  color: $m-ink;
  font-size: 32rpx;
  font-weight: 600;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6rpx;
}

.fact__label {
  margin-top: 4rpx;
  color: $m-muted;
  font-size: 24rpx;
}

.meter {
  display: inline-flex;
  align-items: center;
  gap: 3rpx;
}

.meter__dot {
  width: 8rpx;
  height: 8rpx;
  border-radius: 50%;
  background: $m-line2;
}

.meter__dot--on {
  background: $m-brand;
}

.selling {
  margin-top: 14rpx;
  display: flex;
  flex-wrap: wrap;
  gap: 10rpx;
}

.selling__item {
  padding: 4rpx 14rpx;
  border: 1rpx solid $m-line;
  border-radius: 999rpx;
  color: $m-ink2;
  font-size: 22rpx;
}

.cast-strip {
  margin-top: 14rpx;
  white-space: nowrap;
}

.cast-card {
  position: relative;
  display: inline-block;
  width: 260rpx;
  margin-right: 18rpx;
  vertical-align: top;
  border: 1rpx solid $m-line;
  border-radius: 24rpx;
  background: $m-card;
  overflow: hidden;
}

.cast-card__visual {
  position: relative;
  height: 240rpx;
  background: linear-gradient(150deg, #1b2b28, #0d1416 62%, #1a1712);
}

.cast-card__img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.cast-card__fallback {
  height: 100%;
  padding: 18rpx;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  justify-content: flex-end;
  gap: 4rpx;
  background:
    radial-gradient(120% 90% at 84% 10%, rgba(63, 209, 180, 0.26), transparent 62%),
    linear-gradient(150deg, #1b2b28, #0d1416 62%, #1a1712);
}

.cast-card__fallback-name {
  color: $m-ink;
  font-family: 'Noto Serif CJK SC', 'Songti SC', serif;
  font-size: 32rpx;
  letter-spacing: 0.06em;
}

.cast-card__fallback-hint {
  color: $m-faint;
  font-size: 18rpx;
}

.cast-card__badge {
  position: absolute;
  top: 12rpx;
  left: 12rpx;
  padding: 2rpx 12rpx;
  border-radius: 999rpx;
  border: 1rpx solid $m-goldline;
  background: $m-gold-bg;
  color: $m-gold;
  font-size: 18rpx;
}

.cast-card__body {
  padding: 12rpx 16rpx 4rpx;
}

.cast-card__name {
  color: $m-ink;
  font-size: 26rpx;
  font-weight: 600;
}

.cast-card__role {
  margin-top: 2rpx;
  color: $m-muted;
  font-size: 20rpx;
  overflow: hidden;
  text-overflow: ellipsis;
}

.cast-card__meta {
  margin-top: 2rpx;
  color: $m-faint;
  font-size: 19rpx;
}

/* 热区固定 44px（视觉仍是 32px 胶囊），避免 320 下按钮被压到 24px 点不中 */
.cast-card__tryon-hit {
  display: flex;
  align-items: center;
  height: 44px;
  margin: 0 16rpx 8rpx;
}

.cast-card__tryon {
  flex: 1;
  height: 64rpx;
  border-radius: 999rpx;
  border: 1rpx solid $m-goldline;
  background: $m-gold-bg;
  color: $m-gold;
  font-size: 22rpx;
  display: flex;
  align-items: center;
  justify-content: center;
}

.cast-card__tryon--off {
  border-color: $m-line;
  background: $m-card-2;
  color: $m-faint;
}

.cast-note {
  margin-top: 10rpx;
  color: $m-faint;
  font-size: 20rpx;
}

.shot-strip {
  margin-top: 14rpx;
  white-space: nowrap;
}

.shot-card {
  display: inline-block;
  width: 220rpx;
  margin-right: 16rpx;
  vertical-align: top;
}

.shot-card__visual {
  position: relative;
  width: 220rpx;
  height: 280rpx;
  border-radius: 20rpx;
  border: 1rpx solid $m-line;
  overflow: hidden;
  background: linear-gradient(150deg, #1b2b28, #0d1416 62%, #1a1712);
}

.shot-card__img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.shot-card__fallback {
  height: 100%;
  padding: 16rpx;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  justify-content: flex-end;
  gap: 4rpx;
  background:
    radial-gradient(120% 80% at 90% 8%, rgba(217, 182, 120, 0.24), transparent 62%),
    linear-gradient(150deg, #262019, #12100d 62%, #1b2422);
}

.shot-card__fallback-name {
  color: $m-ink;
  font-family: 'Noto Serif CJK SC', 'Songti SC', serif;
  font-size: 26rpx;
  line-height: 1.4;
  white-space: normal;
}

.shot-card__fallback-hint {
  color: $m-faint;
  font-size: 18rpx;
}

.shot-card__badge {
  position: absolute;
  top: 10rpx;
  left: 10rpx;
  padding: 2rpx 10rpx;
  border-radius: 999rpx;
  border: 1rpx solid $m-goldline;
  background: $m-gold-bg;
  color: $m-gold;
  font-size: 18rpx;
}

.shot-card__name {
  margin-top: 8rpx;
  color: $m-ink2;
  font-size: 23rpx;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.shot-card__meta {
  margin-top: 2rpx;
  color: $m-muted;
  font-size: 19rpx;
}

/* B2.7-1 加购服务（到店加购，只读展示） */
.addon-list {
  display: flex;
  flex-direction: column;
  gap: 12rpx;
  margin-top: 16rpx;
}

.addon-item {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16rpx;
  padding: 20rpx;
  border: 1rpx solid $m-line;
  border-radius: 16rpx;
  background: $m-card;
}

.addon-item__body {
  flex: 1;
  min-width: 0;
}

.addon-item__name {
  color: $m-ink;
  font-size: 27rpx;
  font-weight: 600;
}

.addon-item__type {
  margin-left: 8rpx;
  padding: 2rpx 8rpx;
  border: 1rpx solid $m-line;
  border-radius: 6rpx;
  color: $m-muted;
  font-size: 18rpx;
  font-weight: 400;
}

.addon-item__sub {
  margin-top: 6rpx;
  color: $m-ink2;
  font-size: 22rpx;
}

.addon-item__meta {
  display: flex;
  flex-wrap: wrap;
  gap: 12rpx;
  margin-top: 8rpx;
  color: $m-faint;
  font-size: 20rpx;
}

.addon-item__rule {
  margin-top: 8rpx;
  color: $m-faint;
  font-size: 19rpx;
}

.addon-item__side {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 8rpx;
  white-space: nowrap;
}

.addon-item__price {
  color: $m-ink;
  font-size: 28rpx;
  font-weight: 650;
}

.addon-item__tag {
  padding: 4rpx 12rpx;
  border: 1rpx solid $m-line;
  border-radius: 99rpx;
  color: $m-muted;
  font-size: 19rpx;
}

.detail-bar {
  justify-content: space-between;
  gap: 14rpx;
}

.price__note {
  margin-top: 2rpx;
  color: $m-muted;
  font-size: 18rpx;
}

.bar-tryon {
  width: 104rpx;
  height: 96rpx;
  border-radius: 22rpx;
  border: 1rpx solid $m-goldline;
  background: $m-gold-bg;
  color: $m-gold;
  font-size: 26rpx;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.bar-cta {
  flex: 1;
}

.notice-line {
  margin-top: 16rpx;
  display: flex;
  align-items: center;
  gap: 10rpx;
  color: $m-amber;
  font-size: 24rpx;
}

.notice-line__alert {
  width: 10rpx;
  height: 10rpx;
  border-radius: 50%;
  background: $m-red;
  flex-shrink: 0;
}

.notice-line__text {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.notice-line__more {
  color: $m-amber;
  font-size: 22rpx;
  flex-shrink: 0;
}

.section {
  margin-top: 36rpx;
}

.section__head {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
}

.section__title {
  color: $m-ink;
  font-size: 30rpx;
  font-weight: 650;
}

.section__more {
  color: $m-muted;
  font-size: 22rpx;
}

.desc {
  margin-top: 14rpx;
  color: $m-ink2;
  font-size: 26rpx;
  line-height: 1.7;
  white-space: pre-line;
}

.cast-line {
  margin-top: 10rpx;
  color: $m-muted;
  font-size: 22rpx;
}

.pre-show {
  margin-top: 14rpx;
  border-top: 1rpx solid $m-line2;
  padding-top: 6rpx;
}

.pre-row {
  display: flex;
  gap: 18rpx;
  padding: 10rpx 0;
}

.pre-row__label {
  width: 96rpx;
  color: $m-muted;
  font-size: 24rpx;
  flex-shrink: 0;
}

.pre-row__value {
  flex: 1;
  color: $m-ink2;
  font-size: 24rpx;
  line-height: 1.6;
}

.pre-row__value--link {
  color: $m-brand;
}

.pre-tip {
  margin-top: 8rpx;
  padding: 14rpx 18rpx;
  border: 1rpx solid $m-amberline;
  border-radius: 16rpx;
  background: $m-amber-bg;
  color: $m-amber;
  font-size: 22rpx;
}

.slot {
  margin-top: 14rpx;
  padding: 20rpx 22rpx;
  border: 1rpx solid $m-line;
  border-radius: 22rpx;
  background: $m-card;
  display: flex;
  align-items: center;
  gap: 18rpx;
}

.slot__time {
  color: $m-brand;
  font-size: 28rpx;
  font-weight: 600;
}

.slot__body {
  flex: 1;
}

.slot__name {
  color: $m-ink2;
  font-size: 24rpx;
}

.slot__meta {
  margin-top: 2rpx;
  color: $m-muted;
  font-size: 20rpx;
}

.slot__price {
  color: $m-amber;
  font-size: 26rpx;
}

.empty {
  padding: 32rpx;
  color: $m-faint;
  font-size: 24rpx;
  text-align: center;
}

.sh-bottom-bar {
  justify-content: space-between;
}

.price__label {
  color: $m-muted;
  font-size: 20rpx;
}

.price__value {
  color: $m-amber;
  font-size: 34rpx;
  font-weight: 650;
}

.unit {
  font-size: 20rpx;
  color: $m-muted;
}

.flex1 {
  flex: 1;
}

.error {
  margin-top: 40rpx;
  padding: 32rpx;
  border: 1rpx solid $m-redline;
  background: $m-red-bg;
  color: $m-red;
  border-radius: 24rpx;
}

@media screen and (max-width: 350px) {
  .cover {
    height: 560rpx;
  }

  .cover__title {
    font-size: 54rpx;
  }

  .facts {
    grid-template-columns: repeat(2, 1fr);
    row-gap: 18rpx;
  }

  .fact {
    border-right: none;
  }

  .fact:nth-child(odd) {
    border-right: 1rpx solid $m-line2;
  }

  .desc {
    font-size: 28rpx;
  }

  .cast-card {
    width: 220rpx;
  }

  .cast-card__visual {
    height: 200rpx;
  }
}
</style>
