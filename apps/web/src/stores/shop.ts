import { computed, ref } from 'vue';
import { defineStore } from 'pinia';
import { shopsApi } from '@/api/shops';
import type { Shop } from '@/types/domain';

const SHOP_KEY = 'storyhouse_active_shop';

/** 门店上下文：门店列表与当前门店（V1 只有 1-3 家店，无需复杂切换逻辑） */
export const useShopStore = defineStore('shop', () => {
  const shops = ref<Shop[]>([]);
  const activeShopId = ref<string>(localStorage.getItem(SHOP_KEY) ?? '');
  const loading = ref(false);

  const activeShop = computed(
    () => shops.value.find((shop) => shop.id === activeShopId.value) ?? shops.value[0] ?? null,
  );

  async function ensureLoaded(): Promise<void> {
    if (shops.value.length || loading.value) {
      return;
    }
    loading.value = true;
    try {
      shops.value = await shopsApi.list();
      if (!activeShopId.value && shops.value.length) {
        setActive(shops.value[0].id);
      }
    } finally {
      loading.value = false;
    }
  }

  function setActive(shopId: string): void {
    activeShopId.value = shopId;
    localStorage.setItem(SHOP_KEY, shopId);
  }

  function reset(): void {
    shops.value = [];
    activeShopId.value = '';
    localStorage.removeItem(SHOP_KEY);
  }

  return { shops, activeShopId, activeShop, loading, ensureLoaded, setActive, reset };
});
