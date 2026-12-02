// Obstacles (Obstacle*.J3N in the navigation database): towers, buildings, chimneys and the
// like, in files by height above ground (ObstacleGE1000, Obstacle400to1000, 200to400, 100to200,
// 50to100; Obstacle.J3N has them all). 40-byte records sorted by latitude, so the map reads
// only the band of latitudes on screen.
//
//   u32 number, u32 table, i32 -1, u32 0, i32 latitude, i32 longitude (2⁻²³ degree),
//   u16 feet above sea level, u16 feet above ground, u8 kind, u8 lighting (the FAA's letters:
//   R red, D dual, H high-intensity white, M medium, S, F, C, W, L lit; N none, U unknown) …

import {project, type LatLon} from '../map/projection.ts';
import {DEGREE, type J3nTable} from './j3n.ts';

export interface Obstacle {
  lat: number;
  lon: number;
  /** Top, feet above sea level. */
  msl: number;
  /** Height, feet above ground. */
  agl: number;
  lit: boolean;
}

const RECORD = 40;

export function decodeObstacle(record: Uint8Array): Obstacle {
  const v = new DataView(record.buffer, record.byteOffset, record.byteLength);
  const light = String.fromCharCode(record[29]!);
  return {lat: v.getInt32(16, true) / DEGREE, lon: v.getInt32(20, true) / DEGREE, msl: v.getUint16(24, true), agl: v.getUint16(26, true), lit: light !== 'N' && light !== 'U' && light !== '\0'};
}

/** The obstacles within `radiusNm` of a point: the first record at the band's south edge by binary search, then the band read in one go. */
export async function obstaclesNear(table: J3nTable, file: Blob, centre: LatLon, radiusNm: number): Promise<Obstacle[]> {
  if (table.recordSize !== RECORD || table.count === 0) return [];
  const at = (i: number) => table.recordsOffset + i * RECORD;
  const latOf = async (i: number) => new DataView(await file.slice(at(i) + 16, at(i) + 20).arrayBuffer()).getInt32(0, true) / DEGREE;
  const first = async (lat: number) => {
    let [lo, hi] = [0, table.count];
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if ((await latOf(mid)) < lat) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };
  const [from, to] = await Promise.all([first(centre.lat - radiusNm / 60), first(centre.lat + radiusNm / 60)]);
  if (from >= to) return [];
  const bytes = new Uint8Array(await file.slice(at(from), at(to)).arrayBuffer());
  const out: Obstacle[] = [];
  for (let i = 0; i < to - from; i++) {
    const o = decodeObstacle(bytes.subarray(i * RECORD, (i + 1) * RECORD));
    const {x, y} = project(o.lat, o.lon, centre);
    if (Math.hypot(x, y) <= radiusNm) out.push(o);
  }
  return out;
}

/** Each height band's file, by the least height above ground in it, tallest first. */
const BANDS = [
  ['obstaclege1000.j3n', 1000],
  ['obstacle400to1000.j3n', 400],
  ['obstacle200to400.j3n', 200],
  ['obstacle100to200.j3n', 100],
  ['obstacle50to100.j3n', 50],
] as const;

/** The files (by lower-case name, of those given) holding the obstacles at least `minAgl` feet tall. */
export function obstacleFiles(names: readonly string[], minAgl: number): string[] {
  return BANDS.filter(([name, least]) => least >= minAgl && names.includes(name)).map(([name]) => name);
}
