import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { AuthService } from '../../auth/auth.service';
import { DatabaseService } from '../../database/database.service';
import { nowLocal } from '../../common/utils/datetime';

const DEMO_PLAYER_PHONE = '13900000001';
const APP_ID = 'mini';

@Injectable()
export class MiniService {
  constructor(
    private readonly authService: AuthService,
    private readonly db: DatabaseService,
  ) {}

  async login(input: { code?: string; phone?: string }) {
    const mockEnabled = (process.env.WECHAT_MOCK_ENABLED ?? 'true') !== 'false';
    if (!mockEnabled) {
      // 真实接入点：用 code 调微信 code2session，换取 openid/unionid 后再签发会话。
      throw new ServiceUnavailableException({
        code: 50100,
        message: '真实微信登录尚未接入，请设置 WECHAT_MOCK_ENABLED=true 使用占位登录',
      });
    }

    const phone = input.phone ?? DEMO_PLAYER_PHONE;
    const result = await this.authService.loginMockPlayer(phone);
    const openid = `mock_openid_${result.user.userId}`;
    const wxUserId = await this.upsertWxUser(openid, phone, result.user.name);

    const user = { ...result.user, wxUserId: String(wxUserId) };
    // 重新签发带 wxUserId 的 Token，后续下单直接归因到 wx_user。
    const token = await this.authService.signToken(user, result.expiresIn);

    return {
      ...result,
      user,
      accessToken: token,
      token,
      openid,
      wxUserId: String(wxUserId),
      unionid: null,
      mock: true,
      loginCode: input.code ?? 'mock_wx_code',
      notice: '开发期微信登录占位：openid 与 wx_user 为 mock 记录，后续用 code2session 替换',
    };
  }

  private async upsertWxUser(openid: string, phone: string, nickname: string): Promise<number> {
    const existing = await this.db.queryOne<{ id: number }>(
      `SELECT id FROM wx_user WHERE app_id = ? AND openid = ?`,
      [APP_ID, openid],
    );
    if (existing) {
      await this.db.execute(
        `UPDATE wx_user SET phone = ?, phone_bound_at = COALESCE(phone_bound_at, ?),
                nickname = COALESCE(nickname, ?), last_login_at = ?, status = 'ACTIVE'
          WHERE id = ?`,
        [phone, nowLocal(), nickname, nowLocal(), existing.id],
      );
      return Number(existing.id);
    }

    const inserted = await this.db.execute(
      `INSERT INTO wx_user (app_id, openid, phone, phone_bound_at, nickname, last_login_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [APP_ID, openid, phone, nowLocal(), nickname, nowLocal()],
    );
    return Number(inserted.insertId);
  }
}
