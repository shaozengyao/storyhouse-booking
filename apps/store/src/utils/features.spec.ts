import { describe, expect, it } from 'vitest';
import { isDemoMode } from './features';

describe('isDemoMode', () => {
  it('未配置或非 true 时默认关闭', () => {
    expect(isDemoMode(undefined)).toBe(false);
    expect(isDemoMode('')).toBe(false);
    expect(isDemoMode('false')).toBe(false);
    expect(isDemoMode('1')).toBe(false);
  });

  it('仅显式 VITE_DEMO_MODE=true 时开启', () => {
    expect(isDemoMode('true')).toBe(true);
  });
});
