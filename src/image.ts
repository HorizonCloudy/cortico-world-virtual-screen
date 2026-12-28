/**
 * 截图像素处理：BGRA → RGBA 区域平均缩小、全黑检测与 JPEG 编码。
 *
 * 缩小与 JPEG 思路参考 Pal-AI-Lab/cortico-world-cua（MIT）的 engine/image.ts，
 * 按本扩展测试契约改写（输出 RGBA、输出尺寸钳制、无指针绘制）。不碰任何系统 API。
 */
import jpeg from 'jpeg-js';

/** 全部字节为 0（含空数组）视为全黑。 */
export function isAllBlack(bytes: Uint8Array): boolean {
  for (let i = 0; i < bytes.length; i++) {
    if (bytes[i] !== 0) return false;
  }
  return true;
}

/**
 * 把 top-down 32bpp BGRA 缓冲按区域平均缩小为 outWidth×outHeight 的 RGBA（alpha 固定 255）。
 * 输出尺寸大于输入时钳到输入尺寸（不放大、不越界读）；不能整除时按 floor 边界取块。
 */
export function downscaleBgra(
  bgra: Uint8Array,
  width: number,
  height: number,
  outWidth: number,
  outHeight: number,
): Uint8Array {
  const ow = Math.max(1, Math.min(Math.floor(outWidth), width));
  const oh = Math.max(1, Math.min(Math.floor(outHeight), height));
  const rgba = new Uint8Array(ow * oh * 4);
  const fx = width / ow;
  const fy = height / oh;
  for (let oy = 0; oy < oh; oy++) {
    const y0 = Math.floor(oy * fy);
    const y1 = Math.min(height, Math.max(y0 + 1, Math.floor((oy + 1) * fy)));
    for (let ox = 0; ox < ow; ox++) {
      const x0 = Math.floor(ox * fx);
      const x1 = Math.min(width, Math.max(x0 + 1, Math.floor((ox + 1) * fx)));
      let r = 0;
      let g = 0;
      let b = 0;
      let n = 0;
      for (let y = y0; y < y1; y++) {
        let i = (y * width + x0) * 4;
        for (let x = x0; x < x1; x++, i += 4) {
          b += bgra[i];
          g += bgra[i + 1];
          r += bgra[i + 2];
          n++;
        }
      }
      const o = (oy * ow + ox) * 4;
      if (n > 0) {
        rgba[o] = Math.round(r / n);
        rgba[o + 1] = Math.round(g / n);
        rgba[o + 2] = Math.round(b / n);
      }
      rgba[o + 3] = 255;
    }
  }
  return rgba;
}

/** 把 RGBA 像素编码为 JPEG。 */
export function encodeJpeg(rgba: Uint8Array, width: number, height: number, quality: number): Uint8Array {
  const q = Number.isFinite(quality) ? Math.max(1, Math.min(100, Math.round(quality))) : 75;
  const encoded = jpeg.encode({ data: rgba as unknown as Buffer, width, height }, q).data;
  return encoded instanceof Uint8Array ? encoded : new Uint8Array(encoded);
}
