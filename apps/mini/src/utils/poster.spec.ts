import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildPosterSvg } from './poster';
import { downloadPng, exportSvgAsPng } from './tryon-export';

const click = vi.fn();
let canvas: {
  width: number;
  height: number;
  getContext: () => unknown;
  toDataURL: () => string;
} | null = null;

class FakeImage {
  onload: (() => void) | null = null;

  onerror: (() => void) | null = null;

  set src(_value: string) {
    queueMicrotask(() => this.onload?.());
  }
}

const PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

function stubDom(): void {
  vi.stubGlobal('Image', FakeImage);
  vi.stubGlobal('URL', {
    createObjectURL: vi.fn(() => 'blob:share-poster'),
    revokeObjectURL: vi.fn(),
  });
  canvas = {
    width: 0,
    height: 0,
    getContext: () => ({ fillStyle: '', fillRect: vi.fn(), drawImage: vi.fn() }),
    toDataURL: () => `data:image/png;base64,${PNG_BASE64}`,
  };
  vi.stubGlobal('document', {
    createElement: (tag: string) =>
      tag === 'canvas'
        ? canvas
        : { href: '', download: '', click },
    body: { appendChild: vi.fn(), removeChild: vi.fn() },
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
  click.mockClear();
  canvas = null;
});

const POSTER = {
  title: '雾港谜案',
  copy: '周五 19:30 还差 2 人，一起开场',
  shareNo: 'SH20261218AB12',
  footer: '小程序搜：戏舍',
  shopName: '星栖剧场·静安店',
  whenText: '12月18日 19:30 · 雾港厅',
  needText: '还差 2 人成局',
};

describe('邀请同场海报', () => {
  it('海报含场次与邀请文案，无真实码时不画二维码', () => {
    const svg = buildPosterSvg(POSTER);
    expect(svg).toContain('雾港谜案');
    expect(svg).toContain('还差 2 人成局');
    expect(svg).toContain('分享编号 SH20261218AB12');
    expect(svg).toContain('小程序搜：戏舍');
    // Q-14：没有真实小程序码，不绘制二维码矩阵或扫码话术
    expect(svg).not.toContain('二维码');
    expect(svg).not.toContain('扫码');
  });

  it('H5 保存走 canvas 导出 PNG，文件头为 PNG 魔数且文件名以 .png 结尾', async () => {
    stubDom();
    const svg = buildPosterSvg(POSTER);
    const png = await exportSvgAsPng(svg);
    expect(png.dataUrl.startsWith('data:image/png;base64,')).toBe(true);
    // 解码 base64 校验真实文件头：0x89 'P' 'N' 'G'
    const bytes = atob(png.dataUrl.split(',')[1] ?? '');
    expect(bytes.slice(0, 4)).toBe('\x89PNG');

    const filename = `storyhouse-${POSTER.shareNo}.png`;
    expect(downloadPng(png.dataUrl, filename)).toBe(true);
    expect(click).toHaveBeenCalledTimes(1);
  });
});
