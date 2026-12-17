export type TryonEngine = 'template' | 'ai';

export interface TryonFailureInput {
  code?: number;
  statusCode?: number;
  message?: string;
}

export interface TryonFailure {
  title: string;
  detail: string;
  retryable: boolean;
  code?: number;
}

/** 重试上限：首次 + 2 次重试；第 3 次失败只保留「改用模板合成」 */
export const MAX_TRYON_RETRIES = 2;

/**
 * 失败映射：42200 有多个来源，必须按 code + message 关键字区分，
 * 不能只看 code；只有网关繁忙/超时/空图允许重试。
 */
export function mapTryonFailure(input: TryonFailureInput): TryonFailure {
  const message = String(input.message ?? '');
  const code = input.code;

  if (code === 401 || input.statusCode === 401) {
    return {
      title: '登录已过期，请重新登录后再试',
      detail: '模板概念卡不需要登录，可直接改用模板合成。',
      retryable: false,
      code,
    };
  }
  if (code === 50100) {
    return {
      title: 'AI 试装暂未开放',
      detail: '当前环境未开启 AI 概念图，可先用模板合成。',
      retryable: false,
      code,
    };
  }
  if (code === 42900) {
    return {
      title: '操作太频繁，请稍后再试',
      detail: '稍等片刻再试，或先用模板合成。',
      retryable: false,
      code,
    };
  }
  if (code === 50300) {
    return {
      title: 'AI 服务繁忙，请稍后重试',
      detail: '本次没有消耗你的试装次数，可重试或改用模板合成。',
      retryable: true,
      code,
    };
  }
  if (code === 42200) {
    if (/额度|配额/.test(message)) {
      return {
        title: '本月试装额度已用完',
        detail: '可联系门店购买加量包，或改用模板合成。',
        retryable: false,
        code,
      };
    }
    if (/未开启|已关闭|关闭/.test(message)) {
      return {
        title: '本店暂未开启 AI 试装',
        detail: '模板合成始终可用，效果同样为概念示意。',
        retryable: false,
        code,
      };
    }
    if (/敏感|拒绝/.test(message)) {
      return {
        title: '当前角色/风格暂不可生成',
        detail: '换一个角色或风格再试，也可以改用模板合成。',
        retryable: false,
        code,
      };
    }
    return {
      title: '这次没合成成功',
      detail: '可以重试，或改用模板合成。',
      retryable: true,
      code,
    };
  }
  if (/超时|timeout/i.test(message)) {
    return {
      title: '网络超时，请检查网络',
      detail: '网络恢复后可重试，或改用离线模板合成。',
      retryable: true,
      code,
    };
  }
  if (/网络|连接|request:fail|failed to fetch/i.test(message)) {
    return {
      title: '网络超时，请检查网络',
      detail: '网络恢复后可重试，或改用离线模板合成。',
      retryable: true,
      code,
    };
  }
  return {
    title: '这次没合成成功',
    detail: '可以重试，或改用模板合成。',
    retryable: true,
    code,
  };
}

export function canRetryTryon(attempt: number): boolean {
  return attempt < MAX_TRYON_RETRIES;
}
