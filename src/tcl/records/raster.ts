// Embedded raster records (0x1B).

import type {Command} from '../display-list.ts';
import {inflate} from '../inflate.ts';
import {readPoints, type ParseContext} from '../parse.ts';
import type {Reader} from '../reader.ts';

export const RASTER_TYPE = 0x1b;

/**
 * Decodes an embedded raster into top-down RGBA. Returns null (after reading the whole
 * record) for a pixel format the viewer doesn't handle, so the record stays `unknown`.
 */
export function decodeRaster(r: Reader, ctx: ParseContext): Command[] | null {
  const [x1, y1, x2, y2] = readPoints(r, ctx, 2);
  const pixelWidth = r.u16();
  const pixelHeight = r.u16();
  const rawSize = r.u32();
  const compressedSize = r.u32();
  const depth = r.u8();
  const method = r.u8();
  const flags = r.u16();
  // An optional 4-byte key colour. It is read but never painted
  // with: rasters are copied with SRCCOPY, so every pixel is opaque.
  if (flags & 0x8000) r.bytes(4);
  const data = r.bytes(method ? compressedSize : rawSize);

  const stride = pixelHeight > 0 ? rawSize / pixelHeight : 0;
  const bytesPerPixel = depth / 8;
  if ((depth !== 8 && depth !== 24) || !Number.isInteger(stride) || stride < pixelWidth * bytesPerPixel) return null;
  const raw = method ? inflate(data, rawSize) : data;

  const rgba = new Uint8ClampedArray(pixelWidth * pixelHeight * 4);
  for (let row = 0; row < pixelHeight; row++) {
    // Rows are stored bottom-up, as in a Windows DIB (MF_CreateCompatibleRaster).
    let src = (pixelHeight - 1 - row) * stride;
    let dst = row * pixelWidth * 4;
    for (let col = 0; col < pixelWidth; col++, dst += 4) {
      let red: number;
      let green: number;
      let blue: number;
      if (depth === 8) {
        const c = ctx.palette[raw[src++]!];
        red = c?.r ?? 0;
        green = c?.g ?? 0;
        blue = c?.b ?? 0;
      } else {
        blue = raw[src++]!;
        green = raw[src++]!;
        red = raw[src++]!;
      }
      rgba[dst] = red;
      rgba[dst + 1] = green;
      rgba[dst + 2] = blue;
      rgba[dst + 3] = 255;
    }
  }
  return [{kind: 'raster', x: x1!, y: y1!, width: x2! - x1!, height: y2! - y1!, pixelWidth, pixelHeight, rgba}];
}
