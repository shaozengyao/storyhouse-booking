import { ServiceUnavailableException } from '@nestjs/common';
import { readFile } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';

/**
 * AI 图片链路抽象（B3-4b）：
 * - `AI_IMAGE_PROVIDER=mock`：用门店已有的主题海报、角色立绘、服装图合成「概念试装」结果；
 * - `AI_IMAGE_PROVIDER=real`：仅保留环境变量接口，未接入供应商时明确报错，不静默返回占位图。
 *
 * 对外口径：结果一律为「概念效果」，不是实拍、不是真人照，也不做换脸/人脸合成。
 */
export type AiImageProviderName = 'mock' | 'real';

export interface TryonConceptInput {
  themeName: string;
  shopName?: string;
  roleName: string;
  archetype?: string;
  costumeName?: string;
  style?: string;
  posterUrl?: string | null;
  portraitUrl?: string | null;
  costumeImageUrl?: string | null;
}

export interface ConceptImage {
  url: string;
  width: number;
  height: number;
  watermark: string;
}

const IMAGE_WIDTH = 1080;
const IMAGE_HEIGHT = 1440;
const CONCEPT_LABEL = 'AI 生成 · 概念效果';
const MEDIA_MARK = '/api/media/';

const MIME_BY_EXT: Record<string, string> = {
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
};

/** 当前图片供应商；未配置时默认 mock，生产/演示都不会误连真实供应商。 */
export function resolveImageProvider(): AiImageProviderName {
  return String(process.env.AI_IMAGE_PROVIDER ?? 'mock').toLowerCase() === 'real' ? 'real' : 'mock';
}

/**
 * real 供应商只留接口：即使配置了图片地址与密钥，也明确抛出 503，
 * 避免把「未接入」伪装成「生成成功」。
 */
export function assertImageProviderReady(): void {
  if (resolveImageProvider() !== 'real') {
    return;
  }
  const baseUrl = String(process.env.AI_IMAGE_BASE_URL ?? '').trim();
  const apiKey = String(process.env.AI_IMAGE_API_KEY ?? '').trim();
  throw new ServiceUnavailableException({
    code: 50300,
    message: baseUrl && apiKey
      ? 'AI_IMAGE_PROVIDER=real 已配置地址与密钥，但真实图片供应商尚未接入，请改用 mock'
      : 'AI_IMAGE_PROVIDER=real 缺少 AI_IMAGE_BASE_URL/AI_IMAGE_API_KEY，真实图片供应商尚未接入',
  });
}

function escapeXml(value: string): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function wrap(text: string, perLine: number, maxLines = 2): string[] {
  const lines: string[] = [];
  let rest = String(text ?? '');
  while (rest.length > perLine) {
    lines.push(rest.slice(0, perLine));
    rest = rest.slice(perLine);
  }
  if (rest) {
    lines.push(rest);
  }
  return lines.slice(0, maxLines);
}

/**
 * 把公开媒体 URL 读成 base64 data URI 后嵌入 SVG：
 * - SVG 作为 data URI 在小程序/浏览器里不能加载外链图片，先内联才不会出现空白图；
 * - 仅允许 MEDIA_ROOT 下的图片，读不到时返回 null，由调用方回落到渐变占位。
 */
async function mediaUrlToDataUri(url?: string | null): Promise<string | null> {
  const value = String(url ?? '').trim();
  if (!value) {
    return null;
  }
  if (value.startsWith('data:image/')) {
    return value;
  }
  const markIndex = value.indexOf(MEDIA_MARK);
  if (markIndex < 0) {
    return null;
  }
  const relative = decodeURIComponent(value.slice(markIndex + MEDIA_MARK.length).split('?')[0]);
  if (!relative) {
    return null;
  }
  const root = resolve(process.cwd(), process.env.MEDIA_ROOT ?? 'media');
  const absolutePath = resolve(root, relative);
  if (!absolutePath.startsWith(root + sep)) {
    return null;
  }
  const mime = MIME_BY_EXT[extname(absolutePath).toLowerCase()];
  if (!mime) {
    return null;
  }
  const buffer = await readFile(absolutePath).catch(() => null);
  if (!buffer) {
    return null;
  }
  return `data:${mime};base64,${buffer.toString('base64')}`;
}

interface ConceptAssets {
  poster: string;
  portrait: string;
  costume: string;
}

function imageTag(
  href: string | null,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
): string {
  if (!href) {
    return `<rect x="${x}" y="${y}" width="${width}" height="${height}" rx="${radius}" fill="#0D1517" stroke="#1F2A2C"/>`;
  }
  return `<image href="${href}" x="${x}" y="${y}" width="${width}" height="${height}" preserveAspectRatio="xMidYMid slice"/>`;
}

function baseSvg(assets: ConceptAssets, input: TryonConceptInput): string {
  const poster = assets.poster
    ? `<image href="${assets.poster}" x="0" y="0" width="${IMAGE_WIDTH}" height="${IMAGE_HEIGHT}" preserveAspectRatio="xMidYMid slice" opacity="0.3"/>`
    : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${IMAGE_WIDTH}" height="${IMAGE_HEIGHT}" viewBox="0 0 ${IMAGE_WIDTH} ${IMAGE_HEIGHT}">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#080C0E"/><stop offset="0.58" stop-color="#111A1C"/><stop offset="1" stop-color="#1B2622"/>
    </linearGradient>
    <radialGradient id="glow" cx="0.82" cy="0.08" r="0.9">
      <stop offset="0" stop-color="#3FD1B4" stop-opacity="0.34"/><stop offset="1" stop-color="#3FD1B4" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="gold" cx="0.12" cy="1" r="0.8">
      <stop offset="0" stop-color="#D9B678" stop-opacity="0.2"/><stop offset="1" stop-color="#D9B678" stop-opacity="0"/>
    </radialGradient>
    <clipPath id="portraitClip"><rect x="96" y="330" width="400" height="600" rx="24"/></clipPath>
    <clipPath id="costumeClip"><rect x="556" y="330" width="428" height="600" rx="24"/></clipPath>
    <clipPath id="posterClip"><rect x="96" y="330" width="888" height="600" rx="24"/></clipPath>
  </defs>
  <rect width="100%" height="100%" fill="url(#bg)"/>
  ${poster}
  <rect width="100%" height="100%" fill="url(#glow)"/>
  <rect width="100%" height="100%" fill="url(#gold)"/>
  <rect x="48" y="48" width="${IMAGE_WIDTH - 96}" height="${IMAGE_HEIGHT - 96}" fill="none" stroke="#3FD1B4" stroke-opacity="0.3"/>
  <text x="96" y="164" fill="#D9B678" font-family="sans-serif" font-size="28" letter-spacing="10">戏舍 · AI 概念试装</text>
  <text x="96" y="238" fill="#E8F0ED" font-family="serif" font-size="56">${escapeXml(input.themeName)}</text>
  <text x="984" y="164" text-anchor="end" fill="#3FD1B4" font-family="sans-serif" font-size="26">${escapeXml(CONCEPT_LABEL)}</text>
  ${imageTag(assets.portrait, 96, 330, 400, 600, 24)}
  ${imageTag(assets.costume, 556, 330, 428, 600, 24)}
  <text x="96" y="296" fill="#7B8984" font-family="sans-serif" font-size="24">角色概念 / 门店素材</text>
  <text x="556" y="296" fill="#7B8984" font-family="sans-serif" font-size="24">服装概念 / 门店素材</text>
  <rect x="96" y="978" width="180" height="44" rx="22" fill="#13201D" stroke="#2C4A44"/>
  <text x="186" y="1007" text-anchor="middle" fill="#3FD1B4" font-family="sans-serif" font-size="22">概念效果</text>
  <text x="96" y="1090" fill="#E8F0ED" font-family="serif" font-size="78">${escapeXml(input.roleName)}</text>
  ${wrap(input.archetype ?? '', 18, 1)
    .map((line) => `<text x="96" y="1140" fill="#3FD1B4" font-family="sans-serif" font-size="28">${escapeXml(line)}</text>`)
    .join('\n  ')}
  ${wrap(input.costumeName ?? '门店服装', 16, 2)
    .map((line, index) => `<text x="96" y="${1194 + index * 40}" fill="#C7D3CE" font-family="sans-serif" font-size="30">${escapeXml(line)}</text>`)
    .join('\n  ')}
  <line x1="96" y1="1282" x2="984" y2="1282" stroke="#E8F0ED" stroke-opacity="0.12"/>
  <text x="96" y="1328" fill="#96A49F" font-family="sans-serif" font-size="24">${escapeXml(input.style ?? '电影感')} · ${escapeXml(input.shopName ?? '戏舍门店')}</text>
  <text x="96" y="1370" fill="#7B8984" font-family="sans-serif" font-size="21">概念效果，非实拍、非真人照；现场以门店实际服装为准</text>
  <text x="984" y="1370" text-anchor="end" fill="#D9B678" font-family="sans-serif" font-size="21">AI 生成 · 概念效果</text>
</svg>`;
}

function posterSvg(assets: ConceptAssets, input: TryonConceptInput): string {
  const poster = assets.poster
    ? `<image href="${assets.poster}" x="0" y="0" width="${IMAGE_WIDTH}" height="${IMAGE_HEIGHT}" preserveAspectRatio="xMidYMid slice" opacity="0.46"/>`
    : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${IMAGE_WIDTH}" height="${IMAGE_HEIGHT}" viewBox="0 0 ${IMAGE_WIDTH} ${IMAGE_HEIGHT}">
  <defs>
    <linearGradient id="shade" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#080C0E" stop-opacity="0.2"/>
      <stop offset="0.52" stop-color="#080C0E" stop-opacity="0.62"/>
      <stop offset="1" stop-color="#080C0E" stop-opacity="0.96"/>
    </linearGradient>
    <radialGradient id="glow2" cx="0.2" cy="0.1" r="0.8">
      <stop offset="0" stop-color="#D9B678" stop-opacity="0.28"/><stop offset="1" stop-color="#D9B678" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="100%" height="100%" fill="#080C0E"/>
  ${poster}
  <rect width="100%" height="100%" fill="url(#shade)"/>
  <rect width="100%" height="100%" fill="url(#glow2)"/>
  <rect x="40" y="40" width="${IMAGE_WIDTH - 80}" height="${IMAGE_HEIGHT - 80}" fill="none" stroke="#D9B678" stroke-opacity="0.28"/>
  <text x="80" y="150" fill="#D9B678" font-family="sans-serif" font-size="26" letter-spacing="8">戏舍 · STORYHOUSE</text>
  <text x="1000" y="150" text-anchor="end" fill="#3FD1B4" font-family="sans-serif" font-size="24">${escapeXml(CONCEPT_LABEL)}</text>
  ${imageTag(assets.portrait, 80, 286, 340, 510, 20)}
  ${imageTag(assets.costume, 452, 286, 320, 510, 20)}
  ${imageTag(assets.poster, 804, 286, 196, 510, 20)}
  <text x="80" y="950" fill="#E8F0ED" font-family="serif" font-size="86">${escapeXml(input.roleName)}</text>
  <text x="80" y="1010" fill="#3FD1B4" font-family="sans-serif" font-size="30">${escapeXml(input.archetype ?? '角色概念')}</text>
  <text x="80" y="1072" fill="#C7D3CE" font-family="sans-serif" font-size="32">${escapeXml(input.costumeName ?? '门店服装')} · ${escapeXml(input.style ?? '电影感')}</text>
  <rect x="80" y="1120" width="240" height="46" rx="23" fill="#13201D" stroke="#2C4A44"/>
  <text x="200" y="1151" text-anchor="middle" fill="#3FD1B4" font-family="sans-serif" font-size="23">概念效果，非实拍</text>
  <text x="80" y="1236" fill="#96A49F" font-family="sans-serif" font-size="26">《${escapeXml(input.themeName)}》· ${escapeXml(input.shopName ?? '戏舍门店')}</text>
  <text x="80" y="1296" fill="#7B8984" font-family="sans-serif" font-size="22">非真人照，不做换脸；现场以门店实际服装为准</text>
  <text x="80" y="1360" fill="#D9B678" font-family="sans-serif" font-size="22">AI 生成 · 概念效果</text>
  <text x="1000" y="1360" text-anchor="end" fill="#7B8984" font-family="sans-serif" font-size="20">小程序搜：戏舍</text>
</svg>`;
}

/**
 * mock 概念试装：两张结果图均由门店真实素材（海报/立绘/服装图）合成，
 * 不调用任何图片模型，也不采集或生成人脸。
 */
export async function buildMockTryonImages(input: TryonConceptInput): Promise<ConceptImage[]> {
  const assets: ConceptAssets = {
    poster: (await mediaUrlToDataUri(input.posterUrl)) ?? '',
    portrait: (await mediaUrlToDataUri(input.portraitUrl)) ?? '',
    costume: (await mediaUrlToDataUri(input.costumeImageUrl)) ?? '',
  };
  const toDataUri = (svg: string) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  return [
    {
      url: toDataUri(baseSvg(assets, input)),
      width: IMAGE_WIDTH,
      height: IMAGE_HEIGHT,
      watermark: CONCEPT_LABEL,
    },
    {
      url: toDataUri(posterSvg(assets, input)),
      width: IMAGE_WIDTH,
      height: IMAGE_HEIGHT,
      watermark: CONCEPT_LABEL,
    },
  ];
}
