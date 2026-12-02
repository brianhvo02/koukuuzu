// Satellite infrared recoloured to one clouds-only scale. Each pixel is read back to an estimated brightness temperature
// (kelvin), from GIBS's enhanced Band 13 palette or from EUMETView's Meteosat greyscale, and the temperature picks the
// colour: warm surfaces transparent, low and mid cloud faint grey, the coldest (highest) tops in colour.

export type CloudSource = 'gibs' | 'mtg' | 'iodc';

const C0 = 273.15;

// GIBS colormap `Clean_Longwave_Infrared_Window_Band` (v1.3, linked from the WMTS capabilities of the GOES-East, GOES-West
// and Himawari Band 13 layers alike), coldest first: 61 one-degree bins from (-92.1, -91.1] C, then 176 half-degree bins
// from (-31.1, -30.6] C, then (56.9, +inf) C. Colour 0,0,0 is its transparent no-data entry.
const GIBS_PALETTE =
  'ffffff7f007f8c0d8799198ea52696b2339dbf40a5cc4cadd959b4e566bcf272c3ff7fcbe6e6e6ccccccb1b1b19b9b9b8181816666664c4c4c3636361b1b1b0505051a00003300004d0000660000800000990000b30000cc0000e60000ff0000ff1a00ff3300ff4d00ff6600ff8000ff9900ffb300ffcc00ffe600ffff00e6ff00ccff00b3ff0099ff0080ff0066ff004dff0033ff001aff0000ff0000ea0a00d41300bf1d00aa2600953000803a006a4300554d004056002a6000156900007300007d000d7a001a8100268800338f004096004c9d0059a40066ab0073b20080b9008cc00099c700a6ce00b2d500bfdc00cce300d9ea00e6f100f2f800ffff' +
  'c5c5c5c4c4c4c2c2c2c1c1c1c0c0c0bfbfbfbdbdbdbcbcbcbbbbbbb9b9b9b8b8b8b7b7b7b5b5b5b4b4b4b3b3b3b2b2b2b0b0b0afafafaeaeaeacacacabababaaaaaaa9a9a9a7a7a7a6a6a6a5a5a5a3a3a3a2a2a2a1a1a19f9f9f9e9e9e9d9d9d9c9c9c9a9a9a9999999898989696969595959494949393939191919090908f8f8f8d8d8d8c8c8c8b8b8b8a8a8a8888888787878686868484848383838282828080807f7f7f7e7e7e7d7d7d7b7b7b7a7a7a7979797777777676767575757474747272727171717070706e6e6e6d6d6d6c6c6c6a6a6a6969696868686767676565656464646363636161616060605f5f5f5e5e5e5c5c5c5b5b5b5a5a5a5858585757575656565454545353535252525151514f4f4f4e4e4e4d4d4d4b4b4b4a4a4a4949494848484646464545454444444242424141414040403e3e3e3d3d3d3c3c3c3b3b3b3939393838383737373535353434343333333232323030302f2f2f2e2e2e2c2c2c2b2b2b2a2a2a2929292727272626262525252323232222222121211f1f1f1e1e1e1d1d1d1c1c1c1a1a1a1919191818181616161515151414141313131111111010100f0f0f0d0d0d0c0c0c0b0b0b090909080808070707060606040404030303020202010101';

/** Midpoint temperature (K) of palette entry i. */
function entryKelvin(i: number): number {
  if (i < 61) return C0 - 91.6 + i;
  if (i < 237) return C0 - 30.85 + 0.5 * (i - 61);
  return C0 + 57.4;
}

interface Entry {
  readonly r: number;
  readonly g: number;
  readonly b: number;
  readonly k: number;
}

const ENTRIES: readonly Entry[] = Array.from({length: GIBS_PALETTE.length / 6}, (_, i) => {
  const v = parseInt(GIBS_PALETTE.slice(i * 6, i * 6 + 6), 16);
  return {r: v >> 16, g: (v >> 8) & 255, b: v & 255, k: entryKelvin(i)};
});

// The palette has two grey runs: a coarse cold one from -80 to -71 C (230 down to 5) and a fine warm one from -19 C up
// (197 down to 1). The cold greys sit exactly in the gaps of the warm run, so on GIBS's resampled tiles a blend of two
// warm greys often lands on a cold one: a neutral grey of 197 or less is read as warm here, and `recolour` gives cold
// cores back their cold greys from their surroundings. Greys above 197 are only in the cold run.
const WARM_GREYS = ENTRIES.filter((e) => e.r === e.g && e.g === e.b && e.k > C0 - 20);
const COLD_GREYS = ENTRIES.filter((e) => e.r === e.g && e.g === e.b && e.k < C0 - 70 && e.k > C0 - 81);
const WARM_MAX = 197;

/** Temperature of a grey along a run of greys (sorted by grey), interpolated and clamped at its ends. */
function alongGreys(run: readonly Entry[], grey: number): number {
  const sorted = [...run].sort((a, b) => a.r - b.r);
  const first = sorted[0];
  const last = sorted[sorted.length - 1];
  if (!first || !last) return NaN;
  if (grey <= first.r) return first.k;
  if (grey >= last.r) return last.k;
  for (let i = 1; i < sorted.length; i++) {
    const hi = sorted[i];
    const lo = sorted[i - 1];
    if (hi && lo && grey <= hi.r) return lo.k + ((grey - lo.r) / (hi.r - lo.r)) * (hi.k - lo.k);
  }
  return last.k;
}

const WARM_LUT = Float64Array.from({length: 256}, (_, g) => alongGreys(WARM_GREYS, g));
const COLD_LUT = Float64Array.from({length: 256}, (_, g) => alongGreys(COLD_GREYS, g));
// Resampled tiles blend neighbouring palette colours, so a colour off the palette is read as the nearest point on the
// path from one entry to the next (both ends included). Grey-to-grey steps of the cold run that reach into the warm greys'
// range are left out, for the reason above.
const SEGMENTS = ENTRIES.slice(1).map((b, i) => [ENTRIES[i] ?? b, b] as const).filter(([a, b]) => !(COLD_GREYS.includes(a) && COLD_GREYS.includes(b) && Math.min(a.r, b.r) <= WARM_MAX));
// A colour far from every step (a blend of entries far apart, at a sharp edge) is still given its nearest reading, but
// `recolour` replaces it with its neighbours' mean. The memo keeps such readings negative.
const FAR = 20 ** 2;
const offPalette = new Map<number, number>();

function alongPalette(r: number, g: number, b: number): number {
  let best = Infinity;
  let k = NaN;
  for (const [p, q] of SEGMENTS) {
    const dr = q.r - p.r;
    const dg = q.g - p.g;
    const db = q.b - p.b;
    const t = Math.min(1, Math.max(0, ((r - p.r) * dr + (g - p.g) * dg + (b - p.b) * db) / (dr * dr + dg * dg + db * db)));
    const d = (p.r + t * dr - r) ** 2 + (p.g + t * dg - g) ** 2 + (p.b + t * db - b) ** 2;
    if (d < best) {
      best = d;
      k = p.k + t * (q.k - p.k);
    }
  }
  return best > FAR ? -k : k;
}

/** Signed reading: negative when the colour is far off the palette; NaN for no data. */
function gibsReading(r: number, g: number, b: number): number {
  if (r === 0 && g === 0 && b === 0) return NaN;
  if (r === g && g === b) return (r <= WARM_MAX ? WARM_LUT[r] : r === 255 ? ENTRIES[0]?.k : COLD_LUT[r]) ?? NaN;
  const key = (r << 16) | (g << 8) | b;
  let k = offPalette.get(key);
  if (k === undefined) {
    if (offPalette.size > 100_000) offPalette.clear();
    k = alongPalette(r, g, b);
    offPalette.set(key, k);
  }
  return k;
}

/** Brightness temperature (K) of a GIBS Band 13 pixel; undefined for the no-data colour. */
export function gibsPixelToKelvin(r: number, g: number, b: number): number | undefined {
  const k = gibsReading(r, g, b);
  return Number.isNaN(k) ? undefined : Math.abs(k);
}

// EUMETView's default WMS style for both Meteosat layers draws raw count 1 as #fefefe down to 255 as #010101; off the disk
// the PNG is transparent, and opaque white is the coldest tops beyond the scale. Count to temperature differs between the
// two instruments, so each layer has its own grey to kelvin curve, as knots [grey, K] joined straight. They were found
// from real tiles of the same hour and place (z4, five hours of one day, about 1.6 million pixel pairs per comparison;
// the tiles and scripts were never kept in the repository):
// - MTG (FCI 10.5 um) against GOES-East through GIBS's palette over 22.5-45 W, 41 S-41 N: quantile matching gives one
//   line, within 1 K (rms 0.5 K) from 296 K down to 216 K;
// - IODC (SEVIRI 10.8 um) against MTG's line over 0-45 E, where both are within 45 degrees of nadir (each half of the
//   overlap alone agrees): quantile matching gives two lines meeting at grey 172 (rms 0.8 K down to 245 K), and the
//   cold tops below that follow the paired-pixel medians both ways (grey for a temperature, temperature for a grey).
//   Himawari over 90-112 E, at the edge of IODC's disk, agrees only down to about 255 K (IODC sees colder there).
const METEOSAT_KNOTS: Record<'mtg' | 'iodc', readonly (readonly [number, number])[]> = {
  mtg: [[0, 302.98], [255, 192.0]],
  iodc: [[0, 299.85], [172, 244.0], [226, 219.5], [244, 208.5], [255, 197.0]],
};

/** Brightness temperature (K) of a Meteosat greyscale pixel (no-data pixels are transparent, so never get here). */
export function meteosatPixelToKelvin(grey: number, sat: 'mtg' | 'iodc'): number {
  const knots = METEOSAT_KNOTS[sat];
  for (let i = 1; i < knots.length; i++) {
    const lo = knots[i - 1];
    const hi = knots[i];
    if (lo && hi && (grey <= hi[0] || i === knots.length - 1)) return lo[1] + ((grey - lo[0]) / (hi[0] - lo[0])) * (hi[1] - lo[1]);
  }
  return NaN;
}

// The one scale, [K, r, g, b, alpha], linear between stops and clamped at the ends. Warmer than 273 K: nothing. Down to
// 241 K a slate grey that brightens and thickens (it reads as a shade over the light map and a haze over the dark one).
// From 240 K the tops are coloured: cyan, blue, green, yellow, red, and magenta for the coldest, near 190 K.
const STOPS: readonly (readonly [number, number, number, number, number])[] = [
  [190, 190, 30, 140, 0.88],
  [200, 225, 40, 40, 0.86],
  [208, 245, 205, 40, 0.82],
  [218, 40, 175, 75, 0.78],
  [228, 40, 105, 220, 0.72],
  [240, 60, 195, 230, 0.64],
  [241, 182, 192, 204, 0.56],
  [252, 160, 171, 184, 0.4],
  [264, 140, 150, 163, 0.2],
  [273, 130, 140, 154, 0],
];

/** Colour and alpha (0-1) of a brightness temperature on the clouds scale. */
export function cloudColour(kelvin: number): [r: number, g: number, b: number, a: number] {
  const first = STOPS[0];
  const last = STOPS[STOPS.length - 1];
  if (!first || !last || !(kelvin < last[0])) return [0, 0, 0, 0];
  if (kelvin <= first[0]) return [first[1], first[2], first[3], first[4]];
  for (let i = 1; i < STOPS.length; i++) {
    const hi = STOPS[i];
    const lo = STOPS[i - 1];
    if (!hi || !lo || kelvin > hi[0]) continue;
    const t = (kelvin - lo[0]) / (hi[0] - lo[0]);
    const mix = (j: 1 | 2 | 3): number => Math.round(lo[j] + t * (hi[j] - lo[j]));
    return [mix(1), mix(2), mix(3), lo[4] + t * (hi[4] - lo[4])];
  }
  return [0, 0, 0, 0];
}

interface Pixels {
  readonly data: Uint8ClampedArray;
  readonly width: number;
  readonly height: number;
}

// Cold cores. GIBS's coldest cores (-71 to -80 C) are cold-run greys inside a ring of dark red or pink, and on resampled
// tiles some of those greys read as warm (see WARM_MAX). Each connected patch of grey or reddish-grey pixels (blends of the
// cold greys with the dark reds) that is still read warm is given its cold reading only when it is a hole in cold cloud:
// - most of the pixels around it are cloud at least CORE_RING cold (more than are warmer, and more than the tile edge
//   stands in for): cores ringed by cold cloud qualify, warm greys bordered by the cyan and grey of warmer cloud do not;
// - it is a core, not a warm eye: at least CORE_EXACT of it is exactly a cold-run grey or reddish, or it is tiny.
// Anything else, such as warm greys beside a cold edge, stays as read.
const CORE_SEED = C0 - 60;
const CORE_RING = C0 - 40;
const CORE_RED = 48;
const CORE_EXACT = 0.25;
const CORE_TINY = 4;
const CORE_MAX = 20_000;
const COLD_EXACT = new Set(COLD_GREYS.map((e) => e.r));

/** The cold-run reading of a grey or reddish-grey pixel, or NaN if it is neither. */
function coldReading(r: number, g: number, b: number): number {
  if (Math.abs(g - b) > 3 || r - g > CORE_RED || r - g < -3) return NaN;
  const mean = Math.round((r + g + b) / 3);
  return mean > WARM_MAX ? NaN : (COLD_LUT[mean] ?? NaN);
}

function isCoreLike(r: number, g: number, b: number): boolean {
  return r - g > 3 || (r === g && g === b && COLD_EXACT.has(r));
}

/** Far-off colours take the mean of their decoded neighbours (read from `read`, written to `k`). */
function fillFar(k: Float64Array, read: Float64Array, width: number, height: number): void {
  for (let i = 0; i < k.length; i++) {
    const own = read[i] ?? NaN;
    if (!(own < 0)) continue;
    const x = i % width;
    const y = (i - x) / width;
    let sum = 0;
    let n = 0;
    for (let ny = Math.max(0, y - 1); ny <= Math.min(height - 1, y + 1); ny++) {
      for (let nx = Math.max(0, x - 1); nx <= Math.min(width - 1, x + 1); nx++) {
        const v = read[ny * width + nx] ?? NaN;
        if (v > 0) {
          sum += v;
          n++;
        }
      }
    }
    k[i] = n > 0 ? sum / n : -own;
  }
}

/** Gives enclosed cold cores their cold readings (see CORE_SEED). */
function fillCores(k: Float64Array, data: Uint8ClampedArray, width: number, height: number): void {
  const cold = new Float64Array(k.length).fill(NaN);
  for (let i = 0; i < k.length; i++) {
    const o = i * 4;
    if ((data[o + 3] ?? 0) !== 0 && !((k[i] ?? NaN) <= CORE_SEED)) cold[i] = coldReading(data[o] ?? 0, data[o + 1] ?? 0, data[o + 2] ?? 0);
  }
  const seen = new Uint8Array(k.length);
  const patch: number[] = [];
  const stack: number[] = [];
  for (let start = 0; start < k.length; start++) {
    if (seen[start] || Number.isNaN(cold[start] ?? NaN)) continue;
    patch.length = 0;
    stack.length = 0;
    stack.push(start);
    seen[start] = 1;
    let gaps = 0;
    let edge = 0;
    let border = 0;
    let coreLike = 0;
    while (stack.length > 0) {
      const i = stack.pop() ?? 0;
      patch.push(i);
      const o = i * 4;
      if (isCoreLike(data[o] ?? 0, data[o + 1] ?? 0, data[o + 2] ?? 0)) coreLike++;
      const x = i % width;
      const y = (i - x) / width;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= width || ny >= height) {
            edge++;
            continue;
          }
          const j = ny * width + nx;
          if (!Number.isNaN(cold[j] ?? NaN)) {
            if (!seen[j]) {
              seen[j] = 1;
              stack.push(j);
            }
          } else if ((k[j] ?? NaN) <= CORE_RING) border++;
          else gaps++;
        }
      }
    }
    const isCore = patch.length <= CORE_TINY || coreLike >= CORE_EXACT * patch.length;
    if (gaps >= border || edge >= border || patch.length > CORE_MAX || !isCore) continue;
    for (const i of patch) k[i] = cold[i] ?? NaN;
  }
}

/** GIBS temperatures for a tile, with far-off colours and cold cores fixed. NaN where there is no data. */
function gibsKelvins(px: Pixels): Float64Array {
  const {data, width, height} = px;
  const read = new Float64Array(width * height);
  for (let i = 0; i < read.length; i++) {
    const o = i * 4;
    read[i] = (data[o + 3] ?? 0) === 0 ? NaN : gibsReading(data[o] ?? 0, data[o + 1] ?? 0, data[o + 2] ?? 0);
  }
  const k = Float64Array.from(read);
  fillFar(k, read, width, height);
  fillCores(k, data, width, height);
  return k;
}

// The scale looked up in LUT_STEP kelvin steps from LUT_MIN (colder clamps to the first entry; 273 K and warmer is clear).
const LUT_MIN = 185;
const LUT_STEP = 0.25;
const LUT_SIZE = Math.ceil((273 - LUT_MIN) / LUT_STEP) + 1;
const LUT_RGB = new Uint8ClampedArray(LUT_SIZE * 3);
const LUT_ALPHA = new Float32Array(LUT_SIZE);
for (let i = 0; i < LUT_SIZE; i++) {
  const [r, g, b, a] = cloudColour(LUT_MIN + i * LUT_STEP);
  LUT_RGB[i * 3] = r;
  LUT_RGB[i * 3 + 1] = g;
  LUT_RGB[i * 3 + 2] = b;
  LUT_ALPHA[i] = a;
}

/** Recolours a tile in place onto the clouds scale; `fade(row)`, if given, multiplies each row's alpha. */
export function recolour(px: Pixels, source: CloudSource, fade?: (row: number) => number): void {
  const {data, width, height} = px;
  let kelvins: Float64Array;
  if (source === 'gibs') kelvins = gibsKelvins(px);
  else {
    kelvins = new Float64Array(width * height);
    for (let i = 0; i < kelvins.length; i++) kelvins[i] = (data[i * 4 + 3] ?? 0) === 0 ? NaN : meteosatPixelToKelvin(data[i * 4] ?? 0, source);
  }
  for (let y = 0; y < height; y++) {
    const f = fade ? fade(y) : 1;
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const o = i * 4;
      const k = kelvins[i] ?? NaN;
      const j = k < LUT_MIN ? 0 : Math.round((k - LUT_MIN) / LUT_STEP);
      if (!(j < LUT_SIZE)) {
        // Warm (or NaN: no data).
        data[o] = 0;
        data[o + 1] = 0;
        data[o + 2] = 0;
        data[o + 3] = 0;
        continue;
      }
      data[o] = LUT_RGB[j * 3] ?? 0;
      data[o + 1] = LUT_RGB[j * 3 + 1] ?? 0;
      data[o + 2] = LUT_RGB[j * 3 + 2] ?? 0;
      data[o + 3] = Math.round((LUT_ALPHA[j] ?? 0) * f * (data[o + 3] ?? 0));
    }
  }
}
