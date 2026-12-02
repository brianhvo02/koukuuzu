// Airport (table 5, 120-byte records) and Runway (table 6, 104-byte records) from the
// navigation database. Field offsets were worked out against known values (KJFK, LFBE).

import {DEGREE, text} from './j3n.ts';

export interface NavAirport {
  /** Record number; runways and frequencies refer to their airport by it. */
  key: number;
  ident: string;
  /** ICAO region, e.g. "K6". */
  region: string;
  lat: number;
  lon: number;
  elevationFt: number;
  /** Degrees, east positive; not given for minor airfields (LowUseApt). */
  magneticVariation: number | undefined;
  iata: string;
  state: string;
  country: string;
  name: string;
  city: string;
}

export interface NavRunway {
  /** Record number; an ILS names the runway end it serves by it. */
  key: number;
  airportKey: number;
  airport: string;
  ident: string;
  /** Threshold position. */
  lat: number;
  lon: number;
  lengthFt: number;
  widthFt: number;
  magneticBearing: number;
  trueBearing: number;
  touchdownZoneElevationFt: number;
  displacedThresholdFt: number;
}

const view = (r: Uint8Array) => new DataView(r.buffer, r.byteOffset, r.byteLength);

export function decodeAirport(r: Uint8Array, strings: readonly string[]): NavAirport {
  const v = view(r);
  return {
    key: v.getUint32(0, true),
    ident: text(r, 24, 8),
    region: text(r, 33, 3),
    lat: v.getInt32(16, true) / DEGREE,
    lon: v.getInt32(20, true) / DEGREE,
    elevationFt: v.getInt16(36, true),
    magneticVariation: v.getInt16(38, true) / 10,
    iata: text(r, 56, 4),
    state: text(r, 60, 4),
    country: text(r, 64, 4),
    name: strings[v.getUint32(72, true)] ?? '',
    city: strings[v.getUint32(80, true)] ?? '',
  };
}

/** A minor airfield (LowUseApt, table 20, 128-byte records): fewer fields than Airport. */
export function decodeLowUseAirport(r: Uint8Array, strings: readonly string[]): NavAirport {
  const v = view(r);
  return {
    key: v.getUint32(0, true),
    ident: text(r, 24, 8),
    region: '',
    lat: v.getInt32(16, true) / DEGREE,
    lon: v.getInt32(20, true) / DEGREE,
    elevationFt: v.getInt16(36, true),
    magneticVariation: undefined,
    iata: '',
    state: text(r, 56, 4),
    country: '',
    name: strings[v.getUint32(88, true)] ?? '',
    city: strings[v.getUint32(96, true)] ?? '',
  };
}

export function decodeRunway(r: Uint8Array): NavRunway {
  const v = view(r);
  return {
    key: v.getUint32(0, true),
    airportKey: v.getUint32(56, true),
    airport: text(r, 64, 6),
    ident: text(r, 24, 8),
    lat: v.getInt32(16, true) / DEGREE,
    lon: v.getInt32(20, true) / DEGREE,
    lengthFt: v.getUint16(70, true),
    widthFt: v.getUint16(72, true),
    magneticBearing: v.getUint16(74, true) / 10,
    trueBearing: v.getUint16(76, true) / 10,
    touchdownZoneElevationFt: v.getInt16(82, true),
    displacedThresholdFt: v.getUint16(84, true),
  };
}

export interface RunwayPair {
  /** "04L/22R", or one ident when its reciprocal isn't listed. */
  idents: string;
  lengthFt: number;
  widthFt: number;
  /** Each end with the true bearing it is flown on, for wind components. */
  ends: {ident: string; trueBearing: number}[];
}

/** The ident a runway end's reciprocal has: 18 headings round, L and R swapped. */
function reciprocal(ident: string): string | undefined {
  const m = /^(\d{1,2})([LRC]?)$/.exec(ident);
  if (!m) return undefined;
  const number = ((Number(m[1]) + 17) % 36) + 1;
  const side = m[2] === 'L' ? 'R' : m[2] === 'R' ? 'L' : m[2]!;
  return `${String(number).padStart(2, '0')}${side}`;
}

/** Runway ends paired with their reciprocals, as pilots name runways, lower number first. */
export function runwayPairs(ends: readonly NavRunway[]): RunwayPair[] {
  const sorted = [...ends].sort((a, b) => a.ident.localeCompare(b.ident, 'en', {numeric: true}));
  const used = new Set<NavRunway>();
  const out: RunwayPair[] = [];
  for (const end of sorted) {
    if (used.has(end)) continue;
    used.add(end);
    const other = sorted.find((e) => !used.has(e) && e.ident === reciprocal(end.ident));
    if (other) used.add(other);
    const both = other ? [end, other] : [end];
    out.push({idents: both.map((e) => e.ident).join('/'), lengthFt: end.lengthFt, widthFt: end.widthFt, ends: both.map((e) => ({ident: e.ident, trueBearing: e.trueBearing}))});
  }
  return out;
}
