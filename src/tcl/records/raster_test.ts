import {deflateSync} from 'node:zlib';
import {describe, expect, it} from 'vitest';
import {buildTcl, i16, type FixtureRecord} from '../../../test/fixtures/build.ts';
import {parseTcl} from '../parse.ts';

const u32 = (v: number) => [v & 0xff, (v >> 8) & 0xff, (v >> 16) & 0xff, v >>> 24];
// Palette: 0 black, 1 white, 2 = red (file bytes blue, green, red), 3 = cyan.
const palette: [number, number, number][] = [[0, 0, 255], [255, 255, 0]];

function raster(o: {width: number; height: number; bpp: number; rows: number[][]; key?: number[]; compress?: boolean}): FixtureRecord {
  const raw = new Uint8Array(o.rows.flat());
  const data = o.compress === false ? raw : new Uint8Array(deflateSync(raw));
  return {
    type: 0x1b,
    body: [
      ...i16(10, 20, 110, 70), ...i16(o.width, o.height), ...u32(raw.length), ...u32(data.length),
      o.bpp, o.compress === false ? 0 : 1, ...i16(o.key ? 0x8000 : 0), ...(o.key ?? []), ...data,
    ],
  };
}
const parse = (r: FixtureRecord) => parseTcl(buildTcl([{name: 'P', palette, records: [r]}]));

describe('embedded raster records', () => {
  it('decodes 8-bit rows (bottom-up, padded to 4 bytes) into top-down RGBA through the palette', () => {
    // 3×2 pixels; file rows are bottom row first, each padded to 4 bytes.
    const list = parse(raster({width: 3, height: 2, bpp: 8, rows: [[2, 2, 2, 0], [0, 1, 2, 0]]}));
    expect(list.unknownTags.size).toBe(0);
    const cmd = list.commands.at(-1);
    expect(cmd).toMatchObject({kind: 'raster', x: 10, y: 20, width: 100, height: 50, pixelWidth: 3, pixelHeight: 2});
    expect(cmd?.kind === 'raster' && [...cmd.rgba]).toEqual([
      0, 0, 0, 255, 255, 255, 255, 255, 255, 0, 0, 255, // top row: black, white, red
      255, 0, 0, 255, 255, 0, 0, 255, 255, 0, 0, 255, // bottom row: red ×3
    ]);
  });

  it('reads past the key colour but paints every pixel opaque (rasters are copied with SRCCOPY)', () => {
    // A key of cyan, which is palette index 3 under either byte order; the pixel stays.
    const cmd = parse(raster({width: 2, height: 1, bpp: 8, rows: [[3, 2, 0, 0]], key: [0, 255, 255, 0]})).commands.at(-1);
    expect(cmd?.kind === 'raster' && [...cmd.rgba]).toEqual([0, 255, 255, 255, 255, 0, 0, 255]);
  });

  it('decodes 24-bit rows (blue, green, red)', () => {
    const cmd = parse(raster({width: 1, height: 1, bpp: 24, rows: [[10, 20, 30, 0]]})).commands.at(-1);
    expect(cmd?.kind === 'raster' && [...cmd.rgba]).toEqual([30, 20, 10, 255]);
  });

  it('reads stored (method 0) pixel data', () => {
    const cmd = parse(raster({width: 1, height: 1, bpp: 8, rows: [[1, 0, 0, 0]], compress: false})).commands.at(-1);
    expect(cmd?.kind === 'raster' && [...cmd.rgba]).toEqual([255, 255, 255, 255]);
  });

  it('keeps a raster with an unsupported depth as unknown instead of failing the chart', () => {
    const list = parse(raster({width: 1, height: 1, bpp: 4, rows: [[1, 0, 0, 0]]}));
    expect(list.unknownTags.get(0x1b)).toBe(1);
  });
});
