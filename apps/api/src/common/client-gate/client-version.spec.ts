import { compareClientVersions, isClientVersionBelow, normalizeClientVersion } from './client-version';

describe('客户端版本比较（B3-3c）', () => {
  it('按 major/minor/patch 数值比较', () => {
    expect(compareClientVersions('1.3.0', '1.3.0')).toBe(0);
    expect(compareClientVersions('1.2.9', '1.3.0')).toBe(-1);
    expect(compareClientVersions('1.10.0', '1.9.9')).toBe(1);
    expect(compareClientVersions('v2', '1.99.99')).toBe(1);
  });

  it('缺失/非法版本按 0.0.0 处理', () => {
    expect(normalizeClientVersion(undefined)).toBe('0.0.0');
    expect(normalizeClientVersion('abc')).toBe('0.0.0');
    expect(normalizeClientVersion('v1.3')).toBe('1.3.0');
    expect(isClientVersionBelow(undefined, '1.3.0')).toBe(true);
    expect(isClientVersionBelow('1.3', '1.3.0')).toBe(false);
  });

  it('非法最低版本不误判', () => {
    expect(isClientVersionBelow('1.0.0', 'not-a-version')).toBe(false);
  });
});
