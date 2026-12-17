import { describe, expect, it } from 'vitest';
import { MAX_TRYON_RETRIES, canRetryTryon, mapTryonFailure } from './tryon-flow';

describe('AI 试装失败映射', () => {
  it('42200 按文案区分未开启/额度/审核，不误判为可重试', () => {
    expect(mapTryonFailure({ code: 42200, message: '该主题未开启 AI 能力' }).title).toContain(
      '暂未开启',
    );
    expect(mapTryonFailure({ code: 42200, message: '本月 AI 配额已用完' }).title).toContain(
      '额度',
    );
    expect(
      mapTryonFailure({ code: 42200, message: 'AI 输入含敏感内容，已拒绝生成' }).title,
    ).toContain('暂不可生成');
    expect(mapTryonFailure({ code: 42200, message: '门店已关闭 AI 能力' }).retryable).toBe(false);
  });

  it('网关繁忙/超时允许重试，登录过期不重试', () => {
    expect(mapTryonFailure({ code: 50300, message: 'AI 服务暂时不可用' }).retryable).toBe(true);
    expect(mapTryonFailure({ message: '网络连接异常，请稍后重试' }).retryable).toBe(true);
    expect(mapTryonFailure({ message: 'request:fail' }).title).toContain('网络');
    expect(mapTryonFailure({ code: 401, message: '登录已过期' }).retryable).toBe(false);
  });

  it('重试上限为 2 次，第 3 次失败不再给重试', () => {
    expect(MAX_TRYON_RETRIES).toBe(2);
    expect(canRetryTryon(0)).toBe(true);
    expect(canRetryTryon(1)).toBe(true);
    expect(canRetryTryon(2)).toBe(false);
  });

  it('文案不出现实拍/真人照/换脸等禁止表述', () => {
    const failures = [
      mapTryonFailure({ code: 50300, message: 'AI 服务暂时不可用' }),
      mapTryonFailure({ code: 42200, message: '该主题未开启 AI 能力' }),
      mapTryonFailure({ message: '网络连接异常' }),
    ];
    for (const failure of failures) {
      const text = `${failure.title}${failure.detail}`;
      expect(text).not.toContain('实拍');
      expect(text).not.toContain('真人照');
      expect(text).not.toContain('换脸');
    }
  });
});
