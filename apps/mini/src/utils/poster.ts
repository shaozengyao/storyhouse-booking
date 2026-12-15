interface PosterInput {
  title: string;
  copy: string;
  shareNo: string;
  brand?: string;
  footer?: string;
  /** 演示模式才展示“演示海报/未接入转发/MOCK”等内部信息 */
  demo?: boolean;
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
 * H5 演示环境直接下载该文件，不调用相册与真实图片合成能力。
 */
export function buildPosterSvg(input: PosterInput): string {
  const width = 1080;
  const height = 1440;
  const brand = escapeXml(input.brand ?? '戏舍 · STORYHOUSE');
  const title = escapeXml(input.title);
  const copyLines = wrap(input.copy, 22).map((line) => escapeXml(line));
  const footer = escapeXml(input.footer ?? '扫码一起开场');
  const shareNo = escapeXml(input.shareNo);
  const demoLine = input.demo
    ? '<text x="376" y="1256" fill="#94A29D" font-family="sans-serif" font-size="24">演示海报 · 未接入微信转发</text>'
    : '';
  const aiLabel = input.demo ? 'AI 生成 · MOCK' : 'AI 生成';

  const copySvg = copyLines
    .map(
      (line, index) =>
        `<text x="96" y="${760 + index * 52}" fill="#C7D3CE" font-family="sans-serif" font-size="34">${line}</text>`,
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
  <rect x="48" y="48" width="${width - 96}" height="${height - 96}" fill="none" stroke="#3FD1B4" stroke-opacity="0.3"/>
  <text x="96" y="180" fill="#D9B678" font-family="sans-serif" font-size="30" letter-spacing="10">${brand}</text>
  <text x="96" y="380" fill="#E8F0ED" font-family="serif" font-size="96">${title}</text>
  ${copySvg}
  <line x1="96" y1="1020" x2="984" y2="1020" stroke="#E8F0ED" stroke-opacity="0.12"/>
  <rect x="96" y="1090" width="240" height="240" rx="20" fill="#F4F8F6"/>
  <g fill="#0A0E10">
    <rect x="124" y="1118" width="56" height="56"/><rect x="252" y="1118" width="56" height="56"/>
    <rect x="124" y="1246" width="56" height="56"/><rect x="200" y="1200" width="28" height="28"/>
    <rect x="252" y="1246" width="56" height="56"/><rect x="176" y="1150" width="24" height="24"/>
    <rect x="284" y="1180" width="24" height="24"/><rect x="150" y="1194" width="18" height="18"/>
  </g>
  <text x="376" y="1150" fill="#E8F0ED" font-family="sans-serif" font-size="36">${footer}</text>
  <text x="376" y="1206" fill="#94A29D" font-family="sans-serif" font-size="24">分享编号 ${shareNo}</text>
  ${demoLine}
  <text x="${width - 96}" y="${height - 96}" text-anchor="end" fill="#D9B678" font-family="sans-serif" font-size="26">${aiLabel}</text>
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
