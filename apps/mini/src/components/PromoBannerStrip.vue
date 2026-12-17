<script setup lang="ts">
import { ref, watch } from 'vue';
import type { PromoBannerItem } from '@storyhouse/types';
import { api, ensureLogin } from '@/utils/api';
import { resolveBannerRoute } from '@/utils/promo-banner';

const props = withDefaults(
  defineProps<{
    shopId: string;
    position?: 'MINI_HOME' | 'MINI_SHOP';
    limit?: number;
  }>(),
  { position: 'MINI_HOME', limit: 3 },
);

const loading = ref(false);
const banners = ref<PromoBannerItem[]>([]);
/** 素材失败按条降级为渐变底，不出现破图 */
const imageFailed = ref<Record<string, boolean>>({});

function markImageFailed(id: string): void {
  imageFailed.value = { ...imageFailed.value, [id]: true };
}

async function load(): Promise<void> {
  if (!props.shopId) {
    banners.value = [];
    return;
  }
  loading.value = true;
  try {
    // 运营位属玩家接口：先确保玩家令牌，未登录/登录失败时按空态处理
    await ensureLogin();
    const res = await api.listPromoBanners({
      shopId: props.shopId,
      position: props.position,
      limit: props.limit,
    });
    banners.value = res.data.list;
  } catch {
    // 运营位失败不影响首屏主内容
    banners.value = [];
  } finally {
    loading.value = false;
  }
}

function openBanner(banner: PromoBannerItem): void {
  const url = resolveBannerRoute(banner, props.shopId);
  if (url) {
    uni.navigateTo({
      url,
      fail: () => uni.showToast({ title: '页面走丢了，稍后再试', icon: 'none' }),
    });
    return;
  }
  if (banner.linkType !== 'NONE') {
    uni.showToast({ title: '该活动暂未开放', icon: 'none' });
  }
}

watch(
  () => [props.shopId, props.position, props.limit],
  () => {
    void load();
  },
  { immediate: true },
);
</script>

<template>
  <view v-if="loading" class="promo-skeleton skeleton" />
  <view v-else-if="banners.length" class="promo">
    <scroll-view scroll-x class="promo__scroll" :show-scrollbar="false">
      <view
        v-for="banner in banners"
        :key="banner.id"
        class="promo__item"
        :class="{ 'promo__item--single': banners.length === 1 }"
        @tap="openBanner(banner)"
      >
        <image
          v-if="banner.imageUrl && !imageFailed[banner.id]"
          class="promo__img"
          :src="banner.imageUrl"
          mode="aspectFill"
          @error="markImageFailed(banner.id)"
        />
        <view class="promo__veil" />
        <view class="promo__tag sh-mono">PROMO</view>
        <view class="promo__title">{{ banner.title }}</view>
        <view v-if="banner.linkType !== 'NONE'" class="promo__go">›</view>
      </view>
    </scroll-view>
  </view>
</template>

<style lang="scss" scoped>
.promo-skeleton {
  height: 168rpx;
  margin-top: 24rpx;
}

.promo {
  margin-top: 24rpx;
}

.promo__scroll {
  white-space: nowrap;
}

.promo__item {
  position: relative;
  display: inline-block;
  width: 560rpx;
  height: 168rpx;
  margin-right: 18rpx;
  border: 1rpx solid $m-line;
  border-radius: 26rpx;
  overflow: hidden;
  background: linear-gradient(135deg, #16241f 0%, #0e1417 70%, #141b18 100%);
}

.promo__item--single {
  width: 100%;
  margin-right: 0;
}

.promo__img {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
}

.promo__veil {
  position: absolute;
  inset: 0;
  background: linear-gradient(90deg, rgba(6, 10, 11, 0.82) 0%, rgba(6, 10, 11, 0.32) 70%, rgba(6, 10, 11, 0.12) 100%);
}

.promo__tag {
  position: absolute;
  top: 22rpx;
  left: 24rpx;
  padding: 2rpx 12rpx;
  border: 1rpx solid $m-goldline;
  border-radius: 999rpx;
  background: $m-gold-bg;
  color: $m-gold;
  font-size: 18rpx;
  letter-spacing: 0.14em;
}

.promo__title {
  position: absolute;
  left: 24rpx;
  right: 56rpx;
  bottom: 24rpx;
  color: $m-ink;
  font-size: 30rpx;
  font-weight: 600;
  letter-spacing: 0.02em;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.promo__go {
  position: absolute;
  right: 22rpx;
  bottom: 26rpx;
  color: $m-brand;
  font-size: 28rpx;
}
</style>
