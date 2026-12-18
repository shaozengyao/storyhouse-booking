import { describe, expect, it } from 'vitest';
import { buildTryonCardSvg, buildTryonShareCopy, characterMonogram } from './tryon-card';

describe('B2.6 无脸模板试装卡', () => {
  const base = {
    themeName: '雾港谜案',
    shopName: '星栖剧场·静安店',
    characterName: '沈砚',
    archetype: '港务稽查',
    costumeName: '墨绿暗纹长衫',
    sizes: 'M / L',
    rentable: true,
  };

  it('渲染角色/服装/主题与免责文案，不出现二维码图形', () => {
    const svg = buildTryonCardSvg(base);
    expect(svg).toContain('雾港谜案');
    expect(svg).toContain('沈砚');
    expect(svg).toContain('墨绿暗纹长衫');
    expect(svg).toContain('不是本场角色');
    expect(svg).toContain('这是试装示意，不是本场角色。');
    expect(svg).toContain('不采集人脸');
    expect(svg).toContain('小程序搜：戏舍');
    // 没有小程序码时不绘制任何二维码矩阵（rect 网格）
    expect(svg).not.toContain('qrcode');
    expect(svg).toContain('<svg');
  });

  it('无头像时用角色首字占位，不出现空白图框', () => {
    const svg = buildTryonCardSvg({ ...base, portraitUrl: '' });
    expect(svg).toContain('>沈</text>');
    expect(characterMonogram('')).toBe('角');
  });

  it('输入做 XML 转义，防止注入与破图', () => {
    const svg = buildTryonCardSvg({ ...base, characterName: '<script>"沈砚"' });
    expect(svg).not.toContain('<script>');
    expect(svg).toContain('&lt;script&gt;');
  });

  it('分享文案只描述角色与服装，不承诺「像你」', () => {
    const copy = buildTryonShareCopy(base);
    expect(copy).toContain('沈砚');
    expect(copy).toContain('墨绿暗纹长衫');
    expect(copy).not.toContain('像你');
  });
});
