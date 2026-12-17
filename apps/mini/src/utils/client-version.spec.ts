import { describe, expect, it } from 'vitest';
import { compareClientVersions, MINI_CLIENT_VERSION, parseClientVersion } from './client-version';

describe('小程序版本号（B3-3c）', () => {
  it('构建期版本号可用（测试环境回落 0.0.0）', () => {
    expect(typeof MINI_CLIENT_VERSION).toBe('string');
    expect(MINI_CLIENT_VERSION.length).toBeGreaterThan(0);
  });

  it('按 major/minor/patch 比较版本', () => {
    expect(compareClientVersions('1.3.0', '1.3.0')).toBe(0);
    expect(compareClientVersions('1.2.9', '1.3.0')).toBe(-1);
    expect(compareClientVersions('1.10.0', '1.9.9')).toBe(1);
    expect(compareClientVersions('v2', '1.99.99')).toBe(1);
    expect(compareClientVersions('abc', '1.0.0')).toBeNull();
  });

  it('版本号补零', () => {
    expect(parseClientVersion('v1.3')).toEqual([1, 3, 0]);
    expect(parseClientVersion(undefined)).toBeNull();
  });
});
