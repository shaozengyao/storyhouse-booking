import { decideClientGate, isClientGateExemptPath, resolveClientPlatform } from './client-gate.policy';

const base = {
  minSupportedVersion: '1.3.0',
  readOnlyMode: true,
  whitelisted: false,
};

describe('版本门禁判定（AC-B33-08/09）', () => {
  it('未配置最低版本时门禁关闭', () => {
    const decision = decideClientGate({
      ...base,
      minSupportedVersion: '',
      platform: 'mini',
      clientVersion: '0.0.0',
      method: 'GET',
    });
    expect(decision.allowed).toBe(true);
    expect(decision.kind).toBe('DISABLED');
  });

  it('版本达标全部放行', () => {
    const decision = decideClientGate({
      ...base,
      platform: 'staff',
      clientVersion: '1.3.0',
      method: 'POST',
    });
    expect(decision.allowed).toBe(true);
    expect(decision.kind).toBe('VERSION_OK');
    expect(decision.blocked).toBe(false);
  });

  it('灰度只读：玩家端 GET 放行、写请求拦截', () => {
    const read = decideClientGate({
      ...base,
      platform: 'mini',
      clientVersion: '1.2.9',
      method: 'GET',
    });
    expect(read.allowed).toBe(true);
    expect(read.kind).toBe('READONLY_READ');
    expect(read.readOnly).toBe(true);
    expect(read.blocked).toBe(false);

    const write = decideClientGate({
      ...base,
      platform: 'mini',
      clientVersion: '1.2.9',
      method: 'POST',
    });
    expect(write.allowed).toBe(false);
    expect(write.kind).toBe('READONLY_BLOCKED');
    expect(write.readOnly).toBe(true);
  });

  it('未开只读时玩家端低版本整体拦截', () => {
    const decision = decideClientGate({
      ...base,
      readOnlyMode: false,
      platform: 'mini',
      clientVersion: '1.2.9',
      method: 'GET',
    });
    expect(decision.allowed).toBe(false);
    expect(decision.kind).toBe('VERSION_BLOCKED');
    expect(decision.blocked).toBe(true);
  });

  it('员工分包不提供只读降级：GET 也拦截', () => {
    const decision = decideClientGate({
      ...base,
      platform: 'staff',
      clientVersion: '1.2.9',
      method: 'GET',
    });
    expect(decision.allowed).toBe(false);
    expect(decision.kind).toBe('VERSION_BLOCKED');
    expect(decision.readOnly).toBe(false);
  });

  it('白名单放行且不进入只读', () => {
    const decision = decideClientGate({
      ...base,
      whitelisted: true,
      platform: 'mini',
      clientVersion: '1.2.9',
      method: 'POST',
    });
    expect(decision.allowed).toBe(true);
    expect(decision.kind).toBe('WHITELIST');
    expect(decision.readOnly).toBe(false);
  });
});

describe('客户端归属与门禁豁免', () => {
  it('优先读请求头，其次按路径推断', () => {
    expect(resolveClientPlatform('staff', '/api/mini/orders', 'api')).toBe('staff');
    expect(resolveClientPlatform(undefined, '/api/mini/staff/entry', 'api')).toBe('staff');
    expect(resolveClientPlatform(undefined, '/api/mini/orders', 'api')).toBe('mini');
    expect(resolveClientPlatform(undefined, '/api/payments/prepay', 'api')).toBe('mini');
    expect(resolveClientPlatform(undefined, '/api/store/orders', 'api')).toBeNull();
    expect(resolveClientPlatform(undefined, '/api/ops/tickets', 'api')).toBeNull();
  });

  it('版本探测、登录与支付回调豁免', () => {
    expect(isClientGateExemptPath('/api/mini/client-config', 'api')).toBe(true);
    expect(isClientGateExemptPath('/api/mini/auth/login', 'api')).toBe(true);
    expect(isClientGateExemptPath('/api/payments/callback', 'api')).toBe(true);
    expect(isClientGateExemptPath('/api/mini/orders', 'api')).toBe(false);
  });
});
