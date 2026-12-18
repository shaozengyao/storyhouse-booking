interface TryonCardInput {
  themeName: string;
  shopName?: string;
  characterName: string;
  archetype?: string;
  costumeName: string;
  sizes?: string;
  rentable?: boolean;
  portraitUrl?: string;
  costumeImageUrl?: string;
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function wrap(text: string, perLine: number, maxLines = 3): string[] {
  const lines: string[] = [];
  let rest = text;
  while (rest.length > perLine) {
    lines.push(rest.slice(0, perLine));
    rest = rest.slice(perLine);
  }
  if (rest) {
    lines.push(rest);
  }
  return lines.slice(0, maxLines);
}

/** 角色名首字：无头像时的占位，避免空白图块 */
export function characterMonogram(name: string): string {
  return String(name ?? '').trim().slice(0, 1) || '角';
}

/**
 * 无脸模板试装卡（1080×1500）。
 * 只用角色立绘/服装实拍与文字排版本地合成：
 * - 不调用任何生成接口，不采集人脸照片；
 * - 卡面固定盖「不是本场角色」章，并附合规声明，导出图与页面口径一致；
 * - 不绘制二维码（无真实小程序码），改为「小程序搜：戏舍」。
 */
export function buildTryonCardSvg(input: TryonCardInput): string {
  const width = 1080;
  const height = 1500;
  const themeName = escapeXml(input.themeName);
  const characterName = escapeXml(input.characterName);
  const archetype = escapeXml(input.archetype ?? '');
  const costumeName = escapeXml(input.costumeName);
  const shopName = escapeXml(input.shopName ?? '戏舍门店');
  const sizes = escapeXml(input.sizes ?? '');
  const monogram = escapeXml(characterMonogram(input.characterName));
  const rentable = input.rentable ? '可租' : '到店可选';
  const portraitUrl = input.portraitUrl ? escapeXml(input.portraitUrl) : '';
  const costumeUrl = input.costumeImageUrl ? escapeXml(input.costumeImageUrl) : '';
  const costumeLines = wrap(costumeName, 12).map(
    (line, index) =>
      `<text x="96" y="${1046 + index * 44}" fill="#E8F0ED" font-family="sans-serif" font-size="32">${line}</text>`,
  );

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#0A0E10"/><stop offset="0.6" stop-color="#111A1C"/><stop offset="1" stop-color="#1B2622"/>
    </linearGradient>
    <radialGradient id="glow" cx="0.82" cy="0.06" r="0.9">
      <stop offset="0" stop-color="#3FD1B4" stop-opacity="0.32"/><stop offset="1" stop-color="#3FD1B4" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="gold" cx="0.12" cy="1" r="0.8">
      <stop offset="0" stop-color="#D9B678" stop-opacity="0.24"/><stop offset="1" stop-color="#D9B678" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="100%" height="100%" fill="url(#bg)"/>
  <rect width="100%" height="100%" fill="url(#glow)"/>
  <rect width="100%" height="100%" fill="url(#gold)"/>
  <rect x="48" y="48" width="${width - 96}" height="${height - 96}" fill="none" stroke="#3FD1B4" stroke-opacity="0.28"/>
  <text x="96" y="164" fill="#D9B678" font-family="sans-serif" font-size="28" letter-spacing="10">戏舍 · 角色概念卡</text>
  <text x="96" y="242" fill="#96A49F" font-family="sans-serif" font-size="30">${themeName}</text>

  <rect x="96" y="300" width="400" height="600" rx="24" fill="#0D1517" stroke="#1F2A2C"/>
  ${portraitUrl
    ? `<image href="${portraitUrl}" x="96" y="300" width="400" height="600" preserveAspectRatio="xMidYMid slice" opacity="0.92"/>`
    : `<circle cx="296" cy="560" r="120" fill="#14201F" stroke="#2C4A44"/>
       <text x="296" y="610" text-anchor="middle" fill="#3FD1B4" font-family="serif" font-size="140">${monogram}</text>`}
  <text x="96" y="960" fill="#7B8984" font-family="sans-serif" font-size="24">角色</text>
  <g transform="rotate(-8 296 640)">
    <rect x="126" y="600" width="340" height="80" fill="none" stroke="#F0472E" stroke-width="6" opacity="0.92"/>
    <text x="296" y="656" text-anchor="middle" fill="#F0472E" font-family="sans-serif" font-size="40" font-weight="700" letter-spacing="4">不是本场角色</text>
  </g>

  <rect x="556" y="300" width="428" height="600" rx="24" fill="#0D1517" stroke="#1F2A2C"/>
  ${costumeUrl
    ? `<image href="${costumeUrl}" x="556" y="300" width="428" height="600" preserveAspectRatio="xMidYMid slice" opacity="0.92"/>`
    : `<text x="770" y="620" text-anchor="middle" fill="#D9B678" font-family="serif" font-size="88">服</text>`}
  <text x="556" y="960" fill="#7B8984" font-family="sans-serif" font-size="24">服装</text>

  <text x="96" y="1040" fill="#E8F0ED" font-family="serif" font-size="76">${characterName}</text>
  <text x="98" y="1092" fill="#3FD1B4" font-family="sans-serif" font-size="28">${archetype}</text>
  ${costumeLines.join('\n  ')}
  <line x1="96" y1="1176" x2="984" y2="1176" stroke="#E8F0ED" stroke-opacity="0.12"/>
  <text x="96" y="1216" fill="#96A49F" font-family="sans-serif" font-size="26">${sizes ? `尺码 ${sizes} · ` : ''}${rentable}</text>
  <line x1="96" y1="1246" x2="984" y2="1246" stroke="#E8F0ED" stroke-opacity="0.12"/>
  <text x="96" y="1302" fill="#F2E8D5" font-family="sans-serif" font-size="40" font-weight="700">这是试装示意，不是本场角色。</text>
  <text x="96" y="1346" fill="#C9C0B1" font-family="sans-serif" font-size="26">不采集人脸 · 不使用生成模型 · 现场以门店实际服装为准</text>
  <text x="96" y="1420" fill="#D9B678" font-family="sans-serif" font-size="24">${shopName} · 小程序搜：戏舍</text>
</svg>`;
}

/** 分享文案：不承诺「像你」，只描述角色与服装 */
export function buildTryonShareCopy(input: TryonCardInput): string {
  const parts = [input.themeName, input.characterName, input.costumeName].filter(Boolean);
  return `我在《${input.themeName}》里想演 ${input.characterName}：${parts.join(' · ')}`;
}
