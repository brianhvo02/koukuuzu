// VATSpy Data Project: where a callsign is. Airports give a point, FIRs and UIRs give sector outlines.
// The files are fetched by the user's own browser, never committed or shipped.
import type {LatLon} from '../map/projection.ts';
import type {OnlineStation} from './model.ts';

/** One polygon: its outer ring first, then its holes. */
export type Polygon = LatLon[][];

export interface VatspyAirport {icao: string; name: string; lat: number; lon: number; prefix: string; fir: string}
export interface VatspyFir {icao: string; name: string; prefix: string; boundary: string}
export interface VatspyData {airports: VatspyAirport[]; firs: VatspyFir[]; uirs: {prefix: string; firs: string[]}[]; boundaries: Map<string, Polygon[]>}
export interface Sector {name: string; polygons: Polygon[]}
export interface PlacedStation extends OnlineStation {airport?: string; lat?: number; lon?: number; sectors?: Sector[]; /** For a ctr or fss: the ICAOs of the FIRs it resolved to (an fss: its UIR's FIRs). */ firs?: string[]}

export function parseVatspyDat(text: string): Omit<VatspyData, 'boundaries'> {
  const airports: VatspyAirport[] = [];
  const firs: VatspyFir[] = [];
  const uirs: {prefix: string; firs: string[]}[] = [];
  const pseudo = new Set<VatspyAirport>();
  let section = '';
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith(';')) continue;
    if (line.startsWith('[') && line.endsWith(']')) { section = line.slice(1, -1); continue; }
    const c = line.split('|');
    if (section === 'Airports') {
      const lat = Number(c[2]);
      const lon = Number(c[3]);
      if (!c[0] || c.length < 4 || !c[2]?.trim() || !c[3]?.trim() || !Number.isFinite(lat) || !Number.isFinite(lon)) continue;
      const a: VatspyAirport = {icao: c[0], name: c[1] ?? '', lat, lon, prefix: c[4] ?? '', fir: c[5] ?? ''};
      airports.push(a);
      if (c[6]?.trim() === '1') pseudo.add(a);
    } else if (section === 'FIRs') {
      if (c[0]) firs.push({icao: c[0], name: c[1] ?? '', prefix: c[2] ?? '', boundary: c[3] || c[0]});
    } else if (section === 'UIRs') {
      if (c[0]) uirs.push({prefix: c[0], firs: (c[2] ?? '').split(',').map(s => s.trim()).filter(Boolean)});
    }
  }
  // Real airports first, so they win over combined-facility rows sharing an ICAO or prefix.
  airports.sort((a, b) => Number(pseudo.has(a)) - Number(pseudo.has(b)));
  return {airports, firs, uirs};
}

function ring(points: unknown): LatLon[] {
  const out: LatLon[] = [];
  if (!Array.isArray(points)) return out;
  for (const p of points) {
    if (Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1])) out.push({lat: p[1], lon: p[0]});
  }
  const f = out[0];
  const l = out[out.length - 1];
  if (out.length > 1 && f.lat === l.lat && f.lon === l.lon) out.pop();
  return out;
}

export function parseBoundaries(json: unknown): Map<string, Polygon[]> {
  const out = new Map<string, Polygon[]>();
  const features = (json as {features?: unknown} | null)?.features;
  if (!Array.isArray(features)) return out;
  for (const f of features) {
    const id = f?.properties?.id;
    const g = f?.geometry;
    if (typeof id !== 'string' || !id || !g || !Array.isArray(g.coordinates)) continue;
    const polys: unknown[] = g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : [];
    const polygons: Polygon[] = [];
    for (const poly of polys) {
      if (!Array.isArray(poly)) continue;
      const [outer, ...holes] = poly.map(ring);
      // A polygon without a usable outer ring has no holes worth keeping.
      if (outer && outer.length >= 3) polygons.push([outer, ...holes.filter(h => h.length >= 3)]);
    }
    if (polygons.length) out.set(id, [...(out.get(id) ?? []), ...polygons]);
  }
  return out;
}

function sectorsOf(firs: readonly VatspyFir[], data: VatspyData): Sector[] {
  const out: Sector[] = [];
  for (const fir of firs) {
    const polygons = data.boundaries.get(fir.boundary);
    if (polygons) out.push({name: fir.name, polygons});
  }
  return out;
}

/** Candidate prefixes, longest first: `ZTS_E_CTR` gives `ZTS_E`, `ZTS`. */
function candidates(callsign: string): string[] {
  const parts = callsign.toUpperCase().split('_');
  parts.pop();
  const out: string[] = [];
  for (let n = parts.length; n >= 1; n--) {
    const c = parts.slice(0, n).join('_');
    if (c) out.push(c);
  }
  return out;
}

interface VatspyIndex {
  airportByPrefix: Map<string, VatspyAirport>;
  airportByIcao: Map<string, VatspyAirport>;
  /** Every FIR row sharing a prefix: all their boundaries belong to the station. */
  firByPrefix: Map<string, VatspyFir[]>;
  firByIcao: Map<string, VatspyFir>;
  /** A FIR's own row (boundary named as the ICAO), for a UIR's members. */
  firOwnRow: Map<string, VatspyFir>;
  uirByPrefix: Map<string, {prefix: string; firs: string[]}>;
}

/** The lookups, built once per VatspyData (the first row wins, as a linear find would). */
const indexes = new WeakMap<VatspyData, VatspyIndex>();
function indexOf(data: VatspyData): VatspyIndex {
  let ix = indexes.get(data);
  if (ix) return ix;
  const first = <T>(m: Map<string, T>, k: string, v: T) => { if (k && !m.has(k)) m.set(k, v); };
  ix = {airportByPrefix: new Map(), airportByIcao: new Map(), firByPrefix: new Map(), firByIcao: new Map(), firOwnRow: new Map(), uirByPrefix: new Map()};
  for (const a of data.airports) { first(ix.airportByPrefix, a.prefix, a); first(ix.airportByIcao, a.icao, a); }
  for (const f of data.firs) {
    const key = f.prefix || f.icao;
    ix.firByPrefix.set(key, [...(ix.firByPrefix.get(key) ?? []), f]);
    first(ix.firByIcao, f.icao, f);
    if (f.boundary === f.icao) first(ix.firOwnRow, f.icao, f);
  }
  for (const u of data.uirs) first(ix.uirByPrefix, u.prefix, u);
  indexes.set(data, ix);
  return ix;
}

/** The VATSpy airport (the real one before a combined-facility row) by ICAO. */
export function vatspyAirport(data: VatspyData, icao: string): VatspyAirport | undefined {
  return indexOf(data).airportByIcao.get(icao);
}

function placeOne(s: OnlineStation, data: VatspyData): PlacedStation | undefined {
  const ix = indexOf(data);
  const cands = candidates(s.callsign);
  if (s.kind === 'ctr' || s.kind === 'fss') {
    for (const p of cands) {
      let firs: VatspyFir[] = [];
      if (s.kind === 'fss') {
        const uir = ix.uirByPrefix.get(p);
        if (uir) {
          for (const icao of uir.firs) {
            const f = ix.firOwnRow.get(icao) ?? ix.firByIcao.get(icao);
            if (f) firs.push(f);
          }
        }
      }
      if (!firs.length) {
        const own = ix.firByIcao.get(p);
        firs = ix.firByPrefix.get(p) ?? (own ? [own] : []);
      }
      const sectors = sectorsOf(firs, data);
      if (sectors.length) return {...s, sectors, firs: [...new Set(firs.filter(f => data.boundaries.has(f.boundary)).map(f => f.icao))]};
    }
    return undefined;
  }
  for (const p of cands) {
    const a = ix.airportByPrefix.get(p) ?? ix.airportByIcao.get(p);
    if (a) return {...s, airport: a.icao, lat: a.lat, lon: a.lon};
  }
  return undefined;
}

/** Whether a point lies inside a ring (even-odd), the ring unwrapped across 180° and the point taken on its copy of the world. */
export function ringContains(ring: readonly LatLon[], lat: number, lon: number): boolean {
  if (ring.length < 3) return false;
  const whole: LatLon[] = [];
  for (const p of ring) {
    const prev = whole.at(-1);
    whole.push(prev ? {lat: p.lat, lon: p.lon + 360 * Math.round((prev.lon - p.lon) / 360)} : p);
  }
  const lons = whole.map(p => p.lon);
  const mid = (Math.min(...lons) + Math.max(...lons)) / 2;
  const x = lon + 360 * Math.round((mid - lon) / 360);
  let inside = false;
  for (let i = 0, j = whole.length - 1; i < whole.length; j = i++) {
    const a = whole[i];
    const b = whole[j];
    if ((a.lat > lat) !== (b.lat > lat) && x < ((b.lon - a.lon) * (lat - a.lat)) / (b.lat - a.lat) + a.lon) inside = !inside;
  }
  return inside;
}

/** Whether a point lies in a polygon: inside its outer ring and outside every hole. */
export function polygonContains(polygon: Polygon, lat: number, lon: number): boolean {
  const [outer, ...holes] = polygon;
  return Boolean(outer) && ringContains(outer, lat, lon) && !holes.some(h => ringContains(h, lat, lon));
}

/**
 * Whether a centre or FSS works the airspace over an airport: one of its sector polygons holds (a hole is outside) the airport's VATSpy position.
 * A station with no rings falls back to its FIRs, by base ICAO (`EGTT-S` counts for `EGTT`).
 */
export function coversAirport(s: PlacedStation, at: {lat: number; lon: number; fir: string}): boolean {
  if (s.kind !== 'ctr' && s.kind !== 'fss') return false;
  const polygons = s.sectors?.flatMap(sec => sec.polygons) ?? [];
  if (polygons.length) return polygons.some(poly => polygonContains(poly, at.lat, at.lon));
  return Boolean(at.fir) && (s.firs ?? []).some(f => f.split('-')[0] === at.fir.split('-')[0]);
}

export function placeStations(stations: readonly OnlineStation[], data: VatspyData): PlacedStation[] {
  const out: PlacedStation[] = [];
  for (const s of stations) {
    const p = placeOne(s, data);
    if (p) out.push(p);
  }
  return out;
}
