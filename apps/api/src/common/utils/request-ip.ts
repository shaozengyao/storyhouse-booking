/** 审计用客户端 IP：优先取反向代理透传的第一跳 */
export function clientIp(request: {
  ip?: string;
  headers?: Record<string, unknown>;
}): string | null {
  const forwarded = request.headers?.['x-forwarded-for'];
  const raw = Array.isArray(forwarded) ? forwarded[0] : forwarded;
  const first = raw?.split(',')[0]?.trim();
  return first || request.ip || null;
}
