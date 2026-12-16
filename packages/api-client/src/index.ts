import type {
  AiResult,
  ApiEnvelope,
  ComplianceRecord,
  ComplianceResult,
  DailyOffer,
  MaterialDraftResult,
  MaterialReviewResult,
  MiniMessageList,
  Order,
  OrderDetail,
  Paged,
  PublicSlot,
  QrResolveResult,
  ShareCardResult,
  ShareVisitResult,
  Shop,
  Theme,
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
      call<{ token: string; openid: string; expiresIn: number; mock: boolean }>({
        method: 'POST',
        path: '/mini/auth/login',
        body: payload,
      }),
    listThemes: (shopId: string) => call<Theme[]>({ path: `/public/shops/${shopId}/themes` }),
    getTheme: (themeId: string) => call<Theme>({ path: `/public/themes/${themeId}` }),
    listSlots: (shopId: string, themeId: string, date: string) =>
      call<PublicSlot[]>({ path: '/public/slots', query: { shopId, themeId, date } }),
    getPublicSlot: (slotId: string) => call<PublicSlot>({ path: `/public/slots/${slotId}` }),
    listMyOrders: (query?: { status?: string; page?: number; pageSize?: number }) =>
      call<Paged<Order>>({ path: '/orders', query }),
    getOrder: (orderId: string) => call<OrderDetail>({ path: `/orders/${orderId}` }),
    cancelOrder: (orderId: string, reason?: string) =>
      call<{ orderId: string; status: string }>({
        method: 'POST',
        path: `/orders/${orderId}/cancel`,
        body: { reason },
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
    aiTryon: (input: { themeId: string; role: string; style: string; authorized: boolean }) =>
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
      call<AiResult<ComplianceResult>>({ method: 'POST', path: '/ai/compliance-check', body: input }),
    aiComplianceRecords: (query: { shopId?: string; themeId?: string; limit?: number }) =>
      call<ComplianceRecord[]>({ path: '/ai/compliance-records', query }),
    trackShareVisit: (input: { shareNo: string; entryScene?: string; visitorKey?: string }) =>
      call<ShareVisitResult>({ method: 'POST', path: '/public/share-visits', body: input }),
    resolveQr: (scene: string) =>
      call<QrResolveResult>({ method: 'POST', path: '/public/qr-codes/resolve', body: { scene } }),
    listDailyOffers: (shopId: string, date?: string) =>
      call<DailyOffer[]>({ path: '/public/daily-offers', query: { shopId, date } }),
    clickDailyOffer: (offerId: string) =>
      call<{ offerId: string; tracked: boolean }>({
        method: 'POST',
        path: `/public/daily-offers/${offerId}/click`,
      }),

    // ---------- 门店端 ----------
    staffLogin: (phone: string, code: string) =>
      call<{ accessToken: string; user: { userId: string; name: string; roles: string[]; shopIds: string[] } }>({
        method: 'POST',
        path: '/auth/login',
        body: { phone, code, accountType: 'STAFF' },
      }),
    getShop: (shopId: string) => call<Shop>({ path: `/public/shops/${shopId}` }),
  };
}

export type ApiClient = ReturnType<typeof createApiClient>;
