/**
 * 玩家端主题分享海报（9:16 主推，3:4 备用）。
 * 规格：next-increment-spec §4.2
 * - 背景封面 + 前景 3:4 完整图（aspectFit，不裁脸）；
 * - 不含二维码 / 条形码 / “扫码”字样（当前无真实小程序码）；
 * - 只用现有主题数据与媒体资产本地合成，不新增接口、不写 share_link。
 */

export type PosterRatio = '3:4' | '9:16';

export interface PosterImage {
  src: string;
  width: number;
  height: number;
}

export interface ThemePosterAssets {
  background: PosterImage | null;
  foreground: PosterImage | null;
  /** 主题版底部剧照条，最多 3 张；角色版不渲染 */
  stills?: (PosterImage | null)[];
}

export interface ThemePosterCharacter {
  name: string;
  archetype: string;
  costumeName?: string;
  sizes?: string;
  difficulty?: number;
  fitTags?: string[];
}

export interface ThemePosterThemeInfo {
  name: string;
  typeLabel: string;
  sellingPoint: string;
  tags: string[];
  durationMin: number;
  minPlayers: number;
  maxPlayers: number;
  ageMin: number;
  priceText: string;
}

export interface ThemePosterInput {
  shopName: string;
  topic: string;
  theme: ThemePosterThemeInfo;
  /** 有角色时出角色版：我在《X》演 Y */
  character?: ThemePosterCharacter;
}

/** 兼容 uni CanvasContext 与浏览器 CanvasRenderingContext2D 的最小绘制接口 */
export interface PosterContext {
  fillStyle: unknown;
  strokeStyle: unknown;
  lineWidth: number;
  font: string;
  textAlign: 'left' | 'center' | 'right';
  globalAlpha: number;
  save(): void;
  restore(): void;
  beginPath(): void;
  closePath(): void;
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  arc(x: number, y: number, radius: number, start: number, end: number): void;
  arcTo?(x1: number, y1: number, x2: number, y2: number, radius: number): void;
  rect(x: number, y: number, width: number, height: number): void;
  fill(): void;
  stroke(): void;
  fillRect(x: number, y: number, width: number, height: number): void;
  strokeRect(x: number, y: number, width: number, height: number): void;
  fillText(text: string, x: number, y: number, maxWidth?: number): void;
  drawImage(
    image: string,
    dx: number,
    dy: number,
    dWidth: number,
    dHeight: number,
    sx?: number,
    sy?: number,
    sWidth?: number,
    sHeight?: number,
  ): void;
  createLinearGradient?(x0: number, y0: number, x1: number, y1: number): { addColorStop(stop: number, color: string): void };
}

const COLOR = {
  bg: '#080C0E',
  ink: '#E8F0ED',
  ink2: '#AEBDB7',
  muted: '#7B8984',
  faint: '#5E6B66',
  brand: '#3FD1B4',
  gold: '#D9B678',
  line: '#1F2A2C',
};

const SERIF = '"Noto Serif CJK SC", "Songti SC", serif';
const SANS = '"PingFang SC", "Noto Sans CJK SC", sans-serif';
const WIDTH = 540;

export interface PosterLayout {
  width: number;
  height: number;
  artY: number;
  maxArtW: number;
  maxArtH: number;
  gap: number;
  bottomPad: number;
  titleSize: number;
  subtitleSize: number;
  priceSize: number;
}

/** 画布逻辑尺寸（导出 2 倍：9:16 → 1080×1920，3:4 → 1080×1440） */
export function posterLayout(ratio: PosterRatio): PosterLayout {
  if (ratio === '3:4') {
    return {
      width: WIDTH,
      height: 720,
      artY: 58,
      maxArtW: 356,
      maxArtH: 300,
      gap: 26,
      bottomPad: 14,
      titleSize: 38,
      subtitleSize: 13,
      priceSize: 16,
    };
  }
  return {
    width: WIDTH,
    height: 960,
    artY: 92,
    maxArtW: 421,
    maxArtH: 470,
    gap: 34,
    bottomPad: 22,
    titleSize: 46,
    subtitleSize: 14,
    priceSize: 18,
  };
}

export function truncateText(text: string, maxChars: number): string {
  const value = String(text ?? '');
  return value.length > maxChars ? `${value.slice(0, Math.max(1, maxChars - 1))}…` : value;
}

/** 按字符数折行（不依赖字体度量，保证小程序与 H5 一致） */
export function wrapText(text: string, maxChars: number, maxLines = 2): string[] {
  const value = String(text ?? '').trim();
  if (!value) return [];
  const lines: string[] = [];
  let rest = value;
  while (rest.length > maxChars && lines.length < maxLines) {
    lines.push(rest.slice(0, maxChars));
    rest = rest.slice(maxChars);
  }
  if (rest && lines.length < maxLines) {
    lines.push(rest);
  } else if (rest) {
    const last = lines[lines.length - 1] ?? '';
    lines[lines.length - 1] = `${last.slice(0, Math.max(1, maxChars - 1))}…`;
  }
  return lines;
}

function paint(ctx: PosterContext, color: string): void {
  ctx.fillStyle = color;
}

function stroke(ctx: PosterContext, color: string, width = 1): void {
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
}

function fillRoundRect(
  ctx: PosterContext,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
  fill: string,
  border?: string,
): void {
  const r = Math.min(radius, width / 2, height / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + width - r, y);
  if (ctx.arcTo) {
    ctx.arcTo(x + width, y, x + width, y + r, r);
    ctx.lineTo(x + width, y + height - r);
    ctx.arcTo(x + width, y + height, x + width - r, y + height, r);
    ctx.lineTo(x + r, y + height);
    ctx.arcTo(x, y + height, x, y + height - r, r);
    ctx.lineTo(x, y + r);
    ctx.arcTo(x, y, x + r, y, r);
  } else {
    ctx.lineTo(x + width, y);
    ctx.lineTo(x + width, y + height);
    ctx.lineTo(x, y + height);
    ctx.lineTo(x, y);
  }
  ctx.closePath();
  paint(ctx, fill);
  ctx.fill();
  if (border) {
    stroke(ctx, border);
    ctx.stroke();
  }
}

/** 背景：封面低透明度铺底 + 深色遮罩，营造虚化氛围（避免多图 9 参裁切在 H5 的时序问题） */
function drawBackground(ctx: PosterContext, image: PosterImage | null, width: number, height: number): void {
  if (image && image.width > 0 && image.height > 0) {
    ctx.globalAlpha = 0.18;
    ctx.drawImage(image.src, 0, 0, width, height);
    ctx.globalAlpha = 1;
  } else {
    const gradient = ctx.createLinearGradient?.(0, 0, width, height);
    if (gradient) {
      gradient.addColorStop(0, '#132420');
      gradient.addColorStop(0.6, '#0B1315');
      gradient.addColorStop(1, '#191510');
      ctx.fillStyle = gradient;
    } else {
      paint(ctx, '#101A1C');
    }
    ctx.fillRect(0, 0, width, height);
  }
  paint(ctx, 'rgba(8, 12, 14, 0.62)');
  ctx.fillRect(0, 0, width, height);
  const bottom = ctx.createLinearGradient?.(0, height * 0.55, 0, height);
  if (bottom) {
    bottom.addColorStop(0, 'rgba(8, 12, 14, 0)');
    bottom.addColorStop(1, 'rgba(8, 12, 14, 0.9)');
    ctx.fillStyle = bottom;
  } else {
    paint(ctx, 'rgba(8, 12, 14, 0.72)');
  }
  ctx.fillRect(0, Math.round(height * 0.55), width, Math.round(height * 0.45));
}

/** 前景图：按原始比例完整显示（不裁脸），最大宽高受版式约束 */
interface ArtRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

function artRect(image: PosterImage | null, layout: PosterLayout): ArtRect {
  let w = layout.maxArtW;
  let h = Math.round((layout.maxArtW * 3) / 4);
  if (image && image.width > 0 && image.height > 0) {
    const scale = Math.min(layout.maxArtW / image.width, layout.maxArtH / image.height);
    w = Math.round(image.width * scale);
    h = Math.round(image.height * scale);
  }
  return { x: Math.round((layout.width - w) / 2), y: layout.artY, w, h };
}

function drawArt(
  ctx: PosterContext,
  image: PosterImage | null,
  rect: ArtRect,
  fallbackText: string,
): void {
  if (image && image.width > 0 && image.height > 0) {
    ctx.drawImage(image.src, rect.x, rect.y, rect.w, rect.h);
    stroke(ctx, 'rgba(232, 240, 237, 0.22)');
    ctx.strokeRect(rect.x, rect.y, rect.w, rect.h);
    return;
  }
  fillRoundRect(ctx, rect.x, rect.y, rect.w, rect.h, 12, '#0D1517', COLOR.line);
  ctx.font = `600 ${Math.round(rect.h * 0.16)}px ${SERIF}`;
  paint(ctx, COLOR.gold);
  ctx.textAlign = 'center';
  ctx.fillText(fallbackText.slice(0, 4) || '戏舍', rect.x + rect.w / 2, rect.y + rect.h / 2);
  ctx.textAlign = 'left';
}

function drawTag(ctx: PosterContext, x: number, y: number, text: string): number {
  ctx.font = `500 11px ${SANS}`;
  const width = Math.max(34, text.length * 11 + 16);
  fillRoundRect(ctx, x, y, width, 21, 10.5, 'rgba(63, 209, 180, 0.1)', 'rgba(63, 209, 180, 0.42)');
  paint(ctx, COLOR.brand);
  ctx.textAlign = 'center';
  ctx.fillText(text, x + width / 2, y + 15);
  ctx.textAlign = 'left';
  return width;
}

function titleLines(input: ThemePosterInput, layout: PosterLayout): string[] {
  const { theme, character } = input;
  if (character) {
    return [
      truncateText(`我在《${theme.name}》`, 11),
      truncateText(`演 ${character.name}`, 11),
    ];
  }
  return wrapText(theme.name, layout.titleSize >= 46 ? 9 : 10, 2);
}

function subtitleText(input: ThemePosterInput): string {
  const { theme, character } = input;
  if (!character) return truncateText(theme.sellingPoint || theme.name, 24);
  return truncateText(
    [character.archetype, character.costumeName].filter(Boolean).join(' · '),
    24,
  );
}

function tagList(input: ThemePosterInput): string[] {
  if (input.character?.fitTags?.length) return input.character.fitTags.slice(0, 3);
  return input.theme.tags.slice(0, 3);
}

function factsText(input: ThemePosterInput): string {
  const { theme, character } = input;
  if (character) {
    const difficulty = Number(character.difficulty ?? 0);
    return [
      difficulty > 0 ? `扮演难度 ${difficulty}/5` : '',
      character.sizes ? `尺码 ${character.sizes}` : '',
    ]
      .filter(Boolean)
      .join(' · ');
  }
  return `${theme.durationMin} 分钟 · ${theme.minPlayers}–${theme.maxPlayers} 人 · ${theme.ageMin}+`;
}

function disclaimerText(input: ThemePosterInput): string {
  return input.character
    ? '角色概念卡；场景与服装以门店实际为准'
    : '画面为氛围示意，现场以门店实际服装为准';
}

function drawStill(
  ctx: PosterContext,
  image: PosterImage | null,
  x: number,
  y: number,
  width: number,
  height: number,
  index: number,
): void {
  if (image && image.width > 0 && image.height > 0) {
    ctx.drawImage(image.src, x, y, width, height);
    stroke(ctx, 'rgba(232, 240, 237, 0.14)');
    ctx.strokeRect(x, y, width, height);
    return;
  }
  fillRoundRect(ctx, x, y, width, height, 4, '#0E1719', COLOR.line);
  ctx.font = `10px ${SANS}`;
  paint(ctx, COLOR.faint);
  ctx.textAlign = 'center';
  ctx.fillText(`剧照 ${index + 1}`, x + width / 2, y + height / 2 + 3);
  ctx.textAlign = 'left';
}

/** 绘制整张海报；调用方负责加载图片并执行 ctx.draw */
export function drawThemePoster(
  ctx: PosterContext,
  input: ThemePosterInput,
  assets: ThemePosterAssets,
  ratio: PosterRatio,
): void {
  const layout = posterLayout(ratio);
  const { width, height } = layout;

  paint(ctx, COLOR.bg);
  ctx.fillRect(0, 0, width, height);
  drawBackground(ctx, assets.background, width, height);

  const art = artRect(assets.foreground, layout);
  drawArt(ctx, assets.foreground, art, input.character?.name ?? input.theme.name);

  const brandY = layout.artY - (ratio === '3:4' ? 20 : 32);
  ctx.font = `600 12px ${SANS}`;
  paint(ctx, COLOR.gold);
  ctx.fillText('戏舍 · STORYHOUSE', 36, brandY);

  ctx.textAlign = 'right';
  ctx.font = `10px ${SANS}`;
  paint(ctx, COLOR.ink2);
  ctx.fillText(input.theme.typeLabel, width - 36, brandY);
  ctx.textAlign = 'left';

  const lines = titleLines(input, layout);
  const lineStep = Math.round(layout.titleSize * 1.12);
  const showPrice = !input.character && Boolean(input.theme.priceText);
  const priceRowH = showPrice ? 36 : 26;
  const stills = input.character ? [] : (assets.stills ?? []).slice(0, 3);
  const stillW = ratio === '3:4' ? 140 : 150;
  const stillH = ratio === '3:4' ? 70 : 84;
  const stillGap = 12;
  const stillBlockH = stills.length ? stillH + 28 : 0;
  const contentH =
    lines.length * lineStep + 34 + 38 + 30 + stillBlockH + priceRowH + 32 + 28 + 30;
  let cursor = art.y + art.h + layout.gap;
  const available = height - layout.bottomPad - cursor;
  if (available > contentH) {
    // 图较扁时把文字块居中下移，避免大片空白
    cursor += Math.round((available - contentH) * 0.45);
  }
  cursor = Math.max(cursor, art.y + art.h + 16);

  ctx.font = `600 ${layout.titleSize}px ${SERIF}`;
  paint(ctx, COLOR.ink);
  lines.forEach((line, index) => {
    ctx.fillText(line, 36, cursor + layout.titleSize + index * lineStep);
  });
  cursor += lines.length * lineStep;

  ctx.font = `500 ${layout.subtitleSize}px ${SANS}`;
  paint(ctx, COLOR.gold);
  ctx.fillText(subtitleText(input), 36, cursor + 17);
  cursor += 34;

  let tagX = 36;
  for (const tag of tagList(input)) {
    tagX += drawTag(ctx, tagX, cursor + 2, tag) + 8;
  }
  cursor += 38;

  ctx.font = `10px ${SANS}`;
  paint(ctx, COLOR.ink2);
  ctx.fillText(factsText(input), 36, cursor + 12);
  cursor += 30;

  if (stills.length) {
    ctx.font = `10px ${SANS}`;
    paint(ctx, COLOR.faint);
    ctx.fillText('本场剧照', 36, cursor + 10);
    cursor += 20;
    const totalW = stillW * 3 + stillGap * 2;
    const startX = Math.round((width - totalW) / 2);
    for (let index = 0; index < 3; index += 1) {
      drawStill(
        ctx,
        stills[index] ?? null,
        startX + index * (stillW + stillGap),
        cursor,
        stillW,
        stillH,
        index,
      );
    }
    cursor += stillH + 8;
  }

  const priceBaseline = cursor + layout.priceSize;
  if (showPrice) {
    ctx.font = `600 ${layout.priceSize}px ${SANS}`;
    paint(ctx, COLOR.gold);
    ctx.fillText(input.theme.priceText, 36, priceBaseline);
  }
  ctx.textAlign = 'right';
  ctx.font = `600 13px ${SANS}`;
  paint(ctx, COLOR.ink);
  ctx.fillText(truncateText(input.shopName || '戏舍门店', 12), width - 36, priceBaseline);
  ctx.textAlign = 'left';
  cursor += priceRowH;

  ctx.font = `600 12px ${SANS}`;
  paint(ctx, COLOR.brand);
  ctx.fillText(truncateText(input.topic, 20), 36, cursor + 27);
  cursor += 32;

  ctx.font = `9px ${SANS}`;
  paint(ctx, COLOR.faint);
  ctx.fillText(truncateText(disclaimerText(input), 34), 36, cursor + 11);
  cursor += 28;

  ctx.textAlign = 'right';
  ctx.font = `10px ${SANS}`;
  paint(ctx, COLOR.muted);
  ctx.fillText('微信小程序搜「戏舍」', width - 36, Math.min(height - 10, cursor + 12));
  ctx.textAlign = 'left';
}

/** 画布逻辑尺寸（导出 2 倍为 1080 宽） */
export function posterCanvasSize(ratio: PosterRatio): { width: number; height: number } {
  const layout = posterLayout(ratio);
  return { width: layout.width, height: layout.height };
}

/* ------------------------------------------------------------------ */
/* 平台相关：图片读取与导出（H5 / 小程序各走一条路）                    */
/* ------------------------------------------------------------------ */

/** H5：同源代理 `/api` 取图，避免 canvas 被跨域污染；小程序：downloadFile 落临时文件。 */
export async function loadPosterImage(url?: string | null): Promise<PosterImage | null> {
  const source = String(url ?? '').trim();
  if (!source) return null;

  // #ifdef H5
  try {
    const sameOrigin = source.replace(/^https?:\/\/[^/]+/i, '');
    const response = await fetch(sameOrigin.startsWith('/') ? sameOrigin : source);
    if (!response.ok) return null;
    const blob = await response.blob();
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result ?? ''));
      reader.onerror = () => reject(new Error('read failed'));
      reader.readAsDataURL(blob);
    });
    const size = await new Promise<{ width: number; height: number }>((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve({ width: image.naturalWidth, height: image.naturalHeight });
      image.onerror = () => reject(new Error('decode failed'));
      image.src = dataUrl;
    });
    return { src: dataUrl, width: size.width, height: size.height };
  } catch {
    return null;
  }
  // #endif

  // #ifndef H5
  try {
    const info = await new Promise<UniApp.GetImageInfoSuccessData>((resolve, reject) => {
      uni.getImageInfo({ src: source, success: resolve, fail: reject });
    });
    return { src: info.path, width: info.width, height: info.height };
  } catch {
    return null;
  }
  // #endif
}

/** H5 下载 PNG；小程序走保存相册，失败时提示长按。 */
export function savePosterFile(tempFilePath: string, filename: string): Promise<boolean> {
  // #ifdef H5
  return new Promise<boolean>((resolve) => {
    try {
      const anchor = document.createElement('a');
      anchor.href = tempFilePath;
      anchor.download = filename;
      document.body.appendChild(anchor);
      anchor.click();
      document.body.removeChild(anchor);
      resolve(true);
    } catch {
      resolve(false);
    }
  });
  // #endif

  // #ifndef H5
  return new Promise<boolean>((resolve) => {
    uni.saveImageToPhotosAlbum({
      filePath: tempFilePath,
      success: () => resolve(true),
      fail: () => resolve(false),
    });
  });
  // #endif
}
