import type {
  AiResult,
  ApiEnvelope,
  CastingAutoAssignResult,
  CastingBoard,
  CastingUndoResult,
  CharacterIntentOrder,
  ComplianceRecord,
  ComplianceResult,
  DailyOffer,
  MaterialDraftResult,
  MaterialReviewResult,
  MiniMessageList,
  MiniOrderBox,
  Order,
  OrderAddonItem,
  OrderCharacterState,
  OrderDetail,
  Paged,
  PromoBannerList,
  PublicSlot,
  QrResolveResult,
  ShareCardResult,
  ShareVisitResult,
  Shop,
  Theme,
  ThemeSlotAddon,
  ThemeCharacter,
  TryonResult,
  UnreadCount,
} from '@storyhouse/types';

export interface ApiRequestOptions {
  method?: 'GET' | 'POST';
  path: string;
  query?: Record<string, string | number | undefined>;
  body?: unknown;
  headers?: Record<string, string>;
}

export type ApiTransport = <T>(options: ApiRequestOptions) => Promise<ApiEnvelope<T>>;

export interface ApiClientOptions {
  transport: ApiTransport;
  getToken?: () => string | undefined;
}

export interface CreateOrderInput {
  slotId: string;
  mode: 'GROUP' | 'PACKAGE';
  seats: number;
  contactName: string;
  contactPhone: string;
  rulesAccepted: boolean;
  idempotencyKey?: string;
  shareNo?: string;
  qrCodeId?: string;
}

export function createApiClient(options: ApiClientOptions) {
  const authHeaders = (): Record<string, string> => {
    const token = options.getToken?.();
    return token ? { Authorization: `Bearer ${token}` } : {};
  };

  const call = <T>(request: ApiRequestOptions): Promise<ApiEnvelope<T>> =>
    options.transport<T>({ ...request, headers: { ...authHeaders(), ...request.headers } });

  return {
    health: () => call<{ status: string; db: { status: string } }>({ path: '/health' }),

    // ---------- 玩家端（/api/mini 与公开只读接口） ----------
    miniLogin: (payload: { code?: string }) =>
      call<{
        token: string;
        openid: string;
        expiresIn: number;
        mock: boolean;
        user?: { userId: string; name: string; phone: string; roles: string[]; shopIds: string[] };
      }>({
        method: 'POST',
        path: '/mini/auth/login',
        body: payload,
      }),
    listThemes: (shopId: string) => call<Theme[]>({ path: `/public/shops/${shopId}/themes` }),
    getTheme: (themeId: string) => call<Theme>({ path: `/public/themes/${themeId}` }),
    /** AC-B31-10 玩家端运营位：只读，服务端已按生效期/发布态/作用域过滤 */
    listPromoBanners: (input: {
      shopId: string;
      position?: 'MINI_HOME' | 'MINI_SHOP' | 'MINI_ACTIVITY';
      limit?: number;
    }) =>
      call<PromoBannerList>({
        path: '/mini/promo-banners',
        query: { shopId: input.shopId, position: input.position, limit: input.limit },
      }),

    // ---------- B2.6 角色 / 服装 / 选角意愿 ----------
    listThemeCharacters: (themeId: string) =>
      call<{
        themeId: string;
        themeName: string;
        shopId: string;
        shopName: string;
        costumeIncluded: boolean;
        characters: ThemeCharacter[];
      }>({ path: `/public/themes/${themeId}/characters` }),
    getCharacter: (characterId: string) =>
      call<
        ThemeCharacter & {
          themeId: string;
          themeName: string;
          shopId: string;
          shopName: string;
          costumeIncluded: boolean;
        }
      >({ path: `/public/characters/${characterId}` }),
    /** 我的角色：可登记订单 + 已登记意愿（不锁座） */
    myCharacterIntents: () =>
      call<{ list: CharacterIntentOrder[] }>({ path: '/mini/me/character-intents' }),
    orderCharacterIntents: (orderId: string) =>
      call<CharacterIntentOrder>({ path: `/mini/orders/${orderId}/character-intents` }),
    saveCharacterIntents: (orderId: string, characterIds: string[]) =>
      call<CharacterIntentOrder>({
        method: 'POST',
        path: `/mini/orders/${orderId}/character-intents`,
        body: { characterIds },
      }),
    /** B2.6 二期：订单角色 5 态（未登记/已登记/已分配/已更换/已释放） */
    orderCharacter: (orderId: string) =>
      call<OrderCharacterState>({ path: `/mini/orders/${orderId}/character` }),
    /** P1 玩家道具箱：核销后开箱 + 本场角色卡（只读派生，不新增表） */
    orderBox: (orderId: string) =>
      call<MiniOrderBox>({ path: `/mini/orders/${orderId}/box` }),
    /** 申请更换：每单 1 次，门店处理前角色仍保留 */
    requestCastChange: (orderId: string, reason?: string) =>
      call<OrderCharacterState>({
        method: 'POST',
        path: `/mini/orders/${orderId}/character/change-request`,
        body: { reason },
      }),
    /** B2.7-3 订单加购项：已购/已预订 + 线上预订入口状态（不预付，到店付款） */
    orderAddons: (orderId: string) =>
      call<{
        orderId: string;
        orderNo: string;
        slotStartAt: string | null;
        addons: OrderAddonItem[];
        skuOptions?: Array<{
          id: string;
          name: string;
          skuType: string;
          skuTypeLabel: string;
          subtitle: string;
          price: number;
          depositAmount: number;
          durationMin: number;
          sizes: string[];
          remaining: number;
          soldOut: boolean;
          soldOutText?: string;
          suggestArriveAt: string | null;
          serviceStartAt: string | null;
          serviceEndAt: string | null;
          blockedReason: string | null;
          refundRuleCode: string;
          refundRuleText: string;
          onlineReservable: boolean;
          onlineBlockedReason: string | null;
        }>;
        summary: { addonAmount: number; addonPaid: number };
        onlinePurchasable: boolean;
        onlineReserveBlockedReason?: string;
        onlineNotice?: string;
        notice: string;
      }>({ path: `/mini/orders/${orderId}/addons` }),
    /** B2.7-3 线上预订加购：只占容量不收款，需 Idempotency-Key 防重复提交 */
    reserveAddons: (
      orderId: string,
      items: Array<{ skuId: string; qty: number; size?: string; note?: string }>,
      idempotencyKey: string,
    ) =>
      call<{
        orderId: string;
        addons: OrderAddonItem[];
        summary: { addonAmount: number; addonPaid: number };
        onlinePurchasable: boolean;
        notice: string;
      }>({
        method: 'POST',
        path: `/mini/orders/${orderId}/addons`,
        body: { items },
        headers: { 'Idempotency-Key': idempotencyKey },
      }),
    /** B2.7-3 玩家取消未确认的预订（未收款，不生成退款单） */
    cancelOrderAddon: (orderId: string, addonId: string) =>
      call<{ orderId: string; addons: OrderAddonItem[] }>({
        method: 'POST',
        path: `/mini/orders/${orderId}/addons/${addonId}/cancel`,
      }),

    // ---------- B2.6 二期门店选角工作台 ----------
    castingBoard: (slotId: string) =>
      call<CastingBoard>({ path: `/store/slots/${slotId}/casting` }),
    castingAssign: (slotId: string, characterId: string, orderId: string) =>
      call<CastingBoard>({
        method: 'POST',
        path: `/store/slots/${slotId}/casting/assign`,
        body: { characterId, orderId },
      }),
    castingRelease: (slotId: string, orderId: string, reason: string) =>
      call<CastingBoard>({
        method: 'POST',
        path: `/store/slots/${slotId}/casting/release`,
        body: { orderId, reason },
      }),
    castingReject: (slotId: string, orderId: string, reason: string) =>
      call<CastingBoard>({
        method: 'POST',
        path: `/store/slots/${slotId}/casting/reject`,
        body: { orderId, reason },
      }),
    castingAutoAssign: (slotId: string, payload: { overrideReject?: boolean } = {}) =>
      call<CastingAutoAssignResult>({
        method: 'POST',
        path: `/store/slots/${slotId}/casting/auto-assign`,
        body: payload,
      }),
    castingUndoAutoAssign: (slotId: string, payload: { autoBatchId?: string } = {}) =>
      call<CastingUndoResult>({
        method: 'POST',
        path: `/store/slots/${slotId}/casting/auto-assign/undo`,
        body: payload,
      }),
    listSlots: (shopId: string, themeId: string, date: string) =>
      call<PublicSlot[]>({ path: '/public/slots', query: { shopId, themeId, date } }),
    getPublicSlot: (slotId: string) => call<PublicSlot>({ path: `/public/slots/${slotId}` }),
    /** B2.7-1 可加购项（只读）：传 slotId 时带本场余量与建议到场时间 */
    themeAddons: (themeId: string, slotId?: string) =>
      call<{
        addons: ThemeSlotAddon[];
        onlinePurchaseEnabled: boolean;
        notice: string;
      }>({ path: `/public/themes/${themeId}/addons`, query: { slotId } }),
    listMyOrders: (query?: { status?: string; page?: number; pageSize?: number }) =>
      call<Paged<Order>>({ path: '/orders', query }),
    getOrder: (orderId: string) => call<OrderDetail>({ path: `/orders/${orderId}` }),
    cancelOrder: (orderId: string, reason?: string) =>
      call<{ orderId: string; status: string }>({
        method: 'POST',
        path: `/orders/${orderId}/cancel`,
        body: { reason },
      }),
    /** C-04 玩家退款/取消申请：生成 REQUESTED，订单主状态不变 */
    requestRefund: (
      orderId: string,
      input: { reasonCode: 'NO_TIME' | 'CHANGE_PLAN' | 'OTHER'; reason?: string },
    ) =>
      call<{
        refundNo: string;
        status: string;
        statusText: string;
        amount: number;
        expectedAt: string | null;
      }>({
        method: 'POST',
        path: `/orders/${orderId}/refund-request`,
        body: input,
      }),
    refundProgress: (orderId: string) =>
      call<{
        orderId: string;
        refundNo?: string;
        status: 'NONE' | 'REQUESTED' | 'PENDING' | 'DONE' | 'FAILED' | 'REJECTED';
        statusText: string;
        amount: number;
        requestedAt: string | null;
        approvedAt: string | null;
        finishedAt: string | null;
        rejectReason: string | null;
      }>({ path: `/orders/${orderId}/refund` }),
    withdrawRefund: (orderId: string) =>
      call<{ orderId: string; orderStatus: string }>({
        method: 'POST',
        path: `/orders/${orderId}/refund-request/cancel`,
      }),
    /** C-05 可改签场次 / 差价预览 / 提交改签 */
    rescheduleCandidates: (orderId: string, query?: { from?: string; to?: string }) =>
      call<{
        list: Array<{
          slotId: string;
          startAt: string;
          endAt?: string;
          roomName?: string;
          remaining: number;
          price: number;
          diff: number;
        }>;
        notice?: string;
      }>({ path: `/orders/${orderId}/reschedule-candidates`, query }),
    rescheduleQuote: (orderId: string, targetSlotId: string) =>
      call<{
        diff: number;
        diffType: 'PAY' | 'REFUND' | 'NONE';
        depositAmount: number;
        notice: string;
      }>({ path: `/orders/${orderId}/reschedule-quote`, query: { targetSlotId } }),
    rescheduleOrder: (orderId: string, targetSlotId: string, reason?: string) =>
      call<{
        orderId: string;
        orderNo: string;
        slotId: string;
        status: string;
        totalAmount: number;
        paidAmount?: number;
        reschedule: {
          diffAmount: number;
          direction: 'PAY' | 'REFUND' | 'NONE';
          refundNo: string | null;
          paymentNo: string | null;
          notice?: string;
        };
      }>({
        method: 'POST',
        path: `/orders/${orderId}/reschedule`,
        body: { targetSlotId, reason },
      }),
    createOrder: (input: CreateOrderInput) =>
      call<{ orderId: string; orderNo: string; status: string }>({
        method: 'POST',
        path: '/orders',
        body: {
          slotId: input.slotId,
          mode: input.mode,
          seats: input.seats,
          contactName: input.contactName,
          contactPhone: input.contactPhone,
          rulesAccepted: input.rulesAccepted,
          idempotencyKey: input.idempotencyKey,
          shareNo: input.shareNo,
          qrCodeId: input.qrCodeId,
        },
        headers: input.idempotencyKey ? { 'Idempotency-Key': input.idempotencyKey } : undefined,
      }),
    prepay: (orderId: string) =>
      call<{ outTradeNo: string; amount: number; mock: boolean }>({
        method: 'POST',
        path: '/payments/prepay',
        body: { orderId },
      }),
    /** 演示环境：登录玩家对本人订单发起服务端模拟支付（生产禁用） */
    settleDemoOrder: (orderId: string) =>
      call<{ ok: boolean; orderId: string; orderStatus?: string; duplicate?: boolean }>({
        method: 'POST',
        path: '/payments/mock/settle',
        body: { orderId },
      }),

    // ---------- 消息中心（PL-17）：未读数单一来源 ----------
    listMessages: (query?: { group?: string; cursor?: number; limit?: number }) =>
      call<MiniMessageList>({ path: '/mini/messages', query }),
    messageUnreadCount: () => call<UnreadCount>({ path: '/mini/messages/unread-count' }),
    readMessage: (messageId: string) =>
      call<{ id: number; readAt: string }>({
        method: 'POST',
        path: `/mini/messages/${messageId}/read`,
      }),
    readAllMessages: () =>
      call<{ updated: number }>({ method: 'POST', path: '/mini/messages/read-all' }),

    // ---------- AI（mock / 真实模型由服务端 env 切换） ----------
    aiFeatureFlags: (query?: { shopId?: string; themeId?: string }) =>
      call<{
        provider: string;
        mock: boolean;
        shopId: string | null;
        themeId: string | null;
        enabled: boolean;
        shopEnabled: boolean;
        themeEnabled: boolean;
        model: string;
        imageModel: string;
        capabilities: Record<string, boolean>;
        entries: { tryon: boolean; shareCard: boolean; materials: boolean; compliance: boolean };
      }>({ path: '/ai/feature-flags', query }),
    aiTryon: (input: { themeId: string; role: string; style: string }) =>
      call<AiResult<TryonResult>>({ method: 'POST', path: '/ai/tryon-tasks', body: input }),
    aiShareCard: (input: { slotId: string; seatsNeeded?: number; nickname?: string }) =>
      call<AiResult<ShareCardResult>>({ method: 'POST', path: '/ai/share-cards', body: input }),
    aiMaterials: (input: { themeId: string; players: number; durationMin: number }) =>
      call<AiResult<MaterialDraftResult>>({ method: 'POST', path: '/ai/materials', body: input }),
    aiLatestMaterials: (themeId: string) =>
      call<MaterialDraftResult | null>({ path: '/ai/materials/latest', query: { themeId } }),
    aiReviewMaterials: (
      assetNo: string,
      input: {
        action: 'ADOPT' | 'DISCARD';
        itemIds?: number[];
        revised?: Array<{ id: number; content: string }>;
        note?: string;
      },
    ) =>
      call<MaterialReviewResult>({
        method: 'POST',
        path: `/ai/materials/${assetNo}/review`,
        body: input,
      }),
    aiCompliance: (input: { themeId: string; text: string }) =>
      call<AiResult<ComplianceResult>>({
        method: 'POST',
        path: '/ai/compliance-check',
        body: input,
      }),
    aiComplianceRecords: (query: { shopId?: string; themeId?: string; limit?: number }) =>
      call<ComplianceRecord[]>({ path: '/ai/compliance-records', query }),
    trackShareVisit: (input: { shareNo: string; entryScene?: string; visitorKey?: string }) =>
      call<ShareVisitResult>({ method: 'POST', path: '/public/share-visits', body: input }),
    /** 分享落地（免登录进度页）：只返回展示字段，不含订单/玩家信息 */
    getShareLanding: (shareNo: string) =>
      call<{
        shareNo: string;
        needText: string;
        shareable: boolean;
        shop: { id: string; name: string; address: string; phone: string | null };
        theme: { id: string; name: string; coverUrl: string | null };
        slot: {
          id: string;
          startAt: string;
          roomName: string;
          soldSeats: number;
          minPlayers: number;
          remainingSeats: number;
          /** 对外文案：可拼场 / 已成局 / 已结束 / 已取消（不下发内部枚举） */
          status: string;
        };
      }>({ path: `/public/shares/${encodeURIComponent(shareNo)}` }),
    /** 分享文案回写（≤40 字），用于海报/邀请语编辑后保存 */
    updateShareCopy: (shareNo: string, copy: string) =>
      call<{ shareNo: string; cardCopy: string }>({
        method: 'POST',
        path: `/public/shares/${encodeURIComponent(shareNo)}/copy`,
        body: { copy },
      }),
    resolveQr: (scene: string) =>
      call<QrResolveResult>({ method: 'POST', path: '/public/qr-codes/resolve', body: { scene } }),
    listDailyOffers: (shopId: string, date?: string) =>
      call<DailyOffer[]>({ path: '/public/daily-offers', query: { shopId, date } }),
    dailyOfferFeature: (shopId: string) =>
      call<{ enabled: boolean; shopId: string }>({
        path: '/public/daily-offers/feature',
        query: { shopId },
      }),
    clickDailyOffer: (offerId: string) =>
      call<{ offerId: string; tracked: boolean }>({
        method: 'POST',
        path: `/public/daily-offers/${offerId}/click`,
      }),
    /** B2-5 订阅消息：3 条模板状态（真实下发未接入，统一 EXTERNAL_BLOCKED） */
    listSubscriptionTemplates: () =>
      call<{
        templates: Array<{
          code: string;
          name: string;
          sceneCodes: string[];
          scope: string;
          wxTemplateId: string | null;
          status: string;
        }>;
        delivery: string;
        externalDependency: string;
      }>({ path: '/public/subscription-templates' }),
    grantSubscription: (input: {
      templateCode: string;
      action: 'ACCEPT' | 'REJECT';
      sceneCode?: string;
      sourcePage?: string;
    }) =>
      call<{
        id: string;
        templateCode: string;
        status: string;
        rejectUntil?: string | null;
        duplicated: boolean;
      }>({
        method: 'POST',
        path: '/mini/subscriptions',
        body: input,
      }),
    listSubscriptions: () =>
      call<Array<{ id: string; templateCode: string; status: string; rejectUntil: string | null }>>(
        {
          path: '/mini/subscriptions',
        },
      ),

    // ---------- B2.5 C-09/C-11 玩家合规与关注 ----------
    listFavorites: (type: 'SHOP' | 'THEME' = 'SHOP') =>
      call<{
        type: string;
        total: number;
        list: Array<{
          targetId: string;
          shopId: string;
          name: string;
          city: string;
          address: string;
          createdAt: string | null;
        }>;
      }>({ path: '/mini/favorites', query: { type } }),
    toggleFavorite: (input: { targetType: 'SHOP' | 'THEME'; targetId: string }) =>
      call<{
        favorited: boolean;
        targetType: string;
        targetId: string;
        shopId: string;
        message: string;
      }>({ method: 'POST', path: '/mini/favorites/toggle', body: input }),
    accountClosePreview: () =>
      call<{
        orderCount: number;
        pendingOrderCount: number;
        favoriteCount: number;
        alreadyClosed: boolean;
        closedAt: string | null;
        confirmText: string;
        policy: string;
        notice: string;
      }>({ path: '/mini/account/close-preview' }),
    closeAccount: (confirmText: string) =>
      call<{
        alreadyClosed: boolean;
        closedAt: string;
        favoritesCleared: number;
        ordersRetained: number;
      }>({ method: 'POST', path: '/mini/account/close', body: { confirmText } }),
    recordConsent: (input: {
      consentType: 'PRIVACY' | 'TERMS' | 'LOCATION' | 'PHONE' | 'MARKETING';
      version: string;
      granted: boolean;
      scene?: string;
      orderId?: string;
    }) =>
      call<{ recorded: boolean; consentType: string; version: string; granted: boolean }>({
        method: 'POST',
        path: '/mini/consents',
        body: input,
      }),
    trackEvent: (input: {
      event: string;
      shopId?: string;
      themeId?: string;
      slotId?: string;
      orderId?: string;
      source?: string;
      props?: Record<string, unknown>;
    }) => call<{ tracked: boolean }>({ method: 'POST', path: '/public/events', body: input }),

    // ---------- 门店端 ----------
    staffLogin: (phone: string, code: string) =>
      call<{
        accessToken: string;
        user: { userId: string; name: string; roles: string[]; shopIds: string[] };
      }>({
        method: 'POST',
        path: '/auth/login',
        body: { phone, code, accountType: 'STAFF' },
      }),
    getShop: (shopId: string) => call<Shop>({ path: `/public/shops/${shopId}` }),
  };
}

export type ApiClient = ReturnType<typeof createApiClient>;
