import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { AuthUser } from '../../auth/interfaces/auth-user.interface';
import { assertShopAccess } from '../../common/access/shop-access';
import { AuditService } from '../../common/audit/audit.service';
import { Role } from '../../common/enums/role.enum';
import { nowLocal, toIso } from '../../common/utils/datetime';
import { DatabaseService } from '../../database/database.service';
import {
  assertImageProviderReady,
  buildMockTryonImages,
  resolveImageProvider,
} from './image-provider';

export interface AiUsage {
  inputTokens: number;
  outputTokens: number;
  images: number;
  latencyMs: number;
}

export interface AiModeration {
  passed: boolean;
  hits: string[];
}

export interface AiResult<T> {
  requestId: string;
  capability: string;
  status: 'QUEUED' | 'RUNNING' | 'SUCCEEDED' | 'FAILED' | 'REJECTED';
  result: T;
  moderation: AiModeration;
  usage: AiUsage;
  cost: number;
  provider: string;
  model: string;
  promptVersion: string;
  assetNo?: string;
}

/** 归因上下文：落 ai_request_log / ai_asset 用，缺省为 SYSTEM。 */
export interface AiContext {
  shopId?: number | null;
  themeId?: number | null;
  slotId?: number | null;
  orderId?: number | null;
  wxUserId?: number | null;
  actorType?: 'PLAYER' | 'SHOP' | 'OPS' | 'SYSTEM';
  appSource?: 'MINI' | 'STORE' | 'OPS' | 'STAFF' | 'SYSTEM';
  actorId?: number | null;
  /** 参与内容审核的用户输入（提示词/文案） */
  input?: string;
}

/** 输入审核规则：命中即拒绝生成，避免涉政涉黄、未成年人、真人肖像风险（PRD v2 §9 / D-12） */
const MODERATION_RULES: Array<{ type: string; pattern: RegExp }> = [
  { type: '涉政', pattern: /(涉政|颠覆国家|分裂国家|邪教|暴乱|政治敏感)/ },
  { type: '涉黄', pattern: /(涉黄|色情|裸体|嫖娼|性暗示|成人视频)/ },
  { type: '未成年人保护', pattern: /(?:未成年|儿童|幼女|萝莉).{0,6}(?:肖像|裸|色情|性|形象|视频)/ },
  { type: '真人肖像', pattern: /(明星肖像|真人肖像|明星脸|名人肖像|某明星)/ },
];

const IMAGE_CAPABILITIES = new Set(['AI-01', 'AI-03']);

interface MaterialItemRow {
  id: number;
  asset_id: number;
  item_type: 'ROLE_CARD' | 'CLUE_CARD' | 'DM_MANUAL' | 'RISK_NOTE';
  act_no: number | null;
  seq_no: number;
  title: string | null;
  content: string;
  content_revised: string | null;
  status: 'DRAFT' | 'ADOPTED' | 'DISCARDED';
  print_ready: number;
}

interface AssetRow {
  id: number;
  asset_no: string;
  version_no: number;
  status: 'DRAFT' | 'ADOPTED' | 'PUBLISHED' | 'DISCARDED' | 'DELETED';
  theme_id: number | null;
  result_json: unknown;
  created_at: string;
  request_id: string | null;
  model: string | null;
  promptVersion: string | null;
}

const CAPABILITIES = ['AI-01', 'AI-03', 'AI-07', 'AI-08'] as const;
export type AiCapability = (typeof CAPABILITIES)[number];

@Injectable()
export class AiService {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
  ) {}

  private get provider(): string {
    return (process.env.AI_PROVIDER ?? 'mock').toLowerCase();
  }

  private get model(): string {
    return process.env.AI_MODEL ?? 'gpt-4o-mini';
  }

  private get apiKey(): string {
    return process.env.AI_API_KEY ?? process.env.OPENAI_API_KEY ?? '';
  }

  private get baseUrl(): string {
    return process.env.AI_BASE_URL ?? '';
  }

  /** 网关超时：真正生效，超时按 50300 降级并落 FAILED 日志 */
  private get timeoutMs(): number {
    const value = Number(process.env.AI_TIMEOUT_MS ?? 60000);
    return Number.isFinite(value) && value > 0 ? value : 60000;
  }

  /** 图片链路供应商（mock/real）；与文本网关 AI_PROVIDER 解耦 */
  private get imageProvider(): string {
    return resolveImageProvider();
  }

  private get isProduction(): boolean {
    return (process.env.NODE_ENV ?? 'development') === 'production';
  }

  /** 生产环境未配密钥时默认关闭 AI，不允许静默走 mock（AC-AI-12 / D-15） */
  private get productionWithoutKey(): boolean {
    return this.isProduction && !this.apiKey;
  }

  private get gatewayConfigured(): boolean {
    return Boolean(this.baseUrl && this.apiKey);
  }

  private flags(): Record<string, boolean> {
    const raw = process.env.AI_FEATURE_FLAGS ?? CAPABILITIES.join(',');
    const enabled = new Set(
      raw
        .split(',')
        .map((item) => item.trim().toUpperCase())
        .filter(Boolean),
    );
    return Object.fromEntries(CAPABILITIES.map((capability) => [capability, enabled.has(capability)]));
  }

  /**
   * 门店级 / 主题级 AI 开关（D-25）：
   * - 门店开关存 shop_app_config(STORE).config.aiEnabled，缺省视为开启；
   * - 主题开关存 theme.ai_enabled，缺省视为开启（存量主题不受灰度影响）。
   */
  private async loadScope(
    shopId?: number | null,
    themeId?: number | null,
  ): Promise<{ shopEnabled: boolean; themeEnabled: boolean }> {
    let shopEnabled = true;
    let themeEnabled = true;
    if (!this.db.enabled) {
      return { shopEnabled, themeEnabled };
    }
    if (shopId) {
      try {
        const row = await this.db.queryOne<{ config: unknown }>(
          `SELECT config FROM shop_app_config WHERE shop_id = ? AND app_code = 'STORE'`,
          [Number(shopId)],
        );
        shopEnabled = this.readShopAiEnabled(row?.config);
      } catch {
        shopEnabled = true;
      }
    }
    if (themeId) {
      try {
        const row = await this.db.queryOne<{ aiEnabled: number | null }>(
          'SELECT ai_enabled AS aiEnabled FROM theme WHERE id = ?',
          [Number(themeId)],
        );
        themeEnabled = row ? Number(row.aiEnabled) === 1 : true;
      } catch {
        themeEnabled = true;
      }
    }
    return { shopEnabled, themeEnabled };
  }

  private readShopAiEnabled(raw: unknown): boolean {
    if (raw === null || raw === undefined) {
      return true;
    }
    let config: unknown = raw;
    if (typeof raw === 'string') {
      try {
        config = JSON.parse(raw) as unknown;
      } catch {
        return true;
      }
    }
    const value = (config as { aiEnabled?: unknown } | null)?.aiEnabled;
    if (value === undefined || value === null) {
      return true;
    }
    return !(value === false || value === 0 || value === '0' || value === 'false');
  }

  async featureFlags(query: { shopId?: number | null; themeId?: number | null } = {}) {
    const { shopId, themeId } = query;
    const scope = await this.loadScope(shopId, themeId);
    const enabled = !this.productionWithoutKey && scope.shopEnabled && scope.themeEnabled;
    const capability = this.flags();
    return {
      provider: this.provider,
      mock: this.provider === 'mock',
      shopId: shopId ? String(shopId) : null,
      themeId: themeId ? String(themeId) : null,
      enabled,
      shopEnabled: scope.shopEnabled,
      themeEnabled: scope.themeEnabled,
      gatewayConfigured: this.gatewayConfigured,
      productionGuard: this.productionWithoutKey ? '生产环境未配置 AI 密钥，AI 能力默认关闭' : null,
      model: this.model,
      imageModel: process.env.AI_IMAGE_MODEL || this.model,
      capabilities: capability,
      // V2.0 口径：未上线能力不展示入口
      entries: {
        tryon: enabled && capability['AI-01'],
        shareCard: enabled && capability['AI-03'],
        materials: enabled && capability['AI-07'],
        compliance: enabled && capability['AI-08'],
      },
    };
  }

  /** 门店 AI 设置读取（设置页）：门店开关 + 各主题开关（D-25） */
  async getSettings(user: AuthUser, shopId: string) {
    const shopIdNum = Number(shopId);
    assertShopAccess(user, shopIdNum);
    const config = await this.db.queryOne<{ config: unknown }>(
      `SELECT config FROM shop_app_config WHERE shop_id = ? AND app_code = 'STORE'`,
      [shopIdNum],
    );
    const themes = await this.db.query<{ id: number; name: string; aiEnabled: number | null }>(
      `SELECT id, name, ai_enabled AS aiEnabled FROM theme WHERE shop_id = ? ORDER BY id`,
      [shopIdNum],
    );
    return {
      shopId: String(shopIdNum),
      shopEnabled: this.readShopAiEnabled(config?.config),
      themes: themes.map((theme) => ({
        themeId: String(theme.id),
        name: theme.name,
        themeEnabled: Number(theme.aiEnabled) === 1,
      })),
    };
  }

  /** 门店 AI 设置写入（店长）：门店开关与主题开关，写审计留痕（D-25） */
  async updateSettings(
    user: AuthUser,
    input: {
      shopId: string;
      shopEnabled?: boolean;
      themes?: Array<{ themeId: string; enabled: boolean }>;
    },
  ) {
    const shopIdNum = Number(input.shopId);
    assertShopAccess(user, shopIdNum);
    const before = await this.getSettings(user, input.shopId);

    if (input.shopEnabled !== undefined) {
      const flag = input.shopEnabled ? 'true' : 'false';
      await this.db.execute(
        `INSERT INTO shop_app_config (shop_id, app_code, config, version, status, published_at, updated_by)
         VALUES (?, 'STORE', JSON_OBJECT('aiEnabled', JSON_EXTRACT(?, '$')), 1, 'PUBLISHED', NOW(), ?)
         ON DUPLICATE KEY UPDATE config = JSON_SET(config, '$.aiEnabled', JSON_EXTRACT(?, '$')),
                                 version = version + 1, updated_by = VALUES(updated_by),
                                 published_at = NOW()`,
        [shopIdNum, flag, Number(user.userId), flag],
      );
    }

    for (const item of input.themes ?? []) {
      await this.db.execute(`UPDATE theme SET ai_enabled = ? WHERE id = ? AND shop_id = ?`, [
        item.enabled ? 1 : 0,
        Number(item.themeId),
        shopIdNum,
      ]);
    }

    const after = await this.getSettings(user, input.shopId);
    await this.audit.write({
      shopId: shopIdNum,
      actor: user,
      action: 'AI_SETTINGS_UPDATE',
      objectType: 'shop',
      objectId: shopIdNum,
      before,
      after,
    });
    return after;
  }

  async run<T>(
    capability: AiCapability,
    factory: () => Promise<{ result: T; moderation?: AiModeration; images?: number }>,
    context: AiContext = {},
  ): Promise<AiResult<T>> {
    // 门店/主题级开关拦截（D-25）：关闭后服务端一律 422，不只依赖入口隐藏
    const scope = await this.loadScope(context.shopId, context.themeId);
    if (!scope.shopEnabled) {
      throw new UnprocessableEntityException({
        code: 42200,
        message: '门店已关闭 AI 能力，暂时无法使用，请联系门店开启后重试',
      });
    }
    if (!scope.themeEnabled) {
      throw new UnprocessableEntityException({
        code: 42200,
        message: '该主题未开启 AI 能力，暂时无法使用',
      });
    }
    if (!this.flags()[capability]) {
      throw new ServiceUnavailableException({
        code: 50100,
        message: `${capability} 当前未开启，请检查 AI_FEATURE_FLAGS`,
      });
    }
    if (this.productionWithoutKey) {
      throw new ServiceUnavailableException({
        code: 50100,
        message: '生产环境未配置 AI 密钥，AI 能力默认关闭，请先配置 AI_API_KEY',
      });
    }
    if (this.provider !== 'mock' && !this.gatewayConfigured) {
      throw new ServiceUnavailableException({
        code: 50300,
        message: `AI_PROVIDER=${this.provider} 需要配置 AI_BASE_URL 与 AI_API_KEY 后才能调用真实模型`,
      });
    }

    // 输入审核：涉政涉黄/未成年人/真人肖像直接拒绝并留痕（D-12）
    const inputModeration = this.moderateInput(context.input ?? '');
    if (!inputModeration.passed) {
      await this.logRejected(capability, inputModeration, context);
      throw new UnprocessableEntityException({
        code: 42200,
        message: `AI 输入含敏感内容（${inputModeration.hits.join('、')}），已拒绝生成，请修改后重试`,
        data: { moderation: inputModeration },
      });
    }

    // 配额与预算熔断（D-13）
    const quota = await this.assertQuota(capability, context);

    const startedAt = Date.now();
    let output: { result: T; moderation?: AiModeration; images?: number };
    let usageOverride: AiUsage | null = null;
    let cost = IMAGE_CAPABILITIES.has(capability) ? 28 : 6;
    let providerName = 'mock';

    try {
      if (this.provider === 'mock') {
        const delay = Number(process.env.AI_MOCK_DELAY_MS ?? 120);
        if (delay > 0) {
          await new Promise((resolve) => setTimeout(resolve, delay));
        }
        const failRate = Number(process.env.AI_MOCK_FAIL_RATE ?? 0);
        if (failRate > 0 && Math.random() < failRate) {
          throw new ServiceUnavailableException({
            code: 50300,
            message: 'AI 服务暂时不可用，已自动降级，请稍后重试',
          });
        }
      }

      if (capability === 'AI-01') {
        // 图片链路独立开关：mock 用门店素材合成概念图，real 未接入时明确报错
        assertImageProviderReady();
        output = await factory();
        providerName = this.imageProvider;
      } else if (this.provider === 'mock') {
        output = await factory();
      } else {
        // 真实模型网关适配（D-14）：openai-compatible 协议，失败按降级处理
        const gateway = await this.callGateway<T>(capability, context);
        output = { result: gateway.result, moderation: inputModeration, images: 0 };
        usageOverride = gateway.usage;
        cost = gateway.costFen;
        providerName = this.provider;
      }
    } catch (error) {
      // 网关失败/超时/解析失败一律落 FAILED，成功率才可计算（B3-4b）
      await this.logFailure(capability, context, error, Date.now() - startedAt);
      throw error;
    }

    const latencyMs = Date.now() - startedAt;
    const result: AiResult<T> = {
      requestId: `ai_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      capability,
      status: 'SUCCEEDED',
      result: output.result,
      moderation: output.moderation ?? inputModeration,
      usage: {
        inputTokens: usageOverride?.inputTokens ?? 480,
        outputTokens: usageOverride?.outputTokens ?? (capability === 'AI-07' ? 1600 : 180),
        images: output.images ?? 0,
        latencyMs,
      },
      cost,
      provider: providerName,
      model: this.model,
      promptVersion: `v2.0-${capability.toLowerCase()}-${providerName === 'mock' ? 'mock' : 'gateway'}`,
    };
    const persisted = await this.persist(capability, result, context);
    await this.consumeQuota(quota);
    if (persisted.assetNo) {
      result.assetNo = persisted.assetNo;
    }
    return result;
  }

  private moderateInput(text: string): AiModeration {
    const value = String(text ?? '');
    const hits = MODERATION_RULES.filter((rule) => rule.pattern.test(value)).map((rule) => rule.type);
    return { passed: hits.length === 0, hits };
  }

  private async logRejected(
    capability: AiCapability,
    moderation: AiModeration,
    context: AiContext,
  ): Promise<void> {
    if (!this.db.enabled) {
      return;
    }
    try {
      await this.db.execute(
        `INSERT INTO ai_request_log
           (request_id, capability, shop_id, theme_id, slot_id, order_id, wx_user_id,
            actor_type, actor_id, app_source, status, provider, model, moderation_input,
            moderation_output, moderation_hit, error_code, error_message, finished_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'REJECTED', ?, ?, 'REJECT', 'SKIPPED', ?, 'MODERATION_REJECT', ?, NOW())`,
        [
          `ai_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
          capability,
          context.shopId ?? null,
          context.themeId ?? null,
          context.slotId ?? null,
          context.orderId ?? null,
          context.wxUserId ?? null,
          context.actorType ?? 'SYSTEM',
          context.actorId ?? context.wxUserId ?? null,
          context.appSource ?? 'SYSTEM',
          this.provider,
          this.model,
          moderation.hits.join(',').slice(0, 200),
          '输入含敏感内容，已拒绝生成',
        ],
      );
    } catch {
      // 审核留痕失败不阻断错误返回
    }
  }

  /**
   * 网关/图片链路失败落库：status=FAILED，带 error_code / degrade_reason / latency_ms。
   * 成功率 = SUCCEEDED / (SUCCEEDED + FAILED + REJECTED)，失败不吞日志。
   */
  private async logFailure(
    capability: AiCapability,
    context: AiContext,
    error: unknown,
    latencyMs: number,
  ): Promise<void> {
    if (!this.db.enabled) {
      return;
    }
    const info = this.errorInfo(error);
    try {
      await this.db.execute(
        `INSERT INTO ai_request_log
           (request_id, capability, shop_id, theme_id, slot_id, order_id, wx_user_id,
            actor_type, actor_id, app_source, status, degrade_reason, provider, model,
            latency_ms, error_code, error_message, finished_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'FAILED', ?, ?, ?, ?, ?, ?, NOW())`,
        [
          `ai_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
          capability,
          context.shopId ?? null,
          context.themeId ?? null,
          context.slotId ?? null,
          context.orderId ?? null,
          context.wxUserId ?? null,
          context.actorType ?? 'SYSTEM',
          context.actorId ?? context.wxUserId ?? null,
          context.appSource ?? 'SYSTEM',
          info.degradeReason,
          capability === 'AI-01' ? this.imageProvider : this.provider,
          this.model,
          latencyMs,
          info.code,
          info.message,
        ],
      );
    } catch {
      // 失败日志写入异常不改变原始错误返回
    }
  }

  private errorInfo(error: unknown): { code: string; message: string; degradeReason: string } {
    if (error instanceof HttpException) {
      const response = error.getResponse();
      const body =
        typeof response === 'string'
          ? { message: response }
          : (response as { code?: unknown; message?: unknown });
      const rawMessage = Array.isArray(body.message)
        ? body.message.join('；')
        : String(body.message ?? error.message ?? 'AI 调用失败');
      const code = body.code === undefined ? String(error.getStatus()) : String(body.code);
      const message = rawMessage.slice(0, 200);
      return {
        code,
        message,
        degradeReason: /超时|timeout/i.test(message) ? 'TIMEOUT' : 'MODEL_ERROR',
      };
    }
    const message = String((error as Error)?.message ?? 'AI 调用失败').slice(0, 200);
    return {
      code: '50000',
      message,
      degradeReason: /超时|timeout/i.test(message) ? 'TIMEOUT' : 'MODEL_ERROR',
    };
  }

  /** 配额与月度预算校验；返回配额行用于成功后扣减。 */
  private async assertQuota(
    capability: AiCapability,
    context: AiContext,
  ): Promise<{ id: number; quotaLimit: number; extraCount: number } | null> {
    if (!this.db.enabled) {
      return null;
    }
    const budgetCny = Number(process.env.AI_MONTHLY_BUDGET_CNY ?? 200);
    if (context.shopId && Number.isFinite(budgetCny) && budgetCny > 0) {
      const spent = await this.db.queryOne<{ total: number }>(
        `SELECT COALESCE(SUM(cost_fen), 0) AS total FROM ai_request_log
          WHERE shop_id = ? AND created_at >= DATE_FORMAT(NOW(), '%Y-%m-01')`,
        [context.shopId],
      );
      if (Number(spent?.total ?? 0) >= budgetCny * 100) {
        throw new ServiceUnavailableException({
          code: 50300,
          message: `本月 AI 预算已用尽（¥${budgetCny}），请调整 AI_MONTHLY_BUDGET_CNY 或次月重试`,
        });
      }
    }

    const period = nowLocal().slice(0, 7);
    const kind = IMAGE_CAPABILITIES.has(capability) ? 'IMAGE' : 'TEXT';
    const loadQuota = () =>
      this.db.queryOne<{
        id: number;
        quotaLimit: number;
        usedCount: number;
        extraCount: number;
        status: string;
      }>(
        `SELECT id, quota_limit AS quotaLimit, used_count AS usedCount,
                extra_count AS extraCount, status
           FROM ai_quota WHERE shop_id <=> ? AND period = ? AND asset_kind = ?`,
        [context.shopId ?? null, period, kind],
      );

    let quota = await loadQuota();
    // 配额缺失时自动开户，避免建店顺序或手工清表导致配额静默失效（D-26）
    if (!quota && context.shopId) {
      const defaultLimit =
        kind === 'IMAGE'
          ? Number(process.env.AI_QUOTA_IMAGE_LIMIT ?? 60)
          : Number(process.env.AI_QUOTA_TEXT_LIMIT ?? 200);
      await this.db.execute(
        `INSERT IGNORE INTO ai_quota
           (shop_id, period, asset_kind, quota_limit, used_count, extra_count, status)
         VALUES (?, ?, ?, ?, 0, 0, 'ACTIVE')`,
        [Number(context.shopId), period, kind, defaultLimit],
      );
      quota = await loadQuota();
    }
    if (!quota) {
      return null;
    }
    if (quota.status === 'FROZEN') {
      throw new UnprocessableEntityException({
        code: 42200,
        message: '本门店 AI 配额已冻结，请联系平台运营',
      });
    }
    if (Number(quota.usedCount) >= Number(quota.quotaLimit) + Number(quota.extraCount)) {
      await this.db.execute(`UPDATE ai_quota SET status = 'EXHAUSTED' WHERE id = ?`, [quota.id]);
      throw new UnprocessableEntityException({
        code: 42200,
        message: '本月 AI 配额已用完，请联系平台运营购买加量包',
      });
    }
    return {
      id: Number(quota.id),
      quotaLimit: Number(quota.quotaLimit),
      extraCount: Number(quota.extraCount),
    };
  }

  private async consumeQuota(
    quota: { id: number; quotaLimit: number; extraCount: number } | null,
  ): Promise<void> {
    if (!quota || !this.db.enabled) {
      return;
    }
    // 判定与扣减同一条语句：并发调用最多只有 limit 次 affectedRows=1。
    const result = await this.db.execute(
      `UPDATE ai_quota
          SET used_count = used_count + 1,
              status = IF(used_count + 1 >= quota_limit + extra_count, 'EXHAUSTED', status)
        WHERE id = ?
          AND status = 'ACTIVE'
          AND used_count + extra_count + 1 <= quota_limit`,
      [quota.id],
    );
    if (result.affectedRows !== 1) {
      throw new UnprocessableEntityException({
        code: 42200,
        message: '本月 AI 配额已用完，请联系平台运营购买加量包',
      });
    }
  }

  /** openai-compatible 网关调用（D-14）：返回结构化结果，失败降级为 503。 */
  private async callGateway<T>(
    capability: AiCapability,
    context: AiContext,
  ): Promise<{ result: T; usage: AiUsage; costFen: number }> {
    const fetchFn = (
      globalThis as unknown as {
        fetch?: (url: string, init?: Record<string, unknown>) => Promise<{
          ok: boolean;
          status: number;
          json: () => Promise<Record<string, unknown>>;
        }>;
      }
    ).fetch;
    if (!fetchFn) {
      throw new ServiceUnavailableException({ code: 50300, message: '当前运行环境不支持 AI 网关调用' });
    }

    const startedAt = Date.now();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    let response: Awaited<ReturnType<typeof fetchFn>>;
    let payload: Record<string, unknown>;
    try {
      response = await fetchFn(`${this.baseUrl.replace(/\/+$/, '')}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.apiKey}`,
        },
        body: JSON.stringify({
          model: this.model,
          temperature: 0.7,
          messages: [
            { role: 'system', content: '你是沉浸式剧场内容助手，只输出 JSON，不要额外解释。' },
            { role: 'user', content: this.promptFor(capability, context) },
          ],
        }),
        signal: controller.signal,
      });
      if (!response.ok) {
        throw new ServiceUnavailableException({
          code: 50300,
          message: `AI 网关返回异常（HTTP ${response.status}），已降级为模板文案`,
        });
      }
      payload = await response.json();
    } catch (error) {
      if (controller.signal.aborted) {
        throw new ServiceUnavailableException({
          code: 50300,
          message: `AI 网关响应超时（>${this.timeoutMs}ms），已降级为模板文案，请稍后重试`,
        });
      }
      if (error instanceof HttpException) {
        throw error;
      }
      throw new ServiceUnavailableException({
        code: 50300,
        message: 'AI 网关连接失败，已降级为模板文案，请稍后重试',
      });
    } finally {
      clearTimeout(timer);
    }

    const choices = payload.choices as Array<{ message?: { content?: string } }> | undefined;
    const content = choices?.[0]?.message?.content ?? '';
    let parsed: unknown = { text: content };
    try {
      parsed = JSON.parse(content) as unknown;
    } catch {
      parsed = { text: content };
    }
    const usage = (payload.usage ?? {}) as { prompt_tokens?: number; completion_tokens?: number };
    const inputTokens = Number(usage.prompt_tokens ?? 0);
    const outputTokens = Number(usage.completion_tokens ?? 0);
    return {
      result: parsed as T,
      usage: {
        inputTokens,
        outputTokens,
        images: 0,
        latencyMs: Date.now() - startedAt,
      },
      costFen: Math.max(1, Math.ceil((inputTokens + outputTokens) / 1000) * 2),
    };
  }

  private promptFor(capability: AiCapability, context: AiContext): string {
    const input = context.input ?? '';
    switch (capability) {
      case 'AI-01':
        return `为沉浸式剧场生成角色试装插画描述（无脸模板，不使用真人照片），主题与风格：${input}。输出 JSON：{"images":[{"url":"","width":1080,"height":1440}]}`;
      case 'AI-03':
        return `为沉浸式剧场生成分享卡文案，信息：${input}。输出 JSON：{"title":"","copy":""}`;
      case 'AI-07':
        return `为主题生成角色卡、线索卡与 DM 手册，信息：${input}。输出 JSON：{"roleCards":[],"clueCards":[],"dmManual":{},"riskNotes":[]}`;
      default:
        return `对以下主题文案做合规预检（敏感词/适龄/版权），信息：${input}。输出 JSON：{"risks":[],"overall":"PASS"}`;
    }
  }

  /** AI 请求日志 + 生成物入库；失败不影响业务返回（与 AI 降级原则一致）。 */
  private async persist<T>(
    capability: AiCapability,
    result: AiResult<T>,
    context: AiContext,
  ): Promise<{ assetId?: number; assetNo?: string; requestLogId?: number }> {
    if (!this.db.enabled) {
      return {};
    }
    try {
      const inserted = await this.db.execute(
        `INSERT INTO ai_request_log
           (request_id, capability, shop_id, theme_id, slot_id, order_id, wx_user_id,
            actor_type, actor_id, app_source, status, provider, model, prompt_version,
            moderation_output, moderation_hit, latency_ms, tokens_in, tokens_out, image_count,
            cost_fen, finished_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'SUCCEEDED', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW())`,
        [
          result.requestId,
          capability,
          context.shopId ?? null,
          context.themeId ?? null,
          context.slotId ?? null,
          context.orderId ?? null,
          context.wxUserId ?? null,
          context.actorType ?? 'SYSTEM',
          context.actorId ?? context.wxUserId ?? null,
          context.appSource ?? 'SYSTEM',
          result.provider,
          result.model,
          result.promptVersion,
          result.moderation.passed ? 'PASS' : 'REJECT',
          result.moderation.hits.join(',').slice(0, 200) || null,
          result.usage.latencyMs,
          result.usage.inputTokens,
          result.usage.outputTokens,
          result.usage.images,
          result.cost,
        ],
      );

      if (capability === 'AI-01' || capability === 'AI-03') {
        const images = this.extractImages(result.result);
        let firstAssetNo: string | undefined;
        let firstAssetId: number | undefined;
        for (let index = 0; index < images.length; index += 1) {
          const image = images[index];
          const assetNo = `asset_${result.requestId}_${index + 1}`.slice(0, 32);
          firstAssetNo = firstAssetNo ?? assetNo;
          const imageAsset = await this.db.execute(
            `INSERT INTO ai_asset
               (asset_no, ai_request_id, request_id, capability, shop_id, theme_id,
                owner_type, owner_wx_user_id, asset_type, asset_role, url, mime, width, height,
                schema_version, moderation_status, status, expire_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'IMAGE', 'OUTPUT', ?, 'image/svg+xml', ?, ?, ?, 'PASS', 'DRAFT',
                     DATE_ADD(NOW(), INTERVAL 7 DAY))`,
            [
              assetNo,
              inserted.insertId,
              result.requestId,
              capability,
              context.shopId ?? null,
              context.themeId ?? null,
              context.appSource === 'MINI' ? 'PLAYER' : 'SHOP',
              context.wxUserId ?? null,
              `mock://ai/${result.requestId}/${index + 1}`,
              image.width ?? null,
              image.height ?? null,
              result.promptVersion,
            ],
          );
          firstAssetId = firstAssetId ?? imageAsset.insertId;
        }
        return {
          assetId: firstAssetId,
          assetNo: firstAssetNo,
          requestLogId: inserted.insertId,
        };
      }

      if (capability === 'AI-07' || capability === 'AI-08') {
        const version = await this.db.queryOne<{ v: number }>(
          `SELECT COALESCE(MAX(version_no), 0) + 1 AS v
             FROM ai_asset WHERE capability = ? AND theme_id <=> ?`,
          [capability, context.themeId ?? null],
        );
        const assetNo = `mat_${result.requestId}`.slice(0, 32);
        const asset = await this.db.execute(
          `INSERT INTO ai_asset
             (asset_no, ai_request_id, request_id, capability, shop_id, theme_id, owner_type,
              asset_type, asset_role, result_json, schema_version, moderation_status, ai_label,
              status, version_no)
           VALUES (?, ?, ?, ?, ?, ?, 'SHOP', ?, 'OUTPUT', ?, ?, ?, 1, 'DRAFT', ?)`,
          [
            assetNo,
            inserted.insertId,
            result.requestId,
            capability,
            context.shopId ?? null,
            context.themeId ?? null,
            capability === 'AI-07' ? 'DOC' : 'TEXT',
            JSON.stringify(result.result),
            result.promptVersion,
            result.moderation.passed ? 'PASS' : 'REJECT',
            Number(version?.v ?? 1),
          ],
        );

        if (capability === 'AI-07') {
          const items = this.materialItemsOf(result.result);
          for (const item of items) {
            await this.db.execute(
              `INSERT INTO ai_material_item
                 (asset_id, item_type, act_no, seq_no, title, content, status)
               VALUES (?, ?, ?, ?, ?, ?, 'DRAFT')`,
              [asset.insertId, item.itemType, item.actNo, item.seqNo, item.title, item.content],
            );
          }
        }

        return { assetId: asset.insertId, assetNo, requestLogId: inserted.insertId };
      }
    } catch {
      // 日志/生成物入库失败不影响 AI 结果返回
    }
    return {};
  }

  private extractImages(value: unknown): Array<{ width?: number; height?: number }> {
    if (!value || typeof value !== 'object') {
      return [];
    }
    const record = value as { images?: unknown; width?: number; height?: number };
    if (Array.isArray(record.images)) {
      return record.images.filter((item): item is { width?: number; height?: number } => Boolean(item));
    }
    if (record.width || record.height) {
      return [{ width: record.width, height: record.height }];
    }
    return [];
  }

  /** 分享卡底图：只出氛围与纹理，标题文案由页面叠加，避免双层文字。 */
  mockBackdrop(width: number, height: number, accent = '#3FD1B4'): string {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
  <defs>
    <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#0A0E10"/><stop offset="0.55" stop-color="#111A1C"/><stop offset="1" stop-color="#1B2622"/>
    </linearGradient>
    <radialGradient id="glow" cx="0.78" cy="0.06" r="0.85">
      <stop offset="0" stop-color="${accent}" stop-opacity="0.42"/><stop offset="1" stop-color="${accent}" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="gold" cx="0.15" cy="1" r="0.7">
      <stop offset="0" stop-color="#D9B678" stop-opacity="0.2"/><stop offset="1" stop-color="#D9B678" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="100%" height="100%" fill="url(#g)"/>
  <rect width="100%" height="100%" fill="url(#glow)"/>
  <rect width="100%" height="100%" fill="url(#gold)"/>
  <rect x="28" y="28" width="${width - 56}" height="${height - 56}" fill="none" stroke="${accent}" stroke-opacity="0.28"/>
  <g stroke="#E8F0ED" stroke-opacity="0.05">
    <path d="M0 ${height * 0.62} H${width}"/><path d="M0 ${height * 0.68} H${width}"/>
    <path d="M0 ${height * 0.74} H${width}"/><path d="M0 ${height * 0.8} H${width}"/>
  </g>
  <text x="${width - 40}" y="${height - 40}" text-anchor="end" fill="#D9B678" font-family="sans-serif" font-size="${Math.round(width / 42)}">AI 生成</text>
</svg>`;
    return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  }

  async tryon(input: { themeId: string; role?: string; style?: string }) {
    const theme = await this.db.queryOne<{ name: string; shopId: number; shopName: string | null }>(
      `SELECT t.name, t.shop_id AS shopId, sh.name AS shopName
         FROM theme t
         LEFT JOIN shop sh ON sh.id = t.shop_id
        WHERE t.id = ?`,
      [Number(input.themeId)],
    );
    const themeName = theme?.name ?? '本场主题';
    const role = input.role?.trim() || '主角';
    const style = input.style?.trim() || '电影感';

    // 概念试装沿用门店真实素材：角色立绘 + 该角色首套服装 + 主题封面
    const character = await this.db
      .queryOne<{ id: number; name: string; archetype: string | null; portraitUrl: string | null }>(
        `SELECT id, name, archetype, portrait_url AS portraitUrl
           FROM theme_character
          WHERE theme_id = ? AND name = ? AND status = 'ONLINE'
          ORDER BY sort_no, id
          LIMIT 1`,
        [Number(input.themeId), role],
      )
      .catch(() => null);
    const costume = character
      ? await this.db
          .queryOne<{ name: string; imageUrl: string | null }>(
            `SELECT name, image_url AS imageUrl
               FROM theme_costume
              WHERE character_id = ? AND status = 'ONLINE'
              ORDER BY sort_no, id
              LIMIT 1`,
            [Number(character.id)],
          )
          .catch(() => null)
      : null;
    const cover = await this.db
      .queryOne<{ url: string }>(
        `SELECT url FROM theme_asset
          WHERE theme_id = ? AND asset_type = 'COVER'
          ORDER BY sort_no, id
          LIMIT 1`,
        [Number(input.themeId)],
      )
      .catch(() => null);

    return this.run(
      'AI-01',
      async () => {
        const images = await buildMockTryonImages({
          themeName,
          shopName: theme?.shopName ?? undefined,
          roleName: character?.name ?? role,
          archetype: character?.archetype ?? undefined,
          costumeName: costume?.name,
          style,
          posterUrl: cover?.url,
          portraitUrl: character?.portraitUrl,
          costumeImageUrl: costume?.imageUrl,
        });
        return {
          result: {
            images,
            roleName: character?.name ?? role,
            style,
          },
          images: images.length,
        };
      },
      {
        shopId: theme ? Number(theme.shopId) : null,
        themeId: Number(input.themeId),
        actorType: 'PLAYER',
        appSource: 'MINI',
        input: [themeName, role, style].join(' '),
      },
    );
  }

  async shareCard(input: {
    slotId: string;
    seatsNeeded?: number;
    nickname?: string;
    wxUserId?: number | string | null;
  }) {
    const slot = await this.db.queryOne<{
      id: number;
      shopId: number;
      themeId: number;
      startAt: string;
      themeName: string;
      shopName: string;
      roomName: string;
      soldSeats: number;
      minPlayers: number;
      groupDeadline: string;
    }>(
      `SELECT s.id, s.shop_id AS shopId, s.theme_id AS themeId, s.start_at AS startAt,
              t.name AS themeName, sh.name AS shopName,
              r.name AS roomName, s.sold_seats AS soldSeats, s.min_players AS minPlayers,
              s.group_deadline AS groupDeadline
         FROM slot s
         JOIN theme t ON t.id = s.theme_id
         JOIN shop sh ON sh.id = s.shop_id
         JOIN room r ON r.id = s.room_id
        WHERE s.id = ?`,
      [Number(input.slotId)],
    );
    if (!slot) {
      throw new ServiceUnavailableException({ code: 40400, message: '场次不存在，无法生成分享卡' });
    }
    const need = Math.max(0, Number(input.seatsNeeded ?? Number(slot.minPlayers) - Number(slot.soldSeats)));
    const dateText = String(slot.startAt).slice(5, 16).replace('T', ' ');
    const title = need > 0 ? `还差 ${need} 人成局` : '已成局，等你入场';
    // 默认邀请语跟三主题填空主张对齐（与玩家端 THEME_INVITES 同口径），未知主题才回落场次模板
    const themeInvites: Array<[string, string]> = [
      ['雾港', '我不是凶手，因为那晚我根本不在码头。'],
      ['民国', '第七个人还没来。'],
      ['星尘', '房费不收钱，收一段记忆。'],
    ];
    const themeCopy = themeInvites.find(([key]) => String(slot.themeName).includes(key))?.[1];
    const copy =
      themeCopy ??
      (need > 0
        ? `${slot.themeName} · ${dateText} · ${slot.roomName}，还差 ${need} 人成局，一起来？`
        : `${slot.themeName} · ${dateText} · ${slot.roomName}，已成局，等你入场。`);
    // 同一场次复用已有分享号：避免重复生成 shareNo 导致分享数据碎片化（PL-13）
    const existingShare = await this.db.queryOne<{ shareNo: string }>(
      `SELECT share_no AS shareNo FROM share_link
        WHERE slot_id = ? AND status = 'ACTIVE' AND (expire_at IS NULL OR expire_at > NOW())
        ORDER BY id DESC LIMIT 1`,
      [Number(slot.id)],
    );
    const shareId =
      existingShare?.shareNo ?? `share_${slot.id}_${Date.now().toString(36)}`.slice(0, 24);
    const inviterWxUserId = input.wxUserId ? Number(input.wxUserId) : null;

    const result = await this.run(
      'AI-03',
      async () => ({
        result: {
          title,
          copy,
          imageUrl: this.mockBackdrop(1080, 864),
          width: 1080,
          height: 864,
          slotId: String(slot.id),
          shareId,
        },
        images: 1,
      }),
      {
        shopId: Number(slot.shopId),
        themeId: Number(slot.themeId),
        slotId: Number(slot.id),
        actorType: 'PLAYER',
        appSource: 'MINI',
        input: [slot.themeName, slot.roomName, input.nickname ?? ''].join(' '),
      },
    );

    // 分享实例落库，供归因与打开统计；同时确保分享海报有独立物料码（PRD 2.6）
    const qrScene = `sh${slot.shopId}s${slot.id}q`.slice(0, 32);
    let qrCodeId: number | null = null;
    try {
      if (existingShare) {
        // 复用分享号：补写邀请人（不覆盖已有邀请人），文案为空时才回填
        await this.db.execute(
          `UPDATE share_link
              SET inviter_wx_user_id = COALESCE(inviter_wx_user_id, ?),
                  card_title = COALESCE(NULLIF(card_title, ''), ?),
                  card_copy = COALESCE(NULLIF(card_copy, ''), ?)
            WHERE share_no = ?`,
          [inviterWxUserId, title, copy, shareId],
        );
      } else {
        await this.db.execute(
          `INSERT INTO share_link
             (share_no, slot_id, shop_id, theme_id, share_type, card_template, card_title, card_copy,
              ai_generated, image_url, status, expire_at, inviter_wx_user_id)
           VALUES (?, ?, ?, ?, 'FRIEND', 'slot_5x4', ?, ?, 1, NULL, 'ACTIVE',
                   DATE_ADD(NOW(), INTERVAL 7 DAY), ?)`,
          [shareId, slot.id, slot.shopId, slot.themeId, title, copy, inviterWxUserId],
        );
      }
      await this.db.execute(
        `INSERT INTO qr_code (scene, shop_id, theme_id, material, channel, status)
         VALUES (?, ?, ?, 'POSTER', 'SHARE', 'ACTIVE')
         ON DUPLICATE KEY UPDATE status = 'ACTIVE'`,
        [qrScene, slot.shopId, slot.themeId],
      );
      const qr = await this.db.queryOne<{ id: number }>('SELECT id FROM qr_code WHERE scene = ?', [
        qrScene,
      ]);
      qrCodeId = qr ? Number(qr.id) : null;
    } catch {
      // 分享链接/物料码入库失败不阻断分享卡返回
    }

    return {
      ...result,
      result: {
        ...result.result,
        shareNo: shareId,
        qrScene,
        qrCodeId: qrCodeId ? String(qrCodeId) : null,
        shareUrl: `/pages/slots/index?slotId=${slot.id}&shareNo=${shareId}&qr=${qrScene}`,
      },
    };
  }

  async materials(input: { themeId: string; players: number; durationMin: number }, user: AuthUser) {
    const theme = await this.db.queryOne<{ id: number; name: string; shopId: number }>(
      'SELECT id, name, shop_id AS shopId FROM theme WHERE id = ?',
      [Number(input.themeId)],
    );
    if (!theme) {
      throw new NotFoundException({ code: 40400, message: '主题不存在，无法生成物料' });
    }
    assertShopAccess(user, theme.shopId);
    const themeName = theme.name;

    const result = await this.run(
      'AI-07',
      async () => ({
        result: {
          themeId: String(theme.id),
          themeName,
          roleCards: [
            {
              role: '港务调查员',
              background: `${themeName} 的旧案卷宗持有人，熟悉码头航线与潮汐时间。`,
              goal: '在不暴露自身秘密的前提下，找出失踪船只的真正去向。',
              secret: '曾在案发当晚出现在仓库，但并非凶手。',
            },
            {
              role: '报社记者',
              background: '追踪港口多年，手握一份尚未发表的手稿。',
              goal: '拿到关键证据并活着离开码头。',
              secret: '手稿中有一页被人撕去，撕页者就在本场。',
            },
            {
              role: '码头账房',
              background: '掌管货单与工钱，对每一箱货的去向心知肚明。',
              goal: '保住账本，同时让真正的走私者付出代价。',
              secret: '替人改过一页货单，收了钱但不知道货是什么。',
            },
          ],
          clueCards: [
            { act: '第一幕', clue: '货单上多出一箱未登记的货物。', timing: '玩家交换身份后 10 分钟投放' },
            { act: '第一幕', clue: '仓库门锁有新鲜的撬动痕迹。', timing: '第一轮自由搜证开始前投放' },
            { act: '第二幕', clue: '仓库钥匙只有两把，其中一把失踪。', timing: '第一次搜证结束后投放' },
            { act: '第三幕', clue: '潮汐表显示当晚 23:10 水位最高，可通行小船。', timing: '集中讨论陷入僵局时投放' },
          ],
          dmManual: {
            opening: `欢迎来到《${themeName}》。今晚的雾很大，港口只进不出。`,
            flow: [
              '开场 10 分钟：宣读背景与规则，确认玩家禁忌项',
              `第一轮搜证 ${Math.round(input.durationMin * 0.25)} 分钟`,
              '集中讨论 15 分钟：围绕货单与钥匙',
              `第二轮搜证 ${Math.round(input.durationMin * 0.2)} 分钟`,
              '指认与复盘 15 分钟',
            ],
            control: [
              '控制单人发言不超过 90 秒',
              '玩家卡关时用天气、汽笛、灯火推进',
              '避免直接读出秘密，用提问引导',
              '出现不适立即暂停并按安全词处理',
            ],
            qa: [
              '问：可以搜身吗？答：只能搜证物区，不得触碰其他玩家。',
              '问：我的秘密会被公开吗？答：复盘阶段可自愿公开，DM 不代读。',
              '问：能中途退出吗？答：可以，按安全词流程由场控陪同离场。',
            ],
            closing: '复盘时先让玩家自述，再补齐线索链，最后提示适龄与安全说明。',
          },
          riskNotes: [
            '避免在角色卡中直接描写血腥细节，改为间接叙述',
            '未成年人场次需替换恐怖音效并缩短惊吓段落',
            '引用真实地名与机构时需改为虚构名称',
          ],
        },
      }),
      {
        shopId: theme.shopId,
        themeId: theme.id,
        actorType: 'SHOP',
        appSource: 'STORE',
        actorId: Number(user.userId),
        input: [themeName, String(input.players), String(input.durationMin)].join(' '),
      },
    );

    const draft = result.assetNo ? await this.loadMaterial(result.assetNo) : null;
    await this.audit.write({
      shopId: theme.shopId,
      actor: user,
      action: 'AI_MATERIAL_GENERATE',
      objectType: 'theme',
      objectId: theme.id,
      after: {
        assetNo: result.assetNo ?? null,
        versionNo: draft?.versionNo ?? null,
        players: input.players,
        durationMin: input.durationMin,
      },
    });

    return {
      ...result,
      result: {
        ...(draft ?? result.result),
        requestId: result.requestId,
        model: result.model,
        promptVersion: result.promptVersion,
      },
    };
  }

  /** 主题最近一版物料草稿（抽屉重新打开时使用） */
  async latestMaterials(themeId: string, user: AuthUser) {
    const theme = await this.db.queryOne<{ id: number; shopId: number }>(
      'SELECT id, shop_id AS shopId FROM theme WHERE id = ?',
      [Number(themeId)],
    );
    if (!theme) {
      throw new NotFoundException({ code: 40400, message: '主题不存在' });
    }
    assertShopAccess(user, theme.shopId);
    const asset = await this.db.queryOne<{ assetNo: string }>(
      `SELECT asset_no AS assetNo FROM ai_asset
        WHERE capability = 'AI-07' AND theme_id = ?
        ORDER BY version_no DESC, id DESC LIMIT 1`,
      [theme.id],
    );
    return asset ? this.loadMaterial(asset.assetNo) : null;
  }

  /** 人工确认 / 驳回：默认草稿，确认后才可用于打印或开场（AC-AI-08） */
  async reviewMaterials(
    assetNo: string,
    input: {
      action: 'ADOPT' | 'DISCARD';
      itemIds?: number[];
      revised?: Array<{ id: number; content: string }>;
      note?: string;
    },
    user: AuthUser,
  ) {
    const asset = await this.db.queryOne<{
      id: number;
      shopId: number;
      themeId: number;
      status: string;
    }>(
      `SELECT id, shop_id AS shopId, theme_id AS themeId, status
         FROM ai_asset WHERE asset_no = ? AND capability = 'AI-07'`,
      [assetNo],
    );
    if (!asset) {
      throw new NotFoundException({ code: 40400, message: '物料草稿不存在或已清理' });
    }
    assertShopAccess(user, asset.shopId);
    if (!user.roles.includes(Role.SHOP_MANAGER)) {
      throw new ForbiddenException({ code: 40300, message: '仅店长可确认或驳回 AI 物料' });
    }

    const items = await this.db.query<MaterialItemRow>(
      'SELECT * FROM ai_material_item WHERE asset_id = ? ORDER BY seq_no, id',
      [asset.id],
    );
    if (!items.length) {
      throw new UnprocessableEntityException({ code: 42200, message: '该草稿没有可确认的物料条目' });
    }

    const action = input.action;
    if (action !== 'ADOPT' && action !== 'DISCARD') {
      throw new BadRequestException({ code: 40000, message: 'action 仅支持 ADOPT 或 DISCARD' });
    }
    const note = (input.note ?? '').trim();
    if (action === 'DISCARD' && !note) {
      throw new UnprocessableEntityException({ code: 42200, message: '驳回需填写原因，便于后续追溯' });
    }

    const targetIds = input.itemIds?.length
      ? new Set(input.itemIds.map(Number))
      : new Set(items.map((item) => Number(item.id)));
    const revised = new Map(
      (input.revised ?? []).map((item) => [Number(item.id), String(item.content ?? '').slice(0, 4000)]),
    );
    const nextStatus = action === 'ADOPT' ? 'ADOPTED' : 'DISCARDED';

    for (const item of items) {
      if (!targetIds.has(Number(item.id))) {
        continue;
      }
      await this.db.execute(
        `UPDATE ai_material_item
            SET status = ?, content_revised = COALESCE(?, content_revised),
                adopted_by = ?, adopted_at = ?, note = COALESCE(?, note)
          WHERE id = ?`,
        [
          nextStatus,
          revised.get(Number(item.id)) ?? null,
          Number(user.userId),
          nowLocal(),
          note || null,
          item.id,
        ],
      );
    }

    const refreshed = await this.db.query<MaterialItemRow>(
      'SELECT * FROM ai_material_item WHERE asset_id = ? ORDER BY seq_no, id',
      [asset.id],
    );
    const allAdopted =
      refreshed.length > 0 && refreshed.every((item) => item.status === 'ADOPTED');
    const assetStatus = action === 'DISCARD' ? 'DISCARDED' : allAdopted ? 'ADOPTED' : 'DRAFT';

    await this.db.execute('UPDATE ai_asset SET status = ?, adopted_by = ?, adopted_at = ? WHERE id = ?', [
      assetStatus,
      Number(user.userId),
      nowLocal(),
      asset.id,
    ]);
    await this.audit.write({
      shopId: asset.shopId,
      actor: user,
      action: action === 'ADOPT' ? 'AI_MATERIAL_ADOPT' : 'AI_MATERIAL_DISCARD',
      objectType: 'ai_asset',
      objectId: asset.id,
      reason: note || null,
      after: { assetNo, assetStatus, itemIds: [...targetIds] },
    });

    return {
      assetNo,
      status: assetStatus,
      items: refreshed.map((item) => this.mapMaterialItem(item)),
      adoptedAt: assetStatus === 'ADOPTED' ? toIso(nowLocal()) : null,
    };
  }

  async compliance(input: { themeId: string; text: string }, user: AuthUser) {
    const theme = await this.db.queryOne<{
      id: number;
      name: string;
      shopId: number;
      ageMin: number;
      description: string | null;
      ageNotice: string | null;
      filingStatus: string | null;
    }>(
      `SELECT id, name, shop_id AS shopId, age_min AS ageMin, description,
              age_notice AS ageNotice, filing_status AS filingStatus
         FROM theme WHERE id = ?`,
      [Number(input.themeId)],
    );
    if (!theme) {
      throw new NotFoundException({ code: 40400, message: '主题不存在，无法执行合规预检' });
    }
    assertShopAccess(user, theme.shopId);

    const text = [input.text ?? '', theme.description ?? '', theme.ageNotice ?? ''].join('\n');
    const rules: Array<{
      category: 'SENSITIVE' | 'COPYRIGHT';
      type: string;
      level: 'LOW' | 'MEDIUM' | 'HIGH';
      pattern: RegExp;
      suggestion: string;
    }> = [
      {
        category: 'SENSITIVE',
        type: '涉政涉黄',
        level: 'HIGH',
        pattern: /(颠覆国家|邪教|色情|裸体|嫖娼|毒品交易)/,
        suggestion: '删除相关表述，改为虚构背景与间接描写',
      },
      {
        category: 'SENSITIVE',
        type: '暴力血腥',
        level: 'HIGH',
        pattern: /(断肢|开膛|剖腹|虐杀)/,
        suggestion: '改为间接描写，避免细节展示',
      },
      {
        category: 'SENSITIVE',
        type: '恐怖惊吓',
        level: 'MEDIUM',
        pattern: /(鬼魂|诅咒|招魂|灵异)/,
        suggestion: '标注适龄提示并弱化惊吓强度',
      },
      {
        category: 'SENSITIVE',
        type: '绝对化用语',
        level: 'MEDIUM',
        pattern: /(最好玩|第一|保证成局|绝对)/,
        suggestion: '改为可验证的客观表述',
      },
      {
        category: 'COPYRIGHT',
        type: '未授权 IP',
        level: 'HIGH',
        pattern: /(哈利波特|盗墓笔记|名侦探柯南|漫威)/,
        suggestion: '移除他人 IP 名称，改为原创设定并补充授权证明',
      },
    ];

    const risks = rules
      .map((rule) => {
        const matched = text.match(rule.pattern);
        return matched
          ? { type: rule.type, level: rule.level, snippet: matched[0], suggestion: rule.suggestion }
          : null;
      })
      .filter((item): item is NonNullable<typeof item> => Boolean(item));

    const ageMin = Number(theme.ageMin);
    if (ageMin < 14) {
      risks.push({
        type: '适龄风险',
        level: 'HIGH',
        snippet: `适龄 ${ageMin}+`,
        suggestion: '主题含恐怖/惊悚元素时适龄不得低于 14 岁，请调整适龄提示',
      });
    } else if (ageMin < 16 && /(恐怖|惊悚|血腥|灵异)/.test(text)) {
      risks.push({
        type: '适龄提示',
        level: 'MEDIUM',
        snippet: `适龄 ${ageMin}+`,
        suggestion: '建议适龄提升至 16+，并在详情页显著展示提示',
      });
    }

    if (!theme.filingStatus || theme.filingStatus === 'NONE') {
      risks.push({
        type: '版权备案',
        level: 'MEDIUM',
        snippet: '未登记版权备案',
        suggestion: '上传剧本授权文件并完成备案后再提交审核',
      });
    }

    const sensitiveRisks = risks.filter((risk) => /涉政|暴力|恐怖|绝对/.test(risk.type));
    const ageRisks = risks.filter((risk) => risk.type.startsWith('适龄'));
    const copyrightRisks = risks.filter((risk) => risk.type === '未授权 IP' || risk.type === '版权备案');

    const overall = risks.some((risk) => risk.level === 'HIGH')
      ? 'REJECT'
      : risks.length
        ? 'REVIEW'
        : 'PASS';

    const checks = [
      {
        key: 'SENSITIVE',
        label: '敏感词',
        status: sensitiveRisks.some((risk) => risk.level === 'HIGH')
          ? 'REJECT'
          : sensitiveRisks.length
            ? 'WARN'
            : 'PASS',
        detail: sensitiveRisks.length
          ? sensitiveRisks.map((risk) => `${risk.type}「${risk.snippet}」`).join('；')
          : '未命中暴力、血腥、恐怖、涉政涉黄与绝对化用语',
      },
      {
        key: 'AGE',
        label: '适龄',
        status: ageRisks.some((risk) => risk.level === 'HIGH')
          ? 'REJECT'
          : ageRisks.length
            ? 'WARN'
            : 'PASS',
        detail: ageRisks.length
          ? ageRisks.map((risk) => `${risk.snippet}：${risk.suggestion}`).join('；')
          : `当前适龄 ${ageMin}+，与内容强度匹配`,
      },
      {
        key: 'COPYRIGHT',
        label: '版权提示',
        status: copyrightRisks.some((risk) => risk.level === 'HIGH') ? 'REJECT' : copyrightRisks.length ? 'WARN' : 'PASS',
        detail: copyrightRisks.length
          ? copyrightRisks.map((risk) => `${risk.type}：${risk.suggestion}`).join('；')
          : '未发现他人 IP 名称，版权备案状态正常',
      },
    ] as Array<{ key: 'SENSITIVE' | 'AGE' | 'COPYRIGHT'; label: string; status: string; detail: string }>;

    const checkedAt = toIso(nowLocal());
    const result = await this.run(
      'AI-08',
      async () => ({
        result: {
          themeId: String(theme.id),
          themeName: theme.name,
          overall,
          risks,
          checks,
          needsHumanReview: risks.length > 0,
          checkedAt,
        },
        moderation: { passed: overall !== 'REJECT', hits: risks.map((risk) => risk.type) },
      }),
      {
        shopId: theme.shopId,
        themeId: theme.id,
        actorType: 'SHOP',
        appSource: 'STORE',
        actorId: Number(user.userId),
        input: text.slice(0, 2000),
      },
    );

    await this.audit.write({
      shopId: theme.shopId,
      actor: user,
      action: 'AI_COMPLIANCE_CHECK',
      objectType: 'theme',
      objectId: theme.id,
      after: {
        assetNo: result.assetNo ?? null,
        overall,
        riskTypes: risks.map((risk) => risk.type),
      },
    });

    return {
      ...result,
      result: {
        ...result.result,
        assetNo: result.assetNo ?? null,
        requestId: result.requestId,
      },
    };
  }

  /** 合规预检记录（留痕查询，最近 N 次） */
  async complianceRecords(
    query: { shopId?: string; themeId?: string; limit?: number },
    user: AuthUser,
  ) {
    const limit = Math.min(50, Math.max(1, Number(query.limit ?? 10)));
    const filters = ["a.capability = 'AI-08'"];
    const params: unknown[] = [];

    if (query.shopId) {
      assertShopAccess(user, query.shopId);
      filters.push('a.shop_id = ?');
      params.push(Number(query.shopId));
    } else if (!user.roles.includes(Role.REGIONAL_OPS)) {
      const ids = user.shopIds.map(Number);
      filters.push(ids.length ? `a.shop_id IN (${ids.map(() => '?').join(',')})` : '1 = 0');
      params.push(...ids);
    }
    if (query.themeId) {
      filters.push('a.theme_id = ?');
      params.push(Number(query.themeId));
    }

    const rows = await this.db.query<{
      assetNo: string;
      requestId: string | null;
      themeId: number | null;
      themeName: string | null;
      resultJson: unknown;
      createdAt: string;
      operator: string | null;
    }>(
      `SELECT a.asset_no AS assetNo, a.request_id AS requestId, a.theme_id AS themeId,
              t.name AS themeName, a.result_json AS resultJson, a.created_at AS createdAt,
              ua.nickname AS operator
         FROM ai_asset a
         LEFT JOIN theme t ON t.id = a.theme_id
         LEFT JOIN ai_request_log l ON l.id = a.ai_request_id
         LEFT JOIN user_account ua ON ua.id = l.actor_id
        WHERE ${filters.join(' AND ')}
        ORDER BY a.id DESC
        LIMIT ${limit}`,
      params,
    );

    return rows.map((row) => {
      const data = this.parseJson(row.resultJson);
      const risks = Array.isArray(data.risks) ? (data.risks as Array<{ type?: string }>) : [];
      return {
        assetNo: row.assetNo,
        requestId: row.requestId,
        themeId: row.themeId ? String(row.themeId) : null,
        themeName: row.themeName,
        overall: (data.overall as string) ?? 'REVIEW',
        riskCount: risks.length,
        riskTypes: risks.map((risk) => String(risk.type ?? '')).filter(Boolean),
        checkedAt: toIso(row.createdAt),
        operator: row.operator,
      };
    });
  }

  private parseJson(value: unknown): Record<string, unknown> {
    if (!value) {
      return {};
    }
    if (typeof value === 'string') {
      try {
        return JSON.parse(value) as Record<string, unknown>;
      } catch {
        return {};
      }
    }
    return value as Record<string, unknown>;
  }

  private parseActNo(act: string): number | null {
    const match = act.match(/第([一二三四五六七八九十\d]+)幕/);
    if (!match) {
      return null;
    }
    const raw = match[1];
    if (/^\d+$/.test(raw)) {
      return Number(raw);
    }
    const map: Record<string, number> = {
      一: 1,
      二: 2,
      三: 3,
      四: 4,
      五: 5,
      六: 6,
      七: 7,
      八: 8,
      九: 9,
      十: 10,
    };
    if (raw.length === 1) {
      return map[raw] ?? null;
    }
    if (raw.length === 2 && raw[0] === '十') {
      return 10 + (map[raw[1]] ?? 0);
    }
    if (raw.length === 2 && raw[1] === '十') {
      return (map[raw[0]] ?? 0) * 10;
    }
    return null;
  }

  /** 结构化草稿 → ai_material_item 逐条记录（采用/废弃/打印的最小粒度） */
  private materialItemsOf(value: unknown): Array<{
    itemType: 'ROLE_CARD' | 'CLUE_CARD' | 'DM_MANUAL' | 'RISK_NOTE';
    actNo: number | null;
    seqNo: number;
    title: string;
    content: string;
  }> {
    const draft = (value ?? {}) as {
      roleCards?: Array<{ role?: string; background?: string; goal?: string; secret?: string }>;
      clueCards?: Array<{ act?: string; clue?: string; timing?: string }>;
      dmManual?: {
        opening?: string;
        flow?: string[];
        control?: string[];
        qa?: string[];
        closing?: string;
      };
      riskNotes?: string[];
    };
    const items: Array<{
      itemType: 'ROLE_CARD' | 'CLUE_CARD' | 'DM_MANUAL' | 'RISK_NOTE';
      actNo: number | null;
      seqNo: number;
      title: string;
      content: string;
    }> = [];
    let seq = 0;

    for (const card of draft.roleCards ?? []) {
      seq += 1;
      items.push({
        itemType: 'ROLE_CARD',
        actNo: null,
        seqNo: seq,
        title: card.role ?? `角色卡 ${seq}`,
        content: [`背景：${card.background ?? ''}`, `目标：${card.goal ?? ''}`, `秘密：${card.secret ?? ''}`].join(
          '\n',
        ),
      });
    }
    for (const card of draft.clueCards ?? []) {
      seq += 1;
      items.push({
        itemType: 'CLUE_CARD',
        actNo: this.parseActNo(card.act ?? ''),
        seqNo: seq,
        title: `${card.act ?? '线索'} · 线索卡`,
        content: `${card.clue ?? ''}\n投放时机：${card.timing ?? ''}`,
      });
    }

    const manual = draft.dmManual ?? {};
    const manualBlocks: Array<{ title: string; content: string }> = [
      { title: '开场词', content: manual.opening ?? '' },
      { title: '流程节点', content: (manual.flow ?? []).join('\n') },
      { title: '控场提示', content: (manual.control ?? []).join('\n') },
      { title: '玩家提问应答', content: (manual.qa ?? []).join('\n') },
      { title: '收尾复盘', content: manual.closing ?? '' },
    ];
    for (const block of manualBlocks) {
      if (!block.content) {
        continue;
      }
      seq += 1;
      items.push({ itemType: 'DM_MANUAL', actNo: null, seqNo: seq, title: block.title, content: block.content });
    }
    for (const note of draft.riskNotes ?? []) {
      seq += 1;
      items.push({
        itemType: 'RISK_NOTE',
        actNo: null,
        seqNo: seq,
        title: `风险提示 ${seq}`,
        content: note,
      });
    }
    return items;
  }

  private mapMaterialItem(row: MaterialItemRow) {
    return {
      id: Number(row.id),
      assetId: Number(row.asset_id),
      itemType: row.item_type,
      actNo: row.act_no === null ? null : Number(row.act_no),
      seqNo: Number(row.seq_no),
      title: row.title,
      content: row.content,
      contentRevised: row.content_revised,
      status: row.status,
      printReady: Number(row.print_ready),
    };
  }

  private async loadMaterial(assetNo: string) {
    const asset = await this.db.queryOne<AssetRow & { themeName: string | null }>(
      `SELECT a.*, t.name AS themeName, l.model AS model, l.prompt_version AS promptVersion
         FROM ai_asset a
         LEFT JOIN theme t ON t.id = a.theme_id
         LEFT JOIN ai_request_log l ON l.id = a.ai_request_id
        WHERE a.asset_no = ? AND a.capability = 'AI-07'`,
      [assetNo],
    );
    if (!asset) {
      return null;
    }
    const items = await this.db.query<MaterialItemRow>(
      'SELECT * FROM ai_material_item WHERE asset_id = ? ORDER BY seq_no, id',
      [asset.id],
    );
    const draft = this.parseJson(asset.result_json);
    return {
      assetNo: asset.asset_no,
      versionNo: Number(asset.version_no),
      themeId: asset.theme_id ? String(asset.theme_id) : '',
      themeName: asset.themeName ?? String(draft.themeName ?? ''),
      status: asset.status,
      requestId: asset.request_id ?? '',
      model: asset.model ?? 'mock',
      promptVersion: asset.promptVersion ?? '',
      createdAt: toIso(asset.created_at),
      roleCards: (draft.roleCards as unknown[]) ?? [],
      clueCards: (draft.clueCards as unknown[]) ?? [],
      dmManual: draft.dmManual ?? { opening: '', flow: [], control: [], qa: [], closing: '' },
      riskNotes: (draft.riskNotes as unknown[]) ?? [],
      items: items.map((item) => this.mapMaterialItem(item)),
    };
  }
}
