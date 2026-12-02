// Weather hazards from NOAA's Aviation Weather Center (aviationweather.gov/api/data/*, format=geojson), as map areas:
// US SIGMETs and convective SIGMETs (airsigmet), international SIGMETs (isigmet) and G-AIRMETs (gairmet). Each
// product names its fields its own way; they are read defensively, and anything without an area is left out.

import type {LatLon} from '../map/projection.ts';

export interface Hazard {
  source: 'sigmet' | 'isigmet' | 'gairmet';
  /** What the map colours it by. */
  kind: 'convective' | 'sigmet' | 'ice' | 'turb' | 'ifr' | 'mtn' | 'other';
  /** "SIGMET TURB FL350–FL450", "G-AIRMET ICE 080–FL180". */
  label: string;
  /** The SIGMET as issued, or what a G-AIRMET is due to; empty when the product gives none. */
  text: string;
  lowFt: number | null;
  highFt: number | null;
  validFrom: number;
  validTo: number;
  rings: LatLon[][];
}

/** How long a G-AIRMET snapshot stands: they are issued for forecast hours three apart. */
const SNAPSHOT_MS = 3 * 3600_000;

/** Feet below 18,000 in hundreds ("080"), flight levels from there ("FL450"); a missing bottom is SFC, a missing top UNL. */
export function hazardLimits(lowFt: number | null, highFt: number | null): string {
  const one = (ft: number) => (ft >= 18000 ? `FL${Math.round(ft / 100)}` : String(Math.round(ft / 100)).padStart(3, '0'));
  return `${lowFt === null || lowFt <= 0 ? 'SFC' : one(lowFt)}–${highFt === null ? 'UNL' : one(highFt)}`;
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const time = (v: unknown): number => (typeof v === 'string' ? Date.parse(v) : NaN);
/** G-AIRMET limits are strings in hundreds of feet ("180"), or SFC (and FZL for a freezing-level base, read as unknown). */
const hundreds = (v: unknown): number | null => (typeof v === 'string' && /^\d+$/.test(v) ? Number(v) * 100 : typeof v === 'number' ? v * 100 : null);

/** A Polygon's or MultiPolygon's outer rings as lat/lon, without the closing point; [] for anything else. */
function ringsOf(geometry: unknown): LatLon[][] {
  if (typeof geometry !== 'object' || geometry === null) return [];
  const {type, coordinates} = geometry as {type?: unknown; coordinates?: unknown};
  const outer = type === 'Polygon' ? [coordinates] : type === 'MultiPolygon' && Array.isArray(coordinates) ? coordinates : [];
  const rings: LatLon[][] = [];
  for (const polygon of outer) {
    const ring = Array.isArray(polygon) ? polygon[0] : undefined;
    if (!Array.isArray(ring)) continue;
    const points = ring.filter((p): p is [number, number] => Array.isArray(p) && typeof p[0] === 'number' && typeof p[1] === 'number').map(([lon, lat]) => ({lat, lon}));
    const last = points.at(-1);
    if (last && points.length > 1 && last.lat === points[0]!.lat && last.lon === points[0]!.lon) points.pop();
    if (points.length >= 3) rings.push(points);
  }
  return rings;
}

const GAIRMET_KINDS: Record<string, {kind: Hazard['kind']; word: string}> = {
  'ICE': {kind: 'ice', word: 'ICE'},
  'TURB-HI': {kind: 'turb', word: 'TURB'},
  'TURB-LO': {kind: 'turb', word: 'TURB'},
  'IFR': {kind: 'ifr', word: 'IFR'},
  'MT_OBSC': {kind: 'mtn', word: 'MT OBSC'},
};

function one(source: Hazard['source'], properties: Record<string, unknown>, rings: LatLon[][]): Hazard | undefined {
  const hazard = str(properties['hazard']).toUpperCase();
  if (source === 'sigmet') {
    // airsigmet: altitudeLow1/2 and altitudeHi1/2 in feet; the first given of each pair.
    const lowFt = num(properties['altitudeLow1']) ?? num(properties['altitudeLow2']);
    const highFt = num(properties['altitudeHi1']) ?? num(properties['altitudeHi2']);
    const convective = hazard === 'CONVECTIVE';
    const label = convective ? `CONVECTIVE SIGMET ${hazardLimits(lowFt, highFt)}` : `${str(properties['airSigmetType']) || 'SIGMET'} ${hazard} ${hazardLimits(lowFt, highFt)}`;
    return {source, kind: convective ? 'convective' : 'sigmet', label, text: str(properties['rawAirSigmet']), lowFt, highFt, validFrom: time(properties['validTimeFrom']), validTo: time(properties['validTimeTo']), rings};
  }
  if (source === 'isigmet') {
    // isigmet: base and top in feet (base often absent).
    const lowFt = num(properties['base']);
    const highFt = num(properties['top']);
    return {source, kind: 'sigmet', label: `SIGMET ${hazard} ${hazardLimits(lowFt, highFt)}`, text: str(properties['rawSigmet']), lowFt, highFt, validFrom: time(properties['validTimeFrom']), validTo: time(properties['validTimeTo']), rings};
  }
  // gairmet: base and top in hundreds of feet as strings; validTime is the snapshot's time.
  const known = GAIRMET_KINDS[hazard];
  const lowFt = hundreds(properties['base']);
  const highFt = hundreds(properties['top']);
  const at = time(properties['validTime']);
  return {source, kind: known?.kind ?? 'other', label: `G-AIRMET ${known?.word ?? hazard.replaceAll('_', ' ')} ${hazardLimits(lowFt, highFt)}`, text: str(properties['dueTo']), lowFt, highFt, validFrom: at, validTo: at + SNAPSHOT_MS, rings};
}

/** One product's answer as hazards; never throws, and leaves out features without an area or a valid time. */
export function parseHazards(source: Hazard['source'], geojson: unknown): Hazard[] {
  const features = typeof geojson === 'object' && geojson !== null ? (geojson as {features?: unknown}).features : undefined;
  if (!Array.isArray(features)) return [];
  const out: Hazard[] = [];
  for (const f of features) {
    if (typeof f !== 'object' || f === null) continue;
    const {properties, geometry} = f as {properties?: unknown; geometry?: unknown};
    const rings = ringsOf(geometry);
    if (rings.length === 0 || typeof properties !== 'object' || properties === null) continue;
    const h = one(source, properties as Record<string, unknown>, rings);
    if (h && Number.isFinite(h.validFrom) && Number.isFinite(h.validTo)) out.push(h);
  }
  return out;
}

/** What stands now: SIGMETs in their validity; of the G-AIRMETs, only the latest snapshot at or before now. */
export function hazardsNow(list: readonly Hazard[], now: number): Hazard[] {
  const snapshots = list.filter((h) => h.source === 'gairmet' && h.validFrom <= now).map((h) => h.validFrom);
  const snapshot = snapshots.length ? Math.max(...snapshots) : undefined;
  return list.filter((h) => (h.source === 'gairmet' ? h.validFrom === snapshot : h.validFrom <= now && now < h.validTo));
}

/** A ring with each longitude taken within 180° of the one before, so a ring across 180° stays whole (170, 179, 181, 190). */
export function unwrapRing(ring: readonly LatLon[]): LatLon[] {
  const out: LatLon[] = [];
  for (const p of ring) {
    const prev = out.at(-1);
    out.push(prev ? {lat: p.lat, lon: p.lon + 360 * Math.round((prev.lon - p.lon) / 360)} : {...p});
  }
  return out;
}
