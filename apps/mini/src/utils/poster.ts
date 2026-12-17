interface PosterInput {
  title: string;
  copy: string;
  shareNo: string;
  brand?: string;
  footer?: string;
  /** 场次信息块：门店名 / 时间 / 还差几人（Q-14：无真码时不画码） */
  shopName?: string;
  whenText?: string;
  needText?: string;
  /** 剧照/封面视觉：无素材时保持渐变，不出现空白图区 */
  coverUrl?: string;
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function wrap(text: string, perLine: number): string[] {
  const lines: string[] = [];
  let rest = text;
  while (rest.length > perLine) {
    lines.push(rest.slice(0, perLine));
    rest = rest.slice(perLine);
  }
  if (rest) {
    lines.push(rest);
  }
  return lines.slice(0, 4);
}

/**
 * 生成海报 SVG（1080×1440）。
 * Q-14 口径：没有真实小程序码时不绘制任何二维码矩阵，
 * 右下角改为「场次信息块」（门店名 + 时间 + 分享编号），避免误导扫码。
 */
export function buildPosterSvg(input: PosterInput): string {
  const width = 1080;
  const height = 1440;
  const brand = escapeXml(input.brand ?? '戏舍 · STORYHOUSE');
  const title = escapeXml(input.title);
  const copyLines = wrap(input.copy, 22).map((line) => escapeXml(line));
  const footer = escapeXml(input.footer ?? '一起开场');
  const shareNo = escapeXml(input.shareNo);
  const shopName = escapeXml(input.shopName ?? '');
  const whenText = escapeXml(input.whenText ?? '');
  const needText = escapeXml(input.needText ?? '');
  const coverUrl = input.coverUrl ? escapeXml(input.coverUrl) : '';

  const copySvg = copyLines
    .map(
      (line, index) =>
        `<text x="96" y="${700 + index * 52}" fill="#C7D3CE" font-family="sans-serif" font-size="34">${line}</text>`,
    )
    .join('\n  ');

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#0A0E10"/><stop offset="0.55" stop-color="#111A1C"/><stop offset="1" stop-color="#1B2622"/>
    </linearGradient>
    <radialGradient id="glow" cx="0.8" cy="0.05" r="0.9">
      <stop offset="0" stop-color="#3FD1B4" stop-opacity="0.38"/><stop offset="1" stop-color="#3FD1B4" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="gold" cx="0.1" cy="1" r="0.8">
      <stop offset="0" stop-color="#D9B678" stop-opacity="0.22"/><stop offset="1" stop-color="#D9B678" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="100%" height="100%" fill="url(#bg)"/>
  <rect width="100%" height="100%" fill="url(#glow)"/>
  <rect width="100%" height="100%" fill="url(#gold)"/>
  ${coverUrl ? `<image href="${coverUrl}" x="48" y="48" width="${width - 96}" height="${height - 96}" preserveAspectRatio="xMidYMid slice" opacity="0.38"/>` : ''}
  <rect x="48" y="48" width="${width - 96}" height="${height - 96}" fill="none" stroke="#3FD1B4" stroke-opacity="0.3"/>
  <text x="96" y="180" fill="#D9B678" font-family="sans-serif" font-size="30" letter-spacing="10">${brand}</text>
  <text x="96" y="360" fill="#E8F0ED" font-family="serif" font-size="92">${title}</text>
  ${copySvg}
  <line x1="96" y1="1000" x2="984" y2="1000" stroke="#E8F0ED" stroke-opacity="0.12"/>
  <rect x="96" y="1056" width="${width - 192}" height="210" rx="20" fill="#111A1C" stroke="#1F2A2C"/>
  <text x="132" y="1116" fill="#E8F0ED" font-family="sans-serif" font-size="34">${shopName || '戏舍门店'}</text>
  <text x="132" y="1170" fill="#96A49F" font-family="sans-serif" font-size="26">${whenText}</text>
  <text x="132" y="1222" fill="#3FD1B4" font-family="sans-serif" font-size="26">${needText}</text>
  <text x="376" y="1150" fill="#E8F0ED" font-family="sans-serif" font-size="34">${footer}</text>
  <text x="376" y="1206" fill="#94A29D" font-family="sans-serif" font-size="24">分享编号 ${shareNo}</text>
  <text x="${width - 96}" y="${height - 96}" text-anchor="end" fill="#D9B678" font-family="sans-serif" font-size="26">体验版海报</text>
</svg>`;
}

/**
 * H5 演示下载：把 SVG 以 Blob 保存为文件；小程序端返回 false，由页面提示长按保存。
 */
export function downloadPoster(svg: string, filename: string): boolean {
  // #ifdef H5
  const blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return true;
  // #endif
  // #ifndef H5
  void svg;
  void filename;
  return false;
  // #endif
}
