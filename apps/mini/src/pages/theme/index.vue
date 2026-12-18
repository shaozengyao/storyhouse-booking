<script setup lang="ts">
import { computed, ref } from 'vue';
import { onLoad } from '@dcloudio/uni-app';
import type { Shop, Theme, ThemeAddonSku, ThemeCharacter } from '@storyhouse/types';
import { api } from '@/utils/api';
import { money, timeOf, dateLabel } from '@/utils/format';
import { contentSummary, orderContentFlags, resolveContentFlags, type ContentFlag } from '@/utils/content-flags';
import {
  buildAudience,
  buildCharacterRelations,
  buildPlaySegments,
  fallbackTask,
  maxIntimacy,
  parseThemeDescription,
  type RelationEdge,
} from '@/utils/theme-story';
import ContentNoticeSheet from '@/components/ContentNoticeSheet.vue';
import GalleryStrip from '@/components/GalleryStrip.vue';
import CharacterSheet from '@/components/CharacterSheet.vue';
import IxWaxSeal from '@/components/immersive/IxWaxSeal.vue';

const TYPE_LABELS: Record<string, string> = {
  SCRIPT: '剧本杀',
  ESCAPE: '剧情密室',
  NPC_HALL: '互动馆',
};

const themeId = ref('1');
const entryScene = ref('home');
const pendingCharacterId = ref('');
const immersionTracked = ref(false);
const theme = ref<Theme | null>(null);
const shop = ref<Shop | null>(null);
const loading = ref(true);
const error = ref('');
const coverFailed = ref(false);
const noticeOpen = ref(false);
const preShowOpen = ref(false);
const motionOn = ref(uni.getStorageSync('sh_motion') !== 'off');
const rootClass = computed(() => {
  const classes = ['sh-page'];
  if (!motionOn.value) classes.push('reduce-motion');
  // 入场动画挂到首屏数据就绪之后，避免在空壳上播完再闪出正文
  if (!loading.value && !error.value) classes.push('ix-page-ready');
  return classes.join(' ');
});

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
/** 沉浸区：description 四段 + 角色关系 + 适合谁玩，全部复用现有字段（DDL=0） */
const story = computed(() => parseThemeDescription(theme.value?.description));
const relations = computed(() => buildCharacterRelations(characters.value));
const playSegments = computed(() => buildPlaySegments(theme.value?.type, theme.value?.durationMin));
const taskText = computed(() => story.value.task || fallbackTask(theme.value?.type));
const audienceChips = computed(() => buildAudience(theme.value, characters.value).chips);
const intimacy = computed(() => maxIntimacy(characters.value));
const orderedFlags = computed(() => orderContentFlags(contentFlags.value));
const storyExpanded = ref(false);
const notesExpanded = ref(false);
const IMMERSION_GUIDES = [
  { id: 'immersion-story', label: '故事背景' },
  { id: 'immersion-world', label: '世界观' },
  { id: 'immersion-relations', label: '人物关系' },
  { id: 'immersion-task', label: '本场任务' },
];
const tryonableCharacters = computed(() => characters.value.filter((item) => item.tryonable));
/** 未公开角色数 = 演员表总数 - 已公开角色卡；≤0 不显示 */
const hiddenCast = computed(() => Math.max(0, castCount.value - characters.value.length));
/** 纸色数据条格数：时长/人数固定，恐怖度与难度有值才占格 */
const factColumns = computed(
  () => 2 + (horrorLevel.value ? 1 : 0) + (difficultyLevel.value ? 1 : 0),
);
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
 * 角色卡宽度：首屏横向需露出 3 张卡（375 → 3×212rpx + 间距 ≈ 686rpx）。
 * 用 upx2px 落成 px 绑定，避免预览容器里 `@media screen` 不生效时回落到默认宽度。
 */
const castCardWidth = (() => {
  const narrow = uni.getSystemInfoSync().windowWidth <= 350;
  return `${uni.upx2px(narrow ? 196 : 212)}px`;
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

/** 分享海报：主题级海报（9:16 主推），沿用现有主题数据 */
function openPoster(): void {
  track('theme_poster_entry', { entryScene: entryScene.value });
  uni.navigateTo({ url: `/pages/theme-poster/index?themeId=${themeId.value}` });
}

/** 沉浸导览：滚动到对应锚点，不改路由 */
function scrollToAnchor(id: string): void {
  track('immersion_anchor_click', { target: id });
  uni.pageScrollTo({ selector: `#${id}`, offsetTop: -uni.upx2px(24), duration: 240 });
}

function openRelation(edge: RelationEdge): void {
  const target = characters.value.find((item) => item.id === edge.fromId);
  if (!target) return;
  track('relation_click', { fromId: edge.fromId, toId: edge.toId });
  openCharacter(target);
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
  if (options?.characterId) pendingCharacterId.value = String(options.characterId);
  void load().then(() => {
    if (!immersionTracked.value) {
      immersionTracked.value = true;
      track('immersion_view', { section: 'all' });
    }
    // 海报/试装分享带 characterId 落地：只自动打开一次角色半屏
    if (pendingCharacterId.value) {
      const target = characters.value.find((item) => item.id === pendingCharacterId.value);
      pendingCharacterId.value = '';
      if (target) openCharacter(target);
    }
  });
});
</script>

<template>
  <view :class="rootClass">
    <view class="sh-nav">
      <view class="sh-nav__back" @tap="goBack">‹</view>
      <view class="sh-nav__title">主题档案</view>
      <view class="sh-nav__share" @tap="openPoster">分享</view>
    </view>

    <view v-if="loading" class="cover skeleton" />
    <view v-else-if="error" class="error">{{ error }}</view>
    <template v-else-if="theme">
      <view class="cover">
        <image
          v-if="coverUrl && !coverFailed"
          class="cover__img"
          :src="coverUrl"
          mode="aspectFill"
          @error="coverFailed = true"
        />
        <view class="cover__glow" />
        <view class="cover__veil" />
        <view class="cover__mono sh-mono" data-micro-label>DOSSIER · {{ typeLabel }}</view>
        <view class="cover__seal"><IxWaxSeal text="档" size="sm" /></view>
        <view class="cover__body">
          <view v-if="theme.tags.length" class="cover__tags">
            <text v-for="tag in theme.tags" :key="tag" class="cover__tag">{{ tag }}</text>
          </view>
          <view class="cover__title">{{ theme.name }}</view>
        </view>
      </view>

      <view class="facts" :class="`facts--${factColumns}`">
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

      <view
        v-if="theme.shopName"
        class="shop-line enter"
        style="animation-delay: 24ms"
        @tap="openShop"
      >
        <text class="shop-line__name">{{ theme.shopName }}</text>
        <text class="shop-line__more">门店信息 ›</text>
      </view>

      <view v-if="sellingPoints.length" class="selling enter" style="animation-delay: 38ms">
        <text v-for="point in sellingPoints" :key="point" class="selling__item">{{ point }}</text>
      </view>

      <!-- 面具墙前移到钩子句之后：首屏露出 3 张角色卡 + 未公开人数 -->
      <view v-if="characters.length" class="section enter" style="animation-delay: 46ms">
        <view class="section__head">
          <text class="section__title">面具墙 · 本场角色</text>
          <text class="section__more" @tap="openMyCharacters">角色意愿 ›</text>
        </view>
        <scroll-view scroll-x class="cast-strip" :show-scrollbar="false">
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
        <view v-if="hiddenCast > 0" class="cast-more">+{{ hiddenCast }} 位未公开</view>
        <view class="cast-note">
          <text v-if="costumeIncluded">本场含基础换装 · </text>试装是概念卡，不是本场角色；本场角色核销后发放
        </view>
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

      <view class="guide enter" style="animation-delay: 52ms">
        <view
          v-for="guide in IMMERSION_GUIDES"
          :key="guide.id"
          class="guide__item"
          @tap="scrollToAnchor(guide.id)"
        >
          {{ guide.label }}
        </view>
      </view>

      <!-- 封存的故事：未拆封只渲染封条，正文 DOM 不渲染（不用 clamp 假装折叠） -->
      <view id="immersion-story" class="story enter" style="animation-delay: 84ms">
        <view class="story__head">
          <text class="story__title">封存的故事</text>
          <text class="story__kicker sh-mono" data-micro-label>SEALED</text>
        </view>
        <view v-if="!storyExpanded" class="story__sealed" @tap="storyExpanded = true">
          <IxWaxSeal text="封" size="sm" />
          <view class="story__sealed-body">
            <text class="story__sealed-title">拆开封条</text>
            <text class="story__sealed-hint">正文封存中 · 点开才显示</text>
          </view>
          <text class="story__sealed-arrow">›</text>
        </view>
        <view v-else class="story__body">
          <view class="story__text">{{ story.synopsis }}</view>
          <view v-if="castCount > 0" class="story__meta">
            本场约 {{ castCount }} 位演职人员参与
          </view>
          <view class="story__toggle" @tap="storyExpanded = false">收起</view>
        </view>
      </view>

      <view v-if="gallery.length" class="section enter" style="animation-delay: 108ms">
        <view class="section__title">剧照</view>
        <GalleryStrip :images="gallery" :theme-name="theme.name" @view="onGalleryView" />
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

      <view class="immerse enter" style="animation-delay: 160ms">
        <view class="immerse__head">
          <text class="immerse__kicker sh-mono" data-micro-label>IMMERSIVE</text>
          <text class="immerse__title">沉浸正文</text>
        </view>

        <view v-if="story.world" id="immersion-world" class="immerse__block">
          <view class="immerse__label">世界观</view>
          <view class="quote">{{ story.world }}</view>
        </view>

        <view v-if="story.highlights.length" class="immerse__block">
          <view class="immerse__label">看点</view>
          <view class="immerse__list">
            <view v-for="item in story.highlights" :key="item" class="immerse__bullet">
              <text class="immerse__dot">·</text>
              <text class="immerse__bullet-text">{{ item }}</text>
            </view>
          </view>
        </view>

        <view v-if="taskText" id="immersion-task" class="immerse__block">
          <view class="immerse__label">本场任务</view>
          <view class="task">
            <text class="task__tag">本场任务</text>
            <text class="task__text">{{ taskText }}</text>
          </view>
        </view>

        <view v-if="playSegments.length" class="immerse__block">
          <view class="immerse__label">玩法节奏</view>
          <view class="timeline">
            <view v-for="segment in playSegments" :key="segment.label" class="timeline__seg">
              <view
                class="timeline__bar"
                :style="{ width: `${Math.max(8, (segment.minutes / theme.durationMin) * 100)}%` }"
              />
              <text class="timeline__min sh-mono">{{ segment.minutes }}′</text>
              <text class="timeline__label">{{ segment.label }}</text>
            </view>
          </view>
          <view class="immerse__meta">参考节奏，现场以主持安排为准。</view>
        </view>

        <view
          v-if="relations.edges.length || relations.groups.length"
          id="immersion-relations"
          class="immerse__block"
        >
          <view class="immerse__label">人物关系</view>
          <view v-if="relations.edges.length" class="rel">
            <view
              v-for="edge in relations.edges"
              :key="edge.key"
              class="rel__row"
              @tap="openRelation(edge)"
            >
              <view class="rel__pair">
                <text class="rel__name">{{ edge.fromName }}</text>
                <text class="rel__dash">—</text>
                <text class="rel__name">{{ edge.toName }}</text>
              </view>
              <text class="rel__line">{{ edge.line }}</text>
            </view>
          </view>
          <view v-if="relations.groups.length" class="rel__groups">
            <view v-for="group in relations.groups" :key="group.tag" class="rel__group">
              <text class="rel__group-tag">{{ group.tag }}线</text>
              <text class="rel__group-names">{{ group.names.join(' / ') }}</text>
            </view>
          </view>
          <view class="immerse__meta">只展示不剧透的人物关系，完整关系在场上揭晓。</view>
        </view>

        <view v-if="audienceChips.length" class="immerse__block">
          <view class="immerse__label">适合谁玩</view>
          <view class="audience">
            <text v-for="chip in audienceChips" :key="chip" class="audience__chip">{{ chip }}</text>
          </view>
        </view>

        <view class="immerse__block">
          <view class="immerse__label">内容分级与适龄</view>
          <view class="immerse__meta">门店自评，非官方分级</view>
          <view class="rating">
            <view class="rating__row">
              <text class="rating__badge">{{ theme.ageMin ? `${theme.ageMin}+` : '全年龄' }}</text>
              <text class="rating__meta">
                {{ theme.horrorLevel ? `恐怖度 ${theme.horrorLevel}/5` : '无惊吓' }}
              </text>
              <text v-if="intimacy" class="rating__meta">互动强度 {{ intimacy }}/3</text>
            </view>
            <view v-if="orderedFlags.length" class="rating__flags">
              <text
                v-for="flag in orderedFlags.slice(0, 3)"
                :key="flag.code"
                class="rating__flag"
                :class="{ 'rating__flag--strong': flag.strong }"
              >
                {{ flag.label }}
              </text>
              <text v-if="orderedFlags.length > 3" class="rating__more" @tap="openContentNotice">
                查看全部 ›
              </text>
            </view>
            <view class="rating__link" @tap="openContentNotice">
              内容分级与适龄 · 查看完整提示 ›
            </view>
          </view>
        </view>

        <view v-if="story.notes.length" class="immerse__block">
          <view class="immerse__label">注意事项</view>
          <view class="immerse__list">
            <view
              v-for="item in notesExpanded ? story.notes : story.notes.slice(0, 2)"
              :key="item"
              class="immerse__bullet"
            >
              <text
                class="immerse__dot"
                :class="{ 'immerse__dot--warn': /孕妇|心脏病|幽闭|不适/.test(item) }"
              >
                ·
              </text>
              <text
                class="immerse__bullet-text"
                :class="{ 'immerse__bullet-text--warn': /孕妇|心脏病|幽闭|不适/.test(item) }"
              >
                {{ item }}
              </text>
            </view>
          </view>
          <view v-if="story.notes.length > 2" class="immerse__toggle" @tap="notesExpanded = !notesExpanded">
            {{ notesExpanded ? '收起' : '展开全部' }}
          </view>
        </view>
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
          <view class="price__head">
            <text class="price__label">拼场起</text>
            <text class="price__value sh-mono"
              >{{ money(theme.priceSeat) }}<text class="unit">/人</text></text
            >
          </view>
          <text class="price__note">{{ costumeIncluded ? '含基础换装' : '服装到店可选' }}</text>
        </view>
        <view v-if="tryonableCharacters.length" class="bar-tryon" @tap="openTryon()">试装概念 ›</view>
        <view class="sh-btn bar-cta" hover-class="ix-btn--pressed" @tap="openSlots('bottom')"
          >选择场次</view
        >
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
.sh-nav__share {
  width: 64rpx;
  text-align: right;
  color: $i-gold;
  font-size: $i-fs-note;
}

/* 全出血 hero：用负 margin 抵消 .sh-page 的 32rpx 左右留白，不产生横向滚动 */
.cover {
  position: relative;
  margin: 0 -32rpx;
  height: 520rpx;
  background: linear-gradient(150deg, #1b2b28, #0d1416 60%, #1a1712);
  overflow: hidden;
  display: flex;
  flex-direction: column;
  justify-content: flex-end;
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
  background: linear-gradient(180deg, rgba(6, 10, 11, 0.08) 30%, rgba(6, 10, 11, 0.82) 100%);
}

.cover__body {
  position: relative;
  z-index: 2;
  width: 100%;
  padding: 0 32rpx 26rpx;
  box-sizing: border-box;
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
  font-size: $i-fs-body;
}

.shop-line__more {
  color: $i-gold;
  font-size: $i-fs-note;
}

/* 纯装饰英文微标签，按 9px 下限处理 */
.cover__mono {
  position: absolute;
  top: 32rpx;
  left: 32rpx;
  z-index: 3;
  color: $i-gold;
  font-size: $i-fs-label;
  letter-spacing: 0.18em;
}

.cover__title {
  margin-top: 12rpx;
  color: $m-ink;
  font-family: $i-serif;
  font-size: 92rpx;
  font-weight: 700;
  line-height: 1.04;
  letter-spacing: 0.04em;
  text-shadow: 0 6px 18px rgba(0, 0, 0, 0.6);
}

.cover__tags {
  display: flex;
  flex-wrap: wrap;
  gap: 10rpx;
}

.cover__tag {
  padding: 1rpx 12rpx;
  border: 1rpx solid rgba(230, 180, 92, 0.42);
  border-radius: 4rpx;
  background: rgba(8, 12, 11, 0.32);
  color: $i-gold;
  font-size: $i-fs-note;
  line-height: 1.7;
}

.cover__seal {
  position: absolute;
  top: 26rpx;
  right: 26rpx;
  z-index: 4;
  transform: rotate(8deg);
}

/* 纸色数据条：接在 hero 下沿，4 格（缺恐怖度/难度时自动减格） */
.facts {
  margin: 0 -32rpx;
  display: grid;
  padding: 20rpx 0 16rpx;
  background: $i-paper-bg;
  color: $i-paper-ink;
  border-bottom: 1rpx solid rgba(27, 19, 11, 0.24);
}

.facts--2 {
  grid-template-columns: repeat(2, 1fr);
}

.facts--3 {
  grid-template-columns: repeat(3, 1fr);
}

.facts--4 {
  grid-template-columns: repeat(4, 1fr);
}

.fact {
  text-align: center;
  border-right: 1rpx solid rgba(27, 19, 11, 0.18);
  padding: 0 6rpx;
}

.fact:last-child {
  border-right: none;
}

.fact__value {
  color: $i-paper-ink;
  font-size: 16px;
  font-weight: 700;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6rpx;
}

.fact__label {
  margin-top: 2px;
  color: $i-paper-muted;
  font-size: $i-fs-note;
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
  background: rgba(27, 19, 11, 0.22);
}

.meter__dot--on {
  background: $i-vermilion-deep;
}

.selling {
  margin-top: 22rpx;
  display: flex;
  flex-wrap: wrap;
  gap: 10rpx;
}

.selling__item {
  padding: 4rpx 14rpx;
  border: 1rpx solid $m-line;
  border-radius: 999rpx;
  color: $m-ink2;
  font-size: $i-fs-note;
}

.cast-strip {
  margin-top: 14rpx;
  white-space: nowrap;
}

.cast-card {
  position: relative;
  display: inline-block;
  width: 212rpx;
  margin-right: 16rpx;
  vertical-align: top;
  border: 1rpx solid $m-line;
  border-radius: 6rpx;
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
  padding: 14rpx;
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
  font-family: $i-serif;
  font-size: 16px;
  letter-spacing: 0.06em;
}

.cast-card__fallback-hint {
  color: $m-faint;
  font-size: $i-fs-note;
}

.cast-card__badge {
  position: absolute;
  top: 10rpx;
  left: 10rpx;
  padding: 1rpx 10rpx;
  border-radius: 4rpx;
  border: 1rpx solid rgba(230, 180, 92, 0.4);
  background: rgba(8, 12, 11, 0.62);
  color: $i-gold;
  font-size: $i-fs-note;
}

.cast-card__body {
  padding: 12rpx 14rpx 2rpx;
}

.cast-card__name {
  color: $m-ink;
  font-size: $i-fs-body;
  font-weight: 600;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.cast-card__role {
  margin-top: 2rpx;
  color: $m-muted;
  font-size: $i-fs-note;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.cast-card__meta {
  margin-top: 2rpx;
  color: $m-faint;
  font-size: $i-fs-note;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}

/* 热区固定 44px（视觉仍是 32px 胶囊），避免 320 下按钮被压到 24px 点不中 */
.cast-card__tryon-hit {
  display: flex;
  align-items: center;
  height: 44px;
  margin: 0 14rpx 8rpx;
}

.cast-card__tryon {
  flex: 1;
  height: 64rpx;
  border-radius: 4rpx;
  border: 1rpx solid rgba(230, 180, 92, 0.4);
  background: rgba(230, 180, 92, 0.08);
  color: $i-gold;
  font-size: $i-fs-note;
  display: flex;
  align-items: center;
  justify-content: center;
}

.cast-card__tryon--off {
  border-color: $m-line;
  background: $m-card-2;
  color: $m-faint;
}

.cast-more {
  margin-top: 14rpx;
  color: $i-gold;
  font-size: $i-fs-note;
  letter-spacing: 0.04em;
}

.cast-note {
  margin-top: 8rpx;
  color: $m-faint;
  font-size: $i-fs-note;
  line-height: 1.55;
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

/* 沉浸入场：单一容器 + 分隔线，不堆独立卡片 */
.immerse {
  margin-top: 32rpx;
  padding: 24rpx 24rpx 6rpx;
  border: 1rpx solid $m-line;
  border-radius: 28rpx;
  overflow: hidden;
  background:
    radial-gradient(120% 80% at 88% 0%, rgba(63, 209, 180, 0.12), transparent 60%),
    linear-gradient(155deg, rgba(20, 32, 31, 0.92), rgba(10, 15, 17, 0.96) 58%, rgba(23, 20, 15, 0.92));
}

.immerse__head {
  display: flex;
  align-items: baseline;
  gap: 14rpx;
  padding-bottom: 4rpx;
}

.immerse__kicker {
  color: $m-gold;
  font-size: 18rpx;
  letter-spacing: 0.16em;
}

.immerse__title {
  color: $m-ink;
  font-family: 'Noto Serif CJK SC', 'Songti SC', serif;
  font-size: 34rpx;
  font-weight: 650;
  letter-spacing: 0.06em;
}

.immerse__block {
  padding: 22rpx 0 24rpx;
  border-bottom: 1rpx solid $m-line2;
}

.immerse__block:last-child {
  border-bottom: none;
  padding-bottom: 24rpx;
}

.immerse__label {
  border-left: 4rpx solid $m-brand;
  padding-left: 12rpx;
  color: $m-ink;
  font-size: 24rpx;
  font-weight: 600;
}

.immerse__meta {
  margin-top: 8rpx;
  color: $m-muted;
  font-size: 21rpx;
  line-height: 1.6;
}

.immerse__list {
  margin-top: 10rpx;
  display: flex;
  flex-direction: column;
  gap: 8rpx;
}

.immerse__bullet {
  display: flex;
  align-items: flex-start;
  gap: 8rpx;
}

.immerse__dot {
  color: $m-brand;
  font-size: 13px;
  line-height: 1.6;
  flex-shrink: 0;
}

.immerse__dot--warn {
  color: $m-amber;
}

.immerse__bullet-text {
  flex: 1;
  color: $m-ink2;
  font-size: 24rpx;
  line-height: 1.7;
}

.immerse__bullet-text--warn {
  color: $m-amber;
}

.immerse__toggle {
  margin-top: 10rpx;
  color: $m-brand;
  font-size: 22rpx;
}

/* 沉浸导览：4 个等宽锚点胶囊 */
.guide {
  display: flex;
  gap: 10rpx;
  margin-top: 20rpx;
}

.guide__item {
  flex: 1;
  height: 60rpx;
  border: 1rpx solid $m-line;
  border-radius: 14rpx;
  background: $m-card;
  color: $m-ink2;
  font-size: 21rpx;
  display: flex;
  align-items: center;
  justify-content: center;
}

/* 封存的故事：默认只有封条（正文不进 DOM），点开 400ms 淡入上移 */
.story {
  margin-top: 18rpx;
  padding: 22rpx 22rpx 18rpx;
  border: 1rpx solid $m-line;
  border-radius: 24rpx;
  background: linear-gradient(160deg, rgba(20, 32, 31, 0.9), rgba(10, 15, 17, 0.94));
}

.story__head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
}

.story__title {
  color: $m-ink;
  font-size: $i-fs-body;
  font-weight: 650;
}

.story__kicker {
  color: $m-gold;
  font-size: $i-fs-label;
  letter-spacing: 0.18em;
}

.story__sealed {
  margin-top: 14rpx;
  min-height: 88rpx;
  padding: 12rpx 4rpx;
  display: flex;
  align-items: center;
  gap: 16rpx;
}

.story__sealed-body {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2rpx;
}

.story__sealed-title {
  color: $i-gold;
  font-size: 15px;
  font-weight: 600;
  letter-spacing: 0.04em;
}

.story__sealed-hint {
  color: $m-faint;
  font-size: $i-fs-note;
}

.story__sealed-arrow {
  color: $m-faint;
  font-size: 15px;
}

.story__body {
  animation: ix-story-open 400ms cubic-bezier(0.2, 0.8, 0.2, 1) both;
}

@keyframes ix-story-open {
  from {
    opacity: 0;
    transform: translateY(8px);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}

.reduce-motion .story__body {
  animation: none;
}

@media (prefers-reduced-motion: reduce) {
  .story__body {
    animation: none;
  }
}

.story__text {
  margin-top: 12rpx;
  color: $m-ink2;
  font-size: 13px;
  line-height: 1.72;
  white-space: pre-line;
}

.story__toggle {
  margin-top: 12rpx;
  min-height: 44px;
  display: flex;
  align-items: center;
  color: $i-gold;
  font-size: $i-fs-body;
}

.story__meta {
  margin-top: 4rpx;
  color: $m-muted;
  font-size: $i-fs-note;
}

/* 世界观引用 */
.quote {
  margin-top: 12rpx;
  padding: 14rpx 18rpx;
  border-left: 4rpx solid $m-gold;
  background: rgba(217, 182, 120, 0.06);
  color: $m-ink2;
  font-size: 24rpx;
  line-height: 1.75;
}

/* 本场任务卡：单块金色强调 */
.task {
  margin-top: 12rpx;
  padding: 18rpx;
  border: 1rpx solid $m-goldline;
  border-radius: 16rpx;
  background: $m-gold-bg;
  display: flex;
  flex-direction: column;
  gap: 8rpx;
}

.task__tag {
  color: $m-gold;
  font-size: 19rpx;
  letter-spacing: 0.08em;
}

.task__text {
  color: $m-ink;
  font-size: 25rpx;
  line-height: 1.7;
}

/* 玩法节奏：4 段横向时间轴，320 下改纵向 */
.timeline {
  display: flex;
  gap: 10rpx;
  margin-top: 14rpx;
}

.timeline__seg {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 6rpx;
}

.timeline__bar {
  height: 6rpx;
  border-radius: 3rpx;
  background: linear-gradient(90deg, $m-brand, $m-gold);
}

.timeline__min {
  color: $m-ink;
  font-size: 24rpx;
  font-weight: 600;
}

.timeline__label {
  color: $m-muted;
  font-size: 19rpx;
  line-height: 1.4;
}

/* 人物关系 */
.rel {
  margin-top: 8rpx;
}

.rel__row {
  display: flex;
  flex-direction: column;
  gap: 4rpx;
  padding: 12rpx 0;
}

.rel__row + .rel__row {
  border-top: 1rpx solid $m-line2;
}

.rel__pair {
  display: flex;
  align-items: baseline;
  gap: 6rpx;
}

.rel__name {
  color: $m-ink;
  font-size: 24rpx;
  font-weight: 600;
}

.rel__dash {
  color: $m-faint;
  font-size: 20rpx;
}

.rel__line {
  color: $m-muted;
  font-size: 21rpx;
  line-height: 1.6;
}

.rel__groups {
  margin-top: 10rpx;
  display: flex;
  flex-direction: column;
  gap: 8rpx;
}

.rel__group {
  display: flex;
  align-items: flex-start;
  gap: 10rpx;
}

.rel__group-tag {
  color: $m-brand;
  font-size: 20rpx;
  flex-shrink: 0;
}

.rel__group-names {
  flex: 1;
  color: $m-muted;
  font-size: 21rpx;
  line-height: 1.5;
}

.audience {
  display: flex;
  flex-wrap: wrap;
  gap: 8rpx;
  margin-top: 12rpx;
}

.audience__chip {
  padding: 4rpx 14rpx;
  border: 1rpx solid $m-line;
  border-radius: 999rpx;
  color: $m-ink2;
  font-size: 20rpx;
}

/* 内容分级与适龄 */
.rating {
  margin-top: 10rpx;
}

.rating__row {
  display: flex;
  align-items: center;
  gap: 14rpx;
  flex-wrap: wrap;
}

.rating__badge {
  padding: 2rpx 12rpx;
  border: 1rpx solid $m-brandline;
  border-radius: 8rpx;
  color: $m-brand;
  font-size: 20rpx;
}

.rating__meta {
  color: $m-muted;
  font-size: 21rpx;
}

.rating__flags {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8rpx;
  margin-top: 10rpx;
}

.rating__flag {
  padding: 4rpx 12rpx;
  border: 1rpx solid $m-line;
  border-radius: 999rpx;
  color: $m-ink2;
  font-size: 19rpx;
}

.rating__flag--strong {
  border-color: $m-redline;
  background: $m-red-bg;
  color: $m-red;
}

.rating__more {
  color: $m-brand;
  font-size: 20rpx;
}

.rating__link {
  margin-top: 12rpx;
  color: $m-brand;
  font-size: 21rpx;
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

/* 底部条：375 单行三块（价格块两行），320 拆两行 */
.sh-bottom-bar.detail-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10rpx 16rpx;
  justify-content: space-between;
}

.price {
  display: flex;
  flex-direction: column;
  gap: 2rpx;
  min-width: 0;
}

.price__head {
  display: flex;
  align-items: baseline;
  gap: 8rpx;
}

.price__label {
  color: $m-muted;
  font-size: $i-fs-note;
}

.price__value {
  color: $i-gold;
  font-size: 17px;
  font-weight: 650;
}

.unit {
  font-size: $i-fs-note;
  color: $m-muted;
}

.price__note {
  color: $m-muted;
  font-size: $i-fs-note;
}

.bar-tryon {
  flex: none;
  margin-left: auto;
  min-height: 44px;
  padding: 0 2px;
  display: flex;
  align-items: center;
  color: $i-gold;
  font-size: $i-fs-body;
}

.bar-cta {
  flex: 1 1 auto;
  min-width: 0;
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
    font-size: 76rpx;
  }

  .immerse {
    padding: 22rpx 20rpx 4rpx;
  }

  .immerse__bullet-text {
    font-size: 13px;
  }

  .guide {
    gap: 8rpx;
  }

  .guide__item {
    height: 56rpx;
    font-size: $i-fs-note;
  }

  .timeline {
    flex-direction: column;
    gap: 12rpx;
  }

  .timeline__bar {
    width: 100% !important;
    height: 4rpx;
  }

  .timeline__seg {
    display: grid;
    grid-template-columns: 64rpx 1fr;
    align-items: baseline;
    column-gap: 12rpx;
  }

  .timeline__bar {
    grid-column: 1 / -1;
    order: 3;
  }

  .cast-card__visual {
    height: 200rpx;
  }
}

/* 320：CTA 拆两行——第一行价格与试装文字链，第二行全宽「选择场次」 */
@media (max-width: 340px) {
  .sh-bottom-bar.detail-bar {
    gap: 8rpx 12rpx;
  }

  .price {
    flex: 1 1 auto;
    flex-direction: row;
    align-items: baseline;
    flex-wrap: wrap;
    gap: 4rpx;
  }

  .price__head {
    gap: 6rpx;
  }

  .price__note::before {
    content: '· ';
  }

  .bar-tryon {
    min-height: 40px;
    font-size: $i-fs-note;
  }

  .bar-cta {
    flex: 1 1 100%;
    order: 3;
  }
}

/* P0 档案化：封面/故事/面具墙统一到玩家端设计令牌（不改业务结构） */
.cover__mono {
  color: $i-gold;
  letter-spacing: 0.18em;
}

.cover__title {
  font-family: $i-serif;
}

.story__title,
.section__title {
  font-family: $i-serif;
  letter-spacing: 0.02em;
}

.story,
.pre-show,
.timeline,
.addon-list {
  border-color: rgba(230, 180, 92, 0.18);
}

.quote {
  font-family: $i-serif;
}

.cast-card {
  border: 1rpx solid rgba(230, 180, 92, 0.2);
  border-radius: 6rpx;
}

.cast-note {
  color: $i-ink-2;
  font-size: $i-fs-note;
  line-height: 1.55;
}

/* 字号统一：正文/数据/说明用 px，320 不再被 rpx 等比缩到 12px 以下 */
.section__title {
  font-size: 14px;
}

.section__more,
.notice-line,
.notice-line__more,
.guide__item,
.immerse__toggle,
.immerse__meta,
.task__tag,
.timeline__label,
.rel__dash,
.rel__line,
.rel__group-tag,
.rel__group-names,
.audience__chip,
.rating__badge,
.rating__meta,
.rating__flag,
.rating__more,
.rating__link,
.pre-tip,
.slot__name,
.slot__meta,
.empty,
.addon-item__type,
.addon-item__sub,
.addon-item__meta,
.addon-item__rule,
.addon-item__tag,
.shot-card__name,
.shot-card__meta,
.shot-card__fallback-hint,
.shot-card__badge {
  font-size: $i-fs-note;
}

.immerse__label,
.rel__name,
.quote,
.task__text,
.timeline__min,
.pre-row__label,
.pre-row__value,
.immerse__bullet-text,
.shot-card__fallback-name {
  font-size: $i-fs-body;
}

.immerse__title {
  font-size: 17px;
}

.immerse__kicker {
  font-size: $i-fs-label;
}

.slot__time,
.slot__price {
  font-size: 14px;
}

.addon-item__name,
.addon-item__price {
  font-size: 14px;
}

</style>
