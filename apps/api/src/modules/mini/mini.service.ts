import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { AuthService } from '../../auth/auth.service';

const DEMO_PLAYER_PHONE = '13900000001';

@Injectable()
export class MiniService {
  constructor(private readonly authService: AuthService) {}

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
    return {
      ...result,
      token: result.accessToken,
      openid: `mock_openid_${result.user.userId}`,
      unionid: null,
      mock: true,
      loginCode: input.code ?? 'mock_wx_code',
      notice: '开发期微信登录占位：后续用 code2session 替换 MiniService.login 中的 mock 分支',
    };
  }
}
