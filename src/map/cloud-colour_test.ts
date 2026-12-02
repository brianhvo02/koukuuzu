import {describe, expect, it} from 'vitest';
import {cloudColour, gibsPixelToKelvin, meteosatPixelToKelvin, recolour} from './cloud-colour.ts';

const C = 273.15;

describe('gibsPixelToKelvin', () => {
  it('maps palette colours back to their temperatures', () => {
    // Entries of GIBS's public Clean_Longwave_Infrared_Window_Band colormap (value bins in degrees C, midpoint taken).
    expect(gibsPixelToKelvin(255, 255, 255)).toBeCloseTo(C - 91.6, 0); // (-92.1, -91.1]
    expect(gibsPixelToKelvin(230, 230, 230)).toBeCloseTo(C - 79.6, 0); // (-80.1, -79.1]: a cold grey, not a warm one
    expect(gibsPixelToKelvin(255, 0, 0)).toBeCloseTo(C - 60.6, 0); // (-61.1, -60.1]
    expect(gibsPixelToKelvin(0, 255, 255)).toBeCloseTo(C - 19.35, 0); // (-19.6, -19.1]
    expect(gibsPixelToKelvin(150, 150, 150)).toBeCloseTo(C - 0.85, 0); // (-1.1, -0.6]
    expect(gibsPixelToKelvin(1, 1, 1)).toBeCloseTo(C + 57.4, 0); // (56.9, +inf)
  });
  it('tolerates PNG rounding and resampling by taking the nearest palette colour', () => {
    expect(Math.abs((gibsPixelToKelvin(253, 2, 1) ?? 0) - (C - 60.6))).toBeLessThanOrEqual(1);
    expect(Math.abs((gibsPixelToKelvin(1, 254, 254) ?? 0) - (C - 19.35))).toBeLessThanOrEqual(1);
  });
  it('reads a lone grey in the gaps of the warm greys as warm (a blend of two warm greys), not as a cold core', () => {
    expect(gibsPixelToKelvin(54, 54, 54) ?? 0).toBeGreaterThan(C + 30);
    expect(gibsPixelToKelvin(102, 102, 102) ?? 0).toBeGreaterThan(C + 10);
  });
  it('reads blends of neighbouring palette entries between them', () => {
    // Halfway between 197 grey (-18.85 C) and cyan (-19.35 C), and between yellow-green entries.
    expect(Math.abs((gibsPixelToKelvin(98, 226, 226) ?? 0) - (C - 19.1))).toBeLessThanOrEqual(1);
    expect(Math.abs((gibsPixelToKelvin(191, 242, 0) ?? 0) - (C - 48.1))).toBeLessThanOrEqual(1);
  });
  it('is undefined for the no-data colour', () => {
    expect(gibsPixelToKelvin(0, 0, 0)).toBeUndefined();
  });
});

describe('meteosatPixelToKelvin', () => {
  it('runs from warm (dark) to cold (bright) for both Meteosat layers', () => {
    for (const sat of ['mtg', 'iodc'] as const) {
      const warm = meteosatPixelToKelvin(20, sat);
      const cold = meteosatPixelToKelvin(200, sat);
      expect(warm).toBeGreaterThan(285);
      expect(cold).toBeLessThan(235);
      expect(meteosatPixelToKelvin(100, sat)).toBeLessThan(warm);
    }
  });
  it('reads opaque white (the coldest tops, beyond the scale) as the coldest', () => {
    for (const sat of ['mtg', 'iodc'] as const) expect(meteosatPixelToKelvin(255, sat)).toBeLessThan(meteosatPixelToKelvin(254, sat));
    expect(meteosatPixelToKelvin(255, 'iodc')).toBeLessThan(200);
  });
});

describe('cloudColour', () => {
  it('leaves warm surfaces transparent', () => {
    expect(cloudColour(273)[3]).toBe(0);
    expect(cloudColour(290)[3]).toBe(0);
  });
  it('greys low and mid cloud, faintly', () => {
    const [r, g, b, a] = cloudColour(255);
    expect(a).toBeGreaterThan(0);
    expect(a).toBeLessThan(0.6);
    expect(Math.max(r, g, b) - Math.min(r, g, b)).toBeLessThan(30);
  });
  it('colours cold tops, distinct and nearly opaque', () => {
    const c230 = cloudColour(230);
    const c200 = cloudColour(200);
    for (const [r, g, b, a] of [c230, c200]) {
      expect(a).toBeGreaterThan(0.6);
      expect(Math.max(r, g, b) - Math.min(r, g, b)).toBeGreaterThan(100);
    }
    expect(Math.abs(c230[0] - c200[0]) + Math.abs(c230[1] - c200[1]) + Math.abs(c230[2] - c200[2])).toBeGreaterThan(150);
  });
  it('gets more opaque as tops get colder', () => {
    expect(cloudColour(265)[3]).toBeLessThan(cloudColour(245)[3]);
    expect(cloudColour(245)[3]).toBeLessThan(cloudColour(210)[3]);
  });
});

function image(pixels: number[][]): {data: Uint8ClampedArray; width: number; height: number} {
  return {data: new Uint8ClampedArray(pixels.flat()), width: pixels.length, height: 1};
}

function expected(k: number, fade = 1): number[] {
  const [r, g, b, a] = cloudColour(k);
  return [r, g, b, Math.round(a * fade * 255)];
}

// recolour looks colours up in 0.25 K steps, so allow a few levels either way.
function near(actual: ArrayLike<number>, want: number[], tol = 3): void {
  want.forEach((v, i) => expect(Math.abs((actual[i] ?? NaN) - v)).toBeLessThanOrEqual(tol));
}

/** A GIBS tile from rows of [r, g, b] (all opaque). */
function tile(rows: number[][][]): {data: Uint8ClampedArray; width: number; height: number} {
  return {data: new Uint8ClampedArray(rows.flat().flatMap(([r, g, b]) => [r ?? 0, g ?? 0, b ?? 0, 255])), width: rows[0]?.length ?? 0, height: rows.length};
}

function alphaAt(img: {data: Uint8ClampedArray; width: number}, x: number, y: number): number {
  return img.data[(y * img.width + x) * 4 + 3] ?? NaN;
}

describe('recolour', () => {
  it('turns GIBS palette pixels into the cloud scale, warm ones transparent', () => {
    const img = image([[255, 0, 0, 255], [100, 100, 100, 255], [9, 9, 9, 0]]);
    recolour(img, 'gibs', () => 1);
    near(img.data.slice(0, 4), expected(gibsPixelToKelvin(255, 0, 0) ?? 0));
    expect(img.data[7]).toBe(0);
    expect(img.data[11]).toBe(0);
  });
  it('gives the same colour for the same temperature from either source', () => {
    const k = gibsPixelToKelvin(255, 0, 0) ?? 0; // about 212.5 K
    const grey = [...Array(255).keys()].reduce((best, g) => Math.abs(meteosatPixelToKelvin(g, 'mtg') - k) < Math.abs(meteosatPixelToKelvin(best, 'mtg') - k) ? g : best, 0);
    const a = image([[255, 0, 0, 255]]);
    const b = image([[grey, grey, grey, 255]]);
    recolour(a, 'gibs', () => 1);
    recolour(b, 'mtg', () => 1);
    const kb = meteosatPixelToKelvin(grey, 'mtg');
    expect(Math.abs(kb - k)).toBeLessThan(1);
    for (let i = 0; i < 4; i++) expect(Math.abs((a.data[i] ?? 0) - (b.data[i] ?? 0))).toBeLessThanOrEqual(12);
  });
  it('multiplies alpha by the row fade', () => {
    const img = {data: new Uint8ClampedArray([255, 0, 0, 255, 255, 0, 0, 255]), width: 1, height: 2};
    recolour(img, 'gibs', (row) => (row === 0 ? 1 : 0.5));
    const k = gibsPixelToKelvin(255, 0, 0) ?? 0;
    near([img.data[3] ?? NaN], [expected(k)[3] ?? NaN]);
    near([img.data[7] ?? NaN], [expected(k, 0.5)[3] ?? NaN], 2);
  });
  it('gives a cold core its cold greys back when it is ringed by the coldest colours', () => {
    // Dark red (-69.6 C) ring around cold greys 27, 54, 76 (-71.6, -72.6, -73.6 C).
    const R = [26, 0, 0];
    const g = (v: number): number[] => [v, v, v];
    const img = tile([
      [R, R, R, R, R],
      [R, g(27), g(54), g(27), R],
      [R, g(54), g(76), g(54), R],
      [R, g(27), g(54), g(27), R],
      [R, R, R, R, R],
    ]);
    recolour(img, 'gibs', () => 1);
    near(img.data.slice(6 * 4, 6 * 4 + 4), expected(C - 71.6));
    near(img.data.slice(12 * 4, 12 * 4 + 4), expected(C - 73.6));
  });
  it('does not spread a cold edge into warm greys beside it', () => {
    // Dark red, a cold grey, then warm greys 30-32 (about +45 C) that on the cold run would read near -71 C.
    const warm = tile([[[26, 0, 0], [5, 5, 5], ...Array.from({length: 20}, (_, i) => [30 + (i % 3), 30 + (i % 3), 30 + (i % 3)])]]);
    recolour(warm, 'gibs', () => 1);
    for (let x = 2; x < 22; x++) expect(alphaAt(warm, x, 0)).toBe(0);
    // A -79.6 C grey, then greys 170-174 (about -8 C): faint grey cloud, not red.
    const mid = tile([[[255, 0, 0], [230, 230, 230], ...Array.from({length: 20}, (_, i) => [170 + (i % 5), 170 + (i % 5), 170 + (i % 5)])]]);
    recolour(mid, 'gibs', () => 1);
    for (let x = 2; x < 22; x++) near(mid.data.slice(x * 4, x * 4 + 4), expected(gibsPixelToKelvin(170 + ((x - 2) % 5), 170 + ((x - 2) % 5), 170 + ((x - 2) % 5)) ?? 0));
    // The same over two dimensions: a cold band above a field of warm greys.
    const field = tile(Array.from({length: 8}, (_, y) => Array.from({length: 8}, (_, x) => (y === 0 ? [26, 0, 0] : y === 1 ? [5, 5, 5] : [40 + ((x + y) % 4), 40 + ((x + y) % 4), 40 + ((x + y) % 4)]))));
    recolour(field, 'gibs', () => 1);
    for (let y = 2; y < 8; y++) for (let x = 0; x < 8; x++) expect(alphaAt(field, x, y)).toBe(0);
  });
  it('keeps a warm eye inside a cold ring warm', () => {
    // A ring of -79.6 C grey around smoothly varying warm greys (about +15 C, none of them a cold-run grey).
    const vals = [100, 101, 103, 104, 105, 106, 107];
    const img = tile(Array.from({length: 9}, (_, y) => Array.from({length: 9}, (_, x) => {
      if (x === 0 || y === 0 || x === 8 || y === 8) return [230, 230, 230];
      const v = vals[(x + y) % vals.length] ?? 100;
      return [v, v, v];
    })));
    recolour(img, 'gibs', () => 1);
    for (let y = 1; y < 8; y++) for (let x = 1; x < 8; x++) expect(alphaAt(img, x, y)).toBe(0);
  });
  it('averages far-off colours from the decoded neighbours, whatever the scan order', () => {
    // Two adjacent far-off blends between a red and a green pixel: each takes its own good neighbour, mirrored.
    const row = [[255, 0, 0], [78, 6, 60], [78, 6, 60], [0, 234, 10]];
    const a = tile([row]);
    const b = tile([[...row].reverse()]);
    recolour(a, 'gibs', () => 1);
    recolour(b, 'gibs', () => 1);
    for (let x = 0; x < 4; x++) expect(Array.from(a.data.slice(x * 4, x * 4 + 4))).toEqual(Array.from(b.data.slice((3 - x) * 4, (3 - x) * 4 + 4)));
    near(a.data.slice(4, 8), expected(gibsPixelToKelvin(255, 0, 0) ?? 0));
  });
  it('leaves no-data Meteosat pixels transparent', () => {
    const img = image([[255, 255, 255, 0], [40, 40, 40, 0]]);
    recolour(img, 'iodc', () => 1);
    expect(img.data[3]).toBe(0);
    expect(img.data[7]).toBe(0);
  });
});
