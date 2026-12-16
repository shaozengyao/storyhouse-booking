/**
 * 演示用二维码矩阵：按文本生成稳定的 21×21 黑白格。
 * V2.0 不接真实微信/支付，到店核销以 6 位核销码为准；此矩阵仅用于视觉占位，
 * 接入真实核销时替换为标准二维码库。
 */
export function buildMockQr(text: string, size = 21): boolean[][] {
  const matrix: boolean[][] = Array.from({ length: size }, () =>
    Array.from({ length: size }, () => false),
  );
  let seed = 0;
  for (let i = 0; i < text.length; i += 1) {
    seed = (seed * 31 + text.charCodeAt(i)) >>> 0;
  }
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      seed = (seed * 1103515245 + 12345) >>> 0;
      matrix[y][x] = ((seed >>> 16) & 1) === 1;
    }
  }
  // 三个定位角，保证看起来像二维码
  const finder = (ox: number, oy: number): void => {
    for (let y = 0; y < 7; y += 1) {
      for (let x = 0; x < 7; x += 1) {
        const edge = x === 0 || y === 0 || x === 6 || y === 6;
        const core = x >= 2 && x <= 4 && y >= 2 && y <= 4;
        matrix[oy + y][ox + x] = edge || core;
      }
    }
    for (let y = -1; y < 8; y += 1) {
      for (let x = -1; x < 8; x += 1) {
        const px = ox + x;
        const py = oy + y;
        if (px < 0 || py < 0 || px >= size || py >= size) continue;
        if (x === -1 || y === -1 || x === 7 || y === 7) matrix[py][px] = false;
      }
    }
  };
  finder(0, 0);
  finder(size - 7, 0);
  finder(0, size - 7);
  return matrix;
}
