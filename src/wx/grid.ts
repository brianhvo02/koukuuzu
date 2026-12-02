import {flToHpaLevel} from 'kyouyuu/atmosphere';

export type Bbox = {north: number; south: number; west: number; east: number};
export type GridPoint = {row: number; col: number; lat: number; lon: number};

const NX = 360;
const MAX_LAT = 85;

/**
 * GFS 1-degree grid points inside a lat/lon bbox, thinned to every `strideDeg`-th row/col. Row r = (90 - r) N,
 * col c = c E for c <= 180 else c - 360. Poles and |lat| > 85 are skipped. west > east means the bbox crosses
 * the antimeridian. Index a WindField's u/v as row * 360 + col.
 */
export function windGridPoints(bbox: Bbox, strideDeg: number): GridPoint[] {
  const stride = Math.max(1, Math.round(strideDeg));
  const lat0 = Math.max(Math.min(bbox.south, bbox.north), -MAX_LAT);
  const lat1 = Math.min(Math.max(bbox.south, bbox.north), MAX_LAT);
  const colAt = (lon: number): number => ((Math.round(lon) % NX) + NX) % NX;
  const west = Math.ceil(bbox.west);
  let east = Math.floor(bbox.east);
  if (east - west >= 360) east = west + 359; // a world-wide span must not repeat a column
  if (east < west) east += 360; // crosses antimeridian
  const out: GridPoint[] = [];
  // Thin on absolute grid lines so points stay put as the viewport pans.
  for (let lat = Math.ceil(lat0); lat <= lat1; lat++) {
    const row = 90 - lat;
    if (row <= 0 || row >= 180 || row % stride !== 0) continue;
    for (let lon = west; lon <= east; lon++) {
      const col = colAt(lon);
      if (col % stride !== 0) continue;
      out.push({row, col, lat, lon: col > 180 ? col - NX : col});
    }
  }
  return out;
}

/**
 * Degrees between wind barbs so they come about `spacingPx` apart, given how many pixels a degree of latitude
 * takes on screen: whole degrees (GFS grid points) while a degree is smaller than the spacing, then halving
 * steps (1/2, 1/4, … down to 1/256) once zoomed in past that, which fall between grid points.
 */
export function barbStepDeg(pxPerDeg: number, spacingPx: number): number {
  const deg = spacingPx / pxPerDeg;
  if (deg >= Math.SQRT1_2) return Math.max(1, Math.round(deg));
  return Math.max(1 / 256, 2 ** Math.round(Math.log2(deg)));
}

/**
 * Points on whole multiples of `stepDeg` inside a lat/lon bbox (west > east, or east past 180, crosses the
 * antimeridian), longitudes given in −180..180. Fixed multiples keep the points in place as the map pans.
 * |lat| > 85 is skipped, as on the grid.
 */
export function windLattice(bbox: Bbox, stepDeg: number): {lat: number; lon: number}[] {
  const lat0 = Math.max(Math.min(bbox.south, bbox.north), -MAX_LAT);
  const lat1 = Math.min(Math.max(bbox.south, bbox.north), MAX_LAT);
  let east = bbox.east;
  if (east < bbox.west) east += 360;
  const out: {lat: number; lon: number}[] = [];
  for (let i = Math.ceil(lat0 / stepDeg); i * stepDeg <= lat1; i++) {
    for (let j = Math.ceil(bbox.west / stepDeg); j * stepDeg <= east; j++) {
      const lon = ((((j * stepDeg + 180) % 360) + 360) % 360) - 180;
      out.push({lat: i * stepDeg, lon});
    }
  }
  return out;
}

/**
 * The wind at any position, blended from the four 1-degree grid points around it (row 0 at 90 N, column 0 at
 * 0 E going east). Undefined where any of them has no value.
 */
export function windAt(field: {nx: number; ny: number; u: ArrayLike<number>; v: ArrayLike<number>}, lat: number, lon: number): {u: number; v: number} | undefined {
  const y = Math.min(Math.max(90 - lat, 0), field.ny - 1);
  const x = ((lon % field.nx) + field.nx) % field.nx;
  const r0 = Math.min(Math.floor(y), field.ny - 2), c0 = Math.floor(x) % field.nx;
  const r1 = r0 + 1, c1 = (c0 + 1) % field.nx;
  const fy = y - r0, fx = x - Math.floor(x);
  const at = (a: ArrayLike<number>): number => (a[r0 * field.nx + c0] * (1 - fx) + a[r0 * field.nx + c1] * fx) * (1 - fy) + (a[r1 * field.nx + c0] * (1 - fx) + a[r1 * field.nx + c1] * fx) * fy;
  const [u, v] = [at(field.u), at(field.v)];
  return Number.isFinite(u) && Number.isFinite(v) ? {u, v} : undefined;
}

const FLS = [50, 100, 180, 240, 300, 340, 390, 450];

/** The selectable flight levels, each mapped to the nearest GFS pressure level. */
export function flightLevelChoices(): {fl: number; hpa: number; label: string}[] {
  return FLS.map((fl) => {
    const hpa = flToHpaLevel(fl);
    return {fl, hpa, label: `FL${fl} → ${hpa} hPa`};
  });
}
