import { afterEach, describe, expect, it, vi } from 'vitest';
import { downloadPng, exportSvgAsPng } from './tryon-export';

const drawImage = vi.fn();
const fillRect = vi.fn();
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

function stubDom(): void {
  vi.stubGlobal('Image', FakeImage);
  vi.stubGlobal('URL', {
    createObjectURL: vi.fn(() => 'blob:tryon'),
    revokeObjectURL: vi.fn(),
  });
  canvas = {
    width: 0,
    height: 0,
    getContext: () => ({ fillStyle: '', fillRect, drawImage }),
    toDataURL: () => 'data:image/png;base64,TRYON',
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
  drawImage.mockClear();
  fillRect.mockClear();
  click.mockClear();
  canvas = null;
});

describe('H5 试装结果导出 PNG', () => {
  it('把 SVG 画到 1080x1440 canvas 并导出 PNG', async () => {
    stubDom();
    const result = await exportSvgAsPng('<svg xmlns="http://www.w3.org/2000/svg"></svg>');

    expect(result.dataUrl.startsWith('data:image/png;base64,')).toBe(true);
    expect(result.width).toBe(1080);
    expect(result.height).toBe(1440);
    expect(canvas?.width).toBe(1080);
    expect(canvas?.height).toBe(1440);
    // 深色底 + 等比铺满整张画布
    expect(fillRect).toHaveBeenCalledWith(0, 0, 1080, 1440);
    expect(drawImage).toHaveBeenCalledWith(expect.anything(), 0, 0, 1080, 1440);
  });

  it('canvas 不可用时抛错，页面可回落 SVG 保存', async () => {
    stubDom();
    canvas!.getContext = () => null;
    await expect(exportSvgAsPng('<svg></svg>')).rejects.toThrow('canvas');
  });

  it('PNG data URL 通过 a[download] 保存', () => {
    stubDom();
    expect(downloadPng('data:image/png;base64,TRYON', 'tryon.png')).toBe(true);
    expect(click).toHaveBeenCalledTimes(1);
  });
});
