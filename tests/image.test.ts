import { describe, it, expect } from 'vitest';
import { downscaleBgra, encodeJpeg, isAllBlack } from '../src/image.ts';

/** 按行主序把 RGBA 像素(无 alpha)写成 BGRA 缓冲,alpha 固定 255。 */
function bgra(pixels: Array<[number, number, number]>, width: number, height: number): Uint8Array {
  expect(pixels.length).toBe(width * height);
  const out = new Uint8Array(width * height * 4);
  pixels.forEach(([r, g, b], i) => {
    out[i * 4] = b;
    out[i * 4 + 1] = g;
    out[i * 4 + 2] = r;
    out[i * 4 + 3] = 255;
  });
  return out;
}

describe('downscaleBgra', () => {
  it('同尺寸输出 RGBA(B 与 R 互换,alpha=255)', () => {
    const src = bgra(
      [
        [30, 20, 10],
        [60, 50, 40],
        [90, 80, 70],
        [120, 110, 100],
      ],
      2,
      2,
    );
    const out = downscaleBgra(src, 2, 2, 2, 2);
    expect(Array.from(out)).toEqual([30, 20, 10, 255, 60, 50, 40, 255, 90, 80, 70, 255, 120, 110, 100, 255]);
  });

  it('2x2 → 1x1 取区域平均', () => {
    const src = bgra(
      [
        [30, 20, 10],
        [60, 50, 40],
        [90, 80, 70],
        [120, 110, 100],
      ],
      2,
      2,
    );
    const out = downscaleBgra(src, 2, 2, 1, 1);
    expect(out.length).toBe(4);
    expect(Array.from(out)).toEqual([75, 65, 55, 255]);
  });

  it('3x1 → 1x1 取平均', () => {
    const src = bgra(
      [
        [10, 0, 0],
        [20, 0, 0],
        [30, 0, 0],
      ],
      3,
      1,
    );
    expect(Array.from(downscaleBgra(src, 3, 1, 1, 1))).toEqual([20, 0, 0, 255]);
  });

  it('4x2 → 2x1 按 2x2 块各自平均', () => {
    const src = bgra(
      [
        [100, 0, 0],
        [100, 0, 0],
        [0, 0, 200],
        [0, 0, 200],
        [100, 0, 0],
        [100, 0, 0],
        [0, 0, 200],
        [0, 0, 200],
      ],
      4,
      2,
    );
    const out = downscaleBgra(src, 4, 2, 2, 1);
    expect(Array.from(out)).toEqual([100, 0, 0, 255, 0, 0, 200, 255]);
  });

  it('不能整除的尺寸(5x3 → 3x2)不越界,常量图输出仍为同一颜色', () => {
    const src = bgra(Array.from({ length: 15 }, () => [10, 20, 30] as [number, number, number]), 5, 3);
    const out = downscaleBgra(src, 5, 3, 3, 2);
    expect(out.length).toBe(3 * 2 * 4);
    for (let i = 0; i < 6; i++) {
      expect(Array.from(out.slice(i * 4, i * 4 + 4))).toEqual([10, 20, 30, 255]);
    }
  });

  it('输出尺寸超过输入时钳到输入尺寸(不放大、不越界读)', () => {
    const src = bgra(
      [
        [30, 20, 10],
        [60, 50, 40],
        [90, 80, 70],
        [120, 110, 100],
      ],
      2,
      2,
    );
    expect(Array.from(downscaleBgra(src, 2, 2, 4, 4))).toEqual(Array.from(downscaleBgra(src, 2, 2, 2, 2)));
    expect(Array.from(downscaleBgra(new Uint8Array([1, 2, 3, 255]), 1, 1, 4, 4))).toEqual([3, 2, 1, 255]);
  });
});

describe('isAllBlack', () => {
  it('全部字节为 0 视为全黑,空数组也算', () => {
    expect(isAllBlack(new Uint8Array(0))).toBe(true);
    expect(isAllBlack(new Uint8Array([0, 0, 0, 0]))).toBe(true);
    expect(isAllBlack(new Uint8Array(64))).toBe(true);
  });

  it('任意一个字节非 0 就不是全黑(含 alpha=255 的黑色像素)', () => {
    const b = new Uint8Array(8);
    b[7] = 1;
    expect(isAllBlack(b)).toBe(false);
    expect(isAllBlack(new Uint8Array([0, 0, 0, 255]))).toBe(false);
  });
});

describe('encodeJpeg', () => {
  it('输出非空的 JPEG(以 SOI 0xFF 0xD8 开头)', () => {
    const w = 16;
    const h = 16;
    const rgba = new Uint8Array(w * h * 4);
    for (let i = 0; i < w * h; i++) {
      rgba[i * 4] = 220;
      rgba[i * 4 + 1] = 40;
      rgba[i * 4 + 2] = 40;
      rgba[i * 4 + 3] = 255;
    }
    const jpeg = encodeJpeg(rgba, w, h, 75);
    expect(jpeg).toBeInstanceOf(Uint8Array);
    expect(jpeg.length).toBeGreaterThan(0);
    expect(jpeg[0]).toBe(0xff);
    expect(jpeg[1]).toBe(0xd8);
  });
});
