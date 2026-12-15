import { Injectable, ServiceUnavailableException, UnprocessableEntityException } from '@nestjs/common';
import { DatabaseService } from '../../database/database.service';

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
}

const CAPABILITIES = ['AI-01', 'AI-03', 'AI-07', 'AI-08'] as const;
export type AiCapability = (typeof CAPABILITIES)[number];

@Injectable()
export class AiService {
  constructor(private readonly db: DatabaseService) {}

  private get provider(): string {
    return process.env.AI_PROVIDER ?? 'mock';
  }

  private get model(): string {
    return process.env.AI_MODEL ?? 'gpt-4o-mini';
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

  featureFlags() {
    return {
      provider: this.provider,
      mock: this.provider === 'mock',
      model: this.model,
      imageModel: process.env.AI_IMAGE_MODEL || this.model,
      capabilities: this.flags(),
      // V2.0 口径：未上线能力不展示入口
      entries: {
        tryon: this.flags()['AI-01'],
        shareCard: this.flags()['AI-03'],
        materials: this.flags()['AI-07'],
        compliance: this.flags()['AI-08'],
      },
    };
  }

  async run<T>(
    capability: AiCapability,
    factory: () => Promise<{ result: T; moderation?: AiModeration; images?: number }>,
    context: AiContext = {},
  ): Promise<AiResult<T>> {
    if (!this.flags()[capability]) {
      throw new ServiceUnavailableException({
        code: 50100,
        message: `${capability} 当前未开启，请检查 AI_FEATURE_FLAGS`,
      });
    }

    if (this.provider !== 'mock') {
      // 真实模型适配器接口已预留：AI_PROVIDER=openai-compatible 时在此调用网关。
      // V2.0 骨架阶段不接真实模型，避免误产生费用与内容风险。
      throw new ServiceUnavailableException({
        code: 50100,
        message: 'AI_PROVIDER 非 mock 时需先配置模型网关适配器，V2.0 骨架暂未启用真实调用',
      });
    }

    const startedAt = Date.now();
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

    const output = await factory();
    const latencyMs = Date.now() - startedAt;
    const result: AiResult<T> = {
      requestId: `ai_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      capability,
      status: 'SUCCEEDED',
      result: output.result,
      moderation: output.moderation ?? { passed: true, hits: [] },
      usage: {
        inputTokens: 480,
        outputTokens: capability === 'AI-07' ? 1600 : 180,
        images: output.images ?? 0,
        latencyMs,
      },
      cost: capability === 'AI-01' || capability === 'AI-03' ? 28 : 6,
      provider: 'mock',
      model: this.model,
      promptVersion: `v2.0-${capability.toLowerCase()}-mock`,
    };
    await this.persist(capability, result, context);
    return result;
  }

  /** AI 请求日志 + 生成物入库；失败不影响业务返回（与 AI 降级原则一致）。 */
  private async persist<T>(capability: AiCapability, result: AiResult<T>, context: AiContext): Promise<void> {
    if (!this.db.enabled) {
      return;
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
          context.wxUserId ?? null,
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
        for (let index = 0; index < images.length; index += 1) {
          const image = images[index];
          await this.db.execute(
            `INSERT INTO ai_asset
               (asset_no, ai_request_id, request_id, capability, shop_id, theme_id,
                owner_type, owner_wx_user_id, asset_type, asset_role, url, mime, width, height,
                schema_version, moderation_status, status, expire_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'IMAGE', 'OUTPUT', ?, 'image/svg+xml', ?, ?, ?, 'PASS', 'DRAFT',
                     DATE_ADD(NOW(), INTERVAL 7 DAY))`,
            [
              `asset_${result.requestId}_${index + 1}`.slice(0, 32),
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
        }
      }
    } catch {
      // 日志/生成物入库失败不影响 AI 结果返回
    }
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

  mockImage(title: string, subtitle: string, width: number, height: number, accent = '#3FD1B4'): string {
    const safeTitle = this.escapeXml(title);
    const safeSubtitle = this.escapeXml(subtitle);
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
  <defs>
    <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#0A0E10"/><stop offset="0.55" stop-color="#111A1C"/><stop offset="1" stop-color="#1B2622"/>
    </linearGradient>
    <radialGradient id="glow" cx="0.7" cy="0.15" r="0.8">
      <stop offset="0" stop-color="${accent}" stop-opacity="0.35"/><stop offset="1" stop-color="${accent}" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="100%" height="100%" fill="url(#g)"/>
  <rect width="100%" height="100%" fill="url(#glow)"/>
  <rect x="24" y="24" width="${width - 48}" height="${height - 48}" fill="none" stroke="${accent}" stroke-opacity="0.35"/>
  <text x="50%" y="46%" text-anchor="middle" fill="#E8F0ED" font-family="serif" font-size="${Math.round(width / 16)}">${safeTitle}</text>
  <text x="50%" y="54%" text-anchor="middle" fill="#94A29D" font-family="sans-serif" font-size="${Math.round(width / 32)}">${safeSubtitle}</text>
  <text x="${width - 40}" y="${height - 40}" text-anchor="end" fill="#D9B678" font-family="sans-serif" font-size="${Math.round(width / 40)}">AI 生成 · MOCK</text>
</svg>`;
    return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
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
  <text x="${width - 40}" y="${height - 40}" text-anchor="end" fill="#D9B678" font-family="sans-serif" font-size="${Math.round(width / 42)}">AI 生成 · MOCK</text>
</svg>`;
    return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  }

  private escapeXml(value: string): string {
    return value
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  async tryon(input: { themeId: string; role?: string; style?: string; authorized: boolean }) {
    if (!input.authorized) {
      throw new UnprocessableEntityException({
        code: 42200,
        message: '请先勾选“同意使用我的照片生成本次图像”，未授权不影响正常下单',
      });
    }
    const theme = await this.db.queryOne<{ name: string }>('SELECT name FROM theme WHERE id = ?', [
      Number(input.themeId),
    ]);
    const themeName = theme?.name ?? '本场主题';
    const role = input.role?.trim() || '主角';
    const style = input.style?.trim() || '电影感';

    return this.run(
      'AI-01',
      async () => ({
        result: {
          images: [
            {
              url: this.mockImage(themeName, `${role} · ${style}`, 1080, 1440),
              width: 1080,
              height: 1440,
              watermark: 'AI 生成',
            },
            {
              url: this.mockImage(themeName, `${role} · ${style} · 备选`, 1080, 1440, '#D9B678'),
              width: 1080,
              height: 1440,
              watermark: 'AI 生成',
            },
          ],
          roleName: role,
          style,
        },
        images: 2,
      }),
      { themeId: Number(input.themeId), actorType: 'PLAYER', appSource: 'MINI' },
    );
  }

  async shareCard(input: { slotId: string; seatsNeeded?: number; nickname?: string }) {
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
    const copy =
      need > 0
        ? `${slot.themeName} · ${dateText} · ${slot.roomName}，还差 ${need} 人成局，一起来？`
        : `${slot.themeName} · ${dateText} · ${slot.roomName}，已成局，等你入场。`;
    const shareId = `share_${slot.id}_${Date.now().toString(36)}`.slice(0, 24);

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
      },
    );

    // 分享实例落库，供归因与打开统计（share_visit 由分享入口后续接入）。
    try {
      await this.db.execute(
        `INSERT INTO share_link
           (share_no, slot_id, shop_id, theme_id, share_type, card_template, card_title, card_copy,
            ai_generated, image_url, status, expire_at)
         VALUES (?, ?, ?, ?, 'FRIEND', 'slot_5x4', ?, ?, 1, NULL, 'ACTIVE',
                 DATE_ADD(NOW(), INTERVAL 7 DAY))`,
        [shareId, slot.id, slot.shopId, slot.themeId, title, copy],
      );
    } catch {
      // 分享链接入库失败不阻断分享卡返回
    }

    return {
      ...result,
      result: {
        ...result.result,
        shareNo: shareId,
        shareUrl: `/pages/slots/index?slotId=${slot.id}&shareNo=${shareId}`,
      },
    };
  }

  async materials(input: { themeId: string; players: number; durationMin: number }) {
    const theme = await this.db.queryOne<{ name: string }>('SELECT name FROM theme WHERE id = ?', [
      Number(input.themeId),
    ]);
    const themeName = theme?.name ?? '未命名主题';
    return this.run('AI-07', async () => ({
      result: {
        roleCards: [
          {
            role: '港务调查员',
            background: `${themeName} 的旧案卷宗持有人，熟悉码头航线。`,
            goal: '在不暴露自身秘密的前提下找出失踪船只的去向。',
            secret: '曾在案发当晚出现在仓库，但并非凶手。',
          },
          {
            role: '报社记者',
            background: '追踪港口多年，手握一份未发表的手稿。',
            goal: '拿到关键证据并活着离开。',
            secret: '手稿中有一页被撕去。',
          },
        ],
        clueCards: [
          { act: '第一幕', clue: '货单上多出一箱未登记的货物。', timing: '玩家交换身份后 10 分钟投放' },
          { act: '第二幕', clue: '仓库钥匙只有两把，其中一把失踪。', timing: '第一次搜证结束后投放' },
        ],
        dmManual: {
          opening: `欢迎来到《${themeName}》。今晚的雾很大，港口只进不出。`,
          flow: [`开场 10 分钟`, `第一轮搜证 ${Math.round(input.durationMin * 0.3)} 分钟`, `集中讨论`, `收尾复盘`],
          control: ['控制单人发言不超过 90 秒', '玩家卡关时用天气/汽笛推进', '避免直接读出秘密'],
        },
      },
    }));
  }

  async compliance(input: { themeId: string; text: string }) {
    const text = input.text ?? '';
    const rules: Array<{ type: string; level: 'LOW' | 'MEDIUM' | 'HIGH'; pattern: RegExp; suggestion: string }> = [
      { type: '暴力血腥', level: 'HIGH', pattern: /(断肢|开膛|剖腹|虐杀)/, suggestion: '改为间接描写，避免细节展示' },
      { type: '恐怖惊吓', level: 'MEDIUM', pattern: /(鬼魂|诅咒|招魂)/, suggestion: '标注适龄提示并弱化惊吓强度' },
      { type: '绝对化用语', level: 'MEDIUM', pattern: /(最好玩|第一|保证成局|绝对)/, suggestion: '改为可验证的客观表述' },
      { type: '未授权 IP', level: 'HIGH', pattern: /(哈利波特|盗墓笔记|名侦探柯南)/, suggestion: '移除他人 IP 名称，改为原创设定' },
    ];
    const risks = rules
      .map((rule) => {
        const matched = text.match(rule.pattern);
        return matched
          ? { type: rule.type, level: rule.level, snippet: matched[0], suggestion: rule.suggestion }
          : null;
      })
      .filter((item): item is NonNullable<typeof item> => Boolean(item));
    const overall = risks.some((risk) => risk.level === 'HIGH')
      ? 'REJECT'
      : risks.length
        ? 'REVIEW'
        : 'PASS';

    return this.run('AI-08', async () => ({
      result: { overall, risks, needsHumanReview: risks.length > 0 },
      moderation: { passed: overall !== 'REJECT', hits: risks.map((risk) => risk.type) },
    }));
  }
}
