// X-Plane airspace.txt areas and atc.dat centre sectors, held in memory as map records.

import type {Airspace, AirspaceLimit} from 'kyouyuu/xplane/airspace';
import type {AptMeta} from 'kyouyuu/xplane/aptmeta';
import type {Controller} from 'kyouyuu/xplane/atc';
import {boundsReach, type Bounds} from '../map/bounds.ts';
import type {LatLon} from '../map/projection.ts';
import type {AirspaceKind} from '../nav/airspace.ts';
import type {MapData} from '../worker/api.ts';

/** An area held in memory with its ring, as MapData['airspaces'] wants it, plus what merging and culling need. */
export interface MemAirspace {
  name: string;
  kind: AirspaceKind;
  limits?: string;
  rings: LatLon[][];
  bounds: Bounds;
}

const KINDS: Readonly<Record<string, AirspaceKind>> = {A: 'A', B: 'B', C: 'C', D: 'D', CTR: 'ctr', R: 'restricted', P: 'prohibited', Q: 'danger'};

/** A→'A', B/C/D→same, CTR→'ctr', R→'restricted', P→'prohibited', Q→'danger'; anything else → undefined. */
export function xplaneKind(cls: string): AirspaceKind | undefined {
  return Object.hasOwn(KINDS, cls) ? KINDS[cls] : undefined;
}

/** The lowest and highest transition altitudes of the airports near an area. */
export interface NearTa {lowest: number; highest: number}

/** How far outside an area an airport still counts as near it. */
export const NEAR_AIRPORT_NM = 50;

/**
 * Same format as nav/airspace.ts limitsText: 'SFC–2,500', '19,500–FL660'. As Jeppesen writes them, a figure one foot
 * off a hundred is rounded to it (17,999 → 18,000), and a ceiling of 0 ft MSL, X-Plane's stand-in for "by NOTAM", is
 * NOTAM. X-Plane gives every limit in feet MSL with no flag for a level, so each side is read against the transition
 * altitudes of the airports near the area: 18,000 ft or more, or above the highest, is a flight level; below the
 * lowest is feet; anything else, or no airport near, is feet marked '?' (it may be a level there).
 */
export function xplaneLimits(floor: AirspaceLimit, ceiling: AirspaceLimit, near?: NearTa): string {
  const round = (ft: number) => (ft % 100 === 1 ? ft - 1 : ft % 100 === 99 ? ft + 1 : ft);
  const one = (l: AirspaceLimit) => {
    const ft = round(l.ft);
    if (l.ref === 'GND') return ft === 0 ? 'SFC' : `${ft.toLocaleString('en-US')} AGL`;
    if (ft >= 18000 || (near && ft > near.highest)) return `FL${Math.round(ft / 100)}`;
    // Sea level is never a level.
    return ft.toLocaleString('en-US') + (ft === 0 || (near && ft < near.lowest) ? '' : '?');
  };
  return `${one(floor)}–${ceiling.ref === 'MSL' && ceiling.ft === 0 ? 'NOTAM' : one(ceiling)}`;
}

/** Whether a point lies inside the ring or within NEAR_AIRPORT_NM of its edge, measured flat about the point (fine at 50 nm). */
function nearRing(ring: readonly LatLon[], p: LatLon): boolean {
  const k = Math.cos((p.lat * Math.PI) / 180);
  // Each corner's longitude taken within 180° of the point's, so a ring across 180° stays whole around it.
  const xy = ring.map((c) => ({x: (c.lon + 360 * Math.round((p.lon - c.lon) / 360) - p.lon) * 60 * k, y: (c.lat - p.lat) * 60}));
  let inside = false;
  for (let i = 0, j = xy.length - 1; i < xy.length; j = i++) {
    const a = xy[i]!, b = xy[j]!;
    if (a.y > 0 !== b.y > 0 && 0 < ((b.x - a.x) * (0 - a.y)) / (b.y - a.y) + a.x) inside = !inside;
    const dx = b.x - a.x, dy = b.y - a.y;
    const t = Math.max(0, Math.min(1, -(a.x * dx + a.y * dy) / (dx * dx + dy * dy || 1)));
    if (Math.hypot(a.x + t * dx, a.y + t * dy) <= NEAR_AIRPORT_NM) return true;
  }
  return inside;
}

function spread(airports: Iterable<AptMeta>, ring: readonly LatLon[]): NearTa | undefined {
  let lowest = Infinity;
  let highest = -Infinity;
  for (const a of airports) {
    const ta = a.transitionAltitudeFt;
    if (ta === null || !nearRing(ring, a)) continue;
    lowest = Math.min(lowest, ta);
    highest = Math.max(highest, ta);
  }
  return highest >= lowest ? {lowest, highest} : undefined;
}

/** The transition altitudes of the airports (with one) inside the ring or within NEAR_AIRPORT_NM of its edge; undefined with none. */
export function nearTransitionAltitudes(ring: readonly LatLon[], airports: Iterable<AptMeta>): NearTa | undefined {
  return spread(airports, ring);
}

/** Airports with a transition altitude in 1° cells, keyed `lat,lon` by the cell's south-west corner. */
function airportCells(airports: Iterable<AptMeta>): Map<string, AptMeta[]> {
  const cells = new Map<string, AptMeta[]>();
  for (const a of airports) {
    if (a.transitionAltitudeFt === null) continue;
    const key = `${Math.floor(a.lat)},${Math.floor(a.lon) === 180 ? -180 : Math.floor(a.lon)}`;
    const cell = cells.get(key);
    if (cell) cell.push(a);
    else cells.set(key, [a]);
  }
  return cells;
}

/** The airports in the cells under an area's bounds widened by NEAR_AIRPORT_NM. */
function* airportsAround(cells: Map<string, AptMeta[]>, b: Bounds): Generator<AptMeta> {
  const pad = NEAR_AIRPORT_NM / 60;
  const south = Math.max(-90, b.south - pad);
  const north = Math.min(90, b.north + pad);
  const cos = Math.cos((Math.min(89, Math.max(Math.abs(south), Math.abs(north))) * Math.PI) / 180);
  const lonPad = pad / cos;
  const span = (b.east >= b.west ? b.east - b.west : b.east + 360 - b.west) + 2 * lonPad;
  const lons: number[] = [];
  if (span >= 358) for (let lon = -180; lon < 180; lon++) lons.push(lon);
  else for (let i = Math.floor(b.west - lonPad); i <= Math.floor(b.west - lonPad + span); i++) lons.push(((((i + 180) % 360) + 360) % 360) - 180);
  for (let lat = Math.floor(south); lat <= Math.floor(north); lat++) for (const lon of lons) yield* cells.get(`${lat},${lon}`) ?? [];
}

/** The box around rings; one that crosses 180° has its west above its east. */
function ringBounds(rings: readonly (readonly LatLon[])[]): Bounds {
  let north = -90;
  let south = 90;
  let min = Infinity;
  let max = -Infinity;
  for (const ring of rings) {
    // Each corner's longitude within 180° of the one before, so the ring's span is its true width.
    let lon = 0;
    ring.forEach((p, i) => {
      if (i === 0) lon = p.lon;
      else {
        let d = p.lon - ring[i - 1]!.lon;
        if (d > 180) d -= 360;
        if (d < -180) d += 360;
        lon += d;
      }
      north = Math.max(north, p.lat);
      south = Math.min(south, p.lat);
      min = Math.min(min, lon);
      max = Math.max(max, lon);
    });
  }
  const wrap = (v: number) => ((((v + 180) % 360) + 360) % 360) - 180;
  if (max - min >= 360) return {north, south, east: 180, west: -180};
  return {north, south, east: wrap(max), west: wrap(min)};
}

/**
 * With no airport near an area, the nearest one anywhere, when its transition altitude is 18,000 ft or more: nothing
 * below 18,000 ft can be a level there (US and Canadian waters far offshore keep plain feet). Otherwise undefined.
 */
function highNearest(airports: readonly AptMeta[], ring: readonly LatLon[]): NearTa | undefined {
  // The centre, with each corner's longitude taken within 180° of the first so a ring across 180° stays whole.
  const lon0 = ring[0]?.lon ?? 0;
  const c = ring.reduce((t, p) => ({lat: t.lat + p.lat / ring.length, lon: t.lon + (p.lon + 360 * Math.round((lon0 - p.lon) / 360)) / ring.length}), {lat: 0, lon: 0});
  const rad = Math.PI / 180;
  let best: AptMeta | undefined;
  let bestH = Infinity;
  for (const a of airports) {
    const h = Math.sin(((a.lat - c.lat) * rad) / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(c.lat * rad) * Math.sin(((a.lon - c.lon) * rad) / 2) ** 2;
    if (h < bestH) [best, bestH] = [a, h];
  }
  const ta = best?.transitionAltitudeFt;
  return ta != null && ta >= 18000 ? {lowest: ta, highest: ta} : undefined;
}

/** X-Plane's areas as map records; `airports` (earth_aptmeta.dat) decide which limits read as flight levels. */
export function xplaneAirspaces(list: readonly Airspace[], airports: ReadonlyMap<string, AptMeta> = new Map()): MemAirspace[] {
  const cells = airportCells(airports.values());
  const withTa = [...cells.values()].flat();
  const out: MemAirspace[] = [];
  for (const a of list) {
    const kind = xplaneKind(a.class);
    if (!kind) continue;
    const bounds = ringBounds([a.ring]);
    out.push({name: a.name, kind, limits: xplaneLimits(a.floor, a.ceiling, spread(airportsAround(cells, bounds), a.ring) ?? highNearest(withTa, a.ring)), rings: [a.ring], bounds});
  }
  return out;
}

/** Controllers with role 'ctr': one MemAirspace per controller, kind 'sector', name `${name} ${freqs}`, rings = its areas. */
export function xplaneSectors(list: readonly Controller[]): MemAirspace[] {
  const out: MemAirspace[] = [];
  for (const c of list) {
    if (c.role !== 'ctr' || c.areas.length === 0) continue;
    const freqs = c.khz.slice(0, 3).map((k) => (k / 1000).toFixed(3));
    const rings = c.areas.map((a) => a.ring);
    out.push({name: [c.name, ...freqs].join(' '), kind: 'sector', rings, bounds: ringBounds(rings)});
  }
  return out;
}

/** The areas whose bounds come within radiusNm of centre, as MapData['airspaces'] entries; rings as given (the scene keeps one across 180°). */
export function memAirspacesNear(list: readonly MemAirspace[], centre: LatLon, radiusNm: number): MapData['airspaces'] {
  return list.filter((a) => boundsReach(a.bounds, centre, radiusNm)).map(({name, kind, limits, rings}) => ({name, kind, rings, limits}));
}
