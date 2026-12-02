import type {AptDatAirport} from 'kyouyuu/xplane/aptdat';

export interface IndexRunwayEnd {ident: string; lat: number; lon: number; displacedFt: number}
export interface IndexRunway {widthFt: number; surface: string; ends: [IndexRunwayEnd, IndexRunwayEnd]}
export interface IndexFrequency {service: string; name: string; mhz: number}
export interface IndexAirport {icao: string; name: string; city: string; state: string; country: string; /** apt.dat's datum_lat/datum_lon, when given */ datum?: {lat: number; lon: number}; runways: IndexRunway[]; frequencies: IndexFrequency[]}
/** `airports` holds the first airport with each key; `others` the rest that answer to a code (header ident, faa_code, local_code or a key taken first), told apart by position. */
export interface AirportIndex {airports: Map<string, IndexAirport>; others: Map<string, IndexAirport[]>}

/** How far apt.dat's datum or nearest runway end may lie from the asked position for the airport to count as the same one. */
export const SAME_AIRPORT_NM = 5;

const SERVICES = ['ATIS', 'Unicom', 'Clearance', 'Ground', 'Tower', 'Approach', 'Departure'];
const SURFACES: Record<number, string> = {1: 'asphalt', 2: 'concrete', 3: 'grass', 4: 'dirt', 5: 'gravel', 12: 'dry lakebed', 13: 'water', 14: 'snow or ice', 15: 'other'};

export function surfaceWord(code: number | null): string {
  if (code === null) return 'other';
  if (code >= 20 && code <= 38) return 'asphalt';
  if (code >= 50 && code <= 57) return 'concrete';
  return SURFACES[code] ?? 'other';
}

// kyouyuu gives null for a width or displacement it couldn't read; the index shows 0 ft for those.
const feet = (m: number | null): number => (m === null ? 0 : Math.round(m * 3.28084));

function serviceWord(code: number): string {
  const n = code >= 1050 ? code - 1050 : code - 50;
  return SERVICES[n] ?? 'other';
}

function datumOf(meta: Record<string, string>): {lat: number; lon: number} | undefined {
  const lat = Number(meta.datum_lat), lon = Number(meta.datum_lon);
  return meta.datum_lat && meta.datum_lon && Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? {lat, lon} : undefined;
}

function toIndexAirport(icao: string, a: AptDatAirport): IndexAirport {
  const datum = datumOf(a.meta);
  const end = (e: AptDatAirport['runways'][number]['ends'][number]): IndexRunwayEnd => ({ident: e.ident, lat: e.lat, lon: e.lon, displacedFt: feet(e.displacedM)});
  return {
    icao, name: a.name, city: a.meta.city ?? '', state: a.meta.state ?? '', country: a.meta.country ?? '', ...(datum && {datum}),
    runways: a.runways.map((r) => ({widthFt: feet(r.widthM), surface: surfaceWord(r.surface), ends: [end(r.ends[0]), end(r.ends[1])]})),
    frequencies: a.frequencies.map((f) => ({service: serviceWord(f.code), name: f.name, mhz: f.mhz})),
  };
}

export async function buildAirportIndex(airports: AsyncIterable<AptDatAirport>): Promise<AirportIndex> {
  const index: AirportIndex = {airports: new Map(), others: new Map()};
  const answersTo = (key: string, airport: IndexAirport) => {
    const list = index.others.get(key);
    if (!list) index.others.set(key, [airport]);
    else if (!list.includes(airport)) list.push(airport);
  };
  for await (const a of airports) {
    const icao = (a.meta.icao_code || a.ident).trim().toUpperCase();
    if (!icao) continue;
    const airport = toIndexAirport(icao, a);
    if (index.airports.has(icao)) answersTo(icao, airport);
    else index.airports.set(icao, airport);
    for (const alias of [a.ident, a.meta.faa_code, a.meta.local_code]) {
      const key = alias?.trim().toUpperCase();
      if (key && key !== icao) answersTo(key, airport);
    }
  }
  return index;
}

const R_NM = 3440.065;
function distanceNm(a: {lat: number; lon: number}, b: {lat: number; lon: number}): number {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad, dLon = (b.lon - a.lon) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * R_NM * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** How far the airport lies from a point: its datum or its nearest runway end, Infinity when apt.dat places it nowhere. */
function nmFrom(airport: IndexAirport, at: {lat: number; lon: number}): number {
  let best = airport.datum ? distanceNm(airport.datum, at) : Infinity;
  for (const r of airport.runways) for (const e of r.ends) best = Math.min(best, distanceNm(e, at));
  return best;
}

/** The apt.dat airport for an ident at a known position (earth_aptmeta.dat's): the nearest within SAME_AIRPORT_NM of those that answer to the ident, since idents are reused across the world. */
export function lookupAirport(index: AirportIndex, ident: string, at: {lat: number; lon: number}): IndexAirport | undefined {
  const key = ident.trim().toUpperCase();
  const direct = index.airports.get(key);
  let best: IndexAirport | undefined;
  let bestNm = SAME_AIRPORT_NM;
  for (const airport of [...(direct ? [direct] : []), ...(index.others.get(key) ?? [])]) {
    const nm = nmFrom(airport, at);
    if (best ? nm < bestNm : nm <= bestNm) [best, bestNm] = [airport, nm];
  }
  return best;
}
