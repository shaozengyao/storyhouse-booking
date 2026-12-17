import { api } from '@/utils/api';

/**
 * 门店上下文（Q-05 未拍板时的双轨方案，规格 §2.3/§4.1）：
 * 优先级 ① 构建期单店常量 VITE_SINGLE_SHOP_ID → ② 门店码 scene → ③ 分享落地 shareNo → ④ 用户上次选择（等 Q-05）。
 * 单店构建形态下忽略 scene/share，避免扫别家店码越店（AC-B25-3-02）。
 */
export type ShopSource = 'SINGLE_BUILD' | 'SCENE' | 'SHARE' | 'USER_SELECT';

export interface ShopContext {
  shopId: string;
  source: ShopSource;
  resolvedAt: number;
}

const STORAGE_KEY = 'sh_shop_ctx';
/** SCENE 来源超过 7 天允许重新解析 */
const CONTEXT_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const SINGLE_SHOP_ID = String(import.meta.env.VITE_SINGLE_SHOP_ID ?? '').trim();

export function isSingleShopBuild(): boolean {
  return Boolean(SINGLE_SHOP_ID);
}

export function getSingleShopId(): string {
  return SINGLE_SHOP_ID;
}

export function readCachedShopContext(): ShopContext | null {
  const raw = uni.getStorageSync(STORAGE_KEY);
  if (!raw) {
    return null;
  }
  try {
    const parsed = (typeof raw === 'string' ? JSON.parse(raw) : raw) as ShopContext;
    if (!parsed?.shopId) {
      return null;
    }
    if (parsed.source === 'SCENE' && Date.now() - Number(parsed.resolvedAt ?? 0) > CONTEXT_TTL_MS) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function saveShopContext(context: ShopContext): void {
  uni.setStorageSync(STORAGE_KEY, JSON.stringify(context));
}

export function clearShopContext(): void {
  uni.removeStorageSync(STORAGE_KEY);
}

/** 埋点失败不阻断进入流程 */
function track(event: string, shopId: string, props?: Record<string, unknown>): void {
  void api.trackEvent({ event, shopId, source: 'MINI', props }).catch(() => undefined);
}

/**
 * 解析门店上下文：
 * - 单店构建：直接返回构建门店，并记录 SCENE_IGNORED（扫别的店码不越店）；
 * - 多店形态：scene → shareNo → 本地缓存；都没有返回 null（由首页展示「扫码进店」空态）。
 */
export async function resolveShopContext(input: {
  scene?: string;
  shareNo?: string;
} = {}): Promise<ShopContext | null> {
  const scene = String(input.scene ?? '').trim();
  const shareNo = String(input.shareNo ?? '').trim();

  if (SINGLE_SHOP_ID) {
    if (scene || shareNo) {
      track('SCENE_IGNORED', SINGLE_SHOP_ID, { scene, shareNo });
    }
    const context: ShopContext = {
      shopId: SINGLE_SHOP_ID,
      source: 'SINGLE_BUILD',
      resolvedAt: Date.now(),
    };
    saveShopContext(context);
    return context;
  }

  if (scene) {
    try {
      const resolved = await api.resolveQr(scene);
      if (resolved.data?.shopId) {
        const context: ShopContext = {
          shopId: String(resolved.data.shopId),
          source: 'SCENE',
          resolvedAt: Date.now(),
        };
        saveShopContext(context);
        return context;
      }
    } catch {
      // 门店码失效：不落 1 号店，继续尝试分享/缓存
    }
  }

  if (shareNo) {
    try {
      const landing = await api.getShareLanding(shareNo);
      if (landing.data?.shop?.id) {
        const context: ShopContext = {
          shopId: String(landing.data.shop.id),
          source: 'SHARE',
          resolvedAt: Date.now(),
        };
        saveShopContext(context);
        return context;
      }
    } catch {
      // 分享已失效：同上，不臆造门店
    }
  }

  return readCachedShopContext();
}

/** 明确要求门店标识的页面用：找不到上下文直接返回空串，由页面渲染空态 */
export async function requireShopContext(input: {
  scene?: string;
  shareNo?: string;
} = {}): Promise<ShopContext | null> {
  return resolveShopContext(input);
}
