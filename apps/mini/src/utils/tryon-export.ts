export interface PngExportResult {
  dataUrl: string;
  width: number;
  height: number;
}

const DEFAULT_WIDTH = 1080;
const DEFAULT_HEIGHT = 1440;

function loadSvgImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('概念图渲染失败'));
    image.src = url;
  });
}

/**
 * H5 保存用：把内联素材的 SVG 画到 canvas，再导出 PNG。
 * 相册/微信对 .svg 预览支持不稳定，导出前统一转成 PNG；
 * 小程序端不调用本函数，继续使用原保存逻辑。
 */
export async function exportSvgAsPng(
  svg: string,
  width = DEFAULT_WIDTH,
  height = DEFAULT_HEIGHT,
): Promise<PngExportResult> {
  const blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  try {
    const image = await loadSvgImage(url);
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (!context) {
      throw new Error('当前浏览器不支持 canvas');
    }
    // 深色底：避免 PNG 透明区域在相册里显示成白块
    context.fillStyle = '#080C0E';
    context.fillRect(0, 0, width, height);
    context.drawImage(image, 0, 0, width, height);
    return { dataUrl: canvas.toDataURL('image/png'), width, height };
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** H5 下载 data URL；调用失败返回 false，由页面提示长按保存 */
export function downloadPng(dataUrl: string, filename: string): boolean {
  try {
    const anchor = document.createElement('a');
    anchor.href = dataUrl;
    anchor.download = filename;
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
    return true;
  } catch {
    return false;
  }
}
