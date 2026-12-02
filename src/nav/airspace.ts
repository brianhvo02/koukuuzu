// Airspace from the navigation database: controlled airspace (CtrlArsp, table 13, 208-byte
// records), special use airspace (SUArsp, table 14, 176-byte records), and their boundaries
// in the .J3G file beside each table (80-byte records). An airspace record names the run of
// boundary records that outline it.

import type {LatLon} from '../map/projection.ts';
import {DEGREE} from './j3n.ts';

export type AirspaceKind = 'A' | 'B' | 'C' | 'D' | 'restricted' | 'prohibited' | 'warning' | 'danger' | 'alert' | 'moa' | 'adiz' | 'sfr' | 'fir' | 'ctr' | 'sector';

export interface NavAirspace {
  name: string;
  kind: AirspaceKind;
  /** Degrees. */
  bounds: {north: number; south: number; east: number; west: number};
  /** The run of boundary records in the .J3G file. */
  start: number;
  count: number;
  /** Undefined when not given, or given by a code not yet understood. */
  floor?: AltitudeLimit;
  ceiling?: AltitudeLimit;
}

/** A vertical limit: feet above sea level or the ground, a flight level (in feet), or a named limit. */
export type AltitudeLimit = {feet: number; ref: 'MSL' | 'AGL' | 'FL'} | 'SFC' | 'GND' | 'UNL' | 'NOTAM';

/**
 * A u32 vertical limit: 24 bits of feet and a reference byte (0 MSL, 1 AGL, 2 flight level).
 * The top of the 24-bit range holds codes: 0x7ffffe surface, 0x7ffffd unlimited, 0x7ffffc as
 * notified by NOTAM, 0x7ffffb ground, 0x7fffff not specified. 0x7ffff6 and 0x7ffff5, on three
 * areas in all, are left undefined.
 */
export function decodeLimit(value: number): AltitudeLimit | undefined {
  const feet = value & 0xffffff;
  const ref = (['MSL', 'AGL', 'FL'] as const)[value >>> 24];
  if (feet === 0x7ffffe) return 'SFC';
  if (feet === 0x7ffffd) return 'UNL';
  if (feet === 0x7ffffc) return 'NOTAM';
  if (feet === 0x7ffffb) return 'GND';
  if (feet >= 0x7f0000 || !ref) return undefined;
  return {feet, ref};
}

/**
 * Floor to ceiling, as "SFC–7,000" or "FL200–FL230". "Above 500" is stored as 501 and
 * "below 14,000" as 13,999; both read as the round figure, as charts print them.
 */
export function limitsText(floor: AltitudeLimit | undefined, ceiling: AltitudeLimit | undefined): string | undefined {
  if (!floor || !ceiling) return undefined;
  const one = (l: AltitudeLimit) => {
    if (typeof l === 'string') return l;
    const feet = l.feet % 100 === 1 ? l.feet - 1 : l.feet % 100 === 99 ? l.feet + 1 : l.feet;
    if (l.ref === 'FL') return `FL${Math.round(feet / 100)}`;
    return feet.toLocaleString('en-US') + (l.ref === 'AGL' ? ' AGL' : '');
  };
  return `${one(floor)}–${one(ceiling)}`;
}

export interface BoundarySegment {
  /** How the boundary leaves this point for the next. A circle has no point, only its centre and radius. */
  via: 'great-circle' | 'rhumb' | 'clockwise' | 'anticlockwise' | 'circle';
  /** The last segment of a ring: it runs back to the ring's first point. */
  last: boolean;
  lat: number;
  lon: number;
  /** Arcs and circles. */
  centre?: LatLon;
  /** Circles. */
  radiusNm?: number;
}

const view = (r: Uint8Array) => new DataView(r.buffer, r.byteOffset, r.byteLength);
const deg = (v: DataView, at: number) => v.getInt32(at, true) / DEGREE;

/** The fields both tables share; `limits` is where the floor and the ceiling after it are. */
function common(r: Uint8Array, strings: readonly string[], limits: number) {
  const v = view(r);
  return {
    name: strings[v.getInt32(16, true)] ?? '',
    bounds: {north: deg(v, 48), south: deg(v, 52), east: deg(v, 56), west: deg(v, 60)},
    start: v.getUint32(64, true),
    count: v.getUint32(68, true),
    floor: decodeLimit(v.getUint32(limits, true)),
    ceiling: decodeLimit(v.getUint32(limits + 4, true)),
  };
}

/** Controlled airspace; only classes B, C and D (the class letter is at 177), else undefined. */
export function decodeControlledAirspace(r: Uint8Array, strings: readonly string[]): NavAirspace | undefined {
  const cls = String.fromCharCode(r[177] ?? 0);
  if (cls !== 'B' && cls !== 'C' && cls !== 'D') return undefined;
  const {name, ...rest} = common(r, strings, 104);
  return {name, kind: cls, ...rest};
}

/**
 * Special use airspace types (byte 35), numbered from 1, checked against W-105A, R-5002G, A-220 and P-75. Past 25 the order no
 * longer matches; 34 holds the US special flight rules areas (the DC SFRA and FRZ, the 60 NM
 * DCA ring, the Hudson and East River Exclusions), 41 records in all.
 */
const SPECIAL_USE: Readonly<Record<number, AirspaceKind>> = {2: 'adiz', 3: 'alert', 7: 'danger', 8: 'moa', 9: 'prohibited', 10: 'restricted', 14: 'warning', 34: 'sfr'};

/** Special use airspace of a kind the map draws, else undefined. */
export function decodeSpecialUseAirspace(r: Uint8Array, strings: readonly string[]): NavAirspace | undefined {
  const kind = SPECIAL_USE[r[35] ?? 0];
  if (!kind) return undefined;
  const {name, ...rest} = common(r, strings, 96);
  return {name, kind, ...rest};
}

/**
 * A flight information region (FIROnly, 168-byte records), or undefined for an upper region
 * (UIR) alone. The low digit of byte 36 is 1 for a FIR, 2 for a UIR, 3 for both; their limits
 * (FIR ceiling, UIR floor and ceiling) are at 80, 84 and 88. The UIRs mostly repeat the FIRs' outlines.
 */
export function decodeFir(r: Uint8Array, strings: readonly string[]): NavAirspace | undefined {
  if (((r[36] ?? 0) & 0x01) === 0) return undefined;
  const {name, bounds, start, count} = common(r, strings, 80);
  return {name, kind: 'fir', bounds, start, count};
}

/** One boundary record: u16 at 16 is how the boundary goes on (bits below), u16 at 18 a circle's radius in tenths of a NM. */
export function decodeBoundary(r: Uint8Array): BoundarySegment {
  const v = view(r);
  const bits = v.getUint16(16, true);
  const via: BoundarySegment['via'] = bits & 2 ? 'circle' : bits & 32 ? 'clockwise' : bits & 16 ? 'anticlockwise' : bits & 8 ? 'rhumb' : 'great-circle';
  const seg: BoundarySegment = {via, last: (bits & 64) !== 0, lat: deg(v, 20), lon: deg(v, 24)};
  if (via === 'circle' || via === 'clockwise' || via === 'anticlockwise') seg.centre = {lat: deg(v, 28), lon: deg(v, 32)};
  if (via === 'circle') seg.radiusNm = v.getUint16(18, true) / 10;
  return seg;
}

/** A .J3G file: the 20-byte header of a .J3N table, then fixed-size records. Reads only what is asked for. */
export async function openJ3g(file: Blob): Promise<{count: number; read(start: number, count: number): Promise<BoundarySegment[]>}> {
  const v = new DataView(await file.slice(0, 20).arrayBuffer());
  const size = v.byteLength === 20 ? v.getUint32(8, true) : 0;
  const total = v.byteLength === 20 ? v.getUint32(12, true) : 0;
  const offset = v.byteLength === 20 ? v.getUint32(16, true) : 0;
  if (v.byteLength < 20 || v.getUint32(0, true) !== 1 || size === 0 || offset + size * total !== file.size) {
    throw new Error('Not an airspace boundary file: its records do not fill the file');
  }
  return {
    count: total,
    async read(start, count) {
      const n = Math.max(0, Math.min(count, total - start));
      const bytes = new Uint8Array(await file.slice(offset + start * size, offset + (start + n) * size).arrayBuffer());
      return Array.from({length: n}, (_, i) => decodeBoundary(bytes.subarray(i * size, (i + 1) * size)));
    },
  };
}

const RAD = Math.PI / 180;
/** Degrees of arc between points drawn along arcs and circles. */
const STEP = 5;

/** Points `radius` NM from `centre` on a bearing (degrees true), on a flat local projection. */
function offset(centre: LatLon, bearing: number, radius: number): LatLon {
  return {lat: centre.lat + (radius * Math.cos(bearing * RAD)) / 60, lon: centre.lon + (radius * Math.sin(bearing * RAD)) / (60 * Math.cos(centre.lat * RAD))};
}

function polar(centre: LatLon, p: LatLon): {bearing: number; radius: number} {
  const x = (p.lon - centre.lon) * 60 * Math.cos(centre.lat * RAD);
  const y = (p.lat - centre.lat) * 60;
  return {bearing: Math.atan2(x, y) / RAD, radius: Math.hypot(x, y)};
}

/** The points along an arc from `from` to `to` round `centre`, `from` included and `to` left out. */
function arc(from: LatLon, to: LatLon, centre: LatLon, clockwise: boolean): LatLon[] {
  const a = polar(centre, from);
  const b = polar(centre, to);
  const turn = (((clockwise ? b.bearing - a.bearing : a.bearing - b.bearing) % 360) + 360) % 360 || 360;
  const steps = Math.max(1, Math.ceil(turn / STEP));
  return Array.from({length: steps}, (_, i) => (i === 0 ? {lat: from.lat, lon: from.lon} : offset(centre, a.bearing + ((clockwise ? 1 : -1) * turn * i) / steps, a.radius + ((b.radius - a.radius) * i) / steps)));
}

/** An airspace's boundary as rings of points, arcs and circles drawn as short straight steps. */
export function outline(segments: readonly BoundarySegment[]): LatLon[][] {
  const rings: LatLon[][] = [];
  let ring: BoundarySegment[] = [];
  const flush = () => {
    const points: LatLon[] = [];
    ring.forEach((s, i) => {
      const next = ring[i + 1] ?? ring[0]!;
      if ((s.via === 'clockwise' || s.via === 'anticlockwise') && s.centre) points.push(...arc(s, next, s.centre, s.via === 'clockwise'));
      else points.push({lat: s.lat, lon: s.lon});
    });
    if (points.length > 0) rings.push(points);
    ring = [];
  };
  for (const s of segments) {
    if (s.via === 'circle') {
      if (s.centre && s.radiusNm) rings.push(Array.from({length: 360 / STEP}, (_, i) => offset(s.centre!, i * STEP, s.radiusNm!)));
      if (s.last) flush();
      continue;
    }
    ring.push(s);
    if (s.last) flush();
  }
  flush();
  return rings;
}
