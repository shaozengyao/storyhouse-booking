import { describe, expect, it } from 'vitest';
import {
  drawThemePoster,
  posterCanvasSize,
  posterLayout,
  truncateText,
  wrapText,
  type PosterContext,
  type ThemePosterInput,
} from './theme-poster';

interface Recorder {
  ctx: PosterContext;
  texts: string[];
  get images(): number;
}

function recorder(): Recorder {
  const texts: string[] = [];
  let images = 0;
  const gradient = { addColorStop: () => undefined };
  const ctx: PosterContext = {
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    font: '',
    textAlign: 'left',
    globalAlpha: 1,
    save: () => undefined,
    restore: () => undefined,
    beginPath: () => undefined,
    closePath: () => undefined,
    moveTo: () => undefined,
    lineTo: () => undefined,
    arc: () => undefined,
    arcTo: () => undefined,
    rect: () => undefined,
    fill: () => undefined,
    stroke: () => undefined,
    fillRect: () => undefined,
    strokeRect: () => undefined,
    fillText: (text) => {
      texts.push(text);
    },
    drawImage: () => {
      images += 1;
    },
    createLinearGradient: () => gradient,
  };
  return {
    ctx,
    texts,
    get images() {
      return images;
    },
  };
}

const INPUT: ThemePosterInput = {
  shopName: '星栖剧场·静安店',
  topic: '#雾港谜案试装挑战#',
  theme: {
    name: '雾港谜案',
    typeLabel: '剧本杀',
    sellingPoint: '雾夜封港，一桩失踪案',
    tags: ['悬疑', '阵营', '机制'],
    durationMin: 120,
    minPlayers: 4,
    maxPlayers: 8,
    ageMin: 16,
    priceText: '¥168 起',
  },
};

describe('posterLayout', () => {
  it('9:16 为 540×960，导出两倍即 1080×1920', () => {
    expect(posterCanvasSize('9:16')).toEqual({ width: 540, height: 960 });
    expect(posterLayout('9:16').maxArtW).toBe(421);
    expect(posterLayout('9:16').maxArtH).toBe(470);
  });

  it('3:4 为 540×720，导出 1080×1440', () => {
    expect(posterCanvasSize('3:4')).toEqual({ width: 540, height: 720 });
  });
});

describe('文本工具', () => {
  it('按字符折行并限制行数', () => {
    expect(wrapText('一二三四五六七八九十', 4, 2)).toEqual(['一二三四', '五六七…']);
    expect(wrapText('短标题', 8, 2)).toEqual(['短标题']);
  });

  it('超长文本截断加省略号', () => {
    expect(truncateText('雾夜封港，一桩失踪案', 5)).toBe('雾夜封港…');
    expect(truncateText('短句', 5)).toBe('短句');
  });
});

describe('drawThemePoster', () => {
  it('主题版包含品牌、剧名、卖点、标签、事实、价格、门店、话题与免责', () => {
    const rec = recorder();
    const image = { src: 'data:image/webp;base64,AAAA', width: 1080, height: 1440 };
    drawThemePoster(
      rec.ctx,
      INPUT,
      { background: image, foreground: image, stills: [image, image, image] },
      '9:16',
    );
    const text = rec.texts.join('\n');
    expect(text).toContain('戏舍 · STORYHOUSE');
    expect(text).toContain('雾港谜案');
    expect(text).toContain('雾夜封港，一桩失踪案');
    expect(text).toContain('悬疑');
    expect(text).toContain('120 分钟 · 4–8 人 · 16+');
    expect(text).toContain('¥168 起');
    expect(text).toContain('星栖剧场·静安店');
    expect(text).toContain('#雾港谜案试装挑战#');
    expect(text).toContain('本场剧照');
    expect(text).toContain('画面为氛围示意，现场以门店实际服装为准');
    expect(text).toContain('微信小程序搜「戏舍」');
    // 无真实小程序码：不出现二维码/扫码
    expect(text).not.toContain('二维码');
    expect(text).not.toContain('扫码');
    // 背景 + 前景 + 3 张剧照
    expect(rec.images).toBe(5);
  });

  it('角色版主标题为“我在《X》演 Y”，不显示价格', () => {
    const rec = recorder();
    drawThemePoster(
      rec.ctx,
      {
        ...INPUT,
        character: {
          name: '阿蘅',
          archetype: '码头歌女',
          costumeName: '月白绣兰旗袍',
          sizes: 'S / M / L',
          difficulty: 5,
          fitTags: ['情感', '沉浸', '演绎'],
        },
      },
      { background: null, foreground: null },
      '3:4',
    );
    const text = rec.texts.join('\n');
    expect(text).toContain('我在《雾港谜案》');
    expect(text).toContain('演 阿蘅');
    expect(text).toContain('码头歌女 · 月白绣兰旗袍');
    expect(text).toContain('扮演难度 5/5 · 尺码 S / M / L');
    expect(text).not.toContain('¥168');
    expect(text).toContain('角色概念卡；场景与服装以门店实际为准');
  });

  it('无图时用渐变与文字占位，不出现空白画布', () => {
    const rec = recorder();
    drawThemePoster(rec.ctx, INPUT, { background: null, foreground: null }, '9:16');
    expect(rec.texts).toContain('雾港谜案');
    expect(rec.images).toBe(0);
  });
});
